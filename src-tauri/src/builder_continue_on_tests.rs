//! 1.180.0 (E6): Continue on {name} for a card's Builder — which cards may,
//! the order of the steps, every refusal, and what the card says when the
//! move stops half way. A fake world and fake card steps: no Claude, no
//! PTY, no folder of the person's.

use super::*;
use crate::claude_share::{KeyState, LinkPart, ShareError};
use std::cell::RefCell;
use std::path::PathBuf;

const WORK: &str = "work0001";

/// A card whose Builder is Claude, on `account` (`None`: the primary), in
/// conversation `conv-old`, in its own copy.
fn card(account: Option<&str>, pty: Option<&str>) -> KanbanCard {
    let mut builder = serde_json::json!({
        "vendor": "claude", "bypass": false, "sessionLost": false, "startedAt": 1,
        "snapshots": [], "claudeSessionId": "conv-old"
    });
    if let Some(account) = account {
        builder["account"] = serde_json::json!(account);
    }
    if let Some(pty) = pty {
        builder["ptyId"] = serde_json::json!(pty);
    }
    serde_json::from_value(serde_json::json!({
        "id": "c1", "workspaceId": "ws1", "title": "t", "columnId": "in_progress",
        "createdAt": 0, "updatedAt": 0, "worktreePath": "/Users/someone/code/lyra-c1",
        "builder": builder
    }))
    .unwrap()
}

fn live(account: Option<&str>) -> LiveBuilder {
    LiveBuilder {
        pty_id: "pty-a".into(),
        vendor: "claude".into(),
        conversation_id: Some("conv-old".into()),
        account: account.map(str::to_string),
    }
}

// ── Which cards ────────────────────────────────────────────────────────

#[test]
fn a_live_claude_builder_is_pressed_from_its_own_account_and_copy() {
    let req = request_for(&card(None, Some("pty-a")), Some(&live(None)), Some(WORK)).unwrap();
    assert_eq!(req.workspace_id, "ws1");
    assert_eq!(req.cwd, "/Users/someone/code/lyra-c1");
    assert_eq!(req.pty_id.as_deref(), Some("pty-a"));
    assert_eq!(req.conversation_id.as_deref(), Some("conv-old"));
    assert_eq!((req.from, req.to.as_deref()), (None, Some(WORK)));
    // From a secondary back to the primary.
    let back = request_for(&card(Some(WORK), Some("pty-a")), Some(&live(Some(WORK))), Some("main")).unwrap();
    assert_eq!((back.from.as_deref(), back.to.as_deref()), (Some(WORK), Some("main")));
}

#[test]
fn an_ended_builder_is_pressed_from_the_card_with_nothing_to_end() {
    // The way back after S18: the Builder isn't running.
    let req = request_for(&card(Some(WORK), None), None, Some("main")).unwrap();
    assert_eq!(req.pty_id, None);
    assert_eq!(req.from.as_deref(), Some(WORK));
    assert_eq!(req.conversation_id.as_deref(), Some("conv-old"));
}

#[test]
fn the_conversation_the_builder_is_in_now_wins_over_the_one_it_started_with() {
    let mut now = live(None);
    now.conversation_id = Some("conv-after-clear".into());
    let req = request_for(&card(None, Some("pty-a")), Some(&now), Some(WORK)).unwrap();
    assert_eq!(req.conversation_id.as_deref(), Some("conv-after-clear"));
}

