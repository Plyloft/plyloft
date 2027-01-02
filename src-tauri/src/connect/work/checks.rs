use super::super::tests::{fixture, link};
use super::*;
use serde_json::{json, Value};
use tempfile::TempDir;

const WS: &str = "proj-1";

fn hub(dir: &TempDir, room: Option<Room>) -> Hub {
    let hub = Hub::default();
    hub.open_teams(dir.path());
    if let Some(room) = room {
        hub.0.lock().insert(WS.into(), room);
    }
    hub.apply(WS, Action::View, None).unwrap();
    hub
}
fn act(hub: &Hub, action: Action) -> Result<Room> {
    let version = hub.0.lock().get(WS).map(|r| r.version);
    hub.apply(WS, action, version)
}
fn view(hub: &Hub) -> Room {
    hub.apply(WS, Action::View, None).unwrap()
}
fn within<T>(hub: &Hub, change: impl FnOnce(&mut Room) -> T) -> T {
    change(hub.0.lock().get_mut(WS).unwrap())
}
fn lead(from: &str, to: &str) -> Action {
    Action::Orchestrate { id: from.into(), topic: "Team work".into(), links: vec![Member { id: to.into(), tasks: true }] }
}
fn path(dir: &TempDir) -> PathBuf {
    dir.path().join(FILE)
}
fn saved(dir: &TempDir) -> Value {
    serde_json::from_slice(&std::fs::read(path(dir)).unwrap()).unwrap()
}
fn aside(dir: &TempDir) -> Vec<PathBuf> {
    let all = std::fs::read_dir(dir.path()).unwrap().map(|e| e.unwrap().path());
    all.filter(|p| p.to_string_lossy().contains(".unreadable-")).collect()
}
/// The same conversations opened again: new launches, same threads.
fn reopened(old: &Room, keys: &[&str]) -> Room {
    let mut room = Room { enabled: true, ..Default::default() };
    for key in keys {
        let mut p = old.peer(key).unwrap().clone();
        p.id = format!("new-{key}");
        p.pty = format!("new-pty-{key}");
        p.orchestrator = false;
        p.name = None;
        room.nodes.push(p);
    }
    room
}
fn give(room: &mut Room, text: &str) -> String {
    room.assign("a", vec!["d".into()], text).unwrap()[0].0.clone()
}
fn take(room: &mut Room, key: &str) {
    Room::task_received(room.items.iter_mut().find(|x| x.id == key).unwrap());
    room.changed();
}
const STATES: [&str; 7] = ["sent", "received", "accepted", "completed", "blocked", "declined", "cancelled"];

/// `a` leads `d`, with one task in each state, and a proposal of two cards.
fn before_quit(dir: &TempDir) -> (Room, HashMap<&'static str, String>) {
    let hub = hub(dir, Some(fixture()));
    act(&hub, lead("a", "d")).unwrap();
    act(&hub, Action::Names { names: [("d".to_string(), Some("Tests".to_string()))].into() }).unwrap();
    let ids = within(&hub, |r| {
        let mut ids = HashMap::new();
        // The finished ones first: at most five can be open for one chat.
        for state in STATES.into_iter().rev() {
            let key = give(r, &format!("Task {state}"));
            if state != "sent" {
                take(r, &key);
            }
            match state {
                "accepted" => r.report_task("d", &key, "accepted", "On it", None).unwrap(),
                "completed" | "blocked" => {
                    r.report_task("d", &key, "accepted", "On it", None).unwrap();
                    r.report_task("d", &key, state, &format!("Report {state}"), None).unwrap();
                }
                "declined" => r.report_task("d", &key, "declined", "Report declined", None).unwrap(),
                "cancelled" => r.control(Action::Cancel { id: key.clone() }).unwrap(),
                _ => {}
            }
            ids.insert(state, key);
        }
        r.propose_cards("a", &json!([{"title": "First", "text": "Do it"}, {"title": "Second", "text": "Then this"}])).unwrap();
        ids
    });
    let last = within(&hub, |r| r.clone());
    hub.shutdown();
    (last, ids)
}
fn states(room: &Room) -> HashMap<String, (&'static str, Option<&'static str>)> {
    room.before.iter().map(|k| (k.id.clone(), (k.state, k.needs))).collect()
}

