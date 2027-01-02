//! The account chosen for one card's Builder or Reviewer: where each starts,
//! and that the choice stays on this computer's card.

use super::*;
use crate::kanban::{KanbanStore, KANBAN_SCHEMA_VERSION};
use serde_json::json;

fn list() -> ClaudeAccountsSettings {
    serde_json::from_value(json!({ "accounts": [{ "id": "aaaa1111", "name": "Work", "addedAt": "" }] })).unwrap()
}

fn card(accounts: Option<CardAccounts>) -> KanbanCard {
    let mut card: KanbanCard = serde_json::from_value(json!({
        "id": "c1", "workspaceId": "ws", "title": "t", "columnId": "todo", "createdAt": 1, "updatedAt": 5
    }))
    .unwrap();
    card.accounts = accounts;
    card
}

fn on(role: AgentRole, id: &str) -> Option<CardAccounts> {
    CardAccounts::with(None, "claude", role, Some(id.into()))
}

#[test]
fn each_role_of_each_ai_has_its_own_choice() {
    let both = CardAccounts::with(on(AgentRole::Builder, "aaaa1111"), "claude", AgentRole::Challenger, Some("main".into()));
    let c = card(both.clone());
    assert_eq!(wanted(&c, "claude", AgentRole::Builder), Some("aaaa1111"));
    assert_eq!(wanted(&c, "claude", AgentRole::Challenger), Some("main"));
    assert_eq!(wanted(&c, "codex", AgentRole::Builder), None);
    let one = CardAccounts::with(both, "claude", AgentRole::Builder, None);
    assert_eq!(CardAccounts::with(one, "claude", AgentRole::Challenger, None), None, "nothing chosen, nothing kept");
}

#[test]
fn only_a_listed_account_can_be_chosen() {
    let ok = |vendor, id| acceptable_in(&list(), vendor, id);
    assert_eq!(ok("claude", Some("aaaa1111")), Ok(()));
    assert_eq!(ok("claude", Some("main")), Ok(()));
    assert_eq!(ok("claude", None), Ok(()));
    assert!(ok("claude", Some("gone0000")).is_err());
    assert!(ok("codex", Some("main")).is_err());
    assert_eq!(ok("codex", None), Ok(()));
    assert!(ok("other", None).is_err());
}

#[test]
fn a_review_starts_on_the_chosen_account_or_stops_and_says_so() {
    let new_chats = || Some("bbbb2222".to_string());
    let ready = |id: &str| Ok((id != "main").then(|| id.to_string()));
    let start = |c: &KanbanCard, p| for_role_in(Some(c), p, AgentRole::Challenger, new_chats, ready);
    assert_eq!(start(&card(None), Provider::Claude), Ok(Some("bbbb2222".into())), "none chosen: as before");
    assert_eq!(start(&card(on(AgentRole::Builder, "aaaa1111")), Provider::Claude), Ok(Some("bbbb2222".into())), "the Builder's is not the Reviewer's");
    let c = card(on(AgentRole::Challenger, "aaaa1111"));
    assert_eq!(start(&c, Provider::Claude), Ok(Some("aaaa1111".into())));
    assert_eq!(start(&card(on(AgentRole::Challenger, "main")), Provider::Claude), Ok(None), "Main, also when new chats start elsewhere");
    assert_eq!(for_role_in(Some(&c), Provider::Codex, AgentRole::Challenger, new_chats, |_| panic!("Codex has one")), Ok(None));
    let stop = for_role_in(Some(&c), Provider::Claude, AgentRole::Challenger, || panic!("never another account"), |_| Err("Work isn’t signed in.".into()));
    assert_eq!(stop, Err("Work isn’t signed in.".into()));
    // The window knows the stop by these words; a pull request can quote them.
    let line = format!("export const REVIEW_ACCOUNT_STOP = {REVIEW_STOP_REASON:?};");
    assert!(include_str!("../../src/lib/cardAccounts.ts").contains(&line));
}

/// Continue on, Start fresh and a build picked of two move the Builder, and
/// leave the card's choice as it was.
#[test]
fn the_checks_follow_the_account_the_builder_is_on() {
    let built = |vendor: &str, account: Option<&str>| {
        let mut c = card(on(AgentRole::Builder, "aaaa1111"));
        c.builder = serde_json::from_value(json!({ "vendor": vendor, "startedAt": 1, "account": account })).unwrap();
        c
    };
    assert_eq!(checks_ask_for(&built("claude", Some("bbbb2222"))), Some("bbbb2222"));
    assert_eq!(checks_ask_for(&built("claude", None)), Some("main"), "a Builder with no account is on Main");
    assert_eq!(checks_ask_for(&built("codex", None)), Some("aaaa1111"));
    assert_eq!(checks_ask_for(&card(on(AgentRole::Builder, "aaaa1111"))), Some("aaaa1111"));
    assert_eq!(checks_ask_for(&card(None)), None);
}