#[test]
fn never_a_codex_builder_a_pull_request_review_or_a_card_built_by_both() {
    let mut codex = card(None, Some("pty-a"));
    codex.builder.as_mut().unwrap().vendor = "codex".into();
    assert_eq!(request_for(&codex, None, Some(WORK)).unwrap_err(), NOT_ON_THIS_CARD);
    let mut codex_live = live(None);
    codex_live.vendor = "codex".into();
    assert_eq!(request_for(&card(None, Some("pty-a")), Some(&codex_live), Some(WORK)).unwrap_err(), NOT_ON_THIS_CARD);

    let mut pr = card(None, Some("pty-a"));
    pr.pr_review = Some(crate::pr_review::PrReview::default());
    assert_eq!(request_for(&pr, Some(&live(None)), Some(WORK)).unwrap_err(), NOT_ON_THIS_CARD);

    let mut both = card(None, Some("pty-a"));
    both.build_both = Some(crate::build_both::BuildBoth::default());
    assert_eq!(request_for(&both, Some(&live(None)), Some(WORK)).unwrap_err(), NOT_ON_THIS_CARD);

    let mut none = card(None, None);
    none.builder = None;
    assert_eq!(request_for(&none, None, Some(WORK)).unwrap_err(), NOT_ON_THIS_CARD);

    let mut no_copy = card(None, Some("pty-a"));
    no_copy.worktree_path = None;
    assert_eq!(request_for(&no_copy, Some(&live(None)), Some(WORK)).unwrap_err(), NOT_ON_THIS_CARD);
}

#[test]
fn a_builder_started_before_session_ids_gets_no_continue_on() {
    // UX P-F: it resumes with `--continue`, so its conversation isn't known (S4).
    let mut old = card(None, Some("pty-a"));
    old.builder.as_mut().unwrap().claude_session_id = None;
    let mut started = live(None);
    started.conversation_id = None;
    assert_eq!(request_for(&old, Some(&started), Some(WORK)).unwrap_err(), crate::continue_on::NO_CONVERSATION_YET);
}

#[test]
fn a_card_from_1_179_with_no_account_continues_from_the_primary() {
    let req = request_for(&card(None, None), None, Some(WORK)).unwrap();
    assert_eq!(req.from, None);
}

// ── The order, with a fake world and fake card steps ──────────────────

struct Fake {
    signed_in_work: SignedIn,
    open_elsewhere: bool,
    open_after_end: bool,
    copy_fails: bool,
    end: Ended,
    link_fails: bool,
    others: usize,
    work_key: KeyState,
    resume_fails: bool,
    /// The card's own refusal at the resume (a drain, To do).
    resume_refused: Option<String>,
    /// The resume step panics.
    resume_panics: bool,
    calls: RefCell<Vec<String>>,
}

impl Default for Fake {
    fn default() -> Self {
        Fake {
            signed_in_work: SignedIn::Yes,
            open_elsewhere: false,
            open_after_end: false,
            copy_fails: false,
            end: Ended::Gone,
            link_fails: false,
            others: 0,
            work_key: KeyState::Linked,
            resume_fails: false,
            resume_refused: None,
            resume_panics: false,
            calls: RefCell::new(Vec::new()),
        }
    }
}

impl Fake {
    fn note(&self, call: impl Into<String>) {
        self.calls.borrow_mut().push(call.into());
    }
    fn calls(&self) -> Vec<String> {
        self.calls.borrow().clone()
    }
    fn ended(&self) -> bool {
        self.calls().iter().any(|c| c.starts_with("end "))
    }
    /// What changed something, in order.
    fn steps(&self) -> Vec<String> {
        self.calls().into_iter().filter(|c| !c.starts_with("open?")).collect()
    }
}

