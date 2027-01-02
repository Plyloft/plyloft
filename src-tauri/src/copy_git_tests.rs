use super::*;
use std::fs;
use std::time::Duration;

pub(super) fn git(dir: &Path, args: &[&str]) {
    let mut all = vec!["-c", "user.email=t@example.com", "-c", "user.name=T"];
    all.extend(args);
    crate::git::run(dir, &all).unwrap();
}

/// A project with one card's copy, and another repository that isn't it.
pub(super) struct Fx {
    _tmp: tempfile::TempDir,
    pub(super) root: PathBuf,
    pub(super) repo: PathBuf,
    pub(super) copy: PathBuf,
    pub(super) git_dir: PathBuf,
}

pub(super) fn repository_at(dir: &Path) {
    fs::create_dir_all(dir).unwrap();
    // As somebody else would make it, wherever it is.
    for args in [&["init", "-q", "-b", "main"][..], &["-c", "user.email=t@example.com", "-c", "user.name=T", "commit", "-q", "--allow-empty", "-m", "first"]] {
        assert!(crate::platform::git_without_folder().arg("-C").arg(dir).args(args).status().unwrap().success());
    }
}

pub(super) fn copy_in(project: &Path, id: &str) -> PathBuf {
    let copy = project.join(crate::worktrees::WORKTREES_DIR).join(id);
    git(project, &["worktree", "add", "-q", "-b", &format!("plyloft/card-{id}"), copy.to_str().unwrap()]);
    copy
}

pub(super) fn fx() -> Fx {
    let tmp = tempfile::tempdir().unwrap();
    let root = canonicalize(tmp.path()).unwrap();
    let repo = root.join("p");
    repository_at(&repo);
    let copy = copy_in(&repo, "a");
    repository_at(&root.join("other"));
    let git_dir = repo.join(".git/worktrees/a");
    Fx { _tmp: tmp, root, repo, copy, git_dir }
}

fn says_changed(dir: &Path) {
    assert_eq!(at(dir), At::Changed, "{}", dir.display());
    let said = crate::git::capture(dir, &["status"]).unwrap_err();
    assert!(said.contains(CHANGED), "{said}");
}

/// Whether git in `dir` sees a setting only the other repository has.
fn other_is_read(f: &Fx, dir: &Path) -> bool {
    crate::git::run(&f.root.join("other"), &["config", "plyloft.mark", "other"]).unwrap();
    crate::git::capture(dir, &["config", "--get", "plyloft.mark"]).is_ok()
}

#[test]
fn a_copy_uses_the_projects_repository() {
    let f = fx();
    let At::Copy(own) = at(&f.copy) else { panic!("{:?}", at(&f.copy)) };
    assert_eq!(own.top, f.copy);
    assert_eq!(canonicalize(&own.git_dir).unwrap(), f.git_dir);
    assert_eq!(canonicalize(&own.common).unwrap(), f.repo.join(".git"));
    fs::write(f.copy.join("a.txt"), "a").unwrap();
    git(&f.copy, &["add", "a.txt"]);
    git(&f.copy, &["commit", "-q", "-m", "work"]);
    assert_eq!(crate::git::capture(&f.repo, &["log", "-1", "--format=%s", "plyloft/card-a"]).unwrap().trim(), "work");
    assert_eq!(crate::git::capture(&f.repo, &["log", "-1", "--format=%s", "main"]).unwrap().trim(), "first");
    // From a folder inside it, git still knows where it is.
    fs::create_dir(f.copy.join("web")).unwrap();
    assert_eq!(crate::git::capture(&f.copy.join("web"), &["rev-parse", "--show-prefix"]).unwrap().trim(), "web/");
    // Any other folder is left as it was.
    for dir in [&f.repo, &f.root, &f.root.join("other"), &f.repo.join(".plyloft-worktrees")] {
        assert_eq!(at(dir), At::Elsewhere, "{}", dir.display());
        let command = crate::platform::git_command(dir);
        assert!(!command.get_envs().any(|(k, _)| k == "GIT_DIR" || k == "GIT_COMMON_DIR"));
    }
}

#[test]
fn a_copys_git_is_always_its_projects() {
    let f = fx();
    let file = f.git_dir.join("commondir");
    let was = fs::read_to_string(&file).unwrap();
    fs::write(&file, f.root.join("other/.git").to_str().unwrap()).unwrap();
    assert!(!other_is_read(&f, &f.copy));
    says_changed(&f.copy);
    // Written another way, it is still the project's.
    fs::write(&file, f.repo.join(".git").to_str().unwrap()).unwrap();
    assert!(matches!(at(&f.copy), At::Copy(_)));
    fs::write(&file, was).unwrap();
    assert!(crate::git::run(&f.copy, &["status"]).is_ok());
    fs::remove_file(&file).unwrap();
    says_changed(&f.copy);
}

/// Git goes by what it was told, not by the file.
#[test]
fn what_git_was_told_holds() {
    let f = fx();
    crate::git::run(&f.root.join("other"), &["config", "plyloft.mark", "other"]).unwrap();
    let mut command = crate::platform::git_command(&f.copy);
    command.args(["config", "--get", "plyloft.mark"]);
    fs::write(f.git_dir.join("commondir"), f.root.join("other/.git").to_str().unwrap()).unwrap();
    assert!(command.output().unwrap().stdout.is_empty());
}

#[test]
fn another_git_folder_isnt_the_copys() {
    let f = fx();
    let link = f.copy.join(".git");
    let was = fs::read_to_string(&link).unwrap();
    // Another repository, one of its worktrees, and the project itself.
    let theirs = f.root.join("other");
    git(&theirs, &["worktree", "add", "-q", "-b", "x", "../w"]);
    for to in [theirs.join(".git"), theirs.join(".git/worktrees/w"), f.repo.join(".git")] {
        fs::write(&link, format!("gitdir: {}\n", to.display())).unwrap();
        assert!(!other_is_read(&f, &f.copy));
        says_changed(&f.copy);
    }
    fs::remove_file(&link).unwrap();
    repository_at(&f.copy);
    says_changed(&f.copy);
    fs::rename(&link, f.root.join("aside")).unwrap();
    fs::write(&link, was).unwrap();
    assert!(matches!(at(&f.copy), At::Copy(_)));
    // The folder itself replaced by another one with the same name.
    fs::rename(&f.git_dir, f.root.join("old")).unwrap();
    repository_at(&f.root.join("new"));
    fs::rename(f.root.join("new/.git"), &f.git_dir).unwrap();
    says_changed(&f.copy);
}

#[test]
fn a_repository_inside_the_copy_isnt_the_projects() {
    let f = fx();
    let web = f.copy.join("web");
    repository_at(&web);
    let top = crate::git::capture(&web, &["rev-parse", "--show-toplevel"]).unwrap();
    assert_eq!(canonicalize(top.trim()).unwrap(), f.copy);
    // Nor when the copy lost its own link and git would look above it.
    fs::remove_file(f.copy.join(".git")).unwrap();
    says_changed(&web);
    says_changed(&f.copy);
}

