use super::super::tests::{fixture, link};
use super::*;

const T: i64 = PATIENCE + 1000;

fn beat(r: &mut Room, id: &str, state: ChatState) {
    r.states.insert(id.into(), (state, now()));
}
fn free(r: &mut Room) {
    for id in ["a", "b", "d", "f"] {
        beat(r, id, ChatState::YourTurn);
    }
}
/// `a` (Claude) leads `d` (Codex) and `b` (Claude). `f` is outside.
fn team() -> Room {
    let mut r = fixture();
    let links = ["d", "b"].map(|id| Member { id: id.into(), tasks: true }).into();
    r.control(Action::Orchestrate { id: "a".into(), topic: "Team work".into(), links }).unwrap();
    free(&mut r);
    r
}
fn allow(r: &mut Room, wakes: u8) {
    r.control(Action::AllowWaking { id: "a".into(), wakes, hours: 1 }).unwrap();
}
/// A task that has waited long enough.
fn give(r: &mut Room, to: &str, text: &str) -> String {
    let key = r.assign("a", vec![to.into()], text).unwrap()[0].0.clone();
    age(r, &key);
    key
}
fn age(r: &mut Room, key: &str) {
    r.items.iter_mut().find(|x| x.id == key).unwrap().created -= T;
}
fn due(r: &Room) -> Option<(String, String)> {
    r.wake_next(now()).filter(|n| n.held.is_none()).map(|n| (n.item, n.to))
}
fn why(r: &Room) -> Option<&'static str> {
    r.wake_next(now()).and_then(|n| n.held)
}
fn press(r: &mut Room, key: &str, to: &str) -> Result<u32> {
    let seen = r.peer(to)?.clone();
    let mut wrote = 0;
    r.wake_now(key, &seen, |_| { wrote += 1; Ok(()) }).map(|_| wrote)
}

#[test]
fn it_is_off_until_the_person_allows_it_and_within_limits() {
    let mut r = team();
    let key = give(&mut r, "d", "Fix it");
    assert!(r.waking.is_empty() && r.wake_next(now()).is_none());
    assert!(press(&mut r, &key, "d").is_err());
    let ask = |id: &str, wakes, hours| Action::AllowWaking { id: id.into(), wakes, hours };
    for no in [ask("a", 0, 1), ask("a", 13, 1), ask("a", 3, 0), ask("a", 3, 9), ask("d", 3, 1), ask("f", 3, 1)] {
        assert!(r.control(no).is_err());
    }
    allow(&mut r, 3);
    assert_eq!(due(&r), Some((key.clone(), "d".into())));
    assert_eq!(press(&mut r, &key, "d"), Ok(1));
    assert_eq!((r.waking["a"].left, r.waking["a"].of), (2, 3));
    // Collected or not, the same task never wakes twice.
    free(&mut r);
    r.woke.clear();
    r.typed.clear();
    assert!(r.wake_next(now()).is_none() && press(&mut r, &key, "d").is_err());
    assert!(r.items[0].received.is_empty());
}

#[test]
fn only_a_task_or_a_report_on_one_wakes_and_only_after_a_moment() {
    let mut r = team();
    link(&mut r, "f", "b", None);
    allow(&mut r, 6);
    let note = r.post("a".into(), vec!["d".into()], "Private".into(), String::new(), false, true).unwrap();
    // A chat can write what a report looks like. It isn't one.
    let fake = r.post("d".into(), vec!["a".into()], "Task report · completed · x".into(), String::new(), false, true).unwrap();
    let other = r.post("f".into(), vec!["b".into()], "Private".into(), String::new(), false, true).unwrap();
    for key in [&note, &fake, &other] {
        age(&mut r, key);
    }
    assert!(r.wake_next(now()).is_none());
    let new = r.assign("a", vec!["b".into()], "Just now").unwrap()[0].0.clone();
    assert!(r.wake_next(now()).is_none());
    age(&mut r, &new);
    assert_eq!(due(&r), Some((new.clone(), "b".into())));
    // Its report wakes the orchestrator.
    Room::task_received(r.items.iter_mut().find(|x| x.id == new).unwrap());
    r.report_task("b", &new, "accepted", "On it").unwrap();
    r.report_task("b", &new, "completed", "Done").unwrap();
    let report = r.items[0].id.clone();
    age(&mut r, &report);
    assert_eq!(due(&r), Some((report, "a".into())));
}

