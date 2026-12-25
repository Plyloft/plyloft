//! 1.184.2: the one place a session's writer is made.
//!
//! portable-pty's own unix writer types a newline and an end-of-file into the
//! session when it is dropped (`UnixMasterWriter`'s `Drop`, 0.8.1). Closing a
//! session, or quitting, then pressed Enter on whatever Claude or Codex was
//! asking. Ours writes only what it is given, and closing it ends nothing: the
//! session's reader thread keeps the terminal open, so no hangup comes from
//! there (measured on macOS). What ends a session on unix are the signals of
//! `pty::end_sessions`; without them it would stay running.

use portable_pty::MasterPty;
use std::io::{self, Write};

/// The writer of `master`'s session. Dropping it closes its handle and sends
/// nothing.
#[cfg(unix)]
pub(crate) fn writer(master: &dyn MasterPty) -> io::Result<Box<dyn Write + Send>> {
    use std::os::fd::FromRawFd;
    let fd = master.as_raw_fd().ok_or_else(|| io::Error::other("the terminal has no descriptor"))?;
    // SAFETY: `fd` is open while `master` is borrowed; the copy is ours alone,
    // closed by the `File`, and no child inherits it.
    let copy = unsafe { libc::fcntl(fd, libc::F_DUPFD_CLOEXEC, 3) };
    if copy < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(Box::new(unsafe { std::fs::File::from_raw_fd(copy) }))
}

/// ConPTY's writer is the plain input pipe: it sends nothing when dropped.
#[cfg(windows)]
pub(crate) fn writer(master: &dyn MasterPty) -> io::Result<Box<dyn Write + Send>> {
    master.take_writer().map_err(io::Error::other)
}

#[cfg(test)]
#[path = "pty_writer_tests.rs"]
mod tests;
