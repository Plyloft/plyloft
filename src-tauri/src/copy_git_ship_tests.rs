//! What a project of every ordinary shape has to pass before Ship, and what
//! stops it.
use super::tests::{fx, git, repository_at, Fx};
use super::*;
use crate::kanban::{BuildSnapshot, KanbanCard, KanbanColumnId, VerifyEntry, VerifyStatus};
use std::fs;
use std::time::Duration;

/// Somebody else's git, with the person's settings kept out of the way.
pub(super) fn theirs(dir: &Path, args: &[&str]) -> String {
    let mut git = crate::platform::git_without_folder();
    git.arg("-C").arg(dir).args(["-c", "user.email=t@example.com", "-c", "user.name=T", "-c", "protocol.file.allow=always", "-c", "advice.addEmbeddedRepo=false"]);
    let out = git.args(args).output().unwrap();
    assert!(out.status.success(), "{args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

/// A repository somewhere else, with one file, to be a submodule.
fn library(f: &Fx, name: &str, files: &[(&str, &str)]) -> PathBuf {
    let dir = f.root.join(name);
    repository_at(&dir);
    for (file, text) in files {
        fs::write(dir.join(file), text).unwrap();
    }
    theirs(&dir, &["add", "-A"]);
    theirs(&dir, &["commit", "-q", "-m", "files"]);
    dir
}

/// `library` as the submodule `web` of the copy, committed.
fn submodule(f: &Fx, library: &Path) -> PathBuf {
    theirs(&f.copy, &["submodule", "add", "-q", library.to_str().unwrap(), "web"]);
    theirs(&f.copy, &["commit", "-q", "-m", "with web"]);
    f.copy.join("web")
}

/// The card of the copy, its last build checked, as Ship reads it.
fn ship(f: &Fx) -> Result<(), String> {
    ship_from(f, None)
}

fn ship_from(f: &Fx, base: Option<&str>) -> Result<(), String> {
    let mut card = KanbanCard::new("a".into(), "ws".into(), "A".into(), None, KanbanColumnId::InProgress);
    let head = crate::worktrees::head_sha(&f.copy)?;
    let mut builder: crate::kanban::BuilderState = serde_json::from_str(r#"{"vendor":"claude","snapshots":[]}"#).unwrap();
    builder.snapshots.push(BuildSnapshot { n: 1, sha: head.clone(), at: 1 });
    card.builder = Some(builder);
    card.worktree_base = base.map(|commit| {
        let source = serde_json::to_value(crate::worktrees::BaseSource::Origin).unwrap();
        serde_json::from_value(serde_json::json!({ "commit": commit, "refName": "main", "source": source })).unwrap()
    });
    let entry = VerifyEntry {
        verify_run_id: "v".into(),
        status: VerifyStatus::Passed,
        ended_at: 1,
        summary: None,
        steps: Vec::new(),
        tree_sha: Some(crate::worktrees::commit_tree_sha(&f.copy, &head)?),
    };
    card.verify_history = vec![entry];
    crate::builder::require_verified_snapshot(&card, &f.copy, false)
}

fn plain_card() -> KanbanCard {
    KanbanCard::new("a".into(), "ws".into(), "A".into(), None, KanbanColumnId::InProgress)
}

/// *Ship anyway* pressed on the question Ship asks now.
fn answered(card: &KanbanCard, f: &Fx) -> Option<ship::SubmodulesUnread> {
    let why = ship::may_ship(card, &f.copy).unwrap_err();
    let mark = why.split_once('\n').unwrap().0;
    let told: serde_json::Value = serde_json::from_str(mark.strip_prefix(ship::UNREAD_PREFIX).unwrap()).unwrap();
    ship::answer_for_test(&f.copy, told["asked"].as_str().unwrap_or_default())
}

/// The file as somebody's editor saves it: the same, at another time.
fn touched(file: &Path) {
    let later = std::time::SystemTime::now() + std::time::Duration::from_secs(5);
    crate::platform::set_modified(file, later).unwrap();
}

#[test]
fn a_plain_project_ships() {
    let f = fx();
    fs::write(f.copy.join("a.txt"), "a").unwrap();
    crate::worktrees::commit_pending_in_worktree(&f.copy, "work").unwrap();
    assert_eq!(ship(&f), Ok(()));
}

#[test]
fn a_clean_submodule_ships() {
    let f = fx();
    let web = submodule(&f, &library(&f, "lib", &[("f.txt", "one\n")]));
    assert_eq!(ship(&f), Ok(()));
    // Work not committed there is what would be left out.
    fs::write(web.join("f.txt"), "two\n").unwrap();
    let why = ship(&f).unwrap_err();
    assert!(why.contains("web") && why.contains("commit"), "{why}");
}

#[test]
fn a_submodule_with_windows_line_endings_ships() {
    let f = fx();
    let web = submodule(&f, &library(&f, "lib", &[("f.txt", "one\ntwo\n")]));
    theirs(&web, &["config", "core.autocrlf", "true"]);
    fs::remove_file(web.join("f.txt")).unwrap();
    theirs(&web, &["checkout", "-q", "--", "f.txt"]);
    assert!(fs::read_to_string(web.join("f.txt")).unwrap().contains("\r\n"));
    assert!(theirs(&web, &["status", "--porcelain"]).is_empty());
    assert_eq!(ship(&f), Ok(()));
    touched(&web.join("f.txt"));
    assert_eq!(ship(&f), Ok(()));
}

#[test]
fn a_submodule_whose_files_a_filter_makes_ships() {
    let f = fx();
    let web = submodule(&f, &library(&f, "lib", &[(".gitattributes", "*.big filter=big\n"), ("a.big", "pointer\n")]));
    let ran = f.root.join("ran");
    let ran = ran.to_string_lossy().replace('\\', "/");
    theirs(&web, &["config", "filter.big.smudge", "sed s/pointer/content/"]);
    theirs(&web, &["config", "filter.big.clean", "sed s/content/pointer/"]);
    fs::remove_file(web.join("a.big")).unwrap();
    theirs(&web, &["checkout", "-q", "--", "a.big"]);
    assert_eq!(fs::read_to_string(web.join("a.big")).unwrap(), "content\n");
    assert!(theirs(&web, &["status", "--porcelain"]).is_empty());
    theirs(&web, &["config", "filter.big.clean", &format!("echo x >> '{ran}'; sed s/content/pointer/")]);
    assert_eq!(ship(&f), Ok(()));
    assert!(!Path::new(&ran).exists(), "its programs never ran");
}

#[test]
fn a_submodule_in_a_submodule_ships() {
    let f = fx();
    let inner = library(&f, "inner", &[("i.txt", "i\n")]);
    let outer = library(&f, "outer", &[("o.txt", "o\n")]);
    theirs(&outer, &["submodule", "add", "-q", inner.to_str().unwrap(), "deep"]);
    theirs(&outer, &["commit", "-q", "-m", "with deep"]);
    let web = submodule(&f, &outer);
    theirs(&web, &["submodule", "update", "-q", "--init", "--recursive"]);
    assert!(web.join("deep/i.txt").exists());
    assert_eq!(ship(&f), Ok(()));
    fs::write(web.join("deep/i.txt"), "changed\n").unwrap();
    assert!(ship(&f).unwrap_err().contains("web/deep"));
}

/// The person's own ignore file, as `core.excludesFile` names it: given to
/// git here through its environment, which every git Plyloft starts has.
#[test]
fn a_submodule_with_a_file_the_person_ignores_ships() {
    let f = fx();
    let web = submodule(&f, &library(&f, "lib", &[("f.txt", "one\n")]));
    fs::write(web.join(".DS_Store"), "x").unwrap();
    let settings = f.root.join("person.gitconfig");
    let ignore = f.root.join("person.ignore");
    fs::write(&ignore, ".DS_Store\n").unwrap();
    fs::write(&settings, format!("[core]\n\texcludesFile = {}\n", ignore.to_string_lossy().replace('\\', "/"))).unwrap();
    let _person = submodules::person_settings_for_test(&settings);
    assert_eq!(ship(&f), Ok(()));
}

#[test]
fn a_sparse_checkout_ships() {
    let f = fx();
    fs::create_dir_all(f.copy.join("apps")).unwrap();
    fs::create_dir_all(f.copy.join("docs")).unwrap();
    fs::write(f.copy.join("apps/a.txt"), "a").unwrap();
    fs::write(f.copy.join("docs/d.txt"), "d").unwrap();
    crate::worktrees::commit_pending_in_worktree(&f.copy, "work").unwrap();
    theirs(&f.copy, &["sparse-checkout", "set", "apps"]);
    assert!(!f.copy.join("docs").exists());
    assert_eq!(ship(&f), Ok(()));
}

#[test]
fn a_project_with_husky_ships() {
    let f = fx();
    fs::create_dir_all(f.copy.join(".husky/_")).unwrap();
    let hook = f.copy.join(".husky/_/pre-commit");
    fs::write(&hook, "#!/bin/sh\ngit rev-parse --show-toplevel > /dev/null || exit 1\ngit diff --cached --name-only > hook.log\n").unwrap();
    #[cfg(unix)]
    fs::set_permissions(&hook, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    fs::write(f.copy.join(".gitignore"), "hook.log\n").unwrap();
    git(&f.repo, &["config", "core.hooksPath", ".husky/_"]);
    fs::write(f.copy.join("a.txt"), "a").unwrap();
    crate::worktrees::commit_pending_in_worktree(&f.copy, "work").unwrap();
    assert!(fs::read_to_string(f.copy.join("hook.log")).unwrap().contains("a.txt"), "the hook ran in the copy");
    assert_eq!(ship(&f), Ok(()));
}

/// Made by an earlier Plyloft: its folder, its branch names, per-worktree
/// settings the person has since changed in the project.
#[test]
fn an_older_copy_ships() {
    let mut f = fx();
    git(&f.repo, &["config", "extensions.worktreeConfig", "true"]);
    fs::write(f.repo.join(".git/config.worktree"), "[user]\n\temail = old@example.com\n").unwrap();
    f.copy = f.repo.join(".atelier-worktrees/gh-issue-12");
    git(&f.repo, &["worktree", "add", "-q", "-b", "atelier/card-ghissue1-t", f.copy.to_str().unwrap()]);
    f.git_dir = f.repo.join(".git/worktrees/gh-issue-12");
    fs::write(f.git_dir.join("config.worktree"), "[user]\n\temail = old@example.com\n").unwrap();
    git(&f.repo, &["config", "--worktree", "user.email", "new@example.com"]);
    theirs(&f.copy, &["config", "--worktree", "core.autocrlf", "false"]);
    fs::write(f.copy.join("a.txt"), "a").unwrap();
    crate::worktrees::commit_pending_in_worktree(&f.copy, "work").unwrap();
    assert_eq!(ship(&f), Ok(()));
}

/// Its commits are its own work, saved: the copy records them.
#[test]
fn work_committed_in_a_submodule_is_recorded_not_stopped() {
    let f = fx();
    let web = submodule(&f, &library(&f, "lib", &[("f.txt", "one\n")]));
    fs::write(web.join("f.txt"), "two\n").unwrap();
    theirs(&web, &["commit", "-q", "-am", "next"]);
    assert!(!matches!(submodules::uncommitted(&f.copy), Ok(Some(_))), "nothing there is lost");
    crate::worktrees::commit_pending_in_worktree(&f.copy, "work").unwrap();
    assert_eq!(ship(&f), Ok(()));
}

/// A repository the chat committed without making it a submodule: nobody
/// else would get its files.
#[test]
fn a_repository_committed_without_a_name_stops_ship() {
    let f = fx();
    let base = crate::worktrees::head_sha(&f.copy).unwrap();
    repository_at(&f.copy.join("web"));
    theirs(&f.copy, &["add", "web"]);
    theirs(&f.copy, &["commit", "-q", "-m", "with web"]);
    let why = ship_from(&f, Some(&base)).unwrap_err();
    assert!(why.contains("web") && why.contains("git rm --cached web"), "{why}");
    // It was there before the card: not this card's doing.
    let now = crate::worktrees::head_sha(&f.copy).unwrap();
    assert_eq!(ship_from(&f, Some(&now)), Ok(()));
}

/// A submodule nobody can tell about: Ship asks once, and goes on.
#[test]
fn ship_anyway_is_asked_once_and_kept_on_the_card() {
    let f = fx();
    let web = submodule(&f, &library(&f, "lib", &[(".gitattributes", "*.big filter=big\n"), ("a.big", "one\n")]));
    fs::write(web.join("a.big"), "two, or what its filter makes of one\n").unwrap();
    let why = ship(&f).unwrap_err();
    let (mark, words) = why.split_once('\n').unwrap();
    let told: serde_json::Value = serde_json::from_str(mark.strip_prefix(ship::UNREAD_PREFIX).unwrap()).unwrap();
    assert_eq!((told["workspace"].as_str(), told["card"].as_str()), (Some("ws"), Some("a")));
    assert!(words.starts_with("Plyloft couldn't tell whether the submodule in web"), "{words}");
    assert_eq!(submodules::uncommitted(&f.copy), Ok(None), "a review isn't held back by it");

    let mut card = plain_card();
    assert!(ship::lines(card.submodules_unread.as_ref()).is_empty());
    card.submodules_unread = answered(&card, &f);
    assert_eq!(ship::may_ship(&card, &f.copy), Ok(()));
    assert!(ship::lines(card.submodules_unread.as_ref())[0].contains("the submodule in web had"));
    // Kept with the board; a board from before has nothing there.
    let saved = serde_json::to_value(&card).unwrap();
    let back: KanbanCard = serde_json::from_value(saved.clone()).unwrap();
    assert_eq!(back.submodules_unread, card.submodules_unread);
    let mut older = saved;
    older.as_object_mut().unwrap().remove("submodulesUnread").unwrap();
    assert_eq!(serde_json::from_value::<KanbanCard>(older).unwrap().submodules_unread, None);
    // At another commit it is another question.
    theirs(&web, &["-c", "filter.big.clean=cat", "commit", "-q", "--allow-empty", "-m", "next"]);
    assert!(ship::may_ship(&card, &f.copy).is_err());
}

/// What a delete asks about: a clean submodule on a commit its remote has
/// is no work of this copy's.
#[test]
fn only_a_submodule_with_work_of_its_own_counts_on_a_delete() {
    let f = fx();
    let web = submodule(&f, &library(&f, "lib", &[("f.txt", "one\n")]));
    assert_eq!(crate::worktrees::dirty_file_count(&f.copy, &[]), Ok(0));
    theirs(&web, &["commit", "-q", "--allow-empty", "-m", "only here"]);
    assert_eq!(submodules::only_here(&f.copy), Ok(vec!["web".to_string()]));
}

#[test]
fn a_rebase_under_way_is_said() {
    let f = fx();
    let head = crate::worktrees::head_sha(&f.copy).unwrap();
    fs::write(f.git_dir.join("HEAD"), format!("{head}\n")).unwrap();
    fs::create_dir(f.git_dir.join("rebase-merge")).unwrap();
    assert!(own_branch(&f.copy).unwrap_err().contains("Finish or stop the rebase"));
}

/// Another text of the same length, and the file's time as it was.
#[cfg(unix)]
fn rewritten(file: &Path, text: &str) {
    let time = file.metadata().unwrap().modified().unwrap();
    assert_eq!(file.metadata().unwrap().len(), text.len() as u64);
    fs::write(file, text).unwrap();
    crate::platform::set_modified(file, time).unwrap();
}

/// A file's time isn't its content.
#[cfg(unix)]
#[test]
fn a_change_that_keeps_size_and_time_counts() {
    let f = fx();
    let web = submodule(&f, &library(&f, "lib", &[(".gitattributes", "*.big filter=big\n"), ("a.big", "one\n"), ("f.txt", "one\n")]));
    std::thread::sleep(Duration::from_millis(1100));
    theirs(&web, &["update-index", "--refresh"]);
    assert_eq!(ship(&f), Ok(()));
    rewritten(&web.join("f.txt"), "two\n");
    assert!(ship(&f).unwrap_err().starts_with("The submodule in web has changes"));
    assert_eq!(submodules::only_here(&f.copy), Ok(vec!["web".to_string()]));
    rewritten(&web.join("f.txt"), "one\n");
    assert_eq!(ship(&f), Ok(()));
    rewritten(&web.join("a.big"), "two\n");
    assert!(ship(&f).unwrap_err().contains("couldn't tell"));
}

/// The answer is for what was there: later work is another question.
#[test]
fn ship_anyway_is_only_for_what_was_there() {
    let f = fx();
    let web = submodule(&f, &library(&f, "lib", &[(".gitattributes", "*.big filter=big\n"), ("a.big", "one\n"), ("b.big", "one\n")]));
    fs::write(web.join("a.big"), "first\n").unwrap();
    let mut card = plain_card();
    card.submodules_unread = answered(&card, &f);
    assert_eq!(ship::may_ship(&card, &f.copy), Ok(()));
    fs::write(web.join("b.big"), "second work\n").unwrap();
    assert!(ship::may_ship(&card, &f.copy).is_err(), "another file");
    card.submodules_unread = answered(&card, &f);
    assert_eq!(ship::may_ship(&card, &f.copy), Ok(()));
    fs::write(web.join("b.big"), "second work, longer\n").unwrap();
    assert!(ship::may_ship(&card, &f.copy).is_err(), "the same file again");
    // What changed between the question and the press isn't answered.
    let why = ship::may_ship(&card, &f.copy).unwrap_err();
    let told: serde_json::Value = serde_json::from_str(why.split_once('\n').unwrap().0.strip_prefix(ship::UNREAD_PREFIX).unwrap()).unwrap();
    fs::write(web.join("a.big"), "meanwhile\n").unwrap();
    assert_eq!(ship::answer_for_test(&f.copy, told["asked"].as_str().unwrap_or_default()), None);
}

/// One Plyloft can't read at all: it ships on the answer, for what is there.
#[test]
fn a_submodule_that_cant_be_read_ships_on_the_answer() {
    let f = fx();
    let web = submodule(&f, &library(&f, "lib", &[("f.txt", "one\n")]));
    theirs(&web, &["update-index", "--split-index"]);
    let mut card = plain_card();
    card.submodules_unread = answered(&card, &f);
    assert_eq!(ship::may_ship(&card, &f.copy), Ok(()));
    fs::write(web.join("f.txt"), "later work\n").unwrap();
    assert!(ship::may_ship(&card, &f.copy).is_err());
}

#[test]
fn every_submodule_nobody_could_tell_about_is_named() {
    let f = fx();
    let lib = library(&f, "lib", &[(".gitattributes", "*.big filter=big\n"), ("a.big", "one\n")]);
    submodule(&f, &lib);
    theirs(&f.copy, &["submodule", "add", "-q", lib.to_str().unwrap(), "docs"]);
    theirs(&f.copy, &["commit", "-q", "-m", "with docs"]);
    for name in ["web", "docs"] {
        fs::write(f.copy.join(name).join("a.big"), "changed\n").unwrap();
    }
    let mut card = plain_card();
    let why = ship::may_ship(&card, &f.copy).unwrap_err();
    assert!(why.contains("the submodules in docs, web have changes"), "{why}");
    card.submodules_unread = answered(&card, &f);
    assert!(ship::lines(card.submodules_unread.as_ref())[0].contains("the submodules in docs, web had"));
}

/// Runs `what` aside, and fails when it doesn't end.
#[cfg(unix)]
fn ends<T: Send + 'static>(what: impl FnOnce() -> T + Send + 'static, why: &str) -> T {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || tx.send(what()));
    rx.recv_timeout(Duration::from_secs(20)).unwrap_or_else(|_| panic!("it never ended: {why}"))
}

#[cfg(unix)]
fn pipe(at: &Path) {
    let _ = fs::remove_file(at);
    let at = std::ffi::CString::new(at.to_str().unwrap()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(at.as_ptr(), 0o600) }, 0);
}

/// Only plain files are read: nothing keeps Ship waiting.
#[cfg(unix)]
#[test]
fn a_file_that_isnt_one_never_holds_ship() {
    for name in ["index", "info/exclude", "info/attributes", "config"] {
        let f = fx();
        submodule(&f, &library(&f, "lib", &[("f.txt", "one\n")]));
        let at = f.git_dir.join("modules/web").join(name);
        assert!(at.parent().unwrap().is_dir());
        pipe(&at);
        let copy = f.copy.clone();
        assert_eq!(ends(move || submodules::looked_at_for_test(&copy, Duration::from_secs(3)), name), 1, "{name}");
    }
    let f = fx();
    let web = submodule(&f, &library(&f, "lib", &[("f.txt", "one\n")]));
    pipe(&web.join(".git"));
    let copy = f.copy.clone();
    assert_eq!(ends(move || submodules::looked_at_for_test(&copy, Duration::from_secs(3)), ".git"), 1);
}

/// All of them together have one limit.
#[cfg(unix)]
#[test]
fn reading_the_submodules_has_an_end() {
    let f = fx();
    submodule(&f, &library(&f, "lib", &[("f.txt", "one\n")]));
    pipe(&f.git_dir.join("modules/web/HEAD"));
    let copy = f.copy.clone();
    assert_eq!(ends(move || submodules::looked_at_for_test(&copy, Duration::from_secs(2)), "HEAD"), 1);
}

/// A git that doesn't know the first of the two says no to the second.
#[test]
fn nothing_is_fetched_to_read_a_submodule() {
    let f = fx();
    let lib = library(&f, "lib", &[("f.txt", "one\n")]);
    theirs(&lib, &["config", "uploadpack.allowFilter", "true"]);
    let part = f.root.join("part");
    theirs(&f.root, &["clone", "-q", "--no-checkout", "--filter=blob:none", &format!("file://{}", lib.to_string_lossy().replace('\\', "/")), part.to_str().unwrap()]);
    let own = tempfile::tempdir().unwrap();
    let mut git = submodules::about_for_test(own.path(), &part.join(".git"));
    git.env_remove("GIT_NO_LAZY_FETCH").args(["cat-file", "-e", "HEAD:f.txt"]);
    assert!(!git.output().unwrap().status.success(), "it wasn't here, and still isn't");
}

/// However many files a filter made, one plain edit is a change.
#[test]
fn a_plain_edit_among_many_files_is_a_change() {
    let f = fx();
    let lib = library(&f, "lib", &[(".gitattributes", "*.big filter=big\n"), ("z.txt", "one\n")]);
    for n in 0..450 {
        fs::write(lib.join(format!("a long enough name for a file {n}.big")), "one\n").unwrap();
    }
    theirs(&lib, &["add", "-A"]);
    theirs(&lib, &["commit", "-q", "-m", "many"]);
    let web = submodule(&f, &lib);
    for n in 0..450 {
        fs::write(web.join(format!("a long enough name for a file {n}.big")), "changed\n").unwrap();
    }
    assert!(ship(&f).unwrap_err().contains("couldn't tell"));
    fs::write(web.join("z.txt"), "changed\n").unwrap();
    assert!(ship(&f).unwrap_err().starts_with("The submodule in web has changes"));
}

/// A commit nobody else has ships, and that is said; only when this card
/// moved the submodule there.
#[test]
fn a_submodule_commit_nobody_else_has_is_said() {
    let f = fx();
    let web = submodule(&f, &library(&f, "lib", &[("f.txt", "one\n")]));
    let mut card = plain_card();
    let from = |f: &Fx| serde_json::from_value(serde_json::json!({ "commit": crate::worktrees::head_sha(&f.copy).unwrap(), "refName": "main", "source": serde_json::to_value(crate::worktrees::BaseSource::Origin).unwrap() })).unwrap();
    card.worktree_base = Some(from(&f));
    assert_eq!(ship::as_shipped(&card, &f.copy), None);
    theirs(&web, &["commit", "-q", "--allow-empty", "-m", "only here"]);
    crate::worktrees::commit_pending_in_worktree(&f.copy, "work").unwrap();
    assert_eq!(ship::may_ship(&card, &f.copy), Ok(()), "it isn't asked about");
    let said = ship::as_shipped(&card, &f.copy);
    let lines = ship::lines(said.as_ref());
    assert!(lines.len() == 1 && lines[0].contains("web") && lines[0].contains("pushed"), "{lines:?}");
    card.worktree_base = Some(from(&f));
    assert_eq!(ship::as_shipped(&card, &f.copy), None, "it was there before the card");
}

/// What the receipt says is about the ship it is on.
#[test]
fn a_later_clean_ship_says_nothing_of_it() {
    let f = fx();
    let web = submodule(&f, &library(&f, "lib", &[(".gitattributes", "*.big filter=big\n"), ("a.big", "one\n")]));
    fs::write(web.join("a.big"), "changed\n").unwrap();
    let mut card = plain_card();
    card.submodules_unread = answered(&card, &f);
    assert_eq!(ship::as_shipped(&card, &f.copy), card.submodules_unread, "as it was answered");
    theirs(&web, &["checkout", "-q", "--", "a.big"]);
    assert_eq!(ship::may_ship(&card, &f.copy), Ok(()));
    assert_eq!(ship::as_shipped(&card, &f.copy), None);
}
