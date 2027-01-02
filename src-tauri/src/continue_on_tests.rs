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
    /// Sessions on a secondary that start after the end in another project
    /// (seen only by the count of sessions anywhere, under the lock).
    elsewhere_after_end: HashMap<String, usize>,
    /// When set, `transcript_on` reads this real folder (any account).
    folder: Option<PathBuf>,
    copy_fails: bool,
    end: Ended,
    link_fails: Option<String>,
    /// The project links, but `plans/` or `file-history/` don't.
    side_fails: Option<String>,
    /// 1.180.1: what bringing the conversation home answers.
    bring_home_fails: Option<ShareError>,
    /// 1.180.1: the conversation's own names can't be made.
    alone_fails: bool,
    /// The conversation's own names can't be made on this account only.
    alone_fails_on: Option<String>,
    /// What the record answers to a move.
    record_fails: Option<String>,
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
            elsewhere_after_end: HashMap::new(),
            folder: None,
            copy_fails: false,
            end: Ended::Gone,
            link_fails: None,
            side_fails: None,
            bring_home_fails: None,
            alone_fails: false,
            alone_fails_on: None,
            record_fails: None,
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
            .filter(|c| {
                ["copy", "end", "link", "refused", "bring", "alone"].iter().any(|step| c.starts_with(step))
            })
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
        let elsewhere = if self.ended() { *self.elsewhere_after_end.get(secondary).unwrap_or(&0) } else { 0 };
        *self.anywhere.get(secondary).unwrap_or(&0) + self.late(secondary) + elsewhere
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
    fn bring_home(&self, secondary: &str, _keys: &[String], id: &str) -> Result<(), ShareError> {
        self.note(format!("bring home {id} from {secondary}"));
        if let Some(error) = &self.bring_home_fails {
            return Err(error.clone());
        }
        *self.linked.borrow_mut() = true;
        Ok(())
    }
    fn link_alone(&self, secondary: &str, _keys: &[String], id: &str) -> Result<(), ShareError> {
        self.note(format!("alone {id} on {secondary}"));
        if self.alone_fails || self.alone_fails_on.as_deref() == Some(secondary) {
            return Err(ShareError::Clash(PathBuf::from("projects/x/conv.jsonl")));
        }
        *self.linked.borrow_mut() = true;
        Ok(())
    }
    fn record_move(&self, id: &str, to: Option<&str>) -> Result<(), String> {
        self.note(format!("record {id} on {}", to.unwrap_or("main")));
        self.record_fails.clone().map_or(Ok(()), Err)
    }
}