impl World for Fake {
    fn known(&self, account: Option<&str>) -> bool {
        account.is_none_or(|id| id == WORK)
    }
    fn name(&self, account: Option<&str>) -> String {
        if account == Some(WORK) { "Work".into() } else { "Main".into() }
    }
    fn signed_in(&self, account: Option<&str>) -> SignedIn {
        if account == Some(WORK) { self.signed_in_work } else { SignedIn::Yes }
    }
    fn live_pid(&self, _pty: &str) -> Option<u32> {
        Some(4242)
    }
    fn live_conversation(&self, _pty: &str, _pid: u32) -> Option<(Option<String>, Option<String>)> {
        None
    }
    fn transcript_on(&self, _account: Option<&str>, _id: &str) -> bool {
        true
    }
    fn open_elsewhere(&self, _id: &str, _cwd: &Path, _except_pty: Option<&str>, _except_pid: Option<u32>) -> bool {
        self.note("open?");
        if self.ended() { self.open_after_end } else { self.open_elsewhere }
    }
    fn key_state(&self, _secondary: &str, _key: &str) -> KeyState {
        self.work_key
    }
    fn side_linked(&self, _secondary: &str) -> bool {
        true
    }
    fn others_in_project(&self, _s: &str, _k: &[String], _p: Option<&str>, _pid: Option<u32>) -> usize {
        self.others
    }
    fn sessions_on(&self, _s: &str, _p: Option<&str>, _pid: Option<u32>) -> usize {
        0
    }
    fn safety_copy(&self, _ws: &str, _keys: &[String], secondary: &str) -> Result<(), String> {
        self.note(format!("copy {secondary}"));
        if self.copy_fails { Err(crate::safety_copy_commands::NOT_MADE.into()) } else { Ok(()) }
    }
    fn end(&self, pty: &str, from: Option<&str>) -> Ended {
        self.note(format!("end {pty} on {}", from.unwrap_or("main")));
        self.end
    }
    fn link(&self, secondary: &str, _keys: &[String], still_free: &dyn Fn() -> bool) -> Result<bool, (LinkPart, ShareError)> {
        if !still_free() {
            return Ok(false);
        }
        self.note(format!("link {secondary}"));
        if self.link_fails {
            return Err((LinkPart::Projects, ShareError::Clash(PathBuf::from("projects/x/conv.jsonl"))));
        }
        Ok(true)
    }
    fn bring_home(&self, secondary: &str, _keys: &[String], id: &str) -> Result<(), ShareError> {
        self.note(format!("bring home {id} from {secondary}"));
        Ok(())
    }
    fn link_alone(&self, secondary: &str, _keys: &[String], id: &str) -> Result<(), ShareError> {
        self.note(format!("alone {id} on {secondary}"));
        Ok(())
    }
}

impl Steps for Fake {
    fn ended_here(&self, old_pty: &str) {
        self.note(format!("card ended {old_pty}"));
    }
    fn opening(&self) {
        self.note("opening");
    }
    fn resume_on(&self, to: &ContinueTo) -> Result<String, NotResumed> {
        self.note(format!("resume on {} in {}", to.account.as_deref().unwrap_or("main"), to.conversation_id));
        if self.resume_panics {
            panic!("a step that fell over");
        }
        if let Some(words) = &self.resume_refused {
            return Err(NotResumed::Refused(words.clone()));
        }
        if self.resume_fails { Err(NotResumed::DidNotOpen("builder pty spawn failed".into())) } else { Ok("pty-b".into()) }
    }
}

fn press(from: Option<&str>, to: &str) -> ContinueRequest {
    let account = from;
    request_for(&card(account, Some("pty-a")), Some(&live(account)), Some(to)).unwrap()
}

#[test]
fn main_to_work_copies_ends_links_then_resumes_the_same_conversation_there() {
    let fake = Fake::default();
    let moved = run(&fake, &fake, &press(None, WORK)).unwrap();
    assert_eq!(moved, Continued::Moved { pty_id: "pty-b".into(), conversation_id: "conv-old".into() });
    assert_eq!(
        fake.steps(),
        ["copy work0001", "end pty-a on main", "opening", "link work0001", "resume on work0001 in conv-old"]
    );
}

#[test]
fn work_back_to_main_makes_no_safety_copy() {
    let fake = Fake::default();
    let moved = run(&fake, &fake, &press(Some(WORK), "main")).unwrap();
    assert!(matches!(moved, Continued::Moved { .. }));
    assert_eq!(fake.steps(), ["end pty-a on work0001", "opening", "link work0001", "resume on main in conv-old"]);
}