#[test]
fn a_restart_finds_every_task_in_its_state_and_starts_none() {
    let dir = TempDir::new().unwrap();
    let (old, ids) = before_quit(&dir);
    let hub = hub(&dir, Some(reopened(&old, &["a", "d"])));
    let seen = view(&hub);
    assert!(seen.items.is_empty() && seen.edges.is_empty() && seen.listening.is_empty());
    assert!(!seen.nodes.iter().any(|p| p.orchestrator));
    let found = states(&seen);
    for open in ["sent", "received", "accepted"] {
        assert_eq!(found[&ids[open]], ("toResume", Some("links")), "{open}");
    }
    for over in ["completed", "blocked", "declined"] {
        assert_eq!(found[&ids[over]], (over, None), "{over}");
    }
    assert_eq!(found.len(), 6); // what was cancelled stays cancelled
    let done = seen.before.iter().find(|k| k.id == ids["completed"]).unwrap();
    assert_eq!(done.report.as_deref(), Some("Report completed"));
    assert_eq!((done.to.name.as_deref(), done.to.id.as_deref()), (Some("Tests"), Some("new-d")));
    let sent = seen.before.iter().find(|k| k.id == ids["sent"]).unwrap();
    let taken = seen.before.iter().find(|k| k.id == ids["received"]).unwrap();
    assert_eq!((sent.received, taken.received), (false, true));
    // Time and changes bring none of them back.
    within(&hub, |r| r.changed());
    assert!(act(&hub, lead("new-a", "new-d")).unwrap().items.is_empty());
}

#[test]
fn the_file_holds_no_consent_no_permission_and_nothing_of_the_launch() {
    let dir = TempDir::new().unwrap();
    let hub = hub(&dir, Some(fixture()));
    act(&hub, lead("a", "d")).unwrap();
    within(&hub, |r| {
        let sha = "1".repeat(40);
        link(r, "d", "b", Some(&sha));
        r.post("a".into(), vec!["d".into()], "Private note".into(), String::new(), false, true).unwrap();
        r.post("d".into(), vec!["a".into()], "Private review".into(), "rev".into(), true, true).unwrap();
        give(r, "Fix it");
    });
    hub.shutdown();
    let text = saved(&dir).to_string();
    for never in ["Private", "delegat", "wake", "account", "/same", "pty", "epoch", "orchestrator", "tasksTo", "\"a\"", "\"d\""] {
        assert!(!text.contains(never), "{never}: {text}");
    }
    assert!(text.contains("Fix it"));
}

#[test]
fn only_a_press_queues_a_task_again_and_only_on_its_own_route() {
    let dir = TempDir::new().unwrap();
    let (old, ids) = before_quit(&dir);
    let key = ids["accepted"].clone();
    let resume = |key: &str| Action::ResumeTask { id: key.into() };
    // The other chat isn't there.
    let one = hub(&dir, Some(reopened(&old, &["a"])));
    assert_eq!(states(&view(&one))[&key].1, Some("chats"));
    assert!(act(&one, resume(&key)).is_err());
    one.shutdown();
    // Another conversation in that chat is not that chat.
    let mut other = reopened(&old, &["a", "d"]);
    other.nodes[1].thread = Some(id());
    let two = hub(&dir, Some(other));
    act(&two, lead("new-a", "new-d")).unwrap();
    assert!(act(&two, resume(&key)).is_err());
    two.shutdown();
    // The same one, twice: which is right would be a guess.
    let mut twice = reopened(&old, &["a", "d"]);
    let mut again = twice.nodes[1].clone();
    (again.id, again.pty) = ("again".into(), "pty-again".into());
    twice.nodes.push(again);
    let three = hub(&dir, Some(twice));
    act(&three, lead("new-a", "new-d")).unwrap();
    assert!(act(&three, resume(&key)).is_err());
    three.shutdown();

    let hub = hub(&dir, Some(reopened(&old, &["a", "d"])));
    assert!(act(&hub, resume(&key)).is_err()); // not linked yet
    act(&hub, lead("new-a", "new-d")).unwrap();
    act(&hub, Action::Pause { id: "*".into(), paused: true }).unwrap();
    assert!(act(&hub, resume(&key)).is_err());
    act(&hub, Action::Pause { id: "*".into(), paused: false }).unwrap();
    assert!(act(&hub, resume(&ids["completed"])).is_err());
    assert!(act(&hub, resume(&ids["cancelled"])).is_err());
    let after = act(&hub, resume(&key)).unwrap();
    assert_eq!(after.items.len(), 1);
    let item = &after.items[0];
    assert_eq!((item.id.as_str(), item.status, item.resumed), (key.as_str(), "sent", true));
    assert_eq!((item.from.as_str(), item.to[0].as_str()), ("new-a", "new-d"));
    assert!(!item.delegated && item.received.is_empty());
    assert!(!states(&after).contains_key(&key));
    assert!(act(&hub, resume(&key)).is_err()); // one press, once
    // It goes on like any task.
    within(&hub, |r| {
        take(r, &key);
        r.report_task("new-d", &key, "accepted", "Looking", None).unwrap();
        r.report_task("new-d", &key, "completed", "Done", None).unwrap();
    });
}

