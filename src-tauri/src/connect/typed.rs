//! What was entered in a Codex chat since one of its Connect calls last said
//! which conversation it is in. An Enter may be `/new` or `/resume`, and
//! Codex can't be asked, so until then the chat may be in another one.
//!
//! What settles it is a call from a turn that began after that Enter: Codex
//! names the moment with every call. An Enter given while a turn runs goes
//! into that turn or waits behind it, so with two of them open the turn may
//! come from the first while the second still waits. Then none settles it
//! until the prompt was seen free, which means nothing waits any more.
use super::*;

/// How long the window may take to see that a turn began.
pub(super) const SETTLE: i64 = 2000;

#[derive(Default, Clone)]
#[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
pub(super) struct Typed {
    /// The last Enter.
    at: i64,
    /// Enters since the prompt was last known to be free, this one included.
    open: u8,
    /// It was free again after the last one: the next is alone.
    rested: bool,
    /// The last one was given at a prompt known to be free.
    free: bool,
}

/// Bytes on their way to a terminal that send something, or interrupt.
pub(crate) struct Enter {
    /// Before they were queued, so the turn they start is never older.
    at: i64,
    /// One whole paste: its line breaks stay in the box.
    pasted: bool,
}
impl Enter {
    pub(crate) fn of(data: &[u8]) -> Option<Self> {
        let sends = data.iter().any(|b| matches!(b, b'\r' | b'\n' | 3));
        let pasted = data.strip_prefix(b"\x1b[200~").and_then(|d| d.strip_suffix(b"\x1b[201~")).is_some_and(|d| !d.contains(&0x1b));
        sends.then(|| Self { at: now(), pasted })
    }
    #[cfg(test)]
    pub(super) fn new() -> Self {
        Self { at: now(), pasted: false }
    }
}

/// The turn a call comes from, in Codex's own words (`x-codex-turn-metadata`).
#[cfg(any(test, target_os = "macos"))]
#[derive(Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub(super) struct Turn {
    pub(super) started: i64,
    /// Something the person sent. Codex begins others by itself.
    pub(super) user: bool,
}

impl Room {
    pub(super) fn entered(&mut self, id: &str, enter: &Enter) {
        if enter.pasted {
            return;
        }
        self.entered_at(id, enter.at);
    }
    pub(super) fn entered_at(&mut self, id: &str, at: i64) {
        let t = now();
        let free = self.state_of(id, t) == ChatState::YourTurn;
        let typed = self.typed.entry(id.to_owned()).or_default();
        typed.open = if free || typed.rested { 1 } else { typed.open.saturating_add(1) };
        typed.rested = false;
        typed.free = free;
        typed.at = at;
        self.enters.insert(id.to_owned(), t);
        self.states.remove(id);
    }
    /// The prompt is free: what was entered has run, whatever it was.
    pub(super) fn nothing_waits(&mut self, id: &str) {
        if let Some(typed) = self.typed.get_mut(id) {
            typed.rested = true;
        }
    }
    /// A Connect call that named its conversation. A Codex that doesn't say
    /// when its turn began is believed only after an Enter at a free prompt.
    #[cfg(any(test, target_os = "macos"))]
    pub(super) fn typed_checked(&mut self, id: &str, turn: Option<&Turn>) {
        let known = |typed: &Typed| match turn {
            Some(turn) => turn.user && typed.open == 1 && turn.started >= typed.at && turn.started <= now(),
            None => typed.free,
        };
        if self.typed.get(id).is_some_and(known) {
            self.typed.remove(id);
        }
    }
    /// The window may not have seen that Enter yet when it says "your turn".
    pub(super) fn too_soon(&self, id: &str, state: ChatState, t: i64) -> bool {
        state == ChatState::YourTurn && self.enters.get(id).is_some_and(|at| t >= *at && t - at < SETTLE)
    }
}

#[cfg(all(test, target_os = "macos"))]
mod checks;
