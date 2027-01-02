//! A copy whose work is only in it stays where it is, on every way it could
//! go; one with nothing of its own goes.
use super::ship_tests::theirs;
use super::tests::{fx, git, repository_at, Fx};
use super::*;
use crate::kanban::{KanbanCard, KanbanColumnId, KanbanStore, ReviewStatus, ShipStatus};
use std::fs;

/// The submodule `web` of a copy, with a commit only it has.
pub(crate) struct Work {
    library: tempfile::TempDir,
    pub(crate) web: PathBuf,
    commit: String,
}

pub(crate) fn work_only_in(copy: &Path) -> Work {
    let work = submodule_in(copy);
    theirs(&work.web, &["commit", "-q", "--allow-empty", "-m", "only here"]);
    Work { commit: theirs(&work.web, &["rev-parse", "HEAD"]), ..work }
}

/// One with nothing of its own.
fn submodule_in(copy: &Path) -> Work {
    let library = tempfile::tempdir().unwrap();
    let theirs_at = library.path().join("lib");
    repository_at(&theirs_at);
    theirs(copy, &["submodule", "add", "-q", theirs_at.to_str().unwrap(), "web"]);
    theirs(copy, &["commit", "-q", "-m", "with web"]);
    let web = copy.join("web");
    let commit = theirs(&web, &["rev-parse", "HEAD"]);
    Work { library, web, commit }
}

impl Work {
    pub(crate) fn is_there(&self) {
        assert_eq!(theirs(&self.web, &["cat-file", "-t", &self.commit]), "commit");
    }

    pub(crate) fn push(&self) {
        assert!(self.library.path().is_dir());
        theirs(&self.web, &["push", "-q", "origin", "HEAD:refs/heads/theirs"]);
        theirs(&self.web, &["fetch", "-q"]);
    }
}

fn store(f: &Fx) -> KanbanStore {
    KanbanStore::new(f.root.join("state")).unwrap()
}

fn card(f: &Fx) -> KanbanCard {
    let mut card = KanbanCard::new("a".into(), "ws".into(), "A".into(), None, KanbanColumnId::Complete);
    card.worktree_path = Some(f.copy.to_string_lossy().into_owned());
    card.branch_name = Some("plyloft/card-a".into());
    card
}

fn goes(f: &Fx) -> Result<bool, String> {
    crate::worktrees::prune_worktree_at(&f.repo, &f.copy, &[]).map(|entry| entry.is_some())
}

#[test]
fn a_copy_whose_work_is_only_in_it_stays_whole() {
    let f = fx();
    let work = work_only_in(&f.copy);
    fs::create_dir_all(f.copy.join("node_modules/x")).unwrap();
    let why = crate::worktrees::prune_worktree_at(&f.repo, &f.copy, &["node_modules".into()]).unwrap_err();
    assert_eq!(why, "The submodule in web may have work that is only in this copy, so Plyloft left the copy where it is. Push that work from there, or delete the folder if you don't need it.");
    work.is_there();
    assert!(f.copy.join("node_modules/x").is_dir(), "with its caches");
    assert!(matches!(at(&f.copy), At::Copy(_)), "git still has it");
    work.push();
    assert_eq!(goes(&f), Ok(true));
}

#[test]
fn another_branch_or_the_stash_is_work_too() {
    for how in ["branch", "stash", "changes"] {
        let f = fx();
        let web = submodule_in(&f.copy).web;
        match how {
            "branch" => {
                theirs(&web, &["switch", "-q", "-c", "mine"]);
                theirs(&web, &["commit", "-q", "--allow-empty", "-m", "mine"]);
                theirs(&web, &["switch", "-q", "main"]);
            }
            _ => {
                fs::write(web.join("f.txt"), "new").unwrap();
                theirs(&web, &["add", "f.txt"]);
                if how == "stash" {
                    theirs(&web, &["stash", "-q"]);
                }
            }
        }
        assert!(goes(&f).is_err() && web.join(".git").exists(), "{how}");
    }
}

