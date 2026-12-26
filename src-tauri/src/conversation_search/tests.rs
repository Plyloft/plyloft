//! Synthetic files only, in the shapes `chat_transcript.rs`, `compare.rs`
//! and `session_titles.rs` have measured.

use super::*;
use filetime::{set_file_mtime, FileTime};
use serde_json::{json, Value};

const T0: i64 = 1_790_000_000;

struct World {
    dir: tempfile::TempDir,
    projects: Vec<(String, PathBuf)>,
    claude: Vec<(Option<String>, PathBuf)>,
}

fn user(text: Value) -> Value {
    json!({"type": "user", "isSidechain": false, "timestamp": "2026-11-27T10:00:00.000Z", "message": {"role": "user", "content": text}})
}
fn ai(text: &str) -> Value {
    json!({"type": "assistant", "isSidechain": false, "timestamp": "2026-11-27T10:00:05.000Z",
        "message": {"role": "assistant", "model": "claude", "content": [{"type": "text", "text": text}]}})
}
fn jsonl(lines: &[Value]) -> String {
    lines.iter().map(|l| format!("{l}\n")).collect()
}

impl World {
    fn new(projects: &[&str]) -> World {
        let dir = tempfile::tempdir().unwrap();
        let projects = projects
            .iter()
            .map(|p| {
                let cwd = dir.path().join("code").join(p);
                std::fs::create_dir_all(&cwd).unwrap();
                (p.to_string(), cwd)
            })
            .collect();
        let main = dir.path().join("claude");
        std::fs::create_dir_all(main.join("projects")).unwrap();
        std::fs::create_dir_all(dir.path().join("codex/sessions/2026/11/27")).unwrap();
        std::fs::create_dir_all(dir.path().join("config")).unwrap();
        World { dir, projects, claude: vec![(None, main)] }
    }

    fn cwd(&self, project: usize) -> PathBuf {
        self.projects[project].1.clone()
    }

    fn write(&self, path: &Path, body: impl AsRef<[u8]>, minutes_ago: i64) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, body).unwrap();
        set_file_mtime(path, FileTime::from_unix_time(T0 - minutes_ago * 60, 0)).unwrap();
    }

    /// A Claude conversation of `cwd`: its lines carry the folder.
    fn claude(&self, home: usize, cwd: &Path, id: &str, minutes_ago: i64, lines: &[Value]) -> PathBuf {
        let lines: Vec<Value> = lines
            .iter()
            .cloned()
            .map(|mut l| {
                l["cwd"] = json!(cwd.to_string_lossy());
                l["sessionId"] = json!(id);
                l
            })
            .collect();
        let path = self.claude_path(home, cwd, id);
        self.write(&path, jsonl(&lines), minutes_ago);
        path
    }

    fn claude_path(&self, home: usize, cwd: &Path, id: &str) -> PathBuf {
        let key = sessions::claude_project_key(&cwd.to_string_lossy());
        self.claude[home].1.join("projects").join(key).join(format!("{id}.jsonl"))
    }

    fn codex(&self, cwd: &Path, id: &str, source: &str, minutes_ago: i64, lines: &[Value]) -> PathBuf {
        let mut all = vec![json!({"timestamp": "2026-11-27T12:00:00.000Z", "type": "session_meta",
            "payload": {"id": id, "cwd": cwd.to_string_lossy(), "source": source, "timestamp": "2026-11-27T12:00:00.000Z"}})];
        all.extend_from_slice(lines);
        let path = self.dir.path().join(format!("codex/sessions/2026/11/27/rollout-2026-11-27T12-00-00-{id}.jsonl"));
        self.write(&path, jsonl(&all), minutes_ago);
        path
    }

    fn search(&self, query: &str) -> Search {
        Search {
            config_dir: self.dir.path().join("config"),
            homes: CliHomes { claude: Some(self.claude[0].1.clone()), codex: Some(self.dir.path().join("codex")) },
            claude: self.claude.clone(),
            projects: self.projects.clone(),
            query: Query::new(query).unwrap(),
            search_id: 7,
        }
    }

    fn find(&self, query: &str) -> (Vec<Hit>, Done) {
        let mut hits = Vec::new();
        let done = run(&self.search(query), &Arc::new(AtomicBool::new(false)), |h| hits.push(h)).unwrap();
        assert_eq!(done.total, hits.len());
        (hits, done)
    }

    fn ids(&self, query: &str) -> Vec<String> {
        self.find(query).0.into_iter().map(|h| h.cli_session_id).collect()
    }
}

