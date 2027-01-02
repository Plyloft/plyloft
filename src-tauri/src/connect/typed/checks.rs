use super::super::tests::fixture;
use super::*;

const T: i64 = 20_000;

/// The order the app asks for after a restart: the setup message goes to `d`
/// before anybody is an orchestrator, so before the team exists.
struct Walk(Hub);
impl Walk {
    fn new() -> Self {
        let hub = Hub::default();
        hub.0.lock().insert("w".into(), fixture());
        Self(hub)
    }
    fn with<T>(&self, f: impl FnOnce(&mut Room) -> T) -> T {
        f(self.0 .0.lock().get_mut("w").unwrap())
    }
    /// An Enter, `ago` milliseconds back.
    fn enter(&self, ago: i64) -> i64 {
        self.types(ago, b"\r")
    }
    fn types(&self, ago: i64, data: &[u8]) -> i64 {
        let at = now() - ago;
        self.0.sent("pty-d", Enter { at, before: 0, ..Enter::of(data).unwrap() });
        self.with(|r| { if let Some(sent) = r.enters.get_mut("d") { *sent = at; } });
        at
    }
    /// A first message and its turn, which runs on after its call.
    fn at_work() -> (Self, i64) {
        let w = Self::new();
        let first = w.enter(30_000);
        w.call(first + 7);
        assert!(!w.with(|r| r.unsettled("d")), "the control");
        w.says(ChatState::Working);
        (w, first)
    }
    /// What the window says of the chats.
    fn says(&self, state: ChatState) {
        let ids = ["a", "b", "d"].map(|id| (id.to_owned(), state));
        self.0.command("w", Action::States { states: ids.into(), drafts: HashSet::new() }, None).unwrap();
    }
    fn call(&self, started: i64) {
        self.with(|r| r.typed_checked("d", Some(&Turn { started, user: true })));
    }
    /// Recreate, Allow, and a task that has waited: why `d` isn't woken.
    fn held(&self) -> Option<&'static str> {
        self.with(|r| {
            if !r.nodes.iter().any(|p| p.orchestrator) {
                let links = vec![Member { id: "d".into(), tasks: true }];
                r.control(Action::Orchestrate { id: "a".into(), topic: "Team work".into(), links }).unwrap();
                r.control(Action::AllowWaking { id: "a".into(), wakes: 3, hours: 1 }).unwrap();
                r.assign("a", vec!["d".into()], "Fix it").unwrap();
                r.items[0].created -= T;
            }
        });
        self.says(ChatState::YourTurn);
        self.0.wake_next("w").into_iter().find(|n| n.to == "d").unwrap().held
    }
}

/// For the terminals' own tests: a team's Codex in `pty-d`, and whether it is
/// known which conversation it is in.
impl Hub {
    pub(crate) fn codex_for_tests(&self) {
        self.0.lock().insert("w".into(), fixture());
    }
    pub(crate) fn call_for_tests(&self) {
        let started = now();
        self.0.lock().get_mut("w").unwrap().typed_checked("d", Some(&Turn { started, user: true }));
    }
    pub(crate) fn known_for_tests(&self) -> bool {
        !self.0.lock()["w"].unsettled("d")
    }
}

#[test]
fn the_setup_message_sent_before_the_team_exists_says_which_conversation_it_is() {
    let w = Walk::new();
    let at = w.enter(10_000);
    w.call(at + 7);
    assert_eq!(w.held(), None);
}

#[test]
fn a_question_answered_before_the_setup_message_does_not_spoil_it() {
    let w = Walk::new();
    w.enter(30_000); // Codex asked about the folder
    w.says(ChatState::YourTurn); // still no orchestrator
    let at = w.enter(10_000);
    w.call(at + 7);
    assert_eq!(w.held(), None);
}

