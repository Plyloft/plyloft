use std::io;
use std::os::fd::AsRawFd;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::UnixListener;
use std::path::{Path, PathBuf};

pub type Stream = std::os::unix::net::UnixStream;

/// Never blocks in [`Listener::accept`]. Dropping it removes the address.
pub struct Listener {
    _dir: tempfile::TempDir,
    listener: UnixListener,
    address: PathBuf,
}

impl Listener {
    pub fn bind() -> io::Result<Self> {
        let dir = tempfile::Builder::new()
            .prefix("ply-connect-")
            .tempdir_in("/private/tmp")?;
        std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o700))?;
        let address = dir.path().join("channel");
        let listener = UnixListener::bind(&address)?;
        listener.set_nonblocking(true)?;
        Ok(Self { _dir: dir, listener, address })
    }

    pub fn address(&self) -> &Path {
        &self.address
    }

    /// `WouldBlock` while nobody is there.
    pub fn accept(&self) -> io::Result<Stream> {
        self.listener.accept().map(|(stream, _)| stream)
    }
}

pub fn connect(address: &Path) -> io::Result<Stream> {
    Stream::connect(address)
}

/// Two connected ends, for tests.
pub fn pair() -> io::Result<(Stream, Stream)> {
    Stream::pair()
}

pub fn peer_pid(stream: &Stream) -> Option<u32> {
    let mut pid: libc::pid_t = 0;
    let mut len = std::mem::size_of_val(&pid) as libc::socklen_t;
    // SAFETY: getsockopt receives the exact writable pid size and a valid socket.
    let ok = unsafe {
        libc::getsockopt(
            stream.as_raw_fd(),
            libc::SOL_LOCAL,
            libc::LOCAL_PEERPID,
            (&mut pid as *mut libc::pid_t).cast(),
            &mut len,
        )
    };
    (ok == 0 && pid > 1).then_some(pid as u32)
}

/// Whether the other end is gone, or spoke out of turn: only asked while a
/// call is in flight, when it has nothing to say.
pub fn disconnected(stream: &Stream) -> bool {
    let mut fd = libc::pollfd {
        fd: stream.as_raw_fd(),
        events: libc::POLLIN,
        revents: 0,
    };
    // SAFETY: one valid descriptor, zero timeout. Only one call in flight.
    unsafe { libc::poll(&mut fd, 1, 0) > 0 }
}