fn codex_message(role: &str, text: &str) -> Value {
    let kind = if role == "assistant" { "output_text" } else { "input_text" };
    json!({"timestamp": "2026-11-27T12:00:02.000Z", "type": "response_item",
        "payload": {"type": "message", "role": role, "content": [{"type": kind, "text": text}]}})
}

#[test]
fn finds_who_said_it_in_claude_and_codex_newest_chat_first() {
    let w = World::new(&["notes"]);
    let cwd = w.cwd(0);
    w.claude(0, &cwd, "c-old", 50, &[user(json!("Move the login page")), ai("Done: the login page moved.")]);
    w.claude(0, &cwd, "c-new", 10, &[user(json!("What is the colour?")), ai("The login page is blue.")]);
    w.codex(&cwd, "x-mid", "cli", 30, &[
        codex_message("user", "<environment_context>login page</environment_context>"),
        codex_message("user", "Check the LOGIN\npage"),
    ]);
    let (hits, done) = w.find("page login");
    let got: Vec<_> = hits.iter().map(|h| (h.cli_session_id.as_str(), h.who, h.kind)).collect();
    assert_eq!(got, vec![
        ("c-new", Who::Ai, SessionKind::Claude),
        ("x-mid", Who::You, SessionKind::Codex),
        ("c-old", Who::You, SessionKind::Claude),
    ]);
    assert_eq!(done, Done { search_id: 7, status: DoneStatus::Completed, total: 3, unread: 0, folder_unread: false });
    assert_eq!(hits[0].title.as_deref(), Some("What is the colour"));
    assert_eq!(hits[0].excerpt, "The login page is blue.");
    assert_eq!(hits[0].said_at, Some(1_795_773_605_000));
    assert_eq!(hits[0].workspace_id, "notes");
    assert!(hits.iter().all(|h| h.live_pty_id.is_none() && h.account.is_none() && !h.in_copy));
}

#[test]
fn only_what_the_person_or_the_ai_wrote_is_looked_at() {
    let w = World::new(&["notes"]);
    let mut meta = user(json!("zebra"));
    meta["isMeta"] = json!(true);
    let mut side = ai("zebra");
    side["isSidechain"] = json!(true);
    let mut summary = user(json!("zebra summary"));
    summary["isCompactSummary"] = json!(true);
    let mut synthetic = ai("zebra");
    synthetic["message"]["model"] = json!("<synthetic>");
    let mut task = user(json!("zebra"));
    task["origin"] = json!({"kind": "task-notification"});
    w.claude(0, &w.cwd(0), "c", 1, &[
        user(json!("Hello <system-reminder>zebra</system-reminder> there")),
        meta, side, summary, synthetic, task,
        user(json!([{"type": "tool_result", "tool_use_id": "t", "content": "zebra"}])),
        user(json!([{"type": "image", "source": {"type": "base64", "data": "zebra"}}, {"type": "text", "text": "look"}])),
        user(json!("<local-command-stdout>zebra</local-command-stdout>")),
        user(json!("<bash-stdout>zebra</bash-stdout><bash-stderr></bash-stderr>")),
        user(json!("<some-new-block>zebra</some-new-block>")),
        user(json!("[Request interrupted by user for zebra]")),
        json!({"type": "assistant", "message": {"content": [
            {"type": "thinking", "thinking": "zebra"},
            {"type": "tool_use", "id": "t", "name": "Write", "input": {"text": "zebra", "type": "text"}},
            {"type": "text", "text": "nothing here"}]}}),
        json!({"type": "queue-operation", "content": "zebra"}),
        json!({"type": "api-request-blob", "message": {"role": "user", "content": "zebra"}, "of": "user"}),
        json!({"type": "ai-title", "aiTitle": "zebra", "x": "user"}),
    ]);
    w.codex(&w.cwd(0), "x", "cli", 1, &[
        codex_message("developer", "zebra"),
        codex_message("user", "# AGENTS.md instructions for x\nzebra"),
        json!({"type": "response_item", "payload": {"type": "function_call_output", "output": "zebra message\""}}),
        json!({"type": "response_item", "payload": {"type": "reasoning", "summary": [{"text": "zebra"}], "m": "message"}}),
        json!({"type": "event_msg", "payload": {"type": "agent_reasoning", "text": "zebra", "m": "message"}}),
    ]);
    let (hits, done) = w.find("zebra");
    assert_eq!(hits.len(), 0);
    assert_eq!(done.unread, 0);
    assert_eq!(w.ids("nothing here"), ["c"]);
    assert_eq!(w.ids("hello there"), ["c"]);
}

