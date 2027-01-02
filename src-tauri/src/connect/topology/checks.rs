use super::super::tests::{fixture, link};
use super::*;
use tempfile::TempDir;

const WS: &str = "proj-1";

fn hub(dir: &TempDir, room: Option<Room>) -> Hub {
    let hub = Hub::default();
    hub.open_teams(dir.path());
    if let Some(room) = room {
        hub.0.lock().insert(WS.into(), room);
    }
    hub
}
fn act(hub: &Hub, action: Action) -> Result<Room> {
    let version = hub.0.lock().get(WS).map(|r| r.version);
    hub.apply(WS, action, version)
}
fn view(hub: &Hub) -> Room {
    hub.apply(WS, Action::View, None).unwrap()
}
fn lead(tasks: bool) -> Action {
    Action::Orchestrate {
        id: "a".into(),
        topic: "Team work".into(),
        links: ["d", "b"]
            .map(|id| team::Member { id: id.into(), tasks })
            .into(),
    }
}
/// `a` leads `d` and `b`. A task, a delegation and a role exist too.
fn before_quit(dir: &TempDir) -> Room {
    let hub = hub(dir, Some(fixture()));
    act(&hub, lead(true)).unwrap();
    act(&hub, Action::Role { id: "d".into(), role: Some("Tests".into()) }).unwrap();
    let last = {
        let mut rooms = hub.0.lock();
        let r = rooms.get_mut(WS).unwrap();
        r.assign("a", vec!["d".into()], "Secret task text").unwrap();
        r.clone()
    };
    // The pencil's name: the only one a window ever sends (`connectName`).
    act(&hub, Action::Names { names: [("a".to_string(), Some("Release lead".to_string()))].into() }).unwrap();
    act(&hub, Action::Role { id: "b".into(), role: None }).unwrap();
    hub.shutdown();
    last
}
/// The same conversations opened again: new launches, same threads.
fn reopened(old: &Room, keys: &[&str]) -> Room {
    let mut room = Room { enabled: true, ..Default::default() };
    for key in keys {
        let mut p = old.peer(key).unwrap().clone();
        p.id = format!("new-{key}");
        p.pty = format!("new-pty-{key}");
        p.orchestrator = false;
        p.role = None;
        p.name = None;
        room.nodes.push(p);
    }
    room
}
impl Offer {
    fn count(&self, state: &str) -> usize {
        self.links.iter().filter(|l| l.state == state).count()
    }
}
fn file(dir: &TempDir) -> String {
    std::fs::read_to_string(dir.path().join(FILE)).unwrap()
}
const IDS: [&str; 2] = [
    "11111111-1111-4111-8111-111111111111",
    "22222222-2222-4222-8222-222222222222",
];

#[test]
fn only_the_topology_is_written() {
    let dir = TempDir::new().unwrap();
    let old = before_quit(&dir);
    let text = file(&dir);
    for secret in ["Secret", "delegate", "text", "account", "/same", "pty", "\"a\"", "epoch"] {
        assert!(!text.contains(secret), "{secret}: {text}");
    }
    let json: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(json["version"], 1);
    let team = &json["workspaces"][WS];
    assert_eq!(team["chats"].as_array().unwrap().len(), 3);
    assert_eq!(team["links"].as_array().unwrap().len(), 2);
    let lead = old.peer("a").unwrap().thread.clone().unwrap();
    assert_eq!(team["links"][0]["from"], json!(lead));
    assert_eq!(team["links"][0]["tasksTo"], json!(old.peer("d").unwrap().thread));
}
use serde_json::json;

#[test]
fn one_press_recreates_fresh_links_and_nothing_else() {
    let dir = TempDir::new().unwrap();
    let old = before_quit(&dir);
    let hub = hub(&dir, Some(reopened(&old, &["a", "b", "d"])));
    let seen = view(&hub);
    let offer = seen.team.unwrap();
    assert_eq!((offer.count("ready"), offer.count("waiting"), offer.count("checks")), (2, 0, 0));
    assert!(seen.edges.is_empty()); // offered, not applied
    assert!(!seen.nodes.iter().any(|p| p.orchestrator));
    {
        let mut rooms = hub.0.lock();
        let r = rooms.get_mut(WS).unwrap();
        assert!(r.assign("new-a", vec!["new-d".into()], "x").is_err());
    }
    let after = act(&hub, Action::RestoreTeam).unwrap();
    assert!(after.team.is_none() && after.items.is_empty());
    assert_eq!(after.edges.len(), 2);
    for e in &after.edges {
        assert!(!old.edges.iter().any(|o| o.id == e.id));
        assert!(e.both && e.delegate.is_none() && e.remaining == 0 && e.wake == 0);
    }
    assert!(after.peer("new-a").unwrap().orchestrator);
    assert_eq!(after.peer("new-d").unwrap().role.as_deref(), Some("Tests"));
    assert!(after.takes_tasks("new-a", "new-d"));
    assert!(act(&hub, Action::RestoreTeam).is_err());
    // The next restart offers the same team again.
    hub.shutdown();
    let next = self::hub(&dir, Some(reopened(&old, &["a", "b", "d"])));
    assert_eq!(view(&next).team.unwrap().count("ready"), 2);
}

