use super::*;
use std::sync::atomic::AtomicUsize;
use std::future::Future;
use std::sync::Arc;
use std::time::{Duration, Instant};

fn intent() -> crate::coordination::SpawnIntent {
    use crate::coordination::*;
    SpawnIntent {
        provider: Provider::Shell,
        execution_kind: ExecutionKind::ShellTile,
        attendance: Attendance::HumanAttended,
        write_intent: WriteIntent::Unknown,
        enforcement: Enforcement::Exempt,
        project: SpawnProject::NonProject { reason: "preparing test".into() },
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

fn app() -> tauri::App<tauri::test::MockRuntime> {
    crate::shell_env::init();
    tauri::test::mock_builder().build(tauri::test::mock_context(tauri::test::noop_assets())).unwrap()
}

fn registry() -> Arc<crate::pty::PtyRegistry> {
    Arc::new(crate::pty::PtyRegistry::default())
}

/// A shell in `dir` that leaves `born` there and stays.
fn open(
    registry: &crate::pty::PtyRegistry,
    app: &tauri::App<tauri::test::MockRuntime>,
    dir: &std::path::Path,
    id: Option<&str>,
    started: Option<Started>,
) -> Result<String, String> {
    #[cfg(unix)]
    let (cmd, args) = ("/bin/sh", vec!["-c".to_string(), "echo $$ > born; exec sleep 60".to_string()]);
    #[cfg(windows)]
    let (cmd, args) = ("cmd.exe", vec!["/d".to_string(), "/c".into(), "echo x> born & ping -n 60 127.0.0.1 >nul".into()]);
    let cwd = Some(dir.to_string_lossy().into_owned());
    registry.open_tile(app.handle().clone(), cmd, args, cwd, None, intent(), 80, 24, None, id.map(String::from), started)
}

fn wait_for(what: &str, mut ok: impl FnMut() -> bool) {
    let until = Instant::now() + Duration::from_secs(20);
    while !ok() {
        assert!(Instant::now() < until, "timed out: {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// `act` at the `n`th moment around the looks of a start; how many there were.
fn at_moment(registry: &Arc<crate::pty::PtyRegistry>, n: usize, act: impl Fn(&crate::pty::PtyRegistry) + Send + Sync + 'static) -> Arc<AtomicUsize> {
    let seen = Arc::new(AtomicUsize::new(0));
    let (count, weak) = (seen.clone(), Arc::downgrade(registry));
    *registry.preparing.at_look.lock() = Some(Arc::new(move || {
        if count.fetch_add(1, Ordering::SeqCst) + 1 == n {
            act(&weak.upgrade().unwrap());
        }
    }));
    seen
}

/// Before and after each of the four looks, the last one with the child
/// about to start.
const MOMENTS: usize = 8;

#[test]
fn a_tile_closed_while_it_is_prepared_leaves_nothing() {
    let app = app();
    for moment in 1..=MOMENTS {
        let (registry, dir, id) = (registry(), tempfile::tempdir().unwrap(), new_id());
        let closed = id.clone();
        let seen = at_moment(&registry, moment, move |r| r.kill(&closed).expect("it is being prepared"));
        let started = Arc::new(AtomicBool::new(false));
        let said = started.clone();
        let refused = open(&registry, &app, dir.path(), Some(&id), Some(Box::new(move |_| said.store(true, Ordering::SeqCst))));
        assert_eq!(refused, Err(CLOSED_FIRST.into()), "moment {moment}");
        assert!(seen.load(Ordering::SeqCst) >= moment);
        assert!(!registry.contains(&id) && !started.load(Ordering::SeqCst), "moment {moment}");
        assert_eq!(registry.shell_tiles_in(dir.path()), 0);
        // Only past the last look is there a child, ended as it registers.
        if moment < MOMENTS {
            std::thread::sleep(Duration::from_millis(50));
            assert!(!dir.path().join("born").exists(), "moment {moment}: a terminal was born after its tile closed");
        }
        registry.kill_all();
    }
}

#[test]
fn a_close_seen_before_its_spawn_uses_the_id_up() {
    let (app, registry, dir, id) = (app(), registry(), tempfile::tempdir().unwrap(), new_id());
    assert_eq!(registry.kill(&id), Err(crate::pty_io::PTY_GONE.into()));
    let refused = open(&registry, &app, dir.path(), Some(&id), None);
    assert_eq!(refused, Err(crate::pty_tile_id::PTY_ID_IN_USE.into()));
    assert!(!registry.contains(&id) && !dir.path().join("born").exists());
}

#[test]
fn a_quit_never_waits_for_a_tile_being_prepared_which_then_starts_nothing() {
    let app = app();
    // Up to the last look, taken with the quit held off: see the next test.
    for moment in 1..=MOMENTS - 2 {
        let (registry, dir, id) = (registry(), tempfile::tempdir().unwrap(), new_id());
        at_moment(&registry, moment, |r| r.stop_opening());
        let refused = open(&registry, &app, dir.path(), Some(&id), None);
        assert_eq!(refused, Err(crate::pty::PTY_REGISTRY_CLOSED.into()), "moment {moment}");
        assert!(!registry.contains(&id));
        std::thread::sleep(Duration::from_millis(50));
        assert!(!dir.path().join("born").exists(), "moment {moment}");
    }
}

#[test]
fn a_quit_finds_a_tile_that_started_whole_and_ends_it() {
    let (app, registry, dir, id) = (app(), registry(), tempfile::tempdir().unwrap(), new_id());
    let recorded = Arc::new(AtomicBool::new(false));
    let quit = Arc::new(Mutex::new(None));
    let (row, asked, of) = (recorded.clone(), quit.clone(), registry.clone());
    let started: Started = Box::new(move |id| {
        assert!(of.contains(id), "registered before its row");
        // The quit begins while the row is being written.
        let (of, row, id) = (of.clone(), row.clone(), id.to_string());
        let (began, begins) = std::sync::mpsc::channel();
        *asked.lock() = Some(std::thread::spawn(move || {
            began.send(()).unwrap();
            of.stop_opening();
            let whole = of.contains(&id) && row.load(Ordering::SeqCst);
            of.kill_all();
            whole
        }));
        begins.recv().unwrap();
        std::thread::sleep(Duration::from_millis(200));
        recorded.store(true, Ordering::SeqCst);
    });
    let opened = open(&registry, &app, dir.path(), Some(&id), Some(started));
    assert_eq!(opened, Ok(id.clone()));
    assert!(quit.lock().take().unwrap().join().unwrap(), "the quit listed a tile without its row");
    assert!(!registry.contains(&id));
    // And none opens after.
    assert!(open(&registry, &app, dir.path(), Some(&new_id()), None).is_err());
}

#[test]
fn the_folder_counts_as_busy_while_the_tile_is_prepared() {
    let (app, registry, dir, id) = (app(), registry(), tempfile::tempdir().unwrap(), new_id());
    let busy = Arc::new(AtomicUsize::new(0));
    let (seen, folder) = (busy.clone(), dir.path().to_path_buf());
    at_moment(&registry, 3, move |r| seen.store(r.shell_tiles_in(&folder), Ordering::SeqCst));
    open(&registry, &app, dir.path(), Some(&id), None).unwrap();
    assert_eq!(busy.load(Ordering::SeqCst), 1);
    assert_eq!(registry.shell_tiles_in(dir.path()), 1, "once, not twice");
    wait_for("the shell", || dir.path().join("born").exists());
    registry.kill_all();
}

#[test]
fn an_account_counts_as_in_use_while_a_tile_on_it_is_prepared() {
    let registry = registry();
    let folder = PathBuf::from("/project");
    let uses = Uses { folder: None, claude: Some(folder.clone()), account: Some("a1b2c3d4".into()), trying: None };
    let (id, being) = registry.preparing.claim(Some(&new_id()), uses).unwrap();
    assert_eq!(registry.sessions_on_account("a1b2c3d4"), 1);
    assert_eq!(registry.sessions_on_account("e5f6a7b8"), 0);
    assert_eq!(registry.claude_session_cwds(), [folder]);
    assert!(registry.preparing.close(&id));
    assert_eq!(registry.sessions_on_account("a1b2c3d4"), 0, "closed: it won't start");
    drop(being);
    assert!(!registry.preparing.close(&id));
}

/// Several tiles asked for at once: the last one can wait for seconds, and
/// its folder or its account must not go meanwhile.
#[test]
fn a_tile_waiting_its_turn_counts_as_one_being_prepared() {
    let (registry, dir) = (registry(), tempfile::tempdir().unwrap());
    let folder = dir.path().to_path_buf();
    let uses = || Uses { folder: Some(folder.clone()), claude: Some(folder.clone()), account: Some("a1b2c3d4".into()), trying: None };
    let counts = |r: &crate::pty::PtyRegistry| (r.shell_tiles_in(&folder), r.sessions_on_account("a1b2c3d4"), r.claude_session_cwds().len());
    let (free, held) = std::sync::mpsc::channel::<()>();
    let (began, begins) = std::sync::mpsc::channel::<()>();
    let first = tauri::async_runtime::spawn(off_the_window(move || {
        began.send(()).unwrap();
        held.recv().unwrap();
        Ok(())
    }));
    begins.recv().unwrap();
    let (id, closed) = (new_id(), new_id());
    let opens = |id: &str| {
        let (registry, wanted, uses) = (registry.clone(), id.to_string(), uses());
        tauri::async_runtime::spawn(open_in_turn(&registry.clone().preparing, Some(id), uses.clone(), move || {
            let (_, being) = registry.preparing.claim(Some(&wanted), uses)?;
            being.go_on()?;
            Ok(registry.sessions_on_account("a1b2c3d4"))
        }))
    };
    let (opening, closing) = (opens(&id), opens(&closed));
    assert_eq!(counts(&registry), (2, 2, 2));
    // A tile closed before its turn starts nothing and counts no more.
    assert_eq!(registry.kill(&closed), Ok(()));
    assert_eq!(counts(&registry), (1, 1, 1));
    free.send(()).unwrap();
    tauri::async_runtime::block_on(first).unwrap().unwrap();
    assert_eq!(tauri::async_runtime::block_on(opening).unwrap(), Ok(1), "once, not twice");
    assert_eq!(tauri::async_runtime::block_on(closing).unwrap(), Err(CLOSED_FIRST.into()));
    assert_eq!(counts(&registry), (0, 0, 0));
}

#[test]
fn a_try_session_waiting_its_turn_is_found_and_stopped() {
    let registry = registry();
    let target = crate::try_session::TryTarget { workspace_id: "ws".into(), card_id: "c1".into(), lane: None };
    let app = app();
    let uses = uses_of(app.handle(), None, &[], Some("/copy"), Some(target.clone()), None);
    assert!(uses.folder.is_none() && uses.claude.is_none() && uses.account.is_none());
    let id = new_id();
    let waiting = registry.preparing.wait(&id, uses).unwrap();
    assert_eq!(registry.try_sessions_matching(|_| true), [(id.clone(), target)]);
    registry.kill_with(&id, true).unwrap();
    assert!(registry.try_sessions_matching(|_| true).is_empty());
    assert_eq!(registry.preparing.claim(Some(&id), Uses::default()).err(), Some(CLOSED_FIRST.into()));
    drop(waiting);
}

#[test]
fn what_a_tile_will_use_is_known_before_its_turn() {
    let app = app();
    let of = |cli: Option<&str>, args: &[&str], account: Option<&str>| {
        let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
        let uses = uses_of(app.handle(), cli, &args, Some("/p"), None, account);
        assert_eq!(uses.folder.as_deref(), Some(std::path::Path::new("/p")));
        (uses.claude.is_some(), uses.account)
    };
    assert_eq!(of(None, &[], None), (false, None));
    assert_eq!(of(Some("codex"), &[], Some("a1b2c3d4")), (false, None));
    assert_eq!(of(Some("claude"), &[], Some("a1b2c3d4")), (true, Some("a1b2c3d4".into())));
    assert_eq!(of(Some("claude"), &["--resume", "x"], Some("a1b2c3d4")), (true, Some("a1b2c3d4".into())));
    assert_eq!(of(Some("claude"), &[], Some(crate::ai_accounts::MAIN_ID)), (true, None));
}

/// An agent's own spawn names no id: the quit ends it with the others, as
/// before, instead of the run reading as one that failed.
#[test]
fn only_a_tile_is_refused_when_the_quit_begins() {
    let preparing = Preparing::default();
    let (_, agent) = preparing.claim(None, Uses::default()).unwrap();
    let (_, tile) = preparing.claim(Some(&new_id()), Uses::default()).unwrap();
    preparing.leave();
    assert_eq!(agent.go_on(), Ok(()));
    assert_eq!(tile.go_on(), Err(crate::pty::PTY_REGISTRY_CLOSED.into()));
}

#[test]
fn tiles_open_one_at_a_time_in_order_off_the_callers_thread() {
    let order = Arc::new(Mutex::new(Vec::new()));
    let caller = std::thread::current().id();
    let step = |n: usize| {
        let order = order.clone();
        off_the_window(move || {
            assert_ne!(std::thread::current().id(), caller);
            assert!(crate::ai_accounts::must_not_wait(), "a tile's start leaves sharing for later");
            order.lock().push((n, "in"));
            std::thread::sleep(Duration::from_millis(30));
            order.lock().push((n, "out"));
            Ok(n)
        })
    };
    // All three asked for at once, in this order.
    let mut asked = [Box::pin(step(1)), Box::pin(step(2)), Box::pin(step(3))];
    let mut done = [None, None, None];
    tauri::async_runtime::block_on(std::future::poll_fn(|cx| {
        for (open, done) in asked.iter_mut().zip(&mut done).filter(|(_, done)| done.is_none()) {
            if let std::task::Poll::Ready(id) = open.as_mut().poll(cx) {
                *done = Some(id);
            }
        }
        if done.iter().all(Option::is_some) { std::task::Poll::Ready(()) } else { std::task::Poll::Pending }
    }));
    assert_eq!(done, [Some(Ok(1)), Some(Ok(2)), Some(Ok(3))]);
    assert_eq!(*order.lock(), [(1, "in"), (1, "out"), (2, "in"), (2, "out"), (3, "in"), (3, "out")]);
    assert!(!crate::ai_accounts::must_not_wait());
    // One that panics says so, and the next still opens.
    let broken = tauri::async_runtime::block_on(off_the_window(|| -> Result<(), String> { panic!("test") }));
    assert_eq!(broken, Err(NOT_OPENED.into()));
    assert_eq!(tauri::async_runtime::block_on(off_the_window(|| Ok(4))), Ok(4));
}

#[test]
fn a_stuck_one_gives_its_turn_to_the_next() {
    let line = Arc::new(tauri::async_runtime::Mutex::new(()));
    let (free, stuck) = std::sync::mpsc::channel::<()>();
    let first = tauri::async_runtime::spawn(in_line(line.clone(), Duration::from_millis(300), move || {
        stuck.recv().unwrap();
        Ok(1)
    }));
    wait_for("the first has its turn", || line.try_lock().is_err());
    let asked = Instant::now();
    assert_eq!(tauri::async_runtime::block_on(in_line(line, Duration::from_secs(60), || Ok(2))), Ok(2));
    assert!(asked.elapsed() > Duration::from_millis(100), "it did wait");
    free.send(()).unwrap();
    assert_eq!(tauri::async_runtime::block_on(first).unwrap(), Ok(1));
}

/// Hard rule 4: the quit doesn't wait for ever for a start that is stuck, and
/// the child born after it is ended as it registers.
#[test]
fn a_child_born_after_a_quit_that_went_on_is_ended() {
    let (app, registry, dir, id) = (app(), registry(), tempfile::tempdir().unwrap(), new_id());
    let quit = Arc::new(Mutex::new(None));
    let kept = quit.clone();
    // After the last look, the gate held: the quit runs whole meanwhile.
    at_moment(&registry, MOMENTS, move |r| {
        let began = Instant::now();
        r.stop_opening();
        r.kill_all();
        *kept.lock() = Some(began.elapsed());
    });
    let refused = open(&registry, &app, dir.path(), Some(&id), Some(Box::new(|_| panic!("it has no row"))));
    assert_eq!(refused, Err(crate::pty::PTY_REGISTRY_CLOSED.into()));
    assert!(quit.lock().unwrap() < Duration::from_secs(10));
    assert!(!registry.contains(&id));
    #[cfg(unix)]
    {
        std::thread::sleep(Duration::from_millis(300));
        if let Some(pid) = std::fs::read_to_string(dir.path().join("born")).ok().and_then(|t| t.trim().parse::<i32>().ok()) {
            // SAFETY: signal 0 only asks whether the process is there.
            wait_for("its child is ended", || unsafe { libc::kill(pid, 0) } != 0);
        }
    }
}

/// A card's copy is about to go: a Try session being prepared in it is found
/// and starts nothing.
#[test]
fn a_try_session_being_prepared_is_found_and_stopped() {
    let (app, dir) = (app(), tempfile::tempdir().unwrap());
    let target = crate::try_session::TryTarget { workspace_id: "ws".into(), card_id: "c1".into(), lane: None };
    let folder = dir.path().to_path_buf();
    for moment in [2, 5, MOMENTS] {
        let registry = registry();
        let (inside, tried, id) = (folder.clone(), target.clone(), new_id());
        at_moment(&registry, moment, move |r| {
            assert_eq!(r.shell_tiles_in(&inside), 0, "it never keeps the copy busy");
            let found = r.try_sessions_matching(|s| s.cwd.as_deref() == Some(&*inside));
            assert_eq!(found.iter().map(|(_, t)| t).collect::<Vec<_>>(), [&tried]);
            r.kill_with(&found[0].0, true).unwrap();
            assert!(r.try_sessions_matching(|_| true).is_empty());
        });
        let cwd = Some(folder.to_string_lossy().into_owned());
        #[cfg(unix)]
        let (cmd, args) = ("/bin/sh", vec!["-c".to_string(), "sleep 60".into()]);
        #[cfg(windows)]
        let (cmd, args) = ("cmd.exe", vec!["/d".to_string(), "/c".into(), "ping -n 60 127.0.0.1 >nul".into()]);
        let refused = registry.open_tile(app.handle().clone(), cmd, args, cwd, None, intent(), 80, 24, Some(target.clone()), Some(id.clone()), None);
        assert_eq!(refused, Err(CLOSED_FIRST.into()), "moment {moment}");
        assert!(!registry.contains(&id));
    }
}

/// A tile in a project: nothing reads its folder before it is known to be there.
#[test]
fn a_tile_asks_for_its_folder_before_anything_reads_it() {
    let dir = tempfile::tempdir().unwrap();
    let gone = dir.path().join("site");
    assert_eq!(crate::pty_folder::there(gone.to_str()).unwrap_err(), format!("The folder {} isn't there any more, so nothing was started.", gone.display()));
    assert!([dir.path().to_str(), Some(""), None].into_iter().all(|folder| crate::pty_folder::there(folder).is_ok()));
    let source = include_str!("commands.rs");
    let body = &source[source.find("fn pty_open(").unwrap()..];
    let asked = body.find("pty_folder::there(cwd.as_deref())?").unwrap();
    for reads in ["refuse_terminal(", "ai_accounts::for_tile(", "KnowledgeMcpContext::new("] {
        assert!(asked < body.find(reads).unwrap(), "{reads}");
    }
}

/// portable-pty starts a program in the home folder when its own is gone:
/// a chat would then work somewhere nobody chose.
#[test]
fn a_terminal_whose_folder_is_gone_starts_nothing() {
    let app = app();
    // Gone before it is asked for, or while the terminal is being prepared.
    for moment in [1, MOMENTS] {
        let (registry, dir, id) = (registry(), tempfile::tempdir().unwrap(), new_id());
        let gone = dir.path().join("copy");
        std::fs::create_dir(&gone).unwrap();
        let folder = gone.clone();
        at_moment(&registry, moment, move |_| std::fs::remove_dir(&folder).unwrap());
        #[cfg(unix)]
        let (cmd, args) = ("/bin/sh", vec!["-c".to_string(), "exec sleep 60".into()]);
        #[cfg(windows)]
        let (cmd, args) = ("cmd.exe", vec!["/d".to_string(), "/c".into(), "ping -n 60 127.0.0.1 >nul".into()]);
        let cwd = Some(gone.to_string_lossy().into_owned());
        let refused = registry.open_tile(app.handle().clone(), cmd, args, cwd, None, intent(), 80, 24, None, Some(id.clone()), None);
        let there = registry.contains(&id);
        registry.kill_all();
        assert!(!there, "moment {moment}: it started in another folder");
        assert!(refused.unwrap_err().contains("isn't there any more"), "moment {moment}");
    }
}
