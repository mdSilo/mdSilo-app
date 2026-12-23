# Sharing books peer to peer: integrating iroh

> Status: M1 to M5 are implemented on the `p2p` branch, pending review (see the implementation notes under §14); M6 (mobile) is not started. The questions of §13 are decided. Last updated: 2026-12-19.
> All iroh / iroh-blobs / iroh-docs API names here reflect our understanding at the time of writing. Check each one against the version in use before implementing (versions in §13).
> A Chinese version is kept locally in `docs/p2p-sharing.zh-CN.md` (not committed). This English version is the reference: progress is recorded here first, and the two are kept in sync.

## 1. Background and goals

Today there is only one way to share a book: sync it to a **public** git repo, then generate a reading link for the web app (`src/reader/library/sharedBook.ts`). That requires the book to sit publicly on GitHub, which makes it awkward to give a friend a book privately, or to move books between your own computer and phone. Also, by the B0 convention, the user decides book by book whether a book goes into git, so many books are not synced at all.

Goal: move books directly between devices, optionally with their annotations, **without going through any server of mdSilo's**.

- Between your own devices: desktop ↔ desktop, later desktop ↔ phone.
- Between friends: send a share code, or scan a QR code.

**Non-goals**

- Network-wide public search, or a public library. Search happens only inside invite-only "circles" (§16). Public, legal books come through the OPDS catalogs already in Feed.
- The web app. Browsers cannot use raw UDP, and iroh in a browser can only go through relays, so the web app hides this feature.
- Serving downloads in the background for long periods. Both sides must be online at the same time.
- Sharing DRM-protected books.

## 2. Principles

1. **Invite only**: share codes and circle invites are access credentials, given only to specific people. Without one, nobody can see or get any book.
2. **Verifiable content**: transfers use BLAKE3 content addressing and are verified as they stream; tampered or corrupted data is rejected.
3. **LAN first, relays as a limited fallback**: connect directly whenever possible; transfers through a relay are limited to small files by default.
4. **Off by default**: the P2P node runs only while the user is sharing or receiving. It does not stay resident, expose the IP, or drain the battery.
5. **Received books land in the workspace**: in `reading/`, through the existing import flow, no different from books from OPDS or dropped in.

## 3. What can be reused

| Existing | Where | Use |
|---|---|---|
| Book id (partial MD5) | `src-tauri/src/books.rs`, `book_hash` | Tell "this book is already in the library". It hashes only a few chunks, so it **cannot verify transferred content** |
| Book import | `src/reader/library/library.ts`, `importBookData` | Received books go through the same entry point |
| Book format check | `src/reader/document.ts`, `isBookFile` | Check received files |
| Book size limit | `MAX_BOOK_BYTES` (`src/feed/opds`) | Size limit when receiving |
| Annotation companion md | B0 convention: an md named after the book | Shared together with the book |
| Private file writes | `src-tauri/src/atomic.rs`, `write_atomic_private` | Store the node's secret key |
| Async runtime | `tokio` (`full`), already a dependency | Used by iroh directly |
| TLS | `rustls` (`ring`), already a dependency | Overlaps with iroh's dependencies, so the size increase is smaller |

## 4. Architecture

```
Frontend src/share/
  ShareDialog (code + QR)          ReceiveDialog (paste / scan → preview → receive)
  ShareList (books being shared)   Settings > Sharing
        │ invoke / event p2p://progress
        ▼
Rust src-tauri/src/p2p/
  mod.rs       commands; Tauri State<P2p>
  node.rs      Endpoint + Router lifecycle (lazy start, shutdown)
  identity.rs  generating and storing the node's secret key
  outbox.rs    sharing: import into the blob store, collection, manifest, code
  inbox.rs     receiving: preview, download, verify, export to the workspace
  config.rs    relays, address lookup, relay transfer limit
  path.rs      watching the connection path (LAN / direct / relay), and the policy
        │
        ▼
iroh (Endpoint, relays, hole punching, address lookup) + iroh-blobs (BLAKE3, collections, transfer)
```

As implemented: sharing and receiving live in `node.rs` (with the path watching), the manifest in `manifest.rs`, the share list in `shares.rs`, the DRM check in `drm.rs`. The settings are in `config.rs` (M3); books sent to a device and the devices nearby in `offer.rs` (M4).

**Dependencies**: `iroh`, `iroh-blobs`; for circles (§16), also `iroh-docs` and the `iroh-gossip` it depends on. Address lookup defaults to n0's DNS (pkarr); LAN mDNS lookup and Mainline DHT lookup are enabled through iroh features or separate crates. `iroh-relay` is added later if an embedded relay is needed (see M4).

**Data**: all in the app's data dir, **never in the workspace**.

```
<app data>/p2p/
  secret.key     the node's secret key (0600)
  blobs/         iroh-blobs store: only what is being shared or received
  shares.json    books being shared: id, hashes, expiry, download count
  config.json    Settings > Sharing (§8)
  inbox/<id>/    books being received, until imported into the workspace;
                 cleared at start, and after an import or a failure
  circles/<id>/  one dir per circle joined (§16), the id is the circle's public key
    circle.json  name, key, the members' and my settings
    catalogs/    the signed catalog of each member, one file each
    seen.json    when this device first saw each book of the circle, for the
                 books new since the circles were last looked at
    nodes.json   every node id each member's catalogs ever told: a member
                 removed is refused from its old devices too (§16.6)
```

As built: the circles do not use iroh-docs nor tantivy as first planned: catalogs are signed JSON files synced over `mdsilo/circle/1`, searched in memory (§16.2, §16.4).

The secret key must not go into the workspace: the workspace syncs to other devices over git, and **two devices would become the same node**.

## 5. Identity

- An ed25519 secret key is generated the first time sharing is used, and written to `secret.key` with `write_atomic_private`.
- The node id (public key) is shown in Settings as a short string, so users can check that a peer is really their other device.
- An optional "display name" is written only into the manifest for the peer to see; it is never used for authentication.
- Settings offers "Reset identity": a new key, which invalidates every code given out before.

## 6. Sharing flow

### 6.1 Sending

1. In the library, choose "Share…" on one or more books, optionally ticking "Include annotations" (unticked by default: annotations may hold personal thoughts).
2. Rust imports the files into the blob store, **referencing the original files in place** (no copy) when possible; if the version cannot, it copies them into the store and cleans up when the share ends.
3. It builds a **collection**: the book files, the annotation md (if ticked), and `manifest.json`. One code carries several files.
4. It builds the share code: the node address (node id, home relay, direct addresses) plus the collection's hash. The UI shows it as text (prefixed `mdsilo:`, easy to recognize and paste) and as a QR code.
5. It records an entry in `shares.json`: expiry (24 hours by default; 1 hour / 7 days / until stopped), and optionally a maximum download count.

