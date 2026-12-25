use super::*;
use crate::process_table::{Listed, Usage};

const S: u64 = 1_000_000_000;
const MB: u64 = 1024 * 1024;

/// Sessions of one process each, on 10 cores.
#[derive(Default)]
struct Fake(HashMap<u32, (u64, u64)>);

impl Processes for Fake {
    fn list(&mut self) -> Vec<Listed> {
        self.0.keys().map(|&pid| Listed { pid, ppid: 2, group: pid, mine: true }).collect()
    }
    fn usage(&self, pid: u32) -> Option<Usage> {
        self.0.get(&pid).map(|&(born, own)| Usage { born, own, reaped: 0, memory: 300 * MB })
    }
    fn session(&self, pid: u32) -> u32 {
        pid
    }
    fn name(&self, pid: u32) -> Option<String> {
        Some(format!("program {pid}"))
    }
    fn job(&self, _root: u32) -> Option<(Vec<u32>, u64)> {
        None
    }
}

struct Scene {
    watch: Watch<Fake>,
    awake: u64,
    asleep: u64,
    ticks: Ticks,
    roots: Vec<Root>,
}

impl Scene {
    fn new(sessions: &[(&str, u32)]) -> Self {
        let roots: Vec<Root> =
            sessions.iter().map(|&(id, pid)| Root { id: id.into(), pid, kind: "provider-tile".into(), ..Root::default() }).collect();
        let fake = Fake(sessions.iter().map(|&(_, pid)| (pid, (1, 500 * S))).collect());
        let watch = Watch::new(fake, (10, 10), vec![0, 1]);
        let mut s = Self { watch, awake: 1_000, asleep: 0, ticks: [0; 4], roots };
        s.look(None);
        s
    }
    fn look(&mut self, _: Option<()>) -> MachineLoad {
        self.watch.look(self.awake, self.awake + self.asleep, Some(self.ticks), self.roots.clone())
    }
    /// `secs` pass with the computer at `percent` and each pid using that
    /// many cores.
    fn pass(&mut self, secs: u64, percent: u64, cores: &[(u32, f64)]) -> MachineLoad {
        self.awake += secs * 1000;
        self.ticks[0] += secs * percent;
        self.ticks[2] += secs * (100 - percent);
        for &(pid, cores) in cores {
            self.watch.system.0.get_mut(&pid).unwrap().1 += (cores * (secs * S) as f64) as u64;
        }
        self.look(None)
    }
    fn pass_for(&mut self, secs: u64, percent: u64, cores: &[(u32, f64)]) -> MachineLoad {
        (0..secs / 5).map(|_| self.pass(5, percent, cores)).last().unwrap()
    }
}

fn cores_of(load: &MachineLoad, id: &str) -> Option<f64> {
    load.sessions.iter().find(|s| s.id == id).and_then(|s| s.cores)
}

#[test]
fn each_session_says_its_cores_memory_and_programs() {
    let mut s = Scene::new(&[("a", 100), ("b", 200)]);
    let load = s.pass(5, 50, &[(100, 3.0), (200, 0.5)]);
    assert_eq!((load.cores, load.busy_cores, load.busy), (10, Some(5.0), false));
    assert_eq!(load.sessions.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["a", "b"], "the heaviest first");
    assert_eq!((cores_of(&load, "a"), cores_of(&load, "b")), (Some(3.0), Some(0.5)));
    assert_eq!(load.sessions[0].memory_bytes, 300 * MB);
    assert_eq!(load.sessions[0].programs, ["program 100"]);
}

#[test]
fn a_peak_is_not_a_busy_computer() {
    let mut s = Scene::new(&[("a", 100)]);
    s.pass_for(60, 20, &[(100, 1.0)]);
    assert!(!s.pass_for(40, 100, &[(100, 9.0)]).busy, "forty seconds");
    let load = s.pass_for(25, 100, &[(100, 9.0)]);
    assert!(load.busy);
    assert_eq!(load.heaviest.as_deref(), Some("a"));
}