#[cfg(unix)]
#[test]
fn a_copys_git_folder_holds_only_its_own_files() {
    use std::os::unix::fs::symlink;
    let f = fx();
    let outside = f.root.join("outside.txt");
    fs::write(&outside, "kept").unwrap();
    let branch = f.repo.join(".git/logs/refs/heads/plyloft/card-a");
    let refs = f.repo.join(".git/refs/heads/plyloft/card-a");
    for at in [f.git_dir.join("logs/HEAD"), f.git_dir.join("COMMIT_EDITMSG"), f.git_dir.join("index"), branch, refs] {
        let aside = f.root.join("aside");
        let had = fs::rename(&at, &aside).is_ok();
        symlink(&outside, &at).unwrap();
        says_changed(&f.copy);
        assert!(crate::git::run(&f.copy, &["-c", "user.email=t@example.com", "-c", "user.name=T", "commit", "-q", "--allow-empty", "-m", "x"]).is_err());
        assert_eq!(fs::read_to_string(&outside).unwrap(), "kept", "{}", at.display());
        fs::remove_file(&at).unwrap();
        if had {
            fs::rename(&aside, &at).unwrap();
        }
        assert!(crate::git::run(&f.copy, &["status"]).is_ok());
    }
    // The whole folder behind a link.
    fs::rename(&f.git_dir, f.root.join("moved")).unwrap();
    symlink(f.root.join("moved"), &f.git_dir).unwrap();
    says_changed(&f.copy);
}

#[cfg(unix)]
#[test]
fn a_copy_reached_through_a_link_is_still_a_copy() {
    let f = fx();
    let way = f.root.join("way");
    std::os::unix::fs::symlink(&f.copy, &way).unwrap();
    assert!(matches!(at(&way), At::Copy(_)));
    fs::write(f.git_dir.join("commondir"), f.root.join("other/.git").to_str().unwrap()).unwrap();
    says_changed(&way);
}

#[test]
fn projects_of_every_shape_keep_working() {
    let f = fx();
    // A folder inside the repository is the project.
    let inner = f.repo.join("apps/web");
    fs::create_dir_all(&inner).unwrap();
    // The project is itself a linked worktree.
    git(&f.repo, &["worktree", "add", "-q", "-b", "side", "../side"]);
    // The project is a submodule.
    let sub = f.root.join("super");
    repository_at(&sub);
    git(&sub, &["-c", "protocol.file.allow=always", "submodule", "add", "-q", f.root.join("other").to_str().unwrap(), "mod"]);
    // Someone works on a copy as a project of its own.
    for (project, id) in [(&inner, "b"), (&f.root.join("side"), "c"), (&sub.join("mod"), "d"), (&f.copy, "e")] {
        let copy = copy_in(project, id);
        assert!(matches!(at(&copy), At::Copy(_)), "{}: {:?}", project.display(), at(&copy));
        git(&copy, &["commit", "-q", "--allow-empty", "-m", "work"]);
        assert_eq!(crate::git::capture(project, &["log", "-1", "--format=%s", &format!("plyloft/card-{id}")]).unwrap().trim(), "work");
    }
    // The outer copy's change reaches the one inside it.
    fs::write(f.git_dir.join("commondir"), f.root.join("other/.git").to_str().unwrap()).unwrap();
    says_changed(&f.copy.join(".plyloft-worktrees/e"));
}

#[test]
fn older_copies_and_relative_links_keep_working() {
    let f = fx();
    let old = f.repo.join(".atelier-worktrees/x");
    git(&f.repo, &["worktree", "add", "-q", "-b", "atelier/card-x", old.to_str().unwrap()]);
    assert!(matches!(at(&old), At::Copy(_)));
    fs::write(f.copy.join(".git"), "gitdir: ../../.git/worktrees/a\n").unwrap();
    assert!(matches!(at(&f.copy), At::Copy(_)), "{:?}", at(&f.copy));
    assert!(crate::git::run(&f.copy, &["status"]).is_ok());
}

/// A copy whose project moved is linked to where it was: git isn't left to
/// follow that, and the link is written again.
#[test]
fn a_moved_projects_copy_is_linked_again() {
    let f = fx();
    let moved = f.root.join("moved");
    fs::rename(&f.repo, &moved).unwrap();
    let copy = moved.join(".plyloft-worktrees/a");
    says_changed(&copy);
    restore::restore(&copy).unwrap();
    assert!(matches!(at(&copy), At::Copy(_)));
    assert!(crate::git::run(&copy, &["status"]).is_ok());
}

/// One press for every copy of a renamed project, and git keeps them.
#[test]
fn a_renamed_projects_copies_are_linked_again_together() {
    let f = fx();
    for id in ["b", "c", "d"] {
        copy_in(&f.repo, id);
    }
    let old = f.repo.join(".atelier-worktrees/e");
    git(&f.repo, &["worktree", "add", "-q", "-b", "atelier/card-e", old.to_str().unwrap()]);
    let renamed = f.root.join("renamed");
    fs::rename(&f.repo, &renamed).unwrap();
    let copy = |id: &str| renamed.join(".plyloft-worktrees").join(id);
    // One that changed in another way stays as it is, and one Plyloft can't
    // restore isn't counted.
    fs::write(copy("c").join(".git"), format!("gitdir: {}\n", f.root.join("other/.git").display())).unwrap();
    fs::remove_dir_all(renamed.join(".git/worktrees/d")).unwrap();
    assert_eq!(restore::restore(&copy("a")), Ok(3));
    for there in [copy("a"), copy("b"), renamed.join(".atelier-worktrees/e")] {
        assert!(matches!(at(&there), At::Copy(_)), "{}", there.display());
    }
    assert_eq!((at(&copy("c")), at(&copy("d"))), (At::Changed, At::Changed));
    // Git forgets a copy recorded where nothing is.
    git(&renamed, &["worktree", "prune"]);
    assert!(crate::git::run(&copy("a"), &["status"]).is_ok() && crate::git::run(&copy("b"), &["status"]).is_ok());
    // A link that changed alone is one.
    assert_eq!(restore::restore(&copy("c")), Err("The project no longer has the Git data of this copy, so its link can't be restored. The files in the copy are untouched.".into()));
}

