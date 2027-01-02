//! A Builder's conversation is followed as a terminal's is: from Claude's own
//! file, in a made-up Claude folder. No Claude, nothing of the person's.

use super::*;
use crate::builder::SessionBlockKind;
use serde_json::json;

const PID: u32 = u32::MAX - 7;
const NOW: std::time::Duration = std::time::Duration::ZERO;

struct Rig {
    claude: tempfile::TempDir,
    _boards: tempfile::TempDir,
    kanban: KanbanStore,
    registry: BuilderRegistry,
}

impl Rig {
    /// Card `c1`, its Builder running conversation `old` in PTY `pty-c1`.
    fn new() -> Rig {
        let boards = tempfile::tempdir().unwrap();
        let kanban = KanbanStore::new(boards.path().to_path_buf()).unwrap();
        let card: KanbanCard = serde_json::from_value(json!({
            "id": "c1", "workspaceId": "ws", "title": "t", "columnId": "in_progress",
            "createdAt": 0, "updatedAt": 5, "worktreePath": "/w/c1",
            "builder": { "vendor": "claude", "bypass": false, "sessionLost": false, "startedAt": 1,
                "snapshots": [], "claudeSessionId": "old", "ptyId": "pty-c1" }
        }))
        .unwrap();
        kanban.save("ws", vec![card]).unwrap();
        let registry = BuilderRegistry::default();
        registry.insert_claude_for_test("c1", "old", None);
        let rig = Rig { claude: tempfile::tempdir().unwrap(), _boards: boards, kanban, registry };
        rig.write("projects/-w-c1/old.jsonl", json!({"type": "user"}));
        rig
    }
    fn write(&self, path: &str, line: serde_json::Value) {
        let path = self.claude.path().join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, format!("{line}\n")).unwrap();
    }
    /// Claude says its process is in `id`.
    fn is_in(&self, id: &str) {
        self.write(&format!("sessions/{PID}.json"), json!({"pid": PID, "sessionId": id, "cwd": "/w/c1", "startedAt": 1_000}));
    }
    fn follow(&self) -> Vec<String> {
        let homes = CliHomes { claude: Some(self.claude.path().to_path_buf()), codex: None };
        follow_in(&self.registry, &self.kanban, self.registry.live_claude(None, NOW), |live, folder| {
            now_in(&homes, live, Some(PID), folder)
        })
    }
    fn saved(&self) -> Option<String> {
        self.kanban.get_card("ws", "c1").unwrap().builder.unwrap().claude_session_id
    }
    fn running(&self) -> Option<String> {
        self.registry.session_facts("c1").unwrap().2
    }
}

#[test]
fn a_builder_that_went_on_under_another_id_resumes_that_conversation() {
    let rig = Rig::new();
    rig.is_in("old");
    assert!(rig.follow().is_empty(), "nothing changed, nothing written");
    rig.write("projects/-w-c1/new.jsonl", json!({"type": "user"}));
    rig.is_in("new");
    assert_eq!(rig.follow(), ["ws"]);
    assert_eq!((rig.saved().as_deref(), rig.running().as_deref()), (Some("new"), Some("new")));
    assert_eq!(rig.kanban.get_card("ws", "c1").unwrap().updated_at, 5, "not an edit of the card");
    assert!(rig.follow().is_empty());
}

#[test]
fn a_conversation_claude_has_not_written_yet_is_not_followed() {
    let rig = Rig::new();
    rig.is_in("empty");
    assert!(rig.follow().is_empty());
    assert_eq!((rig.saved().as_deref(), rig.running().as_deref()), (Some("old"), Some("old")), "`--resume` would find nothing there");
}

#[test]
fn a_builder_started_without_an_id_takes_the_one_it_is_in() {
    let rig = Rig::new();
    rig.kanban.with_card("ws", "c1", |c| { c.builder.as_mut().unwrap().claude_session_id = None; Ok(()) }).unwrap();
    rig.is_in("old");
    assert_eq!(rig.follow(), ["ws"]);
    assert_eq!(rig.saved().as_deref(), Some("old"));
}

#[test]
fn a_card_that_records_another_session_is_left_alone() {
    let rig = Rig::new();
    rig.kanban.with_card("ws", "c1", |c| { c.builder.as_mut().unwrap().pty_id = Some("pty-newer".into()); Ok(()) }).unwrap();
    rig.write("projects/-w-c1/new.jsonl", json!({"type": "user"}));
    rig.is_in("new");
    assert!(rig.follow().is_empty());
    assert_eq!((rig.saved().as_deref(), rig.running().as_deref()), (Some("old"), Some("old")));
}