#[test]
fn not_known_busy_before_a_minute_was_seen() {
    let mut s = Scene::new(&[("a", 100)]);
    assert!(!s.pass_for(50, 100, &[(100, 9.0)]).busy);
    assert!(s.pass_for(10, 100, &[(100, 9.0)]).busy);
}

#[test]
fn a_load_around_the_bar_does_not_come_and_go() {
    let mut s = Scene::new(&[("a", 100)]);
    assert!(s.pass_for(65, 95, &[(100, 5.0)]).busy);
    for _ in 0..20 {
        assert!(s.pass_for(15, 80, &[(100, 5.0)]).busy);
        assert!(s.pass_for(15, 92, &[(100, 5.0)]).busy);
    }
    assert!(!s.pass_for(60, 60, &[(100, 5.0)]).busy);
    assert!(!s.pass_for(60, 85, &[(100, 5.0)]).busy, "and back above the lower bar isn't a new one");
}

#[test]
fn a_load_from_elsewhere_names_no_session() {
    let mut s = Scene::new(&[("a", 100)]);
    let load = s.pass_for(65, 100, &[(100, 1.0)]);
    assert_eq!((load.busy, load.heaviest), (true, None));
    // The MacBook this was made for: two chats, 2.6 of 10 cores.
    let mut s = Scene::new(&[("a", 100), ("b", 200)]);
    let load = s.pass_for(65, 99, &[(100, 1.2), (200, 1.4)]);
    assert_eq!(load.heaviest.as_deref(), Some("b"));
}

#[test]
fn two_alike_do_not_change_places() {
    let mut s = Scene::new(&[("a", 100), ("b", 200)]);
    assert_eq!(s.pass_for(65, 100, &[(100, 4.0), (200, 3.5)]).heaviest.as_deref(), Some("a"));
    assert_eq!(s.pass_for(65, 100, &[(100, 3.5), (200, 4.0)]).heaviest.as_deref(), Some("a"));
    assert_eq!(s.pass_for(65, 100, &[(100, 1.0), (200, 6.0)]).heaviest.as_deref(), Some("b"));
}

#[test]
fn sleep_leaves_no_false_figure() {
    let mut s = Scene::new(&[("a", 100)]);
    assert!(s.pass_for(65, 100, &[(100, 8.0)]).busy);
    // An hour asleep, with some work done around it.
    s.asleep += 3_600_000;
    let woken = s.pass(5, 100, &[(100, 9.0)]);
    assert_eq!((woken.busy, woken.busy_cores, cores_of(&woken, "a")), (false, None, None));
    let next = s.pass(5, 30, &[(100, 2.0)]);
    assert_eq!((next.busy_cores, cores_of(&next, "a")), (Some(3.0), Some(2.0)));
}

#[test]
fn a_late_look_is_an_average_not_a_peak() {
    let mut s = Scene::new(&[("a", 100)]);
    s.pass(5, 50, &[(100, 2.0)]);
    let late = s.pass(37, 50, &[(100, 2.0)]);
    assert_eq!(cores_of(&late, "a"), Some(2.0));
    // A counter that jumps never says more than the computer has.
    let odd = s.pass(30, 50, &[(100, 5000.0)]);
    assert_eq!(cores_of(&odd, "a"), Some(10.0));
}

#[test]
fn a_session_that_ends_is_gone_and_a_new_one_is_told_at_its_first_look() {
    let mut s = Scene::new(&[("a", 100), ("b", 200)]);
    let load = s.pass_for(65, 100, &[(100, 8.0), (200, 0.5)]);
    let now = still_running(load, &HashSet::from(["b".to_string()]));
    assert_eq!((now.sessions.len(), now.heaviest), (1, None), "before the next look too");
    s.roots.remove(0);
    s.watch.system.0.insert(300, (7, 0));
    s.roots.push(Root { id: "c".into(), pid: 300, ..Root::default() });
    let load = s.pass(5, 100, &[(300, 4.0)]);
    assert_eq!(cores_of(&load, "c"), Some(4.0));
    assert!(!load.sessions.iter().any(|s| s.id == "a"));
    // Its process ended and nobody said so yet.
    s.watch.system.0.remove(&300);
    assert!(!s.pass(5, 100, &[]).sessions.iter().any(|s| s.id == "c"));
}

