//! Whether a key was an answer to Codex's own permission question, and so
//! sent nothing. Connect asks it for an Enter (`connect/typed.rs`): one that
//! may have sent `/new` leaves it unsure which conversation the chat is in.
//!
//! The window says what the screen showed (`src/lib/codexPermission.ts`), and
//! that alone is no proof: the question may be gone in that instant, and the
//! Enter then sends what is in the box. So an Enter is an answer only while
//! nothing that could be there was typed since the last one that sent. The
//! terminal's own replies and the mouse type nothing. A key of the question
//! doesn't either: a digit, `y` or `p` alone is no command wherever it lands,
//! and an arrow, which in the box would bring an old message back, is believed
//! once the mark was seen to move.
use crate::pty_typed::{parts, Part};
use serde::Deserialize;

/// What the window saw as the key was pressed.
#[derive(Deserialize, Clone, Copy)]
pub(crate) struct OnPermission {
    /// The bytes on its screen: all the terminal had printed.
    pub drawn: u64,
    /// The choice that was marked.
    pub marked: u8,
}

#[derive(Default)]
pub(crate) struct Answers {
    /// Something that may be in the box was typed since the last Enter.
    typed: bool,
    /// An arrow was pressed with this choice marked.
    from: Option<u8>,
}

fn arrow(data: &[u8]) -> bool {
    matches!(data, [27, b'[' | b'O', b'A' | b'B'])
}

impl Answers {
    /// Those bytes go to the terminal, which had printed `printed`. True for
    /// an Enter that only answered.
    pub(crate) fn wrote(&mut self, data: &[u8], seen: Option<OnPermission>, printed: u64) -> bool {
        let sure = !self.typed && seen.is_some_and(|s| s.drawn == printed && self.from != Some(s.marked));
        if sure {
            match data {
                b"\r" => {
                    self.from = None;
                    return true;
                }
                [b'1'..=b'9' | b'y' | b'p'] => {
                    self.from = None;
                    return false;
                }
                _ if arrow(data) => {
                    self.from = seen.map(|s| s.marked);
                    return false;
                }
                _ => {}
            }
        }
        // A mode the program asked about, which reads as a key.
        if data.starts_with(b"\x1b[?") && data.ends_with(b"$y") {
            return false;
        }
        for part in parts(data) {
            // On the question an Enter leaves in the box what was there.
            self.typed = part != Part::Enter || (self.typed && seen.is_some());
            self.from = None;
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SEEN: Option<OnPermission> = Some(OnPermission { drawn: 7, marked: 1 });
    fn marked(marked: u8) -> Option<OnPermission> {
        Some(OnPermission { drawn: 7, marked })
    }
    /// A message was sent, and Codex asks.
    fn asked() -> Answers {
        let mut a = Answers::default();
        assert!(!a.wrote(b"\x1b[200~Do it\x1b[201~", None, 3));
        assert!(!a.wrote(b"\r", None, 3));
        a
    }

    #[test]
    fn an_enter_on_the_question_is_an_answer_each_time_it_asks() {
        let mut a = asked();
        for reply in [&b"\x1b[I"[..], b"\x1b[O", b"\x1b[15;3R", b"\x1b[<0;35;33M", b"\x1b[<0;35;33m", b"\x1b[?2004;1$y", b"\x1b]11;rgb:fefe/fefe/f1f1\x1b\\", b"\x1b[?62;4;9;22c"] {
            assert!(!a.wrote(reply, None, 7));
        }
        assert!(a.wrote(b"\r", SEEN, 7) && a.wrote(b"\r", SEEN, 7));
    }

    #[test]
    fn it_is_none_when_the_screen_is_not_known_or_older() {
        assert!(!asked().wrote(b"\r", None, 7));
        assert!(!asked().wrote(b"\r", SEEN, 8), "printed since");
        // Two keys at once are no key of the question.
        assert!(!asked().wrote(b"\r\r", SEEN, 7) && !asked().wrote(b"1\r", SEEN, 7));
    }

    #[test]
    fn nothing_typed_since_the_last_enter_may_be_in_the_box() {
        for typed in [&b"/new"[..], b"/", b" ", b"1", b"\t", b"\x1b", b"\x1b[A", b"\x1b[200~/new\x1b[201~", b"\x1b[200~/new", b"\n", b"\x12", b"\x7f", b"\x03", b"\x1b\r", b"\r/new"] {
            let mut a = asked();
            a.wrote(typed, None, 7);
            assert!(!a.wrote(b"\r", SEEN, 7), "{typed:?}");
        }
        // Another key on the question is none of its own.
        for typed in [&b"\x1b"[..], b"x", b"0", b"/", b"\t", b"\x1b[C"] {
            let mut a = asked();
            a.wrote(typed, SEEN, 7);
            assert!(!a.wrote(b"\r", SEEN, 7), "{typed:?}");
        }
        // A draft was there before the question, which took the Enter.
        let mut a = asked();
        a.wrote(b"/new", None, 5);
        assert!(!a.wrote(b"\r", SEEN, 7) && !a.wrote(b"\r", SEEN, 7));
        // What was typed went with an Enter that counted.
        let mut a = asked();
        a.wrote(b"/new\r", None, 7);
        assert!(a.wrote(b"\r", SEEN, 7));
    }

    #[test]
    fn the_questions_own_keys_do_not_count_as_typing() {
        for key in [b"1", b"3", b"y", b"p"] {
            let mut a = asked();
            assert!(!a.wrote(key, SEEN, 7));
            assert!(a.wrote(b"\r", SEEN, 7), "the next permission, after {key:?}");
        }
    }

    #[test]
    fn an_arrow_counts_as_one_only_once_the_mark_moved() {
        for down in [b"\x1b[B", b"\x1bOB"] {
            let mut a = asked();
            assert!(!a.wrote(down, SEEN, 7));
            assert!(!a.wrote(down, marked(2), 7));
            assert!(a.wrote(b"\r", marked(3), 7));
            assert!(a.wrote(b"\r", SEEN, 7), "and the next one");
            // The mark stayed: it may have gone to the box, and what it
            // brought back stays there.
            let mut a = asked();
            a.wrote(down, SEEN, 7);
            assert!(!a.wrote(b"\r", SEEN, 7));
            let mut a = asked();
            a.wrote(down, SEEN, 7);
            a.wrote(b"1", SEEN, 7);
            assert!(!a.wrote(b"\r", marked(2), 7));
        }
    }
}
