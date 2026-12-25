//! What a person typed into a terminal and nobody has drawn yet. Plyloft's
//! own words go into a prompt box that reads empty, and a program that isn't
//! reading (stopped, or at work on a loaded computer) hasn't drawn the letters
//! the system already took for it: the message would go out joined to them.
//! So the box is not known until something was drawn after they were typed.
//!
//! Only text counts: a letter, a paste, and the Enter that sends them. Focus
//! and cursor reports, arrows and Esc put nothing in a box, and a line
//! emptied again (backspaces, Ctrl-U, Ctrl-C) leaves nothing in it.

use std::time::{Duration, Instant};

/// How long after the first thing drawn the screen may be judged: that may
/// be a frame begun before the program read the letters.
const DRAWN: Duration = Duration::from_millis(150);
/// Read by the program this long ago with nothing drawn: a key that changes
/// nothing there (Claude's vim mode). Only where the system can say it was
/// read (`unread`): not on Windows.
const NOTHING_TO_DRAW: Duration = Duration::from_secs(30);
/// ConPTY repaints by itself after a resize, whatever the program does.
const REPAINT: Duration = Duration::from_millis(500);

#[derive(Default)]
pub(crate) struct Typed {
    /// Characters typed and not seen drawn.
    chars: usize,
    /// More than one line of them: Ctrl-U empties only the last.
    lines: bool,
    /// Sent with an Enter: nothing typed after it takes them back.
    entered: bool,
    /// The last of them is on its way to the program, or there.
    written: bool,
    /// When something was first drawn since.
    drawn: Option<Instant>,
    /// Since when the system says the program has read everything.
    read: Option<Instant>,
    repaint_until: Option<Instant>,
}

/// One thing in what a terminal sends.
#[derive(Debug, PartialEq, Eq)]
enum Part {
    Text(usize),
    /// Text with a line break in it, or a line break that sends nothing.
    Lines(usize),
    Enter,
    Backspace,
    Clear,
    Interrupt,
}

fn find(data: &[u8], end: &[u8]) -> Option<usize> {
    data.windows(end.len()).position(|w| w == end)
}

/// Characters, not bytes: a UTF-8 character's later bytes don't count.
fn characters(data: &[u8]) -> usize {
    data.iter().filter(|b| **b >= 0x20 && **b != 0x7f && **b & 0xC0 != 0x80).count()
}

/// The length of the escape sequence `data` starts with.
fn sequence(data: &[u8]) -> usize {
    match data.get(1) {
        Some(b'[') if data.get(2) == Some(&b'M') => 6,
        Some(b'[') => data.iter().skip(2).position(|b| (0x40..=0x7e).contains(b)).map_or(data.len(), |at| at + 3),
        Some(b'O') => 3,
        Some(b']' | b'P') => {
            let bell = data.iter().position(|b| *b == 7).map(|at| at + 1);
            let st = find(&data[1..], b"\x1b\\").map(|at| at + 3);
            bell.into_iter().chain(st).min().unwrap_or(data.len())
        }
        // Alt with a key that is a sequence itself.
        Some(27) => 1,
        Some(_) => 2,
        None => 1,
    }
}

fn parts(mut data: &[u8]) -> Vec<Part> {
    const PASTE: &[u8] = b"\x1b[200~";
    const PASTED: &[u8] = b"\x1b[201~";
    let mut parts = Vec::new();
    while let Some(&first) = data.first() {
        let mut used = 1;
        if let Some(pasted) = data.strip_prefix(PASTE) {
            let end = find(pasted, PASTED);
            let text = &pasted[..end.unwrap_or(pasted.len())];
            used = end.map_or(data.len(), |end| PASTE.len() + end + PASTED.len());
            match characters(text) {
                0 => {}
                n if text.iter().any(|b| matches!(b, b'\r' | b'\n')) => parts.push(Part::Lines(n)),
                n => parts.push(Part::Text(n)),
            }
        } else if matches!(data, [27, b'\r' | b'\n', ..]) {
            // Option+Enter.
            used = 2;
            parts.push(Part::Lines(1));
        } else {
            match first {
                27 => used = sequence(data).min(data.len()),
                b'\r' => parts.push(Part::Enter),
                b'\n' => parts.push(Part::Lines(1)),
                0x7f | 0x08 => parts.push(Part::Backspace),
                0x15 => parts.push(Part::Clear),
                0x03 => parts.push(Part::Interrupt),
                0..=0x1f => {}
                _ => {
                    used = data.iter().position(|b| *b < 0x20 || *b == 0x7f).unwrap_or(data.len());
                    parts.push(Part::Text(characters(&data[..used])));
                }
            }
        }
        data = &data[used..];
    }
    parts
}

impl Typed {
    pub(crate) fn pending(&self) -> bool {
        self.chars > 0
    }

    /// The person's `data` was taken for the program. True when it changes
    /// what isn't drawn: its write says so ([`Self::writing`]).
    pub(crate) fn typed(&mut self, data: &[u8], now: Instant, unread: Option<usize>) -> bool {
        if !self.unseen(now, unread) {
            self.forget();
        }
        let mut changed = false;
        for part in parts(data) {
            match part {
                Part::Text(n) | Part::Lines(n) => {
                    self.lines |= matches!(part, Part::Lines(_));
                    self.chars += n;
                }
                Part::Enter if self.pending() => self.entered = true,
                Part::Backspace if self.pending() && !self.entered => self.chars -= 1,
                Part::Clear if self.pending() && !self.entered && !self.lines => self.chars = 0,
                Part::Interrupt if self.pending() && !self.entered => self.chars = 0,
                _ => continue,
            }
            changed = true;
        }
        if !self.pending() {
            self.forget();
            return false;
        }
        if changed {
            (self.written, self.drawn, self.read) = (false, None, None);
        }
        changed
    }

    fn forget(&mut self) {
        *self = Self { repaint_until: self.repaint_until, ..Self::default() };
    }

    /// Those bytes start on their way into the terminal.
    pub(crate) fn writing(&mut self) {
        (self.written, self.drawn) = (true, None);
    }

    /// The program printed something, `unread` bytes still waiting for it.
    pub(crate) fn drawn(&mut self, now: Instant, unread: Option<usize>) {
        let repaint = self.repaint_until.is_some_and(|until| now < until);
        if self.written && !repaint && unread.unwrap_or(0) == 0 {
            self.drawn.get_or_insert(now);
        }
    }

    /// The terminal has another size: what it prints next may be ConPTY's.
    pub(crate) fn resized(&mut self, now: Instant) {
        self.repaint_until = Some(now + REPAINT);
    }

    /// Something typed isn't on the screen, as far as anyone can say.
    pub(crate) fn unseen(&mut self, now: Instant, unread: Option<usize>) -> bool {
        if !self.pending() {
            return false;
        }
        if unread.is_some_and(|n| n > 0) {
            self.read = None;
            return true;
        }
        let since = |at: Option<Instant>, long: Duration| at.is_some_and(|at| now.saturating_duration_since(at) >= long);
        if self.written && unread.is_some() {
            self.read.get_or_insert(now);
        }
        !(since(self.drawn, DRAWN) || since(self.read, NOTHING_TO_DRAW))
    }
}

#[cfg(test)]
#[path = "pty_typed_tests.rs"]
mod tests;
