//! 1.184.2: the prompts Plyloft types by itself outside a Builder's session —
//! a planning conversation's first message and Finish planning's, a terminal
//! agent's first prompt — go only into an empty prompt box (`typed_box.rs`).
//! One that finds none for a while is told to the window
//! ([`typed_prompt_waiting`]), which shows it and offers to copy it.
//!
//! In memory only, with the session: never logged or kept.

use crate::pty::PtyRegistry;
use crate::typed_box::TypedScreen;
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tauri::State;

/// How often the screen is read while a prompt waits.
const POLL: Duration = Duration::from_millis(100);
/// Once the box is drawn, a moment for the CLI to take input.
const SETTLE: Duration = Duration::from_millis(300);
/// Between the text and its Enter (PATTERNS "Programmatic Claude TUI
/// submission is two PTY writes").
const SUBMIT_DELAY: Duration = Duration::from_millis(400);
/// A prompt that waits this long is shown to the person.
const SHOWN_AFTER: Duration = Duration::from_secs(120);

/// A prompt that hasn't gone out by itself.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptWaiting {
    pub text: String,
    /// It is in the CLI's box, and only its Enter is missing.
    pub typed: bool,
    #[serde(skip)]
    ticket: u64,
}

static WAITING: Mutex<BTreeMap<String, PromptWaiting>> = Mutex::new(BTreeMap::new());

/// One prompt's place among those shown; gone with it.
struct Shown<'a> {
    pty_id: &'a str,
    ticket: u64,
    on: bool,
}

impl<'a> Shown<'a> {
    fn new(pty_id: &'a str) -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(1);
        Self { pty_id, ticket: NEXT.fetch_add(1, Ordering::Relaxed), on: false }
    }

    fn show(&mut self, body: &[u8], typed: bool) {
        let text = String::from_utf8_lossy(body).trim().to_string();
        WAITING.lock().insert(self.pty_id.to_string(), PromptWaiting { text, typed, ticket: self.ticket });
        self.on = true;
    }

    /// Takes the prompt back to type it. False: the person took it.
    fn take(&mut self) -> bool {
        if !std::mem::take(&mut self.on) {
            return true;
        }
        let mut waiting = WAITING.lock();
        let mine = waiting.get(self.pty_id).is_some_and(|it| it.ticket == self.ticket);
        if mine {
            waiting.remove(self.pty_id);
        }
        mine
    }

    fn taken_by_the_person(&self) -> bool {
        self.on && WAITING.lock().get(self.pty_id).is_none_or(|it| it.ticket != self.ticket)
    }
}

/// How far [`try_typing`] got.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Typed {
    /// The text and its Enter are in.
    Sent,
    /// No empty box within the time: nothing was typed.
    NoBox,
    /// The text is in; a question or other text kept its Enter back.
    Unsent,
    /// The session ended, the person took the text, or a write failed.
    Over,
}

impl Drop for Shown<'_> {
    fn drop(&mut self) {
        self.take();
    }
}

/// Types `body` once the CLI waits at an empty prompt box, read twice (a
/// question may come in the moment it takes to settle), then, once the box
/// shows it, an Enter of its own. Never into a question, a screen Plyloft
/// doesn't know or a box with the person's text.
fn try_typing(
    body: &[u8],
    screen: &TypedScreen,
    size: impl Fn() -> Option<(u16, u16)>,
    mut write: impl FnMut(&[u8]) -> Result<(), String>,
    alive: impl Fn() -> bool,
    give_up: Duration,
    shown: &mut Shown,
) -> Typed {
    let pty_id = shown.pty_id;
    let started = Instant::now();
    let mut settled = false;
    loop {
        if !alive() || shown.taken_by_the_person() {
            return Typed::Over;
        }
        let free = screen.takes_text(size());
        if free && settled {
            if !shown.take() {
                return Typed::Over;
            }
            match write(body) {
                Ok(()) => break,
                // Something typed there waits to be read: the box isn't free.
                Err(e) if e == crate::pty_io::PTY_BUSY => {}
                Err(e) => {
                    log::warn!("{pty_id}: first prompt write failed: {e}");
                    return Typed::Over;
                }
            }
        }
        settled = free && !settled;
        if started.elapsed() >= give_up {
            log::warn!("{pty_id}: no empty prompt box; Plyloft's first prompt was not typed");
            return Typed::NoBox;
        }
        if !shown.on && started.elapsed() >= SHOWN_AFTER {
            shown.show(body, false);
        }
        std::thread::sleep(if free { SETTLE } else { POLL });
    }
    std::thread::sleep(SUBMIT_DELAY);
    if !screen.takes_enter(&String::from_utf8_lossy(body), &size, &alive) {
        log::warn!("{pty_id}: the first prompt isn't in the box; its Enter was not typed");
        return Typed::Unsent;
    }
    match write(b"\r") {
        Ok(()) => Typed::Sent,
        Err(e) if e == crate::pty_io::PTY_BUSY => Typed::Unsent,
        Err(e) => {
            log::warn!("{pty_id}: first prompt submit failed: {e}");
            Typed::Over
        }
    }
}