#[test]
fn words_the_person_typed_inside_the_clis_own_blocks_count() {
    let w = World::new(&["notes"]);
    let mut refused = user(json!([{"type": "tool_result", "is_error": true, "tool_use_id": "t",
        "content": "The user doesn't want to proceed. To tell you how to proceed, the user said:\nkeep the giraffe\n\nNote: The user's next message"}]));
    refused["toolDenialKind"] = json!("user-rejected");
    w.claude(0, &w.cwd(0), "refused", 1, &[user(json!("go")), refused]);
    w.claude(0, &w.cwd(0), "command", 2, &[user(json!(
        "<command-message>fix</command-message>\n<command-name>/fix</command-name>\n<command-args>the giraffe</command-args>"
    ))]);
    w.claude(0, &w.cwd(0), "pasted", 3, &[user(json!(
        "\n\n<pasted_content id=\"ddf4\">\na giraffe\n</pasted_content id=\"ddf4\">\n"
    ))]);
    w.claude(0, &w.cwd(0), "shell", 4, &[user(json!("<bash-input>ls giraffe</bash-input>"))]);
    w.claude(0, &w.cwd(0), "html", 5, &[user(json!("<div> giraffe </div>"))]);
    let (hits, _) = w.find("giraffe");
    let got: Vec<_> = hits.iter().map(|h| (h.cli_session_id.as_str(), h.excerpt.trim())).collect();
    assert_eq!(got, vec![
        ("refused", "keep the giraffe"),
        ("command", "/fix \nthe giraffe"),
        ("pasted", "a giraffe"),
        ("shell", "ls giraffe"),
        ("html", "<div> giraffe </div>"),
    ]);
    assert!(hits.iter().all(|h| h.who == Who::You));
}

#[test]
fn a_message_plyloft_wrote_is_not_the_persons() {
    let w = World::new(&["notes"]);
    let (opens, ends) = crate::session_titles::PLYLOFT_MESSAGES[0];
    w.claude(0, &w.cwd(0), "c", 1, &[user(json!(format!("{opens} More walrus words, {ends} My own ostrich")))]);
    assert!(w.ids("walrus").is_empty());
    assert_eq!(w.ids("ostrich"), ["c"]);
}

#[test]
fn escapes_case_and_accents_do_not_hide_a_word() {
    let w = World::new(&["notes"]);
    let path = w.claude_path(0, &w.cwd(0), "c");
    let cwd = serde_json::to_string(&w.cwd(0).to_string_lossy()).unwrap();
    w.write(&path, format!(
        "{{\"cwd\":{cwd},\"type\":\"user\",\"message\":{{\"content\":\"La citt\\u00e0 \\\"vecchia\\\"\\nPERCH\\u00c9 no, C:\\\\temp\\/x\"}}}}\n"
    ), 1);
    for q in ["citta", "CITTÀ", "\"vecchia\"", "vecchia perche", "perché", "c:\\temp/x", "“vecchia”"] {
        assert_eq!(w.ids(q), ["c"], "{q}");
    }
    assert!(w.ids("nperche").is_empty());
    assert!(w.ids("u00e0").is_empty());
}