/// The copy went to a branch without the submodule, whose folder stays.
#[test]
fn a_submodule_the_branch_no_longer_lists_counts() {
    let f = fx();
    let work = work_only_in(&f.copy);
    theirs(&f.copy, &["rm", "-q", "--cached", "web"]);
    theirs(&f.copy, &["commit", "-q", "-m", "without web"]);
    assert!(goes(&f).unwrap_err().contains("The submodule in web"));
    work.is_there();
    // Deleted by the person, it holds nothing back.
    fs::remove_dir_all(&work.web).unwrap();
    assert_eq!(goes(&f), Ok(true));
}

/// Nobody can tell: it stays.
#[test]
fn a_copy_nobody_can_tell_about_stays() {
    let f = fx();
    let work = work_only_in(&f.copy);
    fs::write(f.git_dir.join("modules/web/HEAD"), "?").unwrap();
    assert!(goes(&f).is_err() && work.web.is_dir());
    let f = fx();
    work_only_in(&f.copy);
    fs::remove_file(f.copy.join(".git")).unwrap();
    assert!(goes(&f).unwrap_err().starts_with("Plyloft couldn't read the submodules of this copy, so it left the copy where it is."));
    assert!(f.git_dir.join("modules/web").is_dir());
}

#[test]
fn a_copy_with_nothing_of_its_own_goes_as_before() {
    let f = fx();
    submodule_in(&f.copy);
    assert_eq!(goes(&f), Ok(true));
    assert!(!f.git_dir.exists());
    let plain = fx();
    fs::write(plain.copy.join("a.txt"), "not committed").unwrap();
    assert_eq!(goes(&plain), Ok(true));
}

/// A card that shipped is shipped: only its copy stays, said on the card, at
/// this start of Plyloft and at the next ones, until the work is elsewhere.
#[test]
fn a_shipped_cards_copy_stays_at_every_start() {
    let f = fx();
    let work = work_only_in(&f.copy);
    git(&f.repo, &["commit", "-q", "--allow-empty", "-m", "Land card: A"]);
    let mut merged = card(&f);
    merged.review_status = Some(ReviewStatus::Merged);
    store(&f).save("ws", vec![merged]).unwrap();
    for start in 0..3 {
        let store = store(&f);
        crate::kept_copy::retry_all(&store, "ws", &f.repo, &[]);
        let filled = store.reconcile_ship_backfill("ws", &f.repo, "main", &[], &|_| None);
        assert_eq!(filled, usize::from(start == 0), "start {start}");
        work.is_there();
        let card = store.get_card("ws", "a").unwrap();
        assert_eq!((card.ship_status, card.ship_history.len()), (ShipStatus::Shipped, 1));
        assert!(card.kept_copy.unwrap().reason.starts_with("The submodule in web"));
    }
    work.push();
    let store = store(&f);
    assert_eq!(crate::kept_copy::retry_all(&store, "ws", &f.repo, &[]), 1);
    assert!(!f.copy.exists() && store.get_card("ws", "a").unwrap().kept_copy.is_none());
}

/// An archived card is archived, and comes back with its copy.
#[test]
fn an_archived_cards_copy_stays_and_comes_back() {
    let f = fx();
    let work = work_only_in(&f.copy);
    let state = f.root.join("state");
    let workspaces = crate::workspace::WorkspaceStore::new(state.clone()).unwrap();
    let ws = workspaces.create("P".into(), f.repo.to_string_lossy().into_owned()).unwrap().id;
    let configs = crate::project_config::ProjectConfigStore::new(state).unwrap();
    let mut mine = card(&f);
    mine.workspace_id = ws.clone();
    let before = store(&f);
    before.save(&ws, vec![mine]).unwrap();
    let archived = crate::commands::kanban_card_archive_locked(&before, &workspaces, &configs, &ws, "a", false).unwrap();
    assert!(archived.archived);
    for _ in 0..2 {
        let store = store(&f);
        crate::kept_copy::retry_all(&store, &ws, &f.repo, &[]);
        work.is_there();
        let card = store.get_card(&ws, "a").unwrap();
        assert!(card.archived && card.kept_copy.is_some());
    }
    let back = crate::commands::restore_card_locked(&store(&f), &workspaces, &ws, "a").unwrap();
    assert_eq!((back.worktree_path, back.branch_name), (Some(f.copy.to_string_lossy().into_owned()), Some("plyloft/card-a".into())));
}

