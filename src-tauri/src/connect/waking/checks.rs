use super::super::tests::{fixture, link};
use super::*;

const T: i64 = PATIENCE + 1000;

fn beat(r: &mut Room, id: &str, state: ChatState) {
    r.states.insert(id.into(), (state, now()));
}
fn free(r: &mut Room) {
    for id in ["a", "b", "d", "f"] {
        beat(r, id, ChatState::YourTurn);
        r.nothing_waits(id, now());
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
    r.wake_next(now()).into_iter().find(|n| n.held.is_none()).map(|n| (n.item, n.to))
}
fn why(r: &Room) -> Option<&'static str> {
    r.wake_next(now()).into_iter().find_map(|n| n.held)
}
fn press(r: &mut Room, key: &str, to: &str) -> Result<u32> {
    let seen = r.peer(to)?.clone();
    let mut wrote = 0;
    r.wake_now(key, &seen, false, |_| { wrote += 1; Ok(()) }).map(|_| wrote)
}

#[test]
fn it_is_off_until_the_person_allows_it_and_within_limits() {
    let mut r = team();
    let key = give(&mut r, "d", "Fix it");
    assert!(r.waking.is_empty() && r.wake_next(now()).is_empty());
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
    assert!(r.wake_next(now()).is_empty() && press(&mut r, &key, "d").is_err());
    assert!(r.items[0].received.is_empty());
}

/// The page says that Plyloft woke its chat, instead of "Up next".
#[test]
fn the_window_hears_that_a_chat_was_woken_for_its_task() {
    let mut r = team();
    allow(&mut r, 3);
    let key = give(&mut r, "d", "Fix it");
    let said = |r: &Room| serde_json::to_value(&r.items[0]).unwrap()["woken"].clone();
    assert_eq!(said(&r), false);
    press(&mut r, &key, "d").unwrap();
    assert_eq!((said(&r), r.items[0].status), (serde_json::json!(true), "sent"));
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
    assert!(r.wake_next(now()).is_empty());
    let new = r.assign("a", vec!["b".into()], "Just now").unwrap()[0].0.clone();
    assert!(r.wake_next(now()).is_empty());
    age(&mut r, &new);
    assert_eq!(due(&r), Some((new.clone(), "b".into())));
    // Its report wakes the orchestrator.
    Room::task_received(r.items.iter_mut().find(|x| x.id == new).unwrap());
    r.report_task("b", &new, "accepted", "On it", None).unwrap();
    r.report_task("b", &new, "completed", "Done", None).unwrap();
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
        ("unknown", |r| beat(r, "d", ChatState::Unknown)),
        ("unknown", |r| { r.states.remove("d"); }),
        ("unknown", |r| { r.states.insert("d".into(), (ChatState::YourTurn, now() - 25_000)); }),
        ("changed", |r| { r.typed.insert("d".into(), Default::default()); }),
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
    assert!(r.wake_now(&key, &seen, false, |_| panic!("epoch")).is_err());
    hub.0.lock().insert("w".into(), r.clone());
    assert_eq!(hub.wake_next("w")[0].item, key);
    // `/clear`, `/resume`: Claude's own file names another one.
    assert!(hub.wake("w", &key, "b", |_| Some(id()), |_, _| panic!("changed")).is_err());
    assert!(hub.0.lock()["w"].peer("b").is_err(), "and its links are gone");
    hub.0.lock().insert("w".into(), r.clone());
    let words = hub.wake("w", &key, "b", |_| None, |_, _| panic!("not known")).unwrap_err();
    assert!(!words.contains("another conversation"), "{words}");
    let seen = hub.0.lock()["w"].clone();
    assert!(seen.peer("b").is_ok() && seen.takes_tasks("a", "b"), "a failed read takes nobody out");
    assert_eq!((seen.version, seen.waking["a"].left), (r.version, 3));
    assert!(hub.wake_next("w").iter().any(|n| n.item == key && n.held.is_none()), "and it is tried again");
    // A change that lands between the look and the write.
    hub.0.lock().insert("w".into(), r.clone());
    let inner = hub.clone();
    let switched = pty.clone();
    let race = |p: &Peer| { inner.end(&switched); p.thread.clone() };
    assert!(hub.wake("w", &key, "b", race, |_, _| panic!("continued on")).is_err());
    hub.0.lock().insert("w".into(), r);
    let mut to = None;
    hub.wake("w", &key, "b", |_| same.clone(), |pty, _| { to = Some(pty.to_owned()); Ok(()) }).unwrap();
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
    assert_eq!(hub.wake_next("w")[0].held, Some("changed"));
    hub.0.lock().get_mut("w").unwrap().typed_checked("d", None); // what a checked call does
    free(hub.0.lock().get_mut("w").unwrap());
    hub.wake("w", &key, "d", |_| panic!("Codex has no such file"), |_, _| Ok(())).unwrap();
    assert!(hub.0.lock()["w"].unsettled("d"), "the wake is an Enter too");
}

