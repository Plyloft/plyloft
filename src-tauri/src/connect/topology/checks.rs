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
        r.nodes[0].name = Some("Secret title".into());
        r.clone()
    };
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
    assert_eq!((offer.ready, offer.waiting, offer.checks), (2, 0, 0));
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
    assert_eq!(view(&next).team.unwrap().ready, 2);
}

#[test]
fn a_partial_team_says_what_is_missing_and_keeps_the_rest_on_offer() {
    let dir = TempDir::new().unwrap();
    let old = before_quit(&dir);
    let hub = hub(&dir, Some(reopened(&old, &["a", "d"])));
    let offer = view(&hub).team.unwrap();
    assert_eq!((offer.ready, offer.waiting), (1, 1));
    let state = |offer: &Offer, lead: bool, provider: &str| {
        let c = offer.chats.iter().find(|c| c.orchestrator == lead && c.provider == provider);
        c.unwrap().state
    };
    assert_eq!(state(&offer, true, "Claude"), "open");
    assert_eq!(state(&offer, false, "Claude"), "missing");
    let after = act(&hub, Action::RestoreTeam).unwrap();
    assert_eq!(after.edges.len(), 1);
    assert_eq!(after.team.unwrap().waiting, 1);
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
    assert_eq!(view(&hub).team.unwrap().ready, 1);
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
        assert_eq!(offer.ready, 0);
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
    assert_eq!(view(&hub).team.unwrap().ready, 0);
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
    assert_eq!(drawn.team.as_ref().unwrap().ready, 1);
    let after = act(&hub, Action::Unlink { id: drawn.edges[0].id.clone() }).unwrap();
    assert_eq!(after.team.unwrap().ready, 1); // never offered back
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
    assert_eq!(room.team.unwrap().waiting, 2);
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
    assert_eq!((offer.ready, offer.checks), (0, 1));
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
    assert!(team.valid() && team.chats.len() <= MAX_CHATS && !team.links.is_empty());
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
    assert_eq!(view(&hub).team.unwrap().waiting, 1);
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
    assert_eq!(view(&next).team.unwrap().ready, 2);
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
        assert_eq!((offer.ready, offer.waiting), (0, 1), "{decision}");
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