/// [`try_typing`], and what didn't go out stays shown to the person until
/// they take it, send it from the box themselves, or the session ends.
pub(crate) fn type_when_free(
    pty_id: &str,
    body: &[u8],
    screen: &TypedScreen,
    size: impl Fn() -> Option<(u16, u16)>,
    write: impl FnMut(&[u8]) -> Result<(), String>,
    alive: impl Fn() -> bool,
    give_up: Duration,
) {
    let mut shown = Shown::new(pty_id);
    let typed = match try_typing(body, screen, &size, write, &alive, give_up, &mut shown) {
        Typed::NoBox => false,
        Typed::Unsent => true,
        Typed::Sent | Typed::Over => return,
    };
    shown.show(body, typed);
    while alive() && !shown.taken_by_the_person() && !(typed && screen.takes_text(size())) {
        std::thread::sleep(Duration::from_secs(1));
    }
}

/// [`try_typing`] on its own, for the tests of who calls it.
#[cfg(test)]
pub(crate) fn try_typing_once(
    pty_id: &str,
    body: &[u8],
    screen: &TypedScreen,
    size: impl Fn() -> Option<(u16, u16)>,
    write: impl FnMut(&[u8]) -> Result<(), String>,
    alive: impl Fn() -> bool,
    give_up: Duration,
) -> Typed {
    try_typing(body, screen, size, write, alive, give_up, &mut Shown::new(pty_id))
}

/// The prompt of Plyloft's that still waits in this session, if the person is
/// to know.
#[tauri::command]
pub fn typed_prompt_waiting(pty: State<'_, PtyRegistry>, pty_id: String) -> Option<PromptWaiting> {
    if pty.exited(&pty_id) || !pty.contains(&pty_id) {
        return None;
    }
    WAITING.lock().get(&pty_id).cloned()
}

