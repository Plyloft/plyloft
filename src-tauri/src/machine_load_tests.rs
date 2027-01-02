use super::*;
use crate::process_table::{Listed, Usage};

const S: u64 = 1_000_000_000;
const MB: u64 = 1024 * 1024;

/// Sessions of one process each, on 10 cores.
#[derive(Default)]
struct Fake(HashMap<u32, (u64, u64)>, HashSet<u32>);

impl Processes for Fake {
    fn list(&mut self) -> Vec<Listed> {
        self.0.keys().map(|&pid| Listed { pid, ppid: if self.1.contains(&pid) { 1 } else { 2 }, group: pid, mine: true }).collect()
    }
    fn usage(&self, pid: u32) -> Option<Usage> {
        self.0.get(&pid).map(|&(born, own)| Usage { born, own, reaped: 0, memory: 300 * MB })
    }
    fn session(&self, pid: u32) -> u32 {
        pid
    }
    fn name(&self, pid: u32) -> Option<String> {
        Some(if pid == 600 { "rustc".into() } else { format!("program {pid}") })
    }
    fn job(&self, _root: u32) -> Option<(Vec<u32>, u64)> {
        None
    }
    /// Those left behind, by one nobody saw.
    fn origin(&self, pid: u32) -> Option<process_table::Origin> {
        Some(process_table::Origin { id: pid.into(), parent: 77 })
    }
    fn ours(&self, pid: u32) -> Option<bool> {
        Some(self.1.contains(&pid))
    }
    fn place(&self, pid: u32) -> Option<Place> {
        match pid {
            700..=799 => Some(Place::App("Browser".into())),
            800..=899 => Some(Place::Simulator),
            _ => None,
        }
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
        let fake = Fake(sessions.iter().map(|&(_, pid)| (pid, (1, 500 * S))).collect(), HashSet::new());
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

/// On Windows: a tenth of a second each, so no look has a name for them.
#[test]
fn work_with_no_name_is_said_in_words_and_none_is_not() {
    use crate::process_load::ENDED;
    let program = |name: &str, work| Program { name: name.into(), work, memory: 0 };
    assert_eq!(heaviest(vec![program("node", S), program(ENDED, 9 * S)], 5 * S), [ENDED, "node"]);
    assert_eq!(heaviest(vec![program("node", S), program(ENDED, S / 10)], 5 * S), ["node"]);
}

/// The computer's figure and a session's can be compared, and are of now.
#[test]
fn while_the_figures_are_open_all_are_of_the_same_last_seconds() {
    let mut s = Scene::new(&[("a", 100)]);
    s.pass_for(65, 100, &[(100, 8.0)]);
    s.watch.watched = true;
    let load = s.pass_for(10, 40, &[(100, 2.0)]);
    assert_eq!((load.busy_cores, cores_of(&load, "a")), (Some(4.0), Some(2.0)));
    assert!(load.busy, "the line is still about its minute");
    assert!(load.said_cores.unwrap() > 6.0, "{load:?}");
}

/// Opened after a heavy half minute, and with a session that starts
/// meanwhile: rows can be added up and compared.
#[test]
fn every_open_figure_is_of_one_window_and_together_they_are_the_computers() {
    let mut s = Scene::new(&[("a", 100)]);
    s.watch.system.0.insert(700, (1, 0));
    s.pass_for(30, 90, &[(100, 8.0)]);
    s.watch.watched = true;
    s.pass(5, 90, &[(100, 8.0), (700, 0.5)]);
    for secs in [1, 1, 3, 3, 3, 3] {
        let load = s.pass(secs, 25, &[(100, 1.0), (700, 1.5)]);
        assert_eq!((load.busy_cores, cores_of(&load, "a"), load.beside[0].cores), (Some(2.5), Some(1.0), Some(1.5)), "{secs}");
    }
    s.watch.system.0.insert(300, (7, 0));
    s.roots.push(Root { id: "c".into(), pid: 300, ..Root::default() });
    for _ in 0..5 {
        let load = s.pass(3, 60, &[(100, 1.0), (700, 1.5), (300, 3.5)]);
        let sum = cores_of(&load, "a").unwrap() + cores_of(&load, "c").unwrap() + load.beside[0].cores.unwrap();
        assert!((sum - load.busy_cores.unwrap()).abs() <= 0.1, "{sum} {load:?}");
    }
}

#[test]
fn waking_forgets_what_a_session_did() {
    let mut s = Scene::new(&[("a", 600)]);
    assert_eq!(s.pass_for(10, 50, &[(600, 3.0)]).sessions[0].doing, [Doing::Building]);
    s.asleep += 3_600_000;
    assert_eq!(s.pass(5, 50, &[(600, 3.0)]).sessions[0].doing, []);
    assert_eq!(s.pass(5, 50, &[(600, 3.0)]).sessions[0].doing, [Doing::Building]);
}

#[test]
fn what_runs_beside_plyloft_is_named_only_while_the_figures_are_open() {
    let mut s = Scene::new(&[("a", 100)]);
    for pid in [700, 701, 800, 950] {
        s.watch.system.0.insert(pid, (1, 900 * S));
    }
    let all = [(100, 1.0), (700, 1.0), (701, 0.5), (800, 2.0), (950, 1.0)];
    assert!(s.pass(5, 60, &all).beside.is_empty());
    s.watch.watched = true;
    let first = s.pass(5, 60, &all);
    assert!(first.beside.iter().all(|b| b.cores.is_none()), "what it used before isn't now: {first:?}");
    let load = s.pass(3, 60, &all);
    let told: Vec<_> = load.beside.iter().map(|b| (b.kind, b.name.as_deref(), b.cores, b.memory_bytes / MB)).collect();
    assert_eq!(told, [(BesideKind::Simulator, None, Some(2.0), 300), (BesideKind::App, Some("Browser"), Some(1.5), 600)]);
    // Closed, nothing is followed any more.
    s.watch.watched = false;
    assert!(s.pass(5, 60, &all).beside.is_empty() && s.watch.beside.is_empty());
}

#[test]
fn without_a_session_the_open_figures_still_say_what_runs() {
    let mut s = Scene::new(&[]);
    s.watch.system.0.insert(700, (1, 0));
    assert!(s.pass(5, 60, &[(700, 2.0)]).beside.is_empty() && s.watch.listed == 0, "nobody looks: nothing is listed");
    s.watch.watched = true;
    s.pass(5, 60, &[(700, 2.0)]);
    let load = s.pass(3, 60, &[(700, 2.0)]);
    assert_eq!((load.sessions.len(), load.beside[0].cores), (0, Some(2.0)));
}

#[test]
fn better_or_worse_is_said_only_when_it_is_clear() {
    let mut s = Scene::new(&[("a", 100)]);
    assert_eq!(s.pass_for(30, 20, &[]).trend, None, "nothing to compare with");
    s.pass_for(30, 20, &[]);
    assert_eq!(s.pass_for(15, 30, &[]).trend, None);
    assert_eq!(s.pass_for(15, 90, &[]).trend, Some(Trend::Up));
    s.pass_for(60, 90, &[]);
    assert_eq!(s.pass_for(15, 90, &[]).trend, None);
    assert_eq!(s.pass_for(15, 40, &[]).trend, Some(Trend::Down));
}

#[test]
fn what_a_session_does_outlasts_a_pause_and_then_goes() {
    let mut uses = Use::new();
    let mut at = 0;
    let mut look = |uses: &mut Use, doing: &[(Doing, u64)]| {
        at += 5_000;
        uses.add(Look { doing: doing.to_vec(), ..Look::default() }, at, Some(at - 5_000), 5 * S, 50 * S);
        uses.doing()
    };
    assert_eq!(look(&mut uses, &[(Doing::Testing, S), (Doing::Building, 9 * S)]), [Doing::Building, Doing::Testing]);
    assert_eq!(look(&mut uses, &[]), [Doing::Building, Doing::Testing]);
    for _ in 0..7 {
        look(&mut uses, &[(Doing::Database, S / 10)]);
    }
    assert_eq!(look(&mut uses, &[]), [], "over, and a little is not worth a word");
}

#[test]
fn opening_the_figures_looks_at_once_and_closing_them_slows_down() {
    let shared = Shared::default();
    let now = 100_000;
    assert_eq!(shared.pace(now), HIDDEN);
    shared.asked(now, false);
    assert_eq!(shared.pace(now), SHOWN);
    shared.load.lock().busy = true;
    assert_eq!(shared.pace(now), WHILE_BUSY);
    shared.asked(now, true);
    assert_eq!(shared.pace(now), Duration::ZERO);
    shared.first_looks.store(FIRST_LOOKS - 1, Ordering::Relaxed);
    shared.asked(now + 3_000, true);
    assert_eq!(shared.pace(now + 3_000), AT_ONCE, "asking again doesn't start over");
    shared.first_looks.store(0, Ordering::Relaxed);
    assert_eq!(shared.pace(now + 3_000), WATCHED);
    shared.asked(now + 20_000, false);
    assert_eq!(shared.pace(now + 20_000), WHILE_BUSY);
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
    assert_eq!((load.busy, load.says, load.heaviest), (true, Some(Says::Others), None));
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

/// The line would say "other programs" of a load that was the session's.
#[test]
fn after_the_heavy_session_ends_nothing_is_said_until_a_minute_without_it() {
    let mut s = Scene::new(&[("a", 100), ("b", 200)]);
    let load = s.pass_for(65, 100, &[(100, 8.0), (200, 0.5)]);
    assert!(load.busy);
    assert!(!still_running(load, &HashSet::from(["b".to_string()])).busy, "before the next look too");
    s.roots.remove(0);
    assert!(!s.pass_for(50, 100, &[(200, 0.5)]).busy);
    let still = s.pass_for(15, 100, &[(200, 0.5)]);
    assert_eq!((still.says, still.heaviest), (Some(Says::Others), None), "a minute measured without it");
}

#[test]
fn a_light_session_that_ends_takes_no_line_away() {
    let mut s = Scene::new(&[("a", 100), ("b", 200)]);
    s.pass_for(65, 100, &[(100, 8.0), (200, 0.2)]);
    s.roots.remove(1);
    assert_eq!(s.pass(5, 100, &[(100, 8.0)]).heaviest.as_deref(), Some("a"));
}

#[test]
fn a_small_one_that_ends_takes_no_true_line_away() {
    let mut s = Scene::new(&[("a", 100), ("b", 200)]);
    let load = s.pass_for(65, 100, &[(100, 8.0), (200, 1.5)]);
    let now = still_running(load, &HashSet::from(["a".to_string()]));
    assert_eq!((now.says, now.heaviest.as_deref()), (Some(Says::Session), Some("a")), "before the next look too");
    s.roots.remove(1);
    for i in 0..13 {
        let load = s.pass(5, 100, &[(100, 9.0)]);
        assert_eq!((load.says, load.heaviest.as_deref()), (Some(Says::Session), Some("a")), "{i}");
    }
}

/// A check that ends every 45 seconds, beside the session that weighs.
#[test]
fn checks_that_come_and_go_do_not_keep_it_silent() {
    let mut s = Scene::new(&[("a", 100)]);
    let mut told = 0;
    for n in 0..12u32 {
        let (pid, id) = (300 + n, format!("checks {n}"));
        s.watch.system.0.insert(pid, (7, 0));
        s.roots.push(Root { id, pid, ..Root::default() });
        for _ in 0..8 {
            told += u32::from(s.pass(5, 100, &[(100, 8.0), (pid, 1.5)]).heaviest.as_deref() == Some("a"));
        }
        s.roots.pop();
        told += u32::from(s.pass(5, 100, &[(100, 9.0)]).heaviest.as_deref() == Some("a"));
    }
    println!("named in {told} of 108 looks");
    assert!(told >= 96, "all but the first minute: {told} of 108 looks");
}

/// Its share is still in the last minute: nobody else is blamed for it.
#[test]
fn while_the_ended_one_weighed_most_nothing_is_said() {
    let mut s = Scene::new(&[("a", 100), ("b", 200)]);
    s.pass_for(40, 100, &[(100, 8.0), (200, 1.2)]);
    s.roots.remove(0);
    let load = s.pass_for(25, 100, &[(200, 1.2)]);
    assert_eq!((load.says, load.heaviest), (None, None));
    assert_eq!(s.pass_for(60, 100, &[(200, 0.2)]).says, Some(Says::Others));
}

#[test]
fn an_episode_that_goes_on_after_the_named_one_ends_is_told_again() {
    let mut s = Scene::new(&[("a", 100), ("b", 200)]);
    assert!(s.pass_for(65, 95, &[(100, 6.0), (200, 3.0)]).busy);
    s.roots.remove(0);
    assert_eq!(s.pass_for(50, 80, &[(200, 5.0)]).says, None);
    let load = s.pass_for(20, 80, &[(200, 5.0)]);
    assert_eq!((load.says, load.heaviest.as_deref()), (Some(Says::Session), Some("b")), "it never went under 75");
    // One that did end needs a new one.
    s.roots.clear();
    s.pass_for(65, 60, &[]);
    s.roots.push(Root { id: "b".into(), pid: 200, ..Root::default() });
    assert!(!s.pass_for(65, 80, &[(200, 5.0)]).busy);
}

#[test]
fn a_session_that_hardly_weighs_is_not_named() {
    let ids = ["a", "b", "c", "d", "e"];
    let all: Vec<(&str, u32)> = ids.iter().enumerate().map(|(i, id)| (*id, 100 + i as u32)).collect();
    let each: Vec<(u32, f64)> = all.iter().map(|&(_, pid)| (pid, 0.5)).collect();
    let mut s = Scene::new(&all);
    let load = s.pass_for(65, 100, &each);
    assert_eq!((load.says, load.heaviest), (Some(Says::Together), None), "2.5 cores in five sessions");
    // On a bigger computer a core is little: it takes a tenth.
    let mut s = Scene::new(&[("a", 100), ("b", 200), ("c", 300), ("d", 400)]);
    (s.watch.cores, s.watch.logical) = (24, 24);
    let load = s.pass_for(65, 100, &[(100, 1.5), (200, 1.5), (300, 1.5), (400, 1.5)]);
    assert_eq!(load.says, Some(Says::Together));
}

#[test]
fn a_server_no_session_can_be_named_for_is_said_as_that() {
    let mut s = Scene::new(&[("a", 100)]);
    s.watch.system.0.insert(900, (9, 0));
    s.watch.system.1.insert(900);
    let load = s.pass_for(65, 100, &[(100, 0.1), (900, 6.0)]);
    assert_eq!((load.says, load.heaviest.clone()), (Some(Says::Unplaced), None));
    let part = load.unplaced.clone().unwrap();
    assert_eq!((part.cores, part.programs), (Some(6.0), vec!["program 900".to_string()]));
    assert_eq!(cores_of(&load, "a"), Some(0.1));
}

#[test]
fn old_figures_are_not_known_and_nothing_is_busy() {
    let mut s = Scene::new(&[("a", 100)]);
    let load = s.pass_for(65, 100, &[(100, 8.0)]);
    let running = HashSet::from(["a".to_string()]);
    let now = of_now(load.clone(), 30_000, &running);
    assert!(now.busy && !now.reading, "the slowest pace");
    let old = of_now(load.clone(), 61_000, &running);
    assert_eq!((old.busy, old.busy_cores, old.reading, old.sessions.len()), (false, None, true, 0));
    // Reading is not "no session".
    assert!(of_now(MachineLoad::default(), 0, &running).reading);
    assert!(!of_now(MachineLoad::default(), 0, &HashSet::new()).reading);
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
        ("process_doing.rs", include_str!("process_doing.rs")),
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
    let crowd = |n: usize, then: &str| {
        let mut cmd = crate::platform::new_command("/bin/sh");
        cmd.args(["-c", &format!("i=0; while [ $i -lt {n} ]; do sleep 120 & i=$((i+1)); done; {then}")]);
        cmd.process_group(0).spawn().unwrap()
    };
    // The 700 are left to the system, as other apps' are.
    let mut crowds = [crowd(300, "wait"), crowd(700, "exit")];
    std::thread::sleep(Duration::from_secs(8));
    let mut watch = Watch::new(process_table::System::new(), process_table::cores(), process_table::own_groups());
    let root = Root { id: "a".into(), pid: crowds[0].id(), ..Root::default() };
    // As with the figures open: `WATCHED=1`.
    watch.watched = std::env::var_os("WATCHED").is_some();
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

/// Servers left behind as `pg_ctl` leaves them, and work with `ps` always
/// beside it: what is told against what the system says was used.
#[cfg(target_os = "macos")]
#[test]
#[ignore = "uses three cores for a minute"]
fn the_hard_loads_are_told() {
    let script = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/perf/load.mjs");
    let node = std::env::var("NODE").unwrap_or_else(|_| "node".into());
    let start = |kind: &str| {
        let mut cmd = crate::platform::new_command(&node);
        crate::platform::own_group(cmd.arg(&script).args([kind, "--seconds", "50"]));
        cmd.spawn().expect("node (its path can be in NODE)")
    };
    for kind in ["server", "servers", "left", "nohup", "beside-ps"] {
        let system = process_table::System::of_the_app_that_runs_this();
        let mut watch = Watch::new(system, process_table::cores(), process_table::own_groups());
        let idle = start("memory");
        let mut roots = vec![Root { id: "idle".into(), pid: idle.id(), ..Root::default() }];
        let before = Table::of(process_table::System::new().list()).pids();
        let mut look = |roots: &[Root]| {
            let load = watch.look(os_clock::awake_ms(), os_clock::total_ms(), crate::machine_cpu::counters(), roots.to_vec());
            let session = watch.sessions.get("it").map_or(0, |s| s.uses.total) as f64 / 1e9;
            // Without what else goes on in the app that runs this.
            let (unplaced, plyloft) = watch.strays.used_by_new(&watch.system, &before, "node");
            (load, session, plyloft as f64 / 1e9, unplaced as f64 / 1e9)
        };
        look(&roots);
        let it = start(kind);
        roots.push(Root { id: "it".into(), pid: it.id(), ..Root::default() });
        let mut told = Default::default();
        for _ in 0..9 {
            std::thread::sleep(Duration::from_secs(5));
            told = look(&roots);
        }
        let waited = process_table::System::new().usage(it.id()).map_or(0.0, |u| (u.own + u.reaped) as f64 / 1e9);
        for mut child in [idle, it] {
            crate::platform::kill_group(child.id() as crate::platform::Pgid);
            let _ = child.wait();
        }
        let (load, session, plyloft, unplaced): (MachineLoad, f64, f64, f64) = told;
        println!("{kind}: in 45 s the session {session:.1} CPU-s (the system says {waited:.1} of what it waited for), Plyloft itself {plyloft:.1}, not known whose {unplaced:.1}; {:?}", load.unplaced);
        match kind {
            "server" | "left" | "nohup" => assert!(unplaced > 15.0, "one busy server for 45 s"),
            // Each lives less than a look: only the one there now.
            "servers" => assert!(unplaced > 0.0),
            _ => assert!(session > waited * 0.8, "{session} of {waited}"),
        }
    }
}
