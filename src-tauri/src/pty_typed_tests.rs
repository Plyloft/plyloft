use super::*;

const SOON: Duration = Duration::from_millis(200);

fn typed(data: &[u8]) -> (Typed, Instant) {
    let (mut typed, now) = (Typed::default(), Instant::now());
    if typed.typed(data, now, None) {
        typed.writing();
    }
    (typed, now)
}

#[test]
fn text_is_unseen_until_something_is_drawn_after_it() {
    for data in [&b"a"[..], b"abc\r", "è".as_bytes(), b"\x1b[200~two\rlines\x1b[201~", b"\x1b[Iabc", b"abc\x1b[I", b"\x1b\r", b"abc\x7f",
        // They bring text back into the box, or complete it.
        b"\x1b[A", b"\x1b[B", b"\x1bOA", b"\x1b[1;2A", b"\t", b"\x19", b"abc\x15\x19", b"\x1b[200~\r\r\x1b[201~"] {
        let (mut it, now) = typed(data);
        assert!(it.unseen(now, None), "{data:?}");
        assert!(it.unseen(now + Duration::from_secs(3600), None), "{data:?}: never drawn");
        it.drawn(now, None);
        assert!(it.unseen(now, None), "{data:?}: a frame begun before it was read");
        assert!(!it.unseen(now + SOON, None), "{data:?}");
    }
}

/// None of these is held for: a program may draw nothing for them.
#[test]
fn reports_keys_and_a_line_emptied_again_leave_nothing() {
    for data in [
        &b"\x1b[I"[..], b"\x1b[O", b"\x1b[12;3R", b"\x1b[?997;1n", b"\x1b[<0;12;3M", b"\x1b[M !!", b"\x1b]11;rgb:00/00/00\x07",
        b"\x1b]11;rgb:00/00/00\x1b\\", b"\x1bP1$r0m\x1b\\", b"\x1b", b"\x1b[D", b"\x1b\x1b[C", b"\x1bOP", b"\r", b"\x03", b"\x01", b"\x15",
        b"abc\x7f\x7f\x7f", b"abc\x15", b"abc\x03", b"\x1b[200~\x1b[201~",
    ] {
        assert!(!typed(data).0.unseen(Instant::now(), None), "{data:?}");
    }
    // Key by key too.
    let (mut it, now) = typed(b"a");
    it.typed(b"\x7f", now, None);
    assert!(!it.unseen(now, None));
}

#[test]
fn what_was_sent_or_has_a_line_above_is_not_taken_back() {
    for data in [&b"abc\r\x15"[..], b"abc\r\x7f\x7f\x7f", b"abc\r\x03", b"\x1b[200~two\rlines\x1b[201~\x15",
        // What was moved away from isn't deleted; what came back isn't counted.
        b"ab\x01\x7f\x7f", b"abc\x1b[D\x15", b"abc\x1bOH\x15", b"abc\x1bb\x15", b"\x1b[A\x15", b"\t\x7f"] {
        assert!(typed(data).0.unseen(Instant::now(), None), "{data:?}");
    }
}

#[test]
fn a_later_letter_waits_for_its_own_drawing() {
    let (mut it, now) = typed(b"a");
    it.drawn(now, None);
    let later = now + SOON;
    assert!(it.typed(b"b", later, None));
    // Drawn before it was on its way: not of it.
    it.drawn(later, None);
    it.writing();
    assert!(it.unseen(later + SOON, None));
    // A report after it neither draws nor asks for a drawing.
    it.drawn(later + SOON, None);
    assert!(!it.typed(b"\x1b[I", later + SOON, None));
    assert!(!it.unseen(later + SOON * 2, None));
}

/// Where the system says what the program hasn't read.
#[test]
fn nothing_drawn_counts_while_the_program_has_not_read_it() {
    let (mut it, now) = typed(b"abc");
    it.drawn(now, Some(3));
    assert!(it.unseen(now + Duration::from_secs(3600), Some(3)));
    // It reads them now, and hasn't drawn them yet.
    let read = now + Duration::from_secs(3600);
    assert!(it.unseen(read, Some(0)));
    assert!(it.unseen(read + SOON, Some(0)));
    // A key that draws nothing is not held for ever.
    assert!(!it.unseen(read + NOTHING_TO_DRAW, Some(0)));
}

/// ConPTY's own repaint says nothing of a program that isn't reading.
#[test]
fn a_repaint_after_a_resize_is_no_drawing() {
    let (mut it, now) = typed(b"abc");
    it.resized(now);
    it.drawn(now + SOON, None);
    assert!(it.unseen(now + REPAINT, None));
    it.drawn(now + REPAINT, None);
    assert!(!it.unseen(now + REPAINT + SOON, None));
}

/// Reports say nothing of the cursor: Ctrl-U still empties the line.
#[test]
fn a_report_moves_no_cursor() {
    for report in [&b"\x1b[I"[..], b"\x1b[O", b"\x1b[12;3R", b"\x1b[<0;12;3M", b"\x1b[M !A", b"\x1b[?997;1n", b"\x1b[?1;2c"] {
        assert!(!typed(&[b"abc", report, b"\x15"].concat()).0.unseen(Instant::now(), None), "{report:?}");
    }
}

