//! What was entered in a Codex chat since one of its Connect calls last said
//! which conversation it is in. An Enter may be `/new` or `/resume`, and
//! Codex can't be asked, so until then the chat may be in another one.
//!
//! What settles it is a call from a turn that began after that Enter: Codex
//! names the moment with every call. What is sent while a turn runs goes into
//! that turn or waits behind it, so a turn proves something only when nothing
//! else can be waiting: one thing sent since the prompt was last seen free. A
//! turn that proved it still runs, so what follows is not alone either. When
//! in doubt nothing is proved, and the chat isn't woken.
use super::*;

/// How long the window may take to see that a turn began.
pub(super) const SETTLE: i64 = 2000;
/// Until its first Connect call Codex may still be starting its MCP servers,
/// 10 seconds each by default, with a message waiting behind a free prompt.
pub(super) const STARTING: i64 = 15_000;
/// A turn begins within a few milliseconds of what sent it. Sooner after a
/// Tab than this, the next one could be older than the turn the Tab began.
const BEGUN: i64 = 500;

#[derive(Default, Clone)]
#[cfg_attr(not(any(test, target_os = "macos", windows)), allow(dead_code))]
pub(super) struct Typed {
    /// The last thing sent. A turn that proves it began after this.
    at: i64,
    /// Sent since the prompt was last seen free, the turn that runs included.
    open: u8,
    /// It was seen free after the last one: the next is alone.
    rested: bool,
    /// The last one was given at a prompt known to be free.
    free: bool,
    /// The last one was a Tab at that prompt, which may have begun a turn.
    tabbed: bool,
    /// A Connect call came from this chat, so its servers have started.
    called: bool,
    /// A call said which conversation it is in, and nothing was sent since.
    proved: bool,
}

impl Typed {
    /// When the last thing was sent there.
    #[cfg(any(test, target_os = "macos", windows))]
    pub(super) fn last(&self) -> i64 {
        self.at
    }
}

/// Bytes on their way to a terminal that send something, or interrupt.
pub(crate) struct Enter {
    /// Before they were queued, so the turn they start is never older.
    pub(super) at: i64,
    /// What a clock set back said before that: a turn that runs may be dated
    /// by it.
    pub(super) before: i64,
    /// How many times they send.
    pub(super) sends: u8,
    /// Tabs before the first of those. While Codex works they queue what is in
    /// the box. At a free prompt they send it (0.180.0), or complete a word or
    /// a command, and nothing here tells which.
    pub(super) tabs: u8,
    /// It only answered Codex's own permission question (`pty_answers.rs`).
    pub(crate) answered: bool,
}
impl Enter {
    pub(crate) fn of(data: &[u8]) -> Option<Self> {
        let (mut sends, mut tabs) = (0u8, 0u8);
        let mut rest = data;
        while let Some((&b, next)) = rest.split_first() {
            // A whole paste stays in the box, line breaks and all.
            if let Some(paste) = rest.strip_prefix(b"\x1b[200~") {
                if let Some(end) = paste.windows(6).position(|w| w == b"\x1b[201~") {
                    rest = &paste[end + 6..];
                    continue;
                }
            }
            match b {
                b'\r' | b'\n' | 3 => sends = sends.saturating_add(1),
                b'\t' if sends == 0 => tabs = tabs.saturating_add(1),
                b'\t' => sends = sends.saturating_add(1),
                _ => {}
            }
            rest = next;
        }
        (sends > 0 || tabs > 0).then(|| Self { at: now(), before: clock_before(), sends, tabs, answered: false })
    }
    /// Only Tabs: nothing for a chat that doesn't queue with them.
    pub(super) fn only_tabs(&self) -> bool {
        self.sends == 0
    }
    #[cfg(test)]
    pub(super) fn new() -> Self {
        Self { at: now(), before: 0, sends: 1, tabs: 0, answered: false }
    }
}