/// The worker is woken for the task and the orchestrator for its report: one
/// of the number, also when that was the last.
#[test]
fn a_task_and_its_report_count_once_and_the_number_is_never_passed() {
    let mut r = team();
    allow(&mut r, 1);
    let first = give(&mut r, "d", "One");
    let other = give(&mut r, "b", "Two");
    press(&mut r, &first, "d").unwrap();
    assert_eq!((r.waking["a"].left, r.waking["a"].stopped), (0, None), "its report is to come");
    free(&mut r);
    assert!(due(&r).is_none() && press(&mut r, &other, "b").is_err(), "another task is one too many");
    let done = |r: &mut Room, by: &str, key: &str| {
        Room::task_received(r.items.iter_mut().find(|x| x.id == key).unwrap());
        r.report_task(by, key, "accepted", "On it", None).unwrap();
        r.report_task(by, key, "completed", "Done", None).unwrap();
        let report = r.items[0].id.clone();
        age(r, &report);
        free(r);
        report
    };
    let report = done(&mut r, "d", &first);
    let late = done(&mut r, "b", &other);
    r.expire(now());
    assert_eq!(due(&r), Some((report.clone(), "a".into())));
    assert!(press(&mut r, &late, "a").is_err(), "the report of a task that didn't count");
    press(&mut r, &report, "a").unwrap();
    assert_eq!((r.waking["a"].left, r.waking["a"].stopped), (0, Some("used")));
    free(&mut r);
    r.woke.clear();
    assert!(due(&r).is_none() && press(&mut r, &report, "a").is_err());
    assert!(r.report_task("d", &first, "completed", "Again", None).is_err(), "a task has one report");
    // A report whose task the chat took by itself counts for that task.
    allow(&mut r, 2);
    press(&mut r, &late, "a").unwrap();
    assert_eq!((r.waking["a"].left, r.waking["a"].stopped), (1, None));
}

/// A report that never comes: its task has cost its one, and once the task is
/// over there is nothing left to wake anybody for.
#[test]
fn the_permission_ends_when_the_last_task_that_counted_is_over() {
    let mut r = team();
    allow(&mut r, 1);
    let key = give(&mut r, "d", "One");
    press(&mut r, &key, "d").unwrap();
    // Neither taking it nor accepting it wakes anybody: its report is to come.
    Room::task_received(r.items.iter_mut().find(|x| x.id == key).unwrap());
    r.report_task("d", &key, "accepted", "On it", None).unwrap();
    free(&mut r);
    r.expire(now());
    assert_eq!((r.waking["a"].stopped, due(&r)), (None, None));
    r.items.iter_mut().find(|x| x.id == key).unwrap().withdraw("cancelled");
    r.expire(now());
    assert_eq!(r.waking["a"].stopped, Some("used"));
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
                r.report_task("d", &key, "accepted", "On it", None).unwrap();
                r.report_task("d", &key, "completed", "Done", None).unwrap();
                let report = r.items[0].id.clone();
                age(&mut r, &report);
            } else {
                item.received.push("a".into());
                item.close("read");
                give(&mut r, "d", &format!("Round {round}"));
            }
        }
        assert_eq!(wakes, 2 * u32::from(cap), "each task and its report");
        assert_eq!((r.waking["a"].left, r.waking["a"].stopped), (0, Some("used")));
        assert!(r.items.iter().any(|x| x.status == "sent"), "something still waits, and stays there");
        // Nothing but the person's press gives more.
        r.changed();
        free(&mut r);
        assert!(r.wake_next(now()).is_empty());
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
        ("usageLimit", |r| r.control(Action::States { states: HashMap::from([("b".into(), ChatState::UsageLimit)]), drafts: HashSet::new() }).unwrap()),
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
        assert!(r.wake_next(now()).is_empty() && press(&mut r, &key, "d").is_err(), "{n}");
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
    assert!(r.wake_now(&first, &seen, false, |_| Err("busy".into())).is_err());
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
    assert!(again.wake_next("w").is_empty());
}

