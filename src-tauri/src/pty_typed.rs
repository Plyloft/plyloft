//! What a person typed into a terminal and nobody has drawn yet. Plyloft's
//! own words go into a prompt box that reads empty, and a program that isn't
//! reading (stopped, or at work on a loaded computer) hasn't drawn the letters
//! the system already took for it: the message would go out joined to them.
//! So the box is not known until something was drawn after they were typed.
//!
//! What puts text in a box counts: a letter, a paste, the Enter that sends
//! them, and the keys that bring text back or complete it (Up, Down, Tab,
//! Ctrl-Y). Reports, Esc and moves put nothing in it, and a line emptied again
//! (backspaces, Ctrl-U, Ctrl-C) leaves nothing, unless the cursor was moved
//! first. On a Mac the system also says that a key wasn't read yet, whichever
//! it is (`PtyInput::typed_unseen`).
//!
//! Something drawn isn't yet the letters: a program that starts reading again
//! may draw its status line first. So whoever looks at the box says what it
//! holds ([`Typed::looked`]): once typed, text is believed gone only when the
//! box was seen with it and then empty, when it was sent or deleted, or when
//! the box stays empty long after ([`Typed::unproven`]).

use std::time::{Duration, Instant};

/// How long after the first thing drawn the screen may be judged: that may
/// be a frame begun before the program read the letters.
const DRAWN: Duration = Duration::from_millis(150);
/// Read by the program this long ago with nothing drawn: a key that changes
/// nothing there (Claude's vim mode). Only where the system can say it was
/// read (`unread`): not on Windows.
const NOTHING_TO_DRAW: Duration = Duration::from_secs(30);
/// The box still empty this long after the program read it all and drew
/// something: a key that put no text there (an answer to a question, a Tab).
const NOT_IN_THE_BOX: Duration = Duration::from_secs(10);
/// How long after a key text may still come up in the box because of it: an
/// Esc brings back the message just sent.
const TEXT_BACK: Duration = Duration::from_secs(2);
/// ConPTY repaints by itself after a resize, whatever the program does.
const REPAINT: Duration = Duration::from_millis(500);

#[derive(Default)]
pub(crate) struct Typed {
    /// Characters typed and not seen drawn.
    chars: usize,
    /// More than one line of them: Ctrl-U empties only the last.
    lines: bool,
    /// The cursor was moved since: what a backspace or Ctrl-U deletes isn't
    /// known.
    moved: bool,
    /// Sent with an Enter: nothing typed after it takes them back.
    entered: bool,
    /// With that Enter not read apart from the text: the program may have taken
    /// both as a paste, a line break in its box.
    block: bool,
    /// The last of them is on its way to the program, or there.
    written: bool,
    /// When something was first drawn since.
    drawn: Option<Instant>,
    /// Since when the system says the program has read everything.
    read: Option<Instant>,
    repaint_until: Option<Instant>,
    /// The box was seen with the person's text in it, and not empty since.
    shown: bool,
    /// The last key, whichever, since the box was seen empty: text that comes
    /// up there after it is the person's.
    touched: Option<Instant>,
    /// How many times something was typed: a look begun before says nothing.
    times: u64,
}

/// One thing in what a terminal sends.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Part {
    Text(usize),
    /// Text with a line break in it, a line break that sends nothing, or text
    /// brought into the box by a key: Ctrl-U may leave some of it.
    Lines(usize),
    /// The cursor, or something else that isn't text.
    Moves,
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

/// What the key or report `data`, one whole sequence, does to a box.
fn key(data: &[u8]) -> Option<Part> {
    match data {
        // The mouse, whose last byte may be any.
        [27, b'[', b'M', ..] => None,
        // Up and Down, with or without a modifier.
        [27, b'[', .., b'A' | b'B'] | [27, b'O', b'A' | b'B'] => Some(Part::Lines(1)),
        // Focus, cursor position, colours, the terminal's own name, the mouse.
        [27, b'[', b'I' | b'O'] | [27, b'[', .., b'R' | b'c' | b'n' | b'M' | b'm'] | [27, b']' | b'P', ..] => None,
        _ => Some(Part::Moves),
    }
}