/// The clock on the wall against one that never goes back.
#[derive(Default)]
struct Clock {
    ahead: Option<i64>,
    before: i64,
}
impl Clock {
    /// What the wall said when it was found set back, 0 when it never was.
    /// Less than a quarter of a second is the clock being kept in time.
    fn look(&mut self, steady: i64, wall: i64) -> i64 {
        if let Some(ahead) = self.ahead.filter(|was| wall - steady < was - 250) {
            self.before = self.before.max(steady + ahead);
        }
        self.ahead = Some(wall - steady);
        self.before
    }
}
/// Looked at with every beat, so the moment it was set back is known.
pub(super) fn keep_time() {
    clock_before();
}
fn clock_before() -> i64 {
    static CLOCK: parking_lot::Mutex<Option<(std::time::Instant, Clock)>> = parking_lot::Mutex::new(None);
    let mut kept = CLOCK.lock();
    let (start, clock) = kept.get_or_insert_with(|| (std::time::Instant::now(), Clock::default()));
    clock.look(start.elapsed().as_millis() as i64, now())
}

/// The turn a call comes from, in Codex's own words (`x-codex-turn-metadata`).
#[cfg(any(test, target_os = "macos", windows))]
#[derive(Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub(super) struct Turn {
    pub(super) started: i64,
    /// Something the person sent. Codex begins others by itself.
    pub(super) user: bool,
}

impl Room {
    pub(super) fn entered(&mut self, id: &str, enter: &Enter) {
        let t = now();
        // An answer sent nothing, and the turn that asked goes on: what is
        // known of its conversation stays as it was.
        if enter.answered {
            self.enters.insert(id.to_owned(), t);
            self.states.remove(id);
            return;
        }
        let last = self.typed.get(id);
        // The prompt was seen free and nothing was sent since.
        let rested = last.is_some_and(|l| l.rested && (!l.tabbed || enter.at - l.at >= BEGUN));
        // A turn may run by now, begun by the Tab.
        let tabbed = last.is_some_and(|l| l.tabbed);
        let free = self.state_of(id, t).at_prompt() && (rested || last.is_none());
        let sent = enter.sends.saturating_add(enter.tabs);
        let typed = self.typed.entry(id.to_owned()).or_default();
        typed.open = if rested { sent } else { typed.open.saturating_add(sent) };
        typed.at = if (free || rested) && !tabbed { enter.at } else { enter.at.max(enter.before) };
        // What one Tab sent at a free prompt began at once, and its turn is
        // older than what follows: that is still alone.
        typed.tabbed = free && typed.called && enter.sends == 0 && enter.tabs == 1;
        typed.rested = typed.tabbed;
        typed.proved = false;
        typed.free = free;
        self.enters.insert(id.to_owned(), t);
        self.states.remove(id);
    }
    /// The prompt is free: what was entered has run, whatever it was.
    pub(super) fn nothing_waits(&mut self, id: &str, t: i64) {
        let long_ago = self.enters.get(id).is_none_or(|at| t < *at || t - at >= STARTING);
        if let Some(typed) = self.typed.get_mut(id) {
            if typed.called || long_ago {
                typed.rested = true;
                typed.tabbed = false;
            }
        }
    }
    /// A Connect call that named its conversation. A Codex that doesn't say
    /// when its turn began is believed only after an Enter at a free prompt.
    #[cfg(any(test, target_os = "macos", windows))]
    pub(super) fn typed_checked(&mut self, id: &str, turn: Option<&Turn>) {
        // Nothing seen sent before it: only the turn that runs is open.
        let typed = self.typed.entry(id.to_owned()).or_insert(Typed { open: 1, proved: true, ..Typed::default() });
        typed.proved |= typed.open == 1
            && match turn {
                Some(turn) => turn.user && turn.started >= typed.at && turn.started <= now(),
                None => typed.free,
            };
        typed.called = true;
        typed.rested = false;
        typed.tabbed = false;
    }
    /// Something was sent that no call has settled.
    #[cfg(any(test, target_os = "macos", windows))]
    pub(super) fn unsettled(&self, id: &str) -> bool {
        self.typed.get(id).is_some_and(|typed| !typed.proved)
    }
    /// The window may not have seen that Enter yet when it says "your turn".
    pub(super) fn too_soon(&self, id: &str, state: ChatState, t: i64) -> bool {
        state.at_prompt() && self.enters.get(id).is_some_and(|at| t >= *at && t - at < SETTLE)
    }
}

#[cfg(all(test, any(target_os = "macos", windows)))]
mod checks;
