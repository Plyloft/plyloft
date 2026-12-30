//! What goes into a terminal: one writer thread per PTY behind a bounded
//! queue, so a program that stops reading (the system takes some 1 KB of its
//! input, then a write waits) holds up its own terminal and nothing else.
//! The registry's lock is only held to find the queue.
//!
//! Bytes reach a terminal in the order they were queued, each write whole or
//! not at all. Two kinds of write:
//! - **typed** (keys, pastes, drops, the terminal's own answers) waits behind
//!   what is already queued;
//! - Plyloft's **own** (a Builder's message, a Compare pass, `/rename`…) goes
//!   after a look at the screen, which would be stale by the time the queue
//!   moved: with anything still waiting, or typed and not drawn yet
//!   (`pty_typed.rs`), it is refused ([`PTY_BUSY`]).

use crate::pty_answers::{Answers, KeySeen};
use crate::pty_typed::Typed;
use parking_lot::{Condvar, Mutex};
use portable_pty::{MasterPty, PtySize};
use std::collections::VecDeque;
use std::io::Write;
use std::sync::{Arc, OnceLock, Weak};
use std::time::{Duration, Instant};

/// A session no longer in the registry (`src/lib/ptyGone.ts` reads it).
pub const PTY_GONE: &str = "pty not found";
/// Plyloft's own write found bytes still waiting, or text typed that isn't on
/// the screen yet: nothing was written.
pub const PTY_BUSY: &str = "The session hasn't read what was typed before this, so nothing was written.";
/// The terminal printed something the window hadn't drawn when it looked:
/// nothing was written (`src/lib/ptyDrawn.ts` reads it).
pub const PTY_MOVED: &str = "The screen changed meanwhile, so nothing was written.";
/// A typed write past [`MAX_WAITING`]: nothing of it was kept
/// (`src/lib/ptyInputFull.ts` reads it).
pub const PTY_INPUT_FULL: &str = "pty input full";
/// What is typed right after such a refusal is the rest of what was refused:
/// alone it would be half a line, and its Enter would submit whatever stood
/// before. Refused too, until that line ends (its Enter, refused with it), a
/// Ctrl-C or a new paste starts afresh, or [`REST_OF_REFUSED`] has passed.
pub const PTY_INPUT_REST: &str = "pty input continues a refused one";
/// With nothing waiting and nothing typed for this long, the person has seen
/// what the terminal shows.
const REST_OF_REFUSED: Duration = Duration::from_secs(5);

/// How much may wait in one terminal's queue. A write alone in it may be any
/// size: it is never cut.
const MAX_WAITING: usize = 1024 * 1024;

/// Told once how a write or a resize went.
pub type Done = Box<dyn FnOnce(Result<(), String>) + Send>;
/// Run by the writer once the bytes were written, before [`Done`].
pub type Written = Box<dyn FnOnce(&[u8]) + Send>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InputKind {
    Typed,
    Own,
}

/// What a typed write is to the line it goes into.
#[derive(Clone, Copy, PartialEq, Eq)]
enum LinePart {
    /// Not text: the terminal's own answers, the arrows.
    None,
    /// Ctrl-C, or a paste.
    Start,
    Text,
    End,
}

impl LinePart {
    fn of(data: &[u8]) -> Self {
        match data {
            [3] => Self::Start,
            [27, b'\r' | b'\n'] => Self::Text,
            [27, ..] if data.starts_with(b"\x1b[200~") => Self::Start,
            [27, ..] => Self::None,
            [.., b'\r' | b'\n'] => Self::End,
            _ => Self::Text,
        }
    }
}

struct Job {
    data: Vec<u8>,
    /// Text the screen doesn't show yet.
    unseen: bool,
    written: Written,
    done: Option<Done>,
}

#[derive(Default)]
struct Queue {
    waiting: VecDeque<Job>,
    /// Bytes waiting or being written.
    bytes: usize,
    /// A write is under way (`waiting` no longer holds it).
    writing: bool,
    /// Whom to tell about it.
    under_way: Option<Done>,
    closed: bool,
    /// A typed line lost its start ([`PTY_INPUT_REST`]): when it was last
    /// typed on, or the queue emptied since.
    refused: Option<Instant>,
    /// The PTY's writer until its thread starts, at the first write.
    writer: Option<Box<dyn Write + Send>>,
}

impl Queue {
    fn busy(&self) -> bool {
        self.writing || !self.waiting.is_empty()
    }
}

