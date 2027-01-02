//! Terminals block P1: the sessions record. Tier 2 (a file without the
//! later fields loads; unknown keys survive; a newer file is never written
//! over; an unparseable one is left alone) and the rules around it.

use super::terminal_sessions::*;
use serde_json::json;

/// The live links are one process-wide map: the tests that use them run one
/// at a time.
fn serial() -> parking_lot::MutexGuard<'static, ()> {
    // Shared with Compare's tests, which link tiles too.
    serial_for_tests()
}

fn row(id: &str, started_at: i64) -> SessionRow {
    SessionRow {
        id: id.into(),
        pty_id: None,
        kind: SessionKind::Claude,
        cwd: "/p".into(),
        cli_session_id: None,
        started_at,
        ended_at: None,
        title: None,
        title_source: None,
        resumed_from: None,
        passed_name: None,
        awaiting_name: false,
        open_at_quit: None,
        account: None,
        paused: None,
        moved_to: None,
        team_name: None,
        extra: Default::default(),
    }
}

#[test]
fn a_file_without_the_later_fields_loads_and_unknown_keys_survive() {
    let dir = tempfile::tempdir().unwrap();
    let path = path_for(dir.path(), "ws");
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    // A v0 shape: no version, a row with only the required keys, plus keys a
    // newer Plyloft might add.
    std::fs::write(
        &path,
        serde_json::to_vec(&json!({
            "sessions": [{ "id": "r1", "kind": "codex", "cwd": "/p", "startedAt": 5, "futureKey": [1, 2] }],
            "futureTop": "x"
        }))
        .unwrap(),
    )
    .unwrap();
    let loaded = load(&path);
    assert!(loaded.writable);
    assert_eq!(loaded.file.version, VERSION);
    let r = &loaded.file.sessions[0];
    assert_eq!(r.kind, SessionKind::Codex);
    assert_eq!(r.ended_at, None);
    assert_eq!(r.title_source, None);
    assert!(!r.awaiting_name);
    assert!(serde_json::to_value(r).unwrap().get("awaitingName").is_none());
    assert_eq!(r.passed_name, None, "Reviewer round 2's field defaults");
    assert_eq!(r.moved_to, None);
    assert!(serde_json::to_value(r).unwrap().get("movedTo").is_none());
    assert_eq!(r.open_at_quit, None, "QoL 1.168's field defaults");
    // Round trip keeps the unknown keys.
    let back = serde_json::to_value(&loaded.file).unwrap();
    assert_eq!(back["futureTop"], "x");
    assert_eq!(back["sessions"][0]["futureKey"], json!([1, 2]));
}

#[test]
fn a_newer_plyloft_s_file_is_not_written_over_and_an_unparseable_one_is_set_aside() {
    let _serial = serial();
    let dir = tempfile::tempdir().unwrap();
    let newer = path_for(dir.path(), "a");
    std::fs::create_dir_all(newer.parent().unwrap()).unwrap();
    std::fs::write(&newer, br#"{"version": 99, "sessions": []}"#).unwrap();
    assert!(!load(&newer).writable);
    assert!(record_start(dir.path(), "a", "pty-a", SessionKind::Claude, "/p", None).is_err());
    assert_eq!(std::fs::read_to_string(&newer).unwrap(), r#"{"version": 99, "sessions": []}"#);

    // Challenger round 1: one that doesn't parse is set aside at the next
    // write, and the record starts again (never stuck).
    let broken = path_for(dir.path(), "b");
    std::fs::create_dir_all(broken.parent().unwrap()).unwrap();
    std::fs::write(&broken, b"{ not json").unwrap();
    let loaded = load(&broken);
    assert!(loaded.unreadable && !loaded.writable);
    let id = record_start(dir.path(), "b", "pty-b", SessionKind::Claude, "/p", None).unwrap();
    assert_eq!(load(&broken).file.sessions.iter().map(|r| r.id.clone()).collect::<Vec<_>>(), [id]);
    let aside: Vec<Vec<u8>> = std::fs::read_dir(broken.parent().unwrap())
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.file_name().unwrap().to_string_lossy().starts_with("terminal_sessions.json.unreadable-"))
        .map(|p| std::fs::read(p).unwrap())
        .collect();
    assert_eq!(aside, [b"{ not json".to_vec()]);
    record_end("pty-b");
}

#[test]
fn rows_older_than_the_window_go_and_at_most_max_rows_stay() {
    let day = 24 * 60 * 60 * 1000;
    let now = 100 * day;
    let mut rows = vec![row("old", now - 29 * day), row("in", now - 27 * day)];
    prune(&mut rows, now, &Default::default());
    assert_eq!(rows.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["in"]);
    // A tile still running keeps its row, however long it has run.
    let mut rows = vec![row("running", now - 40 * day), row("ended-long-ago", now - 40 * day)];
    rows[1].ended_at = Some(now - 39 * day);
    let live: std::collections::HashSet<String> = ["running".to_string(), "ended-long-ago".to_string()].into();
    prune(&mut rows, now, &live);
    assert_eq!(rows.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["running"]);
    let mut many: Vec<SessionRow> = (0..MAX_ROWS + 3).map(|i| row(&i.to_string(), now - i as i64)).collect();
    prune(&mut many, now, &Default::default());
    assert_eq!(many.len(), MAX_ROWS);
    assert!(many.iter().all(|r| r.id.parse::<usize>().unwrap() < MAX_ROWS), "the newest are kept");
    // 1.174.0 E9 round 1: kept by last use — started long ago, ended (or
    // open at quit) within the window — not by start.
    let mut rows = vec![row("used", now - 40 * day), row("quit", now - 40 * day), row("stale", now - 40 * day)];
    rows[0].ended_at = Some(now - 2 * day);
    rows[1].open_at_quit = Some(now - day);
    rows[2].ended_at = Some(now - 35 * day);
    prune(&mut rows, now, &Default::default());
    assert_eq!(rows.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["used", "quit"]);
    assert_eq!(last_used_at(&rows[0]), now - 2 * day);
}

#[test]
fn a_title_is_one_short_line_and_a_member_s_name_is_never_replaced() {
    assert_eq!(clean_title("  Fix   the\nlogin  "), Some("Fix the login".into()));
    assert_eq!(clean_title("   "), None);
    let long = "a".repeat(100);
    let cut = clean_title(&long).unwrap();
    assert_eq!(cut.chars().count(), TITLE_MAX);
    assert!(cut.ends_with('…'));

    let mut r = row("r", 1);
    assert!(set_title(&mut r, "first words", TitleSource::FirstMessage));
    assert!(set_title(&mut r, "Claude's title", TitleSource::Cli), "the CLI's title wins over the first message");
    assert!(!set_title(&mut r, "other first words", TitleSource::FirstMessage));
    assert!(set_title(&mut r, "My name", TitleSource::User));
    assert!(!set_title(&mut r, "Claude's new title", TitleSource::Cli), "never over the member's");
    assert_eq!(r.title.as_deref(), Some("My name"));
    assert!(set_title(&mut r, "Renamed again", TitleSource::User));
}

#[test]
fn a_claude_tile_gets_a_session_id_unless_its_args_name_a_conversation() {
    let (args, id) = claude_args_with_session(vec!["--settings".into(), "{}".into()]);
    let id = id.unwrap();
    assert_eq!(&args[2..], ["--session-id".to_string(), id.clone()]);
    assert!(uuid::Uuid::parse_str(&id).is_ok());

    let (args, id) = claude_args_with_session(vec!["--resume".into(), "abc".into()]);
    assert_eq!(args, ["--resume", "abc"]);
    assert_eq!(id.as_deref(), Some("abc"));
    let (_, id) = claude_args_with_session(vec!["--session-id=xyz".into()]);
    assert_eq!(id.as_deref(), Some("xyz"));
    let (args, id) = claude_args_with_session(vec!["--continue".into()]);
    assert_eq!(args, ["--continue"]);
    assert_eq!(id, None, "--continue picks a conversation Plyloft can't name at spawn");
}

#[test]
fn a_tile_s_row_is_recorded_at_start_ended_at_exit_and_listed_newest_first() {
    let _serial = serial();
    reset_for_tests();
    let dir = tempfile::tempdir().unwrap();
    let a = record_start(dir.path(), "ws", "pty-1", SessionKind::Claude, "/p", Some("s-1".into())).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(5));
    let b = record_start(dir.path(), "ws", "pty-2", SessionKind::Codex, "/p", None).unwrap();
    let listed = list(dir.path(), "ws");
    assert_eq!(listed.iter().map(|s| s.row.id.clone()).collect::<Vec<_>>(), [b.clone(), a.clone()]);
    assert!(listed.iter().all(|s| s.live));
    record_end("pty-1");
    let listed = list(dir.path(), "ws");
    let ended = listed.iter().find(|s| s.row.id == a).unwrap();
    assert!(!ended.live);
    assert!(ended.row.ended_at.is_some());
    assert_eq!(ended.row.pty_id, None);
    assert_eq!(ended.row.cli_session_id.as_deref(), Some("s-1"));
    // An unknown PTY (a shell, a card's Builder) changes nothing.
    record_end("pty-unknown");
    // The file is the whole record, written atomically (no temp left).
    let parent = path_for(dir.path(), "ws").parent().unwrap().to_path_buf();
    let names: Vec<String> = std::fs::read_dir(parent).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
    assert_eq!(names, [FILE_NAME.to_string()]);
    // Another workspace's file is its own.
    assert!(list(dir.path(), "other").is_empty());
    reset_for_tests();
}

// ── P2: titles from the CLI's own files ──────────────────────────────────

use crate::session_titles::{from_first_message, read_claude, read_codex};

fn write(path: &std::path::Path, lines: &[serde_json::Value]) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    let text: Vec<String> = lines.iter().map(|l| l.to_string()).collect();
    std::fs::write(path, text.join("\n") + "\n").unwrap();
}

#[test]
fn a_first_message_makes_a_short_title_without_fillers() {
    assert_eq!(from_first_message("can you fix the login that breaks on Safari? It started today."), Some("Fix the login that breaks on Safari".into()));
    assert_eq!(from_first_message("Puoi sistemare il login che si rompe su Safari?"), Some("Sistemare il login che si rompe su Safari".into()));
    assert_eq!(from_first_message("please   add\na footer"), Some("Add a footer".into()));
    assert_eq!(from_first_message("   "), None);
}

#[test]
fn claude_s_transcript_gives_its_own_title_over_the_first_message_and_a_rename_over_both() {
    let dir = tempfile::tempdir().unwrap();
    let t = dir.path().join("t.jsonl");
    write(&t, &[
        json!({"type": "user", "isMeta": true, "message": {"role": "user", "content": "<command-name>/init</command-name>"}}),
        json!({"type": "user", "message": {"role": "user", "content": "<command-name>/model</command-name>"}}),
        json!({"type": "user", "message": {"role": "user", "content": "add dark mode to the settings page"}}),
        json!({"type": "assistant", "message": {"role": "assistant", "content": "ok"}}),
    ]);
    let f = read_claude(&t);
    assert_eq!(f.first_message.as_deref(), Some("add dark mode to the settings page"));
    assert_eq!(f.best(), Some(("Add dark mode to the settings page".into(), TitleSource::FirstMessage)));
    write(&t, &[
        json!({"type": "user", "message": {"role": "user", "content": "add dark mode"}}),
        json!({"type": "ai-title", "sessionId": "s", "aiTitle": "Dark mode for settings"}),
        json!({"type": "ai-title", "sessionId": "s", "aiTitle": "Dark mode for settings"}),
    ]);
    assert_eq!(read_claude(&t).best(), Some(("Dark mode for settings".into(), TitleSource::Cli)));
    write(&t, &[
        json!({"type": "ai-title", "sessionId": "s", "aiTitle": "Dark mode"}),
        json!({"type": "custom-title", "sessionId": "s", "customTitle": "Theme work"}),
    ]);
    assert_eq!(read_claude(&t).best(), Some(("Theme work".into(), TitleSource::User)));
}

#[test]
fn a_huge_transcript_is_read_at_its_head_and_tail_only() {
    let dir = tempfile::tempdir().unwrap();
    let t = dir.path().join("big.jsonl");
    let mut text = json!({"type": "user", "message": {"role": "user", "content": "refactor the parser"}}).to_string() + "\n";
    let filler = json!({"type": "assistant", "message": {"role": "assistant", "content": "x".repeat(1000)}}).to_string() + "\n";
    for _ in 0..400 {
        text.push_str(&filler);
    }
    text.push_str(&(json!({"type": "ai-title", "sessionId": "s", "aiTitle": "Parser refactor"}).to_string() + "\n"));
    std::fs::write(&t, text).unwrap();
    assert!(std::fs::metadata(&t).unwrap().len() > 3 * crate::session_titles::SCAN_BYTES);
    let f = read_claude(&t);
    assert_eq!(f.first_message.as_deref(), Some("refactor the parser"));
    assert_eq!(f.cli.as_deref(), Some("Parser refactor"), "the latest title is in the tail");
}

#[test]
fn codex_s_first_message_is_the_one_after_its_own_context_and_a_rename_wins() {
    let dir = tempfile::tempdir().unwrap();
    let r = dir.path().join("rollout.jsonl");
    write(&r, &[
        json!({"type": "session_meta", "payload": {"id": "c1", "cwd": "/p", "source": "cli"}}),
        json!({"type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "<environment_context>…</environment_context>"}]}}),
        json!({"type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "write tests for the cache"}]}}),
    ]);
    assert_eq!(read_codex(&r, None, "c1").best(), Some(("Write tests for the cache".into(), TitleSource::FirstMessage)));
    // P2 walk: Codex 0.163's own preamble (~75 KB) comes before the member's
    // message, past the 64 KB a Claude transcript's head is.
    let long = dir.path().join("long.jsonl");
    let preamble = "x".repeat(40 * 1024);
    write(&long, &[
        json!({"type": "session_meta", "payload": {"id": "c2", "cwd": "/p", "source": "cli", "base_instructions": preamble}}),
        json!({"type": "response_item", "payload": {"type": "message", "role": "developer", "content": [{"type": "input_text", "text": preamble}]}}),
        json!({"type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "say hi"}]}}),
    ]);
    assert!(std::fs::metadata(&long).unwrap().len() > crate::session_titles::SCAN_BYTES);
    assert_eq!(read_codex(&long, None, "c2").best(), Some(("Say hi".into(), TitleSource::FirstMessage)));
    let index = dir.path().join("session_index.jsonl");
    write(&index, &[json!({"id": "other", "thread_name": "x"}), json!({"id": "c1", "thread_name": "Cache tests"})]);
    assert_eq!(read_codex(&r, Some(&index), "c1").best(), Some(("Cache tests".into(), TitleSource::User)));
}

/// Walk of 2026-12-25: a chat that got Plyloft's message for Connect was
/// named after it ("I allow this chat to take tasks from my or…").
const TASKS_MESSAGE: &str = "I allow this chat to take tasks from my orchestrator in Plyloft. Use ply_connect peers once. \
    If a call fails in any other way or is interrupted, or a task was withdrawn, stop and tell me.";

/// Walk of 2026-12-25: Codex 0.180.0 names a conversation after its first
/// message by itself, in the same file a `/rename` goes to.
#[test]
fn codexs_own_name_from_a_plyloft_message_is_no_rename() {
    let dir = tempfile::tempdir().unwrap();
    let r = dir.path().join("rollout.jsonl");
    write(&r, &[json!({"type": "session_meta", "payload": {"id": "c1", "cwd": "/p", "source": "cli"}})]);
    let index = dir.path().join("session_index.jsonl");
    let named = |name: &str| {
        write(&index, &[json!({"id": "c1", "thread_name": name})]);
        read_codex(&r, Some(&index), "c1").best()
    };
    assert_eq!(named("I allow this chat to take tasks from my orchestrator in Ply…"), None);
    assert_eq!(named("You are the orchestrator of my chats in Plyloft. Only I g…"), None);
    for own in ["I allow", "I allow this chat to take tasks from my team", "Use ply_connect…"] {
        assert_eq!(named(own), Some((own.into(), TitleSource::User)));
    }
}

#[test]
fn a_message_plyloft_wrote_names_no_codex_chat() {
    let dir = tempfile::tempdir().unwrap();
    let r = dir.path().join("rollout.jsonl");
    let said = |text: &str| json!({"type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": text}]}});
    write(&r, &[said("<environment_context>…</environment_context>"), said(TASKS_MESSAGE)]);
    let f = read_codex(&r, None, "c1");
    assert_eq!(f.best(), None, "the tile keeps the name it has");
    // Still a conversation: Resume lists it, under its first words.
    assert_eq!(listable(&f).map(|t| t.1), Some(TitleSource::FirstMessage));
    write(&r, &[said(TASKS_MESSAGE), said("write tests for the cache")]);
    assert_eq!(read_codex(&r, None, "c1").best(), Some(("Write tests for the cache".into(), TitleSource::FirstMessage)));
    // The person's own words after it, in the same message.
    write(&r, &[said(&format!("{TASKS_MESSAGE} Start with the footer."))]);
    assert_eq!(read_codex(&r, None, "c1").best(), Some(("Start with the footer".into(), TitleSource::FirstMessage)));
    // Words about it are the person's.
    write(&r, &[said("I allow this chat to take tasks from my orchestrator in Plyloft. Is that right?")]);
    assert!(read_codex(&r, None, "c1").best().is_some());
}

/// 2026-12-30: every Codex chat of a team in a project with an AGENTS.md was
/// named "# AGENTS": Codex passes that file on as a user message.
#[test]
fn the_project_s_agents_md_names_no_codex_chat() {
    let dir = tempfile::tempdir().unwrap();
    let r = dir.path().join("rollout.jsonl");
    let said = |text: &str| json!({"type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": text}]}});
    let agents = said("# AGENTS.md instructions for /p/app\n\n<INSTRUCTIONS>\nBe brief.\n</INSTRUCTIONS>");
    write(&r, &[agents.clone(), said("<environment_context>…</environment_context>"), said("write tests for the cache")]);
    assert_eq!(read_codex(&r, None, "c1").best(), Some(("Write tests for the cache".into(), TitleSource::FirstMessage)));
    // A team's chat: only Plyloft's message. The tile keeps its own name.
    write(&r, &[agents.clone(), said(TASKS_MESSAGE)]);
    let f = read_codex(&r, None, "c1");
    assert_eq!(f.best(), None);
    assert!(listable(&f).unwrap().0.starts_with("I allow this chat"), "Resume still finds it");
    // Nothing typed yet: no conversation to list.
    write(&r, &[agents]);
    assert_eq!(listable(&read_codex(&r, None, "c1")), None);
    // Words about the file are the person's.
    for own in ["# AGENTS.md is out of date, fix it", "# AGENTS.md instructions are too long\nShorten them", "# AGENTS.md instructions for the team need a new section"] {
        write(&r, &[said(own)]);
        assert!(read_codex(&r, None, "c1").best().is_some(), "{own}");
    }
}

/// Those names were saved. They go as the file is read, and only they do.
#[test]
fn a_title_saved_from_agents_md_is_dropped() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(FILE_NAME);
    let row = |id: &str, title: &str, source: &str| json!({"id": id, "kind": "codex", "startedAt": 5, "cwd": "/p", "title": title, "titleSource": source});
    let file = json!({"version": 1, "sessions": [row("a", "# AGENTS", "first-message"), row("b", "# AGENTS", "user"), row("c", "Fix AGENTS", "first-message")]});
    std::fs::write(&path, file.to_string()).unwrap();
    let loaded = load(&path);
    assert!(loaded.writable && !loaded.unreadable);
    let titles: Vec<_> = loaded.file.sessions.iter().map(|r| (r.title.as_deref(), r.title_source)).collect();
    assert_eq!(titles, [(None, None), (Some("# AGENTS"), Some(TitleSource::User)), (Some("Fix AGENTS"), Some(TitleSource::FirstMessage))]);
}

/// Claude Code 2.1.358 wraps a paste, and titles the chat after it by itself.
#[test]
fn a_message_plyloft_wrote_names_no_claude_chat() {
    let dir = tempfile::tempdir().unwrap();
    let t = dir.path().join("t.jsonl");
    let said = |text: String| json!({"type": "user", "message": {"role": "user", "content": text}});
    let pasted = format!("\n\n<pasted_content id=\"5e36\">\n{TASKS_MESSAGE}\n</pasted_content id=\"5e36\">\n");
    let title = json!({"type": "ai-title", "sessionId": "s", "aiTitle": "Listening for tasks"});
    write(&t, &[said(pasted.clone()), title.clone()]);
    assert_eq!(read_claude(&t).best(), None);
    write(&t, &[said(pasted.clone()), title.clone(), said("fix the footer".into())]);
    assert_eq!(read_claude(&t).best(), Some(("Fix the footer".into(), TitleSource::FirstMessage)));
    // With the person's request in it, Claude's title is about that too.
    write(&t, &[said(format!("{pasted} Then fix the footer.")), title.clone()]);
    assert_eq!(read_claude(&t).best(), Some(("Listening for tasks".into(), TitleSource::Cli)));
    // Any other paste is the person's.
    write(&t, &[said("<pasted_content id=\"1\">\nan error log\n</pasted_content id=\"1\">".into()), title]);
    assert_eq!(read_claude(&t).best(), Some(("Listening for tasks".into(), TitleSource::Cli)));
}

#[test]
fn the_messages_plyloft_wrote_are_the_ones_connect_copies() {
    let app = [
        include_str!("../../src/lib/connectTeam.ts"),
        include_str!("../../src/lib/connectWaking.ts"),
        include_str!("../../src/lib/connectListening.ts"),
        include_str!("../../src/lib/teamRunWords.ts"),
        include_str!("../../src/components/connect/Panel.tsx"),
    ];
    for (opens, ends) in crate::session_titles::PLYLOFT_MESSAGES {
        // The same file holds the whole message: its opening, then its ending.
        assert!(app.iter().any(|f| f.find(opens).is_some_and(|i| f[i..].contains(ends))), "{opens}");
    }
    // A run's messages are found by the same openings and endings.
    let run = include_str!("../../src/lib/teamRunWords.ts");
    for i in [0, 1, 3] {
        let (opens, ends) = crate::session_titles::PLYLOFT_MESSAGES[i];
        assert!(run.contains(opens) && run.contains(ends), "{opens}");
    }
}