#[test]
fn a_task_can_be_taken_off_the_list_and_the_file() {
    let dir = TempDir::new().unwrap();
    let (old, ids) = before_quit(&dir);
    let first = hub(&dir, Some(reopened(&old, &["a", "d"])));
    let left = act(&first, Action::DropTask { id: ids["sent"].clone() }).unwrap();
    assert_eq!(left.before.len(), 5);
    let left = act(&first, Action::DropTask { id: "*".into() }).unwrap();
    assert_eq!(left.before.len(), 2);
    assert!(left.before.iter().all(|k| k.state == "toResume"));
    assert!(act(&first, Action::DropTask { id: "*".into() }).is_err());
    first.shutdown();
    let again = hub(&dir, None);
    assert_eq!(view(&again).before.len(), 2);
    // Connect starts off. Turning it on keeps them, turning it off clears.
    assert_eq!(act(&again, Action::Enable { enabled: true }).unwrap().before.len(), 2);
    assert!(act(&again, Action::Enable { enabled: false }).unwrap().before.is_empty());
    again.shutdown();
    assert_eq!(saved(&dir)["workspaces"], json!({}));
}

#[test]
fn the_orchestrator_reads_them_only_once_its_conversation_leads_again() {
    let dir = TempDir::new().unwrap();
    let (old, ids) = before_quit(&dir);
    let hub = hub(&dir, Some(reopened(&old, &["a", "d"])));
    let none = HashMap::new();
    assert!(within(&hub, |r| r.tasks_view("new-a", &none)).is_err());
    act(&hub, lead("new-a", "new-d")).unwrap();
    let said = within(&hub, |r| r.tasks_view("new-a", &none)).unwrap();
    let tasks = said["tasks"].as_array().unwrap();
    assert_eq!(tasks.len(), 6);
    let sent = tasks.iter().find(|t| t["task"] == json!(ids["sent"])).unwrap();
    assert_eq!((&sent["state"], &sent["beforeRestart"]), (&json!("toResume"), &json!(true)));
    // Not another orchestrator's.
    act(&hub, Action::Orchestrate { id: "new-d".into(), topic: "x".into(), links: vec![] }).unwrap();
    let said = within(&hub, |r| r.tasks_view("new-d", &none)).unwrap();
    assert_eq!(said["tasks"], json!([]));
}

#[test]
fn a_proposal_comes_back_whole_and_its_cards_are_never_made_twice() {
    let dir = TempDir::new().unwrap();
    let (old, _) = before_quit(&dir);
    let alone = hub(&dir, None);
    let seen = act(&alone, Action::Enable { enabled: true }).unwrap();
    let p = seen.proposals[0].clone();
    assert_eq!((p.stage, p.cards.len(), p.cards[0].text.as_str()), (proposals::Stage::Open, 2, "Do it"));
    let shown = serde_json::to_string(&seen).unwrap();
    assert!(!shown.contains(old.peer("a").unwrap().thread.as_deref().unwrap()));
    let pick = |c: &proposals::Draft| proposals::Pick { id: c.id.clone(), title: c.title.clone(), text: c.text.clone(), area: None };
    let picks: Vec<_> = p.cards.iter().map(pick).collect();
    // The second one fails: the first was made, and that is kept.
    let mut n = 0;
    let made = alone.create_cards(WS, &p.id, picks.clone(), |_| {
        n += 1;
        if n == 1 { Ok(()) } else { Err("No".into()) }
    });
    assert_eq!(made.unwrap().created.len(), 1);
    alone.shutdown();

    let hub = hub(&dir, Some(reopened(&old, &["a", "d"])));
    let mut again = vec![];
    hub.create_cards(WS, &p.id, picks, |c| { again.push(c.id.clone()); Ok(()) }).unwrap();
    assert_eq!(again, [p.cards[1].id.clone()]);
    // Followed again by the same conversation, once the person says it leads.
    act(&hub, lead("new-a", "new-d")).unwrap();
    let said = within(&hub, |r| r.cards_view("new-a", &HashMap::new())).unwrap();
    assert_eq!(said["cards"].as_array().unwrap().len(), 2);
    hub.shutdown();
    assert!(!saved(&dir)["workspaces"][WS]["proposals"].to_string().contains("Do it"));
}