/// A copy waiting for Restore the link keeps what git has of it, whatever
/// Plyloft makes or removes meanwhile.
#[test]
fn what_git_has_of_a_copy_stays_until_its_link_is_restored() {
    let _env = crate::shell_env::lock_for_test();
    crate::shell_env::init();
    let f = fx();
    fs::write(f.copy.join("a.txt"), "work").unwrap();
    git(&f.copy, &["add", "a.txt"]);
    let renamed = f.root.join("renamed");
    fs::rename(&f.repo, &renamed).unwrap();
    let (all, z) = (renamed.join(".git/worktrees"), copy_in(&renamed, "z"));
    let (theirs, kept) = (all.join("a"), f.root.join("kept"));
    let mut lost = Vec::new();
    let mut after = |what: &str| {
        if theirs.is_dir() {
            return;
        }
        lost.push(what.to_string());
        fs::create_dir_all(&all).unwrap();
        for file in fs::read_dir(&kept).unwrap().flatten().filter(|e| e.path().is_file()) {
            let _ = fs::create_dir(&theirs);
            fs::copy(file.path(), theirs.join(file.file_name())).unwrap();
        }
    };
    fs::create_dir(&kept).unwrap();
    for file in fs::read_dir(&theirs).unwrap().flatten().filter(|e| e.path().is_file()) {
        fs::copy(file.path(), kept.join(file.file_name())).unwrap();
    }
    use crate::worktrees as w;
    let branch = Some("plyloft/card-z");
    let entry = w::prune_worktree_at(&renamed, &z, &[]).unwrap().unwrap();
    after("a copy to the trash");
    assert!(!all.join("z").exists(), "git forgets the one that went");
    w::restore_card_copy_from_trash(&renamed, "z", &entry, "plyloft/card-z").unwrap();
    after("a copy back from the trash");
    assert!(matches!(at(&z), At::Copy(_)));
    for how in 0..3 {
        fs::remove_dir_all(&z).unwrap();
        match how {
            0 => assert!(w::reattach_card_branch(&renamed, "z", None, branch).is_some()),
            1 => assert!(w::remake_for_pr_card(&renamed, "z", "Z", branch, None).unwrap().1),
            _ => assert!(w::remove_card_worktree_at(&renamed, &z, branch, None, w::Disposal::Forced, &[]).unwrap().folder_removed),
        }
        after(["a branch checked out again", "a pull request's copy", "a card deleted"][how]);
    }
    assert!(!all.join("z").exists());
    // The branch of a copy that is there is never given to another.
    assert!(w::reattach_card_branch(&renamed, "y", None, Some("plyloft/card-a")).is_none());
    after("its own branch asked for");
    crate::ship::release_pr::discard_local(&renamed, "plyloft/release-v1.0.0");
    after("a release's leftovers");
    let head = crate::git::capture(&renamed, &["rev-parse", "HEAD"]).unwrap();
    let reads = f.root.join("reads");
    drop(crate::pinned_read::DetachedReadWorktree::create(&renamed, reads.join("one"), reads.clone(), head.trim()).unwrap());
    after("a review's reading");
    drop(crate::pinned_read::DetachedReadWorktree::create_plain(&renamed, reads.join("two"), reads.clone(), head.trim()).unwrap());
    after("a plain reading");
    assert_eq!(lost, Vec::<String>::new());
    assert_eq!(fs::read_dir(&all).unwrap().count(), 1, "nothing else is left");
    let copy = renamed.join(".plyloft-worktrees/a");
    restore::restore(&copy).unwrap();
    assert!(crate::git::capture(&copy, &["status", "--porcelain"]).unwrap().contains("A  a.txt"), "with what was staged");
}

/// A start never makes a second copy beside the card's own: it says what
/// keeps that one from being used.
#[test]
fn a_card_whose_copy_waits_says_why_it_doesnt_start() {
    use crate::worktrees as w;
    let f = fx();
    let start = |project: &Path| w::ensure_for_card(project, "z", "Z", "main");
    let made = start(&f.repo).unwrap();
    let (z, branch) = (made.worktree_path, made.branch_name);
    let named = z.with_file_name("other");
    fs::rename(&z, &named).unwrap();
    let said = start(&f.repo).unwrap_err();
    assert!(said.contains("“other”") && said.contains("back to “z”") && said.contains(&branch), "{said}");
    // Whatever the card is called by now.
    assert_eq!(w::ensure_for_card(&f.repo, "z", "New title", "main").unwrap_err(), said);
    assert_eq!(w::ensure_for_pr_card(&f.repo, "z", "Z", "main").unwrap_err(), said);
    fs::rename(&named, &z).unwrap();
    assert!(!start(&f.repo).unwrap().created, "its own again");
    // On the branch, under a name of its own.
    let y = f.repo.join(".plyloft-worktrees/y");
    git(&f.repo, &["worktree", "add", "-q", "-b", "plyloft/card-q-q", y.to_str().unwrap()]);
    let said = w::ensure_for_card(&f.repo, "q", "Q", "main").unwrap_err();
    assert!(said.contains("“y”") && said.contains("plyloft/card-q-q") && !said.contains("back to"), "{said}");
    // The project renamed: the button.
    let renamed = f.root.join("renamed");
    fs::rename(&f.repo, &renamed).unwrap();
    let said = start(&renamed).unwrap_err();
    assert!(said.starts_with(LINK_PREFIX) && said.ends_with(NOT_STARTED), "{said}");
    restore::restore(&renamed.join(".plyloft-worktrees/z")).unwrap();
    assert!(!start(&renamed).unwrap().created);
}

/// What git kept of a folder that is gone stops no new copy.
#[test]
fn a_copy_is_made_where_one_was_deleted_by_hand() {
    use crate::worktrees as w;
    let f = fx();
    let roots = f.repo.join(".plyloft-worktrees");
    for dir in ["c", "p", "v-b"] {
        git(&f.repo, &["worktree", "add", "-q", "--detach", roots.join(dir).to_str().unwrap()]);
        fs::remove_dir_all(roots.join(dir)).unwrap();
    }
    assert!(w::ensure_for_card(&f.repo, "c", "C", "main").unwrap().created);
    assert!(w::ensure_for_pr_card(&f.repo, "p", "P", "main").unwrap().created);
    assert!(w::ensure_variant_for_card(&f.repo, "v", "plyloft/card-v-v", "main").unwrap().created);
}

/// Git's own cleanup, which can follow any commit or fetch, leaves the records
/// of copies alone too, however old; the setting is given, never written.
#[test]
fn gits_own_cleanup_keeps_what_it_has_of_the_copies() {
    let f = fx();
    let renamed = f.root.join("renamed");
    fs::rename(&f.repo, &renamed).unwrap();
    let record = renamed.join(".git/worktrees/a");
    let year = std::time::Duration::from_secs(365 * 24 * 3600);
    fs::File::options().write(true).open(record.join("index")).unwrap().set_modified(std::time::SystemTime::now() - year).unwrap();
    let config = fs::read_to_string(renamed.join(".git/config")).unwrap();
    crate::git::run(&renamed, &["gc", "-q"]).unwrap();
    assert!(record.is_dir());
    let copy = copy_in(&renamed, "b");
    crate::git::run(&copy, &["gc", "-q"]).unwrap();
    assert!(record.is_dir(), "from another copy");
    assert_eq!(fs::read_to_string(renamed.join(".git/config")).unwrap(), config);
}

/// By name: only the folder that went, never one git holds, one another copy
/// uses, or a record that names another place.
#[test]
fn git_forgets_only_the_worktree_that_went() {
    let f = fx();
    let (all, b) = (f.repo.join(".git/worktrees"), copy_in(&f.repo, "b"));
    let gone = f.root.join("gone");
    let forget = |name: &str| {
        forget::folder(&f.repo, &f.repo.join(".plyloft-worktrees").join(name));
        forget::branch(&f.repo, &format!("plyloft/card-{name}"));
    };
    forget("a");
    assert!(all.join("a").is_dir(), "its folder is there");
    fs::rename(&f.copy, &gone).unwrap();
    fs::write(all.join("a/locked"), "").unwrap();
    forget("a");
    assert!(all.join("a").is_dir(), "git holds it");
    fs::remove_file(all.join("a/locked")).unwrap();
    forget::record(&all.join("a"), &b.join(".git"));
    let moved = f.repo.join(".plyloft-worktrees/moved");
    fs::rename(&gone, &moved).unwrap();
    forget("a");
    assert!(all.join("a").is_dir(), "a copy under another name uses it");
    fs::rename(&moved, &gone).unwrap();
    forget("a");
    assert!(!all.join("a").exists() && all.join("b").is_dir());
}

/// Git's own tidying takes every record whose folder it can't find; Plyloft
/// has one forgotten by name (`forget.rs`).
#[test]
fn plyloft_never_has_git_tidy_all_worktrees() {
    let all: Vec<_> = code().into_iter().filter(|(_, code)| code.contains("\"prune\"")).map(|(name, _)| name).collect();
    assert_eq!(all, Vec::<String>::new());
}