#[test]
fn whatever_is_not_provably_free_is_refused() {
    type Case = (&'static str, fn(&mut Room));
    let cases: [Case; 12] = [
        ("question", |r| beat(r, "d", ChatState::AsksPerson)),
        ("question", |r| beat(r, "a", ChatState::AsksPerson)),
        ("busy", |r| beat(r, "d", ChatState::Working)),
        ("busy", |r| beat(r, "d", ChatState::Unknown)),
        ("busy", |r| { r.states.remove("d"); }),
        ("busy", |r| { r.states.insert("d".into(), (ChatState::YourTurn, now() - 25_000)); }),
        ("changed", |r| { r.typed.insert("d".into()); }),
        ("unverified", |r| r.nodes.iter_mut().find(|p| p.id == "d").unwrap().ready = false),
        ("unverified", |r| r.nodes.iter_mut().find(|p| p.id == "d").unwrap().trial = true),
        ("", |r| { r.listening.insert("d".into()); }),
        ("", |r| r.control(Action::Pause { id: "d".into(), paused: true }).unwrap()),
        ("review", |r| {
            r.post("d".into(), vec!["a".into()], "Question".into(), "rev".into(), true, true).unwrap();
        }),
    ];
    for (n, (reason, change)) in cases.into_iter().enumerate() {
        let mut r = team();
        allow(&mut r, 3);
        let key = give(&mut r, "d", "Fix it");
        change(&mut r);
        assert_eq!(due(&r), None, "{n}");
        assert_eq!(why(&r).unwrap_or(""), reason, "{n}");
        assert!(press(&mut r, &key, "d").is_err(), "{n}");
        assert_eq!(r.waking["a"].left, 3, "{n}");
    }
}

#[test]
fn a_conversation_that_changed_is_never_woken() {
    let mut r = team();
    allow(&mut r, 3);
    let key = give(&mut r, "b", "Fix it");
    let hub = Hub::default();
    let (pty, same) = (r.peer("b").unwrap().pty.clone(), r.peer("b").unwrap().thread.clone());
    // Another launch, or an epoch later, is another chat.
    let mut seen = r.peer("b").unwrap().clone();
    seen.epoch += 1;
    assert!(r.wake_now(&key, &seen, |_| panic!("epoch")).is_err());
    hub.0.lock().insert("w".into(), r.clone());
    assert_eq!(hub.wake_next("w").unwrap().item, key);
    // `/clear`, `/resume`: Claude's own file names another one.
    assert!(hub.wake("w", &key, "b", |_| Some(id()), |_| panic!("changed")).is_err());
    assert!(hub.0.lock()["w"].peer("b").is_err(), "and its links are gone");
    hub.0.lock().insert("w".into(), r.clone());
    assert!(hub.wake("w", &key, "b", |_| None, |_| panic!("not known")).is_err());
    // A change that lands between the look and the write.
    hub.0.lock().insert("w".into(), r.clone());
    let inner = hub.clone();
    let switched = pty.clone();
    let race = |p: &Peer| { inner.end(&switched); p.thread.clone() };
    assert!(hub.wake("w", &key, "b", race, |_| panic!("continued on")).is_err());
    hub.0.lock().insert("w".into(), r);
    let mut to = None;
    hub.wake("w", &key, "b", |_| same, |pty| { to = Some(pty.to_owned()); Ok(()) }).unwrap();
    assert_eq!(to, Some(pty));
}

#[test]
fn an_enter_in_codex_counts_until_its_next_connect_call() {
    let mut r = team();
    allow(&mut r, 3);
    let key = give(&mut r, "d", "Fix it");
    let hub = Hub::default();
    hub.0.lock().insert("w".into(), r);
    hub.submitted("pty-d");
    assert_eq!(hub.wake_next("w").unwrap().held, Some("changed"));
    hub.0.lock().get_mut("w").unwrap().typed.clear(); // what a checked call does
    hub.wake("w", &key, "d", |_| panic!("Codex has no such file"), |_| Ok(())).unwrap();
    assert!(hub.0.lock()["w"].typed.contains("d"), "the wake is an Enter too");
}

/// Every task is reported at once and every report brings the next task: two
/// chats that would go on for ever.
#[test]
fn two_chats_that_wake_each_other_stop_at_the_number_the_person_set() {
    for cap in [1u8, 3, 12] {
        let mut r = team();
        allow(&mut r, cap);
        give(&mut r, "d", "Round 0");
        let mut wakes = 0;
        for round in 1..200 {
            free(&mut r);
            r.typed.clear();
            r.woke.clear();
            let Some((key, to)) = due(&r) else { break };
            press(&mut r, &key, &to).unwrap();
            wakes += 1;
            // The woken chat receives, does its part and stops.
            let item = r.items.iter_mut().find(|x| x.id == key).unwrap();
            if item.kind == "task" {
                Room::task_received(item);
                r.report_task("d", &key, "accepted", "On it").unwrap();
                r.report_task("d", &key, "completed", "Done").unwrap();
                let report = r.items[0].id.clone();
                age(&mut r, &report);
            } else {
                item.received.push("a".into());
                item.close("read");
                give(&mut r, "d", &format!("Round {round}"));
            }
        }
        assert_eq!(wakes, u32::from(cap));
        assert_eq!((r.waking["a"].left, r.waking["a"].stopped), (0, Some("used")));
        assert!(r.items.iter().any(|x| x.status == "sent"), "something still waits, and stays there");
        // Nothing but the person's press gives more.
        r.changed();
        free(&mut r);
        assert!(r.wake_next(now()).is_none());
        allow(&mut r, 2);
        assert_eq!(r.waking["a"].left, 2);
    }
}

#[test]
fn it_stops_at_once_and_says_why() {
    type Case = (&'static str, fn(&mut Room));
    let cases: [Case; 6] = [
        ("paused", |r| r.control(Action::Pause { id: "*".into(), paused: true }).unwrap()),
        ("paused", |r| r.control(Action::Pause { id: "a".into(), paused: true }).unwrap()),
        ("person", |r| r.control(Action::StopWaking { id: "a".into() }).unwrap()),
        ("usageLimit", |r| r.control(Action::States { states: HashMap::from([("b".into(), ChatState::UsageLimit)]) }).unwrap()),
        ("time", |r| r.expire(now() + HOUR)),
        ("time", |r| r.expire(now() - HOUR)),
    ];
    for (n, (reason, change)) in cases.into_iter().enumerate() {
        let mut r = team();
        allow(&mut r, 3);
        let key = give(&mut r, "d", "Fix it");
        change(&mut r);
        assert_eq!(r.waking["a"].stopped, Some(reason), "{n}");
        // Undoing the cause doesn't give the permission back.
        for id in ["*", "a"] {
            let _ = r.control(Action::Pause { id: id.into(), paused: false });
        }
        free(&mut r);
        assert!(r.wake_next(now()).is_none() && press(&mut r, &key, "d").is_err(), "{n}");
    }
    let gone: [fn(&mut Room); 3] = [
        |r| r.control(Action::StopOrchestrating { id: "a".into() }).unwrap(),
        |r| r.control(Action::Enable { enabled: false }).unwrap(),
        |r| r.remove("a"),
    ];
    for change in gone {
        let mut r = team();
        allow(&mut r, 3);
        change(&mut r);
        assert!(r.waking.is_empty());
    }
}

#[test]
fn a_refused_write_costs_nothing_and_one_chat_is_not_woken_twice_in_a_row() {
    let mut r = team();
    allow(&mut r, 3);
    let first = give(&mut r, "b", "One");
    give(&mut r, "b", "Two");
    let seen = r.peer("b").unwrap().clone();
    assert!(r.wake_now(&first, &seen, |_| Err("busy".into())).is_err());
    assert_eq!((r.waking["a"].left, due(&r).unwrap().0), (3, first.clone()));
    press(&mut r, &first, "b").unwrap();
    free(&mut r);
    assert!(due(&r).is_none());
    r.woke.insert("b".into(), now() - APART);
    assert!(due(&r).is_some());
}

#[test]
fn the_sentence_is_plyloft_s_own_everywhere() {
    let window = include_str!("../../../../src/lib/connectWaking.ts");
    assert!(window.contains(SENTENCE));
    assert!(!SENTENCE.contains(char::is_control));
    assert!(crate::session_titles::PLYLOFT_MESSAGES.iter().any(|(opens, ends)| SENTENCE.starts_with(opens) && SENTENCE.ends_with(ends)));
}

#[test]
fn a_restart_brings_no_permission_back() {
    let dir = tempfile::tempdir().unwrap();
    let hub = Hub::default();
    hub.open_teams(dir.path());
    let mut r = team();
    allow(&mut r, 3);
    give(&mut r, "d", "Fix it");
    hub.0.lock().insert("w".into(), r);
    hub.apply("w", Action::View, None).unwrap();
    hub.shutdown();
    let again = Hub::default();
    again.open_teams(dir.path());
    let seen = again.apply("w", Action::View, None).unwrap();
    assert_eq!((seen.before.len(), seen.waking.len()), (1, 0));
    assert!(again.wake_next("w").is_none());
}