#[test]
fn a_chat_that_ended_by_itself_leaves_its_open_tasks_for_the_next_start_only() {
    let dir = TempDir::new().unwrap();
    let first = hub(&dir, Some(fixture()));
    act(&first, lead("a", "d")).unwrap();
    let key = within(&first, |r| {
        let key = give(r, "Fix it");
        r.propose_cards("a", &json!([{"title": "First", "text": "Do it"}])).unwrap();
        key
    });
    let old = within(&first, |r| r.clone());
    first.ended(WS, "d");
    first.ended(WS, "a");
    let now_seen = view(&first);
    assert!(now_seen.before.is_empty(), "not offered in the same run");
    assert_eq!((now_seen.proposals.len(), now_seen.lost.len()), (1, 0));
    first.shutdown();
    let second = hub(&dir, Some(reopened(&old, &["a", "d"])));
    assert_eq!(states(&view(&second))[&key].0, "toResume");
    second.shutdown();

    // The person closing that chat gives them up, also after it had ended.
    let third = hub(&TempDir::new().unwrap(), Some(fixture()));
    act(&third, lead("a", "d")).unwrap();
    within(&third, |r| give(r, "Fix it"));
    third.ended(WS, "d");
    assert_eq!(within(&third, |r| r.kept.len()), 1);
    third.end("pty-d");
    assert_eq!(within(&third, |r| r.kept.len()), 0);
}

#[test]
fn a_finished_task_outlives_its_chat_with_its_name() {
    let dir = TempDir::new().unwrap();
    let first = hub(&dir, Some(fixture()));
    act(&first, lead("a", "d")).unwrap();
    within(&first, |r| {
        let key = give(r, "Fix it");
        take(r, &key);
        r.report_task("d", &key, "accepted", "On it", None).unwrap();
        r.report_task("d", &key, "completed", "Done", None).unwrap();
        give(r, "Another");
    });
    first.end("pty-d");
    first.shutdown();
    let again = hub(&dir, None);
    let before = view(&again).before;
    assert_eq!(before.len(), 1); // closing the chat took back the open one
    assert_eq!((before[0].state, before[0].to.provider.as_str()), ("completed", "Codex"));
}

#[test]
fn a_change_is_written_by_itself_without_a_quit() {
    let dir = TempDir::new().unwrap();
    let hub = hub(&dir, Some(fixture()));
    act(&hub, lead("a", "d")).unwrap();
    within(&hub, |r| give(r, "Fix it"));
    let until = std::time::Instant::now() + Duration::from_secs(5);
    while !path(&dir).exists() && std::time::Instant::now() < until {
        std::thread::sleep(Duration::from_millis(5));
    }
    assert!(saved(&dir).to_string().contains("Fix it"));
}

/// The schema of version 1. A field may be added later, never required.
#[test]
fn a_file_from_1_187_0_still_opens() {
    let dir = TempDir::new().unwrap();
    let (task, plan, card) = (id(), id(), id());
    let (a, d) = (id(), id());
    let t = now() - 1000;
    let file = json!({"version": 1, "added": "later", "workspaces": {WS: {"savedAt": t,
        "tasks": [{"id": task, "from": {"conversation": a, "provider": "Claude"}, "to": {"conversation": d, "provider": "Codex", "name": "Tests"},
            "text": "Fix it", "state": "accepted", "created": t}],
        "proposals": [{"id": plan, "from": {"conversation": a, "provider": "Claude"}, "at": t, "decided": false,
            "cards": [{"id": card, "title": "First", "text": "Do it"}]}]}}});
    std::fs::write(path(&dir), file.to_string()).unwrap();
    let hub = hub(&dir, None);
    let seen = view(&hub);
    assert_eq!((seen.before.len(), seen.before[0].state, seen.proposals.len()), (1, "toResume", 1));
    assert!(seen.trouble.is_none() && aside(&dir).is_empty());
}