#[test]
fn refusals_before_the_end_change_nothing() {
    // S3: the target isn't signed in.
    let fake = Fake { signed_in_work: SignedIn::No, ..Fake::default() };
    assert_eq!(run(&fake, &fake, &press(None, WORK)), Err(crate::continue_on::not_signed_in("Work")));
    assert!(fake.steps().is_empty());
    // S15: open in another session.
    let fake = Fake { open_elsewhere: true, ..Fake::default() };
    assert_eq!(run(&fake, &fake, &press(None, WORK)), Err(crate::continue_on::OPEN_IN_ANOTHER_SESSION.to_string()));
    assert!(fake.steps().is_empty());
    // S17 at the check: Work's folder for the project links elsewhere.
    let fake = Fake { work_key: KeyState::Elsewhere, ..Fake::default() };
    assert_eq!(run(&fake, &fake, &press(None, WORK)), Err(crate::continue_on::not_shared("Work")));
    assert!(fake.steps().is_empty());
    // S44: no safety copy, so nothing moves and the Builder keeps running.
    let fake = Fake { copy_fails: true, ..Fake::default() };
    assert_eq!(run(&fake, &fake, &press(None, WORK)), Err(crate::safety_copy_commands::NOT_MADE.to_string()));
    assert_eq!(fake.steps(), ["copy work0001"]);
}

/// 1.180.1: another session on Work in this project, before its first link,
/// no longer refuses (S45 before): the card's conversation alone is shared
/// with Work, and the first-time sheet adds S56 (`alone`).
#[test]
fn a_busy_target_takes_the_conversation_alone_instead_of_refusing() {
    let fake = Fake { work_key: KeyState::Absent, others: 1, ..Fake::default() };
    let checked = crate::continue_on::check(&fake, &press(None, WORK)).unwrap();
    assert!(checked.first_time && checked.alone, "{checked:?}");
    let moved = run(&fake, &fake, &press(None, WORK)).unwrap();
    assert!(matches!(moved, Continued::Moved { .. }), "{moved:?}");
    assert_eq!(
        fake.steps(),
        ["copy work0001", "end pty-a on main", "opening", "alone conv-old on work0001", "resume on work0001 in conv-old"]
    );
    // Free: the whole folder, as before, and no S56.
    let fake = Fake { work_key: KeyState::Absent, ..Fake::default() };
    assert!(!crate::continue_on::check(&fake, &press(None, WORK)).unwrap().alone);
}

#[test]
fn a_builder_that_wont_end_stays_as_it_is() {
    // S16: nothing changed; the card isn't written and nothing resumes.
    let fake = Fake { end: Ended::StillRunning, ..Fake::default() };
    assert_eq!(run(&fake, &fake, &press(None, WORK)), Err(crate::continue_on::not_closed("Main")));
    assert_eq!(fake.steps(), ["copy work0001", "end pty-a on main"]);
}

#[test]
fn taken_up_elsewhere_after_the_end_stops_with_the_card_on_its_old_account() {
    let fake = Fake { open_after_end: true, ..Fake::default() };
    let stopped = run(&fake, &fake, &press(None, WORK)).unwrap();
    assert_eq!(stopped, Continued::Stopped { words: crate::continue_on::OPEN_IN_ANOTHER_SESSION.into(), from: None });
    assert_eq!(fake.steps(), ["copy work0001", "end pty-a on main", "card ended pty-a"]);
}

#[test]
fn a_link_that_fails_leaves_the_card_on_its_old_account_with_only_the_way_back() {
    let fake = Fake { link_fails: true, ..Fake::default() };
    let failed = run(&fake, &fake, &press(None, WORK)).unwrap();
    assert_eq!(failed, Continued::Failed { words: crate::continue_on::not_shared("Work"), from: None, retry: false });
    assert_eq!(fake.steps(), ["copy work0001", "end pty-a on main", "opening", "link work0001", "card ended pty-a"]);
}

#[test]
fn a_new_builder_that_doesnt_start_says_s18_and_offers_both_ways() {
    let fake = Fake { resume_fails: true, ..Fake::default() };
    let failed = run(&fake, &fake, &press(None, WORK)).unwrap();
    assert_eq!(failed, Continued::Failed { words: did_not_open("Work"), from: None, retry: true });
    assert_eq!(
        did_not_open("Work"),
        "Claude didn't open this conversation on Work. It is still kept, and you can go back."
    );
    let steps = fake.steps();
    assert_eq!(steps.last().map(String::as_str), Some("card ended pty-a"));
    assert!(steps.contains(&"resume on work0001 in conv-old".to_string()));
}