/// At its free prompt, text and Enter together: the window still says what
/// the redraw of a moment ago looked like.
#[test]
fn asking_it_once_is_enough_the_first_time() {
    for said in [ChatState::Working, ChatState::Unknown] {
        let w = Walk::new();
        w.enter(40_000);
        w.enter(39_000);
        assert_eq!(w.held(), Some("changed"));
        w.says(said);
        let at = w.enter(10_000);
        assert_eq!(w.held(), Some("changed"), "no call has followed it");
        w.call(at + 7);
        assert_eq!(w.held(), None, "{said:?}");
    }
}

#[test]
fn a_turn_that_ran_already_proves_nothing_of_what_was_entered_in_it() {
    let w = Walk::new();
    let first = w.enter(30_000);
    w.call(first + 7);
    w.says(ChatState::Working);
    w.enter(10_000); // `/new`, behind the turn
    w.call(first + 7);
    assert_eq!(w.held(), Some("changed"));
}

/// Two behind a turn: the first one's turn begins after both, and `/new`
/// still waits. Also when the state came late and nobody said "working".
#[test]
fn a_turn_after_two_enters_may_be_of_the_first() {
    for said in [Some(ChatState::Working), Some(ChatState::Unknown), None] {
        let w = Walk::new();
        let first = w.enter(30_000);
        w.call(first + 7);
        if let Some(s) = said {
            w.says(s);
        }
        w.enter(11_000);
        let last = w.enter(10_000);
        w.call(last + 500);
        assert_eq!(w.held(), Some("changed"), "{said:?}");
    }
}

#[test]
fn a_turn_codex_began_by_itself_or_that_can_not_be_placed_proves_nothing() {
    let w = Walk::new();
    let at = w.enter(10_000);
    for (started, user) in [(at + 7, false), (at - 1, true), (now() + 60_000, true)] {
        w.with(|r| r.typed_checked("d", Some(&Turn { started, user })));
        assert!(w.with(|r| r.unsettled("d")), "{started} {user}");
    }
    // One that says nothing of its turn: only from a prompt known to be free.
    w.with(|r| r.typed_checked("d", None));
    assert_eq!(w.held(), Some("changed"));
}

/// The turn that runs began before `/new`, but the message behind it doesn't.
#[test]
fn what_waits_behind_a_turn_is_never_taken_for_what_came_after_it() {
    for (first, then) in [
        (&b"go on\t"[..], Some(&b"/new\r"[..])),
        (b"\t", Some(b"\r")),
        (b"go on\r/new\r", None),
        (b"go on\t/new\t", None),
        (b"go on\r", Some(b"/new\t")),
        (b"/new\t", None),
        (b"/new\r", None),
    ] {
        let (w, _) = Walk::at_work();
        let mut at = w.types(11_000, first);
        if let Some(then) = then {
            at = w.types(10_000, then);
        }
        w.call(at + 500);
        assert_eq!(w.held(), Some("changed"), "{first:?} {then:?}");
        // Once all of it has run, asking it once settles it.
        let at = w.enter(9_000);
        w.call(at + 7);
        assert_eq!(w.held(), None, "{first:?} {then:?}");
    }
}

/// Measured with Codex 0.180.0: Tab at a free prompt sends plain words. `/new`
/// and one Tab only completes; nobody knows about a second.
#[test]
fn a_tab_at_a_free_prompt_may_have_sent() {
    for data in [&b"/new\t\t"[..], b"say hi\t", b"\t"] {
        let (w, _) = Walk::at_work();
        assert_eq!(w.held(), None);
        w.types(9_000, data);
        // Free again says that it ran, not what it was.
        assert_eq!(w.held(), Some("changed"), "{data:?}");
    }
}

/// `@fi`, Tab, the rest and Enter: that message alone settles it, also when
/// the window had no time to see the prompt free in between.
#[test]
fn a_word_completed_with_tab_does_not_spoil_the_message_it_is_in() {
    let (w, _) = Walk::at_work();
    assert_eq!(w.held(), None);
    w.types(9_000, b"\t");
    let at = w.enter(8_000);
    w.call(at + 7);
    assert_eq!(w.held(), None);
    // Sent with Tab, it settles itself.
    let at = w.types(7_000, b"use Connect\t");
    w.call(at + 7);
    assert_eq!(w.held(), None);
}