#[test]
fn no_file_of_an_older_plyloft_is_not_a_trouble() {
    let dir = TempDir::new().unwrap();
    let hub = hub(&dir, None);
    assert!(view(&hub).trouble.is_none());
    hub.shutdown();
    assert!(!path(&dir).exists());
}

#[test]
fn an_unreadable_file_is_set_aside_and_said_and_the_links_stay() {
    let big = format!("{{\"version\":1,\"workspaces\":{{}},\"x\":\"{}\"}}", "x".repeat(MAX_BYTES));
    for bytes in ["{ not json".to_string(), "[]".into(), json!({"version": 1}).to_string(), big] {
        let dir = TempDir::new().unwrap();
        let (old, _) = before_quit(&dir);
        std::fs::write(path(&dir), &bytes).unwrap();
        let hub = hub(&dir, Some(reopened(&old, &["a", "d"])));
        let seen = view(&hub);
        assert!(seen.before.is_empty() && seen.proposals.is_empty());
        assert!(seen.team.is_some(), "the links are in a file of their own");
        assert_eq!(seen.trouble.as_ref().unwrap().why, "damaged");
        let kept = aside(&dir);
        assert_eq!(std::fs::read_to_string(&kept[0]).unwrap(), bytes);
        assert_eq!(seen.trouble.unwrap().file.unwrap(), kept[0].file_name().unwrap().to_string_lossy());
        assert!(act(&hub, Action::DismissTrouble).unwrap().trouble.is_none());
        // And what comes next is kept again.
        act(&hub, lead("new-a", "new-d")).unwrap();
        within(&hub, |r| r.assign("new-a", vec!["new-d".into()], "Later").unwrap());
        hub.shutdown();
        assert!(saved(&dir).to_string().contains("Later"));
    }
}

#[test]
fn one_odd_entry_is_left_out_and_the_whole_file_copied() {
    let dir = TempDir::new().unwrap();
    let (_, ids) = before_quit(&dir);
    let mut file = saved(&dir);
    let tasks = file["workspaces"][WS]["tasks"].as_array_mut().unwrap();
    tasks.iter_mut().find(|t| t["id"] == json!(ids["sent"])).unwrap()["state"] = json!("approved");
    let mut foreign = tasks[0].clone();
    foreign["id"] = json!("not-an-id");
    tasks.push(foreign);
    let was = file.to_string();
    std::fs::write(path(&dir), &was).unwrap();
    let hub = hub(&dir, None);
    let seen = view(&hub);
    assert_eq!(seen.before.len(), 5);
    assert_eq!(seen.trouble.unwrap().why, "partly");
    assert_eq!(std::fs::read_to_string(&aside(&dir)[0]).unwrap(), was);
}

#[test]
fn a_newer_file_is_left_exactly_as_it_is() {
    let dir = TempDir::new().unwrap();
    let was = json!({"version": 2, "workspaces": {}}).to_string();
    std::fs::write(path(&dir), &was).unwrap();
    let hub = hub(&dir, Some(fixture()));
    assert_eq!(view(&hub).trouble.unwrap().why, "newer");
    act(&hub, lead("a", "d")).unwrap();
    within(&hub, |r| give(r, "Fix it"));
    hub.shutdown();
    assert_eq!(std::fs::read_to_string(path(&dir)).unwrap(), was);
    assert!(aside(&dir).is_empty());
}

