//! Where the HTTP clients start from, so that all trust the same roots.
//!
//! The certificates are verified by the system. Not on Android: that needs a
//! Kotlin component and JNI set up, and panics on the first connection without
//! them. The roots of Mozilla are built in instead, so a certificate the user
//! installed on the device is not trusted there.

#[cfg(target_os = "android")]
fn roots() -> impl Iterator<Item = reqwest::Certificate> {
  webpki_root_certs::TLS_SERVER_ROOT_CERTS
    .iter()
    .filter_map(|der| reqwest::Certificate::from_der(der).ok())
}

pub fn client_builder() -> reqwest::ClientBuilder {
  let builder = reqwest::Client::builder();
  #[cfg(target_os = "android")]
  let builder = builder.tls_certs_only(roots());
  builder
}

pub fn blocking_client_builder() -> reqwest::blocking::ClientBuilder {
  let builder = reqwest::blocking::Client::builder();
  #[cfg(target_os = "android")]
  let builder = builder.tls_certs_only(roots());
  builder
}
