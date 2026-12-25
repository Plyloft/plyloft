use super::*;
use crate::process_table::Origin;
use std::cell::RefCell;

const S: u64 = 1_000_000_000;

#[derive(Default)]
struct Fake {
    procs: RefCell<HashMap<u32, (Listed, Option<Usage>, u32, &'static str)>>,
    job: Option<(Vec<u32>, u64)>,
    /// Who started each, by pid; the ids are the pids and 1 is the system.
    from: HashMap<u32, u32>,
    /// `None`: the system doesn't say who answers for a process.
    ours: Option<HashSet<u32>>,
    services: HashSet<u32>,
}

impl Processes for Fake {
    fn list(&mut self) -> Vec<Listed> {
        self.procs.borrow().values().map(|p| p.0).collect()
    }
    fn usage(&self, pid: u32) -> Option<Usage> {
        self.procs.borrow().get(&pid)?.1
    }
    fn session(&self, pid: u32) -> u32 {
        self.procs.borrow().get(&pid).map_or(0, |p| p.2)
    }
    fn name(&self, pid: u32) -> Option<String> {
        self.procs.borrow().get(&pid).map(|p| p.3.to_string())
    }
    fn job(&self, _root: u32) -> Option<(Vec<u32>, u64)> {
        self.job.clone()
    }
    fn origin(&self, pid: u32) -> Option<Origin> {
        Some(Origin { id: pid.into(), parent: (*self.from.get(&pid)?).into() })
    }
    fn ours(&self, pid: u32) -> Option<bool> {
        self.ours.as_ref().map(|ours| ours.contains(&pid))
    }
    fn service(&self, pid: u32) -> bool {
        self.services.contains(&pid)
    }
}

/// Plyloft is 10, its own group and session 10; the session's root 100.
struct Scene {
    fake: Fake,
    tree: Tree,
    strays: Strays,
    /// Plyloft's own part and the unplaced one, at the last look.
    apart: (Look, Look),
    before: Option<HashSet<u32>>,
}

impl Scene {
    fn new() -> Self {
        let mut s = Self { fake: Fake::default(), tree: Tree::default(), strays: Strays::default(), apart: Default::default(), before: None };
        s.put(10, 1, 10, 10, "plyloft", 1, 0, 0);
        s.put(100, 10, 100, 100, "claude", 5, S, 0);
        s
    }
    #[allow(clippy::too_many_arguments)]
    fn put(&mut self, pid: u32, ppid: u32, group: u32, session: u32, name: &'static str, born: u64, own: u64, reaped: u64) {
        let usage = Usage { born, own, reaped, memory: 100 };
        self.fake.procs.borrow_mut().insert(pid, (Listed { pid, ppid, group, mine: true }, Some(usage), session, name));
    }
    fn used(&mut self, pid: u32, own: u64, reaped: u64) {
        let mut procs = self.fake.procs.borrow_mut();
        let usage = procs.get_mut(&pid).unwrap().1.as_mut().unwrap();
        usage.own += own;
        usage.reaped += reaped;
    }
    fn end(&mut self, pid: u32) {
        self.fake.procs.borrow_mut().remove(&pid);
        for p in self.fake.procs.borrow_mut().values_mut().filter(|p| p.0.ppid == pid) {
            p.0.ppid = 1;
        }
    }
    fn look(&mut self) -> Option<Look> {
        let table = Table::of(self.fake.list());
        let around = Around { system: &self.fake, table: &table, before: self.before.as_ref(), own_groups: &[0, 1, 10], own_pid: 10, since: 5 * S, most: 50 * S };
        let mut claimed = HashSet::new();
        let look = self.tree.look(100, &around, &mut claimed);
        self.apart = self.strays.look(&around, &claimed);
        self.before = Some(table.pids());
        look
    }
    fn has(&self, pid: u32) -> bool {
        self.tree.seen.contains_key(&pid)
    }
}

#[test]
fn the_first_look_counts_nothing_and_the_next_only_what_is_new() {
    let mut s = Scene::new();
    s.put(101, 100, 101, 101, "Python", 6, 50 * S, 7 * S);
    assert_eq!(s.look().unwrap().work, 0, "what it used before Plyloft looked isn't now");
    s.used(101, 3 * S, 0);
    s.put(102, 101, 101, 101, "psql", 7, S, 0);
    let look = s.look().unwrap();
    assert_eq!(look.work, 4 * S);
    assert_eq!(look.memory, 300);
    let python = look.programs.iter().find(|p| p.name == "Python").unwrap();
    assert_eq!((python.work, python.memory), (3 * S, 100));
}

#[test]
fn children_nobody_saw_count_when_they_end() {
    let mut s = Scene::new();
    s.put(101, 100, 101, 101, "Python", 6, 0, 0);
    s.look();
    // Sixty psql came and went.
    s.used(101, S, 6 * S);
    let look = s.look().unwrap();
    assert_eq!(look.work, 7 * S);
    assert_eq!(look.programs.iter().find(|p| p.name == "Python").unwrap().work, 7 * S, "named by who ran them");
}

#[test]
fn a_seen_child_that_ends_is_not_counted_twice() {
    let mut s = Scene::new();
    s.put(101, 100, 101, 101, "bash", 6, 0, 0);
    s.look();
    s.put(102, 101, 101, 101, "cc", 7, 20 * S, 0);
    assert_eq!(s.look().unwrap().work, 20 * S);
    s.end(102);
    s.used(101, 0, 22 * S);
    assert_eq!(s.look().unwrap().work, 2 * S, "only what it used since the last look");
    // Its parent ended with it: it comes back one step further up.
    s.end(101);
    s.used(100, 0, 23 * S);
    assert_eq!(s.look().unwrap().work, S);
}

/// `ps` and `top` run as another user: their own time can't be read.
fn unreadable(s: &mut Scene, pid: u32, name: &'static str) {
    s.put(pid, 100, 100, 100, name, 6, 0, 0);
    s.fake.procs.borrow_mut().get_mut(&pid).unwrap().1 = None;
}

#[test]
fn a_ps_seen_by_one_look_takes_nothing_from_the_others() {
    let mut s = Scene::new();
    s.look();
    unreadable(&mut s, 101, "ps");
    s.look();
    s.end(101);
    // The tests that came and went beside it, and its own hundredths.
    s.used(100, 0, 6 * S);
    assert_eq!(s.look().unwrap().work, 6 * S);
}

#[test]
fn one_that_ran_for_long_takes_what_it_may_have_used_and_no_more() {
    let mut s = Scene::new();
    s.look();
    unreadable(&mut s, 101, "top");
    s.look();
    s.look();
    s.look();
    s.end(101);
    s.used(100, 0, 24 * S);
    assert_eq!(s.look().unwrap().work, 14 * S, "one core for the 10 s it was there before");
}

#[test]
fn one_older_than_plyloft_never_comes_back_as_a_peak() {
    let mut s = Scene::new();
    s.put(101, 100, 101, 101, "sudo", 6, 0, 0);
    s.fake.procs.borrow_mut().get_mut(&101).unwrap().1 = None;
    s.put(102, 101, 101, 101, "make", 7, 0, 0);
    s.look();
    assert!(s.has(102), "what it started is still followed");
    s.end(102);
    s.end(101);
    s.used(100, S, 600 * S);
    assert_eq!(s.look().unwrap().work, S);
}

/// Windows: the Job Object can't be read once, and can at the next look.
#[test]
fn a_job_that_failed_once_counts_no_interval_twice() {
    let mut s = Scene::new();
    s.put(101, 100, 0, 0, "node", 6, 0, 0);
    s.fake.job = Some((vec![100, 101], 40 * S));
    s.look();
    s.fake.job = None;
    s.used(101, 5 * S, 0);
    assert_eq!(s.look().unwrap().work, 5 * S);
    // 5 s each, and 1 s of children nobody saw.
    s.fake.job = Some((vec![100, 101], 51 * S));
    s.used(101, 5 * S, 0);
    assert_eq!(s.look().unwrap().work, 6 * S);
    s.fake.job = Some((vec![100, 101], 53 * S));
    assert_eq!(s.look().unwrap().work, 2 * S);
}

#[test]
fn a_detached_one_stays_only_on_proof() {
    let mut s = Scene::new();
    s.put(101, 100, 101, 101, "zsh", 6, 0, 0);
    s.put(102, 101, 102, 101, "emulator", 7, 0, 0);
    // A stranger, a child of the system with a group of its own.
    s.put(500, 1, 500, 500, "firefox", 3, 0, 0);
    // In Plyloft's own group and session: that says nothing of which session.
    s.put(501, 1, 10, 10, "helper", 3, 0, 0);
    s.look();
    assert!(s.has(102) && !s.has(500) && !s.has(501));
    // Seen before: it stays when its parent ends, with what it starts.
    s.end(101);
    s.put(103, 102, 103, 103, "adb", 8, 0, 0);
    // Never seen, but in the terminal session of one that was.
    s.put(104, 1, 104, 101, "postgres", 8, 2 * S, 0);
    s.used(102, S, 0);
    assert_eq!(s.look().unwrap().work, 3 * S);
    assert!(s.has(102) && s.has(103) && s.has(104) && !s.has(500));
    // Its session's last known one is gone: a new one there proves nothing.
    s.end(104);
    s.end(102);
    s.end(103);
    s.put(105, 1, 105, 101, "later", 9, S, 0);
    assert_eq!(s.look().unwrap().work, 0);
    assert!(!s.has(105));
}

#[test]
fn a_server_whose_starter_was_seen_is_the_sessions() {
    let mut s = Scene::new();
    s.fake.ours = Some(HashSet::from([300]));
    s.fake.from = HashMap::from([(100, 10), (101, 100), (300, 101)]);
    s.put(101, 100, 101, 101, "pytest", 6, 0, 0);
    s.look();
    // Between two looks it started a server and ended.
    s.end(101);
    s.put(300, 1, 300, 300, "postgres", 8, 4 * S, 0);
    assert_eq!(s.look().unwrap().work, 4 * S);
    assert!(s.has(300));
    assert_eq!(s.apart.1, Look::default());
}

/// `pg_ctl`: a double fork, a session of its own, the starter gone unseen.
#[test]
fn a_server_whose_starter_nobody_saw_is_counted_apart() {
    let mut s = Scene::new();
    s.fake.ours = Some(HashSet::from([300, 400]));
    s.fake.services = HashSet::from([400, 500]);
    // 299 came and went. 400 is the window's helper, 500 another app's.
    s.fake.from = HashMap::from([(100, 10), (300, 299), (301, 300), (400, 1), (500, 1)]);
    s.put(400, 1, 400, 400, "com.apple.WebKit.WebContent", 2, 0, 0);
    s.put(500, 1, 500, 500, "firefox", 2, 0, 0);
    s.look();
    s.put(300, 1, 300, 300, "postgres", 8, 4 * S, 0);
    s.put(301, 300, 301, 301, "psql", 8, S, 0);
    s.used(400, 2 * S, 0);
    s.used(500, 3 * S, 0);
    // Ended sessions come back in Plyloft's own children's time.
    s.used(10, S, 60 * S);
    assert_eq!(s.look().unwrap().work, 0);
    assert_eq!((s.apart.0.work, s.apart.1.work), (3 * S, 5 * S));
    s.used(300, S, 3 * S);
    s.look();
    assert_eq!((s.apart.0.work, s.apart.1.work), (0, 4 * S), "with what it waited for");
}

/// `(cmd &)`, `nohup cmd &`: macOS says "started by the system" of one that
/// starts its program after its parent ended.
#[test]
fn what_a_shell_leaves_behind_is_not_plyloft() {
    let mut s = Scene::new();
    s.fake.ours = Some(HashSet::from([300]));
    s.fake.from = HashMap::from([(100, 10), (300, 1)]);
    s.look();
    s.put(300, 1, 300, 300, "perl", 8, 4 * S, 0);
    s.look();
    assert_eq!((s.apart.0.work, s.apart.1.work), (0, 4 * S));
}

#[test]
fn a_strays_number_given_to_another_is_asked_again() {
    let mut s = Scene::new();
    s.fake.ours = Some(HashSet::new());
    s.fake.from = HashMap::from([(100, 10), (300, 299)]);
    s.put(300, 1, 300, 300, "firefox", 8, 0, 0);
    s.look();
    s.fake.ours = Some(HashSet::from([300]));
    s.put(300, 1, 300, 300, "postgres", 9, 4 * S, 0);
    s.look();
    s.used(300, 2 * S, 0);
    s.look();
    assert_eq!(s.apart.1.work, 2 * S);
}

/// 80 minutes of eight cores come back at once: they aren't of now.
#[test]
fn a_long_sudo_make_that_ends_is_no_peak() {
    let mut s = Scene::new();
    s.look();
    unreadable(&mut s, 101, "sudo");
    for _ in 0..121 {
        s.look();
    }
    s.end(101);
    s.used(100, S, 8 * 600 * S);
    assert_eq!(s.look().unwrap().work, S);
}

#[test]
fn without_the_systems_word_a_stranger_stays_one() {
    for ours in [None, Some(HashSet::new())] {
        let mut s = Scene::new();
        s.fake.ours = ours;
        s.fake.from = HashMap::from([(100, 10), (300, 299)]);
        s.look();
        s.put(300, 1, 300, 300, "postgres", 8, 4 * S, 0);
        s.look();
        assert_eq!(s.apart.1, Look::default());
    }
}

#[test]
fn a_number_given_to_another_process_is_not_the_old_one() {
    let mut s = Scene::new();
    s.put(101, 100, 101, 101, "zsh", 6, 0, 0);
    s.look();
    s.end(101);
    s.put(101, 1, 700, 700, "stranger", 9, 5 * S, 0);
    assert_eq!(s.look().unwrap().work, 0);
    assert!(!s.has(101));
    // The session's own number too: a new one starts from nothing.
    s.used(100, 5 * S, 0);
    s.fake.procs.borrow_mut().get_mut(&100).unwrap().1.as_mut().unwrap().born = 10;
    assert_eq!(s.look().unwrap().work, 0);
    s.end(100);
    assert_eq!(s.look(), None);
}

#[test]
fn a_parent_younger_than_its_child_is_not_its_parent() {
    let mut s = Scene::new();
    s.put(101, 100, 0, 0, "old", 2, 0, 0);
    s.look();
    assert!(!s.has(101));
}

#[test]
fn a_job_says_the_time_of_all_it_held() {
    let mut s = Scene::new();
    s.put(101, 1, 0, 0, "node", 6, 0, 0);
    s.fake.job = Some((vec![100, 101], 40 * S));
    assert_eq!(s.look().unwrap().work, 0);
    s.fake.job = Some((vec![100, 101], 49 * S));
    s.used(101, 2 * S, 0);
    let look = s.look().unwrap();
    assert_eq!(look.work, 9 * S);
    assert_eq!(look.programs.iter().find(|p| p.name == "node").unwrap().work, 2 * S);
}

/// The real system: a shell that runs short-lived busy children, and one left
/// behind by its parent.
#[cfg(target_os = "macos")]
#[test]
fn real_short_lived_and_detached_processes_are_counted() {
    use crate::process_table::{own_groups, System};
    use std::os::unix::process::CommandExt;
    let mut cmd = crate::platform::new_command("/bin/sh");
    cmd.args([
        "-c",
        "sleep 1; (sleep 20 & ) ; for i in 1 2 3 4 5 6; do /bin/sh -c 'n=0; while [ $n -lt 60000 ]; do n=$((n+1)); done'; done; sleep 20",
    ]);
    cmd.stdout(std::process::Stdio::null());
    cmd.process_group(0);
    let mut child = cmd.spawn().unwrap();
    let root = child.id();
    let mut system = System::new();
    let own = own_groups();
    let mut tree = Tree::default();
    let mut look = |before: Option<&HashSet<u32>>, tree: &mut Tree| {
        let table = Table::of(system.list());
        let around = Around { system: &system, table: &table, before, own_groups: &own, own_pid: std::process::id(), since: 0, most: u64::MAX };
        let look = tree.look(root, &around, &mut HashSet::new());
        (look, table.pids())
    };
    let (first, pids) = look(None, &mut tree);
    assert_eq!(first.unwrap().work, 0);
    let limit = std::time::Instant::now() + std::time::Duration::from_secs(60);
    // Not looked at while they run: they are all over by the next look.
    while std::time::Instant::now() < limit {
        std::thread::sleep(std::time::Duration::from_millis(500));
        if waited_for(root) > 100_000_000 && children_of(root) == ["sleep"] {
            break;
        }
    }
    let (then, _) = look(Some(&pids), &mut tree);
    let then = then.unwrap();
    crate::platform::kill_group(root as crate::platform::Pgid);
    let _ = child.wait();
    assert!(then.work > 100_000_000, "{then:?}");
    let sleeping = tree.seen.values().filter(|p| p.ppid == 1).count();
    assert_eq!(sleeping, 1, "the one left behind is still its: {:?}", tree.seen);
}

#[cfg(target_os = "macos")]
fn waited_for(pid: u32) -> u64 {
    crate::process_table::System::new().usage(pid).map_or(0, |u| u.reaped)
}

#[cfg(target_os = "macos")]
fn children_of(pid: u32) -> Vec<String> {
    let mut system = crate::process_table::System::new();
    let all = system.list();
    all.iter().filter(|p| p.ppid == pid).filter_map(|p| system.name(p.pid)).collect()
}
