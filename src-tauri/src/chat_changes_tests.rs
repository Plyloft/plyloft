use super::*;
use std::fs;
use std::path::PathBuf;
use DiffChangeKind::{Added, Modified, Removed};

/// Far ahead: whatever a test writes is from before it.
const BEGAN: i64 = 4_000_000_000;

/// Git at a time of its own, so nothing waits for a second to pass.
fn run(at: &Path, when: i64, args: &[&str]) -> String {
    let date = format!("{when} +0000");
    let out = crate::platform::git_command(at)
        .args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false"])
        .args(args)
        .env("GIT_COMMITTER_DATE", &date)
        .env("GIT_AUTHOR_DATE", &date)
        .output()
        .unwrap();
    assert!(out.status.success(), "{args:?} {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

fn put(at: &Path, name: &str, text: &str) {
    fs::create_dir_all(at.join(name).parent().unwrap()).unwrap();
    fs::write(at.join(name), text).unwrap();
}

fn commit(at: &Path, when: i64, subject: &str) {
    run(at, when, &["add", "-A"]);
    run(at, when, &["commit", "-qm", subject]);
}

/// A project with one commit, made before `began` (seconds).
fn project(began: i64) -> (tempfile::TempDir, PathBuf) {
    let tmp = tempfile::tempdir().unwrap();
    let at = tmp.path().join("notes app");
    fs::create_dir(&at).unwrap();
    run(&at, began - 100, &["init", "-q", "-b", "main"]);
    for name in ["a.txt", "b.txt", "src/c.txt"] {
        put(&at, name, "one\ntwo\n");
    }
    commit(&at, began - 100, "first");
    (tmp, at)
}

/// A chat that began just now: what the test writes is after it.
fn just_now() -> i64 {
    millis(SystemTime::now()) / 1000 - 5
}

fn seen(at: &Path, began: i64) -> Vec<(String, DiffChangeKind)> {
    read(at, began * 1000).unwrap().files.into_iter().map(|f| (f.path, f.kind)).collect()
}

fn said(all: &[(&str, DiffChangeKind)]) -> Vec<(String, DiffChangeKind)> {
    all.iter().map(|(p, k)| (p.to_string(), *k)).collect()
}

#[test]
fn what_was_changed_made_and_removed() {
    let began = just_now();
    let (_tmp, at) = project(began);
    assert_eq!(seen(&at, began), []);
    put(&at, "a.txt", "one\n2\n");
    put(&at, "perché.txt", "new\n");
    fs::remove_file(at.join("b.txt")).unwrap();
    put(&at, ".gitignore", "dist\n");
    put(&at, "dist/x.js", "built");
    put(&at, ".plyloft-worktrees/copy-1/y.txt", "another place");
    assert_eq!(seen(&at, began), said(&[(".gitignore", Added), ("a.txt", Modified), ("perché.txt", Added)]));
    assert_eq!(read(&at, began * 1000).unwrap().undated, ["b.txt"], "Git can't say when");
    put(&at, "a.txt", "one\ntwo\n");
    assert!(!seen(&at, began).iter().any(|(p, _)| p == "a.txt"), "put back as it was");
}

#[test]
fn a_change_from_before_the_chat_isnt_there() {
    let (_tmp, at) = project(BEGAN);
    put(&at, "a.txt", "older\n");
    fs::remove_file(at.join("src/c.txt")).unwrap();
    let changes = read(&at, BEGAN * 1000).unwrap();
    assert_eq!((changes.files, changes.count), (Vec::new(), 0));
    assert_eq!((changes.before, changes.undated), (vec!["a.txt".to_string()], vec!["src/c.txt".to_string()]));
    assert_eq!((changes.since, changes.whole), (BEGAN, true));
}

#[test]
fn a_list_that_leaves_files_out_says_so() {
    let (_tmp, at) = project(BEGAN);
    (0..=MAX_FILES).for_each(|n| put(&at, &format!("many/{n}.txt"), "x\n"));
    let early = read(&at, BEGAN * 1000).unwrap();
    assert_eq!((early.before.len(), early.count, early.whole), (MAX_FILES, 0, false));
    commit(&at, BEGAN + 5, "many");
    let late = read(&at, BEGAN * 1000).unwrap();
    assert_eq!((late.files.len(), late.count, late.whole), (MAX_FILES, MAX_FILES + 1, false));
}

/// The folder of a file that is gone changes with everything made in it.
#[test]
fn an_old_deletion_isnt_new_when_a_file_is_made_beside_it() {
    let began = just_now();
    let (_tmp, at) = project(began);
    fs::remove_file(at.join("src/c.txt")).unwrap();
    put(&at, "src/d.txt", "new\n");
    let changes = read(&at, began * 1000).unwrap();
    assert_eq!((changes.count, changes.files), (1, vec![Changed { path: "src/d.txt".into(), kind: Added }]));
    assert_eq!(changes.undated, ["src/c.txt"]);
    run(&at, began + 1, &["add", "-A"]);
    run(&at, began + 1, &["commit", "-qm", "gone"]);
    assert_eq!(seen(&at, began), said(&[("src/c.txt", Removed), ("src/d.txt", Added)]), "a commit made since says when");
    assert!(read(&at, began * 1000).unwrap().undated.is_empty());
}

/// More commits than one question to Git holds.
#[test]
fn every_commit_of_a_long_chat_counts() {
    let (_tmp, at) = project(BEGAN);
    put(&at, "a.txt", "early\n");
    commit(&at, BEGAN + 1, "early");
    for n in 0..COMMITS as i64 {
        run(&at, BEGAN + 2 + n, &["commit", "-q", "--allow-empty", "-m", "x"]);
    }
    assert_eq!(seen(&at, BEGAN), said(&[("a.txt", Modified)]));
}

#[test]
fn a_commit_made_here_counts_and_what_came_from_outside_doesnt() {
    let (tmp, at) = project(BEGAN);
    let other = tmp.path().join("other");
    run(tmp.path(), BEGAN - 90, &["clone", "-q", at.to_str().unwrap(), "other"]);
    put(&at, "from-a-teammate.txt", "x\n");
    commit(&at, BEGAN + 5, "theirs");
    run(&other, BEGAN + 10, &["pull", "-q", "--ff-only"]);
    assert_eq!(seen(&other, BEGAN), [], "a pull is nobody's work of now");
    put(&other, "a.txt", "one\nmine\n");
    commit(&other, BEGAN + 20, "mine");
    assert_eq!(seen(&other, BEGAN), said(&[("a.txt", Modified)]));
    assert_eq!(seen(&other, BEGAN + 30), [], "it was there when a later chat began");
}

#[test]
fn a_project_whose_first_commit_is_made_in_the_chat() {
    let tmp = tempfile::tempdir().unwrap();
    let at = tmp.path();
    assert_eq!(read(at, 0), None, "no Git");
    run(at, BEGAN, &["init", "-q", "-b", "main"]);
    put(at, "a.txt", "one\n");
    assert_eq!(seen(at, just_now()), said(&[("a.txt", Added)]), "no commit yet");
    commit(at, BEGAN + 10, "first");
    let changes = read(at, BEGAN * 1000).unwrap();
    assert_eq!(changes.files, [Changed { path: "a.txt".into(), kind: Added }]);
    assert!(matches!(read_file(at, &changes.base, "a.txt"), Some(FileChange::Lines { .. })));
}

#[test]
fn a_project_in_a_folder_of_a_larger_one_speaks_of_itself() {
    let (_tmp, at) = project(BEGAN);
    put(&at, "a.txt", "outside\n");
    put(&at, "src/c.txt", "one\n2\n");
    commit(&at, BEGAN + 5, "both");
    let src = at.join("src");
    // Settings of the person's own that change what Git prints.
    run(&at, BEGAN, &["config", "diff.relative", "true"]);
    run(&at, BEGAN, &["config", "log.showSignature", "true"]);
    let changes = read(&src, BEGAN * 1000).unwrap();
    assert_eq!(changes.files, [Changed { path: "c.txt".into(), kind: Modified }]);
    let Some(FileChange::Lines { file }) = read_file(&src, &changes.base, "c.txt") else { panic!() };
    assert_eq!((file.path.as_str(), file.hunks[0].body.as_str()), ("c.txt", " one\n-two\n+2\n"));
}

#[test]
fn the_change_of_one_file() {
    let (_tmp, at) = project(BEGAN);
    let base = run(&at, BEGAN, &["rev-parse", "HEAD"]);
    let one = |name: &str| read_file(&at, &base, name).unwrap();
    let lines = |name: &str| match one(name) {
        FileChange::Lines { file } => (file.kind, file.hunks[0].body.clone()),
        other => panic!("{name}: {other:?}"),
    };
    put(&at, "new [1].txt", "x\ny");
    assert_eq!(lines("new [1].txt"), (Added, "+x\n+y\n\\ No newline at end of file\n".into()));
    fs::remove_file(at.join("b.txt")).unwrap();
    assert_eq!(lines("b.txt"), (Removed, "-one\n-two\n".into()));
    assert_eq!(one("a.txt"), FileChange::Same);
    put(&at, "empty.txt", "");
    assert_eq!(one("empty.txt"), FileChange::Empty);
    for (name, bytes) in [("p.png", &b"\x89PNG\0\0"[..]), ("a.txt", b"a\0b")] {
        fs::write(at.join(name), bytes).unwrap();
        assert_eq!(one(name), FileChange::NotText, "{name}");
    }
    put(&at, "long.txt", &"x\n".repeat(MAX_LINES + 1));
    put(&at, "big.txt", &"x".repeat(MAX_FILE as usize + 1));
    assert_eq!((one("long.txt"), one("big.txt")), (FileChange::TooLarge, FileChange::TooLarge));
}

#[test]
fn a_file_that_may_hold_keys_is_named_and_never_read() {
    let (_tmp, at) = project(BEGAN);
    let base = run(&at, BEGAN, &["rev-parse", "HEAD"]);
    for name in [".env", "src/.env.local", "deploy.pem"] {
        put(&at, name, "KEY=private\n");
        assert_eq!(read_file(&at, &base, name), Some(FileChange::Secret), "{name}");
    }
    commit(&at, BEGAN + 5, "keys");
    assert_eq!(seen(&at, BEGAN), said(&[(".env", Added), ("deploy.pem", Added), ("src/.env.local", Added)]));
}

#[test]
fn it_reads_only_inside_and_only_a_commit() {
    let (_tmp, at) = project(BEGAN);
    let base = run(&at, BEGAN, &["rev-parse", "HEAD"]);
    for path in ["", "../a.txt", "/etc/hosts", "src/../../a.txt"] {
        assert_eq!(read_file(&at, &base, path), None, "{path}");
    }
    for base in ["", "HEAD", "--output=x", "main"] {
        assert_eq!(read_file(&at, base, "a.txt"), None, "{base}");
    }
}

/// Looking starts nothing the project names, and leaves the index as it is.
#[cfg(unix)]
#[test]
fn looking_changes_nothing_and_starts_nothing() {
    let began = just_now();
    let (tmp, at) = project(began);
    let ran = tmp.path().join("ran");
    let program = format!("touch '{}'; cat", ran.display());
    put(&at, ".gitattributes", "*.txt diff=odd\n");
    for key in ["diff.external", "diff.odd.textconv", "diff.odd.command", "core.fsmonitor"] {
        run(&at, began, &["config", key, &program]);
    }
    put(&at, "a.txt", "one\n2\n");
    let index = fs::read(at.join(".git/index")).unwrap();
    let changes = read(&at, began * 1000).unwrap();
    assert_eq!(changes.count, 2);
    assert!(matches!(read_file(&at, &changes.base, "a.txt"), Some(FileChange::Lines { .. })));
    assert!(!ran.exists());
    assert_eq!(fs::read(at.join(".git/index")).unwrap(), index);
}

#[test]
fn a_chat_opened_again_began_when_it_first_did() {
    let row = |id: &str, pty: Option<&str>, chat: Option<&str>, at: i64| -> SessionRow {
        serde_json::from_value(serde_json::json!({ "id": id, "ptyId": pty, "kind": "claude", "cwd": "/x", "cliSessionId": chat, "startedAt": at })).unwrap()
    };
    let rows = [row("1", None, Some("A"), 100), row("2", None, Some("B"), 50), row("3", Some("p"), Some("A"), 900), row("4", Some("q"), None, 950)];
    assert_eq!(began(&rows, "p", 900), 100);
    assert_eq!(began(&rows, "q", 950), 950, "its conversation isn't known");
    assert_eq!(began(&rows, "nobody", 7), 7);
}

/// Its link leads to another repository with the same history: a git that went
/// there would answer for that one.
#[test]
fn a_copy_whose_link_changed_says_nothing() {
    let tmp = tempfile::tempdir().unwrap();
    let project = tmp.path().join("p");
    fs::create_dir(&project).unwrap();
    run(&project, 1_000_000_000, &["init", "-q", "-b", "main"]);
    put(&project, "a.txt", "one\n");
    commit(&project, 1_000_000_000, "first");
    run(&project, 1_000_000_000, &["clone", "-q", ".", "../other"]);
    let copy = project.join(crate::worktrees::WORKTREES_DIR).join("copy-0000000a");
    run(&project, 1_000_000_000, &["worktree", "add", "-q", "-b", "plyloft/copy-a", copy.to_str().unwrap()]);
    let began = just_now();
    put(&copy, "new.txt", "x\n");
    assert_eq!(read(&copy, began * 1000).map(|c| c.count), Some(1));
    fs::write(copy.join(".git"), format!("gitdir: {}\n", tmp.path().join("other").join(".git").display())).unwrap();
    assert!(read(&copy, began * 1000).is_none());
}