#[derive(Default)]
struct Input {
    queue: Mutex<Queue>,
    changed: Condvar,
    typed: Mutex<Typed>,
    answers: Mutex<Answers>,
    /// Bytes read from the terminal so far: the `offset` its events end at.
    printed: std::sync::atomic::AtomicU64,
    /// Where the last of them that wasn't only a title ended.
    shown: std::sync::atomic::AtomicU64,
    /// The terminal it goes to, to ask what its program hasn't read.
    master: OnceLock<Weak<Master>>,
}

/// What a look at a session's box ([`PtyInput::look`]) says beside its screen.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct BoxLook {
    /// Text the person typed isn't in the box yet, as far as anyone can say:
    /// an empty box isn't free.
    pub unseen: bool,
    /// The program hasn't read something yet.
    pub unread: bool,
    /// Why it is `unseen`: read and something drawn, but not seen in the box
    /// ([`Typed::unproven`]).
    pub unproven: bool,
    /// The text in the box is the person's.
    pub typed: bool,
}

impl BoxLook {
    /// The screen that was read says what the box holds.
    pub fn known(&self) -> bool {
        !self.unseen && !self.unread
    }
}

/// A session's writer. Dropped with it: what still waits is not written, and
/// whoever waits is told the terminal is gone.
pub struct PtyWriter(Arc<Input>);

/// [`PtyWriter`]'s queue, kept past the registry's lock.
#[derive(Clone)]
pub struct PtyInput(Arc<Input>);

impl From<Box<dyn Write + Send>> for PtyWriter {
    fn from(writer: Box<dyn Write + Send>) -> Self {
        Self(Arc::new(Input { queue: Mutex::new(Queue { writer: Some(writer), ..Queue::default() }), ..Input::default() }))
    }
}

impl PtyWriter {
    pub fn input(&self) -> PtyInput {
        PtyInput(Arc::clone(&self.0))
    }

    /// The terminal these bytes go to.
    pub fn goes_to(&self, master: &PtyMaster) {
        let _ = self.0.master.set(Arc::downgrade(&master.0));
    }
}

impl Drop for PtyWriter {
    fn drop(&mut self) {
        self.close();
    }
}

impl PtyWriter {
    /// Writes nothing more. What waits is let go, and whoever waits is told.
    pub fn close(&self) {
        let mut queue = self.0.queue.lock();
        queue.closed = true;
        let mut told: Vec<Done> = queue.under_way.take().into_iter().collect();
        told.extend(queue.waiting.drain(..).filter_map(|job| job.done));
        // Never written to: no thread has it. Dropping it sends nothing
        // (`pty_writer::writer`), here or on its thread.
        let writer = queue.writer.take();
        drop(queue);
        self.0.changed.notify_all();
        drop(writer);
        for done in told {
            done(Err(PTY_GONE.into()));
        }
    }
}

impl PtyInput {
    /// Something waits, or is being written.
    pub fn busy(&self) -> bool {
        self.0.queue.lock().busy()
    }

    /// These bytes were taken for the program, whoever wrote them. True for an
    /// Enter that only answered Codex's permission ([`Answers`]).
    pub(crate) fn answered(&self, data: &[u8], seen: Option<KeySeen>, shown: u64, kind: InputKind) -> bool {
        self.0.answers.lock().wrote(data, seen, shown, kind == InputKind::Own)
    }

    /// The box isn't known, whatever the screen shows: the program has yet to
    /// read something, a key that may change it, or to draw what was typed, or
    /// drew something and nobody has seen that text in the box.
    pub fn typed_unseen(&self) -> bool {
        self.text_unseen() || self.has_unread() || self.unproven()
    }

    fn unproven(&self) -> bool {
        self.0.typed.lock().unproven(Instant::now(), self.0.unread())
    }

    /// The system still holds something the program hasn't read. Never on
    /// Windows, which can't say.
    pub fn has_unread(&self) -> bool {
        self.0.unread().is_some_and(|n| n > 0)
    }

    /// The person typed text the terminal hasn't drawn yet.
    pub fn text_unseen(&self) -> bool {
        let mut typed = self.0.typed.lock();
        typed.pending() && typed.unseen(Instant::now(), self.0.unread())
    }

    /// Reads the box with `read` (its screen, and the text in the box when one
    /// waits) and says whether that is what it holds. Every message of
    /// Plyloft's for a box asks here first.
    pub fn look<T>(&self, read: impl FnOnce() -> (T, Option<String>)) -> (T, BoxLook) {
        let (unread, unseen, times) = (self.has_unread(), self.text_unseen(), self.0.typed.lock().times());
        let (screen, text) = read();
        let mut typed = self.0.typed.lock();
        let known = !unseen && !unread && typed.looked(text.as_deref(), times, Instant::now(), self.0.unread());
        // `unread` alone is said as such: it may be Plyloft's own words.
        let unproven = !known && !unread && !unseen && typed.unproven(Instant::now(), self.0.unread());
        let unseen = !known && (!unread || typed.pending());
        (screen, BoxLook { unseen, unread, unproven, typed: typed.shown() })
    }