pub(crate) fn parts(mut data: &[u8]) -> Vec<Part> {
    const PASTE: &[u8] = b"\x1b[200~";
    const PASTED: &[u8] = b"\x1b[201~";
    let mut parts = Vec::new();
    while let Some(&first) = data.first() {
        let mut used = 1;
        if let Some(pasted) = data.strip_prefix(PASTE) {
            let end = find(pasted, PASTED);
            let text = &pasted[..end.unwrap_or(pasted.len())];
            used = end.map_or(data.len(), |end| PASTE.len() + end + PASTED.len());
            match characters(text).max(1) {
                _ if text.is_empty() => {}
                n if text.iter().any(|b| matches!(b, b'\r' | b'\n')) => parts.push(Part::Lines(n)),
                n => parts.push(Part::Text(n)),
            }
        } else if matches!(data, [27, b'\r' | b'\n', ..]) {
            // Option+Enter.
            used = 2;
            parts.push(Part::Lines(1));
        } else {
            match first {
                27 => {
                    used = sequence(data).min(data.len());
                    parts.extend(key(&data[..used]));
                }
                b'\r' => parts.push(Part::Enter),
                b'\n' => parts.push(Part::Lines(1)),
                0x7f | 0x08 => parts.push(Part::Backspace),
                0x15 => parts.push(Part::Clear),
                0x03 => parts.push(Part::Interrupt),
                // Tab; Ctrl-N and Ctrl-P, as Down and Up; Ctrl-R's search;
                // Ctrl-V's picture; Ctrl-Y; undo.
                0x09 | 0x0e | 0x10 | 0x12 | 0x16 | 0x19 | 0x1f => parts.push(Part::Lines(1)),
                0..=0x1f => parts.push(Part::Moves),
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
        if self.entered && !self.unseen(now, unread) && !self.unproven(now, unread) {
            self.forget();
        }
        // What was typed before is read together with an Enter typed now.
        let mut together = unread.map_or(self.pending() && self.drawn.is_none(), |n| n > 0);
        let mut changed = false;
        for part in parts(data) {
            self.touched(now);
            match part {
                Part::Text(n) | Part::Lines(n) => {
                    self.lines |= matches!(part, Part::Lines(_));
                    together = true;
                    self.chars += n;
                }
                Part::Enter if self.pending() => {
                    self.entered = true;
                    self.block |= together;
                }
                Part::Moves => {
                    self.moved |= self.pending();
                    continue;
                }
                Part::Backspace if self.pending() && !self.entered && !self.moved && !self.lines => self.chars -= 1,
                Part::Clear if self.pending() && !self.entered && !self.moved && !self.lines => self.chars = 0,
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
        *self = Self { repaint_until: self.repaint_until, shown: self.shown, touched: self.touched, times: self.times, ..Self::default() };
    }

    /// A key went in, or an Esc of Plyloft's own to stop a turn.
    pub(crate) fn touched(&mut self, now: Instant) {
        self.times += 1;
        self.touched = Some(now);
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

    /// Drawn after, but nobody has seen it in the box: an empty box may be
    /// about to show it.
    pub(crate) fn unproven(&self, now: Instant, unread: Option<usize>) -> bool {
        // Windows can't say that what was drawn came after the reading.
        let long = if unread.is_some() { NOT_IN_THE_BOX } else { NOTHING_TO_DRAW };
        let since = |at: Option<Instant>, long: Duration| at.is_some_and(|at| now.saturating_duration_since(at) >= long);
        self.pending() && (!self.entered || self.block) && !since(self.drawn, long) && !since(self.read, NOTHING_TO_DRAW)
    }

    /// How many times something was typed, to give back to [`Self::looked`].
    pub(crate) fn times(&self) -> u64 {
        self.times
    }

    /// The box was read, all typed until `times` drawn as far as
    /// [`Self::unseen`] says: `text` is what it holds, None when no box that
    /// waits was there. True when that is all there is to know: false while
    /// text typed may still come up in it.
    pub(crate) fn looked(&mut self, text: Option<&str>, times: u64, now: Instant, unread: Option<usize>) -> bool {
        if times != self.times || self.unseen(now, unread) {
            return false;
        }
        match text {
            Some("") if self.unproven(now, unread) => return false,
            Some("") => {
                self.forget();
                self.shown = false;
                self.touched = self.touched.filter(|at| now.saturating_duration_since(*at) < TEXT_BACK);
            }
            Some(_) if self.pending() || self.touched.is_some() => {
                self.forget();
                self.shown = true;
            }
            _ => {}
        }
        !self.unproven(now, unread)
    }

    /// The last look saw text of the person's in the box.
    pub(crate) fn shown(&self) -> bool {
        self.shown
    }

    /// Plyloft's own text goes in, into a box found free: what is there from
    /// here on isn't the person's.
    pub(crate) fn own(&mut self) {
        self.forget();
        (self.shown, self.touched) = (false, None);
    }
}

#[cfg(test)]
#[path = "pty_typed_tests.rs"]
mod tests;