#[test]
fn a_chat_that_is_not_free_does_not_hold_the_others() {
    let mut r = team();
    allow(&mut r, 3);
    let first = give(&mut r, "d", "One");
    let same = give(&mut r, "d", "Two");
    let other = give(&mut r, "b", "Three");
    // Free for all Plyloft knows here: the window decides on the screen.
    let all = r.wake_next(now());
    assert_eq!(all.iter().map(|n| (n.item.clone(), n.to.as_str())).collect::<Vec<_>>(), [(first.clone(), "d"), (other.clone(), "b")]);
    beat(&mut r, "d", ChatState::Working);
    let all = r.wake_next(now());
    assert_eq!(all.iter().map(|n| (n.lead.as_str(), n.to.as_str(), n.held)).collect::<Vec<_>>(), [("a", "d", Some("busy")), ("a", "b", None)]);
    press(&mut r, &other, "b").unwrap();
    assert_eq!(r.waking["a"].left, 2);
    assert!(!r.wake_next(now()).iter().any(|n| n.item == other));
    assert!(press(&mut r, &same, "d").is_err());
}

#[test]
fn the_permission_goes_with_the_last_chat_that_takes_tasks() {
    let mut r = team();
    allow(&mut r, 3);
    let links: Vec<String> = r.edges.iter().map(|e| e.id.clone()).collect();
    r.control(Action::Unlink { id: links[0].clone() }).unwrap();
    assert!(r.waking.contains_key("a"));
    r.control(Action::Unlink { id: links[1].clone() }).unwrap();
    assert!(r.waking.is_empty());
}

#[test]
fn a_clock_set_back_gives_no_longer_hours() {
    let mut r = team();
    allow(&mut r, 3);
    let key = give(&mut r, "b", "Fix it");
    // An hour has passed, and the clock on the wall says it hasn't.
    r.waking.get_mut("a").unwrap().ends = std::time::Instant::now();
    r.expire(now());
    assert_eq!(r.waking["a"].stopped, Some("time"));
    assert!(press(&mut r, &key, "b").is_err());
}

/// `/new` typed while Codex works is run when the turn is over: the calls of
/// that turn still name the old conversation.
#[test]
fn an_enter_that_may_be_waiting_in_codex_is_not_settled_by_the_turn_that_runs() {
    let hub = Hub::default();
    let mut r = team();
    allow(&mut r, 3);
    let key = give(&mut r, "d", "Fix it");
    hub.0.lock().insert("w".into(), r);
    let with = |f: &dyn Fn(&mut Room)| f(hub.0.lock().get_mut("w").unwrap());
    let held = || hub.wake_next("w").into_iter().find(|n| n.to == "d").unwrap().held;
    for state in [Some(ChatState::Working), Some(ChatState::AsksPerson), Some(ChatState::Unknown), None] {
        with(&|r| match state {
            Some(s) => beat(r, "d", s),
            None => { r.states.remove("d"); }
        });
        hub.submitted("pty-d");
        with(&|r| { r.typed_checked("d", None); free(r) });
        assert_eq!(held(), Some("changed"), "{state:?}");
        // An Enter at a free prompt starts a turn, and its first call says
        // where that went.
        hub.submitted("pty-d");
        assert_eq!(held(), Some("changed"), "no call has followed it yet");
        with(&|r| { r.typed_checked("d", None); free(r) });
        assert_eq!(held(), None, "{state:?}");
    }
    // Two in a row: the second one came while the first was being answered.
    hub.submitted("pty-d");
    hub.submitted("pty-d");
    with(&|r| { r.typed_checked("d", None); free(r) });
    assert_eq!(held(), Some("changed"));
    assert!(hub.wake("w", &key, "d", |_| None, |_, _| panic!("not proven")).is_err());
}

