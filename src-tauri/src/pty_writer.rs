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

#[cfg(all(feature = "test-bridge", debug_assertions, any(target_os = "macos", windows)))]
#[path = "pty_trace.rs"]
pub(crate) mod trace;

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
    Ok(Box::new(Input(unsafe { std::fs::File::from_raw_fd(copy) })))
}

/// What a terminal holds unread before a write into it waits (macOS's
/// `TTYHOG` less two).
#[cfg(unix)]
const HELD_UNREAD: usize = 1022;

/// A write hands over what the terminal has room for, or, with no room for a
/// moment, says `Interrupted`, which `write_all` takes as "try again" and
/// `pty_io`'s thread as its turn to see whether the session was closed.
/// Closed, it writes nothing more: a write already waiting in the system
/// would go on feeding a program that outlives the hangup.
///
/// One write can still wait inside the system, on this session's thread only:
/// with the terminal in line mode and a whole line unread, the system doesn't
/// count a line begun after it, so there is less room than it says.
#[cfg(unix)]
struct Input(std::fs::File);

/// Its session is closed: a write that was under way then is dropped too.
#[cfg(unix)]
impl Drop for Input {
    fn drop(&mut self) {
        use std::os::fd::AsRawFd;
        drop_unread(self.0.as_raw_fd());
    }
}

#[cfg(unix)]
impl Write for Input {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        use std::os::fd::AsRawFd;
        let fd = self.0.as_raw_fd();
        let mut room = libc::pollfd { fd, events: libc::POLLOUT, revents: 0 };
        // SAFETY: `fd` is ours and open; the call only fills what it is given.
        let unread = match unsafe { libc::poll(&mut room, 1, 50) } {
            0 => return Err(io::ErrorKind::Interrupted.into()),
            n if n < 0 => return Err(io::Error::last_os_error()),
            _ => unread(fd).ok_or_else(io::Error::last_os_error)?,
        };
        let fits = HELD_UNREAD.saturating_sub(unread).max(1);
        let wrote = self.0.write(&buf[..buf.len().min(fits)])?;
        #[cfg(all(feature = "test-bridge", debug_assertions, any(target_os = "macos", windows)))]
        trace::wrote(fd, &buf[..wrote]);
        Ok(wrote)
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// How many bytes the program in the terminal behind `fd` hasn't read.
#[cfg(unix)]
pub(crate) fn unread(fd: std::os::fd::RawFd) -> Option<usize> {
    let mut unread: libc::c_int = 0;
    // SAFETY: an open terminal of ours; the call only fills `unread`.
    (unsafe { libc::ioctl(fd, libc::FIONREAD, &mut unread) } == 0).then_some(unread.max(0) as usize)
}

/// Drops what the terminal behind `fd` holds and its program hasn't read: a
/// session being closed gets nothing more, whatever it does before it ends.
#[cfg(unix)]
pub(crate) fn drop_unread(fd: std::os::fd::RawFd) {
    let input: libc::c_int = 1; // FREAD
    // SAFETY: an open terminal of ours; the call only reads `input`.
    if unsafe { libc::ioctl(fd, libc::TIOCFLUSH, &input) } != 0 {
        log::warn!("pty: its unread input was not dropped: {}", io::Error::last_os_error());
    }
}

/// ConPTY's writer is the plain input pipe: it sends nothing when dropped.
#[cfg(windows)]
pub(crate) fn writer(master: &dyn MasterPty) -> io::Result<Box<dyn Write + Send>> {
    master.take_writer().map_err(io::Error::other)
}

#[cfg(test)]
#[path = "pty_writer_tests.rs"]
mod tests;
