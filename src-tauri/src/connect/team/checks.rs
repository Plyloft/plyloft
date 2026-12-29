use super::super::tests::{fixture, link};
use super::*;

fn member(id: &str, tasks: bool) -> Member {
    Member { id: id.into(), tasks }
}
fn lead(room: &mut Room, id: &str, links: Vec<Member>) -> Result<()> {
    room.control(Action::Orchestrate {
        id: id.into(),
        topic: "Team work".into(),
        links,
    })
}
/// `a` leads, `d` and `b` are linked, only `d` takes tasks. `f` is outside.
fn team() -> Room {
    let mut r = fixture();
    lead(&mut r, "a", vec![member("d", true), member("b", false)]).unwrap();
    r
}
fn give(r: &mut Room, to: &str) -> Result<String> {
    r.assign("a", vec![to.into()], "Fix the test").map(|v| v[0].0.clone())
}
fn collect(r: &mut Room, key: &str) {
    Room::task_received(r.items.iter_mut().find(|x| x.id == key).unwrap());
}
fn status(r: &Room, key: &str) -> &'static str {
    r.items.iter().find(|x| x.id == key).unwrap().status
}

#[test]
fn one_confirm_makes_two_way_links_without_delegation_and_keeps_existing_ones() {
    let sha = "1".repeat(40);
    let mut r = fixture();
    link(&mut r, "d", "a", Some(&sha));
    let old = r.edges[0].id.clone();
    lead(&mut r, "a", vec![member("d", true), member("b", false)]).unwrap();
    assert_eq!(r.edges.len(), 2);
    assert_eq!(r.edges[0].id, old);
    assert_eq!(r.edges[0].topic, "Review?");
    assert_eq!(r.edges[0].delegate.as_deref(), Some(sha.as_str()));
    assert_eq!(r.edges[0].tasks_to.as_deref(), Some("d"));
    let new = &r.edges[1];
    assert!(new.both && new.delegate.is_none() && new.wake == 0 && new.tasks_to.is_none());
    assert_eq!((new.from.as_str(), new.to.as_str()), ("a", "b"));
    assert!(r.peer("a").unwrap().orchestrator);
    assert!(!r.peer("f").unwrap().orchestrator);
    assert!(!r.edges.iter().any(|e| e.from == "f" || e.to == "f"));
}

#[test]
fn a_refused_choice_changes_nothing() {
    let refused = |prepare: &dyn Fn(&mut Room), links: Vec<Member>| {
        let mut r = fixture();
        prepare(&mut r);
        let edges = r.edges.len();
        assert!(lead(&mut r, "a", links).is_err());
        assert_eq!(r.edges.len(), edges);
        assert!(r.edges.iter().all(|e| e.tasks_to.is_none()));
        assert!(!r.peer("a").unwrap().orchestrator);
    };
    let both = || vec![member("d", true), member("b", true)];
    refused(&|r| r.nodes[1].capable = false, both());
    refused(&|r| r.nodes[1].paused = true, both());
    refused(&|r| r.nodes[1].pending_resume = true, both());
    refused(&|r| r.nodes[0].capable = false, both());
    refused(&|r| r.paused = true, both());
    refused(&|_| {}, vec![member("d", true), member("outside", true)]);
    refused(&|_| {}, vec![member("d", true), member("d", false)]);
    refused(&|_| {}, vec![member("a", true)]);
    refused(
        &|r| {
            link(r, "a", "b", None);
            r.edges[0].both = false;
        },
        both(),
    );
}

#[test]
fn only_a_ticked_two_way_link_takes_tasks_and_only_from_the_mark() {
    let mut r = team();
    assert!(give(&mut r, "b").is_err()); // linked, not ticked
    assert!(give(&mut r, "f").is_err()); // not linked
    assert!(give(&mut r, "forged").is_err());
    assert!(r.assign("d", vec!["a".into()], "Do it").is_err()); // the worker
    // All or none.
    assert!(r.assign("a", vec!["d".into(), "b".into()], "Do it").is_err());
    assert!(r.items.is_empty());
    let key = give(&mut r, "d").unwrap();
    assert_eq!(status(&r, &key), "sent");
    assert!(give(&mut r, "d").is_err()); // the same task twice
    r.edges[0].paused = true;
    assert!(r.assign("a", vec!["d".into()], "Other").is_err());
}

