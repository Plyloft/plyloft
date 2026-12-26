//! One conversation file, read from its start to the first message that has
//! the words. Read only, in pieces, never whole: at most one line is held,
//! and a line past [`LINE_MAX`] is passed over.
//!
//! The CLIs write while this reads: the file is read up to the length it had
//! when opened, and a last line still being written is not an error.

use std::fs::File;
use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use super::fold::{Excerpt, Query};
use super::words::{self, Said, Unread, Who};

/// The longest line held. The largest seen are pasted images, some MB each.
pub(super) const LINE_MAX: usize = 32 * 1024 * 1024;
const PIECE: usize = 256 * 1024;
/// A buffer a long line made larger goes back to this after it.
const KEEP: usize = 1024 * 1024;

pub(super) enum Line<'a> {
    /// `ended`: its newline is there.
    Whole { bytes: &'a [u8], ended: bool },
    /// Longer than the limit: its first bytes.
    TooLong(&'a [u8]),
}

pub(super) enum End {
    Done,
    Stopped,
    Failed,
}

/// Read between two pieces of file: the search was stopped, or has all the
/// results it gives.
#[derive(Clone, Copy)]
pub(super) struct Stop<'s>(pub &'s AtomicBool, pub &'s AtomicBool);

impl Stop<'_> {
    pub(super) fn now(self) -> bool {
        self.0.load(Ordering::Relaxed) || self.1.load(Ordering::Relaxed)
    }
}

pub(super) struct Lines<'s, R> {
    from: R,
    stop: Stop<'s>,
    max: usize,
    buf: Vec<u8>,
    start: usize,
    /// Bytes from `start` already looked at for a newline.
    looked: usize,
    ended: bool,
}

impl<'s, R: Read> Lines<'s, R> {
    pub(super) fn new(from: R, stop: Stop<'s>, max: usize) -> Self {
        Lines { from, stop, max, buf: Vec::new(), start: 0, looked: 0, ended: false }
    }

    fn fill(&mut self) -> Result<usize, End> {
        if self.stop.now() {
            return Err(End::Stopped);
        }
        if self.start > 0 {
            self.buf.drain(..self.start);
            self.start = 0;
            if self.buf.len() < KEEP && self.buf.capacity() > 2 * KEEP {
                self.buf.shrink_to(KEEP);
            }
        }
        let had = self.buf.len();
        self.buf.resize(had + PIECE, 0);
        loop {
            match self.from.read(&mut self.buf[had..]) {
                Ok(n) => {
                    self.buf.truncate(had + n);
                    self.ended |= n == 0;
                    return Ok(n);
                }
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(_) => {
                    self.buf.truncate(had);
                    return Err(End::Failed);
                }
            }
        }
    }

    pub(super) fn next(&mut self) -> Result<Line<'_>, End> {
        if self.stop.now() {
            return Err(End::Stopped);
        }
        loop {
            if let Some(i) = memchr::memchr(b'\n', &self.buf[self.start + self.looked..]) {
                let (from, to) = (self.start, self.start + self.looked + i);
                self.start = to + 1;
                self.looked = 0;
                return Ok(Line::Whole { bytes: &self.buf[from..to], ended: true });
            }
            self.looked = self.buf.len() - self.start;
            if self.ended {
                if self.looked == 0 {
                    return Err(End::Done);
                }
                let from = self.start;
                self.start = self.buf.len();
                self.looked = 0;
                return Ok(Line::Whole { bytes: &self.buf[from..], ended: false });
            }
            if self.looked > self.max {
                return self.pass_over();
            }
            self.fill()?;
        }
    }

    /// The rest of a line that is too long is read and dropped.
    fn pass_over(&mut self) -> Result<Line<'_>, End> {
        let head = self.buf[self.start..].iter().take(PIECE).copied().collect::<Vec<u8>>();
        loop {
            self.buf.clear();
            self.start = 0;
            self.looked = 0;
            if self.fill()? == 0 {
                break;
            }
            if let Some(i) = memchr::memchr(b'\n', &self.buf) {
                self.buf.drain(..=i);
                break;
            }
        }
        // The head goes before what follows, and is given back from there.
        let len = head.len();
        self.buf.splice(..0, head);
        self.start = len;
        self.buf.shrink_to(KEEP);
        Ok(Line::TooLong(&self.buf[..len]))
    }
}