**Stopping and expiry**: the blob store is itself the "outbox" and holds only what is being shared. Stopping or expiring deletes the share's tag, the garbage collector then removes the data, and requests with the old code get nothing. Where the iroh-blobs version offers request events or an auth callback, a second check is added: only hashes still valid in `shares.json` are served, and downloads are counted.

### 6.2 Receiving

1. "Receive with a code": paste the text, or scan (later, on phones).
2. **Preview**: first download only `manifest.json` (tiny) and show titles, authors, formats, sizes, who sent it (display name + short node id), and the **connection path**.
3. Compare the manifest's partial MD5s with the library; if a book is already there, say so, and offer to receive only its annotations.
4. On confirmation, download with progress. iroh-blobs verifies BLAKE3 automatically; only verified data is written.
5. Export to the workspace:
   - File names: **only the file name part of the manifest's name** is used, with `/`, `\`, `..` and control characters removed against path traversal; a number is appended on name clashes.
   - Check the format with `isBookFile`; reject anything over `MAX_BOOK_BYTES`.
   - Import with `importBookData`.
6. Annotations: if there is no local annotation md for the book, it becomes the companion file; otherwise it is saved as `<book>.from-<display name>.md`, not merged (merging comes later).
7. Once received, delete the tag from the blob store; no copy is kept.

### 6.3 Manifest format

```json
{
  "version": 1,
  "from": { "name": "Alice" },
  "createdAt": "2026-12-18T10:00:00Z",
  "items": [
    {
      "kind": "book",
      "name": "Moby Dick.epub",
      "size": 1234567,
      "title": "Moby Dick",
      "authors": ["Herman Melville"],
      "format": "epub",
      "bookHash": "<partial MD5, as book_hash>"
    },
    {
      "kind": "annotations",
      "name": "Moby Dick.md",
      "for": "Moby Dick.epub"
    }
  ]
}
```

Each file's BLAKE3 is already in the collection, so the manifest does not repeat it. The manifest is used only for display and for matching against the library, **never for verification**.

## 7. Connection path and relay policy

An iroh connection usually starts through a relay and switches to a direct path once hole punching succeeds. On the client:

- Watch path changes and show "LAN / direct / relay" in the UI.
- **Wait a few seconds before deciding to transfer**: after the manifest is downloaded, wait up to 5 seconds for a direct path.
- If still on a relay and the total size is over the "relay transfer limit" (20 MB by default), pause and ask:
  > The sender cannot be reached directly; the transfer would go through a relay server. Try it on the same local network, or use your own relay in Settings.
  > [Transfer anyway] [Cancel]
- If the path falls back from direct to relay during a transfer, apply the same limit.

## 8. Settings > Sharing

| Setting | Options | Default |
|---|---|---|
| Enable sharing | on / off | on (see the M3 notes) |
| Display name | text | empty |
| Relay | default (n0 public relays) / custom URLs (several allowed) / no relay (LAN and direct only) | default |
| Address lookup | n0 DNS / Mainline DHT; or the whole network LAN only | n0 DNS + LAN |
| Relay transfer limit | MB (0: always ask) | 20 |
| Default share expiry | 1 hour / 24 hours / 7 days / until stopped | 24 hours |
| Node identity | show node id; reset | — |

The "default" relay is n0's public relays (§13).

### 8.1 Self-hosting a relay

The guide is in Settings > Sharing too, folded. On a server with a public IP and a domain name pointing to it, open TCP 80 and 443 and UDP 7842 (QUIC address discovery), then:

```toml
# relay.toml
enable_relay = true
enable_quic_addr_discovery = true

[tls]
cert_mode = "LetsEncrypt"
hostname = "relay.example.com"
contact = "you@example.com"

# at most 1 MB/s for each client
[limits.client.rx]
bytes_per_second = 1048576
max_burst_bytes = 4194304
```

```sh
cargo install iroh-relay --features server
iroh-relay --config-path relay.toml
```

Then choose *My own relays* with `https://relay.example.com`. Both sides need a relay they can reach: a friend sharing with you can use the same one. To serve only your own devices, add `access.allowlist = ["<node id>", …]` (the node ids are shown in Settings > Sharing); `access.shared_token` and `access.http` also exist. The keys above were checked against `iroh-relay` 1.7.0's `main.rs`.

## 9. Rust commands

| Command | Arguments → result | Notes |
|---|---|---|
| `p2p_status` | → `{ enabled, running, nodeId }` | |
| `p2p_config` / `p2p_set_config` | settings → `{ config, nodeId, waiting }` | turning sharing off stops the node; changing relays or lookup restarts it (after the transfers going on) |
| `p2p_reset_identity` | → `{ config, nodeId, waiting }` | stops every share, a new key |
| `p2p_nearby` | → `{ id, name, accepting, mine }[]` | the mdSilo devices found by mDNS, each asked for a hello; starts the node |
| `send_books` | `items, to, toName, id?` → `{ accepted, reason }` | a share for an hour, offered to the node `to`; waits for its answer (up to 2 minutes), stops the share if not accepted |
| `offer_answer` | `id, accept` | answers an offer told by the `p2p://offer` event `{ id, from, fromName, mine, titles, size, ticket }` |
| `share_create` | `items, fromName, expiresIn, maxDownloads` → `Share` | items: library books (path relative to the workspace, title, authors, annotations or not) |
| `share_list` | → `Share[]` | |
| `share_revoke` | `id` | |
| `receive_preview` | `ticket` → `{ id, manifest, peer, path }` | starts the node if needed; the frontend marks the books in the library |
| `receive_start` | `id, relayOk, items` → `Received[]` | `items`: the names of the manifest items to get, all if left out; progress `{ id, done, total, path }` through the `p2p://progress` event |
| `receive_cancel` | `id` | |
| `receive_clear` | `id` | deletes `inbox/<id>/` once the books are imported, or after a failure |
| `send_cancel` | `id` | the `id` given to `send_books`: stops waiting for the answer and stops the share |
| `p2p_qr` | `text` → SVG | the QR code of a share code or an invite |

**Node lifecycle**: `State<P2p>` holds `Mutex<Option<Node>>`. The Endpoint and Router (with the blobs protocol) are created on first need; when the user turns sharing off, when nothing is being shared or received, or when the app quits, the Router is shut down so peers learn quickly that the connection is gone.

All commands run on tokio and never block the UI. Errors become messages users understand, e.g. "the sender is not online", "the code is invalid or expired", "the sender stopped sharing".

## 10. Frontend