    /// This many more bytes came out of the terminal. Said before anyone
    /// else hears of them.
    pub fn printed(&self, n: usize) {
        self.0.printed.fetch_add(n as u64, std::sync::atomic::Ordering::SeqCst);
    }

    /// [`Self::printed`], of these. A window's title changes nothing on its
    /// screen, and Codex sets one every second while it asks.
    pub(crate) fn printed_these(&self, data: &[u8]) {
        if !crate::pty_answers::only_titles(data) {
            // Said first: whoever looks in between finds a screen too old.
            self.0.shown.store(self.printed_so_far() + data.len() as u64, std::sync::atomic::Ordering::SeqCst);
        }
        self.printed(data.len());
    }

    /// A window that has drawn this much shows all there is to see.
    pub(crate) fn shown(&self) -> u64 {
        self.0.shown.load(std::sync::atomic::Ordering::SeqCst)
    }

    pub fn printed_so_far(&self) -> u64 {
        self.0.printed.load(std::sync::atomic::Ordering::SeqCst)
    }

    /// The program printed something, already in the session's capture.
    pub fn drawn(&self) {
        let mut typed = self.0.typed.lock();
        if typed.pending() {
            let unread = self.0.unread();
            // Where the system can say what was read and doesn't now, this
            // may have been drawn before.
            if unread.is_some() || cfg!(not(unix)) {
                typed.drawn(Instant::now(), unread);
            }
        }
    }

    /// The terminal is being resized. Only ConPTY prints for that itself.
    pub fn resized(&self) {
        if cfg!(windows) {
            self.0.typed.lock().resized(Instant::now());
        }
    }

    /// Queues `data`, or refuses it whole. Never waits for the terminal.
    /// `done` hears when it was written; a typed write behind others hears
    /// at once that it was queued, so a stuck terminal leaves no pile of
    /// calls unanswered. On `Err` here `done` was dropped unheard.
    pub fn push(&self, data: Vec<u8>, kind: InputKind, written: Written, done: Done) -> Result<(), String> {
        self.push_at(data, kind, None, written, done)
    }

    /// [`Self::push`], but only while the terminal has printed no more than
    /// the `drawn` bytes the window judged its screen by. A menu that came
    /// since would take the Enter.
    pub fn push_at(&self, data: Vec<u8>, kind: InputKind, drawn: Option<u64>, written: Written, done: Done) -> Result<(), String> {
        let mut queue = self.0.queue.lock();
        if queue.closed {
            return Err(PTY_GONE.into());
        }
        let busy = queue.busy();
        // An Esc alone joins no text: a turn is stopped all the same.
        if kind == InputKind::Own && (busy || (data != [27] && self.typed_unseen())) {
            return Err(PTY_BUSY.into());
        }
        if drawn.is_some_and(|n| n != self.0.printed.load(std::sync::atomic::Ordering::SeqCst)) {
            return Err(PTY_MOVED.into());
        }
        if kind == InputKind::Typed {
            let line = LinePart::of(&data);
            if busy && queue.bytes + data.len() > MAX_WAITING {
                queue.refused = match line {
                    LinePart::None => queue.refused,
                    LinePart::End if queue.refused.is_some() => None,
                    _ => Some(Instant::now()),
                };
                return Err(PTY_INPUT_FULL.into());
            }
            if queue.refused.is_some_and(|at| !busy && at.elapsed() >= REST_OF_REFUSED) {
                queue.refused = None;
            }
            if queue.refused.is_some() {
                match line {
                    LinePart::None => {}
                    LinePart::Start => queue.refused = None,
                    LinePart::Text | LinePart::End => {
                        queue.refused = (line == LinePart::Text).then(Instant::now);
                        return Err(PTY_INPUT_REST.into());
                    }
                }
            }
        }
        if let Some(writer) = queue.writer.take() {
            let input = Arc::clone(&self.0);
            let started = std::thread::Builder::new().name("pty-writer".into()).spawn(move || input.write_all_queued(writer));
            if let Err(e) = started {
                // Its writer went with it: nothing can be written here again.
                queue.closed = true;
                return Err(format!("write: {e}"));
            }
        }
        if kind == InputKind::Own {
            let mut typed = self.0.typed.lock();
            if data == [27] { typed.touched(Instant::now()) } else { typed.own() }
        }
        let unseen = kind == InputKind::Typed && self.0.typed.lock().typed(&data, Instant::now(), self.0.unread());
        queue.bytes += data.len();
        let (kept, now) = if busy { (None, Some(done)) } else { (Some(done), None) };
        queue.waiting.push_back(Job { data, unseen, written, done: kept });
        drop(queue);
        self.0.changed.notify_all();
        if let Some(done) = now {
            done(Ok(()));
        }
        Ok(())
    }
}