#[test]
fn a_second_orchestrator_has_its_own_links_and_tasks() {
    let mut r = team();
    let first = give(&mut r, "d").unwrap();
    lead(&mut r, "f", vec![member("d", true)]).unwrap();
    assert!(r.peer("a").unwrap().orchestrator && r.peer("f").unwrap().orchestrator);
    let second = r.assign("f", vec!["d".into()], "Fix the test").unwrap()[0].0.clone();
    r.control(Action::StopOrchestrating { id: "a".into() }).unwrap();
    assert_eq!(status(&r, &first), "cancelled");
    assert_eq!(status(&r, &second), "sent");
    assert_eq!(r.edges.len(), 3); // the links stay
    assert!(give(&mut r, "d").is_err());
    assert!(r.takes_tasks("f", "d") && !r.takes_tasks("a", "d"));
    // Two orchestrators linked to each other: one direction at a time.
    lead(&mut r, "a", vec![member("f", true)]).unwrap();
    lead(&mut r, "f", vec![member("a", false)]).unwrap();
    assert!(r.takes_tasks("a", "f"));
    lead(&mut r, "f", vec![member("a", true)]).unwrap();
    assert!(r.takes_tasks("f", "a") && !r.takes_tasks("a", "f"));
}

#[test]
fn every_withdrawal_stops_a_queued_and_a_running_task() {
    for event in [
        "unlink", "pause", "relink", "mute worker", "mute orchestrator", "pause all", "untick",
        "stop", "worker ends", "orchestrator ends", "disable", "cancel", "expiry",
    ] {
        for running in [false, true] {
            let mut r = team();
            let key = give(&mut r, "d").unwrap();
            if running {
                collect(&mut r, &key);
                r.report_task("d", &key, "accepted", "on it", None).unwrap();
            }
            let edge = r.edges[0].id.clone();
            let pause = |id: &str| Action::Pause { id: id.into(), paused: true };
            match event {
                "unlink" => r.control(Action::Unlink { id: edge }).unwrap(),
                "pause" => r.control(pause(&edge)).unwrap(),
                "relink" => link(&mut r, "a", "d", None),
                "mute worker" => r.control(pause("d")).unwrap(),
                "mute orchestrator" => r.control(pause("a")).unwrap(),
                "pause all" => r.control(pause("*")).unwrap(),
                "untick" => lead(&mut r, "a", vec![member("d", false)]).unwrap(),
                "stop" => r.control(Action::StopOrchestrating { id: "a".into() }).unwrap(),
                "worker ends" => r.remove("d"),
                "orchestrator ends" => r.remove("a"),
                "disable" => r.control(Action::Enable { enabled: false }).unwrap(),
                "cancel" => r.control(Action::Cancel { id: key.clone() }).unwrap(),
                _ => {
                    let deadline = r.items.iter().find(|x| x.id == key).unwrap().deadline;
                    r.expire(deadline);
                }
            }
            if event == "disable" {
                assert!(r.items.is_empty());
                assert!(!r.peer("a").unwrap().orchestrator);
                continue;
            }
            let expected = if event == "expiry" { "expired" } else { "cancelled" };
            assert_eq!(status(&r, &key), expected, "{event}");
            let told = r.report_task("d", &key, "completed", "done", None).unwrap_err();
            assert_eq!(status(&r, &key), expected, "{event}");
            // Who stopped it, only where Plyloft knows: a chat that ended may
            // have crashed, and time ran out by itself. A muted worker is
            // refused before that.
            let person = ["unlink", "relink", "pause", "mute orchestrator", "untick", "stop", "cancel"].contains(&event);
            assert_eq!(told.contains("The user cancelled this task"), person, "{event}: {told}");
            if person {
                assert!(r.tasks_view("a", &HashMap::new()).map_or(["stop", "mute orchestrator"].contains(&event), |v| v["tasks"][0]["cancelledBy"] == "user"), "{event}");
            }
        }
    }
}

#[test]
fn a_new_conversation_stops_the_task_and_keeps_no_mark() {
    let hub = Hub::default();
    let mut r = team();
    let key = give(&mut r, "d").unwrap();
    hub.0.lock().insert("w".into(), r);
    hub.retire_codex("pty-d"); // /new in Codex
    assert_eq!(status(&hub.0.lock()["w"], &key), "cancelled");
    hub.followed("pty-a", None, Some(&id())); // /clear in Claude
    let rooms = hub.0.lock();
    assert!(!rooms["w"].nodes.iter().any(|p| p.orchestrator));
    assert!(rooms["w"].edges.is_empty());
}