- A new `src/share/`, with state handled the way the existing stores do it.
- Entry points:
  - The library's context menu or multi-select actions: "Share…"
  - The library toolbar: "Receive with a code"
  - Settings: a "Sharing" page
  - A "Circles" page in the library: circle list, search box, results (number of holders, online status), publishing and management (§16)
- QR codes: generated with a small QR library; scanning on phones comes in M5.
- Web app: every entry point is hidden when not running in Tauri.
- All text goes through `t()`, with the three locale files updated.
- On the first share, a one-time notice: "Share only books you have the right to share. The code works like a password: whoever has it can download the books until it expires."

## 11. Security and privacy

- **Transport**: QUIC + TLS, with node keys as identity, end-to-end encrypted. Relays cannot see the content, but they see both node ids, IPs and traffic volume.
- **A share code is an access credential**: expiry, stopping and download limits all exist to limit the damage if it leaks.
- **IP exposure**: on a direct connection the peer sees your IP. Settings says so, and offers a "LAN only" mode.
- **Received content is not trusted**: the manifest is for display only; file names are cleaned; format and size are checked; BLAKE3 verification is done by iroh-blobs.
- **DRM**: an EPUB whose `META-INF/encryption.xml` lists encrypted entries beyond font obfuscation is refused for sharing, with the reason shown.
- **Not resident**: with nothing to share, the node is not started and nothing listens in the background, unless *Receive books sent by other devices* is on (M4): then it runs while mdSilo is open, and the devices in the same network see its node id (mDNS) and its display name (by asking).
- **Books sent (M4)**: an offer is answered by the user, except from a device in *My devices*, recognised by the node id the connection proves, never by a name. An offer must carry a share of the sender's own node. At most 4 offers wait at once; the rest are declined as busy.

## 12. Mobile (later)

- Tauri 2 on mobile runs the Rust core directly, so iroh needs no extra language bindings.
- Foreground only: iOS can hardly keep connections in the background, so sharing asks the user to keep the app in the foreground.
- Mobile networks are mostly carrier-grade NAT, so relays are used more often and the relay limit prompt appears more; users should be steered to the LAN.
- Scanning needs camera permission and a scanner plugin.
- Circles: phones only sync catalogs, search locally and download; they do not serve downloads.

## 13. Decisions (2026-12-18)

1. **Default relays: n0's public relays.** Officially meant for development and hobby use, rate limited, no SLA. The client already limits transfers through relays (§7), and users can switch to their own relay or turn relays off (§8). If the rate limits get in the way, consider self-hosted or paid shared relays.
2. **Versions: the latest.** At the time of writing crates.io has `iroh` 1.7.0, `iroh-blobs` 0.105.0, `iroh-docs` 0.101.0, `iroh-gossip` 0.103.0. Check again and pin at the start of M1, and confirm the three protocol crates are compatible with that `iroh`. The protocol crates are still 0.x, so upgrades may break. The size increase is measured in M1.
3. **Annotations not included by default**: the user ticks it to share them.
4. **Moving books between your own devices over P2P: yes.** Books not in git can be "sent to my other devices", with a node id allowlist, without a code each time (M4).
5. **Multi-source downloads: yes, in circles.** Content is addressed by hash, so any holder can serve it. Implemented in circles (§16.5). **Not for share codes** (decided 2026-12-19): a code names one node, and the receiver knows no other holder; the only place several holders are known is a circle, which already downloads from all of them. Revisit if a real need comes up.

## 14. Milestones

| Milestone | Content |
|---|---|
| **M1 Foundations** | dependencies and size measurement; identity; node lifecycle; a book → code → paste → preview → download → import; progress; default relays; unit and integration tests |
| **M2 Usable** | include annotations (unticked by default); QR codes; share list, expiry, stopping; path display and relay limit policy; file name cleaning and DRM check; manual |
| **M3 Control** | custom relays, no relays, Mainline DHT, LAN only in Settings; self-hosted relay guide |
| **M4 LAN and own devices** | "Nearby devices" on the LAN (found by mDNS, sent directly, accepted by the receiver); "Send to my other devices" (node id allowlist); optionally an embedded `iroh-relay` so a device with a public IP can relay for friends |
| **M5 Circles** | see §16.8, in two steps: C1 catalog and search, C2 multi-source downloads and management |
| **M6 Mobile** | Tauri mobile, scanning, foreground notice |

### M1 implementation notes (2026-12-18, `p2p` branch)

- Dependencies: `iroh` 1.7.0, `iroh-blobs` 0.105.0, `iroh-tickets` 1.0.0, `n0-future`; `tokio` moved from dev-dependencies into dependencies. This also bumped `rustls` from 0.23.45 to 0.23.49, which adds a deprecation warning in `tts/edge.rs`.
- Rust: `src-tauri/src/p2p/`, split into `identity.rs`, `manifest.rs`, `shares.rs`, `node.rs`, `mod.rs`; commands as in §9 (M1 implements `p2p_status`, `share_create`, `share_list`, `share_revoke`, `receive_preview`, `receive_start`, `receive_cancel`, `receive_clear`).
- Only shared hashes are served: iroh-blobs request interception lets requests through by hash; get_many (several hashes in one request) is disabled. The blob store's garbage collection is on (every 60 seconds).
- The node starts on demand; every minute expired shares are removed, and the node shuts down once idle. At launch the node starts if shares are still valid, and drops the tags of shares no longer listed; closing the main window shuts it down.
- Received books are first exported to `<data dir>/p2p/inbox/<id>/`, then imported into `reading/` by the frontend with `importBookFile` (reusing its dedupe and renaming), then the inbox is cleared.
- Frontend: `src/share/` (`api.ts`, `ShareDialog.tsx`, `ReceiveDialog.tsx`); "Share" in the library's multi-select toolbar and "Receive books" in the library toolbar, desktop only.
- Tests: 15 Rust unit and integration tests (including two nodes in one process transferring a book over loopback, refused before sharing and after stopping); plus an ignored `over_the_internet` test through n0's address lookup and relays, run by hand and passing. Frontend: `src/share/api.test.ts`.
- Size: the release executable grew from 47.4 MB to 55.0 MB (+7.2 MiB, about +16%, Linux x86_64, opt-level "s" + LTO + strip). Measured again with the installers on 2026-12-19, after M5: `03db5f9` against `002666e`, the commit before M1, with the same settings and one target directory:

  | | Before p2p | M1–M5 | Increase |
  |---|---|---|---|
  | Executable | 46.1 MiB | 55.7 MiB | +9.6 MiB (+21%) |
  | deb, rpm | 33.7 MiB | 38.1 MiB | +4.4 MiB (+13%) |
  | AppImage | 109.5 MiB | 113.3 MiB | +3.9 MiB (+3.6%) |

  The increase includes the frontend of M1–M5, which the executable embeds.