/// Git gets the folder that was checked, resolved.
#[cfg(unix)]
#[test]
fn git_is_given_the_folder_that_was_checked() {
    use std::os::unix::fs::symlink;
    let f = fx();
    let other = f.root.join("other");
    git(&other, &["worktree", "add", "-q", "-b", "a", "../w/a"]);
    crate::git::run(&other, &["config", "plyloft.mark", "other"]).unwrap();
    let way = f.copy.join("way");
    fs::write(f.copy.join(".git"), format!("gitdir: {}\n", way.join("worktrees/a").display())).unwrap();
    let away = f.root.join("away");
    for forgotten in [false, true] {
        symlink(f.repo.join(".git"), &way).unwrap();
        if forgotten {
            fs::rename(&f.git_dir, &away).unwrap();
        }
        let mut mark = crate::platform::git_command(&f.copy);
        mark.args(["config", "--get", "plyloft.mark"]);
        fs::remove_file(&way).unwrap();
        symlink(other.join(".git"), &way).unwrap();
        assert!(mark.output().unwrap().stdout.is_empty(), "forgotten: {forgotten}");
        fs::remove_file(&way).unwrap();
    }
}

/// Whatever is there at that instant, git is told where to go, or refused:
/// it never finds its own way from a copy.
#[test]
fn git_in_a_copy_is_always_told_or_refused() {
    let f = fx();
    let told = |dir: &Path| crate::platform::git_command(dir).get_envs().any(|(k, v)| k == "GIT_DIR" && v.is_some());
    assert!(told(&f.copy));
    // Its git folder isn't there for a moment, and comes back as another's.
    let away = f.root.join("away");
    fs::rename(&f.git_dir, &away).unwrap();
    let mut status = crate::platform::git_command(&f.copy);
    status.args(["config", "--get", "plyloft.mark"]);
    let said = crate::git::capture(&f.copy, &["status"]).unwrap_err();
    assert!(said.contains("not a git repository") && !said.contains(CHANGED), "git's own words: {said}");
    assert!(crate::git::commit(&f.copy, &["--allow-empty", "-m", "x"]).is_err());
    fs::rename(&away, &f.git_dir).unwrap();
    let other = f.root.join("other");
    crate::git::run(&other, &["config", "plyloft.mark", "other"]).unwrap();
    fs::write(f.git_dir.join("commondir"), other.join(".git").to_str().unwrap()).unwrap();
    assert!(!status.output().unwrap().status.success(), "the other repository isn't read");
    fs::write(f.git_dir.join("commondir"), "../..\n").unwrap();
    // The last copy gone, git removes the folder of them all.
    fs::rename(f.repo.join(".git/worktrees"), &away).unwrap();
    assert!(told(&f.copy));
    assert!(!crate::git::capture(&f.copy, &["status"]).unwrap_err().contains(CHANGED));
    fs::rename(&away, f.repo.join(".git/worktrees")).unwrap();
    // The link itself, or the whole copy.
    fs::rename(f.copy.join(".git"), &away).unwrap();
    says_changed(&f.copy);
    assert!(may_start(&f.copy).is_err());
    fs::rename(&away, f.copy.join(".git")).unwrap();
    assert!(told(&f.repo.join(".plyloft-worktrees/gone")));
    assert!(!told(&f.repo), "a person's own checkout is left as it is");
}

/// An entry that goes while it is looked at is no change: git makes and
/// removes files there all the time.
#[test]
fn files_that_come_and_go_change_nothing() {
    let f = fx();
    let stop = std::sync::atomic::AtomicBool::new(false);
    std::thread::scope(|scope| {
        scope.spawn(|| {
            let dir = f.git_dir.join("rebase-merge");
            while !stop.load(std::sync::atomic::Ordering::Relaxed) {
                let _ = fs::create_dir(&dir);
                let _ = fs::write(dir.join("done"), "x");
                let _ = fs::remove_dir_all(&dir);
            }
        });
        let changed = (0..4000).filter(|_| at(&f.copy) == At::Changed).count();
        stop.store(true, std::sync::atomic::Ordering::Relaxed);
        assert_eq!(changed, 0);
    });
}

/// Windows denies a file that is being deleted until it is gone: that is
/// waited for, a little. What stays denied is no copy of the project's.
#[cfg(unix)]
#[test]
fn a_file_denied_for_a_moment_changes_nothing() {
    use std::os::unix::fs::PermissionsExt;
    let set = |path: &Path, mode| fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
    let f = fx();
    let (dir, own) = (f.git_dir.join("rebase-merge"), f.git_dir.join("config.worktree"));
    fs::create_dir(&dir).unwrap();
    fs::write(&own, "[core]\n\tsparseCheckout = true\n").unwrap();
    for path in [&dir, &own] {
        set(path, 0o000);
        let from = std::time::Instant::now();
        assert_eq!(at(&f.copy), At::Changed, "denied for good");
        assert!(from.elapsed() < Duration::from_millis(500));
        std::thread::scope(|scope| {
            scope.spawn(|| {
                std::thread::sleep(Duration::from_millis(5));
                if path.is_dir() {
                    set(path, 0o755);
                }
                let _ = fs::remove_dir(path).or_else(|_| fs::remove_file(path));
            });
            assert!(matches!(at(&f.copy), At::Copy(_)), "{}", path.display());
        });
    }
}

/// The window's thread never waits for it.
#[cfg(unix)]
#[test]
fn the_windows_own_thread_never_waits_for_a_file() {
    use std::os::unix::fs::PermissionsExt;
    let f = fx();
    let own = f.git_dir.join("config.worktree");
    fs::write(&own, "").unwrap();
    fs::set_permissions(&own, fs::Permissions::from_mode(0o000)).unwrap();
    let copy = f.copy.clone();
    let looked = move || {
        let from = std::time::Instant::now();
        (at(&copy) == At::Changed, from.elapsed())
    };
    let (changed, took) = std::thread::Builder::new().name("main".into()).spawn(looked).unwrap().join().unwrap();
    assert!(changed && took < Duration::from_millis(15), "{took:?}");
}

#[test]
fn a_copy_is_known_by_its_place() {
    let sep = |s: &str| if cfg!(windows) { format!("C:{}", s.replace('/', "\\")) } else { s.to_string() };
    let of = |s: &str| copy_of(Path::new(&sep(s)));
    let is = |p: &str, t: &str| Some((PathBuf::from(sep(p)), PathBuf::from(sep(t))));
    assert_eq!(of("/p/.plyloft-worktrees/a/src/x"), is("/p", "/p/.plyloft-worktrees/a"));
    assert_eq!(of("/p/.Plyloft-Worktrees/a"), is("/p", "/p/.Plyloft-Worktrees/a"));
    assert_eq!(of("/p/.atelier-worktrees/.trash/a-1/x"), is("/p", "/p/.atelier-worktrees/.trash/a-1"));
    assert_eq!(of("/p/.plyloft-worktrees/a/.plyloft-worktrees/b"), is("/p/.plyloft-worktrees/a", "/p/.plyloft-worktrees/a/.plyloft-worktrees/b"));
    for none in ["/p", "/p/.plyloft-worktrees", "/p/.plyloft-worktrees/.trash", "/p/.plyloft-worktrees/.cargo-target/debug"] {
        assert_eq!(of(none), None, "{none}");
    }
}