#[test]
fn a_partial_team_says_what_is_missing_and_keeps_the_rest_on_offer() {
    let dir = TempDir::new().unwrap();
    let old = before_quit(&dir);
    let hub = hub(&dir, Some(reopened(&old, &["a", "d"])));
    let offer = view(&hub).team.unwrap();
    assert_eq!((offer.count("ready"), offer.count("waiting")), (1, 1));
    let state = |offer: &Offer, lead: bool, provider: &str| {
        let c = offer.chats.iter().find(|c| c.orchestrator == lead && c.provider == provider);
        c.unwrap().state
    };
    assert_eq!(state(&offer, true, "Claude"), "open");
    assert_eq!(state(&offer, false, "Claude"), "missing");
    let after = act(&hub, Action::RestoreTeam).unwrap();
    assert_eq!(after.edges.len(), 1);
    assert_eq!(after.team.unwrap().count("waiting"), 1);
    // A resumed Claude may go on under a new ID. The remainder follows it.
    let mut b = old.peer("b").unwrap().clone();
    b.id = "new-b".into();
    b.resume_source = b.thread.replace(id());
    {
        let mut rooms = hub.0.lock();
        let r = rooms.get_mut(WS).unwrap();
        r.nodes.push(b.clone());
        r.changed();
    }
    assert_eq!(view(&hub).team.unwrap().count("ready"), 1);
    act(&hub, Action::RestoreTeam).unwrap();
    assert!(file(&dir).contains(b.thread.as_ref().unwrap()));
    assert!(!file(&dir).contains(b.resume_source.as_ref().unwrap()));
}

#[test]
fn never_a_guess_unverified_twice_or_another_conversation() {
    let dir = TempDir::new().unwrap();
    let old = before_quit(&dir);
    let state = |room: Room| {
        let hub = hub(&dir, Some(room));
        let offer = view(&hub).team.unwrap();
        assert_eq!(offer.count("ready"), 0);
        assert!(act(&hub, Action::RestoreTeam).is_err());
        assert!(hub.0.lock()[WS].edges.is_empty());
        offer.chats.iter().find(|c| c.orchestrator).unwrap().state
    };
    let mut r = reopened(&old, &["a", "b", "d"]);
    r.nodes[0].thread = Some(id()); // same folder, account and tile order
    assert_eq!(state(r.clone()), "missing");
    r = reopened(&old, &["a", "b", "d"]);
    r.nodes[0].pending_resume = true;
    assert_eq!(state(r), "unverified");
    r = reopened(&old, &["a", "a", "b", "d"]);
    assert_eq!(state(r), "twice");
    r = reopened(&old, &["a", "b", "d"]);
    r.nodes[0].capable = false; // opened before Connect was on
    assert_eq!(state(r), "missing");
    r = reopened(&old, &["a", "b", "d"]);
    r.nodes[0].paused = true;
    assert_eq!(state(r), "paused");
    // A resumed Codex counts only after its first verified call.
    r = reopened(&old, &["a", "d"]);
    r.nodes[1].ready = false;
    let hub = hub(&dir, Some(r));
    assert_eq!(view(&hub).team.unwrap().count("ready"), 0);
}

#[test]
fn not_now_and_a_drawn_link_are_final() {
    let dir = TempDir::new().unwrap();
    let old = before_quit(&dir);
    let hub = hub(&dir, Some(reopened(&old, &["a", "b", "d"])));
    view(&hub);
    // The person draws one of the pairs, then removes it.
    let drawn = act(&hub, Action::Link {
        requirements: vec![], from: "new-a".into(), to: "new-d".into(), both: true,
        topic: "Mine".into(), delegate: None, repeat: false,
    }).unwrap();
    assert_eq!(drawn.team.as_ref().unwrap().count("ready"), 1);
    let after = act(&hub, Action::Unlink { id: drawn.edges[0].id.clone() }).unwrap();
    assert_eq!(after.team.unwrap().count("ready"), 1); // never offered back
    assert!(act(&hub, Action::DismissTeam).unwrap().team.is_none());
    hub.shutdown();
    let next = self::hub(&dir, Some(reopened(&old, &["a", "b", "d"])));
    assert!(view(&next).team.is_none());
}

#[test]
fn the_offer_shows_before_connect_is_on_and_can_be_dismissed_there() {
    let dir = TempDir::new().unwrap();
    before_quit(&dir);
    let hub = hub(&dir, None);
    let room = view(&hub);
    assert!(!room.enabled);
    assert_eq!(room.team.unwrap().count("waiting"), 2);
    assert!(act(&hub, Action::RestoreTeam).is_err());
    assert!(act(&hub, Action::DismissTeam).unwrap().team.is_none());
    assert!(!file(&dir).contains(WS));
}

#[test]
fn quitting_keeps_the_team_and_turning_connect_off_forgets_it() {
    let dir = TempDir::new().unwrap();
    before_quit(&dir);
    let kept = file(&dir);
    let hub = hub(&dir, Some(fixture()));
    view(&hub);
    hub.end("pty-a");
    hub.followed("pty-b", Some("secondary"), None);
    hub.shutdown();
    hub.remember(WS);
    assert_eq!(file(&dir), kept);
    let next = self::hub(&dir, Some(fixture()));
    act(&next, Action::Enable { enabled: false }).unwrap();
    assert!(!file(&dir).contains("\"chats\""));
}