- Left for M2: annotations, QR codes, a share list UI (a share cannot be stopped after its dialog is closed, only left to expire), the relay size limit, the DRM check. All done in M2, see below.
- Found: a share code holds the sender's public and LAN IPs (needed for direct connections), so whoever has the code sees them. To be stated in the first-share notice in M2.

### M2 implementation notes (2026-12-18, `p2p` branch)

- Annotations: the share dialog offers "Include the annotations" when a book has a `Foo.epub.md`, unticked. They travel as `annotations` items of the manifest, named after their book. The receiver drops annotations of no book of the share, then puts them beside their book: as its annotations file if it has none, else `<book>.from-<sender>.md` (sender name made safe), never over the reader's.
- Expiry: 1 hour / 1 day (default) / 7 days / until stopped, chosen in the share dialog.
- Share list: *Shared books* in the library toolbar lists the shares with their expiry, shows a code again (text and QR), and stops a share.
- QR codes: SVG made in Rust by the `qrcode` crate (`p2p_qr`), shown as an image.
- Relay policy (§7): the preview waits up to 5 seconds for a direct path. Over a relay, a share over 20 MB (`RELAY_LIMIT`, fixed until the M3 settings) is received only after "Receive anyway". A transfer started without that consent stops with `p2p:relay` if the path stays on a relay for two checks a second apart; the preview is kept, and the dialog asks before going on. Progress events carry the current path.
- DRM (§11): an EPUB with `META-INF/rights.xml` or `license.lcpl`, or with an `encryption.xml` encrypting more than fonts, and an encrypted MOBI/AZW/AZW3, are refused for sharing. PDF is not checked: a permissions-only password is common and harmless.
- The first-share notice (§10) is shown in the share dialog every time, above *Share*, and now also says that the code shows the sender's IPs.
- "In your library": the preview marks books whose partial MD5 is in the library.
- Manual: "Sharing books with another device" in `docs/manual/5 Reader.md` and `docs/manual-zh/5 阅读器.md`, after M5 moved into a chapter of its own, "10 Sharing Books" (`docs/manual-zh/10 分享书.md`). Manual test checklist: `docs/p2p-testing.md`.
- Tests: Rust 19 (new: the QR code SVG on white, a book with its annotations, annotations of no book left out, DRM detection, annotations in the manifest); frontend: `src/share/receive.test.ts` and `src/share/ReceiveDialog.test.tsx` (relay consent before and during a transfer, annotations placement, invalid codes).
- Not done: the `tts/edge.rs` deprecation warning from the rustls bump of M1 stays; rustls 0.23.49 offers no drop-in replacement for `ring::default_provider`, and changing the TTS TLS provider is out of scope here.

### M3 implementation notes (2026-12-18, `p2p` branch)

- Settings > Sharing (Settings, *More*, desktop only), in `src/share/SharingSettings.tsx`. It has:
  - sharing on or off
  - the display name, used as the sender's name of new shares
  - the network: internet and LAN, or LAN only
  - the relay: n0's public relays (the default), your own relay URLs (up to 8, http or https), or none
  - address lookup: n0 DNS (on by default) and the Mainline DHT (off by default)
  - the relay transfer limit in MB (0 means always ask)
  - the default share expiry
  - the node id, and a button to make a new one
  - the self-hosted relay guide (§8.1)
- Saved in `<data dir>/p2p/config.json` by `p2p/config.rs`, not in the workspace: it belongs to the device. A broken or invalid file falls back to the defaults.
- **Deviation from §8: sharing is on by default.** The node only runs on demand, and M1 and M2 already worked without a switch, so "off" would hide features users already have. Turned off: the library's share and receive buttons are hidden, the node stops, transfers are aborted, and shares are kept (they still expire, and are served again once sharing is back on).
- How the endpoint is built: `presets::Minimal`, plus the chosen relay mode, plus:
  - n0 DNS: the same publisher and resolvers as the `N0` preset, so the defaults behave as before
  - Mainline DHT: `iroh-mainline-address-lookup` 0.6.1
  - mDNS: `iroh-mdns-address-lookup` 0.6.1, always on. If the endpoint cannot bind with it (e.g. no multicast), it starts again without mDNS and logs the error.
- LAN only turns off relays, n0 DNS, the DHT and port mapping. Share codes then hold only private, loopback and link-local addresses, so a code shows no public IP.
- Changing the relay or lookup settings restarts the node. Pending previews are dropped, and the codes of current shares are remade with the new address. Old codes still work when the node id can be resolved, but they name the old relay. If books are being received, the restart waits until those transfers end; the page says so.
- New node id: refused during a transfer. It stops every share and deletes `secret.key`; a new key is made at once.
- Lifecycle fix: node restarts no longer start a second sweeper (`sweeping` flag).
- `share_create` uses the display name and the default expiry when the dialog passes none. The share dialog preselects the default expiry, and the receive dialog uses the relay limit from the settings.
- Tests:
  - Rust: 24 in `p2p`, one of them ignored. New: config checks, saving and loading, the network for each setting, and the addresses of a LAN-only node.
  - The by-hand `over_the_internet` test passes with the new endpoint builder.
  - Frontend: `src/share/SharingSettings.test.tsx` covers saving your own relays, LAN only hiding the relay and lookup settings, refused settings, a new node id after confirming, and relay URL parsing and limits.
- Size of the two lookup crates, measured on 2026-12-19 by building M5 without them (mDNS and the DHT stubbed out): +0.95 MiB on the executable, +0.44 MiB on the deb and rpm, +0.34 MiB on the AppImage.

### M4 implementation notes (2026-12-18, `p2p` branch)

- **A protocol of mdSilo's own** (`p2p/offer.rs`, ALPN `mdsilo/offer/1`). Each connection carries one request on one stream, as JSON (at most 64 KiB), and gets one answer.
  - `hello` answers with the display name and whether the device takes offers.
  - `offer` carries `{ ticket, fromName, titles, size }` and answers `{ accepted, reason }`. The reason is `declined`, `off`, `busy`, `timeout` or `invalid`.
  - An offer that is accepted is then previewed and received like any share code, with the same relay policy, inbox and import.
- **Sending**: the share dialog has two tabs, *Share code* and *Send to a device*.
  - The device list shows *My devices* (from the settings, reached by node id, nearby or over the internet through the address lookup) and *Nearby devices* (found by mDNS, polled every 3 seconds; a device that is not receiving cannot be picked).
  - Sending makes a share that lasts an hour (listed in *Shared books* as "Sent to …"), offers it, and waits for the answer. If it is not accepted, the share stops at once.
  - A nearby device can be added to *My devices* from the list.