#[test]
fn reports_follow_one_order_and_only_from_the_recipient() {
    let mut r = team();
    let key = give(&mut r, "d").unwrap();
    // Nothing before the text was collected.
    assert!(r.report_task("d", &key, "accepted", "on it", None).is_err());
    collect(&mut r, &key);
    assert!(r.report_task("f", &key, "accepted", "not mine", None).is_err());
    assert!(r.report_task("a", &key, "accepted", "not mine", None).is_err());
    assert!(r.report_task("d", &id(), "accepted", "forged", None).is_err());
    assert!(r.report_task("d", &key, "completed", "too early", None).is_err());
    assert!(r.report_task("d", &key, "approved", "no such stage", None).is_err());
    r.report_task("d", &key, "accepted", "on it", None).unwrap();
    assert_eq!(status(&r, &key), "accepted");
    assert_eq!(r.items.len(), 1); // accepting queues no message
    assert!(r.report_task("d", &key, "declined", "too late", None).is_err());
    r.report_task("d", &key, "completed", "tests pass", None).unwrap();
    assert_eq!(status(&r, &key), "completed");
    assert!(r.report_task("d", &key, "blocked", "again", None).is_err());
    let note = &r.items[0];
    assert_eq!((note.kind, note.from.as_str(), note.to[0].as_str()), ("note", "d", "a"));
    assert!(note.text.contains(&key) && note.text.contains("tests pass"));
    // The old report path for approved reviews never takes a task.
    assert!(r.report("a", &key, "resumed".into(), "x".into()).is_err());
    for stage in ["declined", "blocked"] {
        let key = give(&mut r, "d").unwrap();
        collect(&mut r, &key);
        r.report_task("d", &key, stage, "no", None).unwrap();
        assert_eq!(status(&r, &key), stage);
    }
}

#[test]
fn a_task_is_never_a_review_or_an_approval() {
    let mut r = team();
    let key = give(&mut r, "d").unwrap();
    collect(&mut r, &key);
    assert!(r.review(&key, "d".into(), true, "ok".into(), true).is_err());
    let decide = Action::Decide { id: key.clone(), approve: true, reason: None };
    assert!(r.control(decide).is_err());
    assert!(r.control(Action::Takeover { id: key.clone() }).is_err());
    assert!(r.control(Action::CheckRelay { id: key.clone() }).is_err());
    // Typing in either terminal is not a withdrawal.
    let hub = Hub::default();
    hub.0.lock().insert("w".into(), r);
    hub.submitted("pty-d");
    hub.submitted("pty-a");
    assert_eq!(status(&hub.0.lock()["w"], &key), "received");
}

#[test]
fn counts_sizes_and_lifetimes_are_bounded() {
    let mut r = team();
    let assign = |r: &mut Room, n: usize| r.assign("a", vec!["d".into()], &format!("Task {n}"));
    assert!(r.assign("a", vec!["d".into()], &"x".repeat(4001)).is_err());
    assert!(r.assign("a", vec![], "x").is_err());
    assert!(r.assign("a", vec!["d".into(), "d".into()], "x").is_err());
    for n in 0..5 {
        assign(&mut r, n).unwrap();
    }
    assert!(assign(&mut r, 5).is_err());
    let first = r.items.last().unwrap().id.clone();
    let queued = r.items.last().unwrap().deadline;
    collect(&mut r, &first);
    assert!(r.items.last().unwrap().deadline > queued);
    r.report_task("d", &first, "accepted", "ok", None).unwrap();
    assert!(r.report_task("d", &first, "completed", &"x".repeat(2001), None).is_err());
    assert!(assign(&mut r, 5).is_err()); // accepted work still counts
    r.report_task("d", &first, "completed", "ok", None).unwrap();
    assign(&mut r, 5).unwrap();
    // Twenty for one orchestrator, whoever they go to.
    let mut r = fixture();
    for n in 0..5 {
        let mut p = r.nodes[2].clone();
        p.id = format!("w{n}");
        p.thread = Some(id());
        r.nodes.push(p);
    }
    let all: Vec<String> = (0..5).map(|n| format!("w{n}")).collect();
    lead(&mut r, "a", all.iter().map(|p| member(p, true)).collect()).unwrap();
    for n in 0..4 {
        r.assign("a", all.clone(), &format!("Round {n}")).unwrap();
    }
    assert!(r.assign("a", vec!["w0".into()], "One more").is_err());
    // An open task is never dropped to make space, and nothing half fits.
    let mut r = team();
    let key = give(&mut r, "d").unwrap();
    for n in 0..MAX_ITEMS + 20 {
        let from = if n % 2 == 0 { "a" } else { "b" };
        let to = if n % 2 == 0 { "b" } else { "a" };
        r.post(from.into(), vec![to.into()], format!("n{n}"), String::new(), false, true)
            .unwrap();
        r.items[0].close("read");
    }
    assert_eq!(r.items.len(), MAX_ITEMS);
    assert_eq!(status(&r, &key), "sent");
}