#[test]
fn a_link_with_github_conditions_is_never_recreated_without_them() {
    let dir = TempDir::new().unwrap();
    let first = hub(&dir, Some(fixture()));
    let old = first.0.lock()[WS].clone();
    act(&first, Action::Link {
        requirements: vec![Requirement {
            repo: "owner/lab".into(), kind: "ci".into(), sha: "a".repeat(40), target: String::new(),
        }],
        from: "a".into(), to: "d".into(), both: true, topic: "Guarded".into(),
        delegate: None, repeat: false,
    }).unwrap();
    first.shutdown();
    assert!(!file(&dir).contains("owner/lab"));
    let hub = hub(&dir, Some(reopened(&old, &["a", "d"])));
    let offer = view(&hub).team.unwrap();
    assert_eq!((offer.count("ready"), offer.count("checks")), (0, 1));
    assert!(act(&hub, Action::RestoreTeam).is_err());
}

#[test]
fn a_damaged_oversized_or_foreign_file_opens_nothing() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join(FILE);
    let team = |chats: serde_json::Value, links: serde_json::Value| {
        json!({"version":1,"workspaces":{WS:{"chats":chats,"links":links}}}).to_string()
    };
    let chats = json!([{"conversation":IDS[0],"provider":"Claude"},{"conversation":IDS[1],"provider":"Codex"}]);
    let link = json!({"from":IDS[0],"to":IDS[1],"topic":"t"});
    let mut many = vec![];
    for _ in 0..MAX_LINKS + 1 {
        many.push(link.clone());
    }
    for bad in [
        "{".to_owned(),
        "[]".into(),
        String::new(),
        " ".repeat(MAX_BYTES as usize + 1),
        team(chats.clone(), json!([])),
        team(chats.clone(), json!(many)),
        team(chats.clone(), json!([link, link])),
        team(chats.clone(), json!([{"from":IDS[0],"to":IDS[0],"topic":"t"}])),
        team(chats.clone(), json!([{"from":IDS[0],"to":id(),"topic":"t"}])),
        team(chats.clone(), json!([{"from":IDS[0],"to":IDS[1],"topic":"a\nb"}])),
        team(chats.clone(), json!([{"from":IDS[0],"to":IDS[1],"topic":"x".repeat(181)}])),
        // Tasks from a chat that was not the orchestrator.
        team(chats.clone(), json!([{"from":IDS[0],"to":IDS[1],"topic":"t","both":true,"tasksTo":IDS[1]}])),
        team(json!([{"conversation":"last","provider":"Claude"},{"conversation":IDS[1],"provider":"Codex"}]), json!([link])),
        team(json!([{"conversation":IDS[0],"provider":"Shell"},{"conversation":IDS[1],"provider":"Codex"}]), json!([link])),
    ] {
        std::fs::write(&path, &bad).unwrap();
        let hub = hub(&dir, Some(fixture()));
        assert!(view(&hub).team.is_none(), "{}", &bad[..bad.len().min(200)]);
        // And it is replaced whole by the next real change.
        act(&hub, lead(false)).unwrap();
        assert_eq!(read(&path).unwrap()[WS].links.len(), 2);
    }
    // One damaged workspace does not take the others with it.
    let mixed = json!({"version":1,"workspaces":{"bad":7,WS:{"chats":chats,"links":[link]}}});
    std::fs::write(&path, mixed.to_string()).unwrap();
    assert!(view(&hub(&dir, None)).team.is_some());
}

/// Schema migration: the smallest file version 1 may hold, and one with
/// fields a later version 1 might add, both read. A newer version number is
/// neither read nor written over.
#[test]
fn older_and_newer_files_migrate_safely() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join(FILE);
    let minimal = json!({"workspaces":{WS:{
        "chats":[{"conversation":IDS[0],"provider":"Claude"},{"conversation":IDS[1],"provider":"Codex","later":1}],
        "links":[{"from":IDS[0],"to":IDS[1],"topic":"Reviews","later":{"x":1}}],"later":true}},"later":[]});
    std::fs::write(&path, minimal.to_string()).unwrap();
    let mut room = fixture();
    room.nodes[0].thread = Some(IDS[0].into());
    room.nodes[2].thread = Some(IDS[1].into());
    let first = hub(&dir, Some(room));
    let after = act(&first, Action::RestoreTeam).unwrap();
    let e = &after.edges[0];
    assert!(!e.both && e.tasks_to.is_none() && e.topic == "Reviews");
    assert!(!after.nodes.iter().any(|p| p.orchestrator));

    let newer = r#"{"version":2,"workspaces":{"w":{"shape":"unknown"}}}"#;
    std::fs::write(&path, newer).unwrap();
    let hub = hub(&dir, Some(fixture()));
    assert!(view(&hub).team.is_none());
    act(&hub, lead(true)).unwrap(); // still works in memory
    assert_eq!(file(&dir), newer);
}