/// The Tab sent "go on", and `/new` waits behind it.
#[test]
fn the_turn_a_tab_began_proves_nothing_of_what_follows() {
    for (gap, turn) in [(1_000, 7), (5, 7), (1_000, 1_500)] {
        let (w, _) = Walk::at_work();
        assert_eq!(w.held(), None);
        let tab = w.types(9_000, b"go on\t");
        // In the last one the clock goes back before `/new`.
        let back = if turn > gap { 1_500 } else { 0 };
        let at = tab + gap;
        w.0.sent("pty-d", Enter { at, before: if back > 0 { tab + 2_000 } else { 0 }, sends: 1, tabs: 0, answered: false });
        w.with(|r| *r.enters.get_mut("d").unwrap() = at);
        w.call(tab + turn);
        assert_eq!(w.held(), Some("changed"), "{gap} {turn}");
    }
    let (w, _) = Walk::at_work();
    assert_eq!(w.held(), None);
    let at = w.types(9_000, b"go on\t/new\r");
    w.call(at + 7);
    assert_eq!(w.held(), Some("changed"), "one write");
    // Two sent with Tab at once: the second one's turn comes after `/new`.
    let (w, _) = Walk::at_work();
    assert_eq!(w.held(), None);
    w.types(9_000, b"go on\tand on\t");
    let new = w.enter(8_000);
    w.call(new + 500);
    assert_eq!(w.held(), Some("changed"), "two Tabs");
}

/// No Enter was seen before that turn: it began with the chat, or before
/// Connect was on.
#[test]
fn a_turn_whose_start_was_not_seen_still_counts_as_one() {
    let w = Walk::new();
    w.call(now() - 30_000);
    let at = w.enter(10_000);
    w.call(at + 500);
    assert_eq!(w.held(), Some("changed"));
}

#[test]
fn a_clock_set_back_during_a_turn_proves_nothing() {
    // In a turn that is known, and in one that isn't.
    let (w, _) = Walk::at_work();
    let turn = w.enter(10_000) + 5_000;
    w.call(turn);
    assert_eq!(w.held(), Some("changed"));
    let w = Walk::new();
    let at = now() - 10_000;
    w.0.sent("pty-d", Enter { at, before: at + 6_000, sends: 1, tabs: 0, answered: false });
    w.with(|r| *r.enters.get_mut("d").unwrap() = at);
    w.call(at + 5_000);
    assert_eq!(w.held(), Some("changed"));
    // At a free prompt no turn runs, so nothing is dated by the old clock.
    let at = now() - 5_000;
    w.0.sent("pty-d", Enter { at, before: now() + 60_000, sends: 1, tabs: 0, answered: false });
    w.with(|r| *r.enters.get_mut("d").unwrap() = at);
    w.call(at + 7);
    assert_eq!(w.held(), None);
}

#[test]
fn a_clock_set_back_is_noticed_and_a_sleep_or_a_small_step_is_not() {
    let mut c = Clock::default();
    assert_eq!([c.look(0, 1_000), c.look(5_000, 6_100), c.look(6_000, 6_950), c.look(7_000, 90_000)], [0; 4]);
    assert_eq!(c.look(8_000, 61_000), 91_000);
    assert_eq!(c.look(9_000, 62_000), 91_000);
}

/// Right after it opens Codex may still be starting its MCP servers, with a
/// message waiting and a prompt that looks free.
#[test]
fn until_its_first_call_a_free_prompt_is_believed_only_after_a_while() {
    let w = Walk::new();
    w.enter(9_000);
    w.says(ChatState::YourTurn);
    let new = w.enter(5_000); // `/new`
    w.call(new + 500); // the first one's turn
    assert_eq!(w.held(), Some("changed"));
    // It has called now, so a prompt seen free is free.
    let at = w.enter(4_000);
    w.call(at + 7);
    assert_eq!(w.held(), None);
}