/// What one file gave.
pub(super) struct Found {
    pub who: Who,
    pub at: Option<i64>,
    pub excerpt: Excerpt,
    /// Claude: the folder its first lines name.
    pub cwd: Option<String>,
}

pub(super) enum Outcome {
    /// `unread`: part of it couldn't be read, so the words may be there.
    Nothing { unread: bool },
    Found(Box<Found>),
    Stopped,
}

const NOTHING: Outcome = Outcome::Nothing { unread: false };

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Vendor {
    Claude,
    Codex,
}

/// `ours`: whether a folder a Claude file names is one of the projects
/// searched (two folders can share the name Claude gives them); the file is
/// left as soon as it names another.
pub(super) fn file(path: &Path, vendor: Vendor, query: &Query, stop: Stop, ours: impl Fn(&str) -> bool) -> Outcome {
    let opened = File::open(path).and_then(|f| f.metadata().map(|m| (m.len(), f)));
    let (len, file) = match opened {
        Ok(found) => found,
        // Removed since it was listed: Claude Code clears old ones.
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return NOTHING,
        Err(_) => return Outcome::Nothing { unread: true },
    };
    lines(Lines::new(file.take(len), stop, LINE_MAX), vendor, query, ours)
}

pub(super) fn lines<R: Read>(mut lines: Lines<R>, vendor: Vendor, query: &Query, ours: impl Fn(&str) -> bool) -> Outcome {
    let mut unread = false;
    let mut cwd: Option<String> = None;
    let mut opened = false;
    loop {
        let (bytes, ended) = match lines.next() {
            Ok(Line::Whole { bytes, ended }) => (bytes, ended),
            Ok(Line::TooLong(head)) => {
                // A tool's output that long holds no words of anybody's.
                unread |= match vendor {
                    Vendor::Claude => {
                        ["\"tool_use", "\"tool_result\"", "\"toolUseResult\""]
                            .iter()
                            .all(|t| memchr::memmem::find(head, t.as_bytes()).is_none())
                    }
                    Vendor::Codex => words::codex_may_speak(head),
                };
                continue;
            }
            Err(End::Done) => return Outcome::Nothing { unread },
            Err(End::Stopped) => return Outcome::Stopped,
            Err(End::Failed) => return Outcome::Nothing { unread: true },
        };
        let speaks = match vendor {
            Vendor::Claude => words::claude_may_speak(bytes),
            Vendor::Codex => words::codex_may_speak(bytes),
        };
        let may_match = speaks && query.may_be_in(bytes);
        // A Claude file is known by its first lines: the folder, and the
        // message that opens it.
        let first = vendor == Vendor::Claude
            && ((cwd.is_none() && words::claude_names_folder(bytes)) || (!opened && speaks));
        if !may_match && !first {
            continue;
        }
        let read: Result<Said, Unread> = match vendor {
            Vendor::Claude => words::claude(bytes),
            Vendor::Codex => words::codex(bytes),
        };
        let Ok(said) = read else {
            // Still being written: the next search reads it.
            unread |= may_match && ended;
            continue;
        };
        if cwd.is_none() {
            if let Some(folder) = said.cwd {
                if !ours(&folder) {
                    return NOTHING;
                }
                cwd = Some(folder);
            }
        }
        if let (false, Some(raw)) = (opened, &said.raw_person) {
            opened = true;
            // A card's planning conversation: Plyloft's own (History has it).
            if crate::intake::opens_an_intake(raw) {
                return NOTHING;
            }
        }
        let Some(who) = said.who else { continue };
        if may_match && query.is_in(&said.text) {
            return Outcome::Found(Box::new(Found { who, at: said.at, excerpt: query.around(&said.text), cwd }));
        }
    }
}