#[test]
fn the_file_stays_bounded_and_a_deleted_workspace_leaves_it() {
    let dir = TempDir::new().unwrap();
    let hub = hub(&dir, None);
    for n in 0..MAX_WORKSPACES + 3 {
        let ws = format!("ws-{n}");
        hub.0.lock().insert(ws.clone(), fixture());
        hub.apply(&ws, Action::View, None).unwrap();
        hub.apply(&ws, lead(true), Some(0)).unwrap();
    }
    let teams = read(&dir.path().join(FILE)).unwrap();
    assert_eq!(teams.len(), MAX_WORKSPACES);
    let key = teams.keys().next().unwrap().clone();
    hub.forget_workspace(&key);
    assert!(!read(&dir.path().join(FILE)).unwrap().contains_key(&key));
    // A very large team is cut to whole links between known chats.
    let mut room = fixture();
    for n in 0..60 {
        let mut p = room.nodes[2].clone();
        p.id = format!("x{n}");
        p.thread = Some(id());
        room.nodes.push(p);
        link(&mut room, "a", &format!("x{n}"), None);
    }
    let team = room.team_now().unwrap();
    assert!(team.clone().sane().as_ref() == Some(&team) && team.chats.len() <= MAX_CHATS && !team.links.is_empty());
}

fn off(id: &str) -> Action {
    Action::StopOrchestrating { id: id.into() }
}
fn draw(from: &str, to: &str, topic: &str) -> Action {
    Action::Link {
        requirements: vec![], from: from.into(), to: to.into(), both: true,
        topic: topic.into(), delegate: None, repeat: false,
    }
}
/// `a` and `d` came back and their link was recreated. `b` is still missing.
fn half_restored(dir: &TempDir) -> (Room, Hub) {
    let old = before_quit(dir);
    let hub = hub(dir, Some(reopened(&old, &["a", "d"])));
    act(&hub, Action::RestoreTeam).unwrap();
    (old, hub)
}
fn reopen_b(hub: &Hub, old: &Room) {
    let b = reopened(old, &["b"]).nodes.remove(0);
    let mut rooms = hub.0.lock();
    let r = rooms.get_mut(WS).unwrap();
    r.nodes.push(b);
    r.changed();
}

#[test]
fn a_role_the_person_took_away_never_comes_back_with_the_rest() {
    let dir = TempDir::new().unwrap();
    let (old, hub) = half_restored(&dir);
    act(&hub, off("new-a")).unwrap();
    // The link to the missing chat stays on offer, as a plain link.
    assert!(!file(&dir).contains("\"orchestrator\": true"), "{}", file(&dir));
    assert!(!file(&dir).contains("\"tasksTo\": \""));
    assert_eq!(view(&hub).team.unwrap().count("waiting"), 1);
    reopen_b(&hub, &old);
    let after = act(&hub, Action::RestoreTeam).unwrap();
    assert_eq!(after.edges.len(), 2);
    assert!(!after.nodes.iter().any(|p| p.orchestrator));
    assert!(after.edges.iter().all(|e| e.tasks_to.is_none()));
    // Nor at a restart in between.
    let (old, hub) = half_restored(&dir);
    act(&hub, off("new-a")).unwrap();
    hub.shutdown();
    let next = self::hub(&dir, Some(reopened(&old, &["a", "b", "d"])));
    assert_eq!(view(&next).team.unwrap().count("ready"), 2);
    let after = act(&next, Action::RestoreTeam).unwrap();
    assert!(!after.nodes.iter().any(|p| p.orchestrator));
}

#[test]
fn a_cleared_or_changed_text_role_stays_that_way() {
    let dir = TempDir::new().unwrap();
    let hub = hub(&dir, Some(fixture()));
    act(&hub, lead(true)).unwrap();
    act(&hub, Action::Role { id: "a".into(), role: Some("Old role".into()) }).unwrap();
    let old = hub.0.lock()[WS].clone();
    hub.shutdown();
    let hub = self::hub(&dir, Some(reopened(&old, &["a", "d"])));
    act(&hub, Action::RestoreTeam).unwrap();
    act(&hub, Action::Role { id: "new-a".into(), role: None }).unwrap();
    assert!(!file(&dir).contains("Old role"));
    reopen_b(&hub, &old);
    let after = act(&hub, Action::RestoreTeam).unwrap();
    assert_eq!(after.peer("new-a").unwrap().role, None);
}

#[test]
fn a_pair_the_person_decided_on_before_it_was_checked_is_not_offered_back() {
    for decision in ["unlink", "untick", "pause"] {
        let dir = TempDir::new().unwrap();
        let old = before_quit(&dir);
        let mut room = reopened(&old, &["a", "d"]);
        room.nodes[1].ready = false; // Codex, not checked yet
        let hub = hub(&dir, Some(room));
        view(&hub);
        let drawn = act(&hub, draw("new-a", "new-d", "Mine")).unwrap();
        let edge = drawn.edges[0].id.clone();
        match decision {
            "unlink" => drop(act(&hub, Action::Unlink { id: edge }).unwrap()),
            "pause" => {
                act(&hub, Action::Pause { id: edge.clone(), paused: true }).unwrap();
                act(&hub, Action::Unlink { id: edge }).unwrap();
            }
            _ => {
                act(&hub, Action::Orchestrate {
                    id: "new-a".into(), topic: "t".into(),
                    links: vec![team::Member { id: "new-d".into(), tasks: false }],
                }).unwrap();
                act(&hub, Action::Unlink { id: edge }).unwrap();
            }
        }
        hub.0.lock().get_mut(WS).unwrap().nodes[1].ready = true;
        let offer = view(&hub).team.unwrap();
        assert_eq!((offer.count("ready"), offer.count("waiting")), (0, 1), "{decision}");
        let d = old.peer("d").unwrap().thread.clone().unwrap();
        assert!(!file(&dir).contains(&d), "{decision}");
    }
}