#[test]
fn age_count_and_size_have_an_end() {
    let who = |p: &str| Who { conversation: Some(id()), provider: p.into(), name: None };
    let task = |state: &str, at: i64, text: String| Task {
        id: id(), from: who("Claude"), to: who("Codex"), text, state: state.into(), created: at,
        received_at: None, reports: vec![], facts: None, place: None, held: false,
    };
    let t = now();
    let mut tasks: Vec<Task> = (0..40).map(|n| task("completed", t - n, "x".into())).collect();
    tasks.push(task("sent", t - MAX_AGE, "old".into()));
    tasks.push(task("sent", t - 50, "open".into()));
    let work = Work { saved_at: t, tasks, proposals: vec![], hushed: false }.bounded(t).unwrap();
    assert_eq!(work.tasks.len(), 1 + MAX_DONE);
    assert_eq!(work.tasks[0].text, "open");
    assert!(work.tasks.iter().all(|k| k.created > t - 50 || k.text == "open"));

    // The cards of a long team are still found after a restart.
    let plan = |n: i64| Plan { id: id(), from: who("Claude"), at: t - n, cleaned: false, decided: true, cards: vec![] };
    let long = Work { saved_at: t, tasks: vec![], proposals: (0..50).map(plan).collect(), hushed: false }.bounded(t).unwrap();
    assert_eq!((long.proposals.len(), long.proposals.last().unwrap().at), (MAX_PROPOSALS, t));

    let dir = TempDir::new().unwrap();
    let mut saved_now = Saved { path: Some(path(&dir)), ..Default::default() };
    for n in 0..20 {
        let mut tasks: Vec<Task> = (0..20).map(|_| task("completed", t - n, "é".repeat(2000))).collect();
        tasks.push(task("sent", t - n, "open".into()));
        saved_now.put(format!("proj-{n}"), Some(Work { saved_at: t - n, tasks, proposals: vec![], hushed: false }));
    }
    crate::atomic::write_atomic_text(&path(&dir), &saved_now.text().unwrap()).unwrap();
    assert!(!saved_now.dirty);
    let size = std::fs::metadata(path(&dir)).unwrap().len() as usize;
    assert!(size <= MAX_BYTES && size > MAX_BYTES / 2, "{size}");
    let (works, odd, less) = parse(&std::fs::read(path(&dir)).unwrap(), t).unwrap();
    assert_eq!((works.len(), odd, less), (20, 0, false)); // what is open stayed everywhere
}

#[test]
fn a_forgotten_project_leaves_the_file() {
    let dir = TempDir::new().unwrap();
    before_quit(&dir);
    let hub = hub(&dir, None);
    hub.forget_workspace(WS);
    wait("the project is still in the file", || saved(&dir)["workspaces"] == json!({}));
}

fn wait(what: &str, mut ok: impl FnMut() -> bool) {
    let until = std::time::Instant::now() + Duration::from_secs(5);
    while !ok() {
        assert!(std::time::Instant::now() < until, "{what}");
        std::thread::sleep(Duration::from_millis(5));
    }
}
fn copy(dir: &TempDir, at: i64, text: &str) -> PathBuf {
    let path = dir.path().join(format!("{FILE}.unreadable-{at}"));
    std::fs::write(&path, text).unwrap();
    path
}

#[test]
fn reading_takes_what_is_too_old_off_the_disk_too() {
    let dir = TempDir::new().unwrap();
    before_quit(&dir);
    let mut file = saved(&dir);
    for task in file["workspaces"][WS]["tasks"].as_array_mut().unwrap() {
        task["created"] = json!(now() - MAX_AGE);
        task["receivedAt"] = Value::Null;
        task["reports"] = json!([]);
    }
    std::fs::write(path(&dir), file.to_string()).unwrap();
    let raw = || std::fs::read_to_string(path(&dir)).unwrap();
    assert!(raw().contains("Task sent"));
    // Nobody opens the project or touches anything.
    let hub = Hub::default();
    hub.open_teams(dir.path());
    wait("the old texts are still in the file", || !raw().contains("Task sent"));
    assert!(raw().contains("First"), "the proposal isn't old");
}

#[test]
fn what_gets_too_old_while_plyloft_runs_goes_as_well() {
    let dir = TempDir::new().unwrap();
    let hub = hub(&dir, Some(fixture()));
    act(&hub, lead("a", "d")).unwrap();
    within(&hub, |r| give(r, "Fix it"));
    hub.4.save(&hub.0);
    assert!(saved(&dir).to_string().contains("Fix it"));
    hub.4.sweep(&hub.0, now() + MAX_AGE + 1000);
    assert!(!saved(&dir).to_string().contains("Fix it"));
}