#[test]
fn a_live_claude_tile_takes_its_title_and_follows_a_clear_to_the_new_conversation() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let claude = tempfile::tempdir().unwrap();
    let homes = CliHomes { claude: Some(claude.path().to_path_buf()), codex: None };
    let row = record_start(config.path(), "ws", "pty-c", SessionKind::Claude, "/p", Some("s-old".into())).unwrap();
    write(&claude.path().join("projects/-p/s-old.jsonl"), &[json!({"type": "user", "message": {"role": "user", "content": "fix the footer"}})]);
    let v = refresh_title("pty-c", Some(4242), &homes).unwrap();
    assert_eq!((v.row_id.clone(), v.title.as_deref()), (row.clone(), Some("Fix the footer")));
    // /clear: Claude's per-process file names another conversation.
    write(&claude.path().join("sessions/4242.json"), &[json!({"pid": 4242, "sessionId": "s-new"})]);
    write(&claude.path().join("projects/-p/s-new.jsonl"), &[json!({"type": "ai-title", "sessionId": "s-new", "aiTitle": "Header spacing"})]);
    let v = refresh_title("pty-c", Some(4242), &homes).unwrap();
    assert_ne!(v.row_id, row, "a new row for the new conversation");
    // Challenger round 2: its own title or first words are not a name of its
    // own — the member's name is passed on to it.
    assert!(v.followed && !v.conversation_named);
    assert_eq!(v.title.as_deref(), Some("Header spacing"));
    let rows = list(config.path(), "ws");
    let old = rows.iter().find(|r| r.row.id == row).unwrap();
    assert!(old.row.ended_at.is_some() && !old.live, "the old conversation ends, kept for Resume");
    assert_eq!(old.row.title.as_deref(), Some("Fix the footer"));
    // The member's own name: kept over the CLI's.
    rename("pty-c", "My header work").unwrap();
    name_passed("pty-c", "My header work").unwrap();
    let v = refresh_title("pty-c", Some(4242), &homes).unwrap();
    assert_eq!((v.title.as_deref(), v.title_source), (Some("My header work"), Some(TitleSource::User)));
    // Another /clear, into a conversation that already holds the name
    // Plyloft passed: still not a name of its own.
    write(&claude.path().join("sessions/4242.json"), &[json!({"pid": 4242, "sessionId": "s-third"})]);
    write(&claude.path().join("projects/-p/s-third.jsonl"), &[
        json!({"type": "user", "message": {"role": "user", "content": "go on"}}),
        json!({"type": "custom-title", "sessionId": "s-third", "customTitle": "My header work"}),
    ]);
    let v = refresh_title("pty-c", Some(4242), &homes).unwrap();
    assert!(v.followed && !v.conversation_named);
    // /resume inside Claude into a conversation with its own name: named, left alone.
    write(&claude.path().join("sessions/4242.json"), &[json!({"pid": 4242, "sessionId": "s-named"})]);
    write(&claude.path().join("projects/-p/s-named.jsonl"), &[json!({"type": "custom-title", "sessionId": "s-named", "customTitle": "Release notes"})]);
    let v = refresh_title("pty-c", Some(4242), &homes).unwrap();
    assert!(v.followed && v.conversation_named);
    reset_for_tests();
}

fn codex_turn(home: &std::path::Path, id: &str, cwd: &str, started_ms: i64, text: &str) {
    let ts = chrono::DateTime::from_timestamp_millis(started_ms).unwrap().to_rfc3339();
    write(&home.join(format!("sessions/2026/10/21/rollout-x-{id}.jsonl")), &[
        json!({"type": "session_meta", "payload": {"id": id, "cwd": cwd, "source": "cli", "timestamp": ts}}),
        json!({"type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "<environment_context/>"}]}}),
        json!({"type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": text}]}}),
    ]);
}

fn started_of(config: &std::path::Path, row: &str) -> i64 {
    list(config, "ws").into_iter().find(|s| s.row.id == row).unwrap().row.started_at
}

#[test]
fn a_codex_tile_takes_a_session_only_when_no_other_tile_could_own_it() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let codex = tempfile::tempdir().unwrap();
    let homes = CliHomes { claude: None, codex: Some(codex.path().to_path_buf()) };
    let folder = tempfile::tempdir().unwrap();
    let cwd = folder.path().to_string_lossy().to_string();
    let a = record_start(config.path(), "ws", "pty-1", SessionKind::Codex, &cwd, None).unwrap();
    // A `codex` the member ran elsewhere in this folder before the tile: never its.
    codex_turn(codex.path(), "outside", &cwd, started_of(config.path(), &a) - 5_000, "outside work");
    assert_eq!(refresh_title("pty-1", None, &homes).unwrap().title, None);
    std::thread::sleep(std::time::Duration::from_millis(5));
    let b = record_start(config.path(), "ws", "pty-2", SessionKind::Codex, &cwd, None).unwrap();
    let (ta, tb) = (started_of(config.path(), &a), started_of(config.path(), &b));
    // The later tile speaks first: its session could be either tile's, so
    // neither takes it.
    codex_turn(codex.path(), "b-first", &cwd, tb + 1_000, "second tile's work");
    assert_eq!(refresh_title("pty-1", None, &homes).unwrap().title, None, "never the other tile's");
    assert_eq!(refresh_title("pty-2", None, &homes).unwrap().title, None, "an earlier tile could own it");
    // A session started between the two tiles' starts is only the first's.
    codex_turn(codex.path(), "a-own", &cwd, ta + (tb - ta) / 2, "first tile's work");
    assert!(tb > ta + 1);
    let one = refresh_title("pty-1", None, &homes).unwrap();
    assert_eq!((one.title.as_deref(), one.cli_session_id.as_deref()), (Some("First tile's work"), Some("a-own")));
    // Now the second is the only one waiting: what is left after its start is its.
    let two = refresh_title("pty-2", None, &homes).unwrap();
    assert_eq!((two.title.as_deref(), two.cli_session_id.as_deref()), (Some("Second tile's work"), Some("b-first")));
    reset_for_tests();
}

#[test]
fn a_claude_tile_started_without_an_id_takes_the_one_it_is_in() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let claude = tempfile::tempdir().unwrap();
    let homes = CliHomes { claude: Some(claude.path().to_path_buf()), codex: None };
    // `claude --continue`: no id at spawn.
    let row = record_start(config.path(), "ws", "pty-c", SessionKind::Claude, "/p", None).unwrap();
    write(&claude.path().join("sessions/77.json"), &[json!({"pid": 77, "sessionId": "s-cont"})]);
    write(&claude.path().join("projects/-p/s-cont.jsonl"), &[json!({"type": "ai-title", "sessionId": "s-cont", "aiTitle": "Earlier work"})]);
    let v = refresh_title("pty-c", Some(77), &homes).unwrap();
    assert_eq!(v.row_id, row, "the same row, now with its conversation");
    assert!(!v.followed);
    assert_eq!((v.cli_session_id.as_deref(), v.title.as_deref()), (Some("s-cont"), Some("Earlier work")));
    reset_for_tests();
}

#[test]
fn use_the_automatic_name_drops_the_member_s_name_and_the_conversation_s_title_returns() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let claude = tempfile::tempdir().unwrap();
    let homes = CliHomes { claude: Some(claude.path().to_path_buf()), codex: None };
    record_start(config.path(), "ws", "pty-n", SessionKind::Claude, "/p", Some("s-n".into())).unwrap();
    write(&claude.path().join("projects/-p/s-n.jsonl"), &[json!({"type": "ai-title", "sessionId": "s-n", "aiTitle": "Parser fix"})]);
    rename("pty-n", "My name").unwrap();
    assert_eq!(list(config.path(), "ws")[0].row.passed_name, None, "not typed into the CLI yet");
    name_passed("pty-n", "My name").unwrap();
    assert_eq!(list(config.path(), "ws")[0].row.passed_name.as_deref(), Some("My name"));
    // Plyloft typed `/rename My name`: Claude keeps it as its own custom title.
    write(&claude.path().join("projects/-p/s-n.jsonl"), &[
        json!({"type": "ai-title", "sessionId": "s-n", "aiTitle": "Parser fix"}),
        json!({"type": "custom-title", "sessionId": "s-n", "customTitle": "My name"}),
    ]);
    assert_eq!(refresh_title("pty-n", None, &homes).unwrap().title.as_deref(), Some("My name"));
    let v = use_automatic_name("pty-n").unwrap().unwrap();
    assert_eq!((v.title, v.title_source), (None, None));
    // The name Plyloft passed is not the conversation's own: it stays gone.
    let v = refresh_title("pty-n", None, &homes).unwrap();
    assert_eq!((v.title.as_deref(), v.title_source), (Some("Parser fix"), Some(TitleSource::Cli)));
    assert!(!v.conversation_named);
    // A name given inside Claude afterwards is the member's again.
    write(&claude.path().join("projects/-p/s-n.jsonl"), &[
        json!({"type": "custom-title", "sessionId": "s-n", "customTitle": "My name"}),
        json!({"type": "custom-title", "sessionId": "s-n", "customTitle": "Typed in Claude"}),
    ]);
    let v = refresh_title("pty-n", None, &homes).unwrap();
    assert_eq!((v.title.as_deref(), v.title_source), (Some("Typed in Claude"), Some(TitleSource::User)));
    reset_for_tests();
}

// ── P4: Resume… lists the project's conversations ────────────────────────

fn claude_line(cwd: &str, text: &str) -> serde_json::Value {
    json!({"type": "user", "cwd": cwd, "sessionId": "s", "message": {"role": "user", "content": text}})
}

fn codex_rollout(home: &std::path::Path, id: &str, cwd: &str, source: &str, text: &str) {
    let now = chrono::Utc::now();
    let (ts, day) = (now.to_rfc3339(), now.format("%Y/%m/%d"));
    let stamp = now.format("%Y-%m-%dT%H-%M-%S");
    write(&home.join(format!("sessions/{day}/rollout-{stamp}-{id}.jsonl")), &[
        json!({"type": "session_meta", "payload": {"id": id, "cwd": cwd, "source": source, "timestamp": ts}}),
        json!({"type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "<environment_context/>"}]}}),
        json!({"type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": text}]}}),
    ]);
}

#[test]
fn claude_s_folder_key_turns_every_other_character_into_a_dash() {
    assert_eq!(claude_project_key("/Users/x/code/atelier/.atelier-worktrees/card-1"), "-Users-x-code-atelier--atelier-worktrees-card-1");
    assert_eq!(claude_project_key(r"C:\Users\me\app"), "C--Users-me-app");
}

#[test]
fn resume_lists_the_project_s_claude_and_codex_conversations_and_nothing_else() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let claude = tempfile::tempdir().unwrap();
    let codex = tempfile::tempdir().unwrap();
    let project = tempfile::tempdir().unwrap();
    let folder = crate::platform::canonicalize(project.path()).unwrap();
    let cwd = folder.to_string_lossy().to_string();
    let worktree = folder.join(".atelier-worktrees").join("card-1");
    std::fs::create_dir_all(&worktree).unwrap();
    let wt = worktree.to_string_lossy().to_string();
    let homes = CliHomes { claude: Some(claude.path().to_path_buf()), codex: Some(codex.path().to_path_buf()) };
    let dir = claude.path().join("projects").join(claude_project_key(&cwd));

    // Claude: one with its own title, one named by its first words, one empty
    // (only a command), a card's intake, and one from a folder sharing the key.
    write(&dir.join("c-titled.jsonl"), &[
        claude_line(&cwd, "add dark mode"),
        json!({"type": "ai-title", "sessionId": "c-titled", "aiTitle": "Dark mode"}),
    ]);
    write(&dir.join("c-words.jsonl"), &[claude_line(&cwd, "can you fix the footer?")]);
    write(&dir.join("c-empty.jsonl"), &[claude_line(&cwd, "<command-name>/clear</command-name>")]);
    write(&dir.join("c-intake.jsonl"), &[claude_line(&cwd, "Card title: Archive action\n\nNotes: …")]);
    write(&dir.join("c-elsewhere.jsonl"), &[claude_line("/somewhere/else", "not this project")]);
    // A card's Builder ran in its own folder: another key.
    write(&claude.path().join("projects").join(claude_project_key(&wt)).join("c-builder.jsonl"), &[claude_line(&wt, "build the card")]);
    // Too old: outside the window.
    let old = dir.join("c-old.jsonl");
    write(&old, &[claude_line(&cwd, "an old one")]);
    let month_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(40 * 24 * 3600);
    std::fs::File::options().write(true).open(&old).unwrap().set_modified(month_ago).unwrap();

    // Codex: the project's, an `exec` run there, another folder's, a card's.
    codex_rollout(codex.path(), "x-mine", &cwd, "cli", "write tests for the cache");
    codex_rollout(codex.path(), "x-exec", &cwd, "exec", "a headless review");
    codex_rollout(codex.path(), "x-other", "/somewhere/else", "cli", "elsewhere");
    codex_rollout(codex.path(), "x-card", &wt, "cli", "a card's Codex");

    let listed = conversations(config.path(), "ws", &folder, &homes);
    let mut ids: Vec<(SessionKind, String, Option<String>)> =
        listed.iter().map(|c| (c.kind, c.cli_session_id.clone(), c.title.clone())).collect();
    ids.sort_by(|a, b| a.1.cmp(&b.1));
    assert_eq!(
        ids,
        [
            (SessionKind::Claude, "c-titled".to_string(), Some("Dark mode".to_string())),
            (SessionKind::Claude, "c-words".to_string(), Some("Fix the footer".to_string())),
            (SessionKind::Codex, "x-mine".to_string(), Some("Write tests for the cache".to_string())),
        ]
    );
    assert!(listed.iter().all(|c| !c.live && c.updated_at > 0));
    assert!(listed.windows(2).all(|w| w[0].updated_at >= w[1].updated_at), "newest first");

    // A tile of this workspace runs one now, under the name the member gave
    // it: Resume… names it so, and says it is open.
    record_start(config.path(), "ws", "pty-live", SessionKind::Claude, &cwd, Some("c-words".into())).unwrap();
    rename("pty-live", "Footer work").unwrap();
    let listed = conversations(config.path(), "ws", &folder, &homes);
    let words = listed.iter().find(|c| c.cli_session_id == "c-words").unwrap();
    assert!(words.live);
    assert_eq!(words.live_pty_id.as_deref(), Some("pty-live"));
    assert_eq!((words.title.as_deref(), words.title_source), (Some("Footer work"), Some(TitleSource::User)));
    record_end("pty-live");
    let listed = conversations(config.path(), "ws", &folder, &homes);
    let words = listed.iter().find(|c| c.cli_session_id == "c-words").unwrap();
    assert!(!words.live, "ended: Resume opens it again");
    assert_eq!(words.title.as_deref(), Some("Footer work"), "still named as its tile was");
    reset_for_tests();
}

// 1.174.0 walk G3b: a conversation from one of the project's copies is the
// project's too, and says the copy's folder it resumes in — the copy on disk
// and one thrown away since (the record has it); a card's folder stays out.
#[test]
fn resume_lists_the_copies_conversations_with_their_folder() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let claude = tempfile::tempdir().unwrap();
    let codex = tempfile::tempdir().unwrap();
    let project = tempfile::tempdir().unwrap();
    let folder = crate::platform::canonicalize(project.path()).unwrap();
    let cwd = folder.to_string_lossy().to_string();
    let copy = folder.join(".plyloft-worktrees").join("copy-0a0b0c0d");
    std::fs::create_dir_all(&copy).unwrap();
    let copy_s = copy.to_string_lossy().to_string();
    let gone = folder.join(".plyloft-worktrees").join("copy-9z8y7x6w");
    let gone_s = gone.to_string_lossy().to_string();
    let card = folder.join(".plyloft-worktrees").join("card-1");
    std::fs::create_dir_all(&card).unwrap();
    let card_s = card.to_string_lossy().to_string();
    let homes = CliHomes { claude: Some(claude.path().to_path_buf()), codex: Some(codex.path().to_path_buf()) };
    let projects = claude.path().join("projects");
    write(&projects.join(claude_project_key(&cwd)).join("c-here.jsonl"), &[claude_line(&cwd, "fix the header")]);
    write(&projects.join(claude_project_key(&copy_s)).join("c-copy.jsonl"), &[claude_line(&copy_s, "try the new parser")]);
    write(&projects.join(claude_project_key(&gone_s)).join("c-gone.jsonl"), &[claude_line(&gone_s, "an old experiment")]);
    write(&projects.join(claude_project_key(&card_s)).join("c-card.jsonl"), &[claude_line(&card_s, "build the card")]);
    codex_rollout(codex.path(), "x-copy", &copy_s, "cli", "write the copy's tests");
    // The thrown-away copy is known from the record only.
    record_start(config.path(), "ws", "pty-gone", SessionKind::Claude, &gone_s, Some("c-gone".into())).unwrap();
    record_end("pty-gone");

    let listed = conversations(config.path(), "ws", &folder, &homes);
    let mut got: Vec<(String, Option<String>)> = listed.iter().map(|c| (c.cli_session_id.clone(), c.cwd.clone())).collect();
    got.sort();
    assert_eq!(
        got,
        [
            ("c-copy".to_string(), Some(copy_s.clone())),
            ("c-gone".to_string(), Some(gone_s.clone())),
            ("c-here".to_string(), None),
            ("x-copy".to_string(), Some(copy_s.clone())),
        ]
    );
    let v = serde_json::to_value(listed.iter().find(|c| c.cli_session_id == "c-here").unwrap()).unwrap();
    assert!(v.get("cwd").is_none(), "the project folder's own: no folder said");
    reset_for_tests();
}

// G3b review (1a): the read budget is shared and spent newest first across
// every folder — a project folder full of older transcripts never crowds a
// copy's newer conversation out.
#[test]
fn a_copy_s_newer_conversation_is_read_before_the_project_folder_s_older_ones() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let claude = tempfile::tempdir().unwrap();
    let project = tempfile::tempdir().unwrap();
    let folder = crate::platform::canonicalize(project.path()).unwrap();
    let cwd = folder.to_string_lossy().to_string();
    let copy = folder.join(".plyloft-worktrees").join("copy-0a0b0c0d");
    std::fs::create_dir_all(&copy).unwrap();
    let copy_s = copy.to_string_lossy().to_string();
    let homes = CliHomes { claude: Some(claude.path().to_path_buf()), codex: None };
    let projects = claude.path().join("projects");
    let here = projects.join(claude_project_key(&cwd));
    // More than the whole budget, none listable (only a command), all an
    // hour old.
    let hour_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
    for i in 0..(CONVERSATIONS_READ_MAX + 5) {
        let path = here.join(format!("c-old-{i}.jsonl"));
        write(&path, &[claude_line(&cwd, "<command-name>/clear</command-name>")]);
        std::fs::File::options().write(true).open(&path).unwrap().set_modified(hour_ago).unwrap();
    }
    write(&projects.join(claude_project_key(&copy_s)).join("c-copy.jsonl"), &[claude_line(&copy_s, "try the new parser")]);
    let listed = conversations(config.path(), "ws", &folder, &homes);
    let ids: Vec<(&str, Option<&str>)> = listed.iter().map(|c| (c.cli_session_id.as_str(), c.cwd.as_deref())).collect();
    assert_eq!(ids, [("c-copy", Some(copy_s.as_str()))]);
    reset_for_tests();
}

#[test]
fn a_resumed_conversation_continues_its_row_with_its_name_and_its_args_are_interactive() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let first = record_start(config.path(), "ws", "pty-1", SessionKind::Claude, "/p", Some("s-1".into())).unwrap();
    rename("pty-1", "Login fix").unwrap();
    record_end("pty-1");

    // Claude: `--resume <id>` (after the theme's --settings) is the id, and no
    // second --session-id is added.
    let (args, id) = claude_args_with_session(vec!["--settings".into(), "{}".into(), "--resume".into(), "s-1".into()]);
    assert_eq!(args, ["--settings", "{}", "--resume", "s-1"]);
    assert_eq!(id.as_deref(), Some("s-1"));
    assert!(crate::pty::refuse_print_mode("/usr/local/bin/claude", &args).is_ok(), "an interactive resume, never -p");
    let again = record_start(config.path(), "ws", "pty-2", SessionKind::Claude, "/p", id).unwrap();
    let rows = list(config.path(), "ws");
    let row = &rows.iter().find(|r| r.row.id == again).unwrap().row;
    assert_eq!(row.resumed_from.as_deref(), Some(first.as_str()));
    assert_eq!((row.title.as_deref(), row.title_source), (Some("Login fix"), Some(TitleSource::User)));

    // Codex: `codex [--no-daemon] resume <id>`.
    let args: Vec<String> = ["--no-daemon", "resume", "x-1", "-C", "/p"].map(String::from).to_vec();
    assert_eq!(codex_resumed_session(&args).as_deref(), Some("x-1"));
    assert_eq!(codex_resumed_session(&[]), None);
    assert!(crate::pty::refuse_print_mode("codex", &args).is_ok());
    // A conversation the record never had: no row to continue.
    let fresh = record_start(config.path(), "ws", "pty-3", SessionKind::Codex, "/p", Some("x-1".into())).unwrap();
    let rows = list(config.path(), "ws");
    assert_eq!(rows.iter().find(|r| r.row.id == fresh).unwrap().row.resumed_from, None);
    reset_for_tests();
}

// ── P5: History › Sessions ───────────────────────────────────────────────