/// One rule: a chat closed while Plyloft stays open takes its links with it.
/// Chats that end with Plyloft keep them.
#[test]
fn closing_a_chat_forgets_its_links_and_quitting_does_not() {
    let dir = TempDir::new().unwrap();
    let hub = hub(&dir, Some(fixture()));
    act(&hub, lead(true)).unwrap();
    let d = hub.0.lock()[WS].peer("d").unwrap().thread.clone().unwrap();
    let b = hub.0.lock()[WS].peer("b").unwrap().thread.clone().unwrap();
    assert!(file(&dir).contains(&d));
    hub.end("pty-d");
    assert!(!file(&dir).contains(&d) && file(&dir).contains(&b));
    hub.shutdown();
    hub.end("pty-b");
    assert!(file(&dir).contains(&b));
}

#[test]
fn the_offer_lists_every_link_the_press_would_make() {
    let dir = TempDir::new().unwrap();
    let old = before_quit(&dir);
    let hub = hub(&dir, Some(reopened(&old, &["a", "d"])));
    let offer = serde_json::to_value(view(&hub).team.unwrap()).unwrap();
    let links = offer["links"].as_array().unwrap();
    assert_eq!(links.len(), 2);
    let who = |n: &serde_json::Value| offer["chats"][n.as_u64().unwrap() as usize]["id"].clone();
    let ready = links.iter().find(|l| l["state"] == "ready").unwrap();
    assert_eq!((who(&ready["from"]), who(&ready["to"])), (json!("new-a"), json!("new-d")));
    assert_eq!((who(&ready["tasksTo"]), &ready["topic"], &ready["both"]), (json!("new-d"), &json!("Team work"), &json!(true)));
    let waiting = links.iter().find(|l| l["state"] == "waiting").unwrap();
    assert_eq!(who(&waiting["to"]), json!(null));
    // What was listed is what is made.
    let after = act(&hub, Action::RestoreTeam).unwrap();
    assert_eq!(after.edges.len(), 1);
    assert_eq!(after.edges[0].tasks_to.as_deref(), Some("new-d"));
    let text = offer.to_string();
    for p in &old.nodes {
        assert!(!text.contains(p.thread.as_ref().unwrap()));
    }
}

#[test]
fn a_paused_link_is_named_and_never_recreated() {
    let dir = TempDir::new().unwrap();
    let first = hub(&dir, Some(fixture()));
    let on = act(&first, lead(true)).unwrap();
    let old = first.0.lock()[WS].clone();
    act(&first, Action::Pause { id: on.edges[0].id.clone(), paused: true }).unwrap();
    first.shutdown();
    let hub = hub(&dir, Some(reopened(&old, &["a", "b", "d"])));
    let offer = serde_json::to_value(view(&hub).team.unwrap()).unwrap();
    let states: Vec<_> = offer["links"].as_array().unwrap().iter().map(|l| l["state"].clone()).collect();
    assert_eq!(states.len(), 2);
    assert!(states.contains(&json!("paused")) && states.contains(&json!("ready")));
    let after = act(&hub, Action::RestoreTeam).unwrap();
    assert_eq!(after.edges.len(), 1);
    assert!(act(&hub, Action::RestoreTeam).is_err());
}

#[test]
fn one_bad_link_never_takes_the_others_with_it() {
    let dir = TempDir::new().unwrap();
    let hub = hub(&dir, Some(fixture()));
    act(&hub, lead(true)).unwrap();
    for topic in ["a\tb", "a\nb"] {
        assert!(act(&hub, draw("f", "b", topic)).is_err());
    }
    // A file from before that check, or edited by hand.
    let id = |n: u8| format!("{n}1111111-1111-4111-8111-111111111111");
    let chat = |n: u8| json!({"conversation":id(n),"provider":"Claude"});
    let good = json!({"from":id(1),"to":id(2),"topic":"Good"});
    let team = json!({"version":1,"workspaces":{WS:{
        "chats":[chat(1),chat(2),chat(3),{"conversation":id(4),"provider":"Claude","role":"a\nb"},7],
        "links":[
            good,
            {"from":id(1),"to":id(3),"topic":"a\tb"},
            {"from":id(2),"to":id(4),"topic":"To a damaged chat"},
            {"from":id(2),"to":id(3),"topic":"Tasks without a mark","both":true,"tasksTo":id(3)},
            {"to":id(3)}, 7]}}});
    let path = dir.path().join(FILE);
    std::fs::write(&path, team.to_string()).unwrap();
    let teams = read(&path).unwrap();
    assert_eq!(teams[WS].links.len(), 1);
    assert_eq!(teams[WS].links[0].topic, "Good");
    assert_eq!(teams[WS].chats.len(), 2);
}

