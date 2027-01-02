//! Whether a key was an answer to Codex's own permission question, or to the
//! one about its folder as it starts, and so sent nothing. Connect asks it for an Enter (`connect/typed.rs`): one that
//! may have sent `/new` leaves it unsure which conversation the chat is in.
//!
//! The window says what the screen showed (`src/lib/codexPermission.ts`), and
//! that alone is no proof: the question may be gone in that instant, and the
//! Enter then sends what is in the box. So an Enter is an answer only while
//! nothing that could be there was typed since the box was last emptied: by an
//! Enter pressed while the window saw that box, or Plyloft's own, which goes
//! only into a box it has read. An Enter on a screen nobody recognised may have
//! answered something else, with a draft left under it.
//!
//! The terminal's own replies and the mouse type nothing. A key of the question
//! doesn't either: a digit, `y` or `p` alone is no command wherever it lands,
//! and an arrow, which in the box would bring an old message back, is believed
//! once the mark was seen to move.
//!
//! The folder's question is believed only as the first thing answered there:
//! later, Codex asks it about a conversation the person chose from its list.
use crate::pty_typed::{parts, Part};
use serde::Deserialize;

/// What the window saw as the key was pressed.
#[derive(Deserialize, Clone, Copy)]
pub(crate) struct KeySeen {
    /// How much of what the terminal printed was on its screen.
    pub drawn: u64,
    /// The permission's marked choice; 0: Codex's own box, and no question.
    pub marked: u8,
    /// The question is the one about the folder, which Codex asks as it starts.
    #[serde(default)]
    pub starts: bool,
}

#[derive(Default)]
pub(crate) struct Answers {
    /// Something that may be in the box was typed since it was emptied.
    typed: bool,
    /// An arrow was pressed with this choice marked.
    from: Option<u8>,
    /// Something was pressed or written there since the program started.
    begun: bool,
}

/// Whether a program printed whole window titles and nothing else.
pub(crate) fn only_titles(mut data: &[u8]) -> bool {
    let printed = !data.is_empty();
    while !data.is_empty() {
        let Some(title) = data.strip_prefix(b"\x1b]0;").or_else(|| data.strip_prefix(b"\x1b]2;")) else { return false };
        // A BEL ends it, or ESC and a backslash. No other control is in one,
        // nor one of U+0080 to U+009F: the window's terminal acts on those too.
        let Some(end) = title.iter().position(|b| *b < 0x20) else { return false };
        if title[..end].windows(2).any(|c| c[0] == 0xC2 && (0x80..=0x9F).contains(&c[1])) {
            return false;
        }
        data = match &title[end..] {
            [7, rest @ ..] | [27, b'\\', rest @ ..] => rest,
            _ => return false,
        };
    }
    printed
}

fn arrow(data: &[u8]) -> bool {
    matches!(data, [27, b'[' | b'O', b'A' | b'B'])
}

/// Whether a button of the mouse was pressed: no move, no wheel, no release.
fn clicks(data: &[u8]) -> bool {
    (0..data.len()).any(|at| match &data[at..] {
        [27, b'[', b'M', button, ..] => button.wrapping_sub(32) & 0b110_0000 == 0 && button & 3 != 3,
        [27, b'[', b'<', rest @ ..] => {
            let button = rest.iter().take_while(|b| b.is_ascii_digit()).fold(0u32, |n, b| n.saturating_mul(10).saturating_add(u32::from(b - b'0')));
            button & 0b110_0000 == 0 && rest.iter().find(|b| b.is_ascii_alphabetic()) == Some(&b'M')
        }
        _ => false,
    })
}