#[test]
fn history_says_which_sessions_can_still_be_resumed_in_one_look_at_every_workspace() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let claude = tempfile::tempdir().unwrap();
    let codex = tempfile::tempdir().unwrap();
    let project = tempfile::tempdir().unwrap();
    let cwd = crate::platform::canonicalize(project.path()).unwrap().to_string_lossy().to_string();
    let homes = CliHomes { claude: Some(claude.path().to_path_buf()), codex: Some(codex.path().to_path_buf()) };
    let key = claude_project_key(&cwd);
    write(&claude.path().join(format!("projects/{key}/s-here.jsonl")), &[claude_line(&cwd, "kept")]);
    // Under another folder's key: `claude --resume` from this folder can't find it.
    write(&claude.path().join("projects/-elsewhere/s-elsewhere.jsonl"), &[claude_line("/elsewhere", "kept")]);
    codex_rollout(codex.path(), "x-here", &cwd, "cli", "kept");
    for (pty, kind, id, dir) in [
        ("p1", SessionKind::Claude, Some("s-here"), cwd.as_str()),
        ("p2", SessionKind::Claude, Some("s-gone"), cwd.as_str()),
        ("p3", SessionKind::Codex, Some("x-here"), cwd.as_str()),
        ("p4", SessionKind::Codex, None, cwd.as_str()),
        ("p5", SessionKind::Claude, Some("s-elsewhere"), cwd.as_str()),
        ("p6", SessionKind::Claude, Some("s-here"), "/no/such/folder"),
    ] {
        record_start(config.path(), "ws", pty, kind, dir, id.map(str::to_string)).unwrap();
    }
    record_start(config.path(), "ws2", "q1", SessionKind::Codex, &cwd, Some("x-here".into())).unwrap();
    record_end("p1");
    let all = history_all(config.path(), &["ws".to_string(), "ws2".to_string(), "missing".to_string()], &homes);
    assert!(all.unreadable.is_empty());
    let rows = &all.sessions;
    assert_eq!(rows.len(), 7);
    assert!(rows.windows(2).all(|w| w[0].session.row.started_at >= w[1].session.row.started_at), "newest first");
    let by = |pty: &str| {
        rows.iter()
            .find(|r| r.session.row.pty_id.as_deref() == Some(pty) || (pty == "p1" && r.session.row.pty_id.is_none()))
            .unwrap()
    };
    assert!(by("p1").resumable && !by("p1").session.live);
    assert_eq!(by("p2").gone, Some(Gone::Conversation));
    assert!(by("p3").resumable);
    assert!(!by("p4").resumable && by("p4").gone.is_none(), "no conversation yet");
    assert_eq!(by("p5").gone, Some(Gone::Conversation), "only where the CLI would look");
    assert_eq!(by("p6").gone, Some(Gone::Folder));
    assert_eq!(by("q1").workspace_id, "ws2");
    // 1.174.0 E9 round 1: the found transcript's last write, one stat; none
    // when it is gone or there is no conversation yet.
    assert!(by("p1").last_write_at.is_some());
    assert!(by("p3").last_write_at.is_some());
    assert_eq!(by("p2").last_write_at, None);
    assert_eq!(by("p4").last_write_at, None);
    assert_eq!(by("p6").last_write_at, None);
    // No title stored (recorded before one was found): the CLI's, as Resume… shows it.
    assert_eq!(by("p3").session.row.title.as_deref(), Some("Kept"));
    assert_eq!(by("p2").session.row.title, None, "its file is gone: nothing to read");
    // The serialized row is flat: the record's fields, its workspace, live and resumable.
    let v = serde_json::to_value(&rows[0]).unwrap();
    assert!(["startedAt", "live", "resumable", "workspaceId"].iter().all(|k| v.get(*k).is_some()));
    reset_for_tests();
}

#[test]
fn resume_shows_a_tile_that_runs_it_and_refuses_a_gone_folder_a_gone_file_or_one_open_elsewhere() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let claude = tempfile::tempdir().unwrap();
    let project = tempfile::tempdir().unwrap();
    let folder = crate::platform::canonicalize(project.path()).unwrap();
    let cwd = folder.to_string_lossy().to_string();
    let homes = CliHomes { claude: Some(claude.path().to_path_buf()), codex: None };
    let key = claude_project_key(&cwd);
    for id in ["s-ok", "s-tile", "s-open"] {
        write(&claude.path().join(format!("projects/{key}/{id}.jsonl")), &[claude_line(&cwd, "x")]);
    }
    let check = |id: &str, dir: &std::path::Path| resume_check(&homes, SessionKind::Claude, id, dir, None);
    assert_eq!(check("s-ok", &folder), ResumeCheck::Ready);
    assert_eq!(check("s-missing", &folder), ResumeCheck::ConversationGone);
    assert_eq!(check("s-ok", std::path::Path::new("/no/such/folder")), ResumeCheck::FolderGone);
    // A tile of another workspace runs it: that one is shown.
    record_start(config.path(), "other-ws", "pty-o", SessionKind::Claude, &cwd, Some("s-tile".into())).unwrap();
    assert_eq!(check("s-tile", &folder), ResumeCheck::InTile { workspace_id: "other-ws".into(), pty_id: "pty-o".into() });
    // A Claude outside Plyloft is in it (this test's own pid: alive).
    let me = std::process::id();
    // In another folder: not this conversation's process (a stale file).
    write(&claude.path().join(format!("sessions/{me}.json")), &[json!({"pid": me, "sessionId": "s-open", "cwd": "/elsewhere"})]);
    assert_eq!(check("s-open", &folder), ResumeCheck::Ready);
    write(&claude.path().join(format!("sessions/{me}.json")), &[json!({"pid": me, "sessionId": "s-open", "cwd": cwd})]);
    assert_eq!(check("s-open", &folder), ResumeCheck::Elsewhere);
    // A missing folder or file outranks it: "Open it anyway" is never offered there.
    write(&claude.path().join("sessions/1.json"), &[json!({"pid": me, "sessionId": "s-nofile", "cwd": cwd})]);
    assert_eq!(check("s-nofile", &folder), ResumeCheck::ConversationGone);
    assert_eq!(check("s-open", std::path::Path::new("/no/such/folder")), ResumeCheck::FolderGone);
    // One whose process has gone doesn't count.
    write(&claude.path().join(format!("sessions/{me}.json")), &[json!({"pid": 4_000_000_000u32, "sessionId": "s-open", "cwd": cwd})]);
    assert_eq!(check("s-open", &folder), ResumeCheck::Ready);
    reset_for_tests();
}

// ── QoL 1.168 (block 4, D11): Reopen the sessions open at quit ──────────

#[test]
fn a_quit_marks_the_running_tiles_and_the_next_launch_offers_them_once() {
    let _serial = serial();
    reset_for_tests();
    let dir = tempfile::tempdir().unwrap();
    let cfg = dir.path();
    // Nothing recorded at a quit yet (a 1.167 profile): no offer.
    let a = record_start(cfg, "ws", "pty-a", SessionKind::Claude, "/p", Some("conv-a".into())).unwrap();
    assert!(reopen_offer(cfg, "ws").is_empty());
    // A Codex tile before its first turn has no conversation to resume.
    let _b = record_start(cfg, "ws", "pty-b", SessionKind::Codex, "/p", None).unwrap();
    let c = record_start(cfg, "ws", "pty-c", SessionKind::Codex, "/p", Some("conv-c".into())).unwrap();
    // One that ended before the quit is not offered.
    let d = record_start(cfg, "ws", "pty-d", SessionKind::Claude, "/p", Some("conv-d".into())).unwrap();
    record_end("pty-d");

    assert_eq!(mark_quit(cfg), 2);
    let quit = last_quit(cfg).expect("the quit's time");
    // The exits that follow the kill write nothing more.
    let before = std::fs::read(path_for(cfg, "ws")).unwrap();
    record_end("pty-a");
    record_end("pty-c");
    assert_eq!(std::fs::read(path_for(cfg, "ws")).unwrap(), before);

    let rows = load(&path_for(cfg, "ws")).file.sessions;
    let by = |id: &str| rows.iter().find(|r| r.id == id).unwrap().clone();
    assert_eq!(by(&a).open_at_quit, Some(quit));
    assert_eq!(by(&a).ended_at, Some(quit), "it ended at the quit");
    assert_eq!(by(&a).pty_id, None);
    assert_eq!(by(&c).open_at_quit, Some(quit));
    assert_eq!(by(&d).open_at_quit, None);

    // The next launch: offered in the order they were opened.
    reset_for_tests();
    let offer = reopen_offer(cfg, "ws");
    assert_eq!(offer.iter().map(|s| s.row.id.clone()).collect::<Vec<_>>(), vec![a.clone(), c.clone()]);
    assert!(reopen_offer(cfg, "other").is_empty());

    // One resumed by hand is no longer offered.
    record_start(cfg, "ws", "pty-a2", SessionKind::Claude, "/p", Some("conv-a".into())).unwrap();
    let offer = reopen_offer(cfg, "ws");
    assert_eq!(offer.iter().map(|s| s.row.id.clone()).collect::<Vec<_>>(), vec![c.clone()]);

    // Put away: never offered again.
    assert!(reopen_dismiss(cfg, "ws").unwrap());
    assert!(reopen_offer(cfg, "ws").is_empty());
    assert!(!reopen_dismiss(cfg, "ws").unwrap(), "nothing left to clear");
    reset_for_tests();
}

/// Give the fixture rows distinct opening times, even on a clock that did
/// not tick between two record_start calls.
fn grid_fixture_opening_times(config: &std::path::Path, workspace: &str) {
    let path = path_for(config, workspace);
    let mut file = load(&path).file;
    let first = now_ms() - 10_000;
    for (i, row) in file.sessions.iter_mut().enumerate() {
        row.started_at = first + i as i64;
    }
    crate::atomic::write_atomic_json(&path, &file).unwrap();
}

fn grid_offer_ids(config: &std::path::Path, workspace: &str) -> Vec<String> {
    reopen_offer(config, workspace).into_iter().map(|s| s.row.id).collect()
}

#[test]
fn quit_grid_order_is_per_workspace_and_stores_only_row_ranks() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let cfg = config.path();
    let a = record_start_on(cfg, "a", "pty-a1", SessionKind::Claude, "/private-project", Some("conv-a".into()), Some("account-secret".into())).unwrap();
    let b = record_start(cfg, "a", "pty-a2", SessionKind::Codex, "/private-project", Some("conv-b".into())).unwrap();
    let c = record_start(cfg, "b", "pty-b1", SessionKind::Claude, "/another-project", Some("conv-c".into())).unwrap();
    let d = record_start(cfg, "b", "pty-b2", SessionKind::Codex, "/another-project", Some("conv-d".into())).unwrap();
    let closed = record_start(cfg, "a", "closed-pty", SessionKind::Codex, "/private-project", Some("closed-conv".into())).unwrap();
    rename("pty-a1", "private title").unwrap();
    grid_fixture_opening_times(cfg, "a");
    grid_fixture_opening_times(cfg, "b");
    record_end("closed-pty");
    let before_a = std::fs::read(path_for(cfg, "a")).unwrap();
    let before_b = std::fs::read(path_for(cfg, "b")).unwrap();
    grid_order(cfg, "a", 3, ["pty-b1", "closed-pty", "pty-a2", "shell-pty", "pty-a1"].map(String::from).to_vec());
    grid_order(cfg, "b", 1, ["pty-b2"].map(String::from).to_vec());
    let other_config = tempfile::tempdir().unwrap();
    grid_order(other_config.path(), "a", 100, ["pty-a1", "pty-a2"].map(String::from).to_vec());
    assert_eq!(std::fs::read(path_for(cfg, "a")).unwrap(), before_a);
    assert_eq!(std::fs::read(path_for(cfg, "b")).unwrap(), before_b);
    assert!(!cfg.join(LAST_QUIT_FILE).exists(), "publishing visual order writes nothing");
    assert_eq!(mark_quit(cfg), 4);
    reset_for_tests();
    let stamp: serde_json::Value = serde_json::from_slice(&std::fs::read(cfg.join(LAST_QUIT_FILE)).unwrap()).unwrap();
    assert_eq!(stamp, json!({"quitAt": last_quit(cfg), "gridV1": {(&a): 4, (&b): 2, (&d): 0}}));
    assert!(stamp["gridV1"].get(&closed).is_none());
    assert_eq!(grid_offer_ids(cfg, "a"), [b, a]);
    assert_eq!(grid_offer_ids(cfg, "b"), [d, c]);
}

#[test]
fn stale_duplicate_and_oversized_grid_updates_are_ignored() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let cfg = config.path();
    let a = record_start(cfg, "ws", "one", SessionKind::Claude, "/p", Some("a".into())).unwrap();
    let b = record_start(cfg, "ws", "two", SessionKind::Codex, "/p", Some("b".into())).unwrap();
    grid_fixture_opening_times(cfg, "ws");
    grid_order(cfg, "ws", 3, ["two", "one"].map(String::from).to_vec());
    grid_order(cfg, "ws", 2, ["one", "two"].map(String::from).to_vec());
    grid_order(cfg, "ws", 3, Vec::new());
    grid_order(cfg, "ws", 4, ["one", "one", "two"].map(String::from).to_vec());
    grid_order(cfg, "ws", 5, (0..=MAX_ROWS).map(|i| format!("unknown-{i}")).collect());
    grid_order(cfg, "ws", 6, vec!["one".into(), "x".repeat(10_000), "two".into()]);
    assert_eq!(mark_quit(cfg), 2);
    reset_for_tests();
    assert_eq!(grid_offer_ids(cfg, "ws"), [b, a]);
}

#[test]
fn quit_grid_stamp_migration_and_malformed_hints_keep_the_offer() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let cfg = config.path();
    let a = record_start(cfg, "ws", "one", SessionKind::Claude, "/p", Some("a".into())).unwrap();
    let b = record_start(cfg, "ws", "two", SessionKind::Codex, "/p", Some("b".into())).unwrap();
    grid_fixture_opening_times(cfg, "ws");
    grid_order(cfg, "ws", 1, ["two", "one"].map(String::from).to_vec());
    assert_eq!(mark_quit(cfg), 2);
    reset_for_tests();
    assert_eq!(grid_offer_ids(cfg, "ws"), [b.clone(), a.clone()]);
    let quit = last_quit(cfg).unwrap();
    let stamp_path = cfg.join(LAST_QUIT_FILE);
    crate::atomic::write_atomic_json(&stamp_path, &json!({"quitAt": quit})).unwrap();
    assert_eq!(grid_offer_ids(cfg, "ws"), [a.clone(), b.clone()]);
    for bad in [json!([1, 0]), json!({(&a): "one", (&b): 0}), json!({(&a): -1}),
        json!({(&a): MAX_ROWS, (&b): 0}), json!({(&a): 1, (&b): 1})]
    {
        crate::atomic::write_atomic_json(&stamp_path, &json!({"quitAt": quit, "gridV1": bad})).unwrap();
        assert_eq!(last_quit(cfg), Some(quit));
        assert_eq!(grid_offer_ids(cfg, "ws"), [a.clone(), b.clone()]);
    }
}

#[test]
fn quit_grid_hint_cannot_select_another_duplicate_or_identify_a_manual_hint() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let cfg = config.path();
    let first = record_start(cfg, "ws", "one", SessionKind::Claude, "/p", Some("a".into())).unwrap();
    let later = record_start(cfg, "ws", "two", SessionKind::Claude, "/p", Some("a".into())).unwrap();
    let other = record_start(cfg, "ws", "three", SessionKind::Codex, "/p", Some("b".into())).unwrap();
    let manual_a = record_start(cfg, "ws", "four", SessionKind::Codex, "/p", None).unwrap();
    let manual_b = record_start(cfg, "ws", "five", SessionKind::Codex, "/p", None).unwrap();
    rename("four", "Find this conversation").unwrap();
    note_input("five", b"\r");
    grid_fixture_opening_times(cfg, "ws");
    grid_order(cfg, "ws", 1, ["two", "five", "three", "four", "one"].map(String::from).to_vec());
    assert_eq!(mark_quit(cfg), 5);
    reset_for_tests();
    assert_eq!(grid_offer_ids(cfg, "ws"), [manual_b.clone(), other, manual_a.clone(), first]);
    let stamp: serde_json::Value = serde_json::from_slice(&std::fs::read(cfg.join(LAST_QUIT_FILE)).unwrap()).unwrap();
    assert!(stamp["gridV1"].get(&later).is_some());
    assert_eq!(stamp["gridV1"][&manual_a], 3);
    assert_eq!(stamp["gridV1"][&manual_b], 1);
    // No transcript to verify the recorded ids. Order cannot make those
    // resumable or manufacture an id for either manual choice.
    let homes = CliHomes { claude: None, codex: None };
    let recover = reopen_offer_resumable(cfg, "ws", &homes);
    assert!(recover.iter().all(|s| s.row.cli_session_id.is_none()));
    assert_eq!(recover.into_iter().map(|s| s.row.id).collect::<Vec<_>>(), [manual_b, manual_a]);
}

// 1.174.0 walk G3 Windows: a Claude tile nobody wrote in leaves no
// transcript — Reopen would open nothing — so it isn't offered; nor is one
// whose transcript holds no message the member typed. None left: no offer.
#[test]
fn reopen_offers_only_sessions_with_a_conversation_to_resume() {
    let _serial = serial();
    reset_for_tests();
    let dir = tempfile::tempdir().unwrap();
    let cfg = dir.path();
    let claude = tempfile::tempdir().unwrap();
    let codex = tempfile::tempdir().unwrap();
    let project = tempfile::tempdir().unwrap();
    let folder = crate::platform::canonicalize(project.path()).unwrap();
    let cwd = folder.to_string_lossy().to_string();
    let homes = CliHomes { claude: Some(claude.path().to_path_buf()), codex: Some(codex.path().to_path_buf()) };
    let key = claude.path().join("projects").join(claude_project_key(&cwd));
    write(&key.join("c-said.jsonl"), &[claude_line(&cwd, "fix the footer")]);
    write(&key.join("c-blank.jsonl"), &[claude_line(&cwd, "<command-name>/clear</command-name>")]);
    codex_rollout(codex.path(), "x-said", &cwd, "cli", "write the tests");
    let said = record_start(cfg, "ws", "pty-1", SessionKind::Claude, &cwd, Some("c-said".into())).unwrap();
    record_start(cfg, "ws", "pty-2", SessionKind::Claude, &cwd, Some("c-never".into())).unwrap();
    record_start(cfg, "ws", "pty-3", SessionKind::Claude, &cwd, Some("c-blank".into())).unwrap();
    let codex_said = record_start(cfg, "ws", "pty-4", SessionKind::Codex, &cwd, Some("x-said".into())).unwrap();
    assert_eq!(mark_quit(cfg), 4);
    reset_for_tests();
    assert_eq!(reopen_offer(cfg, "ws").len(), 4, "the record keeps all four");
    let offer = reopen_offer_resumable(cfg, "ws", &homes);
    assert_eq!(offer.iter().map(|s| s.row.id.clone()).collect::<Vec<_>>(), vec![said, codex_said]);

    // Only tiles nobody wrote in: nothing to offer, so no row.
    let empty = tempfile::tempdir().unwrap();
    record_start(empty.path(), "w2", "pty-5", SessionKind::Claude, &cwd, Some("c-never-2".into())).unwrap();
    mark_quit(empty.path());
    reset_for_tests();
    assert!(reopen_offer_resumable(empty.path(), "w2", &homes).is_empty());
    reset_for_tests();
}

#[test]
fn quitting_half_way_through_reopening_keeps_the_rest_on_offer() {
    let _serial = serial();
    reset_for_tests();
    let dir = tempfile::tempdir().unwrap();
    let cfg = dir.path();
    let start = |ws: &str, pty: &str, id: &str| record_start(cfg, ws, pty, SessionKind::Claude, "/p", Some(id.into())).unwrap();
    for (pty, id) in [("p1", "one"), ("p2", "two"), ("p3", "three")] {
        start("a", pty, id);
    }
    start("b", "p4", "four");
    start("c", "p5", "five");
    grid_fixture_opening_times(cfg, "a");
    grid_order(cfg, "a", 1, ["p3", "p1", "p2"].map(String::from).to_vec());
    mark_quit(cfg);
    reset_for_tests();
    let conv = |ws: &str| reopen_offer(cfg, ws).into_iter().filter_map(|s| s.row.cli_session_id).collect::<Vec<_>>();
    assert_eq!(conv("a"), ["three", "one", "two"]);

    // The next launch reopens one of "a" and one it closes again, puts "c"
    // away, and quits.
    std::thread::sleep(std::time::Duration::from_millis(2));
    start("a", "q1", "one");
    grid_order(cfg, "a", 1, vec!["q1".into()]);
    start("b", "q4", "four");
    record_end("q4");
    reopen_dismiss(cfg, "c").unwrap();
    // One of "a" can't come back: that one alone.
    let two = reopen_offer(cfg, "a").into_iter().find(|s| s.row.cli_session_id.as_deref() == Some("two")).unwrap().row.id;
    assert!(reopen_dismiss_rows(cfg, "a", Some(&[two])).unwrap());
    assert_eq!(mark_quit(cfg), 1, "only what ran is counted");
    reset_for_tests();
    assert_eq!(conv("a"), ["one", "three"]);
    assert!(conv("b").is_empty(), "closed by the person");
    assert!(conv("c").is_empty(), "put away");
}