/// Its choice isn't known then: nothing starts on another account instead.
#[test]
fn a_board_that_cant_be_read_stops_the_start() {
    let tmp = tempfile::tempdir().unwrap();
    let store = KanbanStore::new(tmp.path().to_path_buf()).unwrap();
    store.create_card("ws", card(on(AgentRole::Builder, "aaaa1111"))).unwrap();
    assert!(card_in(&store, "ws", "c1").unwrap().unwrap().accounts.is_some());
    assert!(card_in(&store, "ws", "next-improvement").unwrap().is_none(), "no such card: as before");
    let board = crate::kanban::boards_dir(tmp.path()).join("ws.json");
    assert!(board.is_file());
    std::fs::write(&board, "{ not json").unwrap();
    let again = KanbanStore::new(tmp.path().to_path_buf()).unwrap();
    assert!(card_in(&again, "ws", "c1").is_err());
}

/// Planning, the card's chat, the plan with two AIs, agents and Claude checks
/// have no choice of their own: they take the one of the role they work as.
#[test]
fn what_works_for_a_card_follows_the_account_of_its_role() {
    let new_chats = || Some("bbbb2222".to_string());
    let ready = |id: &str| Ok(Some(id.to_string()));
    let c = card(on(AgentRole::Builder, "aaaa1111"));
    assert_eq!(for_role_in(Some(&c), Provider::Claude, AgentRole::Builder, new_chats, ready), Ok(Some("aaaa1111".into())));
    assert_eq!(for_role_in(Some(&c), Provider::Claude, AgentRole::Challenger, new_chats, ready), Ok(Some("bbbb2222".into())));
    assert_eq!(for_role_in(None, Provider::Claude, AgentRole::Builder, new_chats, ready), Ok(Some("bbbb2222".into())), "no card: as before");
    // The swarms' runs, the only others in these files, have no card here.
    for (file, source) in [
        ("intake.rs", include_str!("intake.rs")),
        ("chat.rs", include_str!("chat.rs")),
        ("discussion.rs", include_str!("discussion.rs")),
        ("agents.rs", include_str!("agents.rs")),
    ] {
        assert!(source.contains("card_accounts::for_session("), "{file}");
        assert!(!source.contains("ai_accounts::for_new_session("), "{file} starts Claude without asking the card");
    }
    let verify = include_str!("verify.rs");
    assert!(verify.contains("card_accounts::for_checks(") && !verify.contains("ai_accounts::for_new_session("));
    let intake = include_str!("intake.rs");
    assert!(intake.find("card_accounts::for_session(").unwrap() < intake.find("let _ = intake_store.delete_draft(workspace_id, card_id);").unwrap());
    let commands = include_str!("commands.rs");
    let run = &commands[commands.find("pub fn agent_run_request(").unwrap()..];
    assert!(run[..run.find("\n}\n").unwrap()].contains("start_run_for_card("));
}

#[test]
fn a_build_starts_on_the_account_of_the_press_then_on_the_cards() {
    let c = card(on(AgentRole::Builder, "aaaa1111"));
    let yes = |_: &str| Ok(());
    let start = |c: &KanbanCard, vendor, named: Option<&str>| for_builder_start_in(c, vendor, named.map(String::from), yes, yes);
    assert_eq!(start(&c, "claude", None), Ok(Some("aaaa1111".into())));
    assert_eq!(start(&c, "claude", Some("main")), Ok(Some("main".into())), "Start fresh on another one");
    assert_eq!(start(&card(None), "claude", None), Ok(None), "none chosen: as before");
    assert_eq!(start(&c, "codex", Some("main")), Ok(None));
    let refused = for_builder_start_in(&c, "claude", None, yes, |_| Err("removed".into()));
    assert_eq!(refused, Err("removed".into()), "never another one in its place");
}

/// The app's own state can't be made here: the card's account is read before
/// the card moves, and once for a whole review.
#[test]
fn the_choice_is_read_before_anything_starts() {
    let commands = include_str!("commands.rs");
    let start = &commands[commands.find("pub async fn builder_start(").unwrap()..];
    assert!(start.find("card_accounts::for_builder_start(").unwrap() < start.find("builder_start_prepare(").unwrap());
    let builder = include_str!("builder.rs");
    let review = &builder[builder.find("fn review_snapshot(").unwrap()..];
    let at = review.find("card_accounts::for_review(").unwrap();
    assert!(at < review.find("choose_challenger(").unwrap(), "the proof is of the account it runs on");
    assert!(at < review.find("started_review(").unwrap());
    let reviewer = include_str!("reviewer.rs");
    let pass = &reviewer[reviewer.find("fn run_collected_pass(").unwrap()..];
    assert!(!pass[..pass.find("timeout_secs,\n    ) {").unwrap()].contains("for_new_session("), "a pass takes the review's account");
}

