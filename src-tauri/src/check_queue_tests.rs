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
    line.join("a2", check("a", &["/a", "/a/2"]));
    line.join("other name, same folder", check("b", &["/a"]));
    line.join("c1", check("c", &["/c"]));
    let mut held = line.started();
    assert_eq!(names(&held), ["a1", "c1"]);
    drop(held.remove(1));
    assert!(line.started().is_empty(), "a place is free, and nobody can use it yet");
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

/// Many threads change it together: what is told last is how it ended, and
/// no change is told before one that came earlier.
#[test]
fn changes_are_told_in_the_order_they_happen() {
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
