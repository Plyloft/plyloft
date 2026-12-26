//! The local channel of one Claude session on a Mac: a socket in a folder
//! only this account can open, which listens to one caller, the helper that
//! this very Claude started as its hook. Another terminal's agent, another
//! program and a web page are no such process.

use std::io::{BufRead, BufReader, Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use super::{Hub, Line, Why, TO_CONFIRM, TO_SHOW, WAIT};

const MAX_QUESTION: u64 = 512 * 1024;
/// Claude asks one thing at a time; a few at once is already odd.
const AT_ONCE: usize = 4;

/// What the session keeps while its channel lives.
pub(super) type Place = tempfile::TempDir;

pub(super) struct Endpoint {
    listener: UnixListener,
    socket: PathBuf,
    helper: PathBuf,
}

impl Endpoint {
    /// The folder is the caller's to keep: the channel goes with it.
    pub(super) fn open(helper: PathBuf) -> Option<(Self, Place)> {
        let dir = tempfile::Builder::new().prefix("ply-ask-").tempdir_in("/private/tmp").ok()?;
        std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o700)).ok()?;
        let socket = dir.path().join("channel");
        let listener = UnixListener::bind(&socket).ok()?;
        listener.set_nonblocking(true).ok()?;
        Some((Self { listener, socket, helper }, dir))
    }

    pub(super) fn helper(&self) -> Option<&str> {
        self.helper.to_str()
    }

    pub(super) fn socket(&self) -> Option<&str> {
        self.socket.to_str()
    }

    pub(super) fn start(self, hub: Hub, pty: String, claude: u32) {
        let helper = self.helper.clone();
        let (noted, of) = (hub.clone(), pty.clone());
        self.serve(hub, pty, move |stream| {
            let its = is_its_hook(stream, claude, &helper);
            // Our own helper, from under another program: the person's own
            // launcher. Refused all the same.
            if !its && is_helper(stream, &helper) {
                noted.note(&of, Why::Launcher);
            }
            its
        });
    }

    pub(super) fn serve(self, hub: Hub, pty: String, allowed: impl Fn(&UnixStream) -> bool + Send + 'static) {
        let _ = std::thread::Builder::new().name("inbox-ask".into()).spawn(move || {
            let busy = Arc::new(AtomicUsize::new(0));
            // The session's end, and Plyloft's, take the folder away.
            while hub.0.state.lock().dirs.contains_key(&pty) {
                if !ready(self.listener.as_raw_fd(), 500) {
                    continue;
                }
                let Ok((stream, _)) = self.listener.accept() else { continue };
                if busy.load(Ordering::SeqCst) >= AT_ONCE || !allowed(&stream) {
                    continue;
                }
                busy.fetch_add(1, Ordering::SeqCst);
                let (hub, pty, held) = (hub.clone(), pty.clone(), Arc::clone(&busy));
                let started = std::thread::Builder::new().name("inbox-question".into()).spawn(move || {
                    let _ = one(&hub, &pty, stream);
                    held.fetch_sub(1, Ordering::SeqCst);
                });
                if started.is_err() {
                    busy.fetch_sub(1, Ordering::SeqCst);
                }
            }
        });
    }
}

fn one(hub: &Hub, pty: &str, stream: UnixStream) -> Option<()> {
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(TO_CONFIRM)).ok()?;
    stream.set_write_timeout(Some(TO_CONFIRM)).ok()?;
    let mut line = Vec::new();
    BufReader::new(stream.try_clone().ok()?).take(MAX_QUESTION).read_until(b'\n', &mut line).ok()?;
    if line.last() != Some(&b'\n') {
        return None;
    }
    let asked = serde_json::from_slice(&line).ok()?;
    hub.hold(pty, &asked, &mut Socket(stream), WAIT, TO_SHOW);
    Some(())
}

struct Socket(UnixStream);

impl Line for Socket {
    /// The helper says nothing until it has the answer: anything to read
    /// before is its end.
    fn gone(&self) -> bool {
        ready(self.0.as_raw_fd(), 0)
    }

    fn give(&mut self, reply: &str) -> bool {
        if self.gone() || self.0.write_all(format!("{reply}\n").as_bytes()).is_err() {
            return false;
        }
        let mut got = [0u8; 1];
        self.0.read_exact(&mut got).is_ok() && got == *b"1"
    }
}

fn ready(fd: i32, wait_ms: i32) -> bool {
    let mut fd = libc::pollfd { fd, events: libc::POLLIN, revents: 0 };
    // SAFETY: one valid descriptor, owned by the caller for the whole call.
    unsafe { libc::poll(&mut fd, 1, wait_ms) > 0 }
}

/// The caller is Plyloft's helper, started by this Claude itself. Claude
/// gives a hook a process session of its own, so membership of the
/// terminal's session (Connect's check) would refuse it.
fn is_its_hook(stream: &UnixStream, claude: u32, helper: &Path) -> bool {
    let Some(pid) = crate::connect::peer_pid(stream) else { return false };
    claude > 1
        && parent_of(pid) == Some(claude)
        && crate::connect::process_path(pid).as_deref() == Some(helper)
}

fn is_helper(stream: &UnixStream, helper: &Path) -> bool {
    crate::connect::peer_pid(stream).is_some_and(|pid| crate::connect::process_path(pid).as_deref() == Some(helper))
}

pub(super) fn parent_of(pid: u32) -> Option<u32> {
    // SAFETY: proc_bsdinfo contains only plain integer fields and arrays.
    let mut info: libc::proc_bsdinfo = unsafe { std::mem::zeroed() };
    let len = std::mem::size_of_val(&info) as i32;
    // SAFETY: the OS writes at most len bytes into info.
    let n = unsafe {
        libc::proc_pidinfo(pid as i32, libc::PROC_PIDTBSDINFO, 0, std::ptr::addr_of_mut!(info).cast(), len)
    };
    (n == len).then_some(info.pbi_ppid)
}
