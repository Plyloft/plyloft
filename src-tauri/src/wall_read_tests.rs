use super::*;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::time::SystemTime;

/// Every file below `dir`: its bytes and when it was last written.
fn picture(dir: &Path) -> BTreeMap<PathBuf, (Vec<u8>, SystemTime)> {
    let mut out = BTreeMap::new();
    for entry in fs::read_dir(dir).unwrap().flatten() {
        let path = entry.path();
        if path.is_dir() {
            out.extend(picture(&path));
        } else {
            out.insert(path.clone(), (fs::read(&path).unwrap(), entry.metadata().unwrap().modified().unwrap()));
        }
    }
    out
}

fn copies(dir: &Path, is_there: impl Fn(&Path) -> bool + Send + 'static) -> Option<Vec<Copy>> {
    folders(dir, Vec::new(), is_there).0
}

fn board_card(id: &str, over: Value) -> Value {
    let mut card = serde_json::to_value(KanbanCard::new(id.into(), "w".into(), format!("Card {id}"), Some("the person's notes".into()), KanbanColumnId::InProgress)).unwrap();
    for (k, v) in over.as_object().unwrap() {
        card[k] = v.clone();
    }
    card
}

/// As Plyloft leaves it when it stops with a Builder at work.
fn at_work() -> Value {
    board_card("a", json!({"intakeStatus": "active", "builder": {
        "vendor": "claude", "bypass": false, "ptyId": "gone", "startedAt": 5, "account": "acc-1", "snapshots": []}}))
}

fn write_board(config: &Path, name: &str, text: &str) {
    fs::write(config.join("kanban").join("workspaces").join(name), text).unwrap();
}

#[test]
fn a_closed_project_is_read_and_nothing_is_written() {
    let tmp = tempfile::tempdir().unwrap();
    let config = tmp.path();
    let boards = KanbanStore::new(config.to_path_buf()).unwrap();
    let board = |version: u32| json!({"version": version, "cards": [at_work()]}).to_string();
    let now = crate::kanban::KANBAN_SCHEMA_VERSION;
    write_board(config, "stale.json", &board(now));
    write_board(config, "old.json", &board(now - 1));
    write_board(config, "newer.json", &board(now + 1));
    write_board(config, "torn.json", "{\"version\": 8, \"cards\": [");
    write_board(config, "torn.json.bak", &board(now));
    write_board(config, "empty.json", "");
    let torn = config.join("projects").join("torn");
    fs::create_dir_all(&torn).unwrap();
    fs::write(torn.join("copies.json"), "not json").unwrap();

    let before = picture(config);
    let ask = |id: &str| read(&boards, &config.join("projects").join(id), id);
    for id in ["stale", "old"] {
        let cards = ask(id).cards.unwrap();
        let builder = cards[0].builder.as_ref().unwrap();
        // As `load` would settle it: its terminal went with the last quit.
        assert!(builder.pty_id.is_none() && builder.session_lost && builder.lost_on_restart, "{id}");
        assert_eq!(cards[0].intake_status, IntakeStatus::None);
        assert_eq!(builder.account.as_deref(), Some("acc-1"));
    }
    for id in ["newer", "torn", "empty"] {
        assert!(ask(id).cards.is_none(), "{id}: not known, never an empty board");
    }
    assert!(ask("torn").copies.is_none());
    assert_eq!(ask("missing").cards.unwrap().len(), 0);
    assert_eq!(picture(config), before, "reading wrote to the disk");

    // And it left the first real load its work: that one does write.
    boards.load("stale").unwrap();
    assert_ne!(picture(config), before);
    assert_eq!(ask("stale").cards.unwrap().len(), 1, "an open board is read from memory");
}

#[test]
fn only_the_fields_of_the_list_leave_and_no_text() {
    let tmp = tempfile::tempdir().unwrap();
    let boards = KanbanStore::new(tmp.path().to_path_buf()).unwrap();
    let cards = json!([at_work(), board_card("z", json!({"archived": true}))]);
    write_board(tmp.path(), "w.json", &json!({"version": 8, "cards": cards}).to_string());
    let out = serde_json::to_value(read(&boards, &tmp.path().join("projects/w"), "w")).unwrap();
    assert_eq!(out["cards"].as_array().unwrap().len(), 1);
    assert_eq!(out["cards"][0]["columnId"], "in_progress");
    assert_eq!(out["cards"][0]["builder"]["lostOnRestart"], true);
    assert!(!out.to_string().contains("the person's notes"));
}

