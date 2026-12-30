use super::*;
use std::sync::mpsc::{channel, Receiver, Sender};

struct Line {
    queue: CheckQueue,
    tx: Sender<(&'static str, Place)>,
    rx: Receiver<(&'static str, Place)>,
}

fn check(workspace: &str, checkouts: &[&str]) -> Check {
    Check { workspace_id: workspace.into(), checkouts: checkouts.iter().map(PathBuf::from).collect() }
}

impl Line {
    fn new(places: usize) -> Self {
        let (tx, rx) = channel();
        Self { queue: CheckQueue::new(places), tx, rx }
    }
    fn join(&self, name: &'static str, check: Check) -> u64 {
        let tx = self.tx.clone();
        self.queue.join(check, move |place| tx.send((name, place)).unwrap())
    }
    fn started(&self) -> Vec<(&'static str, Place)> {
        self.rx.try_iter().collect()
    }
}

fn names(started: &[(&'static str, Place)]) -> Vec<&'static str> {
    started.iter().map(|(name, _)| *name).collect()
}

#[test]
fn one_at_a_time_in_order_and_a_dropped_place_starts_the_next() {
    let line = Line::new(1);
    line.join("a", check("w", &["/w"]));
    let b = line.join("b", check("w", &["/w"]));
    let c = line.join("c", check("x", &["/x"]));
    let first = line.started();
    assert_eq!(names(&first), ["a"]);
    assert_eq!((line.queue.position(b), line.queue.position(c)), (1, 2));
    assert_eq!(serde_json::to_value(line.queue.status()).unwrap(), serde_json::json!({"running": ["w"], "waiting": 2}));
    drop(first);
    let second = line.started();
    assert_eq!(names(&second), ["b"]);
    assert_eq!((line.queue.position(b), line.queue.position(c)), (0, 1));
    drop(second);
    assert_eq!(names(&line.started()), ["c"]);
    assert_eq!(line.queue.status(), Status::default());
}

#[test]
fn a_shared_checkout_is_used_by_one_at_a_time_and_its_wait_takes_no_place() {
    let line = Line::new(2);
    line.join("a1", check("a", &["/a", "/a/1"]));
    let a2 = line.join("a2", check("a", &["/a", "/a/2"]));
    let b = line.join("other name, same folder", check("b", &["/a"]));
    line.join("c1", check("c", &["/c"]));
    let mut held = line.started();
    assert_eq!(names(&held), ["a1", "c1"]);
    assert_eq!(line.queue.waits_for(b), None, "no place is free: it waits for one");
    drop(held.remove(1));
    assert!(line.started().is_empty(), "a place is free, and nobody can use it yet");
    assert_eq!(line.queue.waits_for(a2).as_deref(), Some("a"));
    assert_eq!(line.queue.waits_for(b).as_deref(), Some("a"));
    line.join("d1", check("d", &["/d"]));
    held.extend(line.started());
    assert_eq!(names(&held), ["a1", "d1"], "the ones that wait for /a hold nobody else up");
    drop(held.remove(0));
    held.extend(line.started());
    assert_eq!(names(&held), ["d1", "a2"]);
    drop(held.remove(1));
    assert_eq!(names(&line.started()), ["other name, same folder"]);
}

/// `middle` shares one folder with the running one and another with the
/// last: the last doesn't pass it, or `middle` could wait for ever.
#[test]
fn nobody_passes_one_it_shares_a_checkout_with() {
    let line = Line::new(3);
    line.join("first", check("a", &["/a"]));
    line.join("middle", check("b", &["/a", "/b"]));
    line.join("last", check("c", &["/b"]));
    let first = line.started();
    assert_eq!(names(&first), ["first"]);
    drop(first);
    let middle = line.started();
    assert_eq!(names(&middle), ["middle"]);
    drop(middle);
    assert_eq!(names(&line.started()), ["last"]);
}

#[test]
fn changing_the_number_while_checks_wait() {
    let line = Line::new(1);
    for (name, ws) in [("a", "/a"), ("b", "/b"), ("c", "/c"), ("d", "/d")] {
        line.join(name, check(ws, &[ws]));
    }
    let mut held = line.started();
    line.queue.set_places(3);
    held.extend(line.started());
    assert_eq!(names(&held), ["a", "b", "c"]);
    line.queue.set_places(1);
    assert_eq!(line.queue.status().running.len(), 3, "nothing running is stopped");
    held.truncate(1);
    assert!(line.started().is_empty(), "one still runs, and there is one place");
    held.clear();
    assert_eq!(names(&line.started()), ["d"]);
    line.queue.set_places(0);
    line.join("e", check("e", &[]));
    assert_eq!(names(&line.started()), ["e"], "never fewer than one place");
}

#[test]
fn nothing_starts_once_plyloft_quits() {
    let line = Line::new(1);
    line.join("a", check("a", &[]));
    line.join("b", check("b", &[]));
    let a = line.started();
    line.queue.close();
    drop(a);
    line.join("c", check("c", &[]));
    assert!(line.started().is_empty());
    assert_eq!(line.queue.status(), Status::default());
}

#[test]
fn one_that_leaves_the_line_never_starts_and_holds_up_nobody() {
    let line = Line::new(2);
    line.join("a", check("a", &["/a"]));
    let b = line.join("b", check("b", &["/a", "/b"]));
    let c = line.join("c", check("c", &["/b"]));
    let first = line.started();
    assert_eq!(names(&first), ["a"]);
    assert_eq!(line.queue.position(c), 2);
    assert!(line.queue.leave(b));
    let next = line.started();
    assert_eq!(names(&next), ["c"], "only the one that left was in its way");
    assert!(!line.queue.leave(b) && !line.queue.leave(c), "one that runs isn't in line");
    drop((first, next));
    assert!(line.started().is_empty());
    assert_eq!(line.queue.status(), Status::default());
}

/// The one that asked went away right when the place came: it goes back.
#[test]
fn a_place_nobody_takes_any_more_goes_to_the_next() {
    let queue = CheckQueue::new(1);
    let (tx, rx) = channel::<Place>();
    drop(rx);
    queue.join(check("a", &[]), move |place| drop(tx.send(place)));
    let (tx, rx) = channel();
    queue.join(check("b", &[]), move |place| drop(tx.send(place)));
    assert!(rx.try_recv().is_ok());
}

/// Many threads change it together: it is told by one at a time, and what is
/// told last is how it ended.
#[test]
fn it_is_told_by_one_at_a_time_and_last_of_how_it_ended() {
    for _ in 0..50 {
        let queue = CheckQueue::new(8);
        let told = Arc::new(Mutex::new(Vec::new()));
        let seen = told.clone();
        let busy = Arc::new(std::sync::atomic::AtomicBool::new(false));
        queue.on_change(move |status| {
            assert!(!busy.swap(true, std::sync::atomic::Ordering::SeqCst), "one at a time");
            // Room for a later change to overtake this one.
            std::thread::yield_now();
            seen.lock().push(status);
            busy.store(false, std::sync::atomic::Ordering::SeqCst);
        });
        std::thread::scope(|scope| {
            for n in 0..8 {
                let queue = &queue;
                scope.spawn(move || queue.join(check(&n.to_string(), &[]), drop));
            }
        });
        assert_eq!(told.lock().last(), Some(&Status::default()));
    }
}

#[test]
fn a_link_or_a_folder_inside_names_the_same_checkout() {
    let dir = tempfile::tempdir().unwrap();
    let repo = dir.path().join("repo");
    std::fs::create_dir_all(repo.join("web/src")).unwrap();
    std::fs::create_dir_all(repo.join(".git")).unwrap();
    // A card's copy has a `.git` file.
    let copy = repo.join(".plyloft-worktrees/card");
    std::fs::create_dir_all(&copy).unwrap();
    std::fs::write(copy.join(".git"), "gitdir: x").unwrap();
    let root = checkout_of(&repo);
    assert_eq!(checkout_of(&repo.join("web/src")), root);
    assert_ne!(checkout_of(&copy), root);
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&repo, dir.path().join("link")).unwrap();
        assert_eq!(checkout_of(&dir.path().join("link/web")), root);
    }
    let gone = dir.path().join("gone");
    assert_eq!(checkout_of(&gone), gone);
}

/// The name and the shape `checkQueueIpc.ts` listens for.
#[test]
fn the_window_hears_a_change() {
    use tauri::Listener;
    let app = tauri::test::mock_builder().build(tauri::test::mock_context(tauri::test::noop_assets())).unwrap();
    let (tx, rx) = channel();
    app.listen_any("check-queue://changed", move |event| tx.send(event.payload().to_string()).unwrap());
    let line = Line::new(1);
    line.queue.tell_window(app.handle().clone());
    line.join("a", check("w", &[]));
    let told: serde_json::Value = serde_json::from_str(&rx.recv_timeout(std::time::Duration::from_secs(5)).unwrap()).unwrap();
    assert_eq!(told, serde_json::json!({"running": ["w"], "waiting": 0}));
}