#[test]
fn the_cards_own_refusal_at_the_resume_says_its_own_words_not_s18() {
    let refusal = "Plyloft is stopping its work for an update; start it again after.".to_string();
    let fake = Fake { resume_refused: Some(refusal.clone()), ..Fake::default() };
    let failed = run(&fake, &fake, &press(None, WORK)).unwrap();
    assert_eq!(failed, Continued::Failed { words: refusal, from: None, retry: false });
    assert_eq!(fake.steps().last().map(String::as_str), Some("card ended pty-a"));
}

#[test]
fn a_panic_after_the_end_still_writes_the_card_as_ended() {
    let fake = Fake { resume_panics: true, ..Fake::default() };
    let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run(&fake, &fake, &press(None, WORK))));
    assert!(outcome.is_err());
    assert_eq!(fake.steps().last().map(String::as_str), Some("card ended pty-a"));
}

#[test]
fn a_move_that_went_through_doesnt_write_the_card_as_ended() {
    let fake = Fake::default();
    assert!(matches!(run(&fake, &fake, &press(None, WORK)), Ok(Continued::Moved { .. })));
    assert!(fake.steps().iter().all(|s| !s.starts_with("card ended")));
}

#[test]
fn an_ended_builder_is_moved_without_an_end() {
    let fake = Fake::default();
    let req = request_for(&card(Some(WORK), None), None, Some("main")).unwrap();
    let moved = run(&fake, &fake, &req).unwrap();
    assert!(matches!(moved, Continued::Moved { .. }));
    assert_eq!(fake.steps(), ["opening", "link work0001", "resume on main in conv-old"]);
}

#[test]
fn the_outcome_reads_as_the_window_expects() {
    let moved = serde_json::to_value(Continued::Moved { pty_id: "p".into(), conversation_id: "c".into() }).unwrap();
    assert_eq!(moved, serde_json::json!({"kind": "moved", "ptyId": "p", "conversationId": "c"}));
    let failed = serde_json::to_value(Continued::Failed { words: "w".into(), from: Some(WORK.into()), retry: true }).unwrap();
    assert_eq!(failed, serde_json::json!({"kind": "failed", "words": "w", "from": WORK, "retry": true}));
}

// ── The Builder's own session file ────────────────────────────────────