/// Main trusts the review folder, Work doesn't: each one's own answer counts,
/// and the review it stops is told apart from one that can't run at all.
#[test]
fn the_reviewer_is_proved_on_the_account_it_runs_on() {
    let asked = |provider, claude: Result<Option<String>, String>| {
        let mut on = None;
        let answer = can_review(provider, &claude, |provider, account| {
            on = Some((provider, account.map(str::to_string)));
            Err("no".into())
        });
        (answer, on)
    };
    let work = || Ok(Some("aaaa1111".to_string()));
    assert_eq!(asked(Provider::Claude, work()).1, Some((Provider::Claude, Some("aaaa1111".into()))));
    assert_eq!(asked(Provider::Codex, work()).1, Some((Provider::Codex, None)));
    // Not ready: the review stops for it, no proof runs, Codex isn't asked.
    assert_eq!(asked(Provider::Claude, Err("signed out".into())), (Ok(()), None));

    let on_work = card(on(AgentRole::Challenger, "aaaa1111"));
    let trust = |account: Option<&str>| Some(account.is_none());
    assert!(waits_for_trust(&on_work, "codex", &work(), trust));
    assert!(!waits_for_trust(&on_work, "claude", &work(), trust), "Codex was the reviewer");
    assert!(!waits_for_trust(&on_work, "codex", &Ok(None), trust));
    assert!(!waits_for_trust(&card(None), "codex", &work(), trust), "none chosen: as before");
    assert!(!waits_for_trust(&on_work, "codex", &work(), |_| None), "unread: nothing is promised");
}

/// With the other accounts removed, a card that chose Main by name starts as
/// one that chose nothing: Claude asks for its own sign-in.
#[test]
fn main_chosen_by_name_is_no_choice_once_it_is_the_only_account() {
    let alone = ClaudeAccountsSettings::default();
    let out = |_: Option<&str>| crate::ai_accounts::SignedIn::No;
    assert_eq!(ai_accounts::ready_in(&alone, out, Some("main"), "the Builder"), Ok(None));
    assert!(ai_accounts::ready_in(&list(), out, Some("main"), "the Builder").is_err());
}

/// The window tells a review stopped by a limit by this reason.
#[test]
fn the_limit_reason_is_the_one_the_window_reads() {
    let reason = crate::review_failure::classify(crate::claude_session::USAGE_LIMIT, None, false, false).reason();
    let line = format!("export const REVIEW_USAGE_LIMIT = \"{reason}\";");
    assert!(include_str!("../../src/lib/cardAccounts.ts").contains(&line), "{line}");
}

#[test]
fn a_review_keeps_the_account_it_ran_on() {
    assert_eq!(kept(Provider::Claude, Some("aaaa1111")).as_deref(), Some("aaaa1111"));
    assert_eq!(kept(Provider::Claude, None).as_deref(), Some("main"));
    assert_eq!(kept(Provider::Codex, None), None);
    let old: crate::kanban::BuilderReview =
        serde_json::from_str(r#"{"snapshotN": 1, "provider": "claude", "status": "done", "at": 1}"#).unwrap();
    assert_eq!(old.account, None);
    assert!(!serde_json::to_string(&old).unwrap().contains("\"account\""), "an older review is saved as it was");
    let new = crate::kanban::BuilderReview { account: Some("main".into()), ..old };
    assert!(serde_json::to_string(&new).unwrap().contains(r#""account":"main""#));
}

#[test]
fn a_board_from_before_card_accounts_loads_unchanged() {
    let tmp = tempfile::tempdir().unwrap();
    let store = KanbanStore::new(tmp.path().to_path_buf()).unwrap();
    store.save("ws", vec![card(None)]).unwrap();
    let path = tmp.path().join(crate::kanban::KANBAN_SUBDIR).join("ws.json");
    let json = format!(
        r#"{{"version": {KANBAN_SCHEMA_VERSION}, "cards": [{{"id": "c1", "workspaceId": "ws", "title": "old", "columnId": "todo", "createdAt": 1, "updatedAt": 5}}]}}"#
    );
    std::fs::write(&path, &json).unwrap();
    let store = KanbanStore::new(tmp.path().to_path_buf()).unwrap();
    let cards = store.load("ws").unwrap();
    assert_eq!(cards[0].accounts, None);
    store.save("ws", cards).unwrap();
    assert!(!std::fs::read_to_string(&path).unwrap().contains("\"accounts\""), "nothing chosen, nothing written");
    let changed = store.set_card_account("ws", "c1", "claude", AgentRole::Challenger, Some("aaaa1111".into())).unwrap();
    assert_eq!(changed.updated_at, 5, "not an edit of the card");
    let again = KanbanStore::new(tmp.path().to_path_buf()).unwrap().get_card("ws", "c1").unwrap();
    assert_eq!(wanted(&again, "claude", AgentRole::Challenger), Some("aaaa1111"));
}