#[test]
fn only_what_is_sent_counts_and_not_the_lines_of_a_paste() {
    assert!(Enter::of(b"hello").is_none() && Enter::of(b"\x1b[Z").is_none());
    for paste in [&b"\x1b[200~one\x1b[201~"[..], b"\x1b[200~one\n\ttwo\r\x1b[201~"] {
        assert!(Enter::of(paste).is_none(), "{paste:?}");
    }
    for (data, sends, tabs) in [
        (&b"\r"[..], 1, 0), (b"\x03", 1, 0), (b"x\n", 1, 0), (b"a\rb\r", 2, 0),
        (b"\t", 0, 1), (b"a\tb\r", 1, 1), (b"a\rb\t", 2, 0),
        (b"\x1b[200~one\ntwo\x1b[201~\r", 1, 0),
        (b"\x1b[200~one\x1b[201~\r\x1b[200~\n\x1b[201~", 1, 0),
        (b"\x1b[200~one\ntwo", 1, 0),
    ] {
        let e = Enter::of(data).unwrap();
        assert_eq!((e.sends, e.tabs), (sends, tabs), "{data:?}");
    }
}

/// A Tab is no Enter for anything else that ends when the person sends.
#[test]
fn a_tab_ends_no_review() {
    let w = Walk::new();
    w.held(); // the team, and its two-way link
    w.says(ChatState::Working);
    w.with(|r| r.post("d".into(), vec!["a".into()], "Question".into(), "rev".into(), true, true).unwrap());
    let open = || w.with(|r| r.items.iter().find(|x| x.kind != "task").unwrap().open());
    w.types(0, b"\t");
    assert!(open());
    w.types(0, b"\r");
    assert!(!open());
}

/// A permission answered with Enter in the turn that asked for it: the chat is
/// still woken when that turn is over. Anything really sent there still counts.
#[test]
fn an_answered_permission_leaves_the_conversation_known() {
    let answer = |w: &Walk, ago: i64| {
        let at = now() - ago;
        w.0.sent("pty-d", Enter { at, answered: true, ..Enter::new() });
        w.with(|r| *r.enters.get_mut("d").unwrap() = at);
    };
    let (w, _) = Walk::at_work();
    answer(&w, 12_000);
    answer(&w, 10_000);
    assert_eq!(w.held(), None);

    let (w, first) = Walk::at_work();
    answer(&w, 12_000);
    w.enter(11_000); // `/new`, behind the turn
    answer(&w, 10_000);
    w.call(first + 7);
    assert_eq!(w.held(), Some("changed"));

    // Asked before its first call: the call of that turn still says where it is.
    let w = Walk::new();
    let first = w.enter(30_000);
    answer(&w, 12_000);
    assert_eq!(w.held(), Some("changed"));
    w.call(first + 7);
    w.with(|r| *r.enters.get_mut("d").unwrap() -= T);
    assert_eq!(w.held(), None);
}

/// Codex opened by a team asks about its folder. The person answers it, and
/// Plyloft types its first message a few seconds later, before any call.
#[test]
fn the_folder_question_answered_by_hand_does_not_hide_the_first_message() {
    use crate::pty_answers::{Answers, KeySeen};
    let trust = KeySeen { drawn: 7, marked: 1, starts: true };
    for (seen, held) in [(Some(trust), None), (None, Some("changed"))] {
        let w = Walk::new();
        let mut keys = Answers::default();
        let sent = |ago: i64, answered: bool| {
            let at = now() - ago;
            w.0.sent("pty-d", Enter { at, answered, ..Enter::new() });
            w.with(|r| *r.enters.get_mut("d").unwrap() = at);
            at
        };
        sent(14_000, keys.wrote(b"\r", seen, 7, false));
        w.says(ChatState::YourTurn);
        let at = sent(10_000, keys.wrote(b"\r", None, 9, true));
        w.call(at + 7);
        assert_eq!(w.held(), held);
        // Whatever is sent after that counts as before.
        w.enter(5_000);
        assert_eq!(w.held(), Some("changed"));
    }
}