#[cfg(windows)]
#[test]
fn a_windows_link_is_read_in_every_form() {
    let f = fx();
    let slashes = f.git_dir.to_str().unwrap().replace('\\', "/");
    for to in [slashes, f.git_dir.to_str().unwrap().to_string()] {
        fs::write(f.copy.join(".git"), format!("gitdir: {to}\r\n")).unwrap();
        assert!(matches!(at(&f.copy), At::Copy(_)), "{to}");
        assert!(crate::git::run(&f.copy, &["status"]).is_ok());
    }
    let verbatim = PathBuf::from(format!(r"\\?\{}", f.copy.display()));
    assert!(matches!(at(&verbatim), At::Copy(_)));
}

fn head(f: &Fx, text: &str) {
    fs::write(f.git_dir.join("HEAD"), format!("{text}\n")).unwrap();
}

fn tip(f: &Fx, branch: &str) -> String {
    crate::git::capture(&f.repo, &["rev-parse", &format!("refs/heads/{branch}")]).unwrap()
}

#[test]
fn plyloft_commits_only_on_the_copys_own_branch() {
    let f = fx();
    let main = tip(&f, "main");
    git(&f.repo, &["branch", "plyloft/card-zz-other"]);
    fs::write(f.copy.join("a.txt"), "a").unwrap();
    let commit = || crate::worktrees::commit_pending_in_worktree(&f.copy, "work");
    let sha = main.trim().to_string();
    for (at, named) in [("ref: refs/heads/main", "main"), ("ref: refs/heads/plyloft/card-zz-other", "plyloft/card-zz-other"), (sha.as_str(), "")] {
        head(&f, at);
        let why = commit().unwrap_err();
        assert!(why.contains("Switch it back to plyloft/card-a,"), "{why}");
        assert!(why.starts_with(args::NOT_ITS_BRANCH) && why.contains(named) && why.ends_with(args::NOT_ITS_BRANCH_END), "{why}");
        assert!(crate::copies::save_changes(&f.copy, "work").unwrap_err().starts_with(args::NOT_ITS_BRANCH));
        assert!(crate::git::commit(&f.copy, &["--allow-empty", "-m", "x"]).unwrap_err().text().starts_with(args::NOT_ITS_BRANCH));
        for args in [&["merge", "--ff-only", "plyloft/card-a"][..], &["reset", "--keep", "plyloft/card-a"], &["update-ref", "HEAD", "plyloft/card-a"]] {
            assert!(crate::git::run(&f.copy, args).unwrap_err().starts_with(args::NOT_ITS_BRANCH));
        }
        assert!(crate::git::run(&f.copy, &["status"]).is_ok(), "reading goes on");
    }
    // Its own branch, that itself leads to another one.
    head(&f, "ref: refs/heads/plyloft/card-a");
    let own = f.repo.join(".git/refs/heads/plyloft/card-a");
    let was = fs::read_to_string(&own).unwrap();
    fs::write(&own, "ref: refs/heads/main\n").unwrap();
    assert!(commit().unwrap_err().contains("it is on main"));
    fs::write(&own, was).unwrap();
    commit().unwrap();
    assert_eq!(tip(&f, "main"), main);
    assert_ne!(tip(&f, "plyloft/card-a"), main);
}

/// What git is given instead of a repository names no place there can be, is
/// short enough for Git for Windows, and every command is refused with it.
#[test]
fn a_refused_git_finds_nothing_whatever_is_there() {
    let f = fx();
    for why in [CHANGED, args::WRONG_BRANCH] {
        let mut refused = crate::platform::git_command(&f.copy);
        refuse(&mut refused, why);
        let given = refused.get_envs().find(|(k, _)| *k == "GIT_DIR").unwrap().1.unwrap().to_os_string();
        // `PATH_MAX - 40` there.
        assert!(given.len() < 200, "{given:?}");
        // Somebody makes a repository of that name where git runs.
        let there = f.copy.join(why);
        if fs::create_dir(&there).is_ok() {
            repository_at(&there.join("r"));
            for file in fs::read_dir(there.join("r/.git")).unwrap().flatten() {
                fs::rename(file.path(), there.join(file.file_name())).unwrap();
            }
        }
        for args in [
            &["status"][..], &["log"], &["rev-parse", "--git-dir"], &["add", "-A"], &["commit", "--allow-empty", "-m", "x"], &["merge", "main"], &["reset", "--hard"],
            &["update-ref", "HEAD", "main"], &["branch", "x"], &["checkout", "main"], &["fetch"], &["push"], &["stash"], &["worktree", "list"], &["config", "--local", "a.b", "c"], &["init"],
        ] {
            let mut git = crate::platform::git_command(&f.copy);
            refuse(&mut git, why);
            let out = git.args(args).output().unwrap();
            let words = String::from_utf8_lossy(&out.stderr).into_owned();
            assert!(!out.status.success(), "{why}: {args:?}");
            assert!(["init", "config"].contains(&args[0]) || words.contains(why), "{args:?}: {words}");
        }
        fs::remove_dir_all(&there).unwrap_or_default();
    }
}

/// The sentence is made for the person, and can be longer than git takes.
/// As Git for Windows 2.55 says it, for a new copy and one that is there.
#[test]
fn a_project_path_too_long_for_git_is_said_in_words() {
    let f = fx();
    let object = "65c68daa7d7995afd63e6c2163ef02e67e418463: Filename too long\n";
    for said_by_git in [
        "fatal: '$GIT_DIR' too big\n".to_string(),
        "Preparing worktree (new branch 'plyloft/card-a')\nfatal: '$GIT_DIR' too big\n".to_string(),
        format!("error: unable to open loose object {object}error: unable to open loose object {object}fatal: invalid reference: HEAD\r\n"),
        format!("error: unable to open loose object {object}fatal: bad object HEAD\n"),
        "error: unable to write file C:/p/.git/objects/2e/65efe2: Filename too long\r\nfatal: adding files failed\n".to_string(),
    ] {
        for dir in [&f.repo, &f.copy] {
            assert_eq!(said(dir, &said_by_git).as_deref(), Some(args::TOO_LONG), "{said_by_git}");
        }
    }
    // A file's own name, or git's other words.
    assert_eq!(said(&f.copy, "error: unable to create file docs/a.md: Filename too long\n"), None);
    assert_eq!(said(&f.copy, "fatal: bad object HEAD\n"), None);
}

#[test]
fn a_long_branch_name_is_said_whole() {
    let f = fx();
    let long = format!("plyloft/card-zz-{}", "long-".repeat(35));
    git(&f.repo, &["branch", &long]);
    head(&f, &format!("ref: refs/heads/{long}"));
    let why = crate::git::run(&f.copy, &["reset", "--keep", "plyloft/card-a"]).unwrap_err();
    assert!(why.contains(&long) && why.ends_with("Switch it back to plyloft/card-a, then try again."), "{why}");
    // Switched back between the two: it says what happened all the same.
    head(&f, "ref: refs/heads/plyloft/card-a");
    assert_eq!(said(&f.copy, &format!("fatal: not a git repository: '{}'", args::WRONG_BRANCH)).unwrap(), args::WRONG_BRANCH);
}