/// No room holds it: only the store can let go of it.
#[test]
fn a_project_nobody_opened_loses_what_is_too_old_as_well() {
    let dir = TempDir::new().unwrap();
    before_quit(&dir);
    let hub = Hub::default();
    hub.open_teams(dir.path());
    hub.4.sweep(&hub.0, now());
    assert!(saved(&dir).to_string().contains("Task "));
    hub.4.sweep(&hub.0, now() + MAX_AGE + 1000);
    assert_eq!(saved(&dir)["workspaces"], json!({}));
}

#[test]
fn a_notice_goes_everywhere_with_the_copy_it_names() {
    let dir = TempDir::new().unwrap();
    std::fs::write(path(&dir), "{ cut off").unwrap();
    let hub = hub(&dir, None);
    let other = || hub.apply("proj-2", Action::View, None).unwrap();
    let seen = other();
    assert!(seen.trouble.is_some_and(|t| t.names_a_file()) && view(&hub).trouble.is_some());
    hub.4.sweep(&hub.0, now());
    assert!(other().trouble.is_some(), "the copy is still there");
    hub.forget_workspace(WS);
    wait("the copy is still there", || aside(&dir).is_empty());
    wait("another project still names it", || other().trouble.is_none());
    assert!(other().version > seen.version, "the window hears of it");
}

#[test]
fn a_partly_damaged_file_is_copied_and_said_once() {
    let dir = TempDir::new().unwrap();
    let (_, ids) = before_quit(&dir);
    let mut file = saved(&dir);
    file["workspaces"][WS]["tasks"][0]["state"] = json!("approved");
    std::fs::write(path(&dir), file.to_string()).unwrap();
    for start in 0..3 {
        let hub = Hub::default();
        hub.open_teams(dir.path());
        assert_eq!(view(&hub).trouble.is_some(), start == 0, "start {start}");
        assert_eq!(view(&hub).before.len(), ids.len() - 2);
        wait("still the odd file", || !std::fs::read_to_string(path(&dir)).unwrap().contains("approved"));
        // No quit: it ends as a crash would.
        assert_eq!(aside(&dir).len(), 1, "start {start}");
    }
}

#[test]
fn a_copy_already_kept_is_not_made_again() {
    let dir = TempDir::new().unwrap();
    before_quit(&dir);
    let mut file = saved(&dir);
    file["workspaces"][WS]["tasks"][0]["state"] = json!("approved");
    let text = file.to_string();
    let kept = copy(&dir, now() - 1000, &text);
    std::fs::write(path(&dir), text).unwrap();
    let hub = hub(&dir, None);
    let said = view(&hub).trouble.unwrap();
    assert_eq!((aside(&dir), said.file), (vec![kept.clone()], name_of(Some(kept))));
}

#[test]
fn copies_end_after_thirty_days_and_only_ours() {
    let dir = TempDir::new().unwrap();
    let (old, young) = (copy(&dir, now() - MAX_AGE, "x"), copy(&dir, now() - 1000, "x"));
    let not_ours: Vec<PathBuf> = [
        "connect-work.json.unreadable-1.txt", "connect-work.json.unreadable-", "connect-work.json.unreadable-+1",
        "connect-work.json.unreadable-1a", "my-connect-work.json.unreadable-1", "connect-teams.json.unreadable-1", "connect-work.json.bak",
    ].map(|n| dir.path().join(n)).into();
    not_ours.iter().for_each(|p| std::fs::write(p, "x").unwrap());
    let folder = dir.path().join("connect-work.json.unreadable-2");
    std::fs::create_dir(&folder).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&young, dir.path().join("connect-work.json.unreadable-3")).unwrap();
    let _hub = hub(&dir, None);
    wait("the old copy is still there", || !old.exists());
    assert!(young.exists() && folder.exists() && not_ours.iter().all(|p| p.exists()));
    #[cfg(unix)]
    assert!(dir.path().join("connect-work.json.unreadable-3").symlink_metadata().is_ok());
}

#[test]
fn copies_go_with_the_project_and_with_forget_them() {
    for by_hand in [false, true] {
        let dir = TempDir::new().unwrap();
        let t = now() - 1000;
        let about = copy(&dir, t, &json!({"workspaces": {WS: {}}}).to_string());
        let cut = copy(&dir, t + 1, "{ cut off");
        let other = copy(&dir, t + 2, &json!({"workspaces": {"proj-2": {}}}).to_string());
        let hub = hub(&dir, None);
        if by_hand {
            act(&hub, Action::ForgetWork).unwrap();
        } else {
            hub.forget_workspace(WS);
        }
        wait("the copies are still there", || !about.exists() && !cut.exists());
        assert!(other.exists(), "another project's");
    }
}