#[test]
fn only_the_projects_folders_and_their_copies_are_searched() {
    let mut w = World::new(&["a-b", "other"]);
    let cwd = w.cwd(0);
    let said = [user(json!("the pelican"))];
    let copy = cwd.join(".plyloft-worktrees/copy-1a2b3c4d");
    let copy = if crate::copies::is_copy_id("copy-1a2b3c4d") { copy } else { panic!("not a copy's name any more") };
    std::fs::create_dir_all(&copy).unwrap();
    let card = cwd.join(".plyloft-worktrees/card-1");
    std::fs::create_dir_all(&card).unwrap();
    w.claude(0, &cwd, "own", 1, &said);
    w.claude(0, &copy, "copy", 2, &said);
    w.claude(0, &card, "builder", 3, &said);
    w.claude(0, &w.cwd(1), "other", 4, &said);
    // `a/b` has the same name in Claude's folder as `a-b`.
    let twin = w.dir.path().join("code/a/b");
    std::fs::create_dir_all(&twin).unwrap();
    assert_eq!(w.claude_path(0, &twin, "x").parent(), w.claude_path(0, &cwd, "x").parent());
    w.claude(0, &twin, "stranger", 5, &said);
    w.write(&w.claude_path(0, &cwd, "own").with_extension("").join("subagents/agent-1.jsonl"), jsonl(&said), 6);
    w.codex(&w.dir.path().join("elsewhere"), "x-stranger", "cli", 7, &[codex_message("user", "the pelican")]);
    w.codex(&cwd, "x-reviewer", "exec", 8, &[codex_message("user", "the pelican")]);
    w.codex(&cwd, "x-own", "cli", 9, &[codex_message("user", "the pelican")]);
    let (hits, _) = w.find("pelican");
    let got: Vec<_> = hits.iter().map(|h| (h.cli_session_id.as_str(), h.workspace_id.as_str(), h.in_copy)).collect();
    assert_eq!(got, vec![("own", "a-b", false), ("copy", "a-b", true), ("other", "other", false), ("x-own", "a-b", false)]);
    w.projects.truncate(1);
    assert_eq!(w.ids("pelican"), ["own", "copy", "x-own"]);
}

#[test]
fn a_cards_planning_conversation_is_left_out() {
    let w = World::new(&["notes"]);
    let opening = "Plyloft intake session: 1";
    assert!(crate::intake::opens_an_intake(opening));
    w.claude(0, &w.cwd(0), "intake", 1, &[user(json!(opening)), ai("the heron")]);
    w.codex(&w.cwd(0), "x-intake", "cli", 2, &[codex_message("user", opening), codex_message("assistant", "the heron")]);
    assert!(w.ids("heron").is_empty());
}

#[test]
fn one_conversation_on_two_accounts_is_listed_once() {
    let mut w = World::new(&["notes"]);
    let second = w.dir.path().join("second");
    std::fs::create_dir_all(second.join("projects")).unwrap();
    w.claude.push((Some("0a1b2c3d".into()), second.clone()));
    let cwd = w.cwd(0);
    w.claude(0, &cwd, "both", 9, &[user(json!("the magpie"))]);
    w.claude(1, &cwd, "both", 1, &[user(json!("the magpie"))]);
    w.claude(1, &cwd, "only-second", 5, &[user(json!("the magpie"))]);
    let (hits, _) = w.find("magpie");
    let got: Vec<_> = hits.iter().map(|h| (h.cli_session_id.as_str(), h.account.as_deref())).collect();
    assert_eq!(got, vec![("both", None), ("only-second", Some("0a1b2c3d"))]);
}

/// *Continue on* gives the conversation a new id on the other account: the
/// copy left behind holds the same words.
#[test]
fn a_conversation_continued_on_another_account_is_listed_once() {
    let mut w = World::new(&["notes"]);
    let second = w.dir.path().join("second");
    std::fs::create_dir_all(second.join("projects")).unwrap();
    w.claude.push((Some("0a1b2c3d".into()), second.clone()));
    let cwd = w.cwd(0);
    let (before, after) = ("11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222");
    let mut copied = user(json!("the magpie"));
    copied["forkedFrom"] = json!({"sessionId": before});
    w.claude(0, &cwd, before, 30, &[user(json!("the magpie"))]);
    w.claude(1, &cwd, after, 5, &[copied]);
    // Today: the record forgets old sessions.
    let now_s = sessions::now_ms() / 1000;
    let at = |minutes_ago: i64| (now_s - minutes_ago * 60) * 1000;
    let written = |id: &str, home: usize, minutes_ago: i64| {
        set_file_mtime(w.claude_path(home, &cwd, id), FileTime::from_unix_time(now_s - minutes_ago * 60, 0)).unwrap();
    };
    written(before, 0, 30);
    written(after, 1, 5);
    let row = |id: &str, chat: &str, from: i64, to: i64| {
        json!({"id": id, "kind": "claude", "cwd": cwd.to_string_lossy(), "cliSessionId": chat, "startedAt": at(from), "endedAt": at(to)})
    };
    let (first, mut moved, mut now) = (row("r1", before, 60, 25), row("r2", before, 25, 20), row("r3", after, 20, 5));
    moved["resumedFrom"] = json!("r1");
    moved["account"] = json!("0a1b2c3d");
    now["account"] = json!("0a1b2c3d");
    let record = sessions::path_for(&w.dir.path().join("config"), "notes");
    std::fs::create_dir_all(record.parent().unwrap()).unwrap();
    std::fs::write(&record, json!({"version": 1, "sessions": [first, moved, now]}).to_string()).unwrap();
    assert_eq!(w.ids("magpie"), [after]);
    // Written in again after the move, the first is a chat of its own.
    written(before, 0, 10);
    assert_eq!(w.ids("magpie"), [after, before]);
}