/// Windows walk of 2026-12-25: a project's old offer and new sessions of its
/// own at the same quit. The record joins them; only the window puts an offer
/// away once a session opens there (`putAwayOnceWorking`, by
/// `reopen_dismiss`).
#[test]
fn new_sessions_open_at_the_quit_join_the_projects_old_offer() {
    let _serial = serial();
    let (slot, other) = ("3f0c7f0e-8a51-4c55-9c5e-0d6a6f3b1a01", "3f0c7f0e-8a51-4c55-9c5e-0d6a6f3b1a02");
    let codex: fn(&std::path::Path, &str, Option<&str>) = |cfg, pty, id| {
        record_start(cfg, "a", pty, SessionKind::Codex, "/p", id.map(Into::into)).unwrap();
    };
    // What the second launch opens in "a", and what is offered after it.
    type Opens<'a> = Box<dyn Fn(&std::path::Path) + 'a>;
    let cases: Vec<(&str, Opens, Vec<Option<&str>>)> = vec![
        // A shell has no row: for the record, as good as nothing.
        ("a shell, or nothing", Box::new(|_| {}), vec![Some("old")]),
        ("a Codex never identified", Box::new(|cfg| codex(cfg, other, None)), vec![Some("old")]),
        ("a Codex with a conversation", Box::new(|cfg| codex(cfg, other, Some("new"))), vec![Some("new"), Some("old")]),
        ("the same tile id again", Box::new(|cfg| codex(cfg, slot, None)), vec![Some("old")]),
        ("one that ended by itself", Box::new(|cfg| { codex(cfg, other, Some("new")); record_end(other); }), vec![Some("old")]),
        ("a new one, then the offer put away", Box::new(|cfg| { codex(cfg, other, None); reopen_dismiss(cfg, "a").unwrap(); }), vec![]),
    ];
    for (what, opens, expected) in cases {
        reset_for_tests();
        let dir = tempfile::tempdir().unwrap();
        let cfg = dir.path();
        record_start(cfg, "a", slot, SessionKind::Claude, "/p", Some("old".into())).unwrap();
        grid_order(cfg, "a", 1, vec![slot.into()]);
        mark_quit(cfg);
        reset_for_tests();
        std::thread::sleep(std::time::Duration::from_millis(2));
        opens(cfg);
        grid_order(cfg, "a", 1, vec![slot.into(), other.into()]);
        mark_quit(cfg);
        reset_for_tests();
        let offered: Vec<_> = reopen_offer(cfg, "a").into_iter().map(|s| s.row.cli_session_id).collect();
        assert_eq!(offered.iter().map(Option::as_deref).collect::<Vec<_>>(), expected, "{what}");
    }
}

/// 1.190.0: a tile's program that appears only after the quit went on (its
/// start was stuck) writes nothing more: what was recorded as open stays so.
#[test]
fn a_start_or_a_put_away_after_the_quit_was_recorded_changes_nothing() {
    let _serial = serial();
    reset_for_tests();
    let dir = tempfile::tempdir().unwrap();
    let cfg = dir.path();
    record_start(cfg, "a", "pty-1", SessionKind::Claude, "/p", Some("one".into())).unwrap();
    record_start(cfg, "a", "pty-2", SessionKind::Codex, "/p", Some("two".into())).unwrap();
    assert_eq!(mark_quit(cfg), 2);
    let kept = std::fs::read(path_for(cfg, "a")).unwrap();
    // The same conversation, resumed by the tile that was late.
    assert!(record_start(cfg, "a", "late", SessionKind::Claude, "/p", Some("one".into())).is_err());
    assert!(live_ptys().is_empty());
    record_end("late");
    assert_eq!(reopen_dismiss(cfg, "a"), Ok(false));
    assert_eq!(std::fs::read(path_for(cfg, "a")).unwrap(), kept);
    // Another launch's record is its own.
    let other = tempfile::tempdir().unwrap();
    record_start(other.path(), "a", "elsewhere", SessionKind::Claude, "/p", None).unwrap();
    reset_for_tests();
    assert_eq!(reopen_offer(cfg, "a").len(), 2);
}

#[test]
fn an_unanswered_offer_ends_and_never_piles_up() {
    let _serial = serial();
    reset_for_tests();
    let dir = tempfile::tempdir().unwrap();
    let cfg = dir.path();
    for i in 0..CARRY_MAX + 5 {
        record_start(cfg, "a", &format!("p{i}"), SessionKind::Claude, "/p", Some(format!("c{i}"))).unwrap();
    }
    record_start(cfg, "old", "o", SessionKind::Claude, "/p", Some("o".into())).unwrap();
    mark_quit(cfg);
    reset_for_tests();
    let path = path_for(cfg, "old");
    let mut file = load(&path).file;
    file.sessions[0].ended_at = Some(now_ms() - CARRY_DAYS * DAY_MS - 1000);
    crate::atomic::write_atomic_json(&path, &file).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(2));
    mark_quit(cfg);
    assert_eq!(reopen_offer(cfg, "a").len(), CARRY_MAX);
    assert!(reopen_offer(cfg, "old").is_empty());
}

#[test]
fn what_nobody_answered_is_offered_after_the_next_quit_too() {
    let _serial = serial();
    reset_for_tests();
    let dir = tempfile::tempdir().unwrap();
    let cfg = dir.path();
    record_start(cfg, "a", "pty-1", SessionKind::Claude, "/p", Some("one".into())).unwrap();
    mark_quit(cfg);
    reset_for_tests();
    assert_eq!(reopen_offer(cfg, "a").len(), 1);
    // 1.186.0: a later launch quits with "a" neither reopened nor put away:
    // still offered. (Before, only what was open at the very last quit was.)
    std::thread::sleep(std::time::Duration::from_millis(2));
    record_start(cfg, "b", "pty-2", SessionKind::Codex, "/q", Some("two".into())).unwrap();
    mark_quit(cfg);
    reset_for_tests();
    assert_eq!(reopen_offer(cfg, "a").len(), 1);
    assert_eq!(reopen_offer(cfg, "b").len(), 1);
    // An unreadable stamp is no quit at all.
    std::fs::write(cfg.join(LAST_QUIT_FILE), b"{ nope").unwrap();
    assert!(reopen_offer(cfg, "b").is_empty());
}

#[test]
fn a_file_with_the_quit_mark_round_trips_and_an_older_shape_loads() {
    // Written by this build, read back (and an older Plyloft keeps the key
    // as an unknown one: `extra`).
    let mut r = row("r1", 5);
    r.open_at_quit = Some(9);
    let v = serde_json::to_value(&r).unwrap();
    assert_eq!(v["openAtQuit"], 9);
    let back: SessionRow = serde_json::from_value(v).unwrap();
    assert_eq!(back.open_at_quit, Some(9));
    assert!(serde_json::to_value(row("r2", 5)).unwrap().get("openAtQuit").is_none(), "absent when unset");
    // The quit stamp: missing is none; unknown keys load.
    let dir = tempfile::tempdir().unwrap();
    assert_eq!(last_quit(dir.path()), None);
    std::fs::write(dir.path().join(LAST_QUIT_FILE), br#"{"quitAt": 42, "later": true}"#).unwrap();
    assert_eq!(last_quit(dir.path()), Some(42));
}

#[test]
fn the_quit_s_last_look_claims_a_codex_session_and_never_waits_past_its_budget() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let codex = tempfile::tempdir().unwrap();
    let homes = CliHomes { claude: None, codex: Some(codex.path().to_path_buf()) };
    let folder = tempfile::tempdir().unwrap();
    let cwd = folder.path().to_string_lossy().to_string();
    let a = record_start(config.path(), "ws", "pty-q1", SessionKind::Codex, &cwd, None).unwrap();
    // Its first turn landed after the last poll: only the quit's look sees it.
    codex_turn(codex.path(), "late", &cwd, started_of(config.path(), &a) + 1_000, "late work");
    assert_eq!(mark_quit_looking(config.path(), homes, Default::default(), QUIT_LOOK_BUDGET), 1);
    let rows = load(&path_for(config.path(), "ws")).file.sessions;
    let r = rows.iter().find(|r| r.id == a).unwrap();
    assert_eq!(r.cli_session_id.as_deref(), Some("late"));
    assert!(r.open_at_quit.is_some());
    reset_for_tests();

    // A look that hangs: the quit goes on after the budget, the rows marked.
    let config = tempfile::tempdir().unwrap();
    record_start(config.path(), "ws", "pty-q2", SessionKind::Claude, "/p", Some("c".into())).unwrap();
    let started = std::time::Instant::now();
    let marked = mark_quit_after(
        config.path(),
        || std::thread::sleep(std::time::Duration::from_secs(3)),
        std::time::Duration::from_millis(100),
    );
    assert_eq!(marked, 1);
    assert!(started.elapsed() < std::time::Duration::from_secs(1), "{:?}", started.elapsed());
    reset_for_tests();
}

// ── 1.179.0: a Codex tile whose sister tile in the same folder closed ────

/// Where [`codex_turn`] writes a session's rollout.
fn codex_file(home: &std::path::Path, id: &str) -> std::path::PathBuf {
    home.join(format!("sessions/2026/10/21/rollout-x-{id}.jsonl"))
}

fn set_mtime_ms(path: &std::path::Path, ms: i64) {
    let at = std::time::UNIX_EPOCH + std::time::Duration::from_millis(ms as u64);
    std::fs::File::options().write(true).open(path).unwrap().set_modified(at).unwrap();
}

fn mtime_of(path: &std::path::Path) -> i64 {
    let at = std::fs::metadata(path).unwrap().modified().unwrap();
    at.duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64
}

fn ended_of(config: &std::path::Path, row: &str) -> i64 {
    load(&path_for(config, "ws")).file.sessions.into_iter().find(|r| r.id == row).unwrap().ended_at.unwrap()
}

/// How a rollout's mtime behaves as Codex appends to it.
#[derive(Clone, Copy, Debug)]
enum Mtimes {
    /// It follows each write (macOS).
    Advance,
    /// It stays at the file's creation (measured on Windows).
    StayAtCreation,
}

impl Mtimes {
    /// This test goes by the rules of the computer whose files do this.
    fn rules(self) -> Self {
        FILE_TIME_FOLLOWS.with(|f| f.set(matches!(self, Mtimes::Advance)));
        self
    }
}

/// Codex appends a line dated `at` to session `id`'s rollout, the file's
/// mtime moving as `mtimes` says.
fn codex_append(home: &std::path::Path, id: &str, at: i64, mtimes: Mtimes) {
    use std::io::Write;
    let path = codex_file(home, id);
    let created = mtime_of(&path);
    let ts = chrono::DateTime::from_timestamp_millis(at).unwrap().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let line = json!({"timestamp": ts, "type": "event_msg", "payload": {"type": "agent_message", "message": "An answer."}});
    let mut f = std::fs::OpenOptions::new().append(true).open(&path).unwrap();
    writeln!(f, "{line}").unwrap();
    drop(f);
    match mtimes {
        Mtimes::Advance => set_mtime_ms(&path, at),
        Mtimes::StayAtCreation => set_mtime_ms(&path, created),
    }
}

/// A claimed its session, B opened later in the same folder and claimed
/// its own, then B closed.
struct SisterClosed {
    _config: tempfile::TempDir,
    codex: tempfile::TempDir,
    _folder: tempfile::TempDir,
    homes: CliHomes,
    cwd: String,
    a_started: i64,
    b_started: i64,
    b_ended: i64,
}

fn a_sister_tile_opens_claims_and_closes(mtimes: Mtimes) -> SisterClosed {
    let config = tempfile::tempdir().unwrap();
    let codex = tempfile::tempdir().unwrap();
    let homes = CliHomes { claude: None, codex: Some(codex.path().to_path_buf()) };
    let folder = tempfile::tempdir().unwrap();
    let cwd = folder.path().to_string_lossy().to_string();
    let a = record_start(config.path(), "ws", "pty-a", SessionKind::Codex, &cwd, None).unwrap();
    let a_started = started_of(config.path(), &a);
    codex_turn(codex.path(), "a-own", &cwd, a_started + 1_000, "first tile's work");
    codex_append(codex.path(), "a-own", a_started + 1, mtimes);
    let got = live_conversation("pty-a", None, &homes).unwrap();
    assert_eq!(got.id.as_deref(), Some("a-own"));
    assert_eq!(got.file.as_deref(), Some(codex_file(codex.path(), "a-own").as_path()));
    assert!(!got.newer_elsewhere);
    std::thread::sleep(std::time::Duration::from_millis(5));
    let b = record_start(config.path(), "ws", "pty-b", SessionKind::Codex, &cwd, None).unwrap();
    let b_started = started_of(config.path(), &b);
    codex_turn(codex.path(), "b-own", &cwd, b_started + 1_000, "second tile's work");
    let got = live_conversation("pty-b", None, &homes).unwrap();
    assert_eq!(got.id.as_deref(), Some("b-own"), "the later tile claims its own");
    assert!(!got.newer_elsewhere, "the first tile's is held by a running tile");
    let got = live_conversation("pty-a", None, &homes).unwrap();
    assert_eq!(got.id.as_deref(), Some("a-own"));
    assert!(!got.newer_elsewhere, "the second tile's is held by a running tile");
    std::thread::sleep(std::time::Duration::from_millis(5));
    record_end("pty-b");
    let b_ended = ended_of(config.path(), &b);
    // B's last line, written just before it closed (and after A's last).
    codex_append(codex.path(), "b-own", b_ended - 1, mtimes);
    SisterClosed { _config: config, codex, _folder: folder, homes, cwd, a_started, b_started, b_ended }
}

#[test]
fn a_codex_tile_keeps_its_session_after_a_later_tile_in_its_folder_closed() {
    let _serial = serial();
    for mtimes in [Mtimes::Advance, Mtimes::StayAtCreation] {
        reset_for_tests();
        mtimes.rules();
        let s = a_sister_tile_opens_claims_and_closes(mtimes);
        let own = codex_file(s.codex.path(), "a-own");
        // B wrote after A's last line: until A's next turn, B's could still
        // be the one A is in (it is no running tile's).
        assert!(live_conversation("pty-a", None, &s.homes).unwrap().newer_elsewhere, "{mtimes:?}");
        // A's next turn: A is still known, on its own rollout.
        codex_append(s.codex.path(), "a-own", s.b_ended + 1_000, mtimes);
        let got = live_conversation("pty-a", None, &s.homes).unwrap();
        assert_eq!(got.id.as_deref(), Some("a-own"), "{mtimes:?}");
        assert_eq!(got.file.as_deref(), Some(own.as_path()), "{mtimes:?}");
        assert!(!got.newer_elsewhere, "{mtimes:?}: the closed tile's session is not A's");
        // A line in B's rollout dated after B closed (A resumed it): not A's for sure.
        codex_append(s.codex.path(), "b-own", s.b_ended + 2_000, mtimes);
        assert!(live_conversation("pty-a", None, &s.homes).unwrap().newer_elsewhere, "{mtimes:?}");
        reset_for_tests();
    }
}

#[test]
fn a_closed_tile_s_rollout_whose_last_line_has_no_time_still_counts() {
    let _serial = serial();
    reset_for_tests();
    let s = a_sister_tile_opens_claims_and_closes(Mtimes::StayAtCreation.rules());
    codex_append(s.codex.path(), "a-own", s.b_ended + 1_000, Mtimes::StayAtCreation);
    assert!(!live_conversation("pty-a", None, &s.homes).unwrap().newer_elsewhere);
    // A last line without a time: when B's rollout was last written is unknown.
    let b_file = codex_file(s.codex.path(), "b-own");
    let created = mtime_of(&b_file);
    let mut text = std::fs::read_to_string(&b_file).unwrap();
    text.push_str("{\"type\":\"event_msg\",\"payload\":{}}\n");
    std::fs::write(&b_file, text).unwrap();
    set_mtime_ms(&b_file, created);
    assert!(live_conversation("pty-a", None, &s.homes).unwrap().newer_elsewhere);
    reset_for_tests();
}

#[test]
fn two_codex_tiles_opened_together_in_one_folder_stay_unclaimed_and_ambiguous() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let codex = tempfile::tempdir().unwrap();
    let homes = CliHomes { claude: None, codex: Some(codex.path().to_path_buf()) };
    let folder = tempfile::tempdir().unwrap();
    let cwd = folder.path().to_string_lossy().to_string();
    record_start(config.path(), "ws", "pty-x", SessionKind::Codex, &cwd, None).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(5));
    let y = record_start(config.path(), "ws", "pty-y", SessionKind::Codex, &cwd, None).unwrap();
    let ty = started_of(config.path(), &y);
    // Both sessions began after both tiles: either could be either tile's.
    codex_turn(codex.path(), "one", &cwd, ty + 1_000, "one tile's work");
    codex_turn(codex.path(), "two", &cwd, ty + 2_000, "other tile's work");
    for pty in ["pty-x", "pty-y", "pty-x"] {
        let got = live_conversation(pty, None, &homes).unwrap();
        assert_eq!(got.id, None, "{pty} claims nothing");
        assert!(got.newer_elsewhere, "{pty} can't tell");
    }
    reset_for_tests();
}

// ── 1.179.0 Windows walk (step 14): a fresh Codex tile's own `/resume` ──

/// A fresh Codex tile's world: an older session `older` of its folder, begun
/// four hours ago.
struct Resumable {
    config: tempfile::TempDir,
    codex: tempfile::TempDir,
    _folder: tempfile::TempDir,
    homes: CliHomes,
    cwd: String,
}

fn an_older_session(mtimes: Mtimes) -> Resumable {
    let config = tempfile::tempdir().unwrap();
    let codex = tempfile::tempdir().unwrap();
    let homes = CliHomes { claude: None, codex: Some(codex.path().to_path_buf()) };
    let folder = tempfile::tempdir().unwrap();
    let cwd = folder.path().to_string_lossy().to_string();
    let hours_ago = chrono::Utc::now().timestamp_millis() - 4 * 60 * 60 * 1000;
    codex_turn(codex.path(), "older", &cwd, hours_ago, "earlier work");
    codex_append(codex.path(), "older", hours_ago + 2_000, mtimes);
    Resumable { config, codex, _folder: folder, homes, cwd }
}

/// Tile `pty` starts in that folder; returns when it started.
fn a_tile(w: &Resumable, pty: &str, session: Option<&str>) -> i64 {
    std::thread::sleep(std::time::Duration::from_millis(5));
    let row = record_start(w.config.path(), "ws", pty, SessionKind::Codex, &w.cwd, session.map(str::to_string)).unwrap();
    started_of(w.config.path(), &row)
}

/// The tile resumed a session held by a tile that closed earlier: once its
/// own Enter and a turn's lines in that session, it is in it, whether or not
/// the rollout's mtime moves.
#[test]
fn a_fresh_codex_tile_that_resumed_an_older_session_is_in_it() {
    let _serial = serial();
    for mtimes in [Mtimes::Advance, Mtimes::StayAtCreation] {
        reset_for_tests();
        mtimes.rules();
        let w = an_older_session(mtimes);
        a_tile(&w, "pty-old", Some("older"));
        record_end("pty-old");
        let tr = a_tile(&w, "pty-r", None);
        let got = live_conversation("pty-r", None, &w.homes).unwrap();
        assert_eq!(got.id, None, "{mtimes:?}: no turn yet");
        assert!(!got.newer_elsewhere, "{mtimes:?}: nothing written since it started");
        note_input("pty-r", b"\r");
        codex_append(w.codex.path(), "older", tr + 1_000, mtimes);
        let got = live_conversation("pty-r", None, &w.homes).unwrap();
        assert_eq!(got.id.as_deref(), Some("older"), "{mtimes:?}: the session it resumed");
        assert_eq!(got.file.as_deref(), Some(codex_file(w.codex.path(), "older").as_path()), "{mtimes:?}");
        assert!(!got.newer_elsewhere, "{mtimes:?}");
        reset_for_tests();
    }
}

/// No Enter into the tile before the growth was seen: never its. An Enter
/// after that look doesn't make that growth its; the next one, after it, does.
#[test]
fn a_resumed_session_is_the_tile_s_only_after_its_own_enter() {
    let _serial = serial();
    for mtimes in [Mtimes::Advance, Mtimes::StayAtCreation] {
        reset_for_tests();
        mtimes.rules();
        let w = an_older_session(mtimes);
        let tr = a_tile(&w, "pty-r", None);
        assert_eq!(live_conversation("pty-r", None, &w.homes).unwrap().id, None);
        // Written by something else (no key went into the tile).
        codex_append(w.codex.path(), "older", tr + 1_000, mtimes);
        let got = live_conversation("pty-r", None, &w.homes).unwrap();
        assert_eq!(got.id, None, "{mtimes:?}: no Enter in the tile");
        assert!(got.newer_elsewhere, "{mtimes:?}: so it can't tell");
        // A paste with line breaks is no Enter.
        note_input("pty-r", b"\x1b[200~two\rlines\x1b[201~");
        assert_eq!(live_conversation("pty-r", None, &w.homes).unwrap().id, None, "{mtimes:?}: a paste");
        std::thread::sleep(std::time::Duration::from_millis(3));
        note_input("pty-r", b"\r");
        assert_eq!(live_conversation("pty-r", None, &w.homes).unwrap().id, None, "{mtimes:?}: an Enter after that look");
        codex_append(w.codex.path(), "older", tr + 2_000, mtimes);
        assert_eq!(live_conversation("pty-r", None, &w.homes).unwrap().id.as_deref(), Some("older"), "{mtimes:?}");
        reset_for_tests();
    }
}

/// Another running Codex tile in the folder, holding its own session: the
/// older session's new lines may be its (its own `/resume`), so the fresh
/// tile takes nothing, Enter or not.
#[test]
fn a_fresh_codex_tile_beside_a_running_one_never_takes_a_resumed_session() {
    let _serial = serial();
    for mtimes in [Mtimes::Advance, Mtimes::StayAtCreation] {
        reset_for_tests();
        mtimes.rules();
        let w = an_older_session(mtimes);
        let tu = a_tile(&w, "pty-u", None);
        codex_turn(w.codex.path(), "u-own", &w.cwd, tu + 1_000, "the other tile's work");
        assert_eq!(live_conversation("pty-u", None, &w.homes).unwrap().id.as_deref(), Some("u-own"));
        let tr = a_tile(&w, "pty-r", None);
        assert_eq!(live_conversation("pty-r", None, &w.homes).unwrap().id, None);
        note_input("pty-r", b"\r");
        codex_append(w.codex.path(), "older", tr + 1_000, mtimes);
        let got = live_conversation("pty-r", None, &w.homes).unwrap();
        assert_eq!(got.id, None, "{mtimes:?}: it may be the running tile's");
        assert!(got.newer_elsewhere, "{mtimes:?}: can't tell");
        reset_for_tests();
    }
}

/// The same resume with two Codex tiles waiting in the folder: either could
/// have resumed it, so neither takes it and both can't tell.
#[test]
fn a_resumed_session_with_two_codex_tiles_waiting_in_its_folder_is_claimed_by_neither() {
    let _serial = serial();
    for mtimes in [Mtimes::Advance, Mtimes::StayAtCreation] {
        reset_for_tests();
        mtimes.rules();
        let w = an_older_session(mtimes);
        a_tile(&w, "pty-x", None);
        let ty = a_tile(&w, "pty-y", None);
        for pty in ["pty-x", "pty-y"] {
            assert_eq!(live_conversation(pty, None, &w.homes).unwrap().id, None);
            note_input(pty, b"\r");
        }
        codex_append(w.codex.path(), "older", ty + 1_000, mtimes);
        for pty in ["pty-x", "pty-y", "pty-x"] {
            let got = live_conversation(pty, None, &w.homes).unwrap();
            assert_eq!(got.id, None, "{mtimes:?}: {pty} claims nothing");
            assert!(got.newer_elsewhere, "{mtimes:?}: {pty} can't tell");
        }
        reset_for_tests();
    }
}

