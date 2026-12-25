//! The local channel between Plyloft and the Connect tools of one chat: one
//! listener per terminal, one client, newline-delimited JSON (what is said on
//! it belongs to the callers).
//!
//! macOS: a Unix socket in a private folder; [`Stream`] is the standard
//! library's own. Windows: a named pipe with the same calls. Connect does not
//! use the Windows half yet: nothing in the app opens it.
//!
//! [`peer_pid`] says who opened the other end. It is one clue for the caller
//! to check against the terminal's own processes, never proof on its own.

#[cfg(target_os = "macos")]
mod socket;
#[cfg(target_os = "macos")]
pub use socket::{connect, disconnected, pair, peer_pid, Listener, Stream};

#[cfg(windows)]
mod pipe;
#[cfg(windows)]
pub use pipe::{connect, disconnected, pair, peer_pid, Listener, Stream};

#[cfg(all(test, any(target_os = "macos", windows)))]
mod tests;