#[cfg(unix)]
#[test]
fn a_folder_two_accounts_share_through_a_link_is_read_once() {
    let mut w = World::new(&["notes"]);
    let second = w.dir.path().join("second");
    std::fs::create_dir_all(second.join("projects")).unwrap();
    w.claude.push((Some("0a1b2c3d".into()), second.clone()));
    let path = w.claude(0, &w.cwd(0), "shared", 9, &[user(json!("the magpie"))]);
    let dir = path.parent().unwrap();
    std::os::unix::fs::symlink(dir, second.join("projects").join(dir.file_name().unwrap())).unwrap();
    let folders = [Folder { workspace_id: "notes".into(), path: w.cwd(0), in_copy: false }];
    let (files, unread) = candidates(&folders, &w.claude, None, &AtomicBool::new(false));
    assert_eq!((files.len(), unread), (1, false));
    assert_eq!(w.ids("magpie"), ["shared"]);
}

#[test]
fn half_written_broken_and_unknown_lines_are_told_apart() {
    let w = World::new(&["notes"]);
    let cwd = w.cwd(0);
    let good = |id: &str| w.claude(0, &cwd, id, 1, &[user(json!("hello"))]);
    let add = |path: &Path, tail: &[u8]| {
        let mut body = std::fs::read(path).unwrap();
        body.extend_from_slice(tail);
        std::fs::write(path, body).unwrap();
    };
    // The last line is still being written: nothing is wrong.
    add(&good("writing"), br#"{"type":"user","message":{"content":"the toucan is"#);
    assert_eq!(w.find("toucan").1.unread, 0);
    // The same words in a line that is over: they may be there.
    add(&good("broken"), b"{\"type\":\"user\",\"message\":{\"content\":\"the toucan is\n");
    // A message in a shape nobody knows.
    add(&good("unknown"), b"{\"type\":\"user\",\"message\":{\"content\":{\"v2\":\"the toucan\"}}}\n");
    // Broken, but it can't be about this.
    add(&good("elsewhere"), b"{\"type\":\"user\",\"message\":{\"content\":\"a parrot\n");
    // Bytes that are no text, in a line that is still read.
    add(&good("bytes"), b"{\"type\":\"user\",\"message\":{\"content\":\"\xff\xfe the toucan\"}}\n");
    let (hits, done) = w.find("toucan");
    assert_eq!(hits.iter().map(|h| h.cli_session_id.as_str()).collect::<Vec<_>>(), ["bytes"]);
    assert_eq!(done.unread, 2);
    // A last line that is whole, with no newline yet, is read.
    add(&good("last"), user(json!("a toucan again")).to_string().as_bytes());
    assert!(w.ids("toucan again").contains(&"last".to_string()));
}

#[cfg(unix)]
#[test]
fn a_file_that_cannot_be_opened_is_counted_and_a_removed_one_is_not() {
    use std::os::unix::fs::PermissionsExt;
    let w = World::new(&["notes"]);
    let path = w.claude(0, &w.cwd(0), "locked", 1, &[user(json!("the toucan"))]);
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o000)).unwrap();
    assert_eq!(w.find("toucan").1.unread, 1);
    let never = AtomicBool::new(false);
    let gone = scan::file(Path::new("/nowhere/x.jsonl"), Vendor::Claude, &Query::new("ab").unwrap(), Stop(&never, &never), |_| true);
    assert!(matches!(gone, Outcome::Nothing { unread: false }));
}