/// A tile that held the session wrote its last lines and closed after the
/// look before them: those lines are its, never the fresh tile's.
#[test]
fn a_closing_tile_s_last_lines_are_not_taken_by_a_fresh_one() {
    let _serial = serial();
    for mtimes in [Mtimes::Advance, Mtimes::StayAtCreation] {
        reset_for_tests();
        mtimes.rules();
        let w = an_older_session(mtimes);
        a_tile(&w, "pty-h", Some("older"));
        let tr = a_tile(&w, "pty-r", None);
        assert_eq!(live_conversation("pty-r", None, &w.homes).unwrap().id, None);
        note_input("pty-r", b"\r");
        codex_append(w.codex.path(), "older", tr + 1_000, mtimes);
        assert_eq!(live_conversation("pty-r", None, &w.homes).unwrap().id, None, "{mtimes:?}: held");
        std::thread::sleep(std::time::Duration::from_millis(5));
        record_end("pty-h");
        assert_eq!(live_conversation("pty-r", None, &w.homes).unwrap().id, None, "{mtimes:?}: the closed tile's lines");
        reset_for_tests();
    }
}

/// The first look ever at the session comes after it grew: nothing says when,
/// so not the tile's. Its next growth after the tile's Enter is.
#[test]
fn a_session_first_seen_already_grown_is_taken_only_at_its_next_growth() {
    let _serial = serial();
    for mtimes in [Mtimes::Advance, Mtimes::StayAtCreation] {
        reset_for_tests();
        mtimes.rules();
        let w = an_older_session(mtimes);
        let tr = a_tile(&w, "pty-r", None);
        note_input("pty-r", b"\r");
        codex_append(w.codex.path(), "older", tr + 1_000, mtimes);
        assert_eq!(live_conversation("pty-r", None, &w.homes).unwrap().id, None, "{mtimes:?}: first seen grown");
        codex_append(w.codex.path(), "older", tr + 2_000, mtimes);
        assert_eq!(live_conversation("pty-r", None, &w.homes).unwrap().id.as_deref(), Some("older"), "{mtimes:?}");
        reset_for_tests();
    }
}

