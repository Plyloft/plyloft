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