impl Input {
    /// Bytes the program hasn't read; None where the system can't say, or
    /// while the terminal is being resized. Never waits. A line
    /// mode terminal counts whole lines only.
    fn unread(&self) -> Option<usize> {
        #[cfg(unix)]
        return self.master.get()?.upgrade()?.pty.try_lock()?.as_raw_fd().and_then(crate::pty_writer::unread);
        #[cfg(not(unix))]
        None
    }

    /// The writer thread, until the session is dropped.
    fn write_all_queued(&self, mut writer: Box<dyn Write + Send>) {
        loop {
            let job = {
                let mut queue = self.queue.lock();
                loop {
                    if queue.closed {
                        return;
                    }
                    if let Some(mut job) = queue.waiting.pop_front() {
                        queue.writing = true;
                        queue.under_way = job.done.take();
                        break job;
                    }
                    self.changed.wait(&mut queue);
                }
            };
            if job.unseen {
                self.typed.lock().writing();
            }
            let mut rest = &job.data[..];
            let result = loop {
                if rest.is_empty() {
                    break writer.flush().map_err(|e| format!("flush: {e}"));
                }
                if self.queue.lock().closed {
                    return;
                }
                match writer.write(rest) {
                    Ok(0) => break Err("write: the terminal takes nothing".into()),
                    Ok(n) => rest = &rest[n..],
                    // No room there yet (`pty_writer`).
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                    Err(e) => break Err(format!("write: {e}")),
                }
            };
            if result.is_ok() {
                (job.written)(&job.data);
            }
            let done = {
                let mut queue = self.queue.lock();
                queue.writing = false;
                queue.bytes -= job.data.len();
                if queue.refused.is_some() && queue.waiting.is_empty() {
                    queue.refused = Some(Instant::now());
                }
                queue.under_way.take()
            };
            match (done, result) {
                (Some(done), result) => done(result),
                (None, Err(e)) => log::warn!("pty writer: queued input was not written: {e}"),
                (None, Ok(())) => {}
            }
        }
    }
}

struct Sizes {
    /// The size asked for last and not set yet.
    wanted: Option<((u16, u16), Done)>,
    /// A thread is setting sizes.
    setting: bool,
}

struct Master {
    pty: Mutex<Box<dyn MasterPty + Send>>,
    sizes: Mutex<Sizes>,
}

/// A session's terminal, read and resized without the registry's lock.
#[derive(Clone)]
pub struct PtyMaster(Arc<Master>);

impl From<Box<dyn MasterPty + Send>> for PtyMaster {
    fn from(pty: Box<dyn MasterPty + Send>) -> Self {
        Self(Arc::new(Master { pty: Mutex::new(pty), sizes: Mutex::new(Sizes { wanted: None, setting: false }) }))
    }
}

impl PtyMaster {
    pub fn read<T>(&self, read: impl FnOnce(&dyn MasterPty) -> T) -> T {
        read(self.0.pty.lock().as_ref())
    }

    pub fn resize(&self, cols: u16, rows: u16) -> Result<(), String> {
        self.read(|pty| pty.resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 }))
            .map_err(|e| format!("resize: {e}"))
    }

    /// [`Self::resize`] on a thread of its own, one at a time: of the sizes
    /// asked for meanwhile only the last is set (the others hear `Ok`).
    /// `set` runs after each.
    pub fn request_size(&self, cols: u16, rows: u16, set: impl Fn(u16, u16) + Send + 'static, done: Done) {
        let mut sizes = self.0.sizes.lock();
        let passed = sizes.wanted.replace(((cols, rows), done));
        let start = !std::mem::replace(&mut sizes.setting, true);
        drop(sizes);
        if let Some((_, done)) = passed {
            done(Ok(()));
        }
        if !start {
            return;
        }
        let master = self.clone();
        tauri::async_runtime::spawn_blocking(move || loop {
            let ((cols, rows), done) = {
                let mut sizes = master.0.sizes.lock();
                let Some(next) = sizes.wanted.take() else {
                    sizes.setting = false;
                    return;
                };
                next
            };
            let result = master.resize(cols, rows);
            if result.is_ok() {
                set(cols, rows);
            }
            done(result);
        });
    }
}

#[cfg(test)]
#[path = "pty_io_tests.rs"]
mod tests;
