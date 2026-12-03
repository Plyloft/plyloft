//! 1.180.0 (E5): Continue on's order and every refusal, with a fake world
//! (no Claude, no PTY, no folder of the person's).

use super::*;
use std::cell::RefCell;
use std::collections::HashMap;

/// A world whose facts the test sets and whose steps it records.
struct Fake {
    signed_in: HashMap<Option<String>, SignedIn>,
    /// The live session's pid, and what its record reads.
    live: Option<(u32, Option<String>, Option<String>)>,
    /// Accounts whose folder reaches the conversation.
    transcript: Vec<Option<String>>,
    /// Accounts whose folder reaches it once the links are made.
    transcript_after_link: Vec<Option<String>>,
    open_elsewhere: bool,
    open_after_end: bool,
    keys: HashMap<String, KeyState>,
    others: HashMap<String, usize>,
    /// Secondaries whose `plans/` and `file-history/` aren't linked yet.
    side_unlinked: Vec<String>,
    /// Sessions on a secondary in any project.
    anywhere: HashMap<String, usize>,
    /// Sessions on a secondary that start after the end (seen only by the
    /// count under the engine's lock).
    started_after_end: HashMap<String, usize>,
    /// When set, `transcript_on` reads this real folder (any account).
    folder: Option<PathBuf>,
    copy_fails: bool,
    end: Ended,
    link_fails: Option<String>,
    /// The project links, but `plans/` or `file-history/` don't.
    side_fails: Option<String>,
    linked: RefCell<bool>,
    calls: RefCell<Vec<String>>,
}