#[test]
fn forget_them_works_with_connect_off_and_leaves_no_text() {
    let dir = TempDir::new().unwrap();
    before_quit(&dir);
    let first = hub(&dir, None);
    let seen = view(&first);
    assert!(!seen.enabled && !seen.before.is_empty() && !seen.proposals.is_empty());
    let after = act(&first, Action::ForgetWork).unwrap();
    assert!(after.before.is_empty() && after.proposals.is_empty() && after.team.is_some(), "the links stay");
    wait("the texts are still in the file", || {
        let raw = std::fs::read_to_string(path(&dir)).unwrap();
        !raw.contains("Task ") && !raw.contains("First")
    });
    first.shutdown();
    assert!(view(&hub(&dir, None)).before.is_empty());
}

#[test]
fn forgetting_leaves_what_this_run_has_in_hand() {
    let dir = TempDir::new().unwrap();
    let (old, _) = before_quit(&dir);
    let hub = hub(&dir, Some(reopened(&old, &["a", "d"])));
    act(&hub, lead("new-a", "new-d")).unwrap();
    within(&hub, |r| r.assign("new-a", vec!["new-d".into()], "Today").unwrap());
    let after = act(&hub, Action::ForgetWork).unwrap();
    assert!(after.before.is_empty());
    assert_eq!(after.items.len(), 1);
}

#[test]
fn a_line_put_away_stays_away_until_connect_is_used_again() {
    let dir = TempDir::new().unwrap();
    before_quit(&dir);
    let first = hub(&dir, None);
    assert!(!view(&first).hushed);
    assert!(act(&first, Action::HushWork).unwrap().hushed);
    first.shutdown();
    let second = hub(&dir, None);
    assert!(view(&second).hushed);
    assert!(!view(&second).before.is_empty(), "it is all still there");
    assert!(!act(&second, Action::Enable { enabled: true }).unwrap().hushed);
    second.shutdown();
    assert!(!view(&hub(&dir, None)).hushed);
}

#[test]
fn a_slow_disk_never_holds_the_window() {
    let dir = TempDir::new().unwrap();
    before_quit(&dir);
    let hub = Hub::default();
    hub.open_teams(dir.path());
    let (tx, rx) = channel();
    let _writing = hub.4.writing();
    let window = hub.clone();
    std::thread::spawn(move || {
        let seen = window.apply(WS, Action::View, None).unwrap();
        window.apply(WS, Action::HushWork, Some(seen.version)).unwrap();
        window.apply(WS, Action::ForgetWork, Some(seen.version + 1)).unwrap();
        window.apply(WS, Action::DismissTrouble, Some(seen.version + 2)).unwrap();
        let _ = tx.send(seen.before.len());
    });
    assert_eq!(rx.recv_timeout(Duration::from_secs(3)), Ok(6), "the window waited for the disk");
}

/// "Claude chat 1" in the links and "Claude chat" in the tasks beside them.
#[test]
fn a_task_and_a_proposal_name_their_chats_as_the_links_beside_them_do() {
    let dir = tempfile::tempdir().unwrap();
    before_quit(&dir);
    let seen = serde_json::to_value(view(&hub(&dir, None))).unwrap();
    let chats = seen["team"]["chats"].as_array().unwrap();
    assert!(!seen["before"].as_array().unwrap().is_empty());
    for task in seen["before"].as_array().unwrap() {
        for end in ["from", "to"] {
            let at = task[end]["place"].as_u64().unwrap() as usize;
            assert_eq!(chats[at]["provider"], task[end]["provider"]);
            assert_eq!(chats[at]["orchestrator"], end == "from");
        }
    }
    let proposal = seen["proposals"][0]["id"].as_str().unwrap();
    let at = seen["team"]["proposers"][proposal].as_u64().unwrap() as usize;
    assert_eq!(chats[at]["orchestrator"], true);
    let conversation = "\"conversation\"";
    assert!(!seen["team"].to_string().contains(conversation), "no conversation leaves the backend");
}