#[test]
fn the_task_list_is_the_orchestrators_own_and_fits_one_frame() {
    let mut r = fixture();
    let mut all = vec![];
    for n in 0..4 {
        let mut p = r.nodes[2].clone();
        p.id = id();
        p.pty = format!("p{n}");
        p.thread = Some(id());
        all.push(p.id.clone());
        r.nodes.push(p);
    }
    lead(&mut r, "a", all.iter().map(|p| member(p, true)).collect()).unwrap();
    for n in 0..5 {
        let text = format!("{n}{}", "é\"".repeat(1200));
        for (key, to) in r.assign("a", all.clone(), &text).unwrap() {
            collect(&mut r, &key);
            r.report_task(&to, &key, "accepted", &"\"".repeat(1900), None).unwrap();
        }
    }
    let view = r.tasks_view("a", &HashMap::new()).unwrap();
    assert_eq!(view["tasks"].as_array().unwrap().len(), 20);
    assert!(view["tasks"][0]["untrustedText"].is_string());
    assert!(view.to_string().len() < 7000, "{}", view.to_string().len());
    // What Plyloft read has a limit of its own, however long the names are.
    let long = facts::long_for_tests();
    let live = view["tasks"].as_array().unwrap().iter();
    let live = live.map(|t| (t["task"].as_str().unwrap().to_owned(), long.clone())).collect();
    let view = r.tasks_view("a", &live).unwrap();
    assert!(view["tasks"][0]["plyloftFacts"].is_object() && view["tasks"][0]["untrustedText"].is_string());
    assert!(view.to_string().len() < 20_000, "{}", view.to_string().len());
    assert!(r.tasks_view(&all[0], &HashMap::new()).is_err());
}

#[test]
fn a_state_is_a_closed_word_for_orchestrators_and_goes_stale() {
    let read = |v: &str| serde_json::from_str::<Action>(v);
    assert!(read(r#"{"op":"states","states":{"d":"working"}}"#).is_ok());
    assert!(read(r#"{"op":"states","states":{"d":"rm -rf"}}"#).is_err());
    assert!(read(r#"{"op":"states","states":{"d":"working"},"text":"x"}"#).is_err());
    let mut r = fixture();
    let states = || HashMap::from([
        ("d".to_owned(), ChatState::AsksPerson),
        ("gone".to_owned(), ChatState::Working),
    ]);
    r.set_states(states());
    assert!(r.states.is_empty()); // nobody to tell
    lead(&mut r, "a", vec![member("d", false)]).unwrap();
    let version = r.version;
    r.control(Action::States { states: states(), drafts: HashSet::new() }).unwrap();
    assert_eq!(r.version, version);
    assert_eq!(r.states.len(), 1);
    let at = r.states["d"].1;
    assert_eq!(r.state_of("d", at + STATE_MS), ChatState::AsksPerson);
    assert_eq!(r.state_of("d", at + STATE_MS + 1), ChatState::Unknown);
    assert_eq!(r.state_of("d", at - 1), ChatState::Unknown);
    assert_eq!(r.state_of("b", at), ChatState::Unknown);
    assert!(serde_json::to_value(&r).unwrap().get("states").is_none());
}

#[test]
fn tasks_never_run_in_a_circle() {
    let mut r = fixture();
    lead(&mut r, "a", vec![member("d", true)]).unwrap();
    lead(&mut r, "d", vec![member("b", true)]).unwrap();
    let edges = r.edges.len();
    assert!(lead(&mut r, "b", vec![member("a", true)]).is_err());
    assert_eq!(r.edges.len(), edges);
    assert!(!r.peer("b").unwrap().orchestrator);
    lead(&mut r, "b", vec![member("a", false)]).unwrap(); // a plain link is fine
    // Turning one link round is still a choice of the person.
    lead(&mut r, "d", vec![member("a", true), member("b", true)]).unwrap();
    assert!(r.takes_tasks("d", "a") && !r.takes_tasks("a", "d"));
}

/// The state words go to an orchestrator only, for its own links.
#[test]
fn only_an_orchestrator_reads_states_in_peers() {
    let mut r = team();
    r.set_states(HashMap::from([
        ("a".to_owned(), ChatState::Working),
        ("d".to_owned(), ChatState::AsksPerson),
        ("f".to_owned(), ChatState::UsageLimit),
    ]));
    let links = |r: &Room, me: &str| r.peers_view(me).unwrap()["links"].as_array().unwrap().clone();
    let seen = links(&r, "a");
    assert_eq!(seen.len(), 2);
    let of = |id: &str| seen.iter().find(|l| l["id"] == id).unwrap();
    assert_eq!((&of("d")["state"], &of("d")["takesTasks"]), (&"asksPerson".into(), &true.into()));
    assert_eq!((&of("b")["state"], &of("b")["takesTasks"]), (&"unknown".into(), &false.into()));
    for worker in ["d", "b"] {
        for link in links(&r, worker) {
            assert!(link.get("state").is_none() && link.get("takesTasks").is_none());
        }
    }
    assert_eq!(links(&r, "d")[0]["assignsTasks"], true);
    assert!(links(&r, "b")[0].get("assignsTasks").is_none());
    r.control(Action::StopOrchestrating { id: "a".into() }).unwrap();
    assert!(links(&r, "a").iter().all(|l| l.get("state").is_none()));
}