#[test]
fn a_line_too_long_is_passed_over_and_what_follows_is_read() {
    let never = AtomicBool::new(false);
    let halt = Stop(&never, &never);
    let long = |line: Value| format!("{}\n{line}\n{}\n", user(json!("hello")), user(json!("the toucan")));
    let scan = |body: &str, query: &str| {
        scan::lines(scan::Lines::new(body.as_bytes(), halt, 600_000), Vendor::Claude, &Query::new(query).unwrap(), |_| true)
    };
    let said = long(user(json!("w".repeat(900_000))));
    assert!(matches!(scan(&said, "toucan"), Outcome::Found(_)));
    assert!(matches!(scan(&said, "parrot"), Outcome::Nothing { unread: true }));
    // As Claude Code writes one: what it is comes before what it holds.
    let result = format!(
        r#"{{"type":"user","message":{{"role":"user","content":[{{"tool_use_id":"t","type":"tool_result","content":"{}"}}]}}}}"#,
        "w".repeat(900_000)
    );
    let output = format!("{}\n{result}\n{}\n", user(json!("hello")), user(json!("the toucan")));
    assert!(matches!(scan(&output, "toucan"), Outcome::Found(_)));
    assert!(matches!(scan(&output, "parrot"), Outcome::Nothing { unread: false }));
}

#[test]
fn a_cancel_or_a_start_that_comes_late_leaves_the_newer_search_alone() {
    let stopped = |s: &AtomicBool| s.load(Ordering::Relaxed);
    let searches = ConversationSearch::default();
    let first = searches.begin(10).unwrap();
    let second = searches.begin(11).unwrap();
    assert!(stopped(&first) && !stopped(&second));
    searches.cancel(10);
    assert!(searches.begin(10).is_none());
    assert!(!stopped(&second));
    searches.cancel(11);
    assert!(stopped(&second));
    // A cancel that overtakes the start of its own search.
    searches.cancel(12);
    assert!(searches.begin(12).is_none());
    assert!(!stopped(&searches.begin(13).unwrap()));
}

#[test]
fn a_new_search_stops_the_one_before() {
    let searches = ConversationSearch::default();
    let first = searches.begin(1).unwrap();
    let second = searches.begin(2).unwrap();
    assert!(first.load(Ordering::Relaxed) && !second.load(Ordering::Relaxed));
    searches.cancel(2);
    assert!(second.load(Ordering::Relaxed));
    let w = World::new(&["notes"]);
    w.claude(0, &w.cwd(0), "c", 1, &[user(json!("the toucan"))]);
    let mut hits = 0;
    assert_eq!(run(&w.search("toucan"), &second, |_| hits += 1), None);
    assert_eq!(hits, 0);
}

#[test]
fn results_stop_at_the_most_shown() {
    let w = World::new(&["notes"]);
    for i in 0..HITS_MAX as i64 + 5 {
        w.claude(0, &w.cwd(0), &format!("c{i:03}"), i, &[user(json!("the toucan"))]);
    }
    let (hits, done) = w.find("toucan");
    assert_eq!((hits.len(), done.status), (HITS_MAX, DoneStatus::Capped));
    let want: Vec<String> = (0..HITS_MAX).map(|i| format!("c{i:03}")).collect();
    assert_eq!(hits.iter().map(|h| h.cli_session_id.clone()).collect::<Vec<_>>(), want);
}

#[test]
fn a_search_writes_nothing() {
    let w = World::new(&["notes"]);
    w.claude(0, &w.cwd(0), "c", 1, &[user(json!("the toucan"))]);
    w.codex(&w.cwd(0), "x", "cli", 2, &[codex_message("user", "the toucan")]);
    let look = || {
        let mut all: Vec<(PathBuf, u64, std::time::SystemTime)> = walkdir::WalkDir::new(w.dir.path())
            .into_iter()
            .flatten()
            .map(|e| (e.path().to_path_buf(), e.metadata().unwrap().len(), e.metadata().unwrap().modified().unwrap()))
            .collect();
        all.sort();
        all
    };
    let before = look();
    assert_eq!(w.ids("toucan"), ["c", "x"]);
    assert_eq!(before, look());
}

