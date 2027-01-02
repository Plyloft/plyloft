//! Every conversation an orchestrator was ever in, in any project, for good:
//! one empty file each, named by its id, in `orchestrator-conversations/` of
//! Plyloft's folder. They hold what every chat of a project answered, so
//! Plyloft never opens one as an ordinary chat, with tools: the orchestrator
//! it is of resumes it while it is on, and after that it is only read.
//! Files and not a list: there is nothing to parse, to trim, or to lose with
//! a project.

use crate::terminal_sessions::{every_record, SessionKind};
use chrono::{DateTime, Utc};
use serde_json::Value;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};

const DIR: &str = "orchestrator-conversations";
pub(super) const CLOSED: &str = "This was the orchestrator's chat. You can read it in History, but Plyloft doesn't resume it as an ordinary chat.";
/// Where its first message is, whatever Claude wrote before it. Longer without
/// one, when it began isn't known.
const HEAD: u64 = 32 * 1024 * 1024;

fn file(config: &Path, conversation: &str) -> Option<PathBuf> {
    let plain = !conversation.is_empty() && conversation.len() <= 100 && conversation.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    // As the disk takes it: an id in capitals opens the same conversation.
    plain.then(|| config.join(DIR).join(conversation.to_ascii_lowercase()))
}

pub(crate) fn note(config: &Path, conversation: &str) -> Result<(), String> {
    let path = file(config, conversation).ok_or("that isn't a conversation's id")?;
    std::fs::create_dir_all(config.join(DIR)).map_err(|e| e.to_string())?;
    std::fs::OpenOptions::new().create(true).append(true).open(path).map(drop).map_err(|e| e.to_string())
}

/// Where the disk doesn't say, it was.
pub(super) fn was_its(config: &Path, conversation: &str) -> bool {
    file(config, conversation).is_some_and(|path| path.try_exists().unwrap_or(true))
}

/// To be read only: no orchestrator that is on goes on in it.
pub(crate) fn closed(config: &Path, conversation: &str) -> bool {
    was_its(config, conversation)
        && !std::fs::read_dir(config.join("projects")).is_ok_and(|all| {
            all.flatten().any(|project| {
                let kept = super::read(&project.path());
                kept.consent.is_some() && kept.conversations.iter().any(|c| c == conversation)
            })
        })
}

/// What its own file says of how a conversation began.
#[derive(Debug, Default, PartialEq)]
pub(super) struct Began {
    at: Option<DateTime<Utc>>,
    /// Longer than what was looked at, with no date in it.
    unknown: bool,
    /// The one a `/branch` copied, with all that was said in it.
    pub from: Option<String>,
}

pub(super) fn began(transcript: Option<&Path>) -> Began {
    let mut began = Began::default();
    let Some(file) = transcript.and_then(|t| std::fs::File::open(t).ok()) else { return began };
    began.unknown = file.metadata().map_or(true, |m| m.len() > HEAD);
    for line in BufReader::new(file.take(HEAD)).split(b'\n').map_while(Result::ok) {
        let Ok(line) = serde_json::from_slice::<Value>(&line) else { continue };
        if let Some(at) = line.get("timestamp").and_then(Value::as_str).and_then(|t| t.parse().ok()) {
            began.at.get_or_insert(at);
            began.unknown = false;
        }
        began.from = line.pointer("/forkedFrom/sessionId").and_then(Value::as_str).map(str::to_owned);
        // The first message says it, not what Claude wrote before.
        if began.from.is_some() || line.get("type").and_then(Value::as_str) == Some("user") {
            break;
        }
    }
    began
}

/// A `/resume` typed in its terminal opens a conversation of something else:
/// one a tile was in, or whose first message is from before this terminal.
/// A `/clear` opens one that is neither.
pub(super) fn begun_elsewhere(config: &Path, conversation: &str, pty: &str, since: DateTime<Utc>, began: &Began) -> bool {
    was_its(config, conversation)
        || every_record(config).iter().any(|r| r.kind == SessionKind::Claude && r.cli_session_id.as_deref() == Some(conversation) && r.pty_id.as_deref() != Some(pty))
        || began.unknown
        || began.at.is_some_and(|at| at < since)
}