/// The walk of 31e808b: a program that reads again may draw something else
/// first, and an empty box is not the letters' until they were seen in it.
#[test]
fn an_empty_box_is_believed_once_the_letters_were_seen_in_it() {
    let (mut it, now) = typed(b"abc");
    let at = now + SOON;
    let look = |it: &mut Typed, text: Option<&str>, at: Instant| {
        let times = it.times();
        it.looked(text, times, at, Some(0))
    };
    assert!(!look(&mut it, Some(""), at), "nothing drawn");
    it.drawn(now, Some(0));
    assert!(!look(&mut it, Some(""), at), "its status line, drawn first");
    assert!(!look(&mut it, None, at), "a turn at work");
    assert!(look(&mut it, Some("a"), at) && it.shown(), "the first of them");
    assert!(look(&mut it, Some("abc"), at) && it.shown());
    assert!(look(&mut it, Some(""), at) && !it.shown(), "deleted");
    // Typed again behind what was seen: again not known.
    look(&mut it, Some("abc"), at);
    it.typed(b"d", at, Some(0));
    it.writing();
    it.drawn(at, Some(0));
    assert!(!look(&mut it, Some(""), at + SOON));
    // What was typed while the box was being read says nothing of it.
    let before = it.times();
    it.typed(b"\x7f", at + SOON, Some(0));
    assert!(!it.looked(Some(""), before, at + SOON * 2, Some(0)));
}

#[test]
fn text_sent_or_deleted_or_never_shown_holds_nothing_for_ever() {
    for data in [&b"abc\x15"[..], b"abc\x7f\x7f\x7f", b"\x1b[I"] {
        let (mut it, now) = typed(data);
        it.drawn(now, Some(0));
        let times = it.times();
        assert!(it.looked(Some(""), times, now + SOON, Some(0)), "{data:?}");
    }
    // Sent with an Enter read apart from the text.
    let (mut it, now) = typed(b"abc");
    it.drawn(now, Some(0));
    it.typed(b"\r", now, Some(0));
    it.writing();
    it.drawn(now, Some(0));
    let times = it.times();
    assert!(it.looked(Some(""), times, now + SOON, Some(0)));
    // Key by key too, each drawn: deleted, there is nothing to see.
    let (mut it, mut now) = typed(b"a");
    it.drawn(now, Some(0));
    now += SOON;
    it.typed(b"\x7f", now, Some(0));
    let times = it.times();
    assert!(it.looked(Some(""), times, now, Some(0)));
    // A Tab, or the answer to a question: no text ever comes up. Windows
    // can't say when it was read.
    for (unread, long) in [(Some(0), NOT_IN_THE_BOX), (None, NOTHING_TO_DRAW)] {
        for data in [&b"\t"[..], b"1", b"\x1b[A"] {
            let (mut it, now) = typed(data);
            it.drawn(now, unread);
            let times = it.times();
            assert!(!it.looked(Some(""), times, now + long - SOON, unread), "{data:?}");
            assert!(it.looked(Some(""), times, now + long, unread), "{data:?}");
        }
    }
}

/// Plyloft's own words in the box are not the person's.
#[test]
fn text_in_the_box_is_the_persons_only_after_keys() {
    let (mut it, now) = typed(b"abc\r");
    it.drawn(now, Some(0));
    it.own();
    let times = it.times();
    assert!(it.looked(Some("[Plyloft] Review"), times, now + SOON, Some(0)) && !it.shown());
}

/// An Enter read in one piece with the text may be a line break in the box.
#[test]
fn an_enter_read_with_its_text_is_not_yet_a_message_sent() {
    let one_by_one = |unread| {
        let (mut it, now) = typed(b"abc");
        it.typed(b"\r", now, unread);
        it.writing();
        (it, now)
    };
    for (mut it, now) in [typed(b"abc\r"), one_by_one(Some(3)), one_by_one(None)] {
        it.drawn(now, Some(0));
        let times = it.times();
        assert!(!it.looked(Some(""), times, now + SOON, Some(0)));
        assert!(it.unproven(now + SOON, Some(0)));
        assert!(it.looked(Some("abc"), times, now + SOON, Some(0)) && it.shown());
        assert!(it.looked(Some(""), times, now + SOON, Some(0)) && !it.shown());
    }
}

/// `claude-send-esc-scrolled-2-text-back.txt`: an Esc brings the message just
/// sent back into Claude's box.
#[test]
fn text_that_comes_up_after_a_key_is_the_persons() {
    let (mut it, now) = typed(b"");
    let look = |it: &mut Typed, text: &str, at: Instant| {
        let times = it.times();
        assert!(it.looked(Some(text), times, at, Some(0)), "never held for");
        it.shown()
    };
    assert!(!look(&mut it, "a suggestion", now), "no key");
    it.typed(b"\x1b", now, Some(0));
    assert!(!look(&mut it, "", now + SOON), "not back yet");
    assert!(look(&mut it, "hello", now + SOON * 2));
    assert!(!look(&mut it, "", now + TEXT_BACK), "cleared");
    assert!(!look(&mut it, "a suggestion", now + TEXT_BACK), "no key since");
    // Plyloft's own words after it are not theirs.
    it.typed(b"\x1b", now, Some(0));
    it.own();
    assert!(!look(&mut it, "[Plyloft] Review", now + SOON));
}
