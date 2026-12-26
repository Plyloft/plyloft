use super::super::folder_read::checks::tile;
use super::*;
use std::time::Instant;

fn registry(config: &Path) -> CoordinationRegistry {
    CoordinationRegistry::new(config.into()).unwrap()
}
fn open(registry: &CoordinationRegistry, folder: &Path, pty: &str) -> String {
    let id = registry.begin_in(tile(folder), None).unwrap();
    registry.mark_spawned(&id, pty.into(), Some(7)).unwrap();
    id
}
fn close(registry: &CoordinationRegistry, pty: &str) {
    registry.end_by_pty(pty, SessionStatus::Killed, None, Some("closed".into()), |_| None, true).unwrap();
}
fn of(registry: &CoordinationRegistry, id: &str) -> SessionRecord {
    registry.snapshot().sessions.into_iter().find(|s| s.id == id).unwrap()
}
/// What a launch after this one would read.
fn on_disk(config: &Path) -> CoordinationState {
    serde_json::from_slice(&std::fs::read(coordination_path(config)).unwrap()).unwrap()
}
fn soon(what: &str, mut ok: impl FnMut() -> bool) {
    let until = Instant::now() + Duration::from_secs(20);
    while !ok() {
        assert!(Instant::now() < until, "timed out: {what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}
fn noted(registry: &CoordinationRegistry) -> usize {
    registry.inner.closing.lock().len()
}

/// A write under way holds the record for as long as the disk takes.
#[test]
fn a_close_never_waits_for_the_disk_and_keeps_its_time_and_its_word() {
    let (config, folder) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let registry = registry(config.path());
    let id = open(&registry, folder.path(), "p1");
    let writing = registry.inner.state.lock();
    let asked = Instant::now();
    close(&registry, "p1");
    assert!(asked.elapsed() < Duration::from_secs(1), "the window waited for the disk");
    let closed_by = now_millis();
    // Its program's own end is heard before the close is saved.
    let heard = {
        let registry = registry.clone();
        std::thread::spawn(move || registry.finish_by_pty("p1", Some(0)))
    };
    std::thread::sleep(Duration::from_millis(100));
    drop(writing);
    heard.join().unwrap().unwrap();
    soon("the end is saved", || on_disk(config.path()).sessions.iter().any(|s| s.id == id && s.status == SessionStatus::Killed));
    let session = of(&registry, &id);
    assert_eq!((session.status, session.exit_code, session.pty_id.as_deref()), (SessionStatus::Killed, None, None));
    assert_eq!(session.error.as_deref(), Some("closed"));
    assert!(session.ended_at.unwrap() <= closed_by, "when it was closed, not when it was saved");
    soon("nothing stays noted", || noted(&registry) == 0);
}

/// The next change, whoever makes it, finds the closes before it done.
#[test]
fn whatever_comes_after_a_close_finds_it_done() {
    let (config, folder) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let registry = registry(config.path());
    let ids = ["p1", "p2", "p3"].map(|pty| open(&registry, folder.path(), pty));
    {
        let _writing = registry.inner.state.lock();
        close(&registry, "p2");
        close(&registry, "p1");
    }
    let new = open(&registry, folder.path(), "p4");
    let state = on_disk(config.path());
    let status = |id: &str| state.sessions.iter().find(|s| s.id == id).unwrap().status;
    assert_eq!(ids.each_ref().map(|id| status(id)), [SessionStatus::Killed, SessionStatus::Killed, SessionStatus::Running]);
    assert_eq!(status(&new), SessionStatus::Running);
}

#[test]
fn a_quit_right_after_a_close_saves_both_and_waits_no_longer_than_its_limit() {
    let (config, folder) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let registry = registry(config.path());
    let [closed, running] = ["p1", "p2"].map(|pty| open(&registry, folder.path(), pty));
    {
        // The disk doesn't answer: the quit goes on.
        let _writing = registry.inner.state.lock();
        close(&registry, "p1");
        let asked = Instant::now();
        registry.interrupt_at_quit("quit", Duration::from_millis(200));
        assert!(asked.elapsed() >= Duration::from_millis(200) && asked.elapsed() < Duration::from_secs(5));
    }
    registry.interrupt_at_quit("quit", Duration::from_secs(20));
    let state = on_disk(config.path());
    let status = |id: &str| state.sessions.iter().find(|s| s.id == id).unwrap().status;
    assert_eq!((status(&closed), status(&running)), (SessionStatus::Killed, SessionStatus::Interrupted));
}

/// A write that fails loses nothing: the next one takes the close along.
#[test]
fn a_close_that_could_not_be_saved_goes_with_the_next_change() {
    let (config, folder) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let registry = registry(config.path());
    let id = open(&registry, folder.path(), "p1");
    let path = coordination_path(config.path());
    let (dir, aside) = (path.parent().unwrap().to_path_buf(), config.path().join("aside"));
    std::fs::rename(&dir, &aside).unwrap();
    std::fs::write(&dir, b"not a folder").unwrap();
    assert!(registry.transition(None, |_| Ok(())).is_err(), "the fixture's disk takes writes");
    registry.end_by_pty("p1", SessionStatus::Killed, None, None, |_| Some("abc".into()), true).unwrap();
    std::thread::sleep(Duration::from_millis(200));
    assert_eq!((of(&registry, &id).status, noted(&registry)), (SessionStatus::Running, 1));
    std::fs::remove_file(&dir).unwrap();
    std::fs::rename(&aside, &dir).unwrap();
    registry.transition(None, |_| Ok(())).unwrap();
    assert_eq!((of(&registry, &id).status, noted(&registry)), (SessionStatus::Killed, 0));
    // Its folder's commit is asked for then, too.
    soon("the commit is saved", || on_disk(config.path()).sessions.iter().any(|s| s.id == id && s.head_revision.as_deref() == Some("abc")));
}

#[test]
fn a_close_of_a_terminal_without_a_record_writes_nothing() {
    let config = tempfile::tempdir().unwrap();
    let registry = registry(config.path());
    let before = std::fs::metadata(coordination_path(config.path())).unwrap().modified().unwrap();
    close(&registry, "nobody");
    soon("it is let go", || noted(&registry) == 0);
    assert_eq!(std::fs::metadata(coordination_path(config.path())).unwrap().modified().unwrap(), before);
}