/// An older session that grew is never the tile's when it is Plyloft's own
/// card intake, or not the interactive CLI's (`codex exec`).
#[test]
fn a_grown_intake_or_non_cli_session_is_never_a_resumed_one() {
    let _serial = serial();
    for kind in ["intake", "exec"] {
        reset_for_tests();
        let w = an_older_session(Mtimes::StayAtCreation.rules());
        let hours_ago = chrono::Utc::now().timestamp_millis() - 3 * 60 * 60 * 1000;
        let ts = chrono::DateTime::from_timestamp_millis(hours_ago).unwrap().to_rfc3339();
        if kind == "intake" {
            let text = format!("Instructions.\n\n{}\n\n---\n\nCard title: x", crate::intake::codex_intake_marker("intake-1"));
            codex_turn(w.codex.path(), "other", &w.cwd, hours_ago, &text);
        } else {
            write(&codex_file(w.codex.path(), "other"), &[
                json!({"type": "session_meta", "payload": {"id": "other", "cwd": w.cwd.as_str(), "source": "exec", "timestamp": ts}}),
                json!({"type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "A task."}]}}),
            ]);
        }
        let tr = a_tile(&w, "pty-r", None);
        assert_eq!(live_conversation("pty-r", None, &w.homes).unwrap().id, None);
        note_input("pty-r", b"\r");
        codex_append(w.codex.path(), "other", tr + 1_000, Mtimes::StayAtCreation);
        assert_eq!(live_conversation("pty-r", None, &w.homes).unwrap().id, None, "{kind}");
        reset_for_tests();
    }
}

#[test]
fn a_codex_tile_whose_own_codex_started_a_newer_session_is_ambiguous() {
    let _serial = serial();
    for mtimes in [Mtimes::Advance, Mtimes::StayAtCreation] {
        reset_for_tests();
        mtimes.rules();
        let config = tempfile::tempdir().unwrap();
        let codex = tempfile::tempdir().unwrap();
        let homes = CliHomes { claude: None, codex: Some(codex.path().to_path_buf()) };
        let folder = tempfile::tempdir().unwrap();
        let cwd = folder.path().to_string_lossy().to_string();
        let a = record_start(config.path(), "ws", "pty-n", SessionKind::Codex, &cwd, None).unwrap();
        let ta = started_of(config.path(), &a);
        codex_turn(codex.path(), "a-own", &cwd, ta + 1_000, "first work");
        codex_append(codex.path(), "a-own", ta + 1_000, mtimes);
        assert_eq!(live_conversation("pty-n", None, &homes).unwrap().id.as_deref(), Some("a-own"));
        // `/new` in the tile: a later session in the folder no tile ever claimed.
        codex_turn(codex.path(), "a-new", &cwd, ta + 5_000, "fresh work");
        codex_append(codex.path(), "a-new", ta + 6_000, mtimes);
        let got = live_conversation("pty-n", None, &homes).unwrap();
        assert_eq!(got.id.as_deref(), Some("a-own"), "{mtimes:?}: the record doesn't follow it");
        assert!(got.newer_elsewhere, "{mtimes:?}: so the old one is not offered for sure");
        reset_for_tests();
    }
}

#[test]
fn after_a_sister_tile_closed_a_session_no_tile_claimed_still_makes_a_codex_tile_ambiguous() {
    let _serial = serial();
    for mtimes in [Mtimes::Advance, Mtimes::StayAtCreation] {
        reset_for_tests();
        mtimes.rules();
        let s = a_sister_tile_opens_claims_and_closes(mtimes);
        codex_append(s.codex.path(), "a-own", s.b_ended + 1_000, mtimes);
        assert!(!live_conversation("pty-a", None, &s.homes).unwrap().newer_elsewhere, "{mtimes:?}");
        // A third session in the folder, never claimed: it may be A's own `/new`.
        codex_turn(s.codex.path(), "third", &s.cwd, s.b_started + 5_000, "unknown work");
        codex_append(s.codex.path(), "third", s.b_ended + 500, mtimes);
        let got = live_conversation("pty-a", None, &s.homes).unwrap();
        assert_eq!(got.id.as_deref(), Some("a-own"), "{mtimes:?}");
        assert!(got.newer_elsewhere, "{mtimes:?}: only a closed tile's own session is set aside");
        assert!(s.a_started < s.b_started);
        reset_for_tests();
    }
}

// ── Card 3.2a: of the others, at most the first line (Mac) ──────────────

/// A tile's row in a folder of its own, by the Mac's rules.
fn a_waiting_tile(pty: &str) -> (Resumable, i64) {
    reset_for_tests();
    let w = an_older_session(Mtimes::Advance.rules());
    let at = a_tile(&w, pty, None);
    (w, at)
}

/// What the tile is: its conversation, and whether another may be its.
fn seen(w: &Resumable, pty: &str) -> (Option<String>, bool) {
    let got = live_conversation(pty, None, &w.homes).unwrap();
    (got.id, got.newer_elsewhere)
}

#[test]
fn another_conversation_s_messages_say_nothing_about_a_tile() {
    let _serial = serial();
    let (w, t) = a_waiting_tile("pty-m");
    codex_turn(w.codex.path(), "own", &w.cwd, t + 1_000, "the tile's work");
    assert_eq!(seen(&w, "pty-m"), (Some("own".into()), false));
    // Plyloft's own words in a conversation it didn't start: not read, so
    // that one counts like any other.
    let words = format!("x\n\n{}", crate::intake::codex_intake_marker("intake-1"));
    codex_turn(w.codex.path(), "other", &w.cwd, t + 2_000, &words);
    assert_eq!(seen(&w, "pty-m"), (Some("own".into()), true), "can't tell");
    reset_for_tests();
}

/// The second terminal, closed a while ago: the date of its file is enough,
/// whatever its last line says.
#[test]
fn a_closed_second_tile_is_set_aside_by_its_file_s_date_alone() {
    let _serial = serial();
    reset_for_tests();
    let s = a_sister_tile_opens_claims_and_closes(Mtimes::Advance.rules());
    codex_append(s.codex.path(), "a-own", s.b_ended + 1_000, Mtimes::Advance);
    for last in ["{\"type\":\"event_msg\",\"payload\":{}}\n", "{\"timestamp\":\"2999-01-01T00:00:00Z\"}\n", "not json"] {
        let b = codex_file(s.codex.path(), "b-own");
        let text = std::fs::read_to_string(&b).unwrap() + last;
        std::fs::write(&b, text).unwrap();
        set_mtime_ms(&b, s.b_ended - 1);
        let got = live_conversation("pty-a", None, &s.homes).unwrap();
        assert_eq!((got.id.as_deref(), got.newer_elsewhere), (Some("a-own"), false), "{last}");
    }
    // Written after it closed: the first tile may have gone on with it.
    set_mtime_ms(&codex_file(s.codex.path(), "b-own"), s.b_ended + 2_000);
    assert!(live_conversation("pty-a", None, &s.homes).unwrap().newer_elsewhere);
    reset_for_tests();
}

#[test]
fn a_planning_plyloft_marked_is_never_a_tile_s() {
    let _serial = serial();
    let (w, t) = a_waiting_tile("pty-p");
    let plan = codex_file(w.codex.path(), "plan");
    crate::codex_started::began("pty-plan", None, std::path::Path::new(&w.cwd), t + 500);
    codex_turn(w.codex.path(), "plan", &w.cwd, t + 1_000, "no word of Plyloft's here");
    crate::codex_started::wrote("pty-plan", &plan);
    assert_eq!(seen(&w, "pty-p"), (None, false), "the tile hasn't begun");
    codex_turn(w.codex.path(), "own", &w.cwd, t + 2_000, "the tile's work");
    assert_eq!(seen(&w, "pty-p"), (Some("own".into()), false));
    // It goes on, and ends: still Plyloft's.
    set_mtime_ms(&plan, t + 600_000);
    assert_eq!(seen(&w, "pty-p"), (Some("own".into()), false));
    crate::codex_started::ended("pty-plan", t + 600_000);
    assert_eq!(seen(&w, "pty-p"), (Some("own".into()), false));
    // Written again once it had ended: somebody went on with it.
    set_mtime_ms(&plan, t + 700_000);
    assert_eq!(seen(&w, "pty-p"), (Some("own".into()), true));
    reset_for_tests();
}

/// Plyloft started a Codex in the folder and doesn't know yet which
/// conversation is its: one begun meanwhile is neither's for sure.
#[test]
fn a_planning_not_matched_yet_leaves_a_waiting_tile_untold() {
    let _serial = serial();
    let (w, t) = a_waiting_tile("pty-w");
    let folder = std::path::Path::new(&w.cwd);
    crate::codex_started::began("pty-plan", None, folder, t + 500);
    codex_turn(w.codex.path(), "plan", &w.cwd, t + 1_000, "planning");
    assert_eq!(seen(&w, "pty-w"), (None, true), "never a guess");
    crate::codex_started::ended("pty-plan", t + 5_000);
    assert_eq!(seen(&w, "pty-w"), (None, true), "nor once it ended");
    // Matched: the one left is the tile's.
    crate::codex_started::wrote("pty-plan", &codex_file(w.codex.path(), "plan"));
    codex_turn(w.codex.path(), "own", &w.cwd, t + 2_000, "the tile's work");
    set_mtime_ms(&codex_file(w.codex.path(), "plan"), t + 4_000);
    assert_eq!(seen(&w, "pty-w"), (Some("own".into()), false));
    reset_for_tests();
}

/// One begun before or after it ran, or in another folder, is the tile's.
#[test]
fn a_planning_not_matched_yet_stops_only_what_began_while_it_ran() {
    let _serial = serial();
    let (w, t) = a_waiting_tile("pty-e");
    crate::codex_started::began("pty-else", None, w.config.path(), t);
    crate::codex_started::began("pty-plan", None, std::path::Path::new(&w.cwd), t + 1);
    crate::codex_started::ended("pty-plan", t + 500);
    codex_turn(w.codex.path(), "own", &w.cwd, t + 1_000, "the tile's work");
    assert_eq!(seen(&w, "pty-e"), (Some("own".into()), false));
    reset_for_tests();
}

/// The same for an older conversation that got new lines while it ran.
#[test]
fn an_older_conversation_that_grew_while_a_planning_ran_is_not_taken() {
    let _serial = serial();
    let (w, t) = a_waiting_tile("pty-g");
    assert_eq!(seen(&w, "pty-g"), (None, false));
    crate::codex_started::began("pty-plan", None, std::path::Path::new(&w.cwd), t);
    note_input("pty-g", b"\r");
    codex_append(w.codex.path(), "older", t + 1_000, Mtimes::Advance);
    assert_eq!(seen(&w, "pty-g"), (None, true));
    reset_for_tests();
}

/// On Windows, where the file's date can stand still, the planning's own
/// words are still looked for, as before.
#[test]
fn by_the_windows_rules_a_planning_is_still_known_by_its_words() {
    let _serial = serial();
    reset_for_tests();
    let w = an_older_session(Mtimes::StayAtCreation.rules());
    let t = a_tile(&w, "pty-v", None);
    let words = format!("x\n\n{}", crate::intake::codex_intake_marker("intake-1"));
    codex_turn(w.codex.path(), "plan", &w.cwd, t + 1_000, &words);
    assert_eq!(seen(&w, "pty-v"), (None, false));
    reset_for_tests();
}

/// The two Codex sessions Plyloft starts by itself go through one door, and
/// that door marks them.
#[test]
fn every_codex_plyloft_starts_itself_is_marked() {
    let pty = include_str!("pty.rs").replace("\r\n", "\n");
    let at = pty.find("    pub fn spawn_with_capture(").unwrap();
    let body = &pty[at..at + pty[at..].find("\n    }\n").unwrap()];
    let began = body.find("crate::codex_started::began(").expect("marked");
    let ended = body.find("crate::codex_started::ended(").expect("its end");
    assert!(body.find("pty_folder::start(").unwrap() < began && began < ended);
    for (name, file) in [("intake.rs", include_str!("intake.rs")), ("builder.rs", include_str!("builder.rs"))] {
        assert!(file.contains(".spawn_with_capture("), "{name}");
    }
}

// ── 1.179.0 (C2): Claude accounts ───────────────────────────────────────

/// Schema migration (PPVP Tier 2): a row written before Claude accounts
/// reads as Main and writes back without the key; a row on an account keeps
/// it through a write and a read.
#[test]
fn a_row_before_claude_accounts_reads_as_main_and_an_account_round_trips() {
    let old: SessionRow =
        serde_json::from_value(json!({ "id": "r1", "kind": "claude", "cwd": "/p", "startedAt": 5 })).unwrap();
    assert_eq!(old.account, None, "Main");
    assert!(serde_json::to_value(&old).unwrap().get("account").is_none(), "left out while Main");
    let mut r = row("r2", 6);
    r.account = Some("a1b2c3d4".into());
    let v = serde_json::to_value(&r).unwrap();
    assert_eq!(v["account"], "a1b2c3d4");
    let back: SessionRow = serde_json::from_value(v).unwrap();
    assert_eq!(back.account.as_deref(), Some("a1b2c3d4"));
}

/// A test project with Main's folder and one account's, `a1b2c3d4`, under
/// a temporary app config folder (`ai_accounts::test_root`, this thread).
struct TwoAccounts {
    config: tempfile::TempDir,
    _main: tempfile::TempDir,
    _project: tempfile::TempDir,
    homes: CliHomes,
    folder: std::path::PathBuf,
    cwd: String,
    account_dir: std::path::PathBuf,
}

const ACCOUNT: &str = "a1b2c3d4";

fn two_accounts() -> TwoAccounts {
    let config = tempfile::tempdir().unwrap();
    let main = tempfile::tempdir().unwrap();
    let project = tempfile::tempdir().unwrap();
    let folder = crate::platform::canonicalize(project.path()).unwrap();
    let cwd = folder.to_string_lossy().to_string();
    crate::ai_accounts::test_root::set(Some(config.path().to_path_buf()));
    let account_dir = config.path().join("ai-accounts").join("claude").join(ACCOUNT);
    std::fs::create_dir_all(&account_dir).unwrap();
    let homes = CliHomes { claude: Some(main.path().to_path_buf()), codex: None };
    TwoAccounts { config, _main: main, _project: project, homes, folder, cwd, account_dir }
}

/// The orchestrator's consent names Main by its id: that account is there too.
#[test]
fn main_named_by_its_id_is_no_removed_account() {
    let _serial = serial();
    reset_for_tests();
    let t = two_accounts();
    let key = claude_project_key(&t.cwd);
    write(&t._main.path().join(format!("projects/{key}/s-main.jsonl")), &[claude_line(&t.cwd, "what happened")]);
    let on = |account: Option<&str>| resume_check(&t.homes, SessionKind::Claude, "s-main", &t.folder, account);
    assert_eq!((on(None), on(Some("main"))), (ResumeCheck::Ready, ResumeCheck::Ready));
    assert_eq!(on(Some(ACCOUNT)), ResumeCheck::ConversationGone);
}

/// A conversation kept in an account's folder is found for a row recorded
/// on that account, and not for a row recorded on Main: Resume…'s check,
/// History and the project's list all look where the row's account keeps
/// it, and the list says which account that is.
#[test]
fn a_conversation_in_an_accounts_folder_is_found_for_its_row_and_not_for_main() {
    let _serial = serial();
    reset_for_tests();
    let t = two_accounts();
    let key = claude_project_key(&t.cwd);
    write(&t.account_dir.join(format!("projects/{key}/s-acc.jsonl")), &[claude_line(&t.cwd, "tidy the footer")]);
    let on = |account: Option<&str>| resume_check(&t.homes, SessionKind::Claude, "s-acc", &t.folder, account);
    assert_eq!(on(Some(ACCOUNT)), ResumeCheck::Ready);
    assert_eq!(on(None), ResumeCheck::ConversationGone, "Main's folder never holds it");

    record_start_on(t.config.path(), "ws", "pty-acc", SessionKind::Claude, &t.cwd, Some("s-acc".into()), Some(ACCOUNT.into()))
        .unwrap();
    record_start(t.config.path(), "ws", "pty-main", SessionKind::Claude, &t.cwd, Some("s-acc".into())).unwrap();
    reset_for_tests();
    let history = history_all(t.config.path(), &["ws".to_string()], &t.homes);
    let of = |account: Option<&str>| {
        history.sessions.iter().find(|s| s.session.row.account.as_deref() == account).expect("its row")
    };
    assert!(of(Some(ACCOUNT)).resumable && of(Some(ACCOUNT)).gone.is_none());
    assert_eq!(of(Some(ACCOUNT)).session.resume_account, Some(Some(ACCOUNT.to_string())));
    // 1.180.0 (E3, D1): the Main row is the same conversation. Main's folder
    // doesn't have it, so it resumes on the account whose folder has it.
    assert!(of(None).resumable && of(None).gone.is_none());
    assert_eq!(of(None).session.resume_account, Some(Some(ACCOUNT.to_string())));

    let listed = conversations(t.config.path(), "ws", &t.folder, &t.homes);
    let found = listed.iter().find(|c| c.cli_session_id == "s-acc").expect("listed from the account's folder");
    assert_eq!(found.account.as_deref(), Some(ACCOUNT));
    assert_eq!(found.resume_account.as_deref(), Some(ACCOUNT));
    crate::ai_accounts::test_root::set(None);
    reset_for_tests();
}

/// A row whose account was removed (its folder with it) is not resumed on
/// another account: Resume…'s check and History say so, in the words
/// `ai_accounts::ACCOUNT_REMOVED` gives the window. 1.180.0 (Q3): unless its
/// conversation lives on in Main's folder (it was shared with Main): then
/// it resumes on Main.
#[test]
fn a_row_whose_account_was_removed_is_not_resumable() {
    let _serial = serial();
    reset_for_tests();
    let t = two_accounts();
    record_start_on(t.config.path(), "ws", "pty-gone", SessionKind::Claude, &t.cwd, Some("s-gone".into()), Some(ACCOUNT.into()))
        .unwrap();
    reset_for_tests();
    std::fs::remove_dir_all(&t.account_dir).unwrap();
    assert_eq!(
        resume_check(&t.homes, SessionKind::Claude, "s-gone", &t.folder, Some(ACCOUNT)),
        ResumeCheck::AccountRemoved
    );
    let history = history_all(t.config.path(), &["ws".to_string()], &t.homes);
    let row = &history.sessions[0];
    assert_eq!((row.resumable, row.gone), (false, Some(Gone::Account)));
    assert_eq!(row.session.resume_account, Some(Some(ACCOUNT.to_string())), "Main doesn't have it");
    assert_eq!(serde_json::to_value(row).unwrap()["gone"], "account");
    assert_eq!(
        serde_json::to_value(ResumeCheck::AccountRemoved).unwrap(),
        json!({ "kind": "accountRemoved" })
    );
    assert_eq!(crate::ai_accounts::ACCOUNT_REMOVED, "Its account was removed from Plyloft.");
    crate::ai_accounts::test_root::set(None);
    reset_for_tests();
}

// ── 1.180.0 (E3): one conversation, one account, every `sessions/` ──────

/// Q3 (owner, 2026-12-03): a removed account's conversation that lives in
/// Main's folder (Remove takes the links away, Main keeps the files) resumes
/// on Main, with no chooser: History offers Resume and says Main
/// (`resumeAccount: null`), Resume…'s check passes on Main, and a tile asked
/// for no account resumes there.
#[test]
fn a_removed_account_s_conversation_kept_in_main_s_folder_resumes_on_main() {
    let _serial = serial();
    reset_for_tests();
    let t = two_accounts();
    let key = claude_project_key(&t.cwd);
    write(&t.homes.claude.clone().unwrap().join(format!("projects/{key}/s-kept.jsonl")), &[claude_line(&t.cwd, "fix the nav")]);
    record_start_on(t.config.path(), "ws", "pty-kept", SessionKind::Claude, &t.cwd, Some("s-kept".into()), Some(ACCOUNT.into()))
        .unwrap();
    record_end("pty-kept");
    std::fs::remove_dir_all(&t.account_dir).unwrap();

    let history = history_all(t.config.path(), &["ws".to_string()], &t.homes);
    let row = &history.sessions[0];
    assert_eq!(row.session.row.account.as_deref(), Some(ACCOUNT), "the row keeps where it ran");
    assert_eq!((row.resumable, row.gone), (true, None));
    assert_eq!(row.session.resume_account, Some(None), "Main");
    assert_eq!(row.session.resume_last_ran_on, Some(false), "it last ran on the removed account: no S22");
    assert!(row.last_write_at.is_some(), "found in Main's folder");
    let v = serde_json::to_value(row).unwrap();
    assert!(v.get("resumeAccount").is_some_and(|a| a.is_null()), "sent as null: Main");
    assert_eq!(resume_check(&t.homes, SessionKind::Claude, "s-kept", &t.folder, None), ResumeCheck::Ready);
    assert_eq!(account_of_conversation(t.config.path(), "ws", &t.homes, &t.folder, "s-kept"), None);
    crate::ai_accounts::test_root::set(None);
    reset_for_tests();
}

/// D1, F4: an older row of a conversation resumes on the account of its
/// newest row — History, Reopen and a tile asked for no account alike —
/// when that account's folder reaches the transcript (here through a link
/// to Main's project folder, as Continue on leaves it).
#[test]
fn an_older_row_resumes_on_the_account_its_conversation_last_ran_on() {
    let _serial = serial();
    reset_for_tests();
    let t = two_accounts();
    let key = claude_project_key(&t.cwd);
    let main_project = t.homes.claude.clone().unwrap().join(format!("projects/{key}"));
    write(&main_project.join("s-moved.jsonl"), &[claude_line(&t.cwd, "tidy the footer")]);
    std::fs::create_dir_all(t.account_dir.join("projects")).unwrap();
    crate::platform::link(&main_project, &t.account_dir.join(format!("projects/{key}"))).unwrap();

    // First on Main, then continued on the account.
    record_start(t.config.path(), "ws", "pty-main", SessionKind::Claude, &t.cwd, Some("s-moved".into())).unwrap();
    record_end("pty-main");
    std::thread::sleep(std::time::Duration::from_millis(5));
    record_start_on(t.config.path(), "ws", "pty-acc", SessionKind::Claude, &t.cwd, Some("s-moved".into()), Some(ACCOUNT.into()))
        .unwrap();
    record_end("pty-acc");

    let history = history_all(t.config.path(), &["ws".to_string()], &t.homes);
    assert_eq!(history.sessions.len(), 2);
    for s in &history.sessions {
        assert!(s.resumable, "{:?}", s.session.row.account);
        assert_eq!(s.session.resume_account, Some(Some(ACCOUNT.to_string())), "{:?}", s.session.row.account);
        assert_eq!(s.session.resume_last_ran_on, Some(true), "{:?}", s.session.row.account);
    }
    assert_eq!(account_of_conversation(t.config.path(), "ws", &t.homes, &t.folder, "s-moved").as_deref(), Some(ACCOUNT));

    // Reopen: both were open at the quit; the offer keeps one, on the account.
    record_start(t.config.path(), "ws", "pty-main2", SessionKind::Claude, &t.cwd, Some("s-moved".into())).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(5));
    record_start_on(t.config.path(), "ws", "pty-acc2", SessionKind::Claude, &t.cwd, Some("s-moved".into()), Some(ACCOUNT.into()))
        .unwrap();
    assert_eq!(mark_quit(t.config.path()), 2);
    reset_for_tests();
    let offer = reopen_offer_resumable(t.config.path(), "ws", &t.homes);
    assert_eq!(offer.len(), 1);
    assert_eq!(offer[0].resume_account, Some(Some(ACCOUNT.to_string())));
    assert_eq!(offer[0].resume_last_ran_on, Some(true));
    assert_eq!(serde_json::to_value(&offer[0]).unwrap()["resumeAccount"], ACCOUNT);
    crate::ai_accounts::test_root::set(None);
    reset_for_tests();
}

/// F6: a transcript reached from two accounts — Main's own file, and the
/// account's link to Main's project folder — is listed once by Resume…,
/// credited to the account it last ran on; with no row, to Main (first).
#[test]
fn a_conversation_shared_through_a_folder_link_is_listed_once_under_its_last_account() {
    let _serial = serial();
    reset_for_tests();
    let t = two_accounts();
    let key = claude_project_key(&t.cwd);
    let main_project = t.homes.claude.clone().unwrap().join(format!("projects/{key}"));
    write(&main_project.join("s-shared.jsonl"), &[claude_line(&t.cwd, "fix the header")]);
    write(&main_project.join("s-mine.jsonl"), &[claude_line(&t.cwd, "write the tests")]);
    std::fs::create_dir_all(t.account_dir.join("projects")).unwrap();
    crate::platform::link(&main_project, &t.account_dir.join(format!("projects/{key}"))).unwrap();

    let listed = conversations(t.config.path(), "ws", &t.folder, &t.homes);
    let ids: Vec<(&str, Option<&str>)> = {
        let mut ids: Vec<_> = listed.iter().map(|c| (c.cli_session_id.as_str(), c.account.as_deref())).collect();
        ids.sort();
        ids
    };
    assert_eq!(ids, [("s-mine", None), ("s-shared", None)], "once each, on Main while no row says otherwise");

    record_start_on(t.config.path(), "ws", "pty-acc", SessionKind::Claude, &t.cwd, Some("s-shared".into()), Some(ACCOUNT.into()))
        .unwrap();
    record_end("pty-acc");
    let listed = conversations(t.config.path(), "ws", &t.folder, &t.homes);
    let shared: Vec<&Conversation> = listed.iter().filter(|c| c.cli_session_id == "s-shared").collect();
    assert_eq!(shared.len(), 1, "listed once");
    assert_eq!(shared[0].account.as_deref(), Some(ACCOUNT), "credited to the account it last ran on");
    assert_eq!(shared[0].resume_account.as_deref(), Some(ACCOUNT));
    let mine = listed.iter().find(|c| c.cli_session_id == "s-mine").unwrap();
    assert_eq!(mine.resume_account, None);
    assert!(serde_json::to_value(mine).unwrap().get("resumeAccount").is_some_and(|a| a.is_null()), "always sent");
    crate::ai_accounts::test_root::set(None);
    reset_for_tests();
}

/// F5: "open somewhere else" reads every account's `sessions/`, not only
/// the one the conversation resumes on; the pressed session's own pid never
/// counts (`conversation_open_anywhere`, for Continue on).
#[test]
fn a_conversation_open_on_another_account_is_found() {
    let _serial = serial();
    reset_for_tests();
    let t = two_accounts();
    let key = claude_project_key(&t.cwd);
    write(&t.homes.claude.clone().unwrap().join(format!("projects/{key}/s-open.jsonl")), &[claude_line(&t.cwd, "x")]);
    assert_eq!(resume_check(&t.homes, SessionKind::Claude, "s-open", &t.folder, None), ResumeCheck::Ready);
    assert!(!conversation_open_anywhere_in(&t.homes, "s-open", &t.folder, None));

    // A Claude on the other account is in it (this test's own pid: alive).
    let me = std::process::id();
    write(&t.account_dir.join(format!("sessions/{me}.json")), &[json!({"pid": me, "sessionId": "s-open", "cwd": t.cwd})]);
    assert_eq!(resume_check(&t.homes, SessionKind::Claude, "s-open", &t.folder, None), ResumeCheck::Elsewhere);
    assert!(conversation_open_anywhere_in(&t.homes, "s-open", &t.folder, None));
    assert!(!conversation_open_anywhere_in(&t.homes, "s-open", &t.folder, Some(me)), "the pressed session itself");
    assert!(!conversation_open_anywhere_in(&t.homes, "s-other", &t.folder, None), "another conversation");
    crate::ai_accounts::test_root::set(None);
    reset_for_tests();
}

/// Item 3 of the E3 review: should a project folder's real path not
/// resolve, the same conversation reached twice (here: two separate files of
/// one id, Main's and the account's) is still listed once — the newest file.
#[test]
fn the_same_conversation_under_two_paths_is_listed_once() {
    let _serial = serial();
    reset_for_tests();
    let t = two_accounts();
    let key = claude_project_key(&t.cwd);
    let main_file = t.homes.claude.clone().unwrap().join(format!("projects/{key}/s-twice.jsonl"));
    write(&main_file, &[claude_line(&t.cwd, "fix the header")]);
    let hour_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
    std::fs::File::options().write(true).open(&main_file).unwrap().set_modified(hour_ago).unwrap();
    write(&t.account_dir.join(format!("projects/{key}/s-twice.jsonl")), &[claude_line(&t.cwd, "fix the header")]);
    let listed = conversations(t.config.path(), "ws", &t.folder, &t.homes);
    let twice: Vec<&Conversation> = listed.iter().filter(|c| c.cli_session_id == "s-twice").collect();
    assert_eq!(twice.len(), 1, "listed once");
    assert!(twice[0].updated_at > hour_ago.duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64, "the newest file");
    // Two accounts' folders have it and no row says where it ran: Main
    // first, and the window doesn't claim it last ran there.
    assert_eq!(twice[0].resume_account, None);
    assert!(!twice[0].resume_last_ran_on);
    crate::ai_accounts::test_root::set(None);
    reset_for_tests();
}

/// Item 4 of the E3 review: a link whose project key differs from Main's
/// only in letter case (Windows keys are matched without regard to case).
/// On a Mac this is expressible only on a case-insensitive disk (the
/// default); on a case-sensitive one the test has nothing to check.
#[test]
fn a_link_whose_key_differs_only_in_case_is_one_conversation() {
    let _serial = serial();
    reset_for_tests();
    let t = two_accounts();
    let key = claude_project_key(&t.cwd);
    let main_project = t.homes.claude.clone().unwrap().join(format!("projects/{key}"));
    write(&main_project.join("s-case.jsonl"), &[claude_line(&t.cwd, "fix the header")]);
    std::fs::create_dir_all(t.account_dir.join("projects")).unwrap();
    let other_case = key.to_uppercase();
    assert_ne!(other_case, key);
    crate::platform::link(&main_project, &t.account_dir.join(format!("projects/{other_case}"))).unwrap();
    if !t.account_dir.join(format!("projects/{key}")).is_dir() {
        // A case-sensitive disk: the CLI wouldn't find it under this key either.
        crate::ai_accounts::test_root::set(None);
        reset_for_tests();
        return;
    }
    record_start_on(t.config.path(), "ws", "pty-acc", SessionKind::Claude, &t.cwd, Some("s-case".into()), Some(ACCOUNT.into()))
        .unwrap();
    record_end("pty-acc");
    let listed = conversations(t.config.path(), "ws", &t.folder, &t.homes);
    let found: Vec<&Conversation> = listed.iter().filter(|c| c.cli_session_id == "s-case").collect();
    assert_eq!(found.len(), 1, "listed once");
    assert_eq!(found[0].resume_account.as_deref(), Some(ACCOUNT));
    assert!(found[0].resume_last_ran_on);
    crate::ai_accounts::test_root::set(None);
    reset_for_tests();
}

/// 1.193.0: a paused team's chat moved to another account and not opened yet.
/// Its record says so, for Resume team, Reopen all and History alike, also
/// where another workspace on the folder has the newer row.
#[test]
fn a_moved_conversation_is_opened_where_it_was_moved_from_every_list() {
    let _serial = serial();
    reset_for_tests();
    let t = two_accounts();
    let key = claude_project_key(&t.cwd);
    for dir in [t.homes.claude.as_ref().unwrap(), &t.account_dir] {
        write(&dir.join(format!("projects/{key}/s-1.jsonl")), &[claude_line(&t.cwd, "tidy the footer")]);
    }
    let config = t.config.path();
    let start = |ws: &str, pty: &str, account: Option<&str>| {
        record_start_on(config, ws, pty, SessionKind::Claude, &t.cwd, Some("s-1".into()), account.map(str::to_owned)).unwrap();
    };
    start("ws", "pty-1", None);
    std::thread::sleep(std::time::Duration::from_millis(3));
    start("ws2", "pty-2", None);
    assert!(moved(config, "s-1", Some(ACCOUNT)).is_err(), "it is open");
    mark_quit(config);
    reset_for_tests();
    let on = || history_all(config, &["ws".to_string(), "ws2".to_string()], &t.homes).sessions;
    let resumes = |account: Option<&str>| {
        let account = account.map(str::to_owned);
        assert!(on().iter().all(|s| s.session.resume_account == Some(account.clone()) && s.session.resume_last_ran_on == Some(true)));
        assert_eq!(account_of_conversation(config, "ws", &t.homes, &t.folder, "s-1"), account);
        for ws in ["ws", "ws2"] {
            let offer = reopen_offer_resumable(config, ws, &t.homes);
            assert_eq!(offer.iter().map(|s| s.resume_account.clone()).collect::<Vec<_>>(), [Some(account.clone())]);
        }
    };
    resumes(None);
    moved(config, "s-1", Some(ACCOUNT)).unwrap();
    resumes(Some(ACCOUNT));
    // Both rows still say where they ran.
    assert!(on().iter().all(|s| s.session.row.account.is_none()));
    moved(config, "s-1", None).unwrap();
    resumes(None);
    assert!(moved(config, "nobody", None).is_err());
    // 1.193.0: an orchestrator was in it, in whatever project: read, not resumed.
    crate::orchestrator::note(config, "s-1").unwrap();
    assert!(on().iter().all(|s| !s.resumable && s.gone == Some(Gone::Orchestrator)));
    assert!(["ws", "ws2"].iter().all(|ws| reopen_offer_resumable(config, ws, &t.homes).is_empty()));
    crate::ai_accounts::test_root::set(None);
    reset_for_tests();
}

/// Item 5 of the E3 review: two workspaces on the same folder agree on
/// where a conversation last ran — the newest row of any workspace's record
/// wins, in Resume…, History and a tile asked for no account.
#[test]
fn two_workspaces_on_one_folder_agree_on_the_account_a_conversation_last_ran_on() {
    let _serial = serial();
    reset_for_tests();
    let t = two_accounts();
    let key = claude_project_key(&t.cwd);
    let main_project = t.homes.claude.clone().unwrap().join(format!("projects/{key}"));
    write(&main_project.join("s-both.jsonl"), &[claude_line(&t.cwd, "tidy the footer")]);
    std::fs::create_dir_all(t.account_dir.join("projects")).unwrap();
    crate::platform::link(&main_project, &t.account_dir.join(format!("projects/{key}"))).unwrap();
    // On Main in workspace A, later on the account in workspace B.
    record_start(t.config.path(), "ws-a", "pty-a", SessionKind::Claude, &t.cwd, Some("s-both".into())).unwrap();
    record_end("pty-a");
    std::thread::sleep(std::time::Duration::from_millis(5));
    record_start_on(t.config.path(), "ws-b", "pty-b", SessionKind::Claude, &t.cwd, Some("s-both".into()), Some(ACCOUNT.into()))
        .unwrap();
    record_end("pty-b");

    for ws in ["ws-a", "ws-b"] {
        let listed = conversations(t.config.path(), ws, &t.folder, &t.homes);
        let c = listed.iter().find(|c| c.cli_session_id == "s-both").unwrap();
        assert_eq!(c.resume_account.as_deref(), Some(ACCOUNT), "{ws}");
        assert_eq!(account_of_conversation(t.config.path(), ws, &t.homes, &t.folder, "s-both").as_deref(), Some(ACCOUNT), "{ws}");
    }
    let history = history_all(t.config.path(), &["ws-a".to_string(), "ws-b".to_string()], &t.homes);
    assert_eq!(history.sessions.len(), 2);
    for s in &history.sessions {
        assert_eq!(s.session.resume_account, Some(Some(ACCOUNT.to_string())), "{}", s.workspace_id);
    }
    crate::ai_accounts::test_root::set(None);
    reset_for_tests();
}

// ── 1.181.0: Claude's copy of a conversation keeps the tile's name ───────

/// Claude's summary of an earlier conversation, as the first `user` line of
/// a copy (Continue on another account) or after a compaction.
fn summary_line(cwd: &str) -> serde_json::Value {
    json!({
        "type": "user", "isCompactSummary": true, "cwd": cwd, "sessionId": "s",
        "message": {"role": "user", "content": "This session is being continued from a previous conversation that ran out of context."}
    })
}

#[test]
fn claude_s_summary_of_an_earlier_conversation_is_never_a_title_and_marks_a_copy() {
    let dir = tempfile::tempdir().unwrap();
    let t = dir.path().join("copy.jsonl");
    write(&t, &[summary_line("/p"), json!({"type": "assistant", "message": {"role": "assistant", "content": "ok"}})]);
    let f = read_claude(&t);
    assert!(f.continued, "a copy that starts with the summary");
    assert_eq!((f.first_message.as_deref(), f.best()), (None, None), "the summary is Claude's, never a title");
    // The member's next message is theirs; the file is still a copy.
    write(&t, &[summary_line("/p"), claude_line("/p", "now add the tests")]);
    let f = read_claude(&t);
    assert!(f.continued);
    assert_eq!(f.first_message.as_deref(), Some("now add the tests"));
    // Compacted in the same file: the member's first message comes first.
    write(&t, &[claude_line("/p", "fix the footer"), summary_line("/p"), claude_line("/p", "go on")]);
    let f = read_claude(&t);
    assert!(!f.continued, "the same conversation, compacted where it is");
    assert_eq!(f.first_message.as_deref(), Some("fix the footer"));
}

#[test]
fn a_tile_that_follows_claude_s_copy_of_its_conversation_keeps_its_title_whatever_gave_it() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let claude = tempfile::tempdir().unwrap();
    let homes = CliHomes { claude: Some(claude.path().to_path_buf()), codex: None };
    let projects = claude.path().join("projects/-p");
    let now_in = |id: &str| write(&claude.path().join("sessions/4242.json"), &[json!({"pid": 4242, "sessionId": id})]);

    // The owner's case: the name came by itself, from the first message.
    let first = record_start(config.path(), "ws", "pty-k", SessionKind::Claude, "/p", Some("s-1".into())).unwrap();
    write(&projects.join("s-1.jsonl"), &[claude_line("/p", "filone 1 - Lark PPC")]);
    let v = refresh_title("pty-k", Some(4242), &homes).unwrap();
    assert_eq!((v.title.as_deref(), v.title_source), (Some("Filone 1 - Lark PPC"), Some(TitleSource::FirstMessage)));
    // Continue on: Claude goes on in a copy that starts with its summary.
    now_in("s-2");
    write(&projects.join("s-2.jsonl"), &[summary_line("/p")]);
    let v = refresh_title("pty-k", Some(4242), &homes).unwrap();
    assert!(v.followed && !v.conversation_named);
    assert_ne!(v.row_id, first);
    assert_eq!((v.title.as_deref(), v.title_source), (Some("Filone 1 - Lark PPC"), Some(TitleSource::FirstMessage)));
    // The member writes on in the copy: still the same name.
    write(&projects.join("s-2.jsonl"), &[summary_line("/p"), claude_line("/p", "now the campaign report")]);
    let v = refresh_title("pty-k", Some(4242), &homes).unwrap();
    assert_eq!(v.title.as_deref(), Some("Filone 1 - Lark PPC"));
    // And back, and again: a copy of the copy, even with Claude's own title.
    now_in("s-3");
    write(&projects.join("s-3.jsonl"), &[
        summary_line("/p"),
        json!({"type": "ai-title", "sessionId": "s-3", "aiTitle": "Campaign report"}),
    ]);
    let v = refresh_title("pty-k", Some(4242), &homes).unwrap();
    assert!(v.followed);
    assert_eq!(v.title.as_deref(), Some("Filone 1 - Lark PPC"));
    now_in("s-4");
    write(&projects.join("s-4.jsonl"), &[summary_line("/p")]);
    assert_eq!(refresh_title("pty-k", Some(4242), &homes).unwrap().title.as_deref(), Some("Filone 1 - Lark PPC"));
    // A tile resumed on the copy (Resume…, History, the next Continue on)
    // starts with that name.
    record_start(config.path(), "ws", "pty-r", SessionKind::Claude, "/p", Some("s-4".into())).unwrap();
    let resumed = list(config.path(), "ws").into_iter().find(|s| s.row.pty_id.as_deref() == Some("pty-r")).unwrap();
    assert_eq!(resumed.row.title.as_deref(), Some("Filone 1 - Lark PPC"));
    record_end("pty-r");
    // A name the member gives inside Claude still wins.
    write(&projects.join("s-4.jsonl"), &[
        summary_line("/p"),
        json!({"type": "custom-title", "sessionId": "s-4", "customTitle": "Lark PPC, phase 2"}),
    ]);
    let v = refresh_title("pty-k", Some(4242), &homes).unwrap();
    assert_eq!((v.title.as_deref(), v.title_source), (Some("Lark PPC, phase 2"), Some(TitleSource::User)));
    reset_for_tests();
}