fn git_ok(at: &Path, args: &[&str]) -> String {
    let out = crate::platform::git_command(at).args(["-c", "user.name=t", "-c", "user.email=t@t"]).args(args).output().unwrap();
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

#[test]
fn a_copy_says_whether_it_holds_undelivered_work_and_its_index_stays() {
    let tmp = tempfile::tempdir().unwrap();
    let repo = tmp.path().join("copy");
    fs::create_dir(&repo).unwrap();
    git_ok(&repo, &["init", "-q", "-b", "main"]);
    fs::write(repo.join("a.txt"), "one\n").unwrap();
    git_ok(&repo, &["add", "."]);
    git_ok(&repo, &["commit", "-q", "-m", "first"]);
    let base = git_ok(&repo, &["rev-parse", "HEAD"]);
    let ask = || undelivered(&repo, &base, Instant::now() + GIT_BUDGET);

    // The same bytes at another time: what makes git refresh its index.
    let later = SystemTime::now() + Duration::from_secs(90);
    fs::File::options().write(true).open(repo.join("a.txt")).unwrap().set_modified(later).unwrap();
    let before = picture(&repo);
    assert_eq!(ask(), Some(false));
    assert_eq!(picture(&repo), before, "git wrote in the copy");

    fs::write(repo.join("new.txt"), "x").unwrap();
    assert_eq!(ask(), Some(true), "a new file");
    git_ok(&repo, &["add", "."]);
    git_ok(&repo, &["commit", "-q", "-m", "second"]);
    assert_eq!(ask(), Some(true), "a commit");
    git_ok(&repo, &["revert", "--no-edit", "HEAD"]);
    assert_eq!(ask(), Some(true), "commits that are nowhere else");
    assert_eq!(undelivered(tmp.path(), &base, Instant::now() + GIT_BUDGET), None, "not known");
    assert_eq!(undelivered(&repo, &base, Instant::now()), None, "no time left");
}

#[test]
fn the_copies_of_a_closed_project() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let row = |id: &str, over: Value| {
        let mut row = json!({"id": id, "name": id, "path": dir.join("nowhere"), "createdAt": 3, "state": "active"});
        for (k, v) in over.as_object().unwrap() {
            row[k] = v.clone();
        }
        row
    };
    let rows = json!({"schemaVersion": 1, "copies": [
        row("copy-0000000a", json!({"pr": {"number": 4, "url": "u"}})),
        row("copy-0000000b", json!({"state": "trashed"})),
    ]});
    fs::write(crate::copies::registry_path(dir), rows.to_string()).unwrap();
    let before = picture(dir);
    let out = serde_json::to_value(copies(dir, |p| p.is_dir())).unwrap();
    assert_eq!(out.as_array().unwrap().len(), 1);
    assert_eq!((&out[0]["present"], &out[0]["undelivered"], &out[0]["pr"]["number"]), (&json!(false), &Value::Null, &json!(4)));
    assert_eq!(picture(dir), before);
}

#[test]
fn it_runs_off_the_main_thread() {
    assert!(include_str!("wall_read.rs").contains("#[tauri::command(async)]\npub fn wall_read("));
}

