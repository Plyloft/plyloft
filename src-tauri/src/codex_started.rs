//! Card 3.2a: the Codex conversations Plyloft starts itself (a card's
//! planning, a card's Builder), marked as it starts them, so none is taken
//! for a Terminals tile's and no conversation's messages are read to find out.
//!
//! Codex picks its own session id, so a start is known first by its PTY and
//! folder, then by the transcript it writes: the one its own process holds
//! open (macOS, [`look`]), or the one the planning found ([`wrote`]). Until
//! then it is [`unnamed`]: a conversation begun meanwhile in its folder can't
//! be told from a tile's.
//!
//! In memory only: these sessions end with Plyloft, and a tile is never
//! looked at against what was written before it started.

use std::collections::{HashMap, HashSet};
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use parking_lot::Mutex;

struct Start {
    /// Only a Mac is asked what it holds open ([`look`]).
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    pid: Option<u32>,
    /// Normalized.
    folder: PathBuf,
    /// Unix ms, before its program was started.
    began: i64,
    /// Once its program is gone.
    ended: Option<i64>,
    /// The transcripts it wrote, by file name (Codex puts the id in it).
    files: HashSet<OsString>,
}

fn starts() -> &'static Mutex<HashMap<String, Start>> {
    static STARTS: OnceLock<Mutex<HashMap<String, Start>>> = OnceLock::new();
    STARTS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Plyloft started a Codex of its own in `folder`.
pub(crate) fn began(pty_id: &str, pid: Option<u32>, folder: &Path, at: i64) {
    let folder = crate::codex_sessions::normalized(folder);
    starts().lock().insert(pty_id.to_string(), Start { pid, folder, began: at, ended: None, files: HashSet::new() });
}

/// Its program is gone. The mark stays: the transcript does too.
pub(crate) fn ended(pty_id: &str, at: i64) {
    if let Some(start) = starts().lock().get_mut(pty_id) {
        start.ended.get_or_insert(at);
    }
}

/// `file` is the transcript of that session.
pub(crate) fn wrote(pty_id: &str, file: &Path) {
    if let (Some(start), Some(name)) = (starts().lock().get_mut(pty_id), file.file_name()) {
        start.files.insert(name.to_os_string());
    }
}

/// Asks the system which transcript each running one holds open. Called
/// after the transcripts were listed, so one of theirs in the list has its
/// name here.
pub(crate) fn look(home: &Path) {
    #[cfg(target_os = "macos")]
    {
        let running: Vec<(String, u32)> = starts()
            .lock()
            .iter()
            .filter(|(_, s)| s.ended.is_none())
            .filter_map(|(id, s)| s.pid.map(|pid| (id.clone(), pid)))
            .collect();
        for (id, pid) in running {
            for file in crate::terminal_sessions::codex_files_of(pid, home) {
                wrote(&id, &file);
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = home;
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Whose {
    /// Plyloft's own, never a tile's.
    Plyloft,
    /// Plyloft's own once, written again after that session ended: somebody
    /// went on with it, maybe in a tile.
    Reopened,
    /// Not known as Plyloft's.
    Other,
}

/// Whose the transcript `file` is, by its name. `written_after` says whether
/// it was written after a time.
pub(crate) fn whose(file: &Path, written_after: impl Fn(i64) -> bool) -> Whose {
    let Some(name) = file.file_name().map(OsStr::to_os_string) else { return Whose::Other };
    let ends: Vec<Option<i64>> = starts().lock().values().filter(|s| s.files.contains(&name)).map(|s| s.ended).collect();
    if ends.is_empty() {
        return Whose::Other;
    }
    // Resumed by another of Plyloft's own: the latest end, none while it runs.
    match ends.into_iter().collect::<Option<Vec<i64>>>().and_then(|ends| ends.into_iter().max()) {
        Some(end) if written_after(end) => Whose::Reopened,
        _ => Whose::Plyloft,
    }
}

/// Whether one of Plyloft's own whose transcript isn't known ran in `folder`
/// (normalized) at any time from `from` to `to`.
pub(crate) fn unnamed(folder: &Path, from: i64, to: i64) -> bool {
    starts()
        .lock()
        .values()
        .any(|s| s.files.is_empty() && s.folder == folder && s.began <= to && s.ended.is_none_or(|end| end >= from))
}

#[cfg(test)]
pub(crate) fn reset_for_tests() {
    starts().lock().clear();
}