/// Deleted from the list of copies, a card's copy says why it stays, and the
/// card keeps it.
#[test]
fn a_copy_deleted_from_the_list_stays_with_its_card() {
    let f = fx();
    let work = work_only_in(&f.copy);
    let store = store(&f);
    store.save("ws", vec![card(&f)]).unwrap();
    let why = crate::commands::delete_card_worktree(&f.repo, &store, "ws", "a", &[]).unwrap_err();
    assert!(why.contains("The submodule in web"), "{why}");
    work.is_there();
    assert!(store.get_card("ws", "a").unwrap().worktree_path.is_some());
}

/// `KeptCopyLine.tsx` shows such a refusal itself, by these words.
#[test]
fn the_window_knows_the_refusal() {
    let tsx = fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/components/KeptCopyLine.tsx")).unwrap();
    assert!(tsx.contains(&format!("\"{}\"", submodules::LEFT)));
}

/// Deleting a card on the plain path, with `then` right before the copy moves.
fn deleted(f: &Fx, then: &mut dyn FnMut()) -> Result<crate::worktrees::CardWorktreeRemoval, String> {
    deleted_with(f, &mut |step| {
        if step == crate::worktrees::PruneStep::BeforeStage {
            then();
        }
    })
}

fn deleted_with(f: &Fx, hook: &mut dyn FnMut(crate::worktrees::PruneStep)) -> Result<crate::worktrees::CardWorktreeRemoval, String> {
    let tip = theirs(&f.copy, &["rev-parse", "HEAD"]);
    crate::worktrees::remove_card_worktree_hooked(&f.repo, &f.copy, Some("plyloft/card-a"), Some(&tip), crate::worktrees::Disposal::Checked, &[], hook)
}

/// Something made the folder again meanwhile: what stays in the trash is
/// marked, so no sweep takes it.
#[test]
fn a_copy_that_cant_go_back_is_kept_in_the_trash() {
    use crate::worktrees::PruneStep;
    let f = fx();
    let web = submodule_in(&f.copy).web;
    let why = deleted_with(&f, &mut |step| match step {
        PruneStep::BeforeStage => {
            theirs(&web, &["commit", "-q", "--allow-empty", "-m", "only here"]);
        }
        PruneStep::AfterMove => {
            fs::create_dir_all(&f.copy).unwrap();
            fs::write(f.copy.join("new.txt"), "new").unwrap();
        }
        _ => {}
    })
    .unwrap_err();
    assert!(why.contains("couldn't be moved back"), "{why}");
    let trash = f.copy.parent().unwrap().join(".trash");
    let mut left: Vec<_> = fs::read_dir(trash).unwrap().flatten().map(|e| e.file_name().into_string().unwrap()).collect();
    left.sort();
    assert!(left.len() == 3 && left[1] == format!("{}.index", left[0]) && left[2] == format!("{}.kept", left[0]), "{left:?}");
}

#[test]
fn work_that_comes_while_a_card_is_deleted_stays_whole() {
    let f = fx();
    let mut work = submodule_in(&f.copy);
    let web = work.web.clone();
    let why = deleted(&f, &mut || {
        theirs(&web, &["commit", "-q", "--allow-empty", "-m", "only here"]);
    })
    .unwrap_err();
    work.commit = theirs(&work.web, &["rev-parse", "HEAD"]);
    assert!(why.starts_with("The submodule in web may have work that is only in this copy"), "{why}");
    work.is_there();
    assert!(matches!(at(&f.copy), At::Copy(_)), "git still has it");
    assert!(crate::worktrees::branch_exists(&f.repo, "plyloft/card-a"));
    let left: Vec<_> = fs::read_dir(f.copy.parent().unwrap().join(".trash")).unwrap().flatten().map(|e| e.file_name()).collect();
    assert!(left.is_empty(), "nothing of it in the trash: {left:?}");
}

#[test]
fn a_deleted_cards_copy_with_nothing_of_its_own_goes() {
    let f = fx();
    submodule_in(&f.copy);
    let done = deleted(&f, &mut || {}).unwrap();
    assert!(done.folder_removed && !f.copy.exists(), "{done:?}");
}