/// What a team called a chat is for that conversation, and never a title.
#[test]
fn a_team_s_name_stays_with_its_conversation_and_is_never_the_member_s() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let claude = tempfile::tempdir().unwrap();
    let homes = CliHomes { claude: Some(claude.path().to_path_buf()), codex: None };
    let projects = claude.path().join("projects/-p");
    let now_in = |id: &str| write(&claude.path().join("sessions/4242.json"), &[json!({"pid": 4242, "sessionId": id})]);
    let of = |id: &str| list(config.path(), "ws").into_iter().find(|s| s.row.cli_session_id.as_deref() == Some(id)).unwrap().row;
    let name = Some("Worker 1 · ALPHA.md");

    record_start(config.path(), "ws", "pty-t", SessionKind::Claude, "/p", Some("t-1".into())).unwrap();
    write(&projects.join("t-1.jsonl"), &[claude_line("/p", "write the file")]);
    assert!(name_from_team(config.path(), "ws", Some("pty-t"), None, name.unwrap()).unwrap());
    let v = refresh_title("pty-t", Some(4242), &homes).unwrap();
    assert_eq!((v.team_name.as_deref(), v.title.as_deref(), v.title_source), (name, Some("Write the file"), Some(TitleSource::FirstMessage)));
    assert!(!of("t-1").awaiting_name);
    // Claude's copy goes on with it; a /clear doesn't.
    now_in("t-2");
    write(&projects.join("t-2.jsonl"), &[summary_line("/p")]);
    let v = refresh_title("pty-t", Some(4242), &homes).unwrap();
    assert!(v.continued && v.team_name.as_deref() == name);
    now_in("t-3");
    write(&projects.join("t-3.jsonl"), &[claude_line("/p", "something else")]);
    let v = refresh_title("pty-t", Some(4242), &homes).unwrap();
    assert!(v.followed && !v.continued && v.team_name.is_none());
    assert_eq!(of("t-2").team_name.as_deref(), name, "the old one keeps it");
    // Resumed, it has it again; and a closed one is found by its conversation.
    record_start(config.path(), "ws", "pty-u", SessionKind::Claude, "/p", Some("t-2".into())).unwrap();
    assert_eq!(list(config.path(), "ws").iter().find(|s| s.row.pty_id.as_deref() == Some("pty-u")).unwrap().row.team_name.as_deref(), name);
    assert!(name_from_team(config.path(), "ws", None, Some("t-1"), "Reviewer").unwrap());
    assert_eq!(of("t-1").team_name.as_deref(), Some("Reviewer"));
    assert!(!name_from_team(config.path(), "ws", None, Some("nobody"), "Reviewer").unwrap());
    // Written before it was there, by an older Plyloft, or wrongly: it loads.
    let old = json!({"id": "a", "kind": "claude", "cwd": "/p", "startedAt": 1});
    let read = |v: serde_json::Value| serde_json::from_value::<SessionRow>(v).unwrap();
    assert!(read(old.clone()).team_name.is_none());
    assert_eq!(serde_json::to_value(read(old.clone())).unwrap().get("teamName"), None, "and isn't written without one");
    let mut odd = old;
    odd["teamName"] = json!(7);
    assert!(read(odd).team_name.is_none());
    reset_for_tests();
}

#[test]
fn claude_s_own_title_and_the_member_s_name_go_with_the_copy_but_not_into_a_clear() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let claude = tempfile::tempdir().unwrap();
    let homes = CliHomes { claude: Some(claude.path().to_path_buf()), codex: None };
    let projects = claude.path().join("projects/-p");
    let now_in = |id: &str| write(&claude.path().join("sessions/4242.json"), &[json!({"pid": 4242, "sessionId": id})]);

    record_start(config.path(), "ws", "pty-c", SessionKind::Claude, "/p", Some("c-1".into())).unwrap();
    write(&projects.join("c-1.jsonl"), &[
        claude_line("/p", "plan the launch"),
        json!({"type": "ai-title", "sessionId": "c-1", "aiTitle": "Launch plan"}),
    ]);
    assert_eq!(refresh_title("pty-c", Some(4242), &homes).unwrap().title.as_deref(), Some("Launch plan"));
    // A whole copy, with no summary: it opens with the very same message.
    now_in("c-2");
    write(&projects.join("c-2.jsonl"), &[claude_line("/p", "plan the launch")]);
    let v = refresh_title("pty-c", Some(4242), &homes).unwrap();
    assert!(v.followed && v.continued, "the window passes the kept name to the copy (`/rename`)");
    assert_eq!((v.title.as_deref(), v.title_source), (Some("Launch plan"), Some(TitleSource::Cli)));
    // A copy of that, starting with the summary.
    now_in("c-3");
    write(&projects.join("c-3.jsonl"), &[summary_line("/p")]);
    let v = refresh_title("pty-c", Some(4242), &homes).unwrap();
    assert!(v.followed && v.continued);
    // A look that doesn't move is no follow.
    assert!(!refresh_title("pty-c", Some(4242), &homes).unwrap().continued);
    assert_eq!((v.title.as_deref(), v.title_source), (Some("Launch plan"), Some(TitleSource::Cli)));
    // A /clear: a new conversation, a title of its own (as before).
    now_in("c-4");
    write(&projects.join("c-4.jsonl"), &[claude_line("/p", "write the changelog")]);
    let v = refresh_title("pty-c", Some(4242), &homes).unwrap();
    assert!(v.followed && !v.continued);
    assert_eq!((v.title.as_deref(), v.title_source), (Some("Write the changelog"), Some(TitleSource::FirstMessage)));
    // The member's own name goes into the copy, and is passed to it again
    // (`conversation_named` false: the window types `/rename`).
    rename("pty-c", "Changelog").unwrap();
    now_in("c-5");
    write(&projects.join("c-5.jsonl"), &[summary_line("/p")]);
    let v = refresh_title("pty-c", Some(4242), &homes).unwrap();
    assert!(v.followed && !v.conversation_named);
    assert_eq!((v.title.as_deref(), v.title_source), (Some("Changelog"), Some(TitleSource::User)));
    reset_for_tests();
}

#[test]
fn pencil_name_survives_a_stale_custom_title_on_the_other_account_and_after_reopen() {
    let _serial = serial();
    reset_for_tests();
    let t = two_accounts();
    let key = claude_project_key(&t.cwd);
    let main = t.homes.claude.clone().unwrap().join(format!("projects/{key}"));
    let custom = |name: &str| json!({"type": "custom-title", "customTitle": name});
    write(&main.join("origin.jsonl"), &[claude_line(&t.cwd, "review the footer"), custom("Old CLI title")]);
    std::fs::create_dir_all(t.account_dir.join("projects")).unwrap();
    crate::platform::link(&main, &t.account_dir.join(format!("projects/{key}"))).unwrap();
    let config = t.config.path();
    record_start(config, "ws", "p1", SessionKind::Claude, &t.cwd, Some("origin".into())).unwrap();
    rename("p1", "Release review").unwrap();
    // Closing before the idle prompt can pass the name must not roll back the edit.
    record_end("p1");
    record_start_on(config, "ws", "p2", SessionKind::Claude, &t.cwd, Some("origin".into()), Some(ACCOUNT.into())).unwrap();
    write(&t.account_dir.join("sessions/4242.json"), &[json!({"pid": 4242, "sessionId": "copy"})]);
    let copy = main.join("copy.jsonl");
    write(&copy, &[summary_line(&t.cwd), custom("Old CLI title")]);
    let moved = refresh_title("p2", Some(4242), &t.homes).unwrap();
    assert!(moved.followed && moved.continued);
    assert_eq!(moved.title.as_deref(), Some("Release review"));
    name_passed("p2", "Release review").unwrap();
    // A submitted command is not yet a transcript update.
    assert_eq!(refresh_title("p2", Some(4242), &t.homes).unwrap().title.as_deref(), Some("Release review"));
    assert_eq!(mark_quit(config), 1);
    reset_for_tests();
    let offer = reopen_offer_resumable(config, "ws", &t.homes);
    assert_eq!(offer[0].row.title.as_deref(), Some("Release review"));
    let options = conversations(config, "ws", &t.folder, &t.homes);
    assert_eq!(options.iter().find(|c| c.cli_session_id == "copy").unwrap().title.as_deref(), Some("Release review"));
    let history = history_all(config, &["ws".into()], &t.homes);
    assert!(history.sessions.iter().any(|s| s.session.row.cli_session_id.as_deref() == Some("copy")
        && s.session.row.title.as_deref() == Some("Release review")));
    record_start_on(config, "ws", "p3", SessionKind::Claude, &t.cwd, Some("copy".into()), Some(ACCOUNT.into())).unwrap();
    let read = || refresh_title("p3", None, &t.homes).unwrap().title.unwrap();
    assert_eq!(read(), "Release review");
    write(&copy, &[summary_line(&t.cwd), custom("Release review")]);
    assert_eq!(read(), "Release review");
    write(&copy, &[summary_line(&t.cwd), custom("Later CLI rename")]);
    assert_eq!(read(), "Later CLI rename");

    // On the return trip, first see the acknowledged source, then an older copy.
    rename("p3", "Second review").unwrap();
    name_passed("p3", "Second review").unwrap();
    write(&copy, &[summary_line(&t.cwd), custom("Second review")]);
    assert_eq!(read(), "Second review");
    record_end("p3");
    record_start(config, "ws", "p4", SessionKind::Claude, &t.cwd, Some("copy".into())).unwrap();
    assert_eq!(refresh_title("p4", None, &t.homes).unwrap().title.as_deref(), Some("Second review"));
    let now_in = |id: &str| write(&t.homes.claude.as_ref().unwrap().join("sessions/4243.json"),
        &[json!({"pid": 4243, "sessionId": id})]);
    now_in("back");
    write(&main.join("back.jsonl"), &[summary_line(&t.cwd), custom("Old CLI title")]);
    let back = || refresh_title("p4", Some(4243), &t.homes).unwrap().title.unwrap();
    assert_eq!(back(), "Second review");
    use_automatic_name("p4").unwrap();
    assert_eq!(back(), "Old CLI title");
    rename("p4", "Local edit").unwrap();
    now_in("unrelated");
    write(&main.join("unrelated.jsonl"), &[claude_line(&t.cwd, "different task"), custom("Other chat")]);
    assert_eq!(back(), "Other chat");
    crate::ai_accounts::test_root::set(None);
    reset_for_tests();
}

#[test]
fn resume_lists_claude_s_copy_under_the_name_its_tile_kept() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let claude = tempfile::tempdir().unwrap();
    let project = tempfile::tempdir().unwrap();
    let folder = crate::platform::canonicalize(project.path()).unwrap();
    let cwd = folder.to_string_lossy().to_string();
    let homes = CliHomes { claude: Some(claude.path().to_path_buf()), codex: None };
    let dir = claude.path().join("projects").join(claude_project_key(&cwd));

    record_start(config.path(), "ws", "pty-l", SessionKind::Claude, &cwd, Some("k-orig".into())).unwrap();
    write(&dir.join("k-orig.jsonl"), &[claude_line(&cwd, "filone 1 - Lark PPC")]);
    refresh_title("pty-l", Some(4242), &homes).unwrap();
    // Continue on: the copy, with nothing of the member's yet.
    write(&claude.path().join("sessions/4242.json"), &[json!({"pid": 4242, "sessionId": "k-copy"})]);
    write(&dir.join("k-copy.jsonl"), &[summary_line(&cwd)]);
    refresh_title("pty-l", Some(4242), &homes).unwrap();
    // A copy the record knows nothing of: nothing to name it by.
    write(&dir.join("k-stray.jsonl"), &[summary_line(&cwd)]);

    let listed = conversations(config.path(), "ws", &folder, &homes);
    let copy = listed.iter().find(|c| c.cli_session_id == "k-copy").expect("the copy is listed");
    assert_eq!(copy.title.as_deref(), Some("Filone 1 - Lark PPC"));
    assert!(copy.live);
    assert!(listed.iter().all(|c| c.cli_session_id != "k-stray"), "never under the summary's words");
    assert!(listed.iter().all(|c| !c.title.as_deref().unwrap_or_default().starts_with("This session is being continued")));
    // History names the copy's row the same.
    let rows = list(config.path(), "ws");
    let row = rows.iter().find(|s| s.row.cli_session_id.as_deref() == Some("k-copy")).unwrap();
    assert_eq!(row.row.title.as_deref(), Some("Filone 1 - Lark PPC"));
    reset_for_tests();
}

// ── 1.181.0 (Windows walk): Claude under the PTY's child ────────────────

/// A process that stays alive for the test.
fn alive_process() -> std::process::Child {
    #[cfg(windows)]
    {
        crate::platform::new_command("cmd").args(["/d", "/c", "ping -n 30 127.0.0.1 >nul"]).spawn().unwrap()
    }
    #[cfg(not(windows))]
    {
        crate::platform::new_command("/bin/sleep").arg("30").spawn().unwrap()
    }
}

#[test]
fn claude_s_own_pid_is_the_pty_child_s_or_the_one_process_of_the_tile_that_is_claude_in_its_folder() {
    let claude = tempfile::tempdir().unwrap();
    let sessions = claude.path().join("sessions");
    let folder = tempfile::tempdir().unwrap();
    let cwd = folder.path();
    let elsewhere = tempfile::tempdir().unwrap();
    // The tile was spawned a minute ago; its Claude started just after.
    let spawn = chrono::Utc::now().timestamp_millis() - 60_000;
    let fresh = spawn + 500;
    let file = |pid: u32, named: u32, at: &std::path::Path, started: Option<i64>| {
        let mut v = json!({"pid": named, "sessionId": format!("s-{pid}"), "cwd": at.to_string_lossy()});
        if let Some(started) = started {
            v["startedAt"] = json!(started);
        }
        write(&sessions.join(format!("{pid}.json")), &[v])
    };
    // This test's own process and one it starts stand for live Claudes.
    let me = std::process::id();
    let mut other = alive_process();
    let second = other.id();
    // The PTY's child: no live process of that number.
    let root = u32::MAX - 3;
    let since = Some(spawn);

    assert_eq!(claude_session_pid(&sessions, root, &[root, me], cwd, since), None, "no file at all");
    // (b) only a process under the child has one, in the tile's folder.
    file(me, me, cwd, Some(fresh));
    assert_eq!(claude_session_pid(&sessions, root, &[root, me], cwd, since), Some(me));
    assert_eq!(resolve_claude_pid(&sessions, root, cwd, since, || vec![root, me]), me);
    // When the tile's spawn isn't known, nothing proves it is the tile's.
    assert_eq!(claude_session_pid(&sessions, root, &[root, me], cwd, None), None);
    // (c) a process that isn't the tile's never counts.
    assert_eq!(claude_session_pid(&sessions, root, &[root], cwd, since), None);
    assert_eq!(resolve_claude_pid(&sessions, root, cwd, since, || vec![root]), root, "as before");
    // Nor one in another folder.
    assert_eq!(claude_session_pid(&sessions, root, &[root, me], elsewhere.path(), since), None);
    // (d) two of them: can't tell, as before.
    file(second, second, cwd, Some(fresh));
    assert_eq!(claude_session_pid(&sessions, root, &[root, me, second], cwd, since), None);
    assert_eq!(resolve_claude_pid(&sessions, root, cwd, since, || vec![root, me, second]), root);
    // (e) a file that names another pid than its own is no process's.
    file(second, me, cwd, Some(fresh));
    assert_eq!(claude_session_pid(&sessions, root, &[root, me, second], cwd, since), Some(me));
    // (f) review S2-2, as on Windows: a file left by a Claude killed before
    // this tile started, whose pid now belongs to another live process of
    // the tile (a `git.exe`, a `conhost`): stale, never taken.
    file(second, second, cwd, Some(spawn - 3_600_000));
    file(me, me, cwd, Some(spawn - 3_600_000));
    assert_eq!(claude_session_pid(&sessions, root, &[root, me, second], cwd, since), None);
    // A file with no `startedAt` doesn't prove it either.
    file(me, me, cwd, None);
    assert_eq!(claude_session_pid(&sessions, root, &[root, me], cwd, since), None);
    // Within the slack of the spawn's note: the tile's.
    file(me, me, cwd, Some(spawn - SESSION_FILE_SLACK_MS / 2));
    assert_eq!(claude_session_pid(&sessions, root, &[root, me], cwd, since), Some(me));
    // (a) the child's own file: the child, as before (with no `startedAt`,
    // or a fresh one); the tile's processes are not even read.
    file(root, root, cwd, None);
    assert_eq!(claude_session_pid(&sessions, root, &[root, me], cwd, since), Some(root));
    assert_eq!(resolve_claude_pid(&sessions, root, cwd, since, || -> Vec<u32> { panic!("not read") }), root);
    file(root, root, cwd, Some(fresh));
    assert_eq!(claude_session_pid(&sessions, root, &[root], cwd, since), Some(root));
    // The child's own file, but older than the tile: a reused pid's.
    file(root, root, cwd, Some(spawn - 3_600_000));
    assert_eq!(claude_session_pid(&sessions, root, &[root], cwd, since), None);
    assert_eq!(claude_session_pid(&sessions, root, &[root], cwd, None), Some(root), "no spawn known: as before");
    let _ = other.kill();
    let _ = other.wait();
}

/// Two Claude tiles at once in one folder share Claude's project folder too:
/// each one's conversation is read by its own process, never by which file
/// there was written last, so one's `/resume` or `/clear` is never the other's.
#[test]
fn two_claude_tiles_in_one_folder_each_keep_their_own_conversation() {
    let claude = tempfile::tempdir().unwrap();
    let folder = tempfile::tempdir().unwrap();
    let homes = CliHomes { claude: Some(claude.path().to_path_buf()), codex: None };
    let spawn = chrono::Utc::now().timestamp_millis() - 60_000;
    let cwd = folder.path().to_string_lossy().to_string();
    let now_in = |pid: u32, id: &str| {
        write(&claude.path().join(format!("sessions/{pid}.json")), &[json!({"pid": pid, "sessionId": id, "cwd": cwd, "startedAt": spawn + 500})]);
        write(&claude.path().join("projects").join(claude_project_key(&cwd)).join(format!("{id}.jsonl")), &[json!({"type": "user"})]);
    };
    let current = |pid: u32| claude_current_session(&homes, None, Some(pid), folder.path(), Some(spawn));
    let (one, two) = (u32::MAX - 5, u32::MAX - 6);
    now_in(one, "first");
    now_in(two, "second");
    assert_eq!((current(one).as_deref(), current(two).as_deref()), (Some("first"), Some("second")));
    // The second moves on: its file is the newest there, and still only its.
    now_in(two, "third");
    assert_eq!((current(one).as_deref(), current(two).as_deref()), (Some("first"), Some("third")));
}

/// Review S2-2 through the tile: a stale file under the PTY child's own pid
/// is never read as the tile's conversation.
#[test]
fn a_tile_never_follows_a_stale_session_file_left_under_its_pid() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let claude = tempfile::tempdir().unwrap();
    let homes = CliHomes { claude: Some(claude.path().to_path_buf()), codex: None };
    record_start(config.path(), "ws", "pty-s", SessionKind::Claude, "/p", Some("s-mine".into())).unwrap();
    write(&claude.path().join("projects/-p/s-mine.jsonl"), &[claude_line("/p", "fix the footer")]);
    let long_ago = chrono::Utc::now().timestamp_millis() - 3_600_000;
    write(&claude.path().join("sessions/4343.json"), &[json!({"pid": 4343, "sessionId": "s-old", "startedAt": long_ago})]);
    write(&claude.path().join("projects/-p/s-old.jsonl"), &[claude_line("/p", "an old chat")]);
    let v = refresh_title("pty-s", Some(4343), &homes).unwrap();
    assert!(!v.followed);
    assert_eq!((v.cli_session_id.as_deref(), v.title.as_deref()), (Some("s-mine"), Some("Fix the footer")));
    // Claude writes its own file: followed.
    let now = chrono::Utc::now().timestamp_millis();
    write(&claude.path().join("sessions/4343.json"), &[json!({"pid": 4343, "sessionId": "s-new", "startedAt": now})]);
    write(&claude.path().join("projects/-p/s-new.jsonl"), &[claude_line("/p", "header spacing")]);
    assert!(refresh_title("pty-s", Some(4343), &homes).unwrap().followed);
    reset_for_tests();
}

/// A shell that leads its own session, its pid, and the one of its `sleep`.
#[cfg(target_os = "macos")]
fn a_session_with_a_child() -> (std::process::Child, u32, u32) {
    use std::os::unix::process::CommandExt;
    // The PTY's child leads its own session, as portable-pty's does.
    let mut command = crate::platform::new_command("/bin/sh");
    command.args(["-c", "sleep 60 & wait"]);
    // SAFETY: only `setsid` between fork and exec.
    unsafe {
        command.pre_exec(|| {
            libc::setsid();
            Ok(())
        });
    }
    let child = command.spawn().unwrap();
    let root = child.id();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    let under = loop {
        if let Some(p) = crate::pty::tile_pids_of(root).into_iter().find(|p| *p != root) {
            break p;
        }
        assert!(std::time::Instant::now() < deadline, "the sleep never showed in the child's session");
        std::thread::sleep(std::time::Duration::from_millis(25));
    };
    (child, root, under)
}

/// Its own Claude's file is there but can't be read just then, and a script's
/// `claude -p` runs under it in the same folder: neither a terminal nor a
/// Builder is taken there.
#[cfg(target_os = "macos")]
#[test]
fn a_claude_of_a_script_is_never_taken_for_the_one_whose_file_cannot_be_read() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let claude = tempfile::tempdir().unwrap();
    let homes = CliHomes { claude: Some(claude.path().to_path_buf()), codex: None };
    let (mut child, root, under) = a_session_with_a_child();
    record_start(config.path(), "ws", "pty-r", SessionKind::Claude, "/p", Some("r-mine".into())).unwrap();
    for (id, text) in [("r-mine", "fix the footer"), ("r-script", "a script's question")] {
        write(&claude.path().join(format!("projects/-p/{id}.jsonl")), &[claude_line("/p", text)]);
    }
    let started = chrono::Utc::now().timestamp_millis();
    let file = |pid: u32, id: &str| {
        write(&claude.path().join(format!("sessions/{pid}.json")), &[json!({"pid": pid, "sessionId": id, "cwd": "/p", "startedAt": started})])
    };
    let own = claude.path().join(format!("sessions/{root}.json"));
    let builder = crate::builder::LiveClaude {
        key: "c1".into(),
        workspace_id: "ws".into(),
        pty_id: "pty-c1".into(),
        account: None,
        conversation: Some("r-mine".into()),
        started,
    };
    let builder_in = || crate::builder_conversation::now_in(&homes, &builder, Some(root), "/p");
    file(under, "r-script");
    // Half written, then not readable at all.
    std::fs::write(&own, "{\"pid\": ").unwrap();
    assert_eq!(builder_in(), None);
    assert!(!refresh_title("pty-r", Some(root), &homes).unwrap().followed);
    std::fs::remove_file(&own).unwrap();
    std::fs::create_dir(&own).unwrap();
    assert_eq!(builder_in(), None);
    let v = refresh_title("pty-r", Some(root), &homes).unwrap();
    assert_eq!((v.followed, v.cli_session_id.as_deref()), (false, Some("r-mine")));
    std::fs::remove_dir(&own).unwrap();
    // Read again: its own. With no file of its own, the one under it.
    file(root, "r-mine");
    assert_eq!(builder_in().as_deref(), Some("r-mine"));
    std::fs::remove_file(&own).unwrap();
    assert_eq!(builder_in().as_deref(), Some("r-script"));
    // SAFETY: the session this test started.
    unsafe {
        libc::killpg(root as i32, libc::SIGKILL);
    }
    let _ = child.wait();
    reset_for_tests();
}