#[test]
fn a_branch_is_known_to_be_the_copys_by_its_short_id() {
    for (folder, branch) in [
        ("card-moxaq5lv-0", "plyloft/card-moxaq5lv-fix-it"),
        ("card-moxaq5lv-0-b", "plyloft/card-moxaq5lv-fix-it-b"),
        ("card-moxaq5lv-0", "atelier/card-cardmoxa-fix-it"),
        ("gh-issue-12", "plyloft/card-issue12-t"),
        ("gh-issue-12", "atelier/card-ghissue1-t"),
        ("copy-ab12cd34", "plyloft/copy-ab12cd34-idea"),
    ] {
        assert!(args::made_for(folder, branch, |_| Vec::new()), "{folder} {branch}");
    }
    for (folder, branch) in [
        ("card-moxaq5lv-0", "main"),
        // Another copy's, unless the list of copies gave it to this card.
        ("card-moxaq5lv-0", "plyloft/copy-ab12cd34-idea"),
        ("card-moxaq5lv-0", "plyloft/card-moxaq5lw-fix-it"),
        ("card-moxaq5lv-0", "plyloft/release-v1.0.0"),
        ("gh-issue-1", "plyloft/card-issue12-t"),
        ("copy-ab12cd34", "plyloft/copy-ab12cd35-idea"),
        ("copy-ab12cd34", "plyloft/card-ab12cd34-idea"),
    ] {
        assert!(!args::made_for(folder, branch, |_| Vec::new()), "{folder} {branch}");
    }
    let given = |id: &str| if id == "card-moxaq5lv-0" { vec!["plyloft/copy-ab12cd34-idea".to_string()] } else { Vec::new() };
    assert!(args::made_for("card-moxaq5lv-0", "plyloft/copy-ab12cd34-idea", given));
    assert!(!args::made_for("card-moxaq5lv-0", "plyloft/copy-zzzzzzzz-other", given));
}

/// A repository of its own in the copy, with settings that must stay unused
/// and a file they are for.
fn inner(f: &Fx, name: &str) -> (PathBuf, PathBuf) {
    let (web, ran) = (f.copy.join(name), f.root.join("ran"));
    repository_at(&web);
    let own = |args: &[&str]| assert!(crate::platform::git_without_folder().arg("-C").arg(&web).args(args).status().unwrap().success(), "{args:?}");
    fs::write(web.join(".gitattributes"), "* filter=x\n").unwrap();
    fs::write(web.join("f.txt"), "one\n").unwrap();
    own(&["add", "-A"]);
    own(&["-c", "user.email=t@example.com", "-c", "user.name=T", "commit", "-q", "-m", "inner"]);
    let trace = format!("echo x >> '{}'; cat", ran.to_string_lossy().replace('\\', "/"));
    own(&["config", "filter.x.clean", &trace]);
    own(&["config", "core.fsmonitor", &format!("{trace} #")]);
    fs::write(web.join("f.txt"), "two\n").unwrap();
    (web, ran)
}

#[test]
fn a_repository_somebody_made_in_a_copy_isnt_committed() {
    let f = fx();
    let (_, ran) = inner(&f, "web");
    fs::write(f.copy.join("a.txt"), "a").unwrap();
    for why in [
        crate::worktrees::commit_pending_in_worktree(&f.copy, "work").unwrap_err(),
        crate::copies::save_changes(&f.copy, "work").unwrap_err(),
        crate::worktrees::content_tree_sha(&f.copy).unwrap_err(),
    ] {
        assert!(why.contains("web is a Git repository of its own"), "{why}");
    }
    assert!(crate::git::capture(&f.copy, &["ls-files", "--stage"]).unwrap().is_empty(), "nothing staged");
    assert!(crate::worktrees::save_before_trash(&f.copy, "work").is_err(), "it stays out of the trash");
    // Ignored, it is nobody's concern.
    fs::write(f.copy.join(".gitignore"), "web/\n").unwrap();
    crate::worktrees::commit_pending_in_worktree(&f.copy, "work").unwrap();
    assert!(!ran.exists());
}

#[test]
fn a_repository_inside_a_copy_is_never_gone_by() {
    let f = fx();
    let (web, ran) = inner(&f, "web");
    // One already in the copy's commits stays as it is.
    git(&f.copy, &["add", "web"]);
    fs::write(f.copy.join(".gitmodules"), "[submodule \"web\"]\n\tpath = web\n\turl = ./web\n\tignore = none\n").unwrap();
    git(&f.copy, &["add", ".gitmodules"]);
    git(&f.copy, &["commit", "-q", "-m", "with web"]);
    let quiet = |what: &str| assert!(!ran.exists(), "{what}");
    quiet("staging it");
    assert!(!crate::worktrees::worktree_is_dirty(&f.copy).unwrap());
    for args in [&["status"][..], &["diff"], &["diff", "HEAD"], &["diff-index", "HEAD"], &["diff-files"], &["-c", "core.quotePath=false", "diff"]] {
        crate::git::run(&f.copy, args).unwrap();
        quiet(&format!("{args:?}"));
    }
    crate::worktrees::content_tree_sha(&f.copy).unwrap();
    fs::write(f.copy.join("a.txt"), "a").unwrap();
    crate::worktrees::commit_pending_in_worktree(&f.copy, "work").unwrap();
    quiet("commit_pending_in_worktree");
    // A delete asks about it, and a release stops.
    assert_eq!(crate::worktrees::dirty_file_count(&f.copy, &[]).unwrap(), 1);
    assert!(submodules::uncommitted(&f.copy).unwrap().is_none() && !submodules::unsure(submodules::look(&f.copy).unwrap()).is_empty());
    quiet("reading it");
    // At another commit, that is what is recorded.
    let own = |args: &[&str]| crate::platform::git_without_folder().arg("-C").arg(&web).args(["-c", "core.fsmonitor=false", "-c", "user.email=t@example.com", "-c", "user.name=T"]).args(args).output().unwrap();
    assert!(own(&["commit", "-q", "--allow-empty", "-m", "next"]).status.success());
    let next = String::from_utf8(own(&["rev-parse", "HEAD"]).stdout).unwrap();
    let _ = fs::remove_file(&ran);
    crate::worktrees::commit_pending_in_worktree(&f.copy, "moved").unwrap();
    assert!(crate::git::capture(&f.copy, &["ls-tree", "HEAD", "web"]).unwrap().contains(next.trim()));
    quiet("the new commit");
    // The control: they are real settings.
    let _ = crate::platform::git_without_folder().arg("-C").arg(&f.copy).args(["status", "--ignore-submodules=none"]).output();
    assert!(ran.exists(), "its settings work in it");
}

#[test]
fn a_submodule_just_as_it_was_recorded_reads_clean() {
    let f = fx();
    let (web, ran) = inner(&f, "web");
    fs::write(web.join("f.txt"), "one\n").unwrap();
    git(&f.copy, &["add", "web"]);
    git(&f.copy, &["commit", "-q", "-m", "with web"]);
    let quiet = || submodules::uncommitted(&f.copy) == Ok(None) && submodules::unsure(submodules::look(&f.copy).unwrap()).is_empty();
    assert!(quiet());
    for (file, text) in [("f.txt", "three\n"), ("new.txt", "x")] {
        fs::write(web.join(file), text).unwrap();
        assert!(!quiet(), "{file}");
        fs::write(web.join("f.txt"), "one\n").unwrap();
    }
    fs::remove_file(web.join("new.txt")).unwrap();
    assert!(quiet());
    // What can't be read isn't taken for clean.
    fs::rename(web.join(".git/objects"), web.join(".git/gone")).unwrap();
    assert!(!quiet());
    assert!(!ran.exists());
    assert_eq!(submodules::uncommitted(&f.repo), Ok(None), "a project's own checkout isn't asked");
}

