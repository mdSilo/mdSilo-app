//! Books sent to a device, not by a code given by hand: the sender's node
//! tells the other one a share's ticket (an offer); its user accepts, or it
//! is accepted at once from one's own devices, then it is got as any share.
//! And a hello: a device's name, and whether it takes offers, for the list
//! of the devices nearby. See docs/p2p-sharing.md (M4).
//!
//! One request a connection, on a stream of its own: JSON, then the answer.

use iroh::endpoint::Connection;
use iroh::protocol::{AcceptError, ProtocolHandler};
use serde::{Deserialize, Serialize};
use std::sync::{Arc, RwLock};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};

pub const ALPN: &[u8] = b"mdsilo/offer/1";
/// the most of a request or an answer
const MAX_MESSAGE: usize = 64 * 1024;
/// waited for the user to accept
pub const ANSWER_WAIT: Duration = Duration::from_secs(120);
/// waited for the peer to read the answer before the connection drops
const LINGER: Duration = Duration::from_secs(5);
const MAX_TITLES: usize = 64;
const MAX_TITLE_CHARS: usize = 200;
/// offers waiting for an answer, at most: others declined as busy
pub const QUEUE: usize = 4;
/// waited for the request of a node connected
const REQUEST_WAIT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Request {
  Hello,
  Offer(Offer),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
  /// of a share, `mdsilo:blob…`
  pub ticket: String,
  pub from_name: Option<String>,
  pub titles: Vec<String>,
  /// bytes, as the sender tells
  pub size: u64,
}

impl Offer {
  /// Made fit to show: titles and name cut short, no control characters.
  fn tidy(mut self) -> Self {
    let clean = |s: &str, most: usize| -> String {
      s.chars().filter(|c| !c.is_control()).take(most).collect()
    };
    self.titles.truncate(MAX_TITLES);
    self.titles = self
      .titles
      .iter()
      .map(|t| clean(t, MAX_TITLE_CHARS))
      .collect();
    self.from_name = self
      .from_name
      .map(|n| clean(n.trim(), 64))
      .filter(|n| !n.is_empty());
    self
  }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Hello {
  pub name: Option<String>,
  /// it takes offers
  pub accepting: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Answer {
  pub accepted: bool,
  pub reason: Option<String>,
}

impl Answer {
  pub fn yes() -> Self {
    Self {
      accepted: true,
      reason: None,
    }
  }

  pub fn no(reason: &str) -> Self {
    Self {
      accepted: false,
      reason: Some(reason.into()),
    }
  }
}

/// An offer come in, to answer by `reply` (dropped: declined)
pub struct Incoming {
  /// the node id of the sender: who it really is
  pub from: String,
  pub offer: Offer,
  pub reply: oneshot::Sender<Answer>,
}

/// The offers and hellos of others, answered
#[derive(Debug, Clone)]
pub struct OfferProtocol {
  hello: Arc<RwLock<Hello>>,
  tx: mpsc::Sender<Incoming>,
}

impl OfferProtocol {
  pub fn new(hello: Arc<RwLock<Hello>>) -> (Self, mpsc::Receiver<Incoming>) {
    let (tx, rx) = mpsc::channel(QUEUE);
    (Self { hello, tx }, rx)
  }

  async fn answer(&self, from: String, request: Request) -> Vec<u8> {
    let bytes = match request {
      Request::Hello => serde_json::to_vec(&self.hello()),
      Request::Offer(offer) => {
        serde_json::to_vec(&self.take_offer(from, offer.tidy()).await)
      }
    };
    bytes.unwrap_or_default()
  }

  fn hello(&self) -> Hello {
    self.hello.read().map(|h| h.clone()).unwrap_or_default()
  }

  async fn take_offer(&self, from: String, offer: Offer) -> Answer {
    if !self.hello().accepting {
      return Answer::no("off");
    }
    // a share of the sender's own: not another's, passed off as its own
    let Ok(ticket) = super::parse_ticket(&offer.ticket) else {
      return Answer::no("invalid");
    };
    if ticket.addr().id.to_string() != from {
      return Answer::no("invalid");
    }
    let (reply, answer) = oneshot::channel();
    let incoming = Incoming { from, offer, reply };
    if self.tx.try_send(incoming).is_err() {
      return Answer::no("busy");
    }
    match tokio::time::timeout(ANSWER_WAIT, answer).await {
      Ok(Ok(answer)) => answer,
      Ok(Err(_)) => Answer::no("declined"),
      Err(_) => Answer::no("timeout"),
    }
  }
}

impl ProtocolHandler for OfferProtocol {
  async fn accept(&self, conn: Connection) -> Result<(), AcceptError> {
    let from = conn.remote_id().to_string();
    // its request soon, or the connection dropped: not held open by anyone
    let request = async {
      let (send, mut recv) = conn.accept_bi().await?;
      let bytes = recv
        .read_to_end(MAX_MESSAGE)
        .await
        .map_err(AcceptError::from_err)?;
      Ok::<_, AcceptError>((send, bytes))
    };
    let Ok(got) = tokio::time::timeout(REQUEST_WAIT, request).await else {
      conn.close(1u32.into(), b"too slow");
      return Ok(());
    };
    let (mut send, bytes) = got?;
    let Ok(request) = serde_json::from_slice::<Request>(&bytes) else {
      conn.close(1u32.into(), b"bad request");
      return Ok(());
    };
    let answer = self.answer(from, request).await;
    send
      .write_all(&answer)
      .await
      .map_err(AcceptError::from_err)?;
    send.finish()?;
    // the peer closes once it has read the answer
    let _ = tokio::time::timeout(LINGER, conn.closed()).await;
    Ok(())
  }
}

/// Ask a node, connected already; its answer.
pub async fn ask<T: for<'de> Deserialize<'de>>(
  conn: &Connection,
  request: &Request,
) -> Result<T, String> {
  let (mut send, mut recv) = conn.open_bi().await.map_err(|e| e.to_string())?;
  let bytes = serde_json::to_vec(request).map_err(|e| e.to_string())?;
  send.write_all(&bytes).await.map_err(|e| e.to_string())?;
  send.finish().map_err(|e| e.to_string())?;
  let answer = recv
    .read_to_end(MAX_MESSAGE)
    .await
    .map_err(|e| e.to_string())?;
  conn.close(0u32.into(), b"done");
  serde_json::from_slice(&answer).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn tidies_offers() {
    let offer = Offer {
      ticket: "x".into(),
      from_name: Some("  \u{7}  ".into()),
      titles: vec!["a\u{0}b".into(); 100],
      size: 1,
    }
    .tidy();
    assert_eq!(offer.from_name, None);
    assert_eq!(offer.titles.len(), MAX_TITLES);
    assert_eq!(offer.titles[0], "ab");
  }

  #[test]
  fn reads_requests() {
    let hello: Request = serde_json::from_str(r#"{"type":"hello"}"#).unwrap();
    assert!(matches!(hello, Request::Hello));
    let offer = Request::Offer(Offer {
      ticket: "t".into(),
      from_name: None,
      titles: vec![],
      size: 3,
    });
    let text = serde_json::to_string(&offer).unwrap();
    assert!(text.contains(r#""type":"offer""#));
    assert!(matches!(
      serde_json::from_str::<Request>(&text).unwrap(),
      Request::Offer(o) if o.size == 3
    ));
  }
}