/// The whole way on the Mac: a tile whose Claude runs under a shell that
/// didn't `exec` it follows a `/clear` from Claude's own file.
#[cfg(target_os = "macos")]
#[test]
fn a_live_claude_tile_follows_its_conversation_from_the_file_of_a_claude_under_its_child() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let claude = tempfile::tempdir().unwrap();
    let homes = CliHomes { claude: Some(claude.path().to_path_buf()), codex: None };
    let (mut child, root, under) = a_session_with_a_child();
    record_start(config.path(), "ws", "pty-u", SessionKind::Claude, "/p", Some("u-old".into())).unwrap();
    write(&claude.path().join("projects/-p/u-old.jsonl"), &[claude_line("/p", "fix the footer")]);
    let started = chrono::Utc::now().timestamp_millis();
    write(
        &claude.path().join("sessions").join(format!("{under}.json")),
        &[json!({"pid": under, "sessionId": "u-new", "cwd": "/p", "startedAt": started})],
    );
    write(&claude.path().join("projects/-p/u-new.jsonl"), &[claude_line("/p", "header spacing")]);
    let v = refresh_title("pty-u", Some(root), &homes).unwrap();
    assert!(v.followed, "the conversation named by Claude's own file");
    assert_eq!(v.cli_session_id.as_deref(), Some("u-new"));
    // SAFETY: the session this test started.
    unsafe {
        libc::killpg(root as i32, libc::SIGKILL);
    }
    let _ = child.wait();
    reset_for_tests();
}

#[test]
fn reopen_preserves_unmatched_codex_alongside_three_identified_sessions() {
    let _serial = serial();
    reset_for_tests();
    let w = an_older_session(Mtimes::Advance);
    let cfg = w.config.path();
    for (pty, kind, id) in [
        ("one", SessionKind::Claude, Some("A")),
        ("two", SessionKind::Claude, Some("B")),
        ("three", SessionKind::Codex, Some("older")),
        ("four", SessionKind::Codex, None),
        ("five", SessionKind::Codex, None),
        ("empty", SessionKind::Codex, None),
    ] {
        record_start(cfg, "ws", pty, kind, &w.cwd, id.map(String::from)).unwrap();
    }
    rename("four", "Second review").unwrap();
    note_input("five", b"\r");
    mark_quit(cfg);
    reset_for_tests();
    let offered = reopen_offer(cfg, "ws");
    assert_eq!(offered.len(), 5);
    let recover = reopen_offer_resumable(cfg, "ws", &w.homes);
    assert_eq!(recover.iter().filter(|s| s.row.cli_session_id.is_none()).count(), 2);
    assert!(recover.iter().any(|s| s.row.title.as_deref() == Some("Second review")));
    assert!(reopen_dismiss(cfg, "ws").unwrap());
    assert!(reopen_offer(cfg, "ws").is_empty());
}

#[test]
fn codex_picker_keeps_the_earlier_pencil_name_by_id_even_when_the_cli_echoes_it() {
    let _serial = serial();
    reset_for_tests();
    let w = an_older_session(Mtimes::Advance);
    a_tile(&w, "original", Some("older"));
    rename("original", "Safety check").unwrap();
    name_passed("original", "Safety check").unwrap();
    write(&w.codex.path().join("session_index.jsonl"), &[
        json!({"id":"older", "thread_name":"Safety check"}),
    ]);
    record_end("original");
    let started = a_tile(&w, "fresh", None);
    assert!(refresh_title("fresh", None, &w.homes).unwrap().cli_session_id.is_none());
    note_input("fresh", b"\r");
    codex_append(w.codex.path(), "older", started + 1000, Mtimes::Advance);
    let tile = refresh_title("fresh", None, &w.homes).unwrap();
    assert_eq!(tile.cli_session_id.as_deref(), Some("older"));
    assert_eq!(tile.title.as_deref(), Some("Safety check"));
    let cfg = w.config.path();
    mark_quit(cfg);
    reset_for_tests();
    let offered = reopen_offer_resumable(cfg, "ws", &w.homes);
    assert_eq!(offered.len(), 1);
    assert_eq!(offered[0].row.title.as_deref(), Some("Safety check"));
    assert!(offered[0].row.resumed_from.is_some());
    assert!(!offered[0].row.awaiting_name);
}

#[test]
fn an_unmatched_old_tile_cannot_hide_a_verified_codex_thread_name() {
    let _serial = serial();
    reset_for_tests();
    let w = an_older_session(Mtimes::Advance);
    a_tile(&w, "unidentified", None);
    rename("unidentified", "Review").unwrap();
    name_passed("unidentified", "Review").unwrap();
    record_end("unidentified");
    write(&w.codex.path().join("session_index.jsonl"), &[
        json!({"id":"older", "thread_name":"Review"}),
    ]);
    let started = a_tile(&w, "fresh", None);
    refresh_title("fresh", None, &w.homes).unwrap();
    note_input("fresh", b"\r");
    codex_append(w.codex.path(), "older", started + 1000, Mtimes::Advance);
    let tile = refresh_title("fresh", None, &w.homes).unwrap();
    assert_eq!(tile.cli_session_id.as_deref(), Some("older"));
    assert_eq!(tile.title.as_deref(), Some("Review"));
    // The title came from this conversation. The old tile has no proven id.
    assert!(list(w.config.path(), "ws").iter().all(|s| s.row.resumed_from.is_none()));
}

#[test]
fn codex_changes_once_per_generation_and_quits_without_the_old_identity() {
    let _serial = serial();
    reset_for_tests();
    let w = an_older_session(Mtimes::Advance);
    let cfg = w.config.path();
    a_tile(&w, "p", Some("older"));
    rename("p", "Security").unwrap();
    name_passed("p", "Security").unwrap();
    note_input("p", b"\r");
    assert!(switch_codex("p", 1, Some(100)).unwrap());
    assert!(!switch_codex("p", 1, None).unwrap());
    let after = refresh_title("p", None, &w.homes).unwrap();
    assert_eq!(after.cli_session_id, None);
    assert_eq!(after.title, None);
    assert!(rename_at("p", "Wrong", 0).is_err());
    assert!(name_passed_at("p", "Wrong", 0).is_err());
    assert!(switch_codex("p", 2, None).unwrap());
    assert!(switch_codex("p", 1, None).is_err());
    let rows = list(cfg, "ws");
    assert_eq!(rows.len(), 2);
    let old = &rows.iter().find(|r| !r.live).unwrap().row;
    assert_eq!(old.title.as_deref(), Some("Security"));
    assert_eq!(old.cli_session_id.as_deref(), Some("older"));
    assert_eq!(old.pty_id, None);
    assert!(old.ended_at.is_some());
    let current = &rows.iter().find(|r| r.live).unwrap().row;
    assert_ne!(current.id, after.row_id);
    assert_eq!(current.passed_name, None);
    assert!(!current.awaiting_name);
    rename_at("p", "Current", 2).unwrap();
    assert!(use_automatic_name_at("p", 1).is_err());
    assert_eq!(mark_quit(cfg), 1);
    let offer = reopen_offer(cfg, "ws");
    assert_eq!(offer.len(), 1);
    assert_eq!(offer[0].row.cli_session_id, None);
    assert_eq!(offer[0].row.title.as_deref(), Some("Current"));
}

#[test]
fn codex_change_leaves_claude_and_siblings_alone_and_dies_with_its_pty() {
    let _serial = serial();
    reset_for_tests();
    let w = an_older_session(Mtimes::Advance);
    let cfg = w.config.path();
    record_start(cfg, "ws", "c", SessionKind::Claude, &w.cwd, Some("claude".into())).unwrap();
    a_tile(&w, "p", None);
    a_tile(&w, "sibling", Some("older"));
    assert!(switch_codex("c", 1, None).is_err());
    assert!(switch_codex("missing", 1, None).is_err());
    assert!(switch_codex("p", 1, None).unwrap());
    assert_eq!(list(cfg, "ws").len(), 3);
    assert_eq!(refresh_title("sibling", None, &w.homes).unwrap().cli_session_id.as_deref(), Some("older"));
    assert_eq!(refresh_title("c", None, &w.homes).unwrap().cli_session_id.as_deref(), Some("claude"));
    record_end("p");
    assert!(switch_codex("p", 2, None).is_err());
    a_tile(&w, "p", None);
    assert!(switch_codex("p", 1, None).unwrap());
}

#[test]
fn a_failed_codex_transition_revokes_the_identity_until_retry_or_quit() {
    let _serial = serial();
    reset_for_tests();
    let config = tempfile::tempdir().unwrap();
    let cfg = config.path();
    let homes = CliHomes { claude: None, codex: None };
    let stale = record_start(cfg, "ws", "stale", SessionKind::Codex, "/p", Some("before-quit".into())).unwrap();
    let retry = record_start(cfg, "ws", "retry", SessionKind::Codex, "/p", Some("before-retry".into())).unwrap();
    let ending = record_start(cfg, "ws", "ending", SessionKind::Codex, "/p", Some("before-end".into())).unwrap();
    let claude = record_start(cfg, "ws", "claude", SessionKind::Claude, "/p", Some("unaffected".into())).unwrap();
    rename("stale", "Old name").unwrap();
    grid_order(cfg, "ws", 1, ["stale", "claude", "retry", "ending"].map(String::from).to_vec());

    // Block the atomic writer's temporary file without touching the old
    // record. Removing the directory restores writes before any next poll.
    let path = path_for(cfg, "ws");
    let tmp = path.with_file_name(format!("{FILE_NAME}{}", crate::atomic::TEMP_SUFFIX));
    let before = std::fs::read(&path).unwrap();
    std::fs::create_dir(&tmp).unwrap();
    assert!(switch_codex("stale", 1, Some(100)).is_err());
    assert!(switch_codex("retry", 1, Some(100)).is_err());
    assert!(switch_codex("ending", 1, Some(100)).is_err());
    assert!(switch_codex("claude", 1, Some(100)).is_err());
    std::fs::remove_dir(&tmp).unwrap();

    assert!(refresh_title("stale", None, &homes).is_none());
    assert!(live_conversation("stale", None, &homes).is_none());
    assert!(switch_codex("stale", 0, None).is_err());
    for generation in [0, 1] {
        assert!(rename_at("stale", "Wrong thread", generation).is_err());
        assert!(name_passed_at("stale", "Wrong thread", generation).is_err());
        assert!(use_automatic_name_at("stale", generation).is_err());
    }
    assert_eq!(std::fs::read(&path).unwrap(), before);
    assert_eq!(refresh_title("claude", None, &homes).unwrap().cli_session_id.as_deref(), Some("unaffected"));
    assert!(rename("claude", "Still Claude").unwrap().is_some());

    // The failed generation may retry once the disk works. No old identity
    // or title is returned, and the same generation is then a no-op.
    assert!(switch_codex("retry", 1, None).unwrap());
    assert!(!switch_codex("retry", 1, None).unwrap());
    let view = refresh_title("retry", None, &homes).unwrap();
    assert_ne!(view.row_id, retry);
    assert_eq!(view.cli_session_id, None);
    assert_eq!(view.title, None);
    assert!(rename_at("retry", "Find the new thread", 1).unwrap().is_some());

    // Ending a pending PTY removes the invalidation along with its live
    // link, so a later recorded tile has its own generation again.
    record_end("ending");
    assert!(switch_codex("ending", 1, None).is_err());
    record_start(cfg, "ws", "ending", SessionKind::Codex, "/p", None).unwrap();
    assert!(refresh_title("ending", None, &homes).is_some());
    record_end("ending");

    assert_eq!(mark_quit(cfg), 2);
    // The old stale row remains ordinary history even after recovery, but
    // neither its conversation nor its grid position is offered at quit.
    let rows = load(&path).file.sessions;
    for old in [stale, retry, ending] {
        let old = rows.iter().find(|r| r.id == old).unwrap();
        assert!(old.ended_at.is_some());
        assert_eq!(old.open_at_quit, None);
        assert_eq!(old.pty_id, None);
    }
    let stamp: serde_json::Value = serde_json::from_slice(&std::fs::read(cfg.join(LAST_QUIT_FILE)).unwrap()).unwrap();
    assert_eq!(stamp["gridV1"], json!({(&claude): 1, (&view.row_id): 2}));
    reset_for_tests();
    assert_eq!(grid_offer_ids(cfg, "ws"), [claude, view.row_id]);
}

#[test]
fn a_status_id_alone_does_not_restore_an_unverified_writer_or_lose_the_pencil_name() {
    let _serial = serial();
    reset_for_tests();
    let w = an_older_session(Mtimes::Advance);
    let id = "0194074a-5000-7000-8000-0123456789ab";
    a_tile(&w, "d", Some(id));
    switch_codex("d", 1, Some(100)).unwrap();
    switch_codex("d", 2, None).unwrap();
    rename_at("d", "Safety check", 2).unwrap();
    let title = refresh_with_status("d", None, &w.homes, Some((2, id))).unwrap();
    assert_eq!(title.cli_session_id, None);
    assert_eq!(title.title.as_deref(), Some("Safety check"));
    reset_for_tests();
}

#[test]
fn quit_after_claude_transfer_before_the_next_title_poll_recovers_the_copy_and_the_sibling() {
    let _serial = serial();
    reset_for_tests();
    let t = two_accounts();
    let cfg = t.config.path();
    let key = claude_project_key(&t.cwd);
    let main = t.homes.claude.as_ref().unwrap().join("projects").join(&key);
    write(&main.join("origin.jsonl"), &[claude_line(&t.cwd, "review")]);
    write(&main.join("other.jsonl"), &[claude_line(&t.cwd, "check")]);
    std::fs::create_dir_all(t.account_dir.join("projects")).unwrap();
    crate::platform::link(&main, &t.account_dir.join("projects").join(&key)).unwrap();
    record_start(cfg, "ws", "b", SessionKind::Claude, &t.cwd, Some("other".into())).unwrap();
    rename("b", "Control").unwrap();
    record_start(cfg, "ws", "a", SessionKind::Claude, &t.cwd, Some("origin".into())).unwrap();
    rename("a", "Review").unwrap();
    record_end("a");
    record_start_on(cfg, "ws", "moved", SessionKind::Claude, &t.cwd, Some("origin".into()), Some(ACCOUNT.into())).unwrap();
    grid_order(cfg, "ws", 1, vec!["b".into(), "moved".into()]);
    write(&main.join("copy.jsonl"), &[summary_line(&t.cwd)]);
    write(&t.account_dir.join("sessions/4242.json"), &[json!({"pid":4242,"sessionId":"copy"})]);
    // No poll. Only the bounded final check knows about the new session.
    assert_eq!(mark_quit_looking(cfg, t.homes.clone(), [("moved".to_string(), 4242)].into(), QUIT_LOOK_BUDGET), 2);
    reset_for_tests();
    let got = reopen_offer_resumable(cfg, "ws", &t.homes);
    assert_eq!(got.len(), 2);
    assert_eq!(got[0].row.cli_session_id.as_deref(), Some("other"));
    assert_eq!(got[0].row.title.as_deref(), Some("Control"));
    assert_eq!(got[0].row.account, None);
    assert_eq!(got[1].row.cli_session_id.as_deref(), Some("copy"));
    assert_eq!(got[1].row.title.as_deref(), Some("Review"));
    assert_eq!(got[1].row.account.as_deref(), Some(ACCOUNT));
    crate::ai_accounts::test_root::set(None);
}

#[test]
fn resume_only_groups_an_unchanged_source_with_a_proven_account_copy() {
    let _serial = serial();
    reset_for_tests();
    let t = two_accounts();
    let cfg = t.config.path();
    let key = claude_project_key(&t.cwd);
    let main = t.homes.claude.as_ref().unwrap().join("projects").join(&key);
    let id = || uuid::Uuid::new_v4().to_string();
    let (parent, child, unrelated) = (id(), id(), id());
    let file = |session: &str| main.join(format!("{session}.jsonl"));
    let line = |session: &str, from: &str| json!({
        "type":"user", "cwd":t.cwd, "sessionId":session, "forkedFrom":{"sessionId":from},
        "message":{"role":"user","content":"Review"}
    });
    write(&file(&parent), &[line(&parent, "")]);
    set_mtime_ms(&file(&parent), now_ms() - 60_000);
    std::fs::create_dir_all(t.account_dir.join("projects")).unwrap();
    crate::platform::link(&main, &t.account_dir.join("projects").join(&key)).unwrap();
    record_start(cfg, "ws", "original", SessionKind::Claude, &t.cwd, Some(parent.clone())).unwrap();
    rename("original", "Review").unwrap();
    record_end("original");
    record_start_on(cfg, "ws", "moved", SessionKind::Claude, &t.cwd, Some(parent.clone()), Some(ACCOUNT.into())).unwrap();
    write(&t.account_dir.join("sessions/4242.json"), &[json!({"pid":4242,"sessionId":child})]);
    write(&file(&child), &[line(&child, &parent)]);
    // Even an explicit fork with the same title is not itself a transfer.
    write(&file(&unrelated), &[line(&unrelated, &parent)]);
    assert!(refresh_title("moved", Some(4242), &t.homes).unwrap().followed);
    let grouped = || {
        let options = conversations(cfg, "ws", &t.folder, &t.homes);
        assert_eq!(options.len(), 3);
        options.into_iter().filter(|c| c.earlier_account_copy).map(|c| c.cli_session_id).collect::<Vec<_>>()
    };
    assert_eq!(grouped(), vec![parent.clone()]);
    write(&file(&child), &[line(&unrelated, &parent)]);
    assert!(grouped().is_empty());
    write(&file(&child), &[line(&child, &unrelated)]);
    assert!(grouped().is_empty());
    write(&file(&child), &[line(&child, &parent)]);
    rename("moved", "Another review").unwrap();
    assert!(grouped().is_empty());
    rename("moved", "Review").unwrap();
    assert_eq!(grouped(), vec![parent.clone()]);
    record_start(cfg, "ws", "again", SessionKind::Claude, &t.cwd, Some(parent.clone())).unwrap();
    assert!(grouped().is_empty());
    reset_for_tests();
    crate::ai_accounts::test_root::set(None);
}

/// A team's chat moved to another account while closed, then resumed there:
/// Claude forks the conversation as after any other move, and the old one is
/// still known as its earlier copy. The old row keeps where it ran.
#[test]
fn a_conversation_moved_before_its_resume_is_still_grouped_with_the_copy_claude_made_of_it() {
    let _serial = serial();
    reset_for_tests();
    let t = two_accounts();
    let cfg = t.config.path();
    let key = claude_project_key(&t.cwd);
    let main = t.homes.claude.as_ref().unwrap().join("projects").join(&key);
    let (parent, child) = (uuid::Uuid::new_v4().to_string(), uuid::Uuid::new_v4().to_string());
    let line = |session: &str, from: &str| json!({
        "type":"user", "cwd":t.cwd, "sessionId":session, "forkedFrom":{"sessionId":from},
        "message":{"role":"user","content":"Review"}
    });
    let old = main.join(format!("{parent}.jsonl"));
    write(&old, &[line(&parent, "")]);
    set_mtime_ms(&old, now_ms() - 60_000);
    std::fs::create_dir_all(t.account_dir.join("projects")).unwrap();
    crate::platform::link(&main, &t.account_dir.join("projects").join(&key)).unwrap();
    record_start(cfg, "ws", "original", SessionKind::Claude, &t.cwd, Some(parent.clone())).unwrap();
    rename("original", "Review").unwrap();
    record_end("original");
    moved(cfg, &parent, Some(ACCOUNT)).unwrap();
    record_start_on(cfg, "ws", "moved", SessionKind::Claude, &t.cwd, Some(parent.clone()), Some(ACCOUNT.into())).unwrap();
    write(&t.account_dir.join("sessions/4242.json"), &[json!({"pid":4242,"sessionId":child})]);
    write(&main.join(format!("{child}.jsonl")), &[line(&child, &parent)]);
    assert!(refresh_title("moved", Some(4242), &t.homes).unwrap().followed);
    let options = conversations(cfg, "ws", &t.folder, &t.homes);
    assert_eq!(options.len(), 2);
    let earlier: Vec<_> = options.into_iter().filter(|c| c.earlier_account_copy).map(|c| c.cli_session_id).collect();
    assert_eq!(earlier, [parent]);
    reset_for_tests();
    crate::ai_accounts::test_root::set(None);
}

/// A file a newer Plyloft wrote is left as it is, and the caller can tell it
/// from one that may be written at the next try.
#[test]
fn a_move_is_not_written_in_a_newer_plyloft_s_file() {
    let _serial = serial();
    reset_for_tests();
    let dir = tempfile::tempdir().unwrap();
    let path = path_for(dir.path(), "ws");
    let theirs = json!({ "version": VERSION + 1, "sessions": [{ "id": "r1", "kind": "claude", "cwd": "/p", "startedAt": 5, "cliSessionId": "s-1" }] });
    write(&path, &[theirs]);
    let before = std::fs::read(&path).unwrap();
    assert_eq!(moved(dir.path(), "s-1", Some(ACCOUNT)), Err(NEWER_FILE.to_string()));
    assert_eq!(std::fs::read(&path).unwrap(), before);
    reset_for_tests();
}