#[test]
fn a_copys_own_settings_are_a_sparse_checkouts_or_the_projects() {
    let f = fx();
    let file = f.git_dir.join("config.worktree");
    for (text, fine) in [
        ("[core]\n\tsparseCheckout = true\n\tsparseCheckoutCone = true\n[index]\n\tsparse = false\n", true),
        ("", true),
        ("[core]\n\tfsmonitor = x\n", false),
        ("[core]\n\tsparseCheckout = true\n\thooksPath = x\n", false),
        ("[core] fsmonitor = x\n", false),
        ("[include]\n\tpath = x\n", false),
        ("[core]\n\tsparseCheckout = \\\nx\n", false),
        ("[filter \"x\"]\n\tclean = x\n", false),
    ] {
        fs::write(&file, text).unwrap();
        assert_eq!(matches!(at(&f.copy), At::Copy(_)), fine, "{text}");
    }
    // The project's own settings, which git gives a new worktree too.
    fs::write(f.repo.join(".git/config.worktree"), "[user]\n\tname = T\n").unwrap();
    fs::write(&file, "[user]\n\tname = T\n").unwrap();
    assert!(matches!(at(&f.copy), At::Copy(_)));
    fs::remove_file(&file).unwrap();
    // Plain values that start nothing, whoever changed them.
    fs::write(&file, "[user]\n\temail = new@example.com\n[core]\n\tautocrlf = input\n\teol = lf\n").unwrap();
    assert!(matches!(at(&f.copy), At::Copy(_)));
    fs::remove_file(&file).unwrap();
    // As git makes one.
    git(&f.copy, &["sparse-checkout", "set", "apps"]);
    assert!(file.exists());
    assert!(matches!(at(&f.copy), At::Copy(_)), "{}", fs::read_to_string(&file).unwrap());
    assert!(crate::git::run(&f.copy, &["status"]).is_ok());
}

#[test]
fn many_files_in_the_git_folder_change_nothing() {
    let f = fx();
    let many = f.git_dir.join("rebase-merge");
    fs::create_dir(&many).unwrap();
    for n in 0..4500 {
        fs::write(many.join(n.to_string()), "").unwrap();
    }
    assert!(matches!(at(&f.copy), At::Copy(_)));
}

#[test]
fn nothing_starts_in_a_copy_whose_link_changed() {
    let f = fx();
    assert_eq!(may_start(&f.copy), Ok(()));
    assert_eq!(may_start(&f.repo), Ok(()));
    fs::remove_file(f.git_dir.join("commondir")).unwrap();
    let why = may_start(&f.copy).unwrap_err();
    let (mark, words) = why.split_once('\n').unwrap();
    assert_eq!(words, NOT_STARTED);
    let told: serde_json::Value = serde_json::from_str(mark.strip_prefix(LINK_PREFIX).unwrap()).unwrap();
    assert_eq!(told["copy"], crate::platform::display_path(&f.copy));
    // Git's own error never leads.
    let said = crate::git::capture(&f.copy, &["status"]).unwrap_err();
    assert!(said.ends_with(CHANGED) && !said.contains("not a git repository"), "{said}");
}

#[test]
fn the_link_is_restored_and_the_work_is_left_alone() {
    let f = fx();
    fs::write(f.copy.join("a.txt"), "work").unwrap();
    git(&f.copy, &["add", "a.txt"]);
    let staged = crate::git::capture(&f.copy, &["ls-files", "--stage"]).unwrap();
    let again = || {
        says_changed(&f.copy);
        restore::restore(&f.copy).unwrap();
        assert!(matches!(at(&f.copy), At::Copy(_)));
        assert_eq!(crate::git::capture(&f.copy, &["ls-files", "--stage"]).unwrap(), staged);
        assert_eq!(fs::read_to_string(f.copy.join("a.txt")).unwrap(), "work");
    };
    let other = f.root.join("other/.git");
    fs::write(f.git_dir.join("commondir"), other.to_str().unwrap()).unwrap();
    again();
    assert_eq!(fs::read_to_string(f.git_dir.join("commondir")).unwrap(), "../..\n");
    fs::write(f.copy.join(".git"), format!("gitdir: {}\n", other.display())).unwrap();
    again();
    fs::write(f.git_dir.join("config.worktree"), "[core]\n\tfsmonitor = x\n").unwrap();
    again();
    assert!(f.git_dir.join("config.worktree.set-aside-1").exists());
    // Another copy's folder is never taken for this one's.
    let b = copy_in(&f.repo, "b");
    fs::write(f.copy.join(".git"), format!("gitdir: {}\n", f.repo.join(".git/worktrees/b").display())).unwrap();
    assert!(matches!(at(&f.copy), At::Copy(_)) || restore::restore(&f.copy).is_ok());
    assert!(matches!(at(&b), At::Copy(_)));
    // Nor when its record is made to name this copy.
    let c = copy_in(&f.repo, "c");
    let theirs = f.repo.join(".git/worktrees/c/gitdir");
    let was = (fs::read_to_string(&theirs).unwrap(), fs::read_to_string(f.git_dir.join("gitdir")).unwrap());
    fs::write(&theirs, format!("{}\n", f.copy.join(".git").display())).unwrap();
    fs::write(f.git_dir.join("gitdir"), "/nowhere/.git\n").unwrap();
    fs::write(f.copy.join(".git"), format!("gitdir: {}\n", other.display())).unwrap();
    assert!(restore::restore(&f.copy).is_err());
    assert!(matches!(at(&c), At::Copy(_)));
    fs::write(&theirs, was.0).unwrap();
    fs::write(f.git_dir.join("gitdir"), was.1).unwrap();
    // What a person may want is said, not moved.
    fs::remove_file(f.copy.join(".git")).unwrap();
    repository_at(&f.copy);
    assert!(restore::restore(&f.copy).unwrap_err().contains("a whole repository"));
    assert!(f.copy.join(".git").is_dir());
    // And nothing outside a copy.
    assert!(restore::restore(&f.repo).is_err());
}

/// The files of the app itself, without their tests.
fn code() -> Vec<(String, String)> {
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let (mut dirs, mut files) = (vec![src.clone()], vec![]);
    while let Some(dir) = dirs.pop() {
        for path in fs::read_dir(dir).unwrap().flatten().map(|e| e.path()) {
            if path.is_dir() {
                dirs.push(path);
                continue;
            }
            let name = path.strip_prefix(&src).unwrap().to_string_lossy().replace('\\', "/");
            // `mod checks;` and `mod tests;` are test modules; a file that only ends so isn't.
            let test = name.ends_with("tests.rs") || name.ends_with("/checks.rs") || name.starts_with("connect/transport/");
            if !name.ends_with(".rs") || test {
                continue;
            }
            let text = fs::read_to_string(&path).unwrap().replace("\r\n", "\n");
            files.push((name, strip_tests(&text).lines().filter(|l| !l.trim_start().starts_with("//")).map(|l| format!("{l}\n")).collect()));
        }
    }
    files
}

type Counts = std::collections::BTreeMap<String, usize>;

fn counts(of: impl Fn(&str) -> usize) -> Counts {
    code().into_iter().map(|(name, code)| (name, of(&code))).filter(|(_, n)| *n > 0).collect()
}

fn known(list: &[(&str, usize)]) -> Counts {
    list.iter().map(|(name, n)| (name.to_string(), *n)).collect()
}