#[test]
fn two_at_a_time_on_a_core_are_not_two_cores() {
    let mut s = Scene::new(&[("a", 100)]);
    s.watch.cores = 8;
    s.watch.logical = 16;
    let load = s.pass(5, 50, &[(100, 8.0)]);
    assert_eq!((load.busy_cores, cores_of(&load, "a")), (Some(4.0), Some(4.0)));
}

#[test]
fn the_names_are_what_computes_then_what_fills_memory() {
    let p = |name: &str, work, memory| Program { name: name.into(), work, memory };
    let all = vec![p("zsh", 0, MB), p("java", 0, 900 * MB), p("Python", S, MB), p("qemu", 3 * S, MB), p("claude", 0, 400 * MB)];
    assert_eq!(heaviest(all, 5 * S), ["qemu", "Python", "java"]);
    assert_eq!(heaviest(vec![p("zsh", 0, MB)], 5 * S), Vec::<String>::new());
}

#[test]
fn a_cards_checks_are_one_and_carry_their_card() {
    let turn = checks_of("ws", "card");
    let step = step_started(4_000_001);
    let root = |pid| STEPS.lock().iter().find(|s| s.pid == pid).cloned().map(step_root);
    let of_card = root(4_000_001).unwrap();
    assert_eq!((of_card.id.as_str(), of_card.card_id.as_deref()), ("checks:ws:card", Some("card")));
    drop(step);
    assert_eq!(root(4_000_001), None);
    drop(turn);
    let _release = step_started(4_000_002);
    assert_eq!(root(4_000_002).unwrap().card_id, None);
}

#[test]
fn a_codex_server_says_whose_it_is() {
    let chat = codex_root("chat:ws:card".into(), 1);
    assert_eq!((chat.workspace_id.as_deref(), chat.card_id.as_deref()), (Some("ws"), Some("card")));
    let round = codex_root("ni:ws:area:round:builder".into(), 1);
    assert_eq!((round.workspace_id.as_deref(), round.card_id), (Some("ws"), None));
    let tile = codex_root("0b1c-tile".into(), 1);
    assert_eq!((tile.id.as_str(), tile.workspace_id), ("0b1c-tile", None));
}

/// The names of programs are for the window only.
#[test]
fn no_name_is_logged_or_written() {
    for (file, source) in [
        ("machine_load.rs", include_str!("machine_load.rs")),
        ("process_load.rs", include_str!("process_load.rs")),
        ("process_table.rs", include_str!("process_table.rs")),
    ] {
        let logs: Vec<&str> = source.lines().filter(|l| l.contains("log::")).collect();
        assert!(logs.iter().all(|l| l.contains("couldn't start")), "{file}: {logs:?}");
        for write in ["fs::write", "write_atomic", "File::create", "new_command"] {
            assert!(!source.contains(write), "{file} has {write}");
        }
    }
}