- **Receiving**: the setting *Receive books sent by other devices* (off by default) keeps the node running while mdSilo is open, so the devices nearby find it.
  - Offers reach the frontend as `p2p://offer`. `OfferPrompt` (mounted in `App.tsx`, desktop only) asks "<name> wants to send you N books", with an option to make the sender one of *My devices*.
  - Offers from *My devices* are accepted at once, and the receive dialog opens and receives by itself (it still asks before going over a relay past the limit).
  - With no workspace open, offers are declined. An offer not answered in 2 minutes is declined, and the prompt goes away.
  - The library refreshes when books arrive (`mdsilo:books-received`).
- **mDNS**: now under mdSilo's own service name `mdsilo1`, so only mdSilo nodes are found. The display name is not put in the lookup's user data, because that would also be published to n0 DNS and the DHT; a `hello` asks for it, and hellos are cached for 30 seconds. The mDNS service is built after the endpoint binds; if it cannot run, it is left out and the error logged.
- **My devices**: in Settings > Sharing, added by node id (64 hex digits, not this device's own) and a name, or from the nearby list or an offer. At most 32. Ids are checked and normalised in Rust.
- **Not done**: the embedded `iroh-relay`, the optional part of M4. It would pull in the relay server and its TLS and ACME stack for few users, and a relay of one's own (§8.1) already covers the need. Left for later, if asked for.
- Tests:
  - Rust: 29 in `p2p`, two of them ignored. New:
    - the offer protocol over loopback: hello, declined while not receiving, accepted, declined, another node's share refused, a broken ticket refused
    - device checks in the config
    - offer tidying and request parsing
    - the ignored `finds_nodes_nearby` (two nodes found by mDNS and greeted), run by hand and passing
  - Frontend:
    - `OfferPrompt.test.tsx`: ask then accept and add as my device, decline, accepted at once from my devices, declined with no workspace
    - `ShareDialog.test.tsx`: sent and accepted; declined because the device does not receive, then back
    - a test of adding a device in `SharingSettings.test.tsx`

### M5 implementation notes, step C1 (2026-12-18, `p2p` branch)

- Circles without iroh-docs, see "As implemented" in §16.2 and §16.4.
- Rust: `p2p/circle.rs` (the model, signing and verifying, invites, the store, search, the sync protocol; no Tauri) and `p2p/circles.rs` (commands).
- Commands: `circle_list`, `circle_create`, `circle_invite` (member or read-only), `circle_join`, `circle_leave`, `circle_publish`, `circle_unpublish`, `circle_search`, `circle_sync`, `circle_download`, plus the `p2p://circles` event when a catalog changes.
- Invites: `mdsilo-circle:` followed by base64url bytes: a format byte (2), the postcard-encoded `{ access, creator, name, peers }`, and a 4-byte checksum that catches a cut or mistyped code. `access` is the circle's secret key (its id follows from it) or, for a read-only invite, only the id. Invites made up to 0.8.4 are base64url JSON `{ circle, name, creator, secret?, peers }` and are still read; those versions cannot read the new ones. `peers` holds the inviter's address, the first node to sync with. A JSON invite whose secret is not the circle's key is refused.
- Lifecycle: the node runs while this device is in a circle (so it can sync and serve), only while mdSilo is open.
- Publishing: a library book is imported in place (by reference) and kept by a tag `circle/<id>/<hash>`. Its entry goes into this device's catalog (title, authors, format, size, file name, partial MD5). The book is then served as a single blob. Withdrawing or leaving drops the tag, and leaving first syncs an empty catalog to the members reached.
- Entries are checked: a BLAKE3 hash, a non-empty title, a book file name, a size within 512 MiB, at most 4 KB. Others are left out, and so are duplicates; at most 10,000 per member, 8 node ids per profile.
- The creator's meta (name, description, `blocked`) is trusted only from the creator's author, as given in the invite. Removed members' entries are not shown. The UI to remove members comes in C2; the data model and the filtering are already in place and tested.
- Downloads: from one holder at a time, trying the next one if a holder cannot be reached. They use the same relay policy as share codes, report progress through `p2p://progress`, can be cancelled with `receive_cancel`, and go through the inbox and `importBookFile`.
- Frontend:
  - *Circles* in the library toolbar opens `CirclesDialog`: choose a circle or all; make one; join with an invite (with the notice of §16.7); invite as a member or read-only (text and QR); leave (after confirming); sync now. The search is local, results come with their holders and "In your library", and each book can be got or, if it is your own, withdrawn.
  - *Offer in a circle* in the library's selection toolbar opens `PublishDialog`.
- Not done in C1, left for C2:
  - multi-source downloads
  - online probing
  - "also offer this book"
  - the UI to remove members, and rebuilding a circle
  - covers
  - the download permission check: in C1, a published book is served to whoever asks for its hash, as with share codes. The nodes that synced a circle are already recorded for C2.
- Tests:
  - Rust: 32 in `p2p`, two of them ignored. New: entry checks; invites, including a forged secret; signatures (tampered, another circle's, no membership); joining as a member and read-only, publishing, merged search results, removed members' entries hidden, a non-creator's meta ignored, leaving.
  - The `shares_books_in_a_circle` integration test: A makes a circle and publishes a book; C joins with the invite, syncs, finds the book and gets it from A; A withdraws it, C learns of the change by syncing, and a fresh node can no longer get the book.
  - Frontend: `CirclesDialog.test.tsx` covers making a circle and its invites, joining, getting a book with and without the relay question, withdrawing, and searching.

### M5 implementation notes, step C2 (2026-12-18, `p2p` branch)

- **Who may download** is checked by the node, per request: the blob guard is told the node of each connection (`ConnectMode::Notify`), and serves a single blob of a circle if this device publishes it there (the book or its cover), and the node asking is a member's: in a member's profile, or it synced the circle with this node (which needs the circle id, i.e. an invite), and not in the profile of a member the creator removed. Circle books are no longer in the share allow-list, so a hash alone is not enough any more.
- **Online probing**: `circle_online` syncs the circle with its members at once (at most 20, 3 seconds each) and returns, by node id, how each was reached (`lan`, `direct`, `relay`). The probe also tells each member that this node is in the circle, so it serves this node. The dialog probes when it opens and on *Sync now*; members show online, online nearby, through a relay, or offline.
- **Downloads**: `circle_download` probes the holders first. With none online it says so; with only relayed ones and a book above the relay limit it stops with the relay question. With one holder it downloads as in C1. With several it uses iroh-blobs' `Downloader` with `SplitStrategy::Split` over all of them (direct ones first, relayed ones only if allowed), and falls back to one holder at a time if that fails. The addresses known from invites and catalogs go into a `MemoryLookup` so the downloader can reach holders by node id alone, also in LAN-only mode.
- **Also offer it**: after a book is got, a button offers your copy in the same circle (not shown in read-only circles), so later downloads have more sources.
- **Members**: `circle_members` lists the members whose catalogs are known (name, devices, books, removed, creator, you). The creator can *Remove* a member and *Let back* one (`circle_block`, writing `blocked` in the creator's catalog meta), then the change syncs.
- **Rebuilding**: `circle_rebuild` (creator only) makes a new circle with the same name and description, copies your entries into it and re-tags their blobs, withdraws them from the old circle (synced to the members reached), then leaves the old one. The dialog warns first and shows the new circle's invite. Nobody else is in the new circle until invited.
- **Covers**: when publishing, the book's cover is shrunk to a JPEG of at most 32 KB (240, 180, then 120 px high), stored and tagged for the circle, and its hash written in the entry (`cover`). `circle_cover` returns it as a data URL, from the store or else from a holder; the dialog caches covers by hash. The entry also gets the book's first language.
- Commands added: `circle_online`, `circle_members`, `circle_block`, `circle_rebuild`, `circle_cover`.
- Tests:
  - Rust: 32 in `p2p`, two of them ignored. New in `circle.rs`: members, removing (creator only; the creator cannot be removed), rebuilding, `may_get` (published, member by profile or by sync, removed members refused), covers in entries and kept keys.
  - `shares_books_in_a_circle` now also checks: a node outside the circle is refused the book; member E is refused while removed; once let back, E gets the book from A and B at once; after A withdraws it, B is the only holder left.
  - Frontend: `CirclesDialog.test.tsx` adds online status, covers, "Also offer it", removing a member, and rebuilding.
- Not done: the large-circle notice (§16.7) and filters by format and language in the search, both done afterwards (see below); multi-source downloads for share codes, decided against (§13.5).

### Gaps closed (2026-12-19, `p2p` branch)

Two parts of §6 that M1 and M2 left out, and the rest of C2.

- **Annotations only** (§6.2, step 3): the preview has a checkbox per book. Books already in the library (by partial MD5) start unticked, the others ticked. The items received are the books ticked, plus the annotations of those and of the books in the library; a book that is in the library and unticked, with annotations in the share, shows "Its annotations only". *Receive* is disabled when nothing would be received. The relay limit and the progress count only what is received.
  - `receive_start` takes `items`, the names of the manifest items to get (all if left out). Getting all still uses `fetch`; getting some sends one request of the hash seq with only those children, less what is in the store already.
  - Annotations whose book is not got come back with `forName` empty and `book` (their book's name in the manifest). The frontend puts them beside the reader's copy, found by its partial MD5 in the library, with the same rule as before (its annotations file if it has none, else `<book>.from-<sender>.md`).
- **Download limit** (§6.1): *Got by* in the share dialog: anyone with the code (the default), or 1, 2, 3, 5 or 10 devices (`share_create`'s `maxDownloads`, at most 100).
  - A device is counted once, by the node id its connection proves, when a request of the share reaches one of its files: the hash seq with any child past the manifest, or a file as a single blob. A preview (names and manifest) is not counted. A transfer that fails afterwards still counts.
  - Once the limit is reached, other devices are refused, previews included; the devices counted can still preview and receive it, e.g. to go on after a relay stop. The share stays until it expires or is stopped.
  - The blob guard decides and counts under one lock, so two devices at once cannot both pass the last place. Counts go to `shares.json` (`downloadedBy`) through a channel; a new allowance (a share made, stopped or expired) keeps the counts made meanwhile.
  - *Shared books* shows "Got by N of M devices" ("used up" at the limit).
  - Books sent to a device (M4) are shared for that device only: a limit of 1.
- Tests:
  - Rust: 35 in `p2p`, two of them ignored. New: in `shares.rs`, counting the devices of a limited share and a share any may get winning over a limited one with the same book; in `node.rs`, `limits_the_devices_that_get_a_share` (two receivers over loopback, the second refused once the first got the book, the count kept through a new allowance), and the annotations-only receive in `receives_annotations_with_their_book` (the book not fetched, annotations of no book of the share refused).
  - Frontend: `receive.test.ts` (choosing what to get), `ReceiveDialog.test.tsx` (a book in the library unticked unless chosen, annotations only), `ShareDialog.test.tsx` (a limit of 2 devices).
  - Manual checklist: items 5a, 7 and 7a in `docs/p2p-testing.md`.

- **Circles, the rest of C2** (§16.4, §16.7): filters by format and language in the circles' search, and the large-circle notice, as described there. Tests: Rust 36 in `p2p` (new: `filters_books`, and filtered searches and facets in `joins_publishes_and_searches`); frontend: `CirclesDialog.test.tsx` (filtering, filters hidden with nothing to choose, the notice above 500 members). Manual checklist: item 50.
- **Decided against**: multi-source downloads for share codes (§13.5).
- **The rustls warning** of M1 and M2 is gone: the Edge voices (`tts/edge.rs`) now use rustls' aws-lc-rs provider, already in the app through reqwest and iroh, instead of ring's deprecated one.

## 15. Tests

- **Unit tests** (Rust, in `src-tauri/src/p2p/`): manifest parsing and version compatibility, file name cleaning (`../../x`, absolute paths, Windows reserved names), share expiry and download counting, DRM detection.
- **Integration tests**: two Endpoints in one process, relays off, local addresses only; share a test EPUB → receive → compare bytes; requests after stopping must fail. iroh has test utilities and a local relay; use them as the version allows.
- **Frontend tests** (vitest): dialog states (preview → confirm → progress → done or failed), entry points hidden on the web.
- **Manual checklist** (in `docs/p2p-testing.md`): two machines on one LAN; across networks (home broadband ↔ phone hotspot); the relay limit prompt; stopping or losing the network mid-transfer; expired codes; a book already in the library.

## 16. Circles: search and download in invite-only groups

### 16.1 What

A circle is an **invite-only** group, such as a reading club, a lab, or friends. Members publish the books they are willing to share into the circle's **catalog**, which syncs to every member. Members search the catalog locally, then download from holders who are online.

- No network-wide search and no public directory of circles. Joining needs an invite.
- Only catalog entries sync between members; books themselves still move peer to peer, only when downloaded.
- Search is entirely local; search terms are sent to nobody.

### 16.2 The catalog in iroh-docs

- **Each circle is an iroh-docs namespace** holding its catalog entries. iroh-docs syncs them between members (over iroh-gossip), with entry content in iroh-blobs.
- **Authors**: each member has an author key per device, and entries are signed. An iroh-docs entry is identified by namespace + author + key, so members' entries do not overwrite each other, and nobody can write as someone else. Check the exact delete and overwrite semantics against the version in use.
- **Two kinds of invites**:
  - Member invite: write capability, can publish books.
  - Read-only invite: can search and download, cannot publish.
- **Creator**: the circle's metadata records the creator's author id; management entries are honored only from that author (§16.6).

**Key conventions** (each under its own author):

| Key | Content | Written by |
|---|---|---|
| `meta/circle` | circle name, description, creator author id, format version | creator |
| `meta/blocked/<author id>` | a removed member | creator |
| `member/profile` | display name, node ids of this author | each member |
| `book/<BLAKE3>` | catalog entry (§16.3) | publisher |

**As implemented (C1): not iroh-docs.** iroh-docs 0.101.0, its latest release, depends on iroh-blobs 0.103 and iroh-gossip 0.101, while mdSilo uses iroh-blobs 0.105 (§13: the latest). Going back two versions would lose fixes the app relies on: streamed tag listings, garbage-collection fixes, syncing an import before it counts as complete. Running both versions would ship two blob stores and two redb versions, both registering the blobs ALPN. So `p2p/circle.rs` implements the same model on its own:

- A circle is an ed25519 key, and its public key is the circle id. Knowing the id lets a node sync the catalog (read); holding the secret key lets it publish (write), as with an iroh-docs namespace. Member invites carry the secret, read-only invites only the id.
- Each member has an author key per circle. Its catalog (profile, books, and for the creator the circle's meta) is one signed document with a sequence number. It also carries a membership signature, by the circle's key over the author, so only a writer can make one. The keys of the table above become fields of that document: `meta` (the creator's only), `profile`, `books`.
- Syncing (`mdsilo/circle/1`, one stream, framed JSON): the asking node sends what it has (author → seq), the other answers with the newer catalogs and what it has, and the asker pushes back what it has newer. Catalogs are verified on receipt and kept only if newer. The catalogs go in frames of about 4 MiB (`more` tells another follows; a catalog bigger than that alone), so a large circle still syncs; a node says in its `Hello` (and the answer in its `Reply`) that it takes batches, and a node of the first version, which does not, gets all in one frame as before. The first frame of a stranger is at most 2 MiB; a sync is answered within 180s, 32 at once at most. Frames are deflated (flate2) to a node that says in its `Hello` or `Reply` that it reads them (`deflate`): the high bit of a frame's length marks it, it is inflated to the frame limit at most, and a frame no smaller deflated, or under 1 KiB, goes as it is; a node of an older version is sent plain JSON. Not done: sending only what changed in a catalog (a book added re-sends the member's whole catalog, deflated); its design is in §16.11.
- No gossip: a node syncs with the members it can reach (their node ids from the profiles, plus the inviter) when it starts, when it joins or publishes, and every 5 minutes. The bidirectional exchange spreads changes in both directions.

### 16.3 Catalog entry

```json
{
  "version": 1,
  "title": "Moby Dick",
  "authors": ["Herman Melville"],
  "lang": "en",
  "format": "epub",
  "size": 1234567,
  "name": "Moby Dick.epub",
  "bookHash": "<partial MD5, as book_hash>",
  "cover": "<optional: BLAKE3 of a cover thumbnail, ≤ 32 KB>",
  "publishedAt": "2026-12-18T10:00:00Z"
}
```

- The BLAKE3 in the key is the book file's hash, verified on download.
- Limits: at most 4 KB per entry, 10,000 entries per member. Malformed or oversized entries are ignored and not indexed.
- No annotations: they are still shared by hand with a share code (§6).

### 16.4 Local index and search

- On iroh-docs sync events (entries added, changed or deleted), update `circles-index/`, a separate tantivy index (with jieba), **entirely apart from the workspace search index**.
- Searchable: title, author. Filters: circle, format, language.
- Books with the same BLAKE3 merge into one result, showing how many hold it.
- Entries by members removed by the creator (`meta/blocked/`) are not indexed.
- Online status: when results show, try connecting to the first holders concurrently (at most 20, 3-second timeout) and show who is online. No resident presence broadcast.
- The index can be rebuilt from iroh-docs any time, e.g. on a format version change.
- **As implemented (C2)**: online status is probed per circle, not per result: when the dialog opens and on *Sync now*, every member reachable is synced with (at most 20, 3 seconds each), which also tells it this device is a member.
- **As implemented**: new books. When a sync brings catalogs, the books not seen before in the circle are noted with the time (`circles/<id>/seen.json`; those gone forgotten, so a book withdrawn and offered again is new again). Closing the *Circles* dialog marks the circles looked at (`circle_viewed`, `viewedAt` in `circle.json`); a book of others seen since is new: marked in the results, counted beside the circle's name, and a *New books only* filter (`newOnly`) shows them alone. Nothing is new before the circle was first looked at, so the books there on joining are not; nor are the books of circles kept by an older version.
- **As implemented**: filters by format and language (`circle_search`'s `filters`), shown beside the search box when the books offer a choice; the values come from `circle_facets` (the formats and languages of the books, sorted). A language is matched by its first subtag, any case, so `en` takes `en-US` too.
- **As implemented (C1)**: no tantivy index. The catalogs are kept verified in memory and on disk (`circles/<id>/catalogs/`), and searched by matching every word, case-insensitively, as a substring of title, authors and file name; this also works for CJK text without word breaking. That is fast enough for tens of thousands of entries. A tantivy index can come later if circles get big.

### 16.5 Downloads (multi-source)

- The flow is §6.2's: preview, confirm, download, verify, clean names, import into `reading/`.
- **Multi-source**: when several holders of a book are online, use iroh-blobs' multi-source download (API per the version in use). Prefer LAN and direct; sources through a relay are subject to §7's limit.
- **Who may download**: a holder serves a book it published in a circle only to that circle's members, i.e. when the requester's node id is in the `member/profile` of a member of that circle who has not been removed.
- After a download, ask "Also offer this book in this circle?", unticked by default. If ticked, the same catalog entry is written under your own author.
- **As implemented (C2)**: iroh-blobs' `Downloader` with `SplitStrategy::Split` when several holders are online. The member check is done per connection by the blob guard: the node is a member if it is in a non-removed member's profile, or if it synced the circle with this node. "Also offer" is a button shown after the book is added, rather than a checkbox.

### 16.6 Members and management

| Action | How |
|---|---|
| Create a circle | new iroh-docs namespace, write `meta/circle` |
| Invite | a member or read-only invite (text + QR) |
| Publish or withdraw a book | write or delete `book/<BLAKE3>` under your author; the blob is kept by one tag per circle, collected after withdrawal |
| Remove a member | the creator writes `meta/blocked/<author id>`: other members' clients ignore their entries and stop serving them |
| Leave a circle | delete your entries, the local namespace and the index |

**Limitation**: an iroh-docs write capability **cannot be revoked** once given. A removed member can still read the catalog and keep writing (only ignored by others). To remove them for good, "rebuild the circle": the creator makes a new namespace and sends new invites to the remaining members; the old circle is abandoned. The UI must say so.

**As implemented (C2)**: *Members* in the circle's panel lists the members; the creator can remove one and let them back. The members' apps refuse every node id a removed member's catalogs ever told (kept in `circles/<id>/nodes.json`), not only the ones its latest catalog tells; a removed member with a new node id is not known, so only rebuilding shuts out someone who does not play along. *Rebuild the circle* makes the new circle with the creator's books, withdraws them from the old one and leaves it, then shows the new invite.

### 16.7 Privacy and risks

- Members of a circle see your display name, node id and the books you published; when downloading, the peer also sees your IP.
- What a member downloads is not visible to others; only the holder connected to knows.
- Search is local; search terms never leave the device.
- No public circle directory and no cross-circle search. On joining, a notice: "Members are responsible for what they share in a circle. Share only books you have the right to share."
- For large circles (e.g. over 500 members), a notice: the bigger the circle, the closer it is to sharing publicly. As implemented: shown in the circle's panel above 500 members (`LARGE_CIRCLE`).

### 16.8 Steps

| Step | Content |
|---|---|
| **C1 Catalog and search** | add `iroh-docs` and `iroh-gossip`; create, both invites, join, leave; publish and withdraw; entry format and limits; local index and search UI; single-source download |
| **C2 Downloads and management** | multi-source downloads; online probing; "also offer this book"; removing members and rebuilding circles; download permission checks; cover thumbnails |

### 16.9 Rust commands

| Command | Arguments → result |
|---|---|
| `circle_create` | `name, description` → `Circle` |
| `circle_invite` | `circleId, readOnly` → `ticket` |
| `circle_join` | `ticket` → `Circle` |
| `circle_leave` | `circleId` |
| `circle_list` | → `Circle[]` |
| `circle_publish` / `circle_unpublish` | `circleId, paths[]` |
| `circle_search` | `query, filters` → `CircleBook[]` (each with its holders) |
| `circle_probe` | `blake3, holders[]` → holders online |
| `circle_download` | `circleId, blake3` → download id; progress through `p2p://progress` |
| `circle_block` | `circleId, authorId` (creator only) |

As implemented: `circle_publish` takes library items (path, title, authors); `circle_download` takes a download id made by the frontend, the circle and the hash, and `relayOk`; there is no `circle_probe`, but `circle_online(id)` (node id → path kind), and also `circle_sync`, `circle_members`, `circle_block(id, author, blocked)`, `circle_rebuild`, `circle_cover`, `circle_facets(circle)` (the formats and languages to filter `circle_search` by), and `circle_viewed(ids)` (the circles looked at: their books no longer new).

### 16.10 Tests

- **Unit tests**: entry parsing and limits, key conventions, entries of removed members not indexed, download permission checks.
- **Integration tests**: three nodes in one process: A creates a circle and invites B and C, A publishes a book, C finds and downloads it; after A removes B, B's entries do not show for C, and B cannot download from C.
- **Manual tests**: two machines, one circle; whether the catalog catches up after going offline and back; dropping one source mid-download in a multi-source transfer.

### 16.11 Catalog diffs (design, not built)

**Why**: a member adding or removing one book re-signs its whole catalog, and every sync sends it whole again. Deflated, a full catalog (10,000 entries, up to about 40 MiB of JSON) is still several MiB, sent to every member, by every member that relays it. A diff sends the few KiB that changed.

**The constraint**: the author signs the exact bytes of `payload`. A receiver must end with those bytes, byte for byte, to check the signature; and the node sending a catalog has only its latest version, often not the author's (catalogs are relayed), so it cannot compute "what changed since your version".

**Chosen: chunks of the payload, by content (rsync-like)**, in the sync protocol only. The catalog format, its signing and `FORMAT_VERSION` stay as they are.

1. A payload is cut into chunks by content (a gear rolling hash, FastCDC style: 2 KiB at least, 8 KiB on average, 32 KiB at most, the parameters fixed by the protocol). A book added or removed changes the chunks around it and the head of the payload (`seq`, `updatedAt`); the rest cut the same way in both versions. Each chunk is named by its BLAKE3 hash, 16 bytes.
2. Negotiated like batches and deflate: `Hello` and `Reply` get `chunks: 1`; a node not telling it gets whole catalogs, as now.
3. Pull (the `Reply`): for a catalog newer than the asker's, where the asker has a version of that author (`have` names it) and the payload is over 64 KiB, the answerer sends a reference instead: `{ author, seq, len, membership, sig, chunks: [hash…] }` (10,000 entries: about 5,000 chunks, 80 KiB of hashes). Other catalogs go whole.
4. The asker cuts the payloads it holds of the circle into chunks (any author: entries moved between catalogs are found too), looks up the hashes of each reference, and sends one `Want { chunks }` after the last `Reply` frame; the answerer sends `Chunks { data, more }` in batches of `BATCH_BYTES`, deflated like other frames.
5. The asker puts each payload together, checks its length, then verifies it as any catalog: the author's signature over the whole payload is what makes it trusted, the chunk hashes only find bytes. A payload that does not verify (a chunk the answerer no longer has, a collision, a lie) is dropped, and the next sync with that node asks for the author whole (the author left out of `have`).
6. Push stays whole, deflated: it needs one round trip more, and every node pulls on its own every few minutes, so the push only gets ahead of what the next pull brings.

**Costs**: one round trip more per sync that uses references; cutting and hashing the payloads (BLAKE3 and the rolling hash over 40 MiB: tens of ms, in `spawn_blocking`, cacheable by author and seq); about 400 lines in `circle.rs`, and tests (a book added in the middle, at the end, removed; relayed catalogs; a chunk missing; a payload that does not verify; mixed versions).

**Gain**: one book added to a catalog of 10,000 entries: about 80 KiB of hashes and 2–3 chunks, against several MiB deflated. Small catalogs (under 64 KiB) gain nothing and go whole.

**Not chosen**:
- Entry-level diffs (each entry with the `seq` it was added at, removals kept as tombstones, entries sorted so the payload can be built again): a new catalog format and `FORMAT_VERSION`, the payload rebuilt exactly by every version or the signature fails, tombstones to prune.
- Keeping old versions of each catalog to diff against: the memory of each catalog several times over, and still nothing to diff against for a receiver further behind.