impl Default for Fake {
    fn default() -> Self {
        Fake {
            signed_in: HashMap::new(),
            live: Some((4242, Some("conv-1".into()), None)),
            transcript: vec![None],
            transcript_after_link: vec![None, Some("work0001".into()), Some("othr0002".into())],
            open_elsewhere: false,
            open_after_end: false,
            keys: HashMap::new(),
            others: HashMap::new(),
            side_unlinked: Vec::new(),
            anywhere: HashMap::new(),
            started_after_end: HashMap::new(),
            folder: None,
            copy_fails: false,
            end: Ended::Gone,
            link_fails: None,
            side_fails: None,
            linked: RefCell::new(false),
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
        self.calls().iter().any(|c| c.starts_with("end"))
    }
    /// Sessions that started after the end, on `secondary`.
    fn late(&self, secondary: &str) -> usize {
        if self.ended() {
            *self.started_after_end.get(secondary).unwrap_or(&0)
        } else {
            0
        }
    }
    /// The steps that change something, in order.
    fn steps(&self) -> Vec<String> {
        self.calls()
            .into_iter()
            .filter(|c| c.starts_with("copy") || c.starts_with("end") || c.starts_with("link") || c.starts_with("refused"))
            .collect()
    }
}

const ACCOUNTS: [&str; 2] = ["work0001", "othr0002"];

impl World for Fake {
    fn known(&self, account: Option<&str>) -> bool {
        account.is_none_or(|id| ACCOUNTS.contains(&id))
    }
    fn name(&self, account: Option<&str>) -> String {
        match account {
            None => "Main".into(),
            Some("work0001") => "Work".into(),
            Some("othr0002") => "Second Max".into(),
            Some(other) => other.into(),
        }
    }
    fn signed_in(&self, account: Option<&str>) -> SignedIn {
        *self.signed_in.get(&account.map(str::to_string)).unwrap_or(&SignedIn::Yes)
    }
    fn live_pid(&self, _pty: &str) -> Option<u32> {
        self.live.as_ref().map(|(pid, _, _)| *pid)
    }
    fn live_conversation(&self, _pty: &str, _pid: u32) -> Option<(Option<String>, Option<String>)> {
        self.live.as_ref().map(|(_, id, account)| (id.clone(), account.clone()))
    }
    fn transcript_on(&self, account: Option<&str>, id: &str) -> bool {
        if let Some(folder) = &self.folder {
            return crate::claude_session::find_transcript(folder, id).is_some();
        }
        let account = account.map(str::to_string);
        if *self.linked.borrow() {
            self.transcript_after_link.contains(&account)
        } else {
            self.transcript.contains(&account)
        }
    }
    fn open_elsewhere(&self, _id: &str, _cwd: &Path, except_pty: Option<&str>, except_pid: Option<u32>) -> bool {
        self.note(format!("open?{}:{}", except_pty.unwrap_or("-"), except_pid.map_or("-".into(), |p| p.to_string())));
        if self.ended() {
            self.open_after_end
        } else {
            self.open_elsewhere
        }
    }
    fn key_state(&self, secondary: &str, _key: &str) -> KeyState {
        *self.keys.get(secondary).unwrap_or(&KeyState::Linked)
    }
    fn side_linked(&self, secondary: &str) -> bool {
        !self.side_unlinked.iter().any(|s| s == secondary)
    }
    fn others_in_project(&self, secondary: &str, _keys: &[String], _except_pty: Option<&str>, _except_pid: Option<u32>) -> usize {
        *self.others.get(secondary).unwrap_or(&0) + self.late(secondary)
    }
    fn sessions_on(&self, secondary: &str, _except_pty: Option<&str>, _except_pid: Option<u32>) -> usize {
        *self.anywhere.get(secondary).unwrap_or(&0) + self.late(secondary)
    }
    fn safety_copy(&self, _workspace_id: &str, _keys: &[String], secondary: &str) -> Result<(), String> {
        self.note(format!("copy {secondary}"));
        if self.copy_fails {
            Err(crate::safety_copy_commands::NOT_MADE.into())
        } else {
            Ok(())
        }
    }
    fn end(&self, pty: &str, from: Option<&str>) -> Ended {
        self.note(format!("end {pty} on {}", from.unwrap_or("main")));
        self.end
    }
    fn link(&self, secondary: &str, _keys: &[String], still_free: &dyn Fn() -> bool) -> Result<bool, (LinkPart, ShareError)> {
        if !still_free() {
            self.note(format!("refused link {secondary}"));
            return Ok(false);
        }
        self.note(format!("link {secondary}"));
        if self.link_fails.as_deref() == Some(secondary) {
            return Err((LinkPart::Projects, ShareError::Clash(PathBuf::from("projects/x/conv.jsonl"))));
        }
        *self.linked.borrow_mut() = true;
        if self.side_fails.as_deref() == Some(secondary) {
            return Err((LinkPart::ConversationSide, ShareError::NotAFolder(PathBuf::from("plans"))));
        }
        Ok(true)
    }
}

fn press(from: Option<&str>, to: Option<&str>) -> ContinueRequest {
    ContinueRequest {
        workspace_id: "ws1".into(),
        cwd: "/Users/someone/code/lyra".into(),
        pty_id: Some("pty-a".into()),
        conversation_id: Some("conv-old".into()),
        from: from.map(str::to_string),
        to: to.map(str::to_string),
    }
}

/// The request the window sends for the link, from what close returned.
fn after_close(req: &ContinueRequest, checked: &Checked) -> ContinueRequest {
    ContinueRequest {
        pty_id: None,
        conversation_id: Some(checked.conversation_id.clone()),
        from: checked.from.clone(),
        ..req.clone()
    }
}

// ── The order ──────────────────────────────────────────────────────────

#[test]
fn main_to_a_secondary_checks_copies_ends_then_links_in_that_order() {
    let world = Fake { keys: HashMap::from([("work0001".into(), KeyState::Absent)]), ..Fake::default() };
    let req = press(None, Some("work0001"));
    let checked = check(&world, &req).unwrap();
    assert!(checked.first_time, "Work has no link for this project yet: the first-time sheet");
    assert!(world.steps().is_empty(), "a check changes nothing");
    let closed = close(&world, &req).unwrap();
    assert_eq!(closed.conversation_id, "conv-1", "the conversation the live tile is in now, not the one it opened");
    assert_eq!(world.steps(), ["copy work0001", "end pty-a on main"]);
    link(&world, &after_close(&req, &closed)).unwrap();
    assert_eq!(world.steps(), ["copy work0001", "end pty-a on main", "link work0001"]);
    // The pressed session itself is never "somewhere else".
    assert!(world.calls().contains(&"open?pty-a:4242".to_string()));
}

#[test]
fn going_back_to_the_primary_makes_no_copy_and_links_the_source() {
    let world = Fake {
        live: Some((7, Some("conv-1".into()), Some("work0001".into()))),
        transcript: vec![Some("work0001".into())],
        ..Fake::default()
    };
    let req = press(Some("work0001"), Some("main"));
    let closed = close(&world, &req).unwrap();
    assert_eq!(closed.from.as_deref(), Some("work0001"));
    assert!(!closed.first_time, "Work already links this project");
    link(&world, &after_close(&req, &closed)).unwrap();
    assert_eq!(world.steps(), ["end pty-a on work0001", "link work0001"], "no safety copy toward the primary");
}

#[test]
fn a_secondary_to_another_links_both_and_copies_for_the_target() {
    let world = Fake {
        live: Some((7, Some("conv-1".into()), Some("work0001".into()))),
        transcript: vec![Some("work0001".into())],
        ..Fake::default()
    };
    let req = press(Some("work0001"), Some("othr0002"));
    let closed = close(&world, &req).unwrap();
    link(&world, &after_close(&req, &closed)).unwrap();
    assert_eq!(world.steps(), ["copy othr0002", "end pty-a on work0001", "link work0001", "link othr0002"]);
}

#[test]
fn an_ended_tile_skips_the_end_and_uses_its_own_conversation_and_account() {
    let world = Fake { live: None, transcript: vec![Some("work0001".into())], ..Fake::default() };
    let req = ContinueRequest { pty_id: None, ..press(Some("work0001"), None) };
    let closed = close(&world, &req).unwrap();
    assert_eq!(closed.conversation_id, "conv-old");
    assert_eq!(closed.from.as_deref(), Some("work0001"));
    assert_eq!(world.steps(), Vec::<String>::new(), "nothing to end, no copy toward the primary");
}

#[test]
fn a_tile_whose_session_ended_since_the_window_looked_is_treated_as_ended() {
    // The window sent a PTY id, but the registry has no live session for it.
    let world = Fake { live: None, ..Fake::default() };
    let closed = close(&world, &press(None, Some("work0001"))).unwrap();
    assert_eq!(world.steps(), ["copy work0001"]);
    assert_eq!(closed.conversation_id, "conv-old");
}

// ── Refusals before anything happens ───────────────────────────────────

#[test]
fn a_target_not_signed_in_is_refused_with_s3() {
    let world = Fake { signed_in: HashMap::from([(Some("work0001".into()), SignedIn::No)]), ..Fake::default() };
    assert_eq!(close(&world, &press(None, Some("work0001"))), Err("Work isn't signed in.".to_string()));
    assert!(world.steps().is_empty());
    // "Can't tell" is not "not signed in": the press goes on.
    let world = Fake { signed_in: HashMap::from([(Some("work0001".into()), SignedIn::Unknown)]), ..Fake::default() };
    assert!(check(&world, &press(None, Some("work0001"))).is_ok());
}

#[test]
fn a_session_with_no_conversation_yet_is_refused_with_s4() {
    // No transcript yet: Claude writes it at the first message.
    let world = Fake { transcript: vec![], ..Fake::default() };
    assert_eq!(check(&world, &press(None, Some("work0001"))), Err(NO_CONVERSATION_YET.to_string()));
    // No id at all.
    let world = Fake { live: Some((1, None, None)), ..Fake::default() };
    let req = ContinueRequest { conversation_id: None, ..press(None, Some("work0001")) };
    assert_eq!(check(&world, &req), Err(NO_CONVERSATION_YET.to_string()));
    assert_eq!(NO_CONVERSATION_YET, "This session has no conversation yet.");
}

#[test]
fn a_conversation_open_elsewhere_is_refused_with_s15_before_any_copy() {
    let world = Fake { open_elsewhere: true, ..Fake::default() };
    assert_eq!(close(&world, &press(None, Some("work0001"))), Err(OPEN_IN_ANOTHER_SESSION.to_string()));
    assert!(world.steps().is_empty());
    assert_eq!(OPEN_IN_ANOTHER_SESSION, "This conversation is open in another session. Close it there first.");
}

#[test]
fn a_project_folder_linked_somewhere_else_is_refused_with_s17_before_anything_moves() {
    let world = Fake { keys: HashMap::from([("work0001".into(), KeyState::Elsewhere)]), ..Fake::default() };
    assert_eq!(
        close(&world, &press(None, Some("work0001"))),
        Err("Plyloft couldn't share this project's conversations with Work. Nothing was moved.".to_string())
    );
    assert!(world.steps().is_empty());
}

#[test]
fn other_sessions_on_the_secondary_in_this_project_refuse_the_first_link_with_s45() {
    for state in [KeyState::Own, KeyState::Absent] {
        let world = Fake {
            keys: HashMap::from([("work0001".into(), state)]),
            others: HashMap::from([("work0001".into(), 1)]),
            ..Fake::default()
        };
        assert_eq!(
            close(&world, &press(None, Some("work0001"))),
            Err("Close the other sessions running on Work in this project first.".to_string()),
            "{state:?}"
        );
        assert!(world.steps().is_empty());
    }
    // Once the folder is a link, nothing moves: other sessions don't matter.
    let world = Fake {
        keys: HashMap::from([("work0001".into(), KeyState::Linked)]),
        others: HashMap::from([("work0001".into(), 3)]),
        ..Fake::default()
    };
    assert!(close(&world, &press(None, Some("work0001"))).is_ok());
}

#[test]
fn a_session_anywhere_on_a_secondary_whose_plans_are_not_linked_yet_refuses_with_s45() {
    // The project is linked, but `plans/` and `file-history/` aren't: they
    // hold every project's, so a session in another project counts.
    let world = Fake {
        side_unlinked: vec!["work0001".into()],
        anywhere: HashMap::from([("work0001".into(), 1)]),
        ..Fake::default()
    };
    assert_eq!(
        close(&world, &press(None, Some("work0001"))),
        Err("Close the other sessions running on Work in this project first.".to_string())
    );
    assert!(world.steps().is_empty(), "refused before anything is ended");
    // No session anywhere: it goes on, as a first time.
    let world = Fake { side_unlinked: vec!["work0001".into()], ..Fake::default() };
    assert!(check(&world, &press(None, Some("work0001"))).unwrap().first_time);
    // Already linked: sessions elsewhere don't matter.
    let world = Fake { anywhere: HashMap::from([("work0001".into(), 4)]), ..Fake::default() };
    assert!(close(&world, &press(None, Some("work0001"))).is_ok());
}

#[test]
fn s45_names_the_source_when_the_source_is_the_secondary_that_moves() {
    let world = Fake {
        live: Some((7, Some("conv-1".into()), Some("work0001".into()))),
        transcript: vec![Some("work0001".into())],
        keys: HashMap::from([("work0001".into(), KeyState::Own)]),
        others: HashMap::from([("work0001".into(), 1)]),
        ..Fake::default()
    };
    assert_eq!(
        check(&world, &press(Some("work0001"), None)),
        Err("Close the other sessions running on Work in this project first.".to_string())
    );
}

#[test]
fn a_tile_on_a_removed_account_goes_on_from_the_primary() {
    // Q3 (owner): the tile ran on an account since removed from Plyloft; its
    // conversation is reachable from the primary's folder.
    let world = Fake { live: Some((7, Some("conv-1".into()), Some("gone0003".into()))), ..Fake::default() };
    let req = press(Some("gone0003"), Some("work0001"));
    let closed = close(&world, &req).unwrap();
    assert_eq!(closed.from, None, "it leaves from the primary");
    link(&world, &after_close(&req, &closed)).unwrap();
    assert_eq!(world.steps(), ["copy work0001", "end pty-a on main", "link work0001"]);
    // Pressing the primary resumes it there: nothing to link.
    let world = Fake { live: Some((7, Some("conv-1".into()), Some("gone0003".into()))), ..Fake::default() };
    let req = press(Some("gone0003"), Some("main"));
    let closed = close(&world, &req).unwrap();
    // The window sends the tile's own account again; the link maps it the same way.
    link(&world, &ContinueRequest { from: Some("gone0003".into()), ..after_close(&req, &closed) }).unwrap();
    assert_eq!(world.steps(), ["end pty-a on main"]);
    // An ended tile on a removed account: the same.
    let world = Fake { live: None, ..Fake::default() };
    let req = ContinueRequest { pty_id: None, ..press(Some("gone0003"), Some("main")) };
    assert!(close(&world, &req).is_ok());
    assert!(has_conversation(&world, &req), "its menu offers the move");
    // Not reachable from the primary: refused, nothing changed.
    let world = Fake { live: None, transcript: vec![], ..Fake::default() };
    assert_eq!(close(&world, &req), Err(UNKNOWN_ACCOUNT.to_string()));
    assert!(world.steps().is_empty());
}

#[test]
fn an_account_plyloft_does_not_list_or_the_same_account_is_refused() {
    let world = Fake::default();
    assert_eq!(check(&world, &press(None, Some("gone0003"))), Err(UNKNOWN_ACCOUNT.to_string()));
    assert_eq!(check(&world, &press(None, None)), Err(UNKNOWN_ACCOUNT.to_string()), "Main to Main");
    assert!(world.steps().is_empty());
}

// ── Failures part way ──────────────────────────────────────────────────

#[test]
fn no_safety_copy_stops_everything_with_s44() {
    let world = Fake { copy_fails: true, ..Fake::default() };
    assert_eq!(
        close(&world, &press(None, Some("work0001"))),
        Err("Plyloft couldn't make the safety copy, so nothing was moved.".to_string())
    );
    assert_eq!(world.steps(), ["copy work0001"], "the session is not ended");
}

#[test]
fn a_session_that_will_not_end_stops_everything_with_s16() {
    let world = Fake { end: Ended::StillRunning, ..Fake::default() };
    assert_eq!(
        close(&world, &press(None, Some("work0001"))),
        Err("Plyloft couldn't close the session on Main, so nothing changed. It is still running here.".to_string())
    );
    assert_eq!(world.steps(), ["copy work0001", "end pty-a on main"], "nothing is linked");
}

#[test]
fn a_claude_that_took_the_conversation_up_meanwhile_stops_after_the_end() {
    let world = Fake { open_after_end: true, ..Fake::default() };
    // Not "nothing changed": the session is ended. The close says so with
    // its own result, and the tile offers the way back.
    let closed = close(&world, &press(None, Some("work0001"))).unwrap();
    assert_eq!(closed.stopped.as_deref(), Some(OPEN_IN_ANOTHER_SESSION));
    assert_eq!(closed.from, None, "the way back is on Main");
    assert_eq!(world.steps(), ["copy work0001", "end pty-a on main"], "nothing is linked");
    // The second look leaves the old tile's own record out, and no pid.
    assert!(world.calls().contains(&"open?pty-a:-".to_string()));
    // A close that went through says nothing of the kind.
    let world = Fake::default();
    assert_eq!(close(&world, &press(None, Some("work0001"))).unwrap().stopped, None);
}

#[test]
fn sessions_started_on_the_secondary_since_the_check_refuse_the_link_with_s45() {
    let world = Fake {
        keys: HashMap::from([("work0001".into(), KeyState::Absent)]),
        started_after_end: HashMap::from([("work0001".into(), 1)]),
        ..Fake::default()
    };
    let req = press(None, Some("work0001"));
    let closed = close(&world, &req).unwrap();
    assert_eq!(
        link(&world, &after_close(&req, &closed)),
        Err("Close the other sessions running on Work in this project first.".to_string())
    );
    assert_eq!(world.steps(), ["copy work0001", "end pty-a on main", "refused link work0001"], "nothing moved");
    // Once the project and the side are linked, nothing moves: they don't matter.
    let world = Fake { started_after_end: HashMap::from([("work0001".into(), 2)]), ..Fake::default() };
    let closed = close(&world, &req).unwrap();
    assert!(link(&world, &after_close(&req, &closed)).is_ok());
}

#[test]
fn a_link_that_fails_is_s17_with_the_secondary_that_failed() {
    let world = Fake {
        live: Some((7, Some("conv-1".into()), Some("work0001".into()))),
        transcript: vec![Some("work0001".into())],
        link_fails: Some("othr0002".into()),
        ..Fake::default()
    };
    let req = press(Some("work0001"), Some("othr0002"));
    let closed = close(&world, &req).unwrap();
    assert_eq!(
        link(&world, &after_close(&req, &closed)),
        Err("Plyloft couldn't share this project's conversations with Second Max. Nothing was moved.".to_string())
    );
}

#[test]
fn plans_that_fail_to_link_after_the_project_did_is_s54_and_the_move_stops() {
    let world = Fake { side_fails: Some("work0001".into()), ..Fake::default() };
    let req = press(None, Some("work0001"));
    let closed = close(&world, &req).unwrap();
    // The transcript is reachable from Work now, but the move still stops:
    // plans and file history would be written apart from the primary's.
    assert_eq!(
        link(&world, &after_close(&req, &closed)),
        Err("Plyloft couldn't finish sharing this project's conversations with Work. Nothing was lost.".to_string())
    );
    assert_eq!(not_finished("Work"), "Plyloft couldn't finish sharing this project's conversations with Work. Nothing was lost.");
}

#[test]
fn a_resume_on_the_tiles_own_account_is_refused_while_the_conversation_is_open_elsewhere() {
    let req = ContinueRequest { pty_id: None, ..press(None, Some("main")) };
    let world = Fake { live: None, open_elsewhere: true, ..Fake::default() };
    assert_eq!(resume_check(&world, &req), Err(OPEN_IN_ANOTHER_SESSION.to_string()));
    let world = Fake { live: None, ..Fake::default() };
    assert_eq!(resume_check(&world, &req), Ok(Resumable { reachable: true }));
    assert!(world.steps().is_empty(), "a check changes nothing");
}

#[test]
fn a_resume_on_a_secondary_that_no_longer_reaches_the_transcript_points_to_the_primary() {
    // The links stopped half way: Work's folder doesn't reach it, Main's does.
    let req = ContinueRequest { pty_id: None, ..press(Some("work0001"), Some("work0001")) };
    let world = Fake { live: None, transcript: vec![None], ..Fake::default() };
    assert_eq!(resume_check(&world, &req), Ok(Resumable { reachable: false }));
    // A removed account: the same.
    let req = ContinueRequest { pty_id: None, ..press(Some("gone0003"), Some("gone0003")) };
    assert_eq!(resume_check(&world, &req), Ok(Resumable { reachable: false }));
    // Reachable nowhere: S4.
    let world = Fake { live: None, transcript: vec![], ..Fake::default() };
    assert_eq!(resume_check(&world, &req), Err(NO_CONVERSATION_YET.to_string()));
}

#[test]
fn back_to_main_from_a_secondary_that_no_longer_reaches_the_conversation_needs_no_link() {
    // A link stopped half way: the conversation is in Main's folder, Work's
    // folder doesn't reach it, and Work's own folder is in an odd state.
    let world = Fake {
        live: None,
        transcript: vec![None],
        keys: HashMap::from([("work0001".into(), KeyState::Elsewhere)]),
        link_fails: Some("work0001".into()),
        ..Fake::default()
    };
    let req = ContinueRequest { pty_id: None, ..press(Some("work0001"), Some("main")) };
    let checked = check(&world, &req).unwrap();
    assert!(!checked.first_time, "nothing to share: no first-time sheet");
    let closed = close(&world, &req).unwrap();
    link(&world, &after_close(&req, &closed)).unwrap();
    assert!(world.steps().is_empty(), "no copy, nothing to end, no link");
    // S15 still holds.
    let world = Fake { live: None, transcript: vec![None], open_elsewhere: true, ..Fake::default() };
    assert_eq!(check(&world, &req), Err(OPEN_IN_ANOTHER_SESSION.to_string()));
    // Toward another secondary, a source that can't reach it is still S4.
    let world = Fake { live: None, transcript: vec![None], ..Fake::default() };
    let req = ContinueRequest { pty_id: None, ..press(Some("work0001"), Some("othr0002")) };
    assert_eq!(check(&world, &req), Err(NO_CONVERSATION_YET.to_string()));
}

#[test]
fn a_target_that_still_does_not_reach_the_transcript_after_the_links_is_s17() {
    let world = Fake { transcript_after_link: vec![None], ..Fake::default() };
    let req = press(None, Some("work0001"));
    let closed = close(&world, &req).unwrap();
    assert_eq!(
        link(&world, &after_close(&req, &closed)),
        Err("Plyloft couldn't share this project's conversations with Work. Nothing was moved.".to_string())
    );
}

#[test]
fn has_conversation_reads_the_live_tile_first() {
    let world = Fake::default();
    assert!(has_conversation(&world, &press(None, Some("work0001"))));
    let world = Fake { transcript: vec![], ..Fake::default() };
    assert!(!has_conversation(&world, &press(None, Some("work0001"))));
    let world = Fake { live: None, ..Fake::default() };
    let req = ContinueRequest { conversation_id: None, ..press(None, Some("work0001")) };
    assert!(!has_conversation(&world, &req));
}

// ── Words ──────────────────────────────────────────────────────────────

#[test]
fn the_words_are_the_approved_ones() {
    assert_eq!(not_signed_in("Second Max"), "Second Max isn't signed in.");
    assert_eq!(not_closed("Main"), "Plyloft couldn't close the session on Main, so nothing changed. It is still running here.");
    assert_eq!(not_shared("Work"), "Plyloft couldn't share this project's conversations with Work. Nothing was moved.");
    assert_eq!(others_running("Work"), "Close the other sessions running on Work in this project first.");
}

// ── Keys and the session files ─────────────────────────────────────────

#[cfg(unix)]
#[test]
fn project_keys_are_the_folder_as_written_and_canonical() {
    let dir = tempfile::tempdir().unwrap();
    let real = dir.path().join("real-project");
    std::fs::create_dir(&real).unwrap();
    let link_at = dir.path().join("via-link");
    std::os::unix::fs::symlink(&real, &link_at).unwrap();
    let keys = project_keys(&link_at);
    assert_eq!(keys.len(), 2, "{keys:?}");
    assert_eq!(keys[0], crate::terminal_sessions::claude_project_key(&link_at.to_string_lossy()));
    assert!(keys[1].ends_with("-real-project"));
    // A folder that is its own canonical form has one key.
    let canonical = crate::platform::canonicalize(&real).unwrap();
    assert_eq!(project_keys(&canonical).len(), 1);
}

#[cfg(windows)]
#[test]
fn project_keys_on_windows_are_claudes_and_ignore_case() {
    let keys = project_keys(Path::new(r"C:\Users\me\app"));
    assert_eq!(keys[0], "C--Users-me-app");
    assert!(same_key("C--Users-me-app", "c--users-me-app"));
    assert!(in_keys(Path::new(r"c:\users\me\app"), &["C--Users-me-app".to_string()]));
}

#[cfg(not(windows))]
#[test]
fn keys_on_the_mac_keep_their_case() {
    assert!(!same_key("-Users-me-App", "-Users-me-app"));
}

#[test]
fn only_live_sessions_in_exactly_this_project_count_and_never_the_pressed_one() {
    let claude = tempfile::tempdir().unwrap();
    let project = tempfile::tempdir().unwrap();
    let cwd = crate::platform::canonicalize(project.path()).unwrap();
    let keys = project_keys(&cwd);
    let sessions = claude.path().join("sessions");
    std::fs::create_dir(&sessions).unwrap();
    let me = std::process::id();
    let write = |name: &str, pid: u32, cwd: &str| {
        let body = serde_json::json!({ "pid": pid, "sessionId": "s", "cwd": cwd });
        std::fs::write(sessions.join(name), body.to_string()).unwrap();
    };
    let cwd_text = cwd.to_string_lossy().into_owned();
    write("a.json", me, &cwd_text);
    assert_eq!(live_in_folder(claude.path(), Some(&keys), None), 1, "a live session in this project");
    assert_eq!(live_in_folder(claude.path(), Some(&keys), Some(me)), 0, "the pressed session is not one of the others");
    // A card copy of the project is another folder: its folder isn't moved.
    std::fs::remove_file(sessions.join("a.json")).unwrap();
    let copy = cwd.join(".plyloft-worktrees").join("card-1");
    write("b.json", me, &copy.to_string_lossy());
    assert_eq!(live_in_folder(claude.path(), Some(&keys), None), 0);
    // …but it is a session on the account, in some project.
    assert_eq!(live_in_folder(claude.path(), None, None), 1);
    // A file left by a process that is gone.
    std::fs::remove_file(sessions.join("b.json")).unwrap();
    write("c.json", 0, &cwd_text);
    assert_eq!(live_in_folder(claude.path(), Some(&keys), None), 0);
    assert_eq!(live_in_folder(claude.path(), None, None), 0);
}

#[test]
fn a_transcript_whose_last_line_was_cut_short_is_left_as_it_is_and_the_switch_goes_on() {
    // Plyloft never edits a transcript: a last line cut short (Claude stopped
    // mid-write) is Claude's own to read at `--resume`.
    let claude = tempfile::tempdir().unwrap();
    let transcript = claude.path().join("projects").join("-Users-someone-code-lyra").join("conv-1.jsonl");
    std::fs::create_dir_all(transcript.parent().unwrap()).unwrap();
    let bytes = b"{\"type\":\"user\",\"message\":{\"content\":\"hi\"}}\n{\"type\":\"assistant\",\"mess";
    std::fs::write(&transcript, bytes).unwrap();
    let world = Fake { folder: Some(claude.path().to_path_buf()), ..Fake::default() };
    let req = press(None, Some("work0001"));
    let closed = close(&world, &req).unwrap();
    link(&world, &after_close(&req, &closed)).unwrap();
    assert_eq!(world.steps(), ["copy work0001", "end pty-a on main", "link work0001"]);
    assert_eq!(std::fs::read(&transcript).unwrap(), bytes, "not a byte changed");
}