#[test]
fn the_project_in_front_comes_first() {
    let all = vec![("a".to_string(), PathBuf::from("/a")), ("b".to_string(), PathBuf::from("/b"))];
    let ids = |active: Option<&str>, scope: HistoryScope| {
        projects_of(all.clone(), active, &scope).into_iter().map(|(id, _)| id).collect::<Vec<_>>()
    };
    assert_eq!(ids(Some("b"), HistoryScope::Global), ["b", "a"]);
    assert_eq!(ids(None, HistoryScope::Global), ["a", "b"]);
    assert_eq!(ids(Some("b"), HistoryScope::Workspace("a".into())), ["a"]);
}

/// Measured by hand, on made-up files (`PLY_SEARCH_BENCH=<folder>`, filled
/// the first time with `PLY_SEARCH_BENCH_GB`): time to the first result,
/// the whole search and how soon it stops.
#[test]
#[ignore]
fn bench() {
    use std::io::Write;
    use std::time::Instant;
    let root = PathBuf::from(std::env::var("PLY_SEARCH_BENCH").expect("PLY_SEARCH_BENCH"));
    let gb: f64 = std::env::var("PLY_SEARCH_BENCH_GB").ok().and_then(|v| v.parse().ok()).unwrap_or(4.2);
    let mut w = World::new(&["notes"]);
    w.claude[0].1 = root.join("claude");
    w.projects[0].1 = root.join("notes");
    let cwd = w.cwd(0);
    if !cwd.exists() {
        std::fs::create_dir_all(&cwd).unwrap();
        let plain = "fn main() { println!(\"line of a file the tool read\"); }\n".repeat(400);
        let accents = "│ perché la città è così — output with other letters │\n".repeat(400);
        let image = "iVBORw0KGgoAAAANSUhEUgAA".repeat(30_000);
        let files = 700;
        let per_file = (gb * 1e9) as u64 / files;
        for f in 0..files {
            // One in seventy is seven times the others.
            let size = if f % 70 == 3 { per_file * 7 } else { per_file * 9 / 10 };
            let path = w.claude_path(0, &cwd, &format!("bench-{f:04}"));
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            let mut out = std::io::BufWriter::new(std::fs::File::create(&path).unwrap());
            let (mut written, mut n) = (0u64, 0u64);
            while written < size {
                let mut line = match n % 12 {
                    0 => user(json!(format!("Please change part {n} of the page, è urgente"))),
                    1 | 7 => ai(&format!("I looked at part {n} — it’s ready. {}", "Some words of an answer. ".repeat(20))),
                    3 | 9 => json!({"type": "assistant", "message": {"model": "claude", "content": [{"type": "tool_use", "id": "t", "name": "Write", "input": {"content": accents}}]}}),
                    5 if n % 60 == 5 => user(json!([{"type": "tool_result", "tool_use_id": "t", "content": [{"type": "image", "source": {"data": image}}]}])),
                    k if k % 2 == 0 => user(json!([{"type": "tool_result", "tool_use_id": "t", "content": plain}])),
                    _ => user(json!([{"type": "tool_result", "tool_use_id": "t", "content": accents}])),
                };
                line["cwd"] = json!(cwd.to_string_lossy());
                if n == 12 && f % 100 == 50 {
                    line["message"]["content"] = json!("Where did the flamingo go?");
                }
                let line = format!("{line}\n");
                out.write_all(line.as_bytes()).unwrap();
                written += line.len() as u64;
                n += 1;
            }
            out.flush().unwrap();
            drop(out);
            set_file_mtime(&path, FileTime::from_unix_time(T0 - f as i64 * 60, 0)).unwrap();
        }
    }
    for query in ["flamingo", "Where flamingo", "perche citta flamingo", "nowhere-at-all", "page"] {
        let started = Instant::now();
        let mut first = None;
        let done = run(&w.search(query), &Arc::new(AtomicBool::new(false)), |_| {
            first.get_or_insert_with(|| started.elapsed());
        });
        eprintln!("{query}: first {first:?}, all {:?}, {:?}", started.elapsed(), done.map(|d| (d.total, d.status, d.unread)));
    }
    let stop = Arc::new(AtomicBool::new(false));
    let stopper = stop.clone();
    let (send, asked) = mpsc::channel();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(300));
        stopper.store(true, Ordering::Relaxed);
        send.send(Instant::now()).unwrap();
    });
    assert_eq!(run(&w.search("nowhere-at-all"), &stop, |_| {}), None);
    eprintln!("stopped {:?} after it was asked", asked.recv().unwrap().elapsed());
}