/// Nor does it hold the next project, or start a second look beside it.
#[test]
fn a_disk_that_is_gone_leaves_the_copies_not_known_and_nobody_waits() {
    let tmp = tempfile::tempdir().unwrap();
    let project = |name: &str| {
        let dir = tmp.path().join(name);
        fs::create_dir_all(&dir).unwrap();
        let row = json!({"id": "copy-0000000a", "name": "c", "path": dir.join("nowhere"), "createdAt": 3, "state": "active"});
        fs::write(crate::copies::registry_path(&dir), json!({"schemaVersion": 1, "copies": [row]}).to_string()).unwrap();
        dir
    };
    let (gone, fine) = (project("gone"), project("fine"));
    let (free, held) = channel::<()>();
    let from = Instant::now();
    assert!(copies(&gone, move |_| { let _ = held.recv(); false }).is_none());
    assert!(from.elapsed() < FOLDERS + Duration::from_secs(1));
    let again = Instant::now();
    assert!(copies(&gone, |_| false).is_none());
    assert!(again.elapsed() < FOLDERS / 2);
    assert_eq!(copies(&fine, |p| p.is_dir()).unwrap().len(), 1);
    // The disk is back.
    free.send(()).unwrap();
    let until = Instant::now() + Duration::from_secs(5);
    while copies(&gone, |p| p.is_dir()).is_none() {
        assert!(Instant::now() < until, "the project is never read again");
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn git_starts_without_waiting_for_the_folder_and_downloads_nothing() {
    let source = include_str!("wall_read.rs");
    let body = &source[source.find("fn reads(").unwrap()..source.find("fn undelivered(").unwrap()];
    assert!(!body.contains("current_dir") && body.contains("git_command_from_afar(at)") && body.contains("GIT_NO_LAZY_FETCH"));
    let far = Path::new("/a/disk/that/is/gone");
    let command = crate::platform::git_command_from_afar(far);
    assert_eq!(command.get_current_dir(), Some(std::env::temp_dir().as_path()));
    assert_eq!(command.get_args().collect::<Vec<_>>(), ["-C".as_ref(), far.as_os_str()]);
    // What is read before git starts is read while the folders are looked for.
    let look = &source[source.find("fn look(").unwrap()..];
    assert!(look.find("copy_git::may_start(").unwrap() < look.find("there.send(").unwrap());
}

/// A project with a commit, its clone, and a copy of the first.
fn project_with_a_copy(root: &Path) -> (PathBuf, PathBuf, String) {
    let project = root.join("p");
    fs::create_dir(&project).unwrap();
    git_ok(&project, &["init", "-q", "-b", "main"]);
    fs::write(project.join("a.txt"), "one\n").unwrap();
    git_ok(&project, &["add", "."]);
    git_ok(&project, &["commit", "-q", "-m", "first"]);
    let base = git_ok(&project, &["rev-parse", "HEAD"]);
    git_ok(&project, &["clone", "-q", ".", "../other"]);
    let copy = project.join(crate::worktrees::WORKTREES_DIR).join("copy-0000000a");
    git_ok(&project, &["worktree", "add", "-q", "-b", "plyloft/copy-a", copy.to_str().unwrap()]);
    (project, copy, base)
}

/// The other repository has the same commit and no change: a git that went
/// there would answer that nothing is undelivered.
#[test]
fn a_copy_whose_link_changed_is_not_known() {
    let tmp = tempfile::tempdir().unwrap();
    let (_, copy, base) = project_with_a_copy(tmp.path());
    let registry = tmp.path().join("registry");
    fs::create_dir(&registry).unwrap();
    let row = json!({"id": "copy-0000000a", "name": "c", "path": copy, "baseCommit": base, "createdAt": 3, "state": "active"});
    fs::write(crate::copies::registry_path(&registry), json!({"schemaVersion": 1, "copies": [row]}).to_string()).unwrap();
    let ask = || {
        let one = copies(&registry, |p| p.is_dir()).unwrap().remove(0);
        (one.present, one.undelivered, undelivered(&copy, &base, Instant::now() + GIT_BUDGET))
    };
    assert_eq!(ask(), (true, Some(false), Some(false)));
    fs::write(copy.join("new.txt"), "x").unwrap();
    assert_eq!(ask(), (true, Some(true), Some(true)));
    fs::remove_file(copy.join("new.txt")).unwrap();
    fs::write(copy.join(".git"), format!("gitdir: {}\n", tmp.path().join("other").join(".git").display())).unwrap();
    assert_eq!(ask(), (true, None, None));
}

#[test]
fn a_copy_with_a_submodule_checked_out_never_says_nothing_is_left() {
    let tmp = tempfile::tempdir().unwrap();
    let (_, copy, base) = project_with_a_copy(tmp.path());
    let ask = |base: &str| undelivered(&copy, base, Instant::now() + GIT_BUDGET);
    assert_eq!(ask(&base), Some(false));
    git_ok(&copy, &["-c", "protocol.file.allow=always", "submodule", "add", "-q", tmp.path().join("other").to_str().unwrap(), "lib"]);
    git_ok(&copy, &["commit", "-q", "-m", "lib"]);
    assert_eq!(ask(&base), Some(true));
    let now = git_ok(&copy, &["rev-parse", "HEAD"]);
    fs::write(copy.join("lib").join("a.txt"), "changed\n").unwrap();
    assert_eq!(ask(&now), None);
    fs::remove_dir_all(copy.join("lib")).unwrap();
    fs::create_dir(copy.join("lib")).unwrap();
    assert_eq!(ask(&now), Some(false), "not checked out here");
}

/// `git add` of a folder with a repository of its own, as an AI may do.
#[test]
fn nor_with_a_repository_that_gitmodules_does_not_name() {
    let tmp = tempfile::tempdir().unwrap();
    let (_, copy, _) = project_with_a_copy(tmp.path());
    // From outside: in a copy git is told which folder is its own.
    git_ok(tmp.path(), &["clone", "-q", tmp.path().join("other").to_str().unwrap(), copy.join("lib").to_str().unwrap()]);
    git_ok(&copy, &["add", "lib"]);
    git_ok(&copy, &["commit", "-q", "-m", "lib"]);
    assert!(!copy.join(".gitmodules").exists());
    let now = git_ok(&copy, &["rev-parse", "HEAD"]);
    fs::write(copy.join("lib").join("a.txt"), "changed\n").unwrap();
    assert_eq!(undelivered(&copy, &now, Instant::now() + GIT_BUDGET), None);
}

#[test]
fn a_list_too_long_to_keep_is_still_a_yes() {
    let tmp = tempfile::tempdir().unwrap();
    let (_, copy, base) = project_with_a_copy(tmp.path());
    let name = "n".repeat(150);
    for i in 0..500 {
        fs::write(copy.join(format!("{name}{i}")), "").unwrap();
    }
    assert!(500 * name.len() > MAX_OUTPUT);
    assert_eq!(undelivered(&copy, &base, Instant::now() + GIT_BUDGET), Some(true));
}

/// What its page says comes from the card itself and from its branch.
#[test]
fn a_started_card_comes_whole_with_its_branch_and_nothing_is_written() {
    let tmp = tempfile::tempdir().unwrap();
    let repo = tmp.path().join("copy");
    fs::create_dir(&repo).unwrap();
    git_ok(&repo, &["init", "-q", "-b", "main"]);
    git_ok(&repo, &["commit", "-q", "--allow-empty", "-m", "first"]);
    let reviewed = git_ok(&repo, &["rev-parse", "HEAD"]);
    git_ok(&repo, &["commit", "-q", "--allow-empty", "-m", "second"]);
    let tip = git_ok(&repo, &["rev-parse", "HEAD"]);
    let approved = |id: &str, path: &Path| board_card(id, json!({"verifyStatus": "passed", "worktreePath": path, "knowledge": "long", "builder": {
        "vendor": "claude", "bypass": false, "startedAt": 5, "snapshots": [{"n": 1, "sha": reviewed, "at": 1}], "correctionTexts": ["long"],
        "review": {"snapshotN": 1, "provider": "codex", "status": "done", "verdict": "approve", "at": 2, "findings": [{"title": "Named", "body": "long"}]}}}));
    let config = tmp.path().join("config");
    let boards = KanbanStore::new(config.clone()).unwrap();
    let cards = json!([approved("a", &repo), approved("gone", &tmp.path().join("nowhere")), at_work(), board_card("todo", json!({}))]);
    write_board(&config, "w.json", &json!({"version": 8, "cards": cards}).to_string());
    let before = (picture(&config), picture(&repo));
    let out = serde_json::to_value(read(&boards, &config.join("projects/w"), "w")).unwrap();
    assert_eq!((picture(&config), picture(&repo)), before, "reading wrote to the disk");
    assert_eq!(out["cards"][0]["tip"], json!({"branchTip": tip, "commitsSinceReview": 1}));
    assert_eq!(out["cards"][1]["tip"], Value::Null, "no folder");
    assert_eq!(out["cards"][0]["whole"]["builder"]["review"]["findings"][0]["title"], "Named");
    assert_eq!(out["cards"][2]["whole"]["builder"]["sessionLost"], true);
    assert_eq!(out["cards"][3]["whole"], Value::Null, "not started");
    let all = out.to_string();
    assert!(!all.contains("long") && !all.contains("notes\":\"the"));
}