#[test]
fn the_conversation_now_is_read_from_the_builders_session_file() {
    let dir = tempfile::tempdir().unwrap();
    assert_eq!(current_conversation(dir.path(), 77), None);
    std::fs::create_dir_all(dir.path().join("sessions")).unwrap();
    std::fs::write(dir.path().join("sessions").join("77.json"), r#"{"pid":77,"sessionId":"conv-now","cwd":"/x"}"#).unwrap();
    assert_eq!(current_conversation(dir.path(), 77).as_deref(), Some("conv-now"));
    std::fs::write(dir.path().join("sessions").join("78.json"), "not json").unwrap();
    assert_eq!(current_conversation(dir.path(), 78), None);
}

/// 1.181.0 (Windows walk): a Builder whose Claude runs under the PTY's child
/// (a launcher, a relaunch): its file is named by Claude's own pid, which
/// `PtyRegistry::claude_pid` gives `live_pid` (the rule below) — the
/// conversation is found from it, never from the PTY's own pid.
#[test]
fn the_conversation_now_is_read_from_the_file_of_a_claude_under_the_builders_child() {
    let dir = tempfile::tempdir().unwrap();
    let sessions = dir.path().join("sessions");
    std::fs::create_dir_all(&sessions).unwrap();
    let folder = tempfile::tempdir().unwrap();
    // This test's own process stands for the live Claude under the child.
    let claude = std::process::id();
    let root = u32::MAX - 7;
    // The Builder was spawned a moment before its Claude started.
    let since = chrono::Utc::now().timestamp_millis() - 1_000;
    std::fs::write(
        sessions.join(format!("{claude}.json")),
        serde_json::json!({"pid": claude, "sessionId": "conv-child", "cwd": folder.path().to_string_lossy(), "startedAt": since + 500})
            .to_string(),
    )
    .unwrap();
    assert_eq!(current_conversation(dir.path(), root), None, "the PTY's own pid has no file");
    let pid = crate::terminal_sessions::resolve_claude_pid(&sessions, root, folder.path(), Some(since), || vec![root, claude]);
    assert_eq!(pid, claude);
    assert_eq!(current_conversation(dir.path(), pid).as_deref(), Some("conv-child"));
    // Not one of the session's processes: the PTY's own pid, as before.
    assert_eq!(crate::terminal_sessions::resolve_claude_pid(&sessions, root, folder.path(), Some(since), || vec![root]), root);
}

#[cfg(windows)]
#[test]
fn a_windows_copy_is_pressed_from_its_own_folder() {
    let mut c = card(None, Some("pty-a"));
    c.worktree_path = Some(r"C:\Users\someone\code\lyra-c1".into());
    let req = request_for(&c, Some(&live(None)), Some(WORK)).unwrap();
    assert_eq!(req.cwd, r"C:\Users\someone\code\lyra-c1");
    // Its project keys are the ones Claude uses for that folder.
    let keys = crate::continue_on::project_keys(Path::new(&req.cwd));
    assert!(keys.iter().any(|k| k.eq_ignore_ascii_case("C--Users-someone-code-lyra-c1")), "{keys:?}");
}

// ── The registry and the limit, tied to the session they were read from ──

#[test]
fn the_registry_marks_the_moves_own_exit_once_and_forgets_only_that_session() {
    let registry = BuilderRegistry::default();
    registry.insert_for_test("c1", "pty-a", "claude");
    registry.mark_moving("pty-a");
    assert!(registry.take_moving("pty-a"));
    assert!(!registry.take_moving("pty-a"), "asked once");
    registry.mark_moving("pty-a");
    registry.unmark_moving("pty-a");
    assert!(!registry.take_moving("pty-a"));
    // A newer session under the card isn't forgotten for the old PTY.
    registry.forget_if("c1", "pty-old");
    assert_eq!(registry.get_pty("c1").as_deref(), Some("pty-a"));
    registry.forget_if("c1", "pty-a");
    assert_eq!(registry.get_pty("c1"), None);
}

#[test]
fn the_builder_being_moved_is_not_open_elsewhere_but_another_builder_is() {
    let registry = BuilderRegistry::default();
    registry.insert_claude_for_test("c1", "conv-1", None);
    assert!(registry.runs_conversation("conv-1"));
    assert!(!registry.runs_conversation_except("conv-1", "c1"));
    registry.insert_claude_for_test("c2", "conv-1", None);
    assert!(registry.runs_conversation_except("conv-1", "c1"));
    let facts = registry.session_facts("c1").unwrap();
    assert_eq!((facts.0.as_str(), facts.1.as_str(), facts.2.as_deref()), ("pty-c1", "claude", Some("conv-1")));
}

fn limit_at(at: &str) -> serde_json::Value {
    serde_json::json!({"type": "assistant", "isApiErrorMessage": true, "uuid": "e1", "timestamp": at,
        "message": {"role": "assistant", "content": [{"type": "text", "text": "You've hit your limit \u{b7} resets 3pm"}]}})
}

fn ms(at: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(at).unwrap().timestamp_millis()
}

#[test]
fn a_limit_written_before_the_session_started_is_not_its_limit() {
    let tail = format!("{}\n", limit_at("2026-12-03T10:00:00.000Z"));
    // Read with no start: as before (the rule alone).
    assert_eq!(crate::builder::transcript_usage_limit(&tail, false), Some(Some("3pm".into())));
    // A session that started after it (a Continue on's): not its limit.
    assert_eq!(crate::builder::transcript_usage_limit_since(&tail, false, Some(ms("2026-12-03T10:05:00Z"))), None);
    // One it hit itself, after it started: its limit.
    assert_eq!(
        crate::builder::transcript_usage_limit_since(&tail, false, Some(ms("2026-12-03T09:55:00Z"))),
        Some(Some("3pm".into()))
    );
    // No time on the entry: not counted once the session's start is known.
    let untimed = format!("{}\n", serde_json::json!({"type": "assistant", "isApiErrorMessage": true,
        "message": {"role": "assistant", "content": [{"type": "text", "text": "usage limit reached"}]}}));
    assert_eq!(crate::builder::transcript_usage_limit_since(&untimed, false, Some(1)), None);
}

#[test]
fn after_a_switch_the_card_no_longer_shows_the_old_accounts_limit() {
    let dir = tempfile::tempdir().unwrap();
    let transcript = dir.path().join("conv-1.jsonl");
    std::fs::write(&transcript, format!("{}\n", limit_at("2026-12-03T10:00:00.000Z"))).unwrap();
    // The session on the old account: stopped at its limit.
    let registry = BuilderRegistry::default();
    registry.insert_claude_since_for_test("e6-switch", "conv-1", transcript.clone(), ms("2026-12-03T09:00:00Z"));
    let blocks = registry.session_blocks();
    assert_eq!(blocks.iter().find(|b| b.key == "e6-switch").map(|b| b.kind), Some(crate::builder::SessionBlockKind::UsageLimit));
    // The test bridge's limit too, set on the old session.
    crate::builder::inject_block("e6-switch", Some((crate::builder::SessionBlockKind::UsageLimit, Some("5pm".into()))));
    // The move: the old session forgotten, the new one (same conversation,
    // the same transcript still ending on the old limit) started after it.
    registry.forget_if("e6-switch", "pty-e6-switch");
    registry.insert_claude_since_for_test("e6-switch", "conv-1", transcript.clone(), ms("2026-12-03T10:05:00Z"));
    assert!(registry.session_blocks().iter().all(|b| b.key != "e6-switch"), "the old limit isn't the new session's");
    // A limit the new account reaches itself is shown again.
    let mut both = std::fs::read_to_string(&transcript).unwrap();
    both.push_str(&format!("{}\n", limit_at("2026-12-03T11:00:00.000Z")));
    std::fs::write(&transcript, both).unwrap();
    assert!(registry.session_blocks().iter().any(|b| b.key == "e6-switch"));
}

#[test]
fn a_plain_resume_on_the_same_account_still_shows_the_limit_it_stopped_at() {
    // 1.179.0's behaviour: the transcript's last entry is the limit, and the
    // session resumed on the same account reads every entry.
    let dir = tempfile::tempdir().unwrap();
    let transcript = dir.path().join("conv-r.jsonl");
    std::fs::write(&transcript, format!("{}\n", limit_at("2026-12-03T10:00:00.000Z"))).unwrap();
    let registry = BuilderRegistry::default();
    registry.insert_claude_for_test("e6-plain", "conv-r", Some(transcript.clone()));
    assert!(registry.session_blocks().iter().any(|b| b.key == "e6-plain"), "shown, with Start fresh on and Continue on");
    // The same session moved by a Continue on reads only from its start.
    registry.read_limit_from("e6-plain", ms("2026-12-03T10:05:00Z"));
    assert!(registry.session_blocks().iter().all(|b| b.key != "e6-plain"));
}

#[test]
fn the_new_account_and_conversation_go_on_the_card_together() {
    let mut c = card(None, Some("pty-a"));
    let b = c.builder.as_mut().unwrap();
    crate::builder::apply_continue_to(b, &ContinueTo { account: Some(WORK.into()), conversation_id: "conv-new".into() });
    assert_eq!((b.account.as_deref(), b.claude_session_id.as_deref()), (Some(WORK), Some("conv-new")));
    // The run, the phase and the history stay as they were.
    assert_eq!((b.started_at, b.snapshots.len(), b.vendor.as_str()), (1, 0, "claude"));
}
