//! The orchestrator's own channel: Plyloft's helper in its terminal, and its
//! three tools. It is not Connect's: no chat can send it anything, and it can
//! send nothing to one.

use super::launch::Live;
use crate::connect::{caller, transport::confirmed};
use ply_channel::{Listener, Stream};
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::time::Duration;
use tauri::{AppHandle, Runtime};

pub(super) const SERVER: &str = "plyloft";
pub(super) const ALLOWED: &[&str] = &["mcp__plyloft__news", "mcp__plyloft__propose_message", "mcp__plyloft__propose_team"];
const MAX_CALL: u64 = 128 * 1024;
/// Longer than the window takes to say which chats there are.
const WRITE: Duration = Duration::from_secs(20);

#[derive(Deserialize)]
pub(super) struct Call {
    pub tool: String,
    #[serde(default)]
    pub args: Value,
}
/// What is answered, and what is noted once it arrived.
pub(super) type Answer = Result<(String, Box<dyn FnOnce()>), String>;

pub(super) struct Channel {
    listener: Listener,
    helper: caller::Helper,
}
impl Channel {
    pub(super) fn open() -> Option<Self> {
        let helper = caller::Helper::at(crate::platform::canonicalize(crate::mcp_launch::resolve_and_validate_sidecar().ok()?).ok()?)?;
        Some(Self { listener: Listener::bind().ok()?, helper })
    }
    pub(super) fn servers(&self) -> Option<Value> {
        let (cmd, at) = (self.helper.path().to_str()?, self.listener.address().to_str()?);
        Some(json!({"mcpServers": {SERVER: {"command": cmd, "args": ["--orchestrator", at], "timeout": 60_000}}}))
    }
    /// While its terminal is open. Claude may start the helper again.
    pub(super) fn start<R: Runtime>(self, app: AppHandle<R>, live: Live, pty: String, pid: u32) {
        let _ = std::thread::Builder::new().name("orchestrator".into()).spawn(move || {
            while live.of(&pty).is_some() {
                match self.listener.accept() {
                    Ok(stream) if caller::is_tiles(&stream, pid, &self.helper) => {
                        let _ = serve(stream, |call| super::tools::answer(&app, &live, &pty, call));
                    }
                    Ok(_) => {}
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(200)),
                    Err(_) => break,
                }
            }
        });
    }
}

pub(super) fn serve(mut stream: Stream, answer: impl Fn(Call) -> Answer) -> std::io::Result<()> {
    stream.set_nonblocking(false)?;
    stream.set_write_timeout(Some(WRITE))?;
    let mut reader = BufReader::new(stream.try_clone()?);
    loop {
        let mut data = Vec::new();
        reader.by_ref().take(MAX_CALL).read_until(b'\n', &mut data)?;
        if data.last() != Some(&b'\n') {
            return Ok(());
        }
        let Ok(call) = serde_json::from_slice::<Call>(&data) else { return Ok(()) };
        let (reply, arrived) = match answer(call) {
            Ok((text, arrived)) => (json!({"ok": true, "text": text}), Some(arrived)),
            Err(text) => (json!({"ok": false, "text": text}), None),
        };
        stream.write_all(format!("{reply}\n").as_bytes())?;
        confirmed(&stream, &mut reader)?;
        if let Some(arrived) = arrived {
            arrived();
        }
    }
}