#[test]
fn a_limit_in_the_conversation_it_went_on_in_is_seen() {
    let rig = Rig::new();
    let transcript = rig.claude.path().join("projects/-w-c1/new.jsonl");
    rig.write("projects/-w-c1/new.jsonl", json!({"type": "assistant", "isApiErrorMessage": true, "uuid": "e1",
        "timestamp": "2026-12-03T10:00:00.000Z", "message": {"role": "assistant",
        "content": [{"type": "text", "text": "You've hit your limit \u{b7} resets 3pm"}]}}));
    rig.is_in("new");
    // The old one was read already: what it said is dropped with it.
    rig.registry.read_limit_from("c1", 7);
    rig.follow();
    assert_eq!(rig.registry.limit_read_for_test("c1"), (None, Some(7)), "read again, from the same start");
    rig.registry.found_transcript_for_test("c1", transcript);
    let blocks = rig.registry.session_blocks();
    assert_eq!(blocks.iter().map(|b| (b.kind, b.resets_at.as_deref())).collect::<Vec<_>>(), [(SessionBlockKind::UsageLimit, Some("3pm"))]);
}

#[test]
fn a_session_is_looked_at_now_and_then_and_at_once_when_it_is_named() {
    let rig = Rig::new();
    assert_eq!(rig.registry.live_claude(None, LOOK_EVERY).len(), 1);
    assert!(rig.registry.live_claude(None, LOOK_EVERY).is_empty());
    assert_eq!(rig.registry.live_claude(Some("c1"), LOOK_EVERY).len(), 1);
    rig.registry.insert_for_test("c2", "pty-x", "codex");
    assert_eq!(rig.registry.live_claude(None, NOW).len(), 1, "only Claude writes that file");
}

/// The three moments it is read, in the source: the app's own state can't
/// be made here.
#[test]
fn it_is_read_while_it_runs_and_before_it_is_ended() {
    let builder = include_str!("builder.rs");
    let close = &builder[builder.find("pub fn close(").unwrap()..];
    assert!(close.find("builder_conversation::follow(").unwrap() < close.find("end_session(").unwrap());
    let commands = include_str!("commands.rs");
    let blocks = &commands[commands.find("pub fn builder_session_blocks(").unwrap()..];
    assert!(blocks.find("builder_conversation::follow(").unwrap() < blocks.find("registry.session_blocks()").unwrap());
    let quit = include_str!("lib.rs");
    let quit = &quit[quit.find("fn run_exit_cleanup(").unwrap()..];
    assert!(quit.find("builder_conversation::follow_at_quit(").unwrap() < quit.find("kill_all").unwrap());
}

/// As a card's own Builder: the build follows, the card stays as it was, and
/// a picked build brings the conversation it is in to the card.
#[test]
fn a_build_of_build_with_both_follows_its_conversation_too() {
    let rig = Rig::new();
    let key = crate::build_both::lane_key("c1", crate::build_both::LANE_A);
    rig.kanban
        .with_card("ws", "c1", |c| {
            c.builder = None;
            let mut bb = crate::build_both::new_record("/w/c1", "a", "/w/c1-b", "b", false, 1, None);
            let lane = bb.lane_mut(crate::build_both::LANE_A).unwrap();
            lane.pty_id = Some(format!("pty-{key}"));
            lane.claude_session_id = Some("old".into());
            c.build_both = Some(bb);
            Ok(())
        })
        .unwrap();
    rig.registry.forget("c1");
    rig.registry.insert_claude_for_test(&key, "old", None);
    rig.write("projects/-w-c1/new.jsonl", json!({"type": "user"}));
    rig.is_in("new");
    assert_eq!(rig.follow(), ["ws"]);
    let lane = rig.kanban.get_card("ws", "c1").unwrap().build_both.unwrap().lane(crate::build_both::LANE_A).unwrap().clone();
    assert_eq!(lane.claude_session_id.as_deref(), Some("new"));
    assert_eq!(rig.registry.session_facts(&key).unwrap().2.as_deref(), Some("new"));
    // Read before the pick writes the card, and before a stop ends it.
    let source = include_str!("build_both.rs");
    let pick = &source[source.find("pub fn pick_locked(").unwrap()..];
    assert!(pick.find("builder_conversation::follow(").unwrap() < pick.find("apply_pick(c").unwrap());
    let stop = &source[source.find("pub fn stop_lane(").unwrap()..];
    assert!(stop.find("builder_conversation::follow(").unwrap() < stop.find("end_session(").unwrap());
}
