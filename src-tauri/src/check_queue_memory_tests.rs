//! The line and memory: a pretend reader and a clock moved by hand.

use super::*;
use crate::check_memory::{ALONE, APART, LONGEST};
use crate::memory_facts::MemoryFacts;
use std::sync::mpsc::{channel, Receiver, Sender};

const GB: u64 = 1024 * 1024 * 1024;

struct Line {
    queue: CheckQueue,
    /// Seconds, and the gigabytes available.
    at: Arc<Mutex<(u64, u64)>>,
    tx: Sender<(&'static str, Place)>,
    rx: Receiver<(&'static str, Place)>,
}

fn line(places: usize, every: Option<Duration>) -> Line {
    let at = Arc::new(Mutex::new((0, 8)));
    let (reads, clock) = (at.clone(), at.clone());
    let watch = Watch {
        read: Box::new(move || {
            Some((MemoryFacts { total_bytes: 16 * GB, available_bytes: reads.lock().1 * GB, ..Default::default() }, None))
        }),
        now: Box::new(move || Duration::from_secs(clock.lock().0)),
        every,
    };
    let (tx, rx) = channel();
    Line { queue: CheckQueue::watching(places, watch), at, tx, rx }
}

impl Line {
    fn join(&self, name: &'static str) -> u64 {
        self.join_in(name, name)
    }
    fn join_in(&self, name: &'static str, workspace: &str) -> u64 {
        let tx = self.tx.clone();
        let check = Check { workspace_id: workspace.into(), checkouts: vec![workspace.into()] };
        self.queue.join(check, move |place| tx.send((name, place)).unwrap())
    }
    fn memory(&self, gigabytes: u64) {
        self.at.lock().1 = gigabytes;
    }
    /// `seconds` go by, with a look at each.
    fn pass(&self, seconds: u64) {
        for _ in 0..seconds {
            self.at.lock().0 += 1;
            self.queue.look_again();
        }
    }
    fn started(&self) -> Vec<(&'static str, Place)> {
        self.rx.try_iter().collect()
    }
    fn nobody(&self) -> bool {
        self.started().is_empty()
    }
}

fn names(started: &[(&'static str, Place)]) -> Vec<&'static str> {
    started.iter().map(|(name, _)| *name).collect()
}

#[test]
fn with_room_a_check_starts_at_once() {
    let line = line(1, None);
    line.join("a");
    assert_eq!(names(&line.started()), ["a"]);
}

#[test]
fn a_new_check_waits_while_one_runs_and_starts_when_memory_is_back() {
    let line = line(2, None);
    line.join("a");
    let running = line.started();
    line.memory(1);
    let b = line.join("b");
    assert!(!line.queue.is_held(b), "one low reading says nothing");
    line.pass(5);
    assert!(line.queue.is_held(b));
    assert_eq!(serde_json::to_value(line.queue.status()).unwrap(), serde_json::json!({"running": ["a"], "waiting": 1, "held": 1}));
    line.pass(300);
    assert!(line.nobody());
    assert_eq!(line.queue.status().running, ["a"], "the running one is left alone");
    line.memory(6);
    line.pass(9);
    assert!(line.nobody(), "not on the first good reading");
    line.pass(3);
    assert_eq!(names(&line.started()), ["b"]);
    drop(running);
}

#[test]
fn a_short_peak_only_delays_it() {
    let line = line(1, None);
    line.memory(1);
    let a = line.join("a");
    line.pass(2);
    line.memory(6);
    assert!(line.nobody() && !line.queue.is_held(a));
    line.pass(1);
    assert_eq!(names(&line.started()), ["a"]);
}

#[test]
fn alone_it_waits_a_short_while_and_beside_another_the_longest() {
    let line = line(2, None);
    line.memory(1);
    line.join("a");
    line.join("b");
    line.pass(ALONE.as_secs() - 1);
    assert!(line.nobody());
    line.pass(1);
    let mut held = line.started();
    assert_eq!(names(&held), ["a"], "one of them, not both");
    line.pass(LONGEST.as_secs() - ALONE.as_secs() - 1);
    assert!(line.nobody());
    line.pass(1);
    held.extend(line.started());
    assert_eq!(names(&held), ["a", "b"], "counted from when memory first held it");
}

#[test]
fn those_that_waited_the_longest_start_one_at_a_time() {
    let line = line(4, None);
    line.join("a");
    let mut held = line.started();
    line.memory(1);
    for name in ["b", "c", "d"] {
        line.join(name);
    }
    line.pass(LONGEST.as_secs());
    held.extend(line.started());
    assert_eq!(names(&held), ["a", "b"]);
    line.pass(APART.as_secs() - 1);
    assert!(line.nobody());
    line.pass(1);
    held.extend(line.started());
    assert_eq!(names(&held), ["a", "b", "c"]);
    line.pass(APART.as_secs());
    held.extend(line.started());
    assert_eq!(names(&held), ["a", "b", "c", "d"]);
}

#[test]
fn start_anyway_starts_that_one_and_no_other() {
    let line = line(2, None);
    line.memory(1);
    let a = line.join("a");
    let b = line.join("b");
    let c = line.join("c");
    let same = line.join_in("same", "a");
    assert!(!line.queue.start_anyway(b), "nothing said yet, nothing to press");
    line.pass(5);
    assert!(line.queue.is_held(a) && line.queue.is_held(b));
    assert!(!line.queue.is_held(c), "it waits for a place");
    assert!(!line.queue.is_held(same), "it waits for a's folder");
    assert!(line.queue.start_anyway(b));
    let held = line.started();
    assert_eq!(names(&held), ["b"]);
    line.pass(5);
    assert!(line.queue.is_held(a) && line.nobody());
    assert!(!line.queue.is_held(c), "one place is free, and a is first");
    assert!(!line.queue.start_anyway(b), "it runs already");
}

/// All four waited: they don't fill memory again together.
#[test]
fn when_memory_is_back_they_start_one_after_the_other() {
    let line = line(4, None);
    line.memory(1);
    for name in ["a", "b", "c"] {
        line.join(name);
    }
    line.pass(5);
    line.memory(6);
    line.pass(11);
    let mut held = line.started();
    assert_eq!(names(&held), ["a"]);
    line.pass(8);
    assert!(line.nobody());
    line.pass(5);
    held.extend(line.started());
    assert_eq!(names(&held), ["a", "b"]);
}

#[test]
fn the_window_is_told_only_of_changes() {
    let line = line(1, None);
    let told = Arc::new(Mutex::new(Vec::new()));
    let seen = told.clone();
    line.queue.on_change(move |status| seen.lock().push((status.running.len(), status.waiting, status.held)));
    line.memory(1);
    line.join("a");
    line.pass(ALONE.as_secs() + 5);
    assert_eq!(*told.lock(), [(0, 1, 0), (0, 1, 1), (1, 0, 0)]);
}

#[test]
fn a_reader_that_does_not_answer_holds_nobody() {
    let (tx, rx) = channel();
    let queue = CheckQueue::watching(1, Watch { read: Box::new(|| None), now: Box::new(|| Duration::ZERO), every: None });
    queue.join(Check { workspace_id: "w".into(), checkouts: vec![] }, move |place| tx.send(place).unwrap());
    assert!(rx.try_recv().is_ok());
}

/// With the real thread: nothing else happens in the line, and it wakes.
#[test]
fn it_wakes_by_itself_and_stops_looking_afterwards() {
    let line = line(1, Some(Duration::from_millis(2)));
    line.memory(1);
    let a = line.join("a");
    let until = |what: &dyn Fn() -> bool| {
        let end = std::time::Instant::now() + Duration::from_secs(20);
        while !what() {
            assert!(std::time::Instant::now() < end);
            line.at.lock().0 += 1;
            std::thread::sleep(Duration::from_millis(5));
        }
    };
    until(&|| line.queue.is_held(a));
    line.memory(8);
    until(&|| !line.queue.status().running.is_empty());
    assert_eq!(names(&line.started()), ["a"]);
    until(&|| !line.queue.0.state.lock().looking);
}

#[test]
fn quitting_ends_the_wait() {
    let line = line(1, Some(Duration::from_millis(2)));
    line.memory(1);
    line.join("a");
    assert!(line.queue.0.state.lock().looking);
    line.queue.close();
    let end = std::time::Instant::now() + Duration::from_secs(20);
    while line.queue.0.state.lock().looking {
        assert!(std::time::Instant::now() < end);
        std::thread::sleep(Duration::from_millis(2));
    }
    assert!(line.nobody());
}
