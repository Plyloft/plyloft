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
//!   moved: with anything still waiting it is refused ([`PTY_BUSY`]).

use parking_lot::{Condvar, Mutex};
use portable_pty::{MasterPty, PtySize};
use std::collections::VecDeque;
use std::io::Write;
use std::sync::Arc;

/// A session no longer in the registry (`src/lib/ptyGone.ts` reads it).
pub const PTY_GONE: &str = "pty not found";
/// Plyloft's own write found bytes still waiting: nothing was written.
pub const PTY_BUSY: &str = "The session hasn't read what was typed before this, so nothing was written.";
/// A typed write past [`MAX_WAITING`]: nothing of it was kept
/// (`src/lib/ptyInputFull.ts` reads it).
pub const PTY_INPUT_FULL: &str = "pty input full";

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

struct Job {
    data: Vec<u8>,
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
    /// A typed write was refused, and nothing was typed after it.
    refused: bool,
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
}

/// A session's writer. Dropped with it: what still waits is not written, and
/// whoever waits is told the terminal is gone.
pub struct PtyWriter(Arc<Input>);

/// [`PtyWriter`]'s queue, kept past the registry's lock.
#[derive(Clone)]
pub struct PtyInput(Arc<Input>);

impl From<Box<dyn Write + Send>> for PtyWriter {
    fn from(writer: Box<dyn Write + Send>) -> Self {
        Self(Arc::new(Input { queue: Mutex::new(Queue { writer: Some(writer), ..Queue::default() }), changed: Condvar::new() }))
    }
}

impl PtyWriter {
    pub fn input(&self) -> PtyInput {
        PtyInput(Arc::clone(&self.0))
    }
}

impl Drop for PtyWriter {
    fn drop(&mut self) {
        let mut queue = self.0.queue.lock();
        queue.closed = true;
        let mut told: Vec<Done> = queue.under_way.take().into_iter().collect();
        told.extend(queue.waiting.drain(..).filter_map(|job| job.done));
        // Never written to: no thread has it. (portable-pty's writer sends an
        // end-of-file as it is dropped; otherwise its thread does that, which
        // can wait as any write.)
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

    /// Queues `data`, or refuses it whole. Never waits for the terminal.
    /// `done` hears when it was written; a typed write behind others hears
    /// at once that it was queued, so a stuck terminal leaves no pile of
    /// calls unanswered. On `Err` here `done` was dropped unheard.
    pub fn push(&self, data: Vec<u8>, kind: InputKind, written: Written, done: Done) -> Result<(), String> {
        let mut queue = self.0.queue.lock();
        if queue.closed {
            return Err(PTY_GONE.into());
        }
        let busy = queue.busy();
        if busy && kind == InputKind::Own {
            return Err(PTY_BUSY.into());
        }
        if kind == InputKind::Typed {
            // What follows a refused paste is refused with it while the
            // queue moves on, and its Enter also after: it would submit
            // whatever stood before.
            let enter = matches!(data.as_slice(), b"\r" | b"\n" | b"\r\n");
            if busy && (queue.refused || queue.bytes + data.len() > MAX_WAITING) {
                queue.refused = true;
                return Err(PTY_INPUT_FULL.into());
            }
            if queue.refused {
                // The terminal's own replies and the arrows aren't typing.
                queue.refused = data.starts_with(b"\x1b") && !data.starts_with(b"\x1b[200~");
                if enter {
                    return Err(PTY_INPUT_FULL.into());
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
        queue.bytes += data.len();
        let (kept, now) = if busy { (None, Some(done)) } else { (Some(done), None) };
        queue.waiting.push_back(Job { data, written, done: kept });
        drop(queue);
        self.0.changed.notify_all();
        if let Some(done) = now {
            done(Ok(()));
        }
        Ok(())
    }
}

impl Input {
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
            let result = writer
                .write_all(&job.data)
                .map_err(|e| format!("write: {e}"))
                .and_then(|()| writer.flush().map_err(|e| format!("flush: {e}")));
            if result.is_ok() {
                (job.written)(&job.data);
            }
            let done = {
                let mut queue = self.queue.lock();
                queue.writing = false;
                queue.bytes -= job.data.len();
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