fn press(from: Option<&str>, to: Option<&str>) -> ContinueRequest {
    ContinueRequest {
        workspace_id: "ws1".into(),
        cwd: "/Users/someone/code/lark".into(),
        pty_id: Some("pty-a".into()),
        conversation_id: Some("conv-old".into()),
        from: from.map(str::to_string),
        to: to.map(str::to_string),
        record: false,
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

/// 1.180.1: other sessions of the target in this project, before its first
/// link, no longer refuse (S45 before): the first-time sheet says S56
/// (`alone`) and only this conversation is shared with Work.
#[test]
fn other_sessions_on_the_target_in_this_project_share_the_conversation_alone() {
    for state in [KeyState::Own, KeyState::Absent] {
        let world = Fake {
            keys: HashMap::from([("work0001".into(), state)]),
            others: HashMap::from([("work0001".into(), 1)]),
            ..Fake::default()
        };
        let req = press(None, Some("work0001"));
        let checked = check(&world, &req).unwrap();
        assert!(checked.first_time && checked.alone, "{state:?}: {checked:?}");
        let closed = close(&world, &req).unwrap();
        assert!(closed.alone);
        link(&world, &after_close(&req, &closed)).unwrap();
        assert_eq!(
            world.steps(),
            ["copy work0001", "end pty-a on main", "refused link work0001", "alone conv-1 on work0001"],
            "{state:?}: the whole-folder share said no, the conversation went alone"
        );
    }
    // Once the folder is a link, nothing moves: other sessions don't matter,
    // and nothing goes alone.
    let world = Fake {
        keys: HashMap::from([("work0001".into(), KeyState::Linked)]),
        others: HashMap::from([("work0001".into(), 3)]),
        ..Fake::default()
    };
    let req = press(None, Some("work0001"));
    let closed = close(&world, &req).unwrap();
    assert!(!closed.alone && !closed.first_time);
    link(&world, &after_close(&req, &closed)).unwrap();
    assert_eq!(world.steps(), ["copy work0001", "end pty-a on main", "link work0001"]);
}

#[test]
fn a_conversation_alone_that_cant_be_shared_is_s17() {
    let world = Fake {
        keys: HashMap::from([("work0001".into(), KeyState::Own)]),
        others: HashMap::from([("work0001".into(), 1)]),
        alone_fails: true,
        ..Fake::default()
    };
    let req = press(None, Some("work0001"));
    let closed = close(&world, &req).unwrap();
    assert_eq!(link(&world, &after_close(&req, &closed)), Err(not_shared("Work")));
}

#[test]
fn a_session_anywhere_on_a_target_whose_plans_are_not_linked_yet_shares_the_conversation_alone() {
    // The project is linked, but `plans/` and `file-history/` aren't: they
    // hold every project's, so a session in another project counts. Before
    // the second half of 1.180.1: S55. Now: the conversation alone.
    let world = Fake {
        side_unlinked: vec!["work0001".into()],
        anywhere: HashMap::from([("work0001".into(), 1)]),
        ..Fake::default()
    };
    let req = press(None, Some("work0001"));
    let closed = close(&world, &req).unwrap();
    assert!(closed.first_time && closed.alone);
    link(&world, &after_close(&req, &closed)).unwrap();
    assert_eq!(world.steps(), ["copy work0001", "end pty-a on main", "refused link work0001", "alone conv-1 on work0001"]);
    // No session anywhere: the whole folders, as a first time, not alone.
    let world = Fake { side_unlinked: vec!["work0001".into()], ..Fake::default() };
    let checked = check(&world, &press(None, Some("work0001"))).unwrap();
    assert!(checked.first_time && !checked.alone);
    // Already linked: sessions elsewhere don't matter.
    let world = Fake { anywhere: HashMap::from([("work0001".into(), 4)]), ..Fake::default() };
    assert!(close(&world, &press(None, Some("work0001"))).is_ok());
}

/// 1.180.1: a busy source (S45 before) brings the conversation home alone;
/// `alone` stays false (S56 speaks of the target's memory).
#[test]
fn a_busy_source_brings_the_conversation_home_alone() {
    let world = Fake {
        live: Some((7, Some("conv-1".into()), Some("work0001".into()))),
        transcript: vec![Some("work0001".into())],
        keys: HashMap::from([("work0001".into(), KeyState::Own)]),
        others: HashMap::from([("work0001".into(), 1)]),
        ..Fake::default()
    };
    let req = press(Some("work0001"), None);
    let checked = check(&world, &req).unwrap();
    assert!(checked.first_time && !checked.alone, "{checked:?}");
    let closed = close(&world, &req).unwrap();
    link(&world, &after_close(&req, &closed)).unwrap();
    assert_eq!(world.steps(), ["end pty-a on work0001", "refused link work0001", "bring home conv-1 from work0001"]);
    // Refused with nothing moved: S17. Stopped after part reached Main: S54.
    for (error, words) in [
        (ShareError::Clash(PathBuf::from("x")), not_shared("Work")),
        (ShareError::Unfinished { at: PathBuf::from("x"), why: String::new() }, not_finished("Work")),
    ] {
        let world = Fake {
            live: Some((7, Some("conv-1".into()), Some("work0001".into()))),
            transcript: vec![Some("work0001".into())],
            keys: HashMap::from([("work0001".into(), KeyState::Own)]),
            others: HashMap::from([("work0001".into(), 1)]),
            bring_home_fails: Some(error),
            ..Fake::default()
        };
        let closed = close(&world, &req).unwrap();
        assert_eq!(link(&world, &after_close(&req, &closed)), Err(words));
    }
}

/// 1.180.1 (D3): from one busy secondary to another, the conversation is
/// brought home first, then the target gets its names.
#[test]
fn from_one_busy_secondary_to_another_brings_home_then_shares_alone() {
    let world = Fake {
        live: Some((7, Some("conv-1".into()), Some("work0001".into()))),
        transcript: vec![Some("work0001".into())],
        keys: HashMap::from([("work0001".into(), KeyState::Own), ("othr0002".into(), KeyState::Absent)]),
        others: HashMap::from([("work0001".into(), 1), ("othr0002".into(), 2)]),
        ..Fake::default()
    };
    let req = press(Some("work0001"), Some("othr0002"));
    let closed = close(&world, &req).unwrap();
    assert!(closed.alone, "the target is busy: S56");
    link(&world, &after_close(&req, &closed)).unwrap();
    assert_eq!(
        world.steps(),
        [
            "copy othr0002",
            "end pty-a on work0001",
            "refused link work0001",
            "bring home conv-1 from work0001",
            "refused link othr0002",
            "alone conv-1 on othr0002",
        ]
    );
    // A free target takes the whole folders after the bring-home.
    let world = Fake {
        live: Some((7, Some("conv-1".into()), Some("work0001".into()))),
        transcript: vec![Some("work0001".into())],
        keys: HashMap::from([("work0001".into(), KeyState::Own), ("othr0002".into(), KeyState::Absent)]),
        others: HashMap::from([("work0001".into(), 1)]),
        ..Fake::default()
    };
    let closed = close(&world, &req).unwrap();
    assert!(!closed.alone);
    link(&world, &after_close(&req, &closed)).unwrap();
    assert_eq!(
        world.steps(),
        ["copy othr0002", "end pty-a on work0001", "refused link work0001", "bring home conv-1 from work0001", "link othr0002"]
    );
}

/// 1.180.1 review: once the conversation was brought home, a failure after
/// it is S54 (never S17's "Nothing was moved"), and the source reaches the
/// conversation again by names of its own, so the tile's way back works.
#[test]
fn a_failure_after_the_bring_home_is_s54_and_the_source_reaches_the_conversation_again() {
    let busy_source = || Fake {
        live: Some((7, Some("conv-1".into()), Some("work0001".into()))),
        transcript: vec![Some("work0001".into())],
        keys: HashMap::from([("work0001".into(), KeyState::Own), ("othr0002".into(), KeyState::Absent)]),
        others: HashMap::from([("work0001".into(), 1)]),
        ..Fake::default()
    };
    let head = ["copy othr0002", "end pty-a on work0001", "refused link work0001", "bring home conv-1 from work0001"];
    let to_other = press(Some("work0001"), Some("othr0002"));

    // The busy target's own names can't be made.
    let world = Fake {
        others: HashMap::from([("work0001".into(), 1), ("othr0002".into(), 2)]),
        alone_fails_on: Some("othr0002".into()),
        ..busy_source()
    };
    let closed = close(&world, &to_other).unwrap();
    assert_eq!(link(&world, &after_close(&to_other, &closed)), Err(not_finished("Second Max")));
    let mut want: Vec<&str> = head.to_vec();
    want.extend(["refused link othr0002", "alone conv-1 on othr0002", "alone conv-1 on work0001"]);
    assert_eq!(world.steps(), want);

    // The free target's whole-folder share fails.
    let world = Fake { link_fails: Some("othr0002".into()), ..busy_source() };
    let closed = close(&world, &to_other).unwrap();
    assert_eq!(link(&world, &after_close(&to_other, &closed)), Err(not_finished("Second Max")));
    let mut want: Vec<&str> = head.to_vec();
    want.extend(["link othr0002", "alone conv-1 on work0001"]);
    assert_eq!(world.steps(), want);

    // Back to the primary, which doesn't reach it after the bring-home.
    let world = Fake { transcript_after_link: vec![Some("work0001".into())], ..busy_source() };
    let to_main = press(Some("work0001"), None);
    let closed = close(&world, &to_main).unwrap();
    assert_eq!(link(&world, &after_close(&to_main, &closed)), Err(not_finished("Work")));
    assert_eq!(
        world.steps(),
        ["end pty-a on work0001", "refused link work0001", "bring home conv-1 from work0001", "alone conv-1 on work0001"]
    );

    // Without a bring-home, the same target failure stays S17 and nothing
    // goes alone on the source.
    let world = Fake {
        transcript: vec![Some("work0001".into())],
        live: Some((7, Some("conv-1".into()), Some("work0001".into()))),
        link_fails: Some("othr0002".into()),
        ..Fake::default()
    };
    let closed = close(&world, &to_other).unwrap();
    assert_eq!(link(&world, &after_close(&to_other, &closed)), Err(not_shared("Second Max")));
    assert!(!world.steps().iter().any(|s| s.starts_with("alone")));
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
fn sessions_started_on_the_secondary_since_the_check_share_the_conversation_alone() {
    let world = Fake {
        keys: HashMap::from([("work0001".into(), KeyState::Absent)]),
        started_after_end: HashMap::from([("work0001".into(), 1)]),
        ..Fake::default()
    };
    let req = press(None, Some("work0001"));
    let closed = close(&world, &req).unwrap();
    assert!(!closed.alone, "none ran at the check");
    // Counted again under the engine's lock: the whole folder isn't moved.
    link(&world, &after_close(&req, &closed)).unwrap();
    assert_eq!(world.steps(), ["copy work0001", "end pty-a on main", "refused link work0001", "alone conv-1 on work0001"]);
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
fn an_account_that_already_reaches_the_conversation_needs_nothing_from_one_that_does_not() {
    // Only the Other account has it, and Work's folder is in an odd state.
    let world = Fake {
        live: None,
        transcript: vec![Some("othr0002".into())],
        transcript_after_link: vec![Some("othr0002".into())],
        keys: HashMap::from([("work0001".into(), KeyState::Elsewhere)]),
        ..Fake::default()
    };
    let req = ContinueRequest { pty_id: None, ..press(Some("work0001"), Some("othr0002")) };
    let closed = close(&world, &req).unwrap();
    link(&world, &after_close(&req, &closed)).unwrap();
    assert!(world.steps().iter().all(|s| !s.contains("work0001")), "{:?}", world.steps());
    // From Main, which doesn't have it either.
    assert!(check(&world, &ContinueRequest { pty_id: None, ..press(None, Some("othr0002")) }).is_ok());
    // Neither of the two has it: said, whoever else does.
    for (from, to) in [(Some("work0001"), Some("main")), (None, Some("work0001"))] {
        let req = ContinueRequest { pty_id: None, ..press(from, to) };
        assert_eq!(check(&world, &req), Err(NO_CONVERSATION_YET.to_string()));
    }
}

#[test]
fn the_record_is_told_after_the_links_only_where_it_is_asked() {
    let link_with = |world: &Fake, record: bool| {
        let req = ContinueRequest { pty_id: None, record, ..press(None, Some("work0001")) };
        let closed = close(world, &req).unwrap();
        link_and_record(world, &after_close(&req, &closed))
    };
    let recorded = |world: &Fake| world.calls().into_iter().filter(|c| c.starts_with("record")).collect::<Vec<_>>();
    let closed = || Fake { live: None, ..Fake::default() };
    let world = closed();
    link_with(&world, true).unwrap();
    assert_eq!(recorded(&world), ["record conv-old on work0001"]);
    assert_eq!(world.calls().last(), recorded(&world).last());
    let world = closed();
    link_with(&world, false).unwrap();
    assert!(recorded(&world).is_empty());
    // Not shared: nothing to record.
    let world = Fake { link_fails: Some("work0001".into()), ..closed() };
    assert!(link_with(&world, true).is_err());
    assert!(recorded(&world).is_empty());
    // One that may pass, and one that can't: then not "Try again".
    let world = Fake { record_fails: Some("busy".into()), ..closed() };
    assert_eq!(link_with(&world, true), Err("Plyloft couldn’t save where this conversation is now. Try again.".to_string()));
    let world = Fake { record_fails: Some(crate::terminal_sessions::NEWER_FILE.into()), ..closed() };
    assert_eq!(
        link_with(&world, true),
        Err("A newer Plyloft saved this project’s chats, so this one can’t change account here. Update Plyloft, or choose the account it was on.".to_string())
    );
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

/// 1.181.0 (Windows walk): Claude runs as a process under the PTY's child
/// (a launcher, a relaunch): only its own pid names its conversation (its
/// `sessions/<pid>.json`). `live_pid` gives `pid`; every count is told
/// which pid it left out.
struct UnderChild {
    fake: Fake,
    /// What `live_pid` answers: Claude's own (the fix) or the PTY's (before).
    pid: u32,
    /// Claude's own pid.
    claude: u32,
    except: RefCell<Vec<Option<u32>>>,
}

impl World for UnderChild {
    fn known(&self, account: Option<&str>) -> bool {
        self.fake.known(account)
    }
    fn name(&self, account: Option<&str>) -> String {
        self.fake.name(account)
    }
    fn signed_in(&self, account: Option<&str>) -> SignedIn {
        self.fake.signed_in(account)
    }
    fn live_pid(&self, _pty: &str) -> Option<u32> {
        Some(self.pid)
    }
    fn live_conversation(&self, pty: &str, pid: u32) -> Option<(Option<String>, Option<String>)> {
        // The tile's record is there; its conversation is read again only
        // from Claude's own file.
        let (id, account) = self.fake.live_conversation(pty, pid)?;
        Some((if pid == self.claude { id } else { None }, account))
    }
    fn transcript_on(&self, account: Option<&str>, id: &str) -> bool {
        self.fake.transcript_on(account, id)
    }
    fn open_elsewhere(&self, id: &str, cwd: &Path, except_pty: Option<&str>, except_pid: Option<u32>) -> bool {
        self.except.borrow_mut().push(except_pid);
        self.fake.open_elsewhere(id, cwd, except_pty, except_pid)
    }
    fn key_state(&self, secondary: &str, key: &str) -> KeyState {
        self.fake.key_state(secondary, key)
    }
    fn side_linked(&self, secondary: &str) -> bool {
        self.fake.side_linked(secondary)
    }
    fn others_in_project(&self, secondary: &str, keys: &[String], except_pty: Option<&str>, except_pid: Option<u32>) -> usize {
        self.except.borrow_mut().push(except_pid);
        self.fake.others_in_project(secondary, keys, except_pty, except_pid)
    }
    fn sessions_on(&self, secondary: &str, except_pty: Option<&str>, except_pid: Option<u32>) -> usize {
        self.except.borrow_mut().push(except_pid);
        self.fake.sessions_on(secondary, except_pty, except_pid)
    }
    fn safety_copy(&self, workspace_id: &str, keys: &[String], secondary: &str) -> Result<(), String> {
        self.fake.safety_copy(workspace_id, keys, secondary)
    }
    fn end(&self, pty: &str, from: Option<&str>) -> Ended {
        self.fake.end(pty, from)
    }
    fn link(&self, secondary: &str, keys: &[String], still_free: &dyn Fn() -> bool) -> Result<bool, (LinkPart, ShareError)> {
        self.fake.link(secondary, keys, still_free)
    }
    fn bring_home(&self, secondary: &str, keys: &[String], id: &str) -> Result<(), ShareError> {
        self.fake.bring_home(secondary, keys, id)
    }
    fn link_alone(&self, secondary: &str, keys: &[String], id: &str) -> Result<(), ShareError> {
        self.fake.link_alone(secondary, keys, id)
    }
    fn record_move(&self, id: &str, to: Option<&str>) -> Result<(), String> {
        self.fake.record_move(id, to)
    }
}

#[test]
fn a_claude_under_the_pty_s_child_is_found_and_left_out_of_every_count_by_its_own_pid() {
    let unlinked = || Fake {
        keys: HashMap::from([("work0001".into(), KeyState::Absent)]),
        side_unlinked: vec!["work0001".into()],
        ..Fake::default()
    };
    // The window knows no id yet (a fresh tile): the live read is all.
    let req = ContinueRequest { conversation_id: None, ..press(None, Some("work0001")) };
    // Before: the PTY's own pid has no file — S4, and the menu greyed.
    let before = UnderChild { fake: unlinked(), pid: 4242, claude: 9001, except: RefCell::new(Vec::new()) };
    assert_eq!(check(&before, &req), Err(NO_CONVERSATION_YET.to_string()));
    assert!(!has_conversation(&before, &req));
    // Now: `live_pid` gives Claude's own pid.
    let world = UnderChild { fake: unlinked(), pid: 9001, claude: 9001, except: RefCell::new(Vec::new()) };
    assert!(has_conversation(&world, &req));
    let checked = check(&world, &req).unwrap();
    assert_eq!(checked.conversation_id, "conv-1");
    let except = world.except.borrow().clone();
    assert_eq!(except.len(), 3, "open elsewhere, the project's sessions and every session: {except:?}");
    assert!(except.iter().all(|p| *p == Some(9001)), "the tile's own Claude never counts as another: {except:?}");
}

// ── Words ──────────────────────────────────────────────────────────────

#[test]
fn the_words_are_the_approved_ones() {
    assert_eq!(not_signed_in("Second Max"), "Second Max isn't signed in.");
    assert_eq!(not_closed("Main"), "Plyloft couldn't close the session on Main, so nothing changed. It is still running here.");
    assert_eq!(not_shared("Work"), "Plyloft couldn't share this project's conversations with Work. Nothing was moved.");
    assert_eq!(others_running("Work"), "Close the other sessions running on Work in this project first.");
    assert_eq!(sessions_running_on("Work"), "Close the sessions running on Work first.");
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
    let transcript = claude.path().join("projects").join("-Users-someone-code-lark").join("conv-1.jsonl");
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

// ── 1.180.1: S55 or S45 ────────────────────────────────────────────────

#[test]
fn the_check_no_longer_refuses_for_the_project_or_for_plans_and_file_history() {
    // Before the second half of 1.180.1: S45 here.
    let world = Fake {
        keys: HashMap::from([("work0001".into(), KeyState::Absent)]),
        others: HashMap::from([("work0001".into(), 1)]),
        side_unlinked: vec!["work0001".into()],
        anywhere: HashMap::from([("work0001".into(), 1)]),
        ..Fake::default()
    };
    assert!(check(&world, &press(None, Some("work0001"))).unwrap().alone);
    // The owner's case: one session of Work in another project, and Work's
    // `plans/` and `file-history/` not linked yet (S55 before).
    let world = Fake {
        keys: HashMap::from([("work0001".into(), KeyState::Absent)]),
        side_unlinked: vec!["work0001".into()],
        anywhere: HashMap::from([("work0001".into(), 1)]),
        ..Fake::default()
    };
    assert!(check(&world, &press(None, Some("work0001"))).unwrap().alone);
}

#[test]
fn a_session_started_elsewhere_since_the_check_sends_the_conversation_alone() {
    let req = press(None, Some("work0001"));
    // Only `plans/` and `file-history/` aren't free: a session started in
    // another project since the check (S55 before).
    let world = Fake {
        side_unlinked: vec!["work0001".into()],
        elsewhere_after_end: HashMap::from([("work0001".into(), 1)]),
        ..Fake::default()
    };
    let closed = close(&world, &req).unwrap();
    link(&world, &after_close(&req, &closed)).unwrap();
    assert_eq!(world.steps(), ["copy work0001", "end pty-a on main", "refused link work0001", "alone conv-1 on work0001"]);
}

// ── 1.180.1: shared ahead of a session ─────────────────────────────────

/// A primary's folder and a secondary's, throwaway.
struct Dirs {
    _tmp: tempfile::TempDir,
    main: PathBuf,
    account: PathBuf,
    journal: PathBuf,
}

fn dirs() -> Dirs {
    let tmp = tempfile::tempdir().unwrap();
    let main = tmp.path().join("main");
    let config = tmp.path().join("config");
    let account = crate::ai_accounts::claude_accounts_root(&config).join("a1b2c3d4");
    std::fs::create_dir_all(main.join("projects")).unwrap();
    std::fs::create_dir_all(&account).unwrap();
    let journal = crate::claude_share::journal_path(&config);
    Dirs { _tmp: tmp, main, account, journal }
}

impl Dirs {
    fn pair(&self) -> crate::claude_share::SharePair {
        crate::claude_share::SharePair::new(&self.main, &self.account, &self.journal)
    }
    fn write(&self, rel: &str, text: &str) {
        let path = self.account.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }
}

const KEY: &str = "-Users-someone-code-lark";

fn the_key() -> Vec<String> {
    vec![KEY.to_string()]
}

/// No other session on the secondary, anywhere.
fn none(_keys: Option<&[String]>) -> usize {
    0
}

#[test]
fn plans_and_file_history_are_linked_ahead_when_no_session_of_the_secondary_runs() {
    crate::claude_share::test_lock::own_for_this_thread();
    let d = dirs();
    d.write("plans/old-plan.md", "a plan of its own");
    let done = share_ahead(&AheadOf { pair: d.pair(), others: &none, copy: None, move_side: true }, None);
    assert_eq!(done, SharedAhead { side: Ahead::Linked, project: Ahead::NoProject });
    assert!(d.pair().conversation_side_linked());
    assert_eq!(std::fs::read_to_string(d.main.join("plans").join("old-plan.md")).unwrap(), "a plan of its own");
    // Once linked, nothing more to do.
    let again = share_ahead(&AheadOf { pair: d.pair(), others: &none, copy: None, move_side: true }, None);
    assert_eq!(again.side, Ahead::Already);
}

/// 1.180.1 review: on the window's thread (`move_side` false) the side is
/// linked only while `plans/` and `file-history/` are absent or empty; one
/// holding items would be moved item by item there, so it is left for the
/// launch pass.
#[test]
fn on_the_windows_thread_only_an_empty_side_is_linked_ahead() {
    crate::claude_share::test_lock::own_for_this_thread();
    let d = dirs();
    d.write("file-history/old/f@v1", "its own history");
    let done = share_ahead(&AheadOf { pair: d.pair(), others: &none, copy: None, move_side: false }, None);
    assert_eq!(done.side, Ahead::Later);
    assert!(!d.pair().conversation_side_linked());
    assert!(d.account.join("file-history").join("old").join("f@v1").is_file(), "nothing moved");
    // Empty (and absent) folders: linked at once, even there.
    let d = dirs();
    std::fs::create_dir_all(d.account.join("plans")).unwrap();
    let done = share_ahead(&AheadOf { pair: d.pair(), others: &none, copy: None, move_side: false }, None);
    assert_eq!(done.side, Ahead::Linked);
    assert!(d.pair().conversation_side_linked());
}

#[test]
fn plans_and_file_history_are_not_linked_ahead_while_another_session_of_the_secondary_runs() {
    crate::claude_share::test_lock::own_for_this_thread();
    let d = dirs();
    d.write("plans/old-plan.md", "a plan of its own");
    // A session in another project.
    let elsewhere = |keys: Option<&[String]>| usize::from(keys.is_none());
    let done = share_ahead(&AheadOf { pair: d.pair(), others: &elsewhere, copy: None, move_side: true }, None);
    assert_eq!(done.side, Ahead::NotFree);
    assert!(!d.pair().conversation_side_linked());
    assert!(d.account.join("plans").join("old-plan.md").is_file(), "nothing moved");
    // None at the first look, one started before the engine's lock was
    // taken: counted again under the lock, nothing moves.
    let looks = std::cell::Cell::new(0);
    let late = |_keys: Option<&[String]>| {
        looks.set(looks.get() + 1);
        usize::from(looks.get() > 1)
    };
    let done = share_ahead(&AheadOf { pair: d.pair(), others: &late, copy: None, move_side: true }, None);
    assert_eq!(done.side, Ahead::NotFree);
    assert_eq!(looks.get(), 2, "counted again under the lock");
    assert!(!d.pair().conversation_side_linked());
}

#[test]
fn the_project_folder_is_linked_ahead_when_no_session_of_the_secondary_runs_in_it() {
    crate::claude_share::test_lock::own_for_this_thread();
    let d = dirs();
    let copies = std::cell::Cell::new(0);
    let copy = |_keys: &[String]| -> Result<(), String> {
        copies.set(copies.get() + 1);
        Ok(())
    };
    let done = share_ahead(&AheadOf { pair: d.pair(), others: &none, copy: Some(&copy), move_side: true }, Some(&the_key()));
    assert_eq!(done, SharedAhead { side: Ahead::Linked, project: Ahead::Linked });
    assert_eq!(d.pair().project_state(KEY), KeyState::Linked);
    assert_eq!(copies.get(), 0, "nothing of its own to move: no copy");
}

#[test]
fn the_project_folder_is_not_linked_ahead_while_a_session_of_the_secondary_runs_in_it() {
    crate::claude_share::test_lock::own_for_this_thread();
    let d = dirs();
    d.write(&format!("projects/{KEY}/s1.jsonl"), "its own conversation");
    let in_project = |keys: Option<&[String]>| usize::from(keys.is_some());
    let copy = |_keys: &[String]| -> Result<(), String> { panic!("no copy when nothing will move") };
    let done = share_ahead(&AheadOf { pair: d.pair(), others: &in_project, copy: Some(&copy), move_side: true }, Some(&the_key()));
    // Only the project's count says a session runs: the side links, the
    // project's folder doesn't.
    assert_eq!(done, SharedAhead { side: Ahead::Linked, project: Ahead::NotFree });
    assert_eq!(d.pair().project_state(KEY), KeyState::Own);
    assert!(d.account.join("projects").join(KEY).join("s1.jsonl").is_file());
}

#[test]
fn a_project_folder_that_links_somewhere_else_is_left_alone() {
    crate::claude_share::test_lock::own_for_this_thread();
    let d = dirs();
    let elsewhere = d._tmp.path().join("elsewhere");
    std::fs::create_dir_all(&elsewhere).unwrap();
    std::fs::create_dir_all(d.account.join("projects")).unwrap();
    crate::platform::link(&elsewhere, &d.account.join("projects").join(KEY)).unwrap();
    let done = share_ahead(&AheadOf { pair: d.pair(), others: &none, copy: None, move_side: true }, Some(&the_key()));
    assert_eq!(done.project, Ahead::Elsewhere);
    assert_eq!(d.pair().project_state(KEY), KeyState::Elsewhere);
}

#[test]
fn its_own_conversations_move_only_after_a_safety_copy() {
    crate::claude_share::test_lock::own_for_this_thread();
    let d = dirs();
    d.write(&format!("projects/{KEY}/s1.jsonl"), "its own conversation");
    let order = RefCell::new(Vec::new());
    let pair = d.pair();
    let copy = |keys: &[String]| -> Result<(), String> {
        assert_eq!(keys, the_key().as_slice());
        order.borrow_mut().push(format!("copy, still {:?}", pair.project_state(KEY)));
        Ok(())
    };
    let done = share_ahead(&AheadOf { pair: d.pair(), others: &none, copy: Some(&copy), move_side: true }, Some(&the_key()));
    assert_eq!(done.project, Ahead::Linked);
    assert_eq!(*order.borrow(), ["copy, still Own"], "the copy first, then the link");
    assert_eq!(std::fs::read_to_string(d.main.join("projects").join(KEY).join("s1.jsonl")).unwrap(), "its own conversation");
}

/// 1.180.1 review: a safety copy is made at most once per account and
/// project per run; a link that then didn't happen doesn't copy again at the
/// next start.
#[test]
fn two_starts_whose_link_is_not_free_make_one_safety_copy() {
    crate::claude_share::test_lock::own_for_this_thread();
    let d = dirs();
    d.write(&format!("projects/{KEY}/s1.jsonl"), "its own conversation");
    // Free at the first look, a session started by the time the lock is
    // taken: each start's link says no.
    let looks = std::cell::Cell::new(0);
    let late = |keys: Option<&[String]>| {
        if keys.is_none() {
            return 0;
        }
        looks.set(looks.get() + 1);
        usize::from(looks.get() % 2 == 0)
    };
    let copies = std::cell::Cell::new(0);
    let copy = |_keys: &[String]| -> Result<(), String> {
        copies.set(copies.get() + 1);
        Ok(())
    };
    for _ in 0..2 {
        let done = share_ahead(&AheadOf { pair: d.pair(), others: &late, copy: Some(&copy), move_side: true }, Some(&the_key()));
        assert_eq!(done.project, Ahead::NotFree);
    }
    assert_eq!(copies.get(), 1, "the second start reuses this run's copy");
    assert_eq!(d.pair().project_state(KEY), KeyState::Own);
    // A third start, free now, links on that same copy.
    let done = share_ahead(&AheadOf { pair: d.pair(), others: &none, copy: Some(&copy), move_side: true }, Some(&the_key()));
    assert_eq!(done.project, Ahead::Linked);
    assert_eq!(copies.get(), 1);
}

#[test]
fn without_a_safety_copy_its_own_conversations_stay_and_the_session_still_starts() {
    crate::claude_share::test_lock::own_for_this_thread();
    // The copy fails.
    let d = dirs();
    d.write(&format!("projects/{KEY}/s1.jsonl"), "its own conversation");
    let fails = |_keys: &[String]| -> Result<(), String> { Err(crate::safety_copy_commands::NOT_MADE.to_string()) };
    let done = share_ahead(&AheadOf { pair: d.pair(), others: &none, copy: Some(&fails), move_side: true }, Some(&the_key()));
    // `share_ahead` has no error to stop a start with: what didn't happen
    // is only said here.
    assert_eq!(done, SharedAhead { side: Ahead::Linked, project: Ahead::NoCopy });
    assert_eq!(d.pair().project_state(KEY), KeyState::Own);
    assert!(d.account.join("projects").join(KEY).join("s1.jsonl").is_file(), "nothing moved");
    assert!(!d.main.join("projects").join(KEY).exists());
    // None may be made here (the window's thread): the same.
    let d = dirs();
    d.write(&format!("projects/{KEY}/s1.jsonl"), "its own conversation");
    let done = share_ahead(&AheadOf { pair: d.pair(), others: &none, copy: None, move_side: true }, Some(&the_key()));
    assert_eq!(done.project, Ahead::NoCopy);
    assert_eq!(d.pair().project_state(KEY), KeyState::Own);
}

#[test]
fn a_project_folder_holding_only_its_memory_needs_no_copy() {
    crate::claude_share::test_lock::own_for_this_thread();
    let d = dirs();
    d.write(&format!("projects/{KEY}/memory/MEMORY.md"), "its own memory");
    let done = share_ahead(&AheadOf { pair: d.pair(), others: &none, copy: None, move_side: true }, Some(&the_key()));
    assert_eq!(done.project, Ahead::Linked, "the memory is set aside, not merged");
    assert!(d.account.join(".plyloft-own").join("projects").join(KEY).join("memory").join("MEMORY.md").is_file());
}

#[test]
fn a_busy_engine_is_never_waited_for() {
    let own = crate::claude_share::test_lock::own_for_this_thread();
    let d = dirs();
    let _busy = own.lock().unwrap();
    let started = std::time::Instant::now();
    let done = share_ahead(&AheadOf { pair: d.pair(), others: &none, copy: None, move_side: true }, Some(&the_key()));
    assert!(started.elapsed() < std::time::Duration::from_millis(500));
    assert_eq!(done, SharedAhead { side: Ahead::Busy, project: Ahead::Busy });
    assert!(!d.pair().conversation_side_linked());
    assert_eq!(d.pair().project_state(KEY), KeyState::Absent);
}

#[test]
fn after_a_share_ahead_continue_on_is_neither_a_first_time_nor_refused() {
    crate::claude_share::test_lock::own_for_this_thread();
    let d = dirs();
    let done = share_ahead(&AheadOf { pair: d.pair(), others: &none, copy: None, move_side: true }, Some(&the_key()));
    assert_eq!(done, SharedAhead { side: Ahead::Linked, project: Ahead::Linked });
    // The press reads Work's folders as they are now, with sessions of Work
    // open in this project and in another.
    let pair = d.pair();
    let world = Fake {
        keys: HashMap::from([("work0001".into(), pair.project_state(KEY))]),
        side_unlinked: if pair.conversation_side_linked() { vec![] } else { vec!["work0001".into()] },
        others: HashMap::from([("work0001".into(), 2)]),
        anywhere: HashMap::from([("work0001".into(), 3)]),
        ..Fake::default()
    };
    let checked = check(&world, &press(None, Some("work0001"))).unwrap();
    assert!(!checked.first_time, "no first-time sheet");
    let req = press(None, Some("work0001"));
    let closed = close(&world, &req).unwrap();
    assert!(link(&world, &after_close(&req, &closed)).is_ok());
}

/// The app's path: a session starting on the secondary, past its share
/// ahead and not registered yet, counts for another start's share ahead;
/// the one starting is never counted for itself.
#[test]
fn a_session_still_starting_keeps_another_start_from_moving_anything() {
    let own = crate::claude_share::test_lock::own_for_this_thread();
    let config = tempfile::tempdir().unwrap();
    let main = tempfile::tempdir().unwrap();
    let account = crate::ai_accounts::create_folder_in(config.path(), "a1b2c3d4").unwrap();
    std::fs::create_dir_all(account.join("plans")).unwrap();
    std::fs::write(account.join("plans").join("old-plan.md"), "a plan of its own").unwrap();
    crate::ai_accounts::test_root::set(Some(config.path().to_path_buf()));
    crate::ai_accounts::test_root::set_main(Some(main.path().to_path_buf()));
    let intent = crate::coordination::SpawnIntent {
        provider: crate::coordination::Provider::Claude,
        execution_kind: crate::coordination::ExecutionKind::ProviderTile,
        attendance: crate::coordination::Attendance::HumanAttended,
        write_intent: crate::coordination::WriteIntent::Unknown,
        enforcement: crate::coordination::Enforcement::Exempt,
        project: crate::coordination::SpawnProject::NonProject { reason: "share ahead test".into() },
        capability: None,
        card_id: None,
        swarm_id: None,
        role_id: None,
        run_id: None,
        retention_class: crate::coordination::RetentionClass::Ephemeral,
        objective: None,
        account: Some("a1b2c3d4".into()),
    };
    let registry = crate::pty::PtyRegistry::default();
    let side_linked = || crate::ai_accounts::share_pair("a1b2c3d4").unwrap().conversation_side_linked();

    // B starts while another change holds the engine: nothing done, but it
    // is listed as starting until its spawn returns.
    let b = {
        let _busy = own.lock().unwrap();
        registry.share_ahead(&intent, None, None::<&tauri::AppHandle>)
    };
    assert!(b.is_some());
    assert_eq!(registry.claude_starts_on("a1b2c3d4", None).len(), 1);
    // A starts now: B counts, so nothing moves.
    let a = registry.share_ahead(&intent, None, None::<&tauri::AppHandle>);
    assert!(!side_linked(), "B may be writing its plans");
    drop(a);
    drop(b);
    assert!(registry.claude_starts_on("a1b2c3d4", None).is_empty(), "gone once their spawns returned");
    // Alone, a start is not counted for itself: linked.
    let c = registry.share_ahead(&intent, None, None::<&tauri::AppHandle>);
    assert!(side_linked());
    drop(c);
    // Main's sessions and other AIs are never listed.
    let on_main = crate::coordination::SpawnIntent { account: None, ..intent.clone() };
    assert!(registry.share_ahead(&on_main, None, None::<&tauri::AppHandle>).is_none());

    crate::ai_accounts::test_root::set(None);
    crate::ai_accounts::test_root::set_main(None);
}
