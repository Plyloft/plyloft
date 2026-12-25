use super::*;
use crate::kanban::KanbanColumnId;

const OLD_BUILDER: &str = r#"{"vendor":"claude","ptyId":"pty-1","snapshots":[]}"#;

fn card(pty: Option<&str>) -> KanbanCard {
    let mut c = KanbanCard::new("c".into(), "ws".into(), "t".into(), None, KanbanColumnId::InProgress);
    let mut b: BuilderState = serde_json::from_str(OLD_BUILDER).unwrap();
    b.pty_id = pty.map(str::to_string);
    c.builder = Some(b);
    c
}

fn entry(run: &str, status: VerifyStatus) -> VerifyEntry {
    VerifyEntry {
        verify_run_id: run.into(),
        status,
        ended_at: 7,
        summary: None,
        steps: Vec::new(),
        tree_sha: None,
    }
}

fn owed(c: &KanbanCard) -> Option<&str> {
    c.builder.as_ref()?.undelivered_checks.as_ref().map(|u| u.verify_run_id.as_str())
}

#[test]
fn a_card_from_before_loads_and_owes_nothing() {
    let b: BuilderState = serde_json::from_str(OLD_BUILDER).unwrap();
    assert_eq!((b.undelivered_checks.clone(), b.copied_verdict, b.discarded_verdict), (None, None, None));
    // Not written while unset, so an older Plyloft reads the card as before.
    let json = serde_json::to_string(&b).unwrap();
    assert!(!json.contains("undeliveredChecks") && !json.contains("copiedVerdict") && !json.contains("discardedVerdict"), "{json}");

    let mut c = card(Some("pty-1"));
    record(&mut c, &entry("r1", VerifyStatus::Failed));
    c.builder.as_mut().unwrap().copied_verdict = Some(3);
    c.builder.as_mut().unwrap().discarded_verdict = Some(4);
    let back: KanbanCard = serde_json::from_str(&serde_json::to_string(&c).unwrap()).unwrap();
    let b = back.builder.unwrap();
    assert_eq!(b.undelivered_checks, Some(UndeliveredChecks { verify_run_id: "r1".into(), at: 7, tried: false }));
    assert_eq!((b.copied_verdict, b.discarded_verdict), (Some(3), Some(4)));
}

#[test]
fn a_result_is_owed_to_an_open_session_only() {
    for (pty, status, expected) in [
        (Some("p"), VerifyStatus::Passed, Some("r")),
        (Some("p"), VerifyStatus::Failed, Some("r")),
        (Some("p"), VerifyStatus::Skipped, None),
        (None, VerifyStatus::Failed, None),
    ] {
        let mut c = card(pty);
        record(&mut c, &entry("r", status));
        assert_eq!(owed(&c), expected, "{pty:?} {status:?}");
    }
    let mut none = card(None);
    none.builder = None;
    record(&mut none, &entry("r", VerifyStatus::Passed));
    assert!(none.builder.is_none());
}

#[test]
fn only_the_same_run_clears_it_and_only_once() {
    let mut c = card(Some("p"));
    record(&mut c, &entry("r2", VerifyStatus::Failed));
    let b = c.builder.as_mut().unwrap();
    assert!(!clear(b, "r1"), "an older run's delivery");
    assert!(clear(b, "r2"));
    assert!(!clear(b, "r2"), "said twice");

    record(&mut c, &entry("r3", VerifyStatus::Failed));
    forget(&mut c);
    assert_eq!(owed(&c), None);
}

#[test]
fn a_result_being_typed_is_marked_until_it_is_told_or_refused() {
    let mut c = card(Some("p"));
    record(&mut c, &entry("r", VerifyStatus::Failed));
    let before = serde_json::to_string(&c.builder).unwrap();
    assert!(!before.contains("tried"), "{before}");
    let b = c.builder.as_mut().unwrap();
    assert!(!note_typing(b, "another", true));
    assert!(note_typing(b, "r", true));
    let mut back: BuilderState = serde_json::from_str(&serde_json::to_string(b).unwrap()).unwrap();
    assert!(back.undelivered_checks.as_ref().unwrap().tried);
    assert!(note_typing(&mut back, "r", false));
    assert!(!back.undelivered_checks.unwrap().tried);
    assert!(clear(b, "r"));
    // A card saved before the mark.
    let old: BuilderState = serde_json::from_str(&before).unwrap();
    assert!(!old.undelivered_checks.unwrap().tried);
}

/// 1.187.0: a quit while the Reviewer's findings were going in.
#[test]
fn a_review_that_started_to_go_in_says_so_after_a_restart() {
    // A card saved before the mark, as Plyloft 1.186 wrote it.
    let old = r#"{"vendor":"claude","ptyId":"p","snapshots":[],"undeliveredVerdict":{"snapshotN":2,"at":9}}"#;
    let mut b: BuilderState = serde_json::from_str(old).unwrap();
    assert!(!b.undelivered_verdict.as_ref().unwrap().tried);
    // Not written while unset, so an older Plyloft reads the card as before.
    let before = serde_json::to_string(&b).unwrap();
    assert!(before.contains(r#""undeliveredVerdict":{"snapshotN":2,"at":9}"#), "{before}");

    assert!(!note_verdict_typing(&mut b, 8, true), "another review");
    assert!(note_verdict_typing(&mut b, 9, true));
    let mut back: BuilderState = serde_json::from_str(&serde_json::to_string(&b).unwrap()).unwrap();
    assert!(back.undelivered_verdict.as_ref().unwrap().tried);
    // Refused by the screen: nothing was typed.
    assert!(note_verdict_typing(&mut back, 9, false));
    assert!(!note_verdict_typing(&mut back, 9, false));
    assert_eq!(serde_json::to_string(&back).unwrap(), before);
}

#[test]
fn a_copied_review_is_remembered_until_the_person_sends_it() {
    let mut c = card(Some("p"));
    let b = c.builder.as_mut().unwrap();
    assert!(note_copied(b, 5, true));
    assert!(!note_copied(b, 5, true));
    assert!(!note_copied(b, 4, false), "another review");
    assert_eq!(b.copied_verdict, Some(5));
    assert!(note_copied(b, 5, false));
    assert_eq!(b.copied_verdict, None);
}

#[test]
fn the_confirmation_is_on_disk_and_repeatable() {
    let dir = tempfile::tempdir().unwrap();
    let kanban = KanbanStore::new(dir.path().to_path_buf()).unwrap();
    let mut c = card(Some("p"));
    record(&mut c, &entry("r", VerifyStatus::Passed));
    kanban.save("ws", vec![c]).unwrap();
    assert!(write(&kanban, "ws", "c", |b| clear(b, "r")).unwrap());
    assert!(!write(&kanban, "ws", "c", |b| clear(b, "r")).unwrap());
    let again = KanbanStore::new(dir.path().to_path_buf()).unwrap();
    assert_eq!(owed(&again.get_card("ws", "c").unwrap()), None);
}
