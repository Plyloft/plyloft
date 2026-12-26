//! The local channel of one Claude session on Windows: a pipe only this
//! account can open, which listens to one caller, the helper that this very
//! Claude started as its hook. Who that is, Windows is asked
//! (`connect/caller.rs`): the number the pipe gives can be forged.
//!
//! One question at a time. A second helper finds the pipe busy, gives up after
//! a few seconds, and Claude asks that one in the chat.

use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::path::PathBuf;
use std::time::Duration;

use ply_channel::{disconnected, Listener, Stream};

use crate::connect::Helper;
use super::{Hub, Line, Why, TO_CONFIRM, TO_SHOW, WAIT};

const MAX_QUESTION: u64 = 512 * 1024;
const LOOK: Duration = Duration::from_millis(200);

/// What the session keeps while its channel lives. The pipe needs no folder:
/// it goes with the thread that listens, which ends once this is gone.
pub(super) struct Place;

pub(super) struct Endpoint {
    listener: Listener,
    helper: Helper,
}

impl Endpoint {
    pub(super) fn open(helper: PathBuf) -> Option<(Self, Place)> {
        Some((Self { listener: Listener::bind().ok()?, helper: Helper::at(helper)? }, Place))
    }

    pub(super) fn helper(&self) -> Option<&str> {
        self.helper.path().to_str()
    }

    pub(super) fn socket(&self) -> Option<&str> {
        self.listener.address().to_str()
    }

    pub(super) fn start(self, hub: Hub, pty: String, claude: u32) {
        let (noted, of) = (hub.clone(), pty.clone());
        let Self { listener, helper } = self;
        serve(listener, hub, pty, move |stream| {
            let its = crate::connect::is_started_by(stream, claude, &helper);
            // Our own helper in this terminal, from under another program: the
            // person's own launcher. Refused all the same.
            if !its && crate::connect::is_tiles(stream, claude, &helper) {
                noted.note(&of, Why::Launcher);
            }
            its
        });
    }

    #[cfg(test)]
    pub(super) fn serve(self, hub: Hub, pty: String, allowed: impl Fn(&Stream) -> bool + Send + 'static) {
        serve(self.listener, hub, pty, allowed);
    }
}

fn serve(listener: Listener, hub: Hub, pty: String, allowed: impl Fn(&Stream) -> bool + Send + 'static) {
    let _ = std::thread::Builder::new().name("inbox-ask".into()).spawn(move || {
        while hub.0.state.lock().dirs.contains_key(&pty) {
            match listener.accept() {
                Ok(stream) if allowed(&stream) => {
                    let _ = one(&hub, &pty, stream);
                }
                Ok(_) => {}
                Err(e) if e.kind() == ErrorKind::WouldBlock => std::thread::sleep(LOOK),
                Err(_) => break,
            }
        }
    });
}

fn one(hub: &Hub, pty: &str, stream: Stream) -> Option<()> {
    stream.set_read_timeout(Some(TO_CONFIRM)).ok()?;
    stream.set_write_timeout(Some(TO_CONFIRM)).ok()?;
    let mut line = Vec::new();
    BufReader::new(stream.try_clone().ok()?).take(MAX_QUESTION).read_until(b'\n', &mut line).ok()?;
    if line.last() != Some(&b'\n') {
        return None;
    }
    let asked = serde_json::from_slice(&line).ok()?;
    hub.hold(pty, &asked, &mut Pipe(stream), WAIT, TO_SHOW);
    Some(())
}

struct Pipe(Stream);

impl Line for Pipe {
    /// The helper says nothing until it has the answer: anything to read
    /// before is its end.
    fn gone(&self) -> bool {
        disconnected(&self.0)
    }

    fn give(&mut self, reply: &str) -> bool {
        if self.gone() || self.0.write_all(format!("{reply}\n").as_bytes()).is_err() {
            return false;
        }
        let mut got = [0u8; 1];
        self.0.read_exact(&mut got).is_ok() && got == *b"1"
    }
}