#[test]
fn a_failed_write_is_tried_again_and_a_removed_link_stays_removed() {
    let dir = TempDir::new().unwrap();
    let hub = hub(&dir, Some(fixture()));
    let on = act(&hub, lead(true)).unwrap();
    let d = hub.0.lock()[WS].peer("d").unwrap().thread.clone().unwrap();
    let path = dir.path().join(FILE);
    // Nothing can replace a folder that isn't empty.
    let block = |on: bool| if on {
        std::fs::rename(&path, dir.path().join("kept")).unwrap();
        std::fs::create_dir_all(path.join("in the way")).unwrap();
    } else {
        std::fs::remove_dir_all(&path).unwrap();
        std::fs::rename(dir.path().join("kept"), &path).unwrap();
    };
    hub.1 .0.lock().retrying = true; // no other try until told
    block(true);
    act(&hub, Action::Unlink { id: on.edges[0].id.clone() }).unwrap();
    block(false);
    assert!(file(&dir).contains(&d)); // the old file, still there
    hub.1 .0.lock().retrying = false;
    hub.1.retry();
    let began = std::time::Instant::now();
    while file(&dir).contains(&d) {
        assert!(began.elapsed().as_secs() < 5, "never written again");
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    // And the quit itself is a last try.
    let on = act(&hub, draw("a", "f", "Mine")).unwrap();
    let f = hub.0.lock()[WS].peer("f").unwrap().thread.clone().unwrap();
    while hub.1 .0.lock().retrying {}
    hub.1 .0.lock().retrying = true;
    block(true);
    act(&hub, Action::Unlink { id: on.edges.last().unwrap().id.clone() }).unwrap();
    block(false);
    assert!(file(&dir).contains(&f));
    hub.quitting();
    assert!(!file(&dir).contains(&f));
}

#[test]
fn a_file_is_never_larger_than_the_next_start_accepts() {
    let dir = TempDir::new().unwrap();
    let hub = hub(&dir, None);
    for n in 0..20 {
        let mut room = fixture();
        for x in 0..MAX_CHATS - 4 {
            let mut p = room.nodes[2].clone();
            p.id = format!("x{x}");
            p.thread = Some(id());
            p.role = Some("\"".repeat(180));
            room.nodes.push(p);
        }
        let ids: Vec<String> = room.nodes.iter().map(|p| p.id.clone()).collect();
        for (i, a) in ids.iter().enumerate().take(3) {
            for b in ids.iter().skip(i + 1) {
                room.edges.push(Edge::plain(a.clone(), b.clone(), true, "\"".repeat(180)));
            }
        }
        let ws = format!("ws-{n}");
        room.loaded = true;
        hub.0.lock().insert(ws.clone(), room);
        hub.remember(&ws);
    }
    let path = dir.path().join(FILE);
    assert!(std::fs::metadata(&path).unwrap().len() <= MAX_BYTES);
    let teams = read(&path).unwrap();
    assert!(!teams.is_empty() && teams.contains_key("ws-19"));
}

/// A second set of saved links can't close a circle with the ones drawn since.
#[test]
fn recreating_never_closes_a_circle_of_tasks() {
    let dir = TempDir::new().unwrap();
    let old = before_quit(&dir); // a gives tasks to d and b
    let hub = hub(&dir, Some(reopened(&old, &["a", "b", "d"])));
    let give = |from: &str, to: &str| Action::Orchestrate {
        id: from.into(), topic: "t".into(),
        links: vec![team::Member { id: to.into(), tasks: true }],
    };
    act(&hub, give("new-b", "new-a")).unwrap(); // replaces the saved pair
    act(&hub, give("new-d", "new-b")).unwrap();
    assert!(act(&hub, Action::RestoreTeam).is_err());
    assert_eq!(hub.0.lock()[WS].edges.len(), 2);
}

/// The beat runs on the main thread every five seconds.
#[test]
fn a_state_beat_returns_nothing_and_never_waits_for_the_disk() {
    let dir = TempDir::new().unwrap();
    let hub = hub(&dir, Some(fixture()));
    act(&hub, lead(true)).unwrap();
    let writing = hub.1 .0.lock(); // as during a slow write
    let (tx, rx) = std::sync::mpsc::channel();
    let other = hub.clone();
    std::thread::spawn(move || {
        let states = HashMap::from([("d".to_owned(), ChatState::Working)]);
        let _ = tx.send(other.command(WS, Action::States { states, drafts: HashSet::new() }, None).unwrap().is_none());
    });
    let answer = rx.recv_timeout(std::time::Duration::from_secs(2));
    drop(writing);
    assert_eq!(answer, Ok(true));
    assert_eq!(hub.0.lock()[WS].states.len(), 1);
}

/// A CLI can stop by itself: `/exit`, a crash, the Mac shutting down before
/// Plyloft. Its links are kept until the person closes that tile.
#[test]
fn a_chat_that_ends_by_itself_keeps_its_links_until_it_is_closed() {
    for close in [false, true] {
        let dir = TempDir::new().unwrap();
        let hub = hub(&dir, Some(fixture()));
        act(&hub, lead(true)).unwrap();
        let thread = |key: &str| hub.0.lock()[WS].peer(key).unwrap().thread.clone().unwrap();
        let (b, d) = (thread("b"), thread("d"));
        hub.ended(WS, "d");
        // Nothing talks and nothing is offered back meanwhile.
        let now = view(&hub);
        assert!(now.peer("d").is_err() && now.team.is_none());
        assert_eq!(now.edges.len(), 1);
        // Another change writes the file again.
        act(&hub, draw("b", "f", "Other")).unwrap();
        assert!(file(&dir).contains(&d), "still open as an ended tile");
        if close {
            hub.end("pty-d");
        }
        assert_eq!(file(&dir).contains(&d), !close);
        assert!(file(&dir).contains(&b));
        hub.shutdown();
        assert_eq!(file(&dir).contains(&d), !close);
    }
}

/// Archiving a project ends its chats while Plyloft stays open: they were not
/// closed by the person, and back it is as after a restart.
#[test]
fn a_project_put_down_keeps_its_team_for_when_it_is_back() {
    let dir = TempDir::new().unwrap();
    let hub = hub(&dir, Some(fixture()));
    act(&hub, lead(true)).unwrap();
    let old = hub.0.lock()[WS].clone();
    let kept = file(&dir);
    hub.put_down(WS);
    // The window looks once more before it knows.
    view(&hub);
    // Then its tiles go, as when the person closes them.
    for pty in ["pty-a", "pty-b", "pty-d"] {
        hub.end(pty);
    }
    assert!(!hub.going_on(WS));
    assert_eq!(file(&dir), kept);
    hub.0.lock().insert(WS.into(), Room { loaded: false, ..reopened(&old, &["a", "b", "d"]) });
    assert_eq!(view(&hub).team.unwrap().count("ready"), 2);
}

#[test]
fn ended_chats_follow_every_later_choice_of_the_person() {
    let dir = TempDir::new().unwrap();
    // Every chat ends at once, as when the Mac shuts down.
    let hub = hub(&dir, Some(fixture()));
    act(&hub, lead(true)).unwrap();
    let old = hub.0.lock()[WS].clone();
    for key in ["d", "a", "b"] {
        hub.ended(WS, key);
    }
    hub.remember(WS);
    hub.shutdown();
    let next = self::hub(&dir, Some(reopened(&old, &["a", "b", "d"])));
    assert_eq!(view(&next).team.unwrap().count("ready"), 2);
    // The other end of a kept link is closed later.
    let dir = TempDir::new().unwrap();
    let hub = self::hub(&dir, Some(fixture()));
    act(&hub, lead(true)).unwrap();
    let thread = |key: &str| old.peer(key).unwrap().thread.clone().unwrap();
    let (a, d) = (hub.0.lock()[WS].peer("a").unwrap().thread.clone().unwrap(), thread("d"));
    hub.ended(WS, "d");
    hub.end("pty-a");
    assert!(!file(&dir).contains(&a) && !file(&dir).contains(&d));
    // The role is taken back while the worker's tile has ended.
    let dir = TempDir::new().unwrap();
    let hub = self::hub(&dir, Some(fixture()));
    act(&hub, lead(true)).unwrap();
    hub.ended(WS, "d");
    act(&hub, off("a")).unwrap();
    assert!(!file(&dir).contains("\"orchestrator\": true"));
    assert!(!file(&dir).contains("\"tasksTo\": \""));
}

/// Closing forgets the links in use. The ones still on offer wait for the
/// person: reopening a chat with Connect needs its tile closed first.
#[test]
fn closing_a_chat_leaves_the_offer_alone() {
    let dir = TempDir::new().unwrap();
    let (old, hub) = half_restored(&dir);
    let thread = |key: &str| old.peer(key).unwrap().thread.clone().unwrap();
    hub.end("new-pty-a");
    assert_eq!(view(&hub).team.unwrap().count("waiting"), 1);
    assert!(file(&dir).contains(&thread("a")) && file(&dir).contains(&thread("b")));
    assert!(!file(&dir).contains(&thread("d")));
    // Dismiss forgets the offer, not a link kept for an ended tile.
    let dir = TempDir::new().unwrap();
    let (old, hub) = half_restored(&dir);
    hub.ended(WS, "new-d");
    act(&hub, Action::DismissTeam).unwrap();
    assert!(file(&dir).contains(old.peer("d").unwrap().thread.as_ref().unwrap()));
    assert!(!file(&dir).contains(old.peer("b").unwrap().thread.as_ref().unwrap()));
}

#[test]
fn the_offer_follows_a_resumed_claude_to_its_new_id() {
    let dir = TempDir::new().unwrap();
    let old = before_quit(&dir);
    let source = old.peer("a").unwrap().thread.clone().unwrap();
    let mut room = reopened(&old, &["a"]);
    room.nodes[0].ready = false;
    room.nodes[0].pending_resume = true;
    room.nodes[0].resume_source = Some(source.clone());
    let hub = hub(&dir, Some(room));
    view(&hub);
    let new = id();
    hub.followed("new-pty-a", None, Some(&new));
    hub.end("new-pty-a"); // closed and resumed again before Recreate
    hub.remember(WS);
    assert!(file(&dir).contains(&new) && !file(&dir).contains(&source));
    // Two tiles on the source: which one goes on is anybody's guess.
    let mut room = reopened(&old, &["a", "a"]);
    room.nodes[1].id = "twin".into();
    room.nodes[0].ready = false;
    room.nodes[0].pending_resume = true;
    room.nodes[0].resume_source = Some(source.clone());
    let dir = TempDir::new().unwrap();
    let old = before_quit(&dir);
    let source = old.peer("a").unwrap().thread.clone().unwrap();
    room.nodes[0].thread = Some(source.clone());
    room.nodes[0].resume_source = Some(source.clone());
    room.nodes[1].thread = Some(source.clone());
    let hub = self::hub(&dir, Some(room));
    view(&hub);
    hub.followed("new-pty-a", None, Some(&id()));
    let rooms = hub.0.lock();
    let saved = rooms[WS].saved.as_ref().unwrap();
    assert!(saved.chats.iter().any(|c| c.conversation == source));
}

/// A chat not open yet is offered under the name the person gave it.
#[test]
fn the_persons_own_name_for_a_chat_comes_back_with_the_offer() {
    let dir = TempDir::new().unwrap();
    let old = before_quit(&dir);
    let names = |hub: &Hub| {
        let offer = serde_json::to_value(view(hub).team.unwrap()).unwrap();
        let mut names: Vec<_> = offer["chats"].as_array().unwrap().iter()
            .filter_map(|c| c["name"].as_str().map(str::to_owned)).collect();
        names.sort();
        names
    };
    assert_eq!(names(&hub(&dir, None)), ["Release lead"]);
    // A name given while the rest still waits replaces it.
    let next = hub(&dir, Some(reopened(&old, &["a", "d"])));
    act(&next, Action::RestoreTeam).unwrap();
    act(&next, Action::Names { names: [("new-a".to_string(), Some("Lead 2".to_string()))].into() }).unwrap();
    next.shutdown();
    assert_eq!(names(&hub(&dir, None)), ["Lead 2"]);
    // A damaged name costs the name, not the chat or its links.
    let path = dir.path().join(FILE);
    std::fs::write(&path, file(&dir).replace("Lead 2", "Lead\\n2")).unwrap();
    let hub = hub(&dir, None);
    assert_eq!(view(&hub).team.unwrap().count("waiting"), 2);
    assert!(names(&hub).is_empty());
}

/// The same conversation in two tiles is one chat in the file: the linked one.
#[test]
fn a_conversation_open_twice_keeps_its_links() {
    for twin_first in [false, true] {
        let dir = TempDir::new().unwrap();
        let mut room = fixture();
        let mut twin = room.nodes[0].clone();
        twin.id = "twin".into();
        twin.pty = "pty-twin".into();
        twin.ready = false;
        room.nodes.insert(if twin_first { 0 } else { 4 }, twin);
        let first = hub(&dir, Some(room));
        let old = act(&first, lead(true)).unwrap();
        // The twin has a link of its own to the same chat.
        link(first.0.lock().get_mut(WS).unwrap(), "twin", "d", None);
        first.remember(WS);
        first.shutdown();
        let saved = view(&hub(&dir, Some(reopened(&old, &["a", "b", "d"])))).team.unwrap();
        assert_eq!(saved.count("ready"), 2, "{twin_first}");
        assert!(saved.links.iter().all(|l| l.tasks_to.is_some()), "{twin_first}");
        assert_eq!(saved.chats.iter().filter(|c| c.orchestrator).count(), 1);
    }
}

/// The saved name never comes back over what the person did with it since.
#[test]
fn a_name_changed_or_removed_stays_so_in_the_offer() {
    for now in [None, Some("Reviews".to_string())] {
        let dir = TempDir::new().unwrap();
        let old = before_quit(&dir);
        let mut room = reopened(&old, &["a"]);
        room.nodes[0].name = Some("Release lead".into());
        let hub = hub(&dir, Some(room));
        view(&hub);
        let named = |r: Room| {
            let offer = serde_json::to_value(r.team.unwrap()).unwrap();
            let lead = offer["chats"].as_array().unwrap().iter().find(|c| c["orchestrator"] == true).unwrap().clone();
            lead["name"].as_str().map(str::to_owned)
        };
        let after = act(&hub, Action::Names { names: [("new-a".to_string(), now.clone())].into() }).unwrap();
        assert_eq!(named(after), now);
        assert!(!file(&dir).contains("Release lead"));
        hub.shutdown();
        assert_eq!(named(view(&self::hub(&dir, None))), now);
    }
}

/// The window opens projects it hasn't seen while the thread of `work` saves.
/// Both take the rooms and the teams of last time: in one order only, or
/// neither ever goes on.
#[test]
fn a_project_opens_while_the_teams_are_being_saved() {
    let dir = TempDir::new().unwrap();
    let hub = std::sync::Arc::new(hub(&dir, None));
    let (tx, rx) = std::sync::mpsc::channel();
    let start = std::sync::Arc::new(std::sync::Barrier::new(2));
    for saves in [true, false] {
        let (hub, tx, start) = (hub.clone(), tx.clone(), start.clone());
        std::thread::spawn(move || {
            start.wait();
            for n in 0..20_000 {
                if saves {
                    hub.5.save(&hub.0);
                } else {
                    let ws = format!("ws-{n}");
                    hub.apply(&ws, Action::View, None).unwrap();
                    hub.0.lock().remove(&ws);
                }
            }
            tx.send(()).unwrap();
        });
    }
    for _ in 0..2 {
        rx.recv_timeout(std::time::Duration::from_secs(40)).expect("the save and the window wait for each other");
    }
}