#[test]
fn a_your_turn_said_right_after_an_enter_in_codex_is_not_believed() {
    let hub = Hub::default();
    hub.0.lock().insert("w".into(), team());
    hub.submitted("pty-d");
    let mut rooms = hub.0.lock();
    let r = rooms.get_mut("w").unwrap();
    let states = || HashMap::from([("d".to_string(), ChatState::YourTurn), ("b".to_string(), ChatState::YourTurn)]);
    r.set_states(states());
    assert_eq!((r.state_of("d", now()), r.state_of("b", now())), (ChatState::Unknown, ChatState::YourTurn));
    *r.enters.get_mut("d").unwrap() -= typed::SETTLE;
    r.set_states(states());
    assert_eq!(r.state_of("d", now()), ChatState::YourTurn);
}

/// The same look stands before a message is handed over (`transport.rs`).
#[test]
fn only_another_conversation_takes_a_chat_out() {
    let hub = Hub::default();
    hub.0.lock().insert("w".into(), team());
    let peer = hub.0.lock()["w"].peer("b").unwrap().clone();
    let version = || hub.0.lock()["w"].version;
    let was = version();
    let tries = std::cell::Cell::new(0);
    let late = || { tries.set(tries.get() + 1); (tries.get() == 3).then(|| peer.thread.clone().unwrap()) };
    assert!(hub.still_in(&peer, late).is_ok(), "a half written file is read again");
    assert!(hub.still_in(&peer, || None).is_err());
    assert_eq!(version(), was);
    assert!(hub.still_in(&peer, || Some(id())).is_err());
    assert!(hub.0.lock()["w"].peer("b").is_err());
}

/// Allow pressed on what the window showed a moment ago.
#[test]
fn a_task_that_arrives_does_not_refuse_the_permission_and_another_team_does() {
    let room = team();
    let seen = room.version;
    let press = |change: &dyn Fn(&mut Room)| {
        let hub = Hub::default();
        let mut r = room.clone();
        r.loaded = true;
        change(&mut r);
        assert!(r.version > seen);
        hub.0.lock().insert("w".into(), r);
        hub.apply("w", Action::AllowWaking { id: "a".into(), wakes: 3, hours: 1 }, Some(seen)).map(|r| r.waking["a"].left)
    };
    assert_eq!(press(&|r| { give(r, "d", "Fix it"); }), Ok(3));
    assert_eq!(press(&|r| {
        let key = give(r, "d", "Fix it");
        Room::task_received(r.items.iter_mut().find(|x| x.id == key).unwrap());
        r.report_task("d", &key, "accepted", "On it", None).unwrap();
    }), Ok(3));
    let changes: [fn(&mut Room); 5] = [
        |r| { let id = r.edges[0].id.clone(); r.control(Action::Unlink { id }).unwrap() },
        |r| r.control(Action::Pause { id: "b".into(), paused: true }).unwrap(),
        |r| { r.control(Action::Pause { id: "*".into(), paused: true }).unwrap(); r.control(Action::Pause { id: "*".into(), paused: false }).unwrap() },
        |r| r.remove("b"),
        |r| r.control(Action::Orchestrate { id: "b".into(), topic: "Two".into(), links: vec![Member { id: "f".into(), tasks: true }] }).unwrap(),
    ];
    for (n, change) in changes.into_iter().enumerate() {
        assert!(press(&change).unwrap_err().contains("Connect changed"), "{n}");
    }
}

#[test]
fn the_permission_is_taken_back_whatever_arrived_meanwhile() {
    let hub = Hub::default();
    let mut r = team();
    r.loaded = true;
    allow(&mut r, 3);
    let seen = r.version;
    give(&mut r, "d", "Fix it");
    hub.0.lock().insert("w".into(), r);
    let r = hub.apply("w", Action::StopWaking { id: "a".into() }, Some(seen)).unwrap();
    assert_eq!(r.waking["a"].stopped, Some("person"));
}