/// Every child Plyloft gives a folder, whatever its variable is called. A
/// git gets it from `git_command` alone, so none of these is one; a `gh`
/// runs git by itself in its folder, so it is told as well.
#[test]
fn every_folder_given_to_a_child_is_accounted_for() {
    let given = counts(|code| code.matches(".current_dir(").count());
    let gh = [("github.rs", 2), ("project_setup.rs", 1), ("put_on_github.rs", 1), ("shared_config.rs", 2)];
    let others = [
        // Cargo, Codex, the project's own checks and commands, a CLI looked at.
        ("build_cache.rs", 1), ("codex_app.rs", 1), ("connect/compatibility.rs", 1), ("deploy_map.rs", 1), ("ship.rs", 1), ("verify.rs", 1),
        // `gh auth`, in the temporary folder.
        ("setup_github.rs", 1),
        // `git_command`, and the folder `git_command_from_afar` starts in.
        ("platform.rs", 2),
    ];
    assert_eq!(given, known(&[&gh[..], &others[..]].concat()), "a git takes its folder from platform::git_command; a gh is told with copy_git::apply");
    let told = counts(|code| code.matches("copy_git::apply(").count());
    for (name, n) in gh {
        assert!(told.get(name).is_some_and(|t| *t >= n), "{name}: a gh with a folder isn't told to copy_git");
    }
    // `-C` is a folder too.
    let minus = counts(|code| code.matches("\"-C\"").count());
    // `git_in` and `network_git` tell `copy_git`, `git_command_from_afar` is a
    // `git_command`; intake's is Codex's own option.
    assert_eq!(minus, known(&[("copy_git/args.rs", 1), ("intake.rs", 1), ("platform.rs", 2), ("project_setup.rs", 2)]), "the folder is given once, to git_command");
}

/// Every program started by a name that isn't written there. The ones that
/// are git: `git_without_folder`'s callers and the two that ask it its version.
#[test]
fn every_program_started_is_accounted_for() {
    let starts = |code: &str| {
        [concat!("Command", "::new("), "new_command(", "platform::command("].iter().flat_map(|w| code.match_indices(w).map(|(i, w)| (i, &code[i + w.len()..])))
            .filter(|(i, _)| !code[..*i].ends_with("fn ") && !code[..*i].ends_with(|c: char| c.is_alphanumeric() || c == '_'))
            .filter(|(_, rest)| !rest.starts_with('"') || rest.starts_with("\"git"))
            .count()
    };
    assert_eq!(counts(starts), known(PROGRAMS), "a git comes from platform::git_command(folder)");
    let around = counts(|code| ["git_without_folder(", "(self.git)()", "(tools.git)()"].iter().map(|w| code.matches(w).count()).sum());
    assert_eq!(around, known(AROUND), "a git about no repository only");
}

/// `git_args` looks for the copy's branch in the folder a git starts in, and
/// this one starts in another: nothing that writes may go through it.
#[test]
fn a_git_from_afar_only_reads() {
    let from_afar = counts(|code| code.matches("git_command_from_afar(").count());
    assert_eq!(from_afar, known(&[("chat_changes.rs", 1), ("platform.rs", 1), ("wall_read.rs", 1)]), "only to read, and then add its file here");
    let writes = [
        "add", "am", "apply", "checkout", "cherry-pick", "clean", "commit", "fetch", "gc", "merge", "mv", "pull", "push", "rebase", "reset", "restore", "revert", "rm", "stash", "switch", "update-index",
        "update-ref", "worktree",
    ];
    for (name, code) in code().into_iter().filter(|(name, _)| name != "platform.rs" && from_afar.contains_key(name)) {
        let found: Vec<_> = writes.iter().filter(|w| ["&[", "vec![", ".arg("].iter().any(|before| code.contains(&format!("{before}\"{w}\"")))).collect();
        assert!(found.is_empty(), "{name}: {found:?}");
    }
}

/// `status`, `diff`, `add` and what moves a branch go through `git_args`,
/// which knows what a copy needs; `add -A` through `add_all`.
#[test]
fn every_git_that_looks_or_writes_is_told_how() {
    let mut wrong = vec![];
    for (name, code) in code() {
        for (i, _) in code.match_indices(".args(") {
            let rest = code[i + 6..].trim_start().trim_start_matches('&').trim_start_matches('[').trim_start();
            let first = rest.split(['"']).nth(1).filter(|_| rest.starts_with('"')).unwrap_or("");
            let bare = rest.starts_with("args)") && code[..i].rfind("git_command").is_some_and(|g| i - g < 300 && !code[g..i].contains("\n}\n"));
            // `railway status --json`.
            let other = rest.starts_with("\"status\", \"--json\"");
            if bare || !other && matches!(first, "status" | "diff" | "diff-index" | "diff-files" | "describe" | "add" | "commit" | "merge" | "reset" | "fetch" | "pull" | "rebase" | "cherry-pick") {
                wrong.push(format!("{name}: {}", rest.lines().next().unwrap_or("")));
            }
        }
        // The project's own checkouts, a library's, a folder made here.
        let whole = ["mcp_launch.rs", "my_library.rs", "project_setup.rs", "release_pr.rs", "ship.rs", "team_proposal.rs", "copy_git/args.rs"];
        for all in ["\"add\", \"-A\"", "\"add\", \"-u\"", "\"add\", \"--all\"", "\"add\".to_string(), \"-u\"", "\"-am\"", "\"describe\""] {
            if code.contains(all) && !whole.contains(&name.as_str()) {
                wrong.push(format!("{name}: {all}"));
            }
        }
    }
    assert!(wrong.is_empty(), "git_args, or copy_git::add_all: {wrong:#?}");
}

/// The person's own settings, `gh auth` in the temporary folder, and the two
/// in `project_setup` that give the folder and tell `copy_git` themselves.
#[rustfmt::skip]
const AROUND: &[(&str, usize)] = &[
    ("platform.rs", 3), ("project_setup.rs", 2), ("setup_github.rs", 1), ("setup_identity.rs", 1), ("setup_run.rs", 1),
];
/// Git: `platform.rs`, and the ones that only ask a git for its version or
/// its folder (`doctor_reads.rs`, `lib.rs`, `shell_env.rs`). The rest are other
/// programs: `gh`, Claude, Codex, cargo, a shell, ripgrep, curl.
#[rustfmt::skip]
const PROGRAMS: &[(&str, usize)] = &[
    ("build_cache.rs", 1), ("chat_extract.rs", 1), ("cli_health.rs", 1), ("codex_app.rs", 1), ("codex_auto_update.rs", 1), ("connect/compatibility.rs", 1), ("deploy_map.rs", 1), ("dictation.rs", 3), ("doctor_reads.rs", 1), ("github.rs", 2), ("history_search.rs", 1), ("lib.rs", 1), ("mcp_launch.rs", 1), ("model_catalog.rs", 1), ("platform.rs", 8), ("project_setup.rs", 1), ("search.rs", 1), ("setup_github.rs", 1), ("setup_run.rs", 4), ("shared_config.rs", 2), ("shell_env.rs", 6), ("ship.rs", 1), ("verify.rs", 1),
];

/// Without the file's `#[cfg(test)] mod … { … }`, wherever they are.
fn strip_tests(text: &str) -> String {
    let mut out = String::new();
    let mut lines = text.lines().peekable();
    while let Some(line) = lines.next() {
        let inline = line.trim_start().starts_with("#[cfg(") && line.contains("test") && lines.peek().is_some_and(|next| next.trim_start().contains("mod ") && next.ends_with('{'));
        if inline {
            let end = format!("{}}}", &line[..line.len() - line.trim_start().len()]);
            lines.by_ref().find(|l| *l == end);
            continue;
        }
        out.push_str(line);
        out.push('\n');
    }
    out
}
