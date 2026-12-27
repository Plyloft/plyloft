use super::super::*;
use super::*;

const SHORT: Duration = Duration::from_millis(700);

fn gits() -> &'static FetchRegistry {
    Box::leak(Box::new(FetchRegistry::refusing_with("quitting")))
}

fn repository() -> (tempfile::TempDir, String) {
    let dir = tempfile::tempdir().unwrap();
    for args in [
        &["init", "-q"][..],
        &["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "one"],
    ] {
        assert!(crate::platform::git_command().arg("-C").arg(dir.path()).args(args).output().unwrap().status.success());
    }
    let head = crate::platform::git_command().arg("-C").arg(dir.path()).args(["rev-parse", "HEAD"]).output().unwrap();
    (dir, String::from_utf8(head.stdout).unwrap().trim().to_string())
}

pub(in crate::coordination) fn tile(cwd: &Path) -> SpawnIntent {
    SpawnIntent {
        provider: Provider::Claude,
        execution_kind: ExecutionKind::ProviderTile,
        attendance: Attendance::HumanAttended,
        write_intent: WriteIntent::Unknown,
        enforcement: Enforcement::Advisory,
        project: SpawnProject::Project { workspace_id: "w1".into(), cwd: cwd.into() },
        capability: None,
        card_id: None,
        swarm_id: None,
        role_id: None,
        run_id: None,
        retention_class: RetentionClass::Interactive,
        objective: None,
        account: None,
    }
}

#[test]
fn a_git_that_answers_is_read_whole_and_a_folder_without_one_stands_for_itself() {
    let (dir, head) = repository();
    let read = read_with("w1", dir.path(), Some("git".into()), Some(Duration::from_secs(60)), gits());
    let project = read.project.unwrap();
    assert!(project.git);
    assert_eq!(project, resolve_project_context_with_git("w1", dir.path(), Some("git")).unwrap());
    assert_eq!(read.head, Some(head));
    let plain = tempfile::tempdir().unwrap();
    for git in [None, Some("git".to_string())] {
        let read = read_with("w1", plain.path(), git, Some(Duration::from_secs(60)), gits());
        assert_eq!(read.project.unwrap(), resolve_project_context_with_git("w1", plain.path(), None).unwrap());
        assert_eq!(read.head, None);
    }
    let gone = plain.path().join("gone");
    assert!(read_with("w1", &gone, None, Some(SHORT), gits()).project.is_err());
}

/// What was read for one tile is for that tile, once, in that folder.
#[test]
fn nothing_read_ahead_reaches_another_tile() {
    let (dir, head) = repository();
    let ahead = Ahead::default();
    let id = || uuid::Uuid::new_v4().to_string();
    let read = || read_with("w1", dir.path(), Some("git".into()), Some(Duration::from_secs(60)), gits());
    let here = tile(dir.path()).project;
    let (one, two) = (id(), id());
    ahead.keep(&one, "w1", dir.path(), read());
    assert!(ahead.take(&two, &here).is_none());
    assert_eq!(ahead.take(&one, &here).unwrap().head, Some(head));
    assert!(ahead.take(&one, &here).is_none(), "once");
    for (ws, cwd) in [("w2", dir.path().to_path_buf()), ("w1", dir.path().join("other"))] {
        ahead.keep(&one, "w1", dir.path(), read());
        assert!(ahead.take(&one, &SpawnProject::Project { workspace_id: ws.into(), cwd }).is_none());
        assert!(ahead.take(&one, &here).is_none(), "asked for elsewhere: gone");
    }
    ahead.keep(&one, "w1", dir.path(), read());
    ahead.0.lock().get_mut(&one).unwrap().at = Instant::now().checked_sub(KEPT).unwrap();
    assert!(ahead.take(&one, &here).is_none(), "too old");
    for _ in 0..MAX_KEPT + 5 {
        ahead.keep(&id(), "w1", dir.path(), FolderRead { project: Ok(folder_project("w1", dir.path())), head: None });
    }
    assert_eq!(ahead.0.lock().len(), MAX_KEPT);
}

/// A folder that couldn't be read then may answer now: the start reads again.
#[test]
fn a_failed_read_ahead_isnt_kept() {
    let dir = tempfile::tempdir().unwrap();
    let cwd = dir.path().join("late");
    let ahead = Ahead::default();
    let one = uuid::Uuid::new_v4().to_string();
    ahead.read(&one, "w1", &cwd);
    std::fs::create_dir(&cwd).unwrap();
    let at_start = ahead.take(&one, &tile(&cwd).project);
    assert!(at_start.is_none());
    let config = tempfile::tempdir().unwrap();
    let registry = CoordinationRegistry::new(config.path().into()).unwrap();
    registry.begin_in(tile(&cwd), at_start).unwrap();
}

/// The start uses what was read ahead and asks git nothing.
#[test]
fn a_start_takes_what_was_read_ahead() {
    let (dir, _) = repository();
    let config = tempfile::tempdir().unwrap();
    let registry = CoordinationRegistry::new(config.path().into()).unwrap();
    let project = folder_project("w1", Path::new("/read/ahead"));
    let read = FolderRead { project: Ok(project.clone()), head: Some("abc".into()) };
    let id = registry.begin_in(tile(dir.path()), Some(read)).unwrap();
    let state = registry.snapshot();
    let session = state.sessions.iter().find(|s| s.id == id).unwrap();
    assert_eq!((session.project.project(), session.base_revision.as_deref()), (Some(&project), Some("abc")));
}

/// A tile closed on the window's thread: ended whatever git does,
/// and its commit joins the record (and a handoff made from it) later.
#[test]
fn a_close_never_waits_for_git_and_its_commit_is_still_kept() {
    let (dir, _) = repository();
    let config = tempfile::tempdir().unwrap();
    let registry = CoordinationRegistry::new(config.path().into()).unwrap();
    let open = |pty: &str, run: &str| {
        let mut tile = tile(dir.path());
        tile.run_id = Some(run.into());
        (tile.attendance, tile.execution_kind) = (Attendance::Unattended, ExecutionKind::AgentOneshot);
        (tile.write_intent, tile.enforcement, tile.retention_class) = (WriteIntent::ReadOnly, Enforcement::Advisory, RetentionClass::Unattended);
        let id = registry.begin_in(tile, None).unwrap();
        registry.mark_spawned(&id, pty.into(), Some(7)).unwrap();
        id
    };
    let of = |id: &str| registry.snapshot().sessions.into_iter().find(|s| s.id == id).unwrap();
    let id = open("p1", "r1");
    let (answer, asked) = channel::<Option<String>>();
    registry.end_by_pty("p1", SessionStatus::Killed, None, None, move |_| asked.recv().unwrap(), true).unwrap();
    let until = Instant::now() + Duration::from_secs(20);
    while of(&id).status != SessionStatus::Killed {
        assert!(Instant::now() < until, "the end was never saved");
        std::thread::sleep(Duration::from_millis(10));
    }
    let ended = of(&id);
    assert_eq!((ended.status, ended.head_revision, ended.pty_id), (SessionStatus::Killed, None, None));
    let input = HandoffInput {
        run_id: "r1".into(), card_id: None, failure: None, snapshot_run_id: None, changed_paths: vec![],
        changes_truncated: false, swarm_collisions: 0, reviewer_artifact: None,
    };
    registry.record_handoff_for_run(input).unwrap();
    answer.send(Some("abc".into())).unwrap();
    let until = Instant::now() + Duration::from_secs(20);
    while of(&id).head_revision.is_none() {
        assert!(Instant::now() < until, "the commit never came");
        std::thread::sleep(Duration::from_millis(10));
    }
    let after = of(&id);
    assert_eq!((after.head_revision.as_deref(), after.status, after.ended_at), (Some("abc"), SessionStatus::Killed, ended.ended_at));
    assert_eq!(registry.snapshot().handoffs[0].head_revision.as_deref(), Some("abc"));
    // Anywhere else it is in the record with the end, as before.
    let id = open("p2", "r2");
    registry.end_by_pty("p2", SessionStatus::Completed, Some(0), None, |_| Some("def".into()), false).unwrap();
    assert_eq!(of(&id).head_revision.as_deref(), Some("def"));
}

/// Hard rule 4, and the check that feeds the start.
#[test]
fn the_exit_cleanup_knows_these_gits_and_a_tiles_check_reads_ahead() {
    let worktrees = include_str!("../../worktrees.rs");
    let kill = &worktrees[worktrees.find("pub fn kill_active_fetches()").unwrap()..];
    assert!(kill[..kill.find("\n}").unwrap()].contains("folder_read::GITS.shutdown()"));
    let check = include_str!("../../cli_fresh.rs");
    let check = &check[check.find("pub async fn cli_fresh_check(").unwrap()..];
    assert!(check[..check.find("\n}").unwrap()].contains("registry.folders.read(pty, ws,"));
    let pty = include_str!("../../pty.rs");
    let spawn = &pty[pty.find("    pub(crate) fn open_tile<").unwrap()..];
    assert!(spawn[..spawn.find("\n    }\n").unwrap()].contains("self.begin_coordination(intent, Some(&id))"));
}

#[cfg(unix)]
mod slow {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    /// Room for a busy computer, far from the minute a fake git takes.
    const SOON: Duration = Duration::from_secs(6);

    /// A git that says who it is, then answers `after` seconds later. The
    /// `sleep` is a child of its own, as git's helpers are.
    fn git(dir: &Path, only: &str, after: u32) -> String {
        let path = dir.join("slow-git");
        let pids = dir.join("pids");
        std::fs::write(&path, format!(
            "#!/bin/sh\ncase \"$*\" in *{only}*) echo $$ >> '{0}'; sleep {after} & echo $! >> '{0}'; wait;; esac\nexec git \"$@\"\n",
            pids.display()
        )).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path.to_string_lossy().into_owned()
    }

    fn pids(dir: &Path) -> Vec<i32> {
        let text = std::fs::read_to_string(dir.join("pids")).unwrap_or_default();
        text.lines().filter_map(|l| l.parse().ok()).collect()
    }

    fn wait_until(what: &str, done: impl Fn() -> bool) {
        let began = Instant::now();
        while !done() {
            assert!(began.elapsed() < SOON, "{what}");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    // SAFETY: signal 0 only asks whether the process is there.
    fn all_gone(pids: &[i32]) -> bool {
        pids.iter().all(|pid| unsafe { libc::kill(*pid, 0) } != 0)
    }

    #[test]
    fn a_git_that_never_answers_is_killed_and_the_start_goes_on() {
        let (dir, _) = repository();
        let bin = tempfile::tempdir().unwrap();
        let slow = git(bin.path(), "rev-parse", 60);
        let began = Instant::now();
        let read = read_with("w1", dir.path(), Some(slow), Some(SHORT), gits());
        let took = began.elapsed();
        assert!(took >= SHORT - Duration::from_millis(50) && took < SOON, "{took:?}");
        let folder = resolve_project_context_with_git("w1", dir.path(), None).unwrap();
        assert_eq!(read.project.as_ref().unwrap(), &folder);
        assert_eq!(read.head, None);
        wait_until("git and its child are killed", || all_gone(&pids(bin.path())));
        // Asked once: the one after it had no time left.
        assert!(pids(bin.path()).len() <= 2);
        // The session starts with that.
        let config = tempfile::tempdir().unwrap();
        let registry = CoordinationRegistry::new(config.path().into()).unwrap();
        registry.begin_in(tile(dir.path()), Some(read)).unwrap();
        assert_eq!(registry.snapshot().sessions[0].project.project(), Some(&folder));
    }

    #[test]
    fn only_the_commit_is_missing_when_only_the_commit_is_late() {
        let (dir, _) = repository();
        let bin = tempfile::tempdir().unwrap();
        // Time enough for the first two on a busy computer.
        let read = read_with("w1", dir.path(), Some(git(bin.path(), "HEAD", 60)), Some(Duration::from_secs(4)), gits());
        assert!(read.project.unwrap().git);
        assert_eq!(read.head, None);
        wait_until("killed", || all_gone(&pids(bin.path())));
    }

    /// It would have answered a moment later. That answer reaches neither
    /// this tile nor the next one, in another folder.
    #[test]
    fn an_answer_past_the_limit_reaches_no_tile() {
        let (dir, _) = repository();
        let (other, other_head) = repository();
        let bin = tempfile::tempdir().unwrap();
        let slow = git(bin.path(), "rev-parse", 2);
        let ahead = Ahead::default();
        let (one, two) = (uuid::Uuid::new_v4().to_string(), uuid::Uuid::new_v4().to_string());
        ahead.keep(&one, "w1", dir.path(), read_with("w1", dir.path(), Some(slow), Some(SHORT), gits()));
        ahead.keep(&two, "w1", other.path(), read_with("w1", other.path(), Some("git".into()), Some(Duration::from_secs(60)), gits()));
        std::thread::sleep(Duration::from_millis(2_500));
        let late = ahead.take(&one, &tile(dir.path()).project).unwrap();
        assert!(!late.project.unwrap().git && late.head.is_none());
        let next = ahead.take(&two, &tile(other.path()).project).unwrap();
        assert_eq!(next.head, Some(other_head));
        assert_eq!(next.project.unwrap(), resolve_project_context_with_git("w1", other.path(), Some("git")).unwrap());
    }

    #[test]
    fn quitting_kills_a_git_under_way_and_starts_no_other() {
        let (dir, _) = repository();
        let bin = tempfile::tempdir().unwrap();
        let slow = git(bin.path(), "rev-parse", 60);
        let gits = gits();
        let (folder, program) = (dir.path().to_owned(), slow.clone());
        // Without a limit, as a writer that must be alone.
        let under_way = std::thread::spawn(move || read_with("w1", &folder, Some(program), None, gits));
        wait_until("started", || pids(bin.path()).len() == 2);
        assert_eq!(gits.shutdown(), 1);
        assert!(!under_way.join().unwrap().project.unwrap().git);
        wait_until("killed", || all_gone(&pids(bin.path())));
        let before = pids(bin.path()).len();
        let _ = read_with("w1", dir.path(), Some(slow), Some(SHORT), gits);
        assert_eq!(pids(bin.path()).len(), before);
    }
}
