use super::super::tests::{fixture, link};
use super::super::{Action, Hub};
use serde_json::json;
use std::collections::HashMap;

const WS: &str = "proj-1";

/// A restart with Connect off: the chat the person named, one that only has
/// its automatic title, and one the record says nothing of.
#[test]
fn the_chats_of_last_time_are_called_as_terminals_calls_them_and_no_title_is_saved() {
    let dir = tempfile::tempdir().unwrap();
    let before = Hub::default();
    before.open_teams(dir.path());
    let mut room = fixture();
    link(&mut room, "a", "d", None);
    link(&mut room, "a", "b", None);
    let ids: HashMap<String, String> = room.nodes.iter().map(|p| (p.id.clone(), p.thread.clone().unwrap())).collect();
    let version = room.version;
    before.0.lock().insert(WS.into(), room);
    before.apply(WS, Action::Names { names: [("a".to_string(), Some("Release lead".to_string()))].into() }, Some(version)).unwrap();
    before.shutdown();

    let record = crate::terminal_sessions::path_for(dir.path(), WS);
    std::fs::create_dir_all(record.parent().unwrap()).unwrap();
    let now = chrono::Utc::now().timestamp_millis();
    let row = |id: &str, kind: &str, title: &str, at: i64| {
        json!({"id": format!("row-{at}"), "kind": kind, "cwd": "/same", "cliSessionId": id, "startedAt": now - at, "title": title, "titleSource": "cli"})
    };
    std::fs::write(&record, json!({"version": 1, "sessions": [
        row(&ids["a"], "claude", "Automatic of a", 10),
        row(&ids["d"], "codex", "Old words", 90),
        row(&ids["d"], "codex", "Fix the login", 20),
        row(&ids["b"], "codex", "Another program's chat", 30),
    ]}).to_string()).unwrap();

    let after = Hub::default();
    after.open_teams(dir.path());
    let seen = serde_json::to_value(after.apply(WS, Action::View, None).unwrap()).unwrap();
    let titles = after.titles_in(dir.path(), WS);
    let called: Vec<_> = seen["team"]["chats"].as_array().unwrap().iter()
        .map(|c| (c["provider"].as_str().unwrap(), c["name"].as_str(), titles.get(c["key"].as_str().unwrap()).map(String::as_str)))
        .collect();
    assert_eq!(called.len(), 3);
    assert!(called.contains(&("Claude", Some("Release lead"), None)));
    assert!(called.contains(&("Codex", None, Some("Fix the login"))));
    assert!(called.contains(&("Claude", None, None)));
    // Neither what the window gets with every look nor the file has them.
    after.shutdown();
    let kept: String = std::fs::read_dir(dir.path()).unwrap().flatten()
        .filter_map(|e| std::fs::read_to_string(e.path()).ok()).collect();
    assert!(kept.contains(&ids["d"]));
    for text in [seen.to_string(), kept] {
        assert!(!text.contains("Fix the login"), "{text}");
    }
    for id in ids.values() {
        assert!(!seen["team"].to_string().contains(id.as_str()));
    }
}

/// A link is saved by its two conversations. The window is told whether
/// Plyloft knows one, so that it can say the link won't come back.
#[test]
fn the_window_is_told_which_chats_a_link_cant_be_kept_by_and_never_the_conversation() {
    let dir = tempfile::tempdir().unwrap();
    let hub = Hub::default();
    hub.open_teams(dir.path());
    let mut room = fixture();
    let known = room.nodes[0].thread.clone().unwrap();
    room.nodes[2].thread = None;
    link(&mut room, "a", "d", None);
    let version = room.version;
    hub.0.lock().insert(WS.into(), room);
    let seen = serde_json::to_value(hub.apply(WS, Action::View, None).unwrap()).unwrap();
    let identified: Vec<_> = seen["nodes"].as_array().unwrap().iter().map(|n| n["identified"].clone()).collect();
    assert_eq!(identified, [true, true, false, true].map(|b| json!(b)));
    assert!(!seen.to_string().contains(&known));
    hub.apply(WS, Action::Names { names: [("a".to_string(), Some("Lead".to_string()))].into() }, Some(version)).unwrap();
    hub.shutdown();

    let after = Hub::default();
    after.open_teams(dir.path());
    let offered = serde_json::to_value(after.apply(WS, Action::View, None).unwrap()).unwrap();
    assert!(offered["team"].is_null(), "{offered}");
}