/// The person sends it themselves: Plyloft won't type it. False: it has gone
/// out, or somebody took it already.
#[tauri::command]
pub fn typed_prompt_take(pty_id: String) -> bool {
    WAITING.lock().remove(&pty_id).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 1.184.2: the Enter goes only while the box shows the text just typed: a
    /// menu that came up meanwhile may look like a box with something in it.
    #[test]
    fn a_menu_between_the_text_and_its_enter_gets_no_enter() {
        const LONG: &str = "Card title: make the import faster\nBrief: read it in one pass, then stop.";
        let codex = "\x1b[2J\x1b[H─ Worked for 3s • 11:22\r\n\r\n› Ask Codex to do anything\r\n\r\n  ? for shortcuts";
        let claude = "\x1b[2J\x1b[H────────────\r\n❯ \r\n────────────\r\n  ? for shortcuts";
        let over = |rows: &str| format!("\x1b[2J\x1b[H{rows}");
        for (vendor, start, text, after, sent) in [
            ("codex", codex, LONG, over("  Trust this repository?\r\n\r\n› Yes, continue\r\n  No, quit"), false),
            ("codex", codex, "go", over("  Trust this repository?\r\n\r\n› Yes, continue\r\n  No, quit"), false),
            ("codex", codex, LONG, over("› Card title: make the import faster\r\n  Brief: read it in one pass, then stop.\r\n\r\n  ? for shortcuts"), true),
            ("codex", codex, LONG, over("› [Pasted Content 3210 chars]\r\n\r\n  ? for shortcuts"), true),
            ("claude", claude, LONG, over("────────────\r\n❯ somebody else's words\r\n────────────\r\n  ? for shortcuts"), false),
            ("claude", claude, LONG, over("────────────\r\n❯ [Pasted text #1 +1 lines]\r\n────────────\r\n  ? for shortcuts"), true),
            ("claude", claude, LONG, over("────────────\r\n❯ Card title: make the\r\n  import faster\r\n  Brief: read it in one pass,\r\n  then stop.\r\n────────────\r\n  ? for shortcuts"), true),
            // Its top pushed off the screen: the text's own end proves it.
            ("claude", claude, LONG, over("  Brief: read it in one pass, then stop.\r\n────────────\r\n  ? for shortcuts"), true),
            ("claude", claude, LONG, over("  Do you want to proceed?\r\n────────────\r\n  ? for shortcuts"), false),
        ] {
            let capture = std::sync::Arc::new(Mutex::new(start.as_bytes().to_vec()));
            let screen = TypedScreen::new("typed-2", vendor, capture.clone());
            let writes = std::cell::RefCell::new(Vec::new());
            let typed = try_typing_once(
                "typed-2",
                text.as_bytes(),
                &screen,
                || Some((12, 60)),
                |data| {
                    writes.borrow_mut().push(data.to_vec());
                    capture.lock().extend_from_slice(after.as_bytes());
                    Ok(())
                },
                || true,
                Duration::from_secs(2),
            );
            assert_eq!(typed == Typed::Sent, sent, "{vendor}: {text:?} on {after:?}");
            assert_eq!(writes.borrow().len(), if sent { 2 } else { 1 });
        }
    }

    /// Something the person typed there waits to be read: the text waits for
    /// the box again and goes once; its Enter, refused, is the person's.
    #[test]
    fn a_refused_write_is_no_failure_and_types_nothing_twice() {
        let claude = "\x1b[2J\x1b[H────────────\r\n❯ \r\n────────────\r\n  ? for shortcuts";
        let holds = "\x1b[2J\x1b[H────────────\r\n❯ go\r\n────────────\r\n  ? for shortcuts";
        for (refused, expected, went) in [
            (&[0, 1][..], Typed::Sent, &["go", "\r"][..]),
            (&[1][..], Typed::Unsent, &["go"][..]),
            (&[0, 1, 2, 3, 4, 5, 6, 7, 8, 9][..], Typed::NoBox, &[][..]),
        ] {
            let capture = std::sync::Arc::new(Mutex::new(claude.as_bytes().to_vec()));
            let screen = TypedScreen::new("typed-3", "claude", capture.clone());
            let (mut asked, mut written) = (0, Vec::new());
            let typed = try_typing_once(
                "typed-3",
                b"go",
                &screen,
                || Some((12, 60)),
                |data| {
                    asked += 1;
                    if refused.contains(&(asked - 1)) {
                        return Err(crate::pty_io::PTY_BUSY.into());
                    }
                    written.push(String::from_utf8(data.to_vec()).unwrap());
                    capture.lock().extend_from_slice(holds.as_bytes());
                    Ok(())
                },
                || true,
                Duration::from_secs(2),
            );
            assert_eq!(typed, expected, "refused: {refused:?}");
            assert_eq!(written, went, "refused: {refused:?}");
        }
    }

    /// One of the two gets the prompt, never both.
    #[test]
    fn a_prompt_the_person_took_is_not_typed_and_one_typed_is_not_theirs() {
        let mut shown = Shown::new("typed-1");
        assert!(shown.take(), "never shown: nobody could take it");
        shown.show(b" Card title: x\n", false);
        assert_eq!(WAITING.lock().get("typed-1").unwrap().text, "Card title: x");
        assert!(typed_prompt_take("typed-1".into()));
        assert!(shown.taken_by_the_person());
        assert!(!shown.take());
        shown.show(b"x", false);
        assert!(shown.take());
        assert!(!typed_prompt_take("typed-1".into()));
        shown.show(b"x", true);
        drop(shown);
        assert!(!typed_prompt_take("typed-1".into()), "gone with its session");
    }
}