impl Answers {
    /// Those bytes go to the terminal. `shown`: a window that has drawn this
    /// much shows all of it; `own`: Plyloft's. True for an Enter that only answered.
    pub(crate) fn wrote(&mut self, data: &[u8], seen: Option<KeySeen>, shown: u64, own: bool) -> bool {
        // A mode the program asked about, which reads as a key.
        if data.starts_with(b"\x1b[?") && (data.ends_with(b"$y") || data.ends_with(b"u")) {
            return false;
        }
        let seen = seen.filter(|s| s.drawn >= shown);
        // Asked later, the folder is that of a conversation chosen meanwhile.
        let late = self.begun;
        let seen = seen.filter(|s| !(s.starts && late));
        // A click on that very question is how the person gets to it.
        self.begun |= !parts(data).is_empty() || (clicks(data) && !seen.is_some_and(|s| s.starts));
        let sure = !self.typed && seen.is_some_and(|s| s.marked > 0 && self.from != Some(s.marked));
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
        let empties = own || seen.is_some_and(|s| s.marked == 0);
        for part in parts(data) {
            self.typed = part != Part::Enter || (self.typed && !empties);
            self.from = None;
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SEEN: Option<KeySeen> = Some(KeySeen { drawn: 7, marked: 1, starts: false });
    fn marked(marked: u8) -> Option<KeySeen> {
        Some(KeySeen { drawn: 7, marked, starts: false })
    }
    impl Answers {
        fn wrote_by_hand(&mut self, data: &[u8], seen: Option<KeySeen>, printed: u64) -> bool {
            self.wrote(data, seen, printed, false)
        }
    }
    /// A message was sent, and Codex asks.
    fn asked() -> Answers {
        let mut a = Answers::default();
        assert!(!a.wrote(b"\x1b[200~Do it\x1b[201~", None, 3, true));
        assert!(!a.wrote(b"\r", None, 3, true));
        a
    }

    #[test]
    fn an_enter_on_the_question_is_an_answer_each_time_it_asks() {
        let mut a = asked();
        for reply in [&b"\x1b[I"[..], b"\x1b[O", b"\x1b[15;3R", b"\x1b[<0;35;33M", b"\x1b[<0;35;33m", b"\x1b[?2004;1$y", b"\x1b]11;rgb:fefe/fefe/f1f1\x1b\\", b"\x1b[?62;4;9;22c"] {
            assert!(!a.wrote_by_hand(reply, None, 7));
        }
        assert!(a.wrote_by_hand(b"\r", SEEN, 7) && a.wrote_by_hand(b"\r", SEEN, 7));
    }

    #[test]
    fn it_is_none_when_the_screen_is_not_known_or_older() {
        assert!(!asked().wrote_by_hand(b"\r", None, 7));
        assert!(!asked().wrote_by_hand(b"\r", SEEN, 8), "printed since");
        // Two keys at once are no key of the question.
        assert!(!asked().wrote_by_hand(b"\r\r", SEEN, 7) && !asked().wrote_by_hand(b"1\r", SEEN, 7));
    }

    #[test]
    fn nothing_typed_since_the_last_enter_may_be_in_the_box() {
        for typed in [&b"/new"[..], b"/", b" ", b"1", b"\t", b"\x1b", b"\x1b[A", b"\x1b[200~/new\x1b[201~", b"\x1b[200~/new", b"\n", b"\x12", b"\x7f", b"\x03", b"\x1b\r", b"\r/new"] {
            let mut a = asked();
            a.wrote_by_hand(typed, None, 7);
            assert!(!a.wrote_by_hand(b"\r", SEEN, 7), "{typed:?}");
        }
        // Another key on the question is none of its own.
        for typed in [&b"\x1b"[..], b"x", b"0", b"/", b"\t", b"\x1b[C"] {
            let mut a = asked();
            a.wrote_by_hand(typed, SEEN, 7);
            assert!(!a.wrote_by_hand(b"\r", SEEN, 7), "{typed:?}");
        }
        // A draft was there before the question, which took the Enter.
        let mut a = asked();
        a.wrote_by_hand(b"/new", None, 5);
        assert!(!a.wrote_by_hand(b"\r", SEEN, 7) && !a.wrote_by_hand(b"\r", SEEN, 7));
        // So may another question, which nobody recognised, or a box that isn't
        // drawn yet: the draft may still be there.
        for unknown in [None, Some(KeySeen { drawn: 6, marked: 0, starts: false })] {
            let mut a = asked();
            a.wrote_by_hand(b"/new", None, 3);
            a.wrote_by_hand(b"\r", unknown, 7);
            assert!(!a.wrote_by_hand(b"\r", SEEN, 7));
        }
        // What was typed went with an Enter that counted.
        let mut a = asked();
        a.wrote_by_hand(b"/new", None, 5);
        assert!(!a.wrote_by_hand(b"\r", marked(0), 7) && a.wrote_by_hand(b"\r", SEEN, 7));
    }

    #[test]
    fn the_questions_own_keys_do_not_count_as_typing() {
        for key in [b"1", b"3", b"y", b"p"] {
            let mut a = asked();
            assert!(!a.wrote_by_hand(key, SEEN, 7));
            assert!(a.wrote_by_hand(b"\r", SEEN, 7), "the next permission, after {key:?}");
        }
    }

    #[test]
    fn an_arrow_counts_as_one_only_once_the_mark_moved() {
        for down in [b"\x1b[B", b"\x1bOB"] {
            let mut a = asked();
            assert!(!a.wrote_by_hand(down, SEEN, 7));
            assert!(!a.wrote_by_hand(down, marked(2), 7));
            assert!(a.wrote_by_hand(b"\r", marked(3), 7));
            assert!(a.wrote_by_hand(b"\r", SEEN, 7), "and the next one");
            // The mark stayed: it may have gone to the box, and what it
            // brought back stays there.
            let mut a = asked();
            a.wrote_by_hand(down, SEEN, 7);
            assert!(!a.wrote_by_hand(b"\r", SEEN, 7));
            let mut a = asked();
            a.wrote_by_hand(down, SEEN, 7);
            a.wrote_by_hand(b"1", SEEN, 7);
            assert!(!a.wrote_by_hand(b"\r", marked(2), 7));
        }
    }

    /// Asked later, the folder is that of another conversation the person chose.
    #[test]
    fn the_folder_question_is_only_answered_before_anything_else_was_pressed() {
        const TRUST: Option<KeySeen> = Some(KeySeen { drawn: 7, marked: 1, starts: true });
        let mut a = Answers::default();
        // What the terminal answers by itself, and the mouse only passing by.
        for reply in [&b"\x1b]11;rgb:fefe/fefe/f1f1\x1b\\"[..], b"\x1b[?2026;2$y", b"\x1b[?0u", b"\x1b[?62;4;9;22c", b"\x1b[I", b"\x1b[<35;35;33M", b"\x1b[<64;35;33M", b"\x1b[<0;35;33m"] {
            a.wrote_by_hand(reply, None, 7);
        }
        assert!(a.wrote_by_hand(b"\r", TRUST, 7));
        assert!(!a.wrote_by_hand(b"\r", TRUST, 7), "once");
        // The click that brings the person to that very question.
        let mut a = Answers::default();
        a.wrote_by_hand(b"\x1b[<0;35;33M", TRUST, 7);
        assert!(a.wrote_by_hand(b"\r", TRUST, 7));
        for before in [&b"\r"[..], b"x", b"\x1b[B", b"1", b"\x1b[<0;35;33M", b"\x1b[<35;1;1M\x1b[<2;35;33M", b"\x1b[M !!"] {
            for (seen, own) in [(None, false), (marked(0), false), (SEEN, false), (None, true)] {
                let mut a = Answers::default();
                a.wrote(before, seen, 7, own);
                assert!(!a.wrote_by_hand(b"\r", TRUST, 7), "{before:?} {own}");
            }
        }
        assert!(!Answers::default().wrote_by_hand(b"\r", TRUST, 8), "printed since");
    }

    #[test]
    fn a_title_alone_changes_nothing_on_the_screen() {
        // As Codex 0.180.0 prints it each second while it asks.
        let title = b"\x1b]0;[ ! ] Action Required | Fix it | app\x07";
        assert!(only_titles(title) && only_titles(&[&title[..], b"\x1b]2;\xc3\xa0 \xc3\x9c \xc2\xb7\x1b\\"].concat()));
        for other in [&b""[..], b"x", b"\x1b]0;half", b"\x1b]0;a\x07x", b"x\x1b]0;a\x07", b"\x1b]0;a\x1b[2J\x07", b"\x1b]8;;http://x\x07", b"\x1b]52;c;eA==\x07", b"\x1b[?25l", b"\x1b]0;a\xc2\x9cHELLO\x07", b"\x1b]0;a\xc2\x9b2J\x07"] {
            assert!(!only_titles(other), "{other:?}");
        }
        let input = crate::pty_io::PtyWriter::from(Box::new(std::io::sink()) as Box<dyn std::io::Write + Send>).input();
        input.printed_these(b"a question");
        assert_eq!((input.printed_so_far(), input.shown()), (10, 10));
        input.printed_these(title);
        assert_eq!((input.printed_so_far(), input.shown()), (10 + title.len() as u64, 10));
        input.printed_these(b"\x1b[2J");
        assert_eq!(input.printed_so_far(), input.shown());
        // Drawn up to the title, or with it: the same screen.
        assert!(asked().wrote_by_hand(b"\r", SEEN, 7) && asked().wrote_by_hand(b"\r", Some(KeySeen { drawn: 90, marked: 1, starts: false }), 7));
    }
}