/// What a look costs with 1,000 processes more than this computer has, 300 of
/// them a session's: `cargo test --lib machine_load -- --ignored --nocapture`.
#[cfg(target_os = "macos")]
#[test]
#[ignore = "starts 1,000 processes"]
fn a_look_is_cheap_with_a_thousand_processes() {
    use std::os::unix::process::CommandExt;
    let crowd = |n: usize| {
        let mut cmd = crate::platform::new_command("/bin/sh");
        cmd.args(["-c", &format!("i=0; while [ $i -lt {n} ]; do sleep 120 & i=$((i+1)); done; wait")]);
        cmd.process_group(0).spawn().unwrap()
    };
    let mut crowds = [crowd(300), crowd(700)];
    std::thread::sleep(Duration::from_secs(8));
    let mut watch = Watch::new(process_table::System::new(), process_table::cores(), process_table::own_groups());
    let root = Root { id: "a".into(), pid: crowds[0].id(), ..Root::default() };
    let mut costs = Vec::new();
    let mut last = MachineLoad::default();
    for _ in 0..20 {
        let before = process_table::thread_ns();
        last = watch.look(os_clock::awake_ms(), os_clock::total_ms(), crate::machine_cpu::counters(), vec![root.clone()]);
        costs.push((process_table::thread_ns() - before) as f64 / 1e6);
        std::thread::sleep(Duration::from_millis(100));
    }
    for child in &mut crowds {
        crate::platform::kill_group(child.id() as crate::platform::Pgid);
        let _ = child.wait();
    }
    costs.sort_by(f64::total_cmp);
    let (median, worst) = (costs[10], costs[19]);
    println!(
        "{} processes: {median:.2} ms a look (worst {worst:.2}): {:.3}% of a core every 5 s, {:.3}% every 15 s",
        watch.listed, median / 50.0, median / 150.0
    );
    assert!(watch.listed > 1000 && last.sessions[0].memory_bytes > 100 * MB, "{last:?}");
    assert!(median < 25.0, "over 0.5% of a core every 5 s: {costs:?}");
}

/// `scripts/perf/load.mjs` against the real system: many short-lived
/// processes, and one left behind in a terminal session of its own.
#[cfg(any(target_os = "macos", windows))]
#[test]
#[ignore = "uses three cores for a minute"]
fn the_pretend_loads_read_true() {
    let script = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/perf/load.mjs");
    let node = std::env::var("NODE").unwrap_or_else(|_| "node".into());
    let start = |args: &[&str]| {
        let mut cmd = crate::platform::new_command(&node);
        crate::platform::own_group(cmd.arg(&script).args(args));
        let child = cmd.spawn().expect("node (its path can be in NODE)");
        crate::platform::adopt(&child);
        child
    };
    let mut watch = Watch::new(process_table::System::new(), process_table::cores(), process_table::own_groups());
    let mut look = |roots: &[Root]| {
        watch.look(os_clock::awake_ms(), os_clock::total_ms(), crate::machine_cpu::counters(), roots.to_vec())
    };
    let keeper = start(&["memory", "--mb", "200", "--seconds", "60"]);
    let root = |id: &str, child: &std::process::Child| Root { id: id.into(), pid: child.id(), ..Root::default() };
    let mut roots = vec![root("memory", &keeper)];
    look(&roots);
    let short = start(&["short", "--cores", "2", "--seconds", "50"]);
    // Its parent ends after 20 seconds; the session's own process stays.
    let detached = start(&["detached-kept", "--seconds", "50"]);
    roots.extend([root("short", &short), root("detached", &detached)]);
    let mut last = MachineLoad::default();
    for _ in 0..9 {
        std::thread::sleep(Duration::from_secs(5));
        last = look(&roots);
        println!("{:?}", last.sessions.iter().map(|s| (&s.id, s.cores, s.memory_bytes / MB, &s.programs)).collect::<Vec<_>>());
    }
    for child in [keeper, short, detached].iter_mut() {
        crate::platform::kill_group(child.id() as crate::platform::Pgid);
        let _ = child.wait();
    }
    // A computer with other work gives them less than they ask for.
    let cores = |id| cores_of(&last, id).unwrap_or_default();
    assert!((0.8..=3.0).contains(&cores("short")), "{last:?}");
    assert!((0.4..=1.2).contains(&cores("detached")), "{last:?}");
    assert!(cores("memory") < 0.1, "{last:?}");
    let held = last.sessions.iter().find(|s| s.id == "memory").unwrap().memory_bytes / MB;
    assert!((200..400).contains(&held), "{held} MB");
}
