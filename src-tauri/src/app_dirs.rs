//! The dirs of the user for the data and the cache of the app. Android has no
//! env variables for them, which `dirs` reads: android.rs asks the system.

#[cfg(not(target_os = "android"))]
pub use dirs::{cache_dir, data_local_dir, home_dir};

#[cfg(target_os = "android")]
pub use crate::android::{cache_dir, data_local_dir, home_dir};