/// Codex on Windows: the sentence, then its Enter.
#[test]
fn the_enter_of_a_wake_goes_only_while_nothing_changed_since_the_sentence() {
    assert!(enter_apart("Codex", true) && !enter_apart("Codex", false) && !enter_apart("Claude", true));
    let half = || {
        let mut r = team();
        allow(&mut r, 3);
        let key = give(&mut r, "d", "Fix it");
        let seen = r.peer("d").unwrap().clone();
        r.wake_now(&key, &seen, true, |_| Ok(())).unwrap();
        (r, key)
    };
    let (mut r, key) = half();
    // It cost its wake with the sentence, whatever comes of the Enter.
    assert_eq!(r.waking["a"].left, 2);
    assert!(r.wake_enter("other", "d", |_| panic!("another item")).is_err());
    let (mut r2, key2) = half();
    for n in 0..ENTERS {
        assert_eq!(r2.wake_enter(&key2, "d", |pty| { assert_eq!(pty, "pty-d"); Ok(()) }), Ok(()), "{n}");
    }
    assert!(r2.wake_enter(&key2, "d", |_| panic!("one too many")).is_err());
    // Nothing is left of it after a refusal, and nobody else has one.
    assert!(r.wake_enter(&key, "d", |_| panic!("gone")).is_err());
    assert!(r.wake_enter(&key, "b", |_| panic!("not typed there")).is_err());
    type Case = (&'static str, fn(&mut Room, &str));
    let cases: [Case; 11] = [
        ("the person sent something there", |r, _| r.entered("d", &Enter { at: now() + 5, before: 0, sends: 1, tabs: 0, answered: false })),
        ("a question", |r, _| beat(r, "a", ChatState::AsksPerson)),
        ("a question there", |r, _| beat(r, "d", ChatState::AsksPerson)),
        ("paused", |r, _| r.control(Action::Pause { id: "*".into(), paused: true }).unwrap()),
        ("that chat paused", |r, _| r.control(Action::Pause { id: "d".into(), paused: true }).unwrap()),
        ("stopped", |r, _| r.control(Action::StopWaking { id: "a".into() }).unwrap()),
        ("Connect off", |r, _| r.control(Action::Enable { enabled: false }).unwrap()),
        ("another conversation", |r, _| r.nodes.iter_mut().find(|p| p.id == "d").unwrap().thread = Some(id())),
        ("another launch", |r, _| r.nodes.iter_mut().find(|p| p.id == "d").unwrap().epoch += 1),
        ("collected meanwhile", |r, key| r.items.iter_mut().find(|x| x.id == key).unwrap().received.push("d".into())),
        ("too late", |r, _| r.half_woken.get_mut("d").unwrap().until = std::time::Instant::now()),
    ];
    for (what, change) in cases {
        let (mut r, key) = half();
        change(&mut r, &key);
        assert!(r.wake_enter(&key, "d", |_| panic!("{what}")).is_err(), "{what}");
    }
}

/// Nothing is left after a task's wake, and the report's ends the permission:
/// neither may leave its sentence unsent.
#[test]
fn the_last_wake_still_gets_its_enter_for_the_task_and_for_its_report() {
    let mut r = team();
    allow(&mut r, 1);
    let task = give(&mut r, "d", "Fix it");
    let seen = r.peer("d").unwrap().clone();
    r.wake_now(&task, &seen, true, |_| Ok(())).unwrap();
    assert_eq!((r.waking["a"].left, r.waking["a"].stopped), (0, None));
    assert_eq!(r.wake_enter(&task, "d", |_| Ok(())), Ok(()));
    Room::task_received(r.items.iter_mut().find(|x| x.id == task).unwrap());
    r.report_task("d", &task, "accepted", "On it", None).unwrap();
    r.report_task("d", &task, "completed", "Done", None).unwrap();
    let report = r.items[0].id.clone();
    age(&mut r, &report);
    free(&mut r);
    let seen = r.peer("a").unwrap().clone();
    r.wake_now(&report, &seen, true, |_| Ok(())).unwrap();
    assert_eq!((r.waking["a"].left, r.waking["a"].stopped), (0, Some("used")));
    assert_eq!(r.wake_enter(&report, "a", |pty| { assert_eq!(pty, "pty-a"); Ok(()) }), Ok(()));
    // Used up isn't stopped: a press still takes the next one back.
    r.control(Action::Pause { id: "*".into(), paused: true }).unwrap();
    assert!(r.wake_enter(&report, "a", |_| panic!("paused")).is_err());
}

#[test]
fn a_server_left_on_keeps_no_new_work_from_a_chat_at_its_prompt() {
    let mut r = team();
    let key = give(&mut r, "b", "Fix it");
    allow(&mut r, 3);
    beat(&mut r, "b", ChatState::Working);
    assert_eq!((due(&r), why(&r)), (None, Some("busy")));
    beat(&mut r, "b", ChatState::Background);
    assert_eq!(due(&r), Some((key.clone(), "b".into())));
    assert_eq!(press(&mut r, &key, "b"), Ok(1));
}
