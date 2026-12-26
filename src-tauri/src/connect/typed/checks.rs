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
        let at = now() - ago;
        self.0.sent("pty-d", Enter { at, pasted: false });
        self.with(|r| *r.enters.get_mut("d").unwrap() = at);
        at
    }
    /// What the window says of the chats.
    fn says(&self, state: ChatState) {
        let ids = ["a", "b", "d"].map(|id| (id.to_owned(), state));
        self.0.command("w", Action::States { states: ids.into() }, None).unwrap();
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
        assert!(w.with(|r| r.typed.contains_key("d")), "{started} {user}");
    }
    // One that says nothing of its turn: only from a prompt known to be free.
    w.with(|r| r.typed_checked("d", None));
    assert_eq!(w.held(), Some("changed"));
}

#[test]
fn only_what_is_sent_counts_and_not_the_lines_of_a_paste() {
    assert!(Enter::of(b"hello").is_none());
    assert!(Enter::of(b"\x1b[200~one\x1b[201~").is_none());
    for (data, pasted) in [
        (&b"\r"[..], false), (b"\x03", false), (b"x\n", false),
        (b"\x1b[200~one\ntwo\x1b[201~", true),
        (b"\x1b[200~one\ntwo\x1b[201~\r", false),
        (b"\x1b[200~one\x1b[201~\r\x1b[200~\x1b[201~", false),
        (b"\x1b[200~one\ntwo", false),
    ] {
        assert_eq!(Enter::of(data).unwrap().pasted, pasted, "{data:?}");
    }
    let w = Walk::new();
    w.0.sent("pty-d", Enter::of(b"\x1b[200~one\ntwo\x1b[201~").unwrap());
    assert!(w.with(|r| r.typed.is_empty()));
}
