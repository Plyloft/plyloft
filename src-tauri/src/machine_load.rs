//! 1.187.0: what each session of Plyloft makes this computer do, and which
//! one weighs most when the computer is really busy. It only reads: nothing
//! is stopped, slowed or given another priority.
//!
//! One thread looks for the whole app (`process_table.rs` reads,
//! `process_load.rs` says whose a process is), never on the main thread and
//! with no child process: every [`WATCHED`] while the figures are open,
//! after two looks [`AT_ONCE`] when they open, every [`WHILE_BUSY`] while the
//! computer is busy, every [`SHOWN`] while the window is on screen, every
//! [`HIDDEN`] otherwise. Without a session, and with the figures closed, no
//! process is listed. What runs beside Plyloft is looked at only while they
//! are open.
//!
//! The names of programs stay in memory, and only those of the last look:
//! never logged, never written to disk.

use crate::check_memory;
use crate::machine_cpu::{percent, Ticks};
use crate::process_load::{Around, Doing, Look, Outside, Program, Strays, Table, Tree};
use crate::process_table::{self, Place, Processes};
use crate::session_mark::{self, Mark};
use crate::watchdog::os_clock;
use parking_lot::Mutex;
use serde::Serialize;
use std::cell::RefCell;
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::OnceLock;
use std::thread::JoinHandle;
use std::time::Duration;
use tauri::{AppHandle, Manager};

const WATCHED: Duration = Duration::from_secs(3);
/// What runs beside Plyloft needs two looks to have a figure.
const AT_ONCE: Duration = Duration::from_secs(1);
const FIRST_LOOKS: u64 = 3;
const WHILE_BUSY: Duration = Duration::from_secs(5);
const SHOWN: Duration = Duration::from_secs(15);
const HIDDEN: Duration = Duration::from_secs(30);
/// The window asks every 5 s while it is on screen.
const ASKED_FOR: u64 = 12_000;

/// A session's figure is its average over this long, over [`MINUTE`] while
/// the computer is busy.
const RECENT: u64 = 20_000;
/// While the figures are open all of them, the computer's too, are of the
/// same last seconds, and never of what was before they were opened: they
/// can be compared and added up, and follow what goes on.
const NOW: u64 = 10_000;
/// What a session does is said of this long: a build that starts a test
/// between two looks doesn't change its words each time.
const DID: u64 = 30_000;
/// And only when it took a tenth of a core in it.
const WORTH_SAYING: f64 = 0.1;
/// Better or worse: this long against what is known of the minute before it,
/// when that is long enough, and by this many points of a hundred.
const LATELY: u64 = 15_000;
const BEFORE: u64 = 30_000;
const CLEARLY: u8 = 15;
/// Busy is the average of a whole minute at [`BUSY`]% or more. On 10 cores
/// that leaves less than one free, so whatever starts waits; a build's peaks
/// and pauses average less, and one that lasts seconds doesn't get there. It
/// is over when a minute averages under [`CALM`]%: in between, whatever it
/// was stays, so a load around 90% doesn't come and go.
const MINUTE: u64 = 60_000;
const BUSY: u8 = 90;
const CALM: u8 = 75;
/// Looks don't fall on the minute.
const ALMOST: u64 = 5_000;
/// The sessions are named as the load when together they use a fifth of what
/// is used, and until they use less than a tenth. Below that the person would
/// close a chat for nothing.
const OURS: f64 = 0.20;
const STILL_OURS: f64 = 0.10;
/// Another session takes the first one's place when it uses half as much
/// again, so two alike don't change places at every look.
const CLEARLY_MORE: f64 = 1.5;
/// A session is named only from one core and a tenth of the computer: under
/// that, ending it would free nothing the person would notice. One already
/// named stays down to three quarters of it.
const WORTH_NAMING: f64 = 1.0;
const WORTH_NAMING_OF_ALL: f64 = 0.10;
const STILL_WORTH: f64 = 0.75;
/// Older figures say nothing of now. The slowest pace is half of it.
const TOO_OLD: u64 = 60_000;

/// A process Plyloft started for a session, a card's checks or its own work.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Root {
    pub id: String,
    pub pid: u32,
    /// The coordination record's `execution_kind`, `codex-app` or `checks`.
    pub kind: String,
    pub workspace_id: Option<String>,
    pub card_id: Option<String>,
    /// What a server it leaves behind is known by (macOS, terminals only).
    pub mark: Option<Mark>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionLoad {
    pub id: String,
    pub kind: String,
    pub workspace_id: Option<String>,
    pub card_id: Option<String>,
    /// `None` until two looks can be compared.
    pub cores: Option<f64>,
    pub memory_bytes: u64,
    /// The heaviest, three at most: names only.
    pub programs: Vec<String>,
    /// What it does, the most of it first; empty when no program says it.
    pub doing: Vec<Doing>,
}

/// What a busy computer is said to be busy with.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Says {
    /// `heaviest`.
    Session,
    /// The sessions, none of which stands out.
    Together,
    /// What started in Plyloft, from a session nobody can name.
    Unplaced,
    /// Little of it is seen in the sessions. Never "not your sessions": a
    /// server that left its session can be hidden in the rest.
    Others,
}

/// A part of the load that is no session's.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Part {
    pub cores: Option<f64>,
    pub memory_bytes: u64,
    pub programs: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum BesideKind {
    App,
    Simulator,
    SearchIndex,
}

/// What runs beside Plyloft.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BesideLoad {
    pub kind: BesideKind,
    /// An app's.
    pub name: Option<String>,
    pub cores: Option<f64>,
    pub memory_bytes: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Trend {
    Up,
    Down,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MachineLoad {
    /// This computer's.
    pub cores: usize,
    /// All that runs on it; `None` when not known.
    pub busy_cores: Option<f64>,
    /// Of those, what sessions and checks that ended since used.
    pub ended_cores: f64,
    /// It has been for a minute.
    pub busy: bool,
    /// While it is; `None` when what weighed most has just ended.
    pub says: Option<Says>,
    /// With [`Says::Session`], which.
    pub heaviest: Option<String>,
    /// What that uses, over the minute it is said of.
    pub said_cores: Option<f64>,
    /// `check_memory`'s word, macOS's own among what it reads; `None` when
    /// not known.
    pub memory: Option<check_memory::Word>,
    /// Bytes this computer has; 0 when not known.
    pub memory_total: u64,
    /// The figures are open, and all of the same seconds since.
    pub live: bool,
    pub trend: Option<Trend>,
    /// Sessions run, and there is no figure of now yet.
    pub reading: bool,
    /// The heaviest first.
    pub sessions: Vec<SessionLoad>,
    /// Plyloft's own window and work.
    pub plyloft: Option<Part>,
    pub unplaced: Option<Part>,
    /// While the figures are open, the heaviest first. What can't be read
    /// (the system's own, other users') isn't in it.
    pub beside: Vec<BesideLoad>,
}

/// A figure that only grows, at each look.
struct Track<T>(VecDeque<(u64, T)>);

impl<T: Copy> Track<T> {
    fn new() -> Self {
        Self(VecDeque::new())
    }
    fn push(&mut self, at: u64, value: T) {
        self.0.push_back((at, value));
        // The last one a minute old or more stays: averages start there.
        while self.0.get(1).is_some_and(|(next, _)| at.saturating_sub(*next) >= MINUTE) {
            self.0.pop_front();
        }
    }
    /// When the last one is.
    fn last_at(&self) -> u64 {
        self.0.back().map_or(0, |(at, _)| *at)
    }
    /// The first of the last `long` and the last one, when they differ.
    fn over(&self, long: u64) -> Option<(u64, T, T)> {
        let &(end, last) = self.0.back()?;
        let from = self.0.iter().rev().skip(1).find(|(at, _)| end.saturating_sub(*at) >= long);
        let &(start, first) = from.or_else(|| self.0.front())?;
        (end > start).then_some((end - start, first, last))
    }
}

impl Track<u64> {
    /// What was added after `from`, as if it had grown evenly between looks.
    fn after(&self, from: u64) -> u64 {
        let Some(&(_, last)) = self.0.back() else { return 0 };
        let next = self.0.iter().position(|(at, _)| *at > from);
        let then = match next {
            None => last,
            Some(0) => self.0[0].1,
            Some(i) => {
                let ((a, was), (b, is)) = (self.0[i - 1], self.0[i]);
                was + (is.saturating_sub(was) as f64 * (from - a) as f64 / (b - a) as f64) as u64
            }
        };
        last.saturating_sub(then)
    }
}

/// What a session, or a part that is none's, uses.
struct Use {
    work: Track<u64>,
    total: u64,
    memory: u64,
    programs: Vec<String>,
    /// At each look of the last [`DID`]: how long it is of, and what for.
    did: VecDeque<(u64, u64, Vec<(Doing, u64)>)>,
}

impl Use {
    fn new() -> Self {
        Self { work: Track::new(), total: 0, memory: 0, programs: Vec::new(), did: VecDeque::new() }
    }

    fn doing(&self) -> Vec<Doing> {
        let span: u64 = self.did.iter().map(|(_, over, _)| over).sum();
        let mut all: Vec<(Doing, u64)> = Vec::new();
        for &(doing, work) in self.did.iter().flat_map(|(_, _, did)| did) {
            match all.iter_mut().find(|(other, _)| *other == doing) {
                Some((_, sum)) => *sum += work,
                None => all.push((doing, work)),
            }
        }
        all.retain(|(_, work)| *work as f64 >= span as f64 * WORTH_SAYING);
        all.sort_by_key(|&(doing, work)| (std::cmp::Reverse(work), doing));
        all.into_iter().map(|(doing, _)| doing).collect()
    }

    /// `most`: what the whole computer can do in `over` ns.
    fn add(&mut self, look: Look, awake: u64, previous: Option<u64>, over: u64, most: u64) {
        // New since the last look: its time starts there.
        if let (true, Some(previous)) = (self.work.0.is_empty() && look.work > 0, previous) {
            self.work.push(previous, self.total);
        }
        // More than the computer can do is a counter's mistake.
        self.total += look.work.min(most);
        self.work.push(awake, self.total);
        self.memory = look.memory;
        self.programs = heaviest(look.programs, over);
        // Across a sleep nobody knows how long it took.
        if over > 0 {
            self.did.push_back((awake, over, look.doing));
        }
        while self.did.len() > 1 && self.did.front().is_some_and(|(at, ..)| at + DID < awake) {
            self.did.pop_front();
        }
    }
}

struct Session {
    root: Root,
    tree: Tree,
    uses: Use,
}

/// The three names worth saying: what computes, then what fills memory.
fn heaviest(mut programs: Vec<Program>, over_ns: u64) -> Vec<String> {
    const MB: u64 = 1024 * 1024;
    let computes = |p: &Program| p.work.saturating_mul(20) >= over_ns.max(1);
    programs.retain(|p| computes(p) || p.memory >= 100 * MB);
    programs.sort_by(|a, b| {
        let key = |p: &Program| (computes(p), if computes(p) { p.work } else { p.memory });
        key(b).cmp(&key(a)).then_with(|| a.name.cmp(&b.name))
    });
    programs.truncate(3);
    programs.into_iter().map(|p| p.name).collect()
}

pub struct Watch<S: Processes> {
    system: S,
    cores: usize,
    logical: usize,
    own_groups: Vec<u32>,
    sessions: HashMap<String, Session>,
    strays: Strays,
    /// Plyloft's own part and the unplaced one, while a session runs.
    parts: Option<(Use, Use)>,
    /// The person has the figures open.
    watched: bool,
    outside: Outside,
    beside: HashMap<Place, Use>,
    memory: Option<check_memory::Word>,
    memory_total: u64,
    machine: Track<Ticks>,
    /// The computer's too, since the figures were opened: what they are of.
    open: Track<Ticks>,
    busy: bool,
    says: Option<Says>,
    heaviest: Option<String>,
    /// What the sessions that ended in the last minute had used.
    ended: Vec<Track<u64>>,
    /// Busy when the minute was started again: it isn't over until a whole
    /// one is under [`CALM`].
    still: bool,
    before: Option<HashSet<u32>>,
    /// The two clocks at the last look (`watchdog::os_clock`): neither
    /// follows the time of day.
    last: Option<(u64, u64)>,
    listed: usize,
}

impl<S: Processes> Watch<S> {
    pub fn new(system: S, (cores, logical): (usize, usize), own_groups: Vec<u32>) -> Self {
        Self {
            system,
            cores,
            logical,
            own_groups,
            sessions: HashMap::new(),
            strays: Strays::default(),
            parts: None,
            watched: false,
            outside: Outside::default(),
            beside: HashMap::new(),
            memory: None,
            memory_total: 0,
            machine: Track::new(),
            open: Track::new(),
            busy: false,
            says: None,
            heaviest: None,
            ended: Vec::new(),
            still: false,
            before: None,
            last: None,
            listed: 0,
        }
    }

    /// One look, at `awake` and `total` ms.
    pub fn look(&mut self, awake: u64, total: u64, ticks: Option<Ticks>, roots: Vec<Root>) -> MachineLoad {
        let last = self.last.replace((awake, total));
        // The computer slept: what was measured across it says nothing.
        let slept = last.is_some_and(|(a, t)| total.saturating_sub(t).abs_diff(awake.saturating_sub(a)) > 250);
        if slept {
            self.start_again();
            self.still = false;
            self.ended.clear();
            let parts = self.parts.iter_mut().flat_map(|(a, b)| [a, b]);
            for uses in self.sessions.values_mut().map(|s| &mut s.uses).chain(parts) {
                uses.work = Track::new();
                uses.did.clear();
            }
            self.forget_beside();
            self.open = Track::new();
        }
        let gone = self.look_at_sessions(awake, last.map(|(a, _)| a).filter(|_| !slept), roots);
        // The one the line was about: what it did is still in the computer's
        // last minute, so that starts again.
        if gone.iter().any(|s| self.heaviest.as_ref() == Some(&s.root.id)) {
            self.still = self.busy;
            self.start_again();
        }
        self.ended.extend(gone.into_iter().map(|s| s.uses.work));
        self.ended.retain(|work| work.last_at() + MINUTE > awake);
        match ticks {
            Some(ticks) => self.machine.push(awake, ticks),
            None => self.machine = Track::new(),
        }
        match ticks.filter(|_| self.watched) {
            Some(ticks) => self.open.push(awake, ticks),
            None => self.open = Track::new(),
        }
        self.judge();
        self.told()
    }

    /// Nothing is known of the computer until it was measured again.
    fn start_again(&mut self) {
        self.machine = Track::new();
        self.busy = false;
        self.says = None;
        self.heaviest = None;
    }

    fn forget_beside(&mut self) {
        self.outside = Outside::default();
        self.beside.clear();
    }

    /// Answers the sessions that ended.
    fn look_at_sessions(&mut self, awake: u64, previous: Option<u64>, roots: Vec<Root>) -> Vec<Session> {
        let ids: HashSet<&str> = roots.iter().map(|r| r.id.as_str()).collect();
        let over: Vec<String> = self.sessions.keys().filter(|id| !ids.contains(id.as_str())).cloned().collect();
        let mut gone: Vec<Session> = over.iter().filter_map(|id| self.sessions.remove(id)).collect();
        // With the figures open, what runs beside Plyloft is still a question.
        if roots.is_empty() && !self.watched {
            self.before = None;
            self.strays = Strays::default();
            self.parts = None;
            self.forget_beside();
            self.listed = 0;
            return gone;
        }
        let table = Table::of(self.system.list());
        self.listed = table.len();
        let over = previous.map_or(0, |p| awake.saturating_sub(p)).saturating_mul(1_000_000);
        let most = over.saturating_mul(self.logical as u64);
        let around = Around {
            system: &self.system,
            table: &table,
            before: self.before.as_ref(),
            own_groups: &self.own_groups,
            own_pid: std::process::id(),
            since: over,
            most,
            watched: self.watched,
        };
        self.strays.sort(&around);
        let mut claimed = HashSet::new();
        for root in roots {
            let mut session = self.sessions.remove(&root.id).unwrap_or_else(|| Session {
                root: root.clone(),
                tree: Tree::default(),
                uses: Use::new(),
            });
            // Its own process is over: so is the session.
            let marked = root.mark.map(|mark| self.strays.marked(mark)).unwrap_or_default();
            let Some(look) = session.tree.look(root.pid, &marked, &around, &mut claimed) else {
                gone.push(session);
                continue;
            };
            session.uses.add(look, awake, previous, over, most);
            session.root = root;
            self.sessions.insert(session.root.id.clone(), session);
        }
        let (plyloft, unplaced) = self.strays.look(&around, &claimed);
        let parts = self.parts.get_or_insert_with(|| (Use::new(), Use::new()));
        parts.0.add(plyloft, awake, previous, over, most);
        parts.1.add(unplaced, awake, previous, over, most);
        if self.watched {
            let mut before = std::mem::take(&mut self.beside);
            for found in self.outside.look(&around, &claimed, &self.strays) {
                let mut uses = before.remove(&found.place).unwrap_or_else(Use::new);
                let look = Look { work: found.work.unwrap_or(0), memory: found.memory, ..Look::default() };
                uses.add(look, awake, previous, over, most);
                self.beside.insert(found.place, uses);
            }
        } else {
            self.outside = Outside::default();
            self.beside.clear();
        }
        self.before = Some(table.pids());
        gone
    }

    /// What the figures are of, while they are closed.
    fn window(&self) -> u64 {
        if self.busy { MINUTE } else { RECENT }
    }

    /// The figure told of a session or a part. Open, what started meanwhile
    /// counts over the whole time too, as it does in the computer's figure.
    fn told_cores(&self, uses: &Use) -> Option<f64> {
        if !self.watched {
            return self.cores_of(uses, self.window());
        }
        let (span, ..) = self.open.over(NOW)?;
        let from = self.open.last_at().saturating_sub(span);
        (uses.work.0.len() > 1).then(|| self.in_cores(uses.work.after(from), span))
    }

    fn trend(&self) -> Option<Trend> {
        let (span, first, last) = self.machine.over(LATELY)?;
        let from = self.machine.last_at().saturating_sub(span);
        let &(start, earlier) = self.machine.0.front()?;
        if from.saturating_sub(start) < BEFORE {
            return None;
        }
        let (was, is) = (percent(earlier, first)?, percent(first, last)?);
        match is {
            _ if is >= was.saturating_add(CLEARLY) => Some(Trend::Up),
            _ if was >= is.saturating_add(CLEARLY) => Some(Trend::Down),
            _ => None,
        }
    }

    /// The computer's use over the last `long` ms, in percent.
    fn used(&self, long: u64) -> Option<(u64, u8)> {
        let (span, first, last) = self.machine.over(long)?;
        Some((span, percent(first, last)?))
    }

    fn cores_of(&self, uses: &Use, long: u64) -> Option<f64> {
        let (span, first, last) = uses.work.over(long)?;
        Some(self.in_cores(last.saturating_sub(first), span))
    }

    fn in_cores(&self, work: u64, span: u64) -> f64 {
        work as f64 / (span as f64 * 1e6) * self.cores as f64 / self.logical as f64
    }

    /// Of the computer's figure over `long`, what sessions that ended used.
    fn cores_of_ended(&self, machine: &Track<Ticks>, long: u64) -> f64 {
        let Some((span, ..)) = machine.over(long) else { return 0.0 };
        let from = machine.last_at().saturating_sub(span);
        self.in_cores(self.ended.iter().map(|work| work.after(from)).sum(), span)
    }

    fn judge(&mut self) {
        match self.used(MINUTE) {
            Some((span, used)) if span + ALMOST >= MINUTE => {
                if used >= if self.still { CALM } else { BUSY } {
                    self.busy = true;
                } else if used < CALM {
                    self.busy = false;
                }
                self.still = false;
            }
            Some(_) => {}
            // Just woken, or the system stopped saying.
            None => self.busy = false,
        }
        (self.says, self.heaviest) = match self.busy.then(|| self.what_weighs()).flatten() {
            Some((says, heaviest)) => (Some(says), heaviest),
            None => (None, None),
        };
    }

    fn what_weighs(&self) -> Option<(Says, Option<String>)> {
        let all = self.used(MINUTE)?.1 as f64 / 100.0 * self.cores as f64;
        let mut each: Vec<(&str, f64)> =
            self.sessions.iter().filter_map(|(id, s)| Some((id.as_str(), self.cores_of(&s.uses, MINUTE)?))).collect();
        each.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(b.0)));
        let (first, most) = each.first().copied().unwrap_or_default();
        let floor = WORTH_NAMING.max(self.cores as f64 * WORTH_NAMING_OF_ALL);
        let unplaced = self.parts.as_ref().and_then(|(_, unplaced)| self.cores_of(unplaced, MINUTE)).unwrap_or_default();
        // One that ended is in the computer's minute too. When it weighed
        // more than what would be said, nothing is: it would be blamed for it.
        let ended = self.cores_of_ended(&self.machine, MINUTE);
        if unplaced >= floor && unplaced > most {
            return (unplaced > ended).then_some((Says::Unplaced, None));
        }
        let ours: f64 = each.iter().map(|(_, cores)| cores).sum();
        let bar = if matches!(self.says, Some(Says::Session | Says::Together)) { STILL_OURS } else { OURS };
        if ours < all * bar {
            return (ours + ended < all * bar).then_some((Says::Others, None));
        }
        let named = self.heaviest.as_deref().and_then(|id| each.iter().find(|(other, _)| *other == id));
        match named {
            Some(&(id, cores)) if cores >= floor * STILL_WORTH && most < cores * CLEARLY_MORE => {
                Some((Says::Session, Some(id.to_string())))
            }
            _ if most >= floor => (most > ended).then(|| (Says::Session, Some(first.to_string()))),
            _ => (ours > ended).then_some((Says::Together, None)),
        }
    }

    /// Of the minute the line is about.
    fn said_cores(&self) -> Option<f64> {
        let of = |uses: &Use| self.cores_of(uses, MINUTE);
        match self.says? {
            Says::Session => of(&self.sessions.get(self.heaviest.as_ref()?)?.uses),
            Says::Together | Says::Others => Some(self.sessions.values().filter_map(|s| of(&s.uses)).sum()),
            Says::Unplaced => of(&self.parts.as_ref()?.1),
        }
    }

    fn told_beside(&self) -> Vec<BesideLoad> {
        const WORTH_MEMORY: u64 = 512 * 1024 * 1024;
        let mut all: Vec<BesideLoad> = self
            .beside
            .iter()
            .map(|(place, uses)| {
                let (kind, name) = match place {
                    Place::App(name) => (BesideKind::App, Some(name.clone())),
                    Place::Simulator => (BesideKind::Simulator, None),
                    Place::SearchIndex => (BesideKind::SearchIndex, None),
                };
                let cores = self.told_cores(uses).map(|cores| (cores * 100.0).round() / 100.0);
                BesideLoad { kind, name, cores, memory_bytes: uses.memory }
            })
            .filter(|b| b.cores.is_some_and(|cores| cores >= 0.1) || b.memory_bytes >= WORTH_MEMORY)
            .collect();
        let cores = |b: &BesideLoad| b.cores.unwrap_or(0.0);
        all.sort_by(|a, b| cores(b).total_cmp(&cores(a)).then(b.memory_bytes.cmp(&a.memory_bytes)).then_with(|| a.name.cmp(&b.name)));
        all
    }

    fn told(&self) -> MachineLoad {
        let round = |cores: f64| (cores * 100.0).round() / 100.0;
        let mut sessions: Vec<SessionLoad> = self
            .sessions
            .values()
            .map(|s| SessionLoad {
                id: s.root.id.clone(),
                kind: s.root.kind.clone(),
                workspace_id: s.root.workspace_id.clone(),
                card_id: s.root.card_id.clone(),
                cores: self.told_cores(&s.uses).map(round),
                memory_bytes: s.uses.memory,
                programs: s.uses.programs.clone(),
                doing: s.uses.doing(),
            })
            .collect();
        sessions.sort_by(|a, b| {
            let cores = |s: &SessionLoad| s.cores.unwrap_or(0.0);
            cores(b).total_cmp(&cores(a)).then(b.memory_bytes.cmp(&a.memory_bytes)).then_with(|| a.id.cmp(&b.id))
        });
        let part = |uses: &Use| Part {
            cores: self.told_cores(uses).map(round),
            memory_bytes: uses.memory,
            programs: uses.programs.clone(),
        };
        let (machine, long) = if self.watched { (&self.open, NOW) } else { (&self.machine, self.window()) };
        let used = machine.over(long).and_then(|(_, first, last)| percent(first, last));
        MachineLoad {
            cores: self.cores,
            busy_cores: used.map(|used| round(f64::from(used) / 100.0 * self.cores as f64)),
            ended_cores: round(self.cores_of_ended(machine, long)),
            busy: self.busy,
            says: self.says,
            heaviest: self.heaviest.clone(),
            said_cores: self.said_cores().map(round),
            memory: self.memory,
            memory_total: self.memory_total,
            live: self.watched,
            trend: self.trend(),
            reading: false,
            sessions,
            plyloft: self.parts.as_ref().map(|(plyloft, _)| part(plyloft)),
            // Nothing there is nothing to say.
            unplaced: self.parts.as_ref().map(|(_, unplaced)| part(unplaced)).filter(|part| part.memory_bytes > 0),
            beside: self.told_beside(),
        }
    }
}

// ---- the checks Plyloft runs on a card ----

#[derive(Clone)]
struct Step {
    pid: u32,
    of: Option<(String, String)>,
}

static STEPS: Mutex<Vec<Step>> = Mutex::new(Vec::new());

thread_local! {
    /// The card whose checks this thread runs.
    static CARD: RefCell<Option<(String, String)>> = const { RefCell::new(None) };
}

#[must_use = "dropping it ends the card's turn on this thread"]
pub(crate) struct ChecksOf(());

/// Until it is dropped, the steps this thread starts are that card's.
pub(crate) fn checks_of(workspace_id: &str, card_id: &str) -> ChecksOf {
    CARD.with(|card| *card.borrow_mut() = Some((workspace_id.to_string(), card_id.to_string())));
    ChecksOf(())
}

impl Drop for ChecksOf {
    fn drop(&mut self) {
        CARD.with(|card| *card.borrow_mut() = None);
    }
}

#[must_use = "dropping it says the step is over"]
pub(crate) struct StepRuns(u32);

/// A step of a card's checks, or of a release's, runs as `pid`.
pub(crate) fn step_started(pid: u32) -> StepRuns {
    STEPS.lock().push(Step { pid, of: CARD.with(|card| card.borrow().clone()) });
    StepRuns(pid)
}

impl Drop for StepRuns {
    fn drop(&mut self) {
        STEPS.lock().retain(|step| step.pid != self.0);
    }
}

fn step_root(step: Step) -> Root {
    let (workspace_id, card_id) = step.of.unzip();
    let id = match (&workspace_id, &card_id) {
        // One figure for all the steps of a card's checks.
        (Some(workspace), Some(card)) => format!("checks:{workspace}:{card}"),
        _ => format!("checks:{}", step.pid),
    };
    Root { id, pid: step.pid, kind: "checks".into(), workspace_id, card_id, mark: None }
}

/// A Codex App Server: a tile's (its id is the tile's), or a card chat's,
/// a plan's or an improvement round's (`chat::codex_session_key`).
fn codex_root(id: String, pid: u32) -> Root {
    let mut parts = id.split(':');
    let lane = parts.next();
    let workspace_id = parts.next().map(str::to_string);
    let card_id = matches!(lane, Some("chat" | "plan")).then(|| parts.next()).flatten().map(str::to_string);
    Root { pid, kind: "codex-app".into(), workspace_id, card_id, id, mark: None }
}

fn roots(app: &AppHandle) -> Vec<Root> {
    let mut all: Vec<Root> = Vec::new();
    if let Some(pty) = app.try_state::<crate::pty::PtyRegistry>() {
        let running = pty.running_roots().into_iter();
        let mark = |id: &str| cfg!(target_os = "macos").then(|| session_mark::of(id));
        all.extend(running.map(|(id, pid)| Root { mark: mark(&id), id, pid, kind: "session".into(), ..Root::default() }));
    }
    // Which project and card a terminal session was started for.
    if let Some(records) = app.try_state::<crate::coordination::CoordinationRegistry>() {
        let mut at: HashMap<String, usize> = all.iter().enumerate().map(|(i, root)| (root.id.clone(), i)).collect();
        records.with_sessions(|records| {
            for record in records.iter().rev() {
                let Some(i) = record.pty_id.as_ref().and_then(|id| at.remove(id)) else { continue };
                let root = &mut all[i];
                if let Ok(serde_json::Value::String(kind)) = serde_json::to_value(record.execution_kind) {
                    root.kind = kind;
                }
                root.workspace_id = record.project.project().map(|project| project.workspace_id.clone());
                root.card_id = record.card_id.clone();
            }
        });
    }
    if let Some(codex) = app.try_state::<crate::codex_app::CodexAppRegistry>() {
        all.extend(codex.running_roots().into_iter().map(|(id, pid)| codex_root(id, pid)));
    }
    all.extend(STEPS.lock().iter().cloned().map(step_root));
    all
}

// ---- the one thread ----

#[derive(Default)]
struct Shared {
    load: Mutex<MachineLoad>,
    /// Awake ms: the window's last question, its last with the figures open,
    /// and the last look.
    asked: AtomicU64,
    watched: AtomicU64,
    looked: AtomicU64,
    /// Looks still to be taken at once since the figures were opened.
    first_looks: AtomicU64,
    /// The last look on the clock that goes on while the computer sleeps.
    looked_total: AtomicU64,
    stop: AtomicBool,
    thread: Mutex<Option<JoinHandle<()>>>,
    cost: Mutex<Cost>,
}

/// What looking costs Plyloft (the test bridge's `app.perf`).
#[derive(Debug, Clone, Copy, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Cost {
    looks: u64,
    processes_listed: usize,
    last_ms: f64,
    slowest_ms: f64,
    /// Of one core, since it started.
    average_percent_of_a_core: f64,
}

static SHARED: OnceLock<Shared> = OnceLock::new();

fn lately(at: &AtomicU64, now: u64) -> bool {
    let at = at.load(Ordering::Relaxed);
    at > 0 && now.saturating_sub(at) < ASKED_FOR
}

impl Shared {
    fn pace(&self, now: u64) -> Duration {
        if !lately(&self.asked, now) {
            HIDDEN
        } else if lately(&self.watched, now) {
            match self.first_looks.load(Ordering::Relaxed) {
                0 => WATCHED,
                FIRST_LOOKS => Duration::ZERO,
                _ => AT_ONCE,
            }
        } else if self.load.lock().busy {
            WHILE_BUSY
        } else {
            SHOWN
        }
    }

    fn asked(&self, now: u64, watching: bool) {
        self.asked.store(now, Ordering::Relaxed);
        if watching {
            if !lately(&self.watched, now) {
                self.first_looks.store(FIRST_LOOKS, Ordering::Relaxed);
            }
            self.watched.store(now, Ordering::Relaxed);
        }
    }

    /// Ms until the next look.
    fn due_in(&self, now: u64) -> u64 {
        let next = self.looked.load(Ordering::Relaxed) + self.pace(now).as_millis() as u64;
        next.saturating_sub(now)
    }
}

pub fn start(app: &AppHandle) {
    let shared = SHARED.get_or_init(Shared::default);
    let app = app.clone();
    match std::thread::Builder::new().name("machine-load".into()).spawn(move || run(shared, &app)) {
        Ok(handle) => *shared.thread.lock() = Some(handle),
        Err(error) => log::warn!("machine load: couldn't start: {error}"),
    }
}

/// Exit cleanup, before anything is ended: no look runs beside it.
pub fn stop() {
    let Some(shared) = SHARED.get() else { return };
    shared.stop.store(true, Ordering::Release);
    let handle = shared.thread.lock().take();
    if let Some(handle) = handle {
        handle.thread().unpark();
        let _ = handle.join();
    }
}

fn run(shared: &'static Shared, app: &AppHandle) {
    let mut watch = Watch::new(process_table::System::new(), process_table::cores(), process_table::own_groups());
    let mut pretend = Pretend::default();
    let system_memory = check_memory::Watch::system();
    let mut memory = check_memory::Memory::default();
    let mut memory_told = check_memory::Told::default();
    let began = os_clock::awake_ms();
    while !shared.stop.load(Ordering::Acquire) {
        let now = os_clock::awake_ms();
        let due = if shared.looked.load(Ordering::Relaxed) == 0 { 0 } else { shared.due_in(now) };
        if due > 0 {
            std::thread::park_timeout(Duration::from_millis(due));
            continue;
        }
        let spent = process_table::thread_ns();
        let began_look = std::time::Instant::now();
        let ticks = pretend.or_real(now, crate::machine_cpu::counters());
        let word = (system_memory.read)().and_then(|(facts, pressure)| {
            let (total, available) = (facts.total_bytes, facts.available_bytes);
            memory = memory.after((system_memory.now)(), total, available, pressure);
            watch.memory_total = total;
            memory.word(total, available, pressure)
        });
        let opened = shared.first_looks.load(Ordering::Relaxed) == FIRST_LOOKS;
        watch.memory = memory_told.next(word, opened);
        watch.watched = lately(&shared.watched, now);
        let _ = shared.first_looks.fetch_update(Ordering::Relaxed, Ordering::Relaxed, |left| left.checked_sub(1));
        let load = watch.look(now, os_clock::total_ms(), ticks, roots(app));
        *shared.load.lock() = load;
        shared.looked.store(now, Ordering::Relaxed);
        shared.looked_total.store(os_clock::total_ms(), Ordering::Relaxed);
        let after = process_table::thread_ns();
        let mut cost = shared.cost.lock();
        cost.looks += 1;
        cost.processes_listed = watch.listed;
        cost.last_ms = after.saturating_sub(spent) as f64 / 1e6;
        cost.slowest_ms = cost.slowest_ms.max(began_look.elapsed().as_secs_f64() * 1e3);
        cost.average_percent_of_a_core = after as f64 / 1e4 / now.saturating_sub(began).max(1) as f64;
    }
}

/// For a walk in a development build, without a minute of a full computer:
/// the file `PLYLOFT_TEST_CPU` names holds the percentage to pretend. No
/// file, or no number in it: the real reading.
#[derive(Default)]
struct Pretend {
    last: Option<(u64, Ticks)>,
}

impl Pretend {
    #[cfg(debug_assertions)]
    fn or_real(&mut self, now: u64, real: Option<Ticks>) -> Option<Ticks> {
        let told = std::env::var_os("PLYLOFT_TEST_CPU")
            .and_then(|file| std::fs::read_to_string(file).ok())
            .and_then(|text| text.trim().parse::<u64>().ok())
            .filter(|percent| *percent <= 100);
        let Some(percent) = told else {
            self.last = None;
            return real;
        };
        let (at, mut ticks) = self.last.unwrap_or((now, [0; 4]));
        let passed = now.saturating_sub(at);
        ticks[0] += passed * percent;
        ticks[2] += passed * (100 - percent);
        self.last = Some((now, ticks));
        Some(ticks)
    }

    #[cfg(not(debug_assertions))]
    fn or_real(&mut self, _now: u64, real: Option<Ticks>) -> Option<Ticks> {
        let _ = &self.last;
        real
    }
}

/// The last look, without the sessions that ended since. `watching`: the
/// figures are open, so the next looks come sooner.
#[tauri::command(async)]
pub fn machine_load(app: AppHandle, watching: bool) -> MachineLoad {
    let Some(shared) = SHARED.get() else { return MachineLoad::default() };
    let now = os_clock::awake_ms();
    shared.asked(now, watching);
    if shared.due_in(now) == 0 {
        if let Some(handle) = shared.thread.lock().as_ref() {
            handle.thread().unpark();
        }
    }
    let running: HashSet<String> = roots(&app).into_iter().map(|root| root.id).collect();
    let age = os_clock::total_ms().saturating_sub(shared.looked_total.load(Ordering::Relaxed));
    let load = shared.load.lock().clone();
    of_now(load, age, &running)
}

fn of_now(load: MachineLoad, age: u64, running: &HashSet<String>) -> MachineLoad {
    // A look that hangs, or a computer that slept: not known, so not busy.
    let load = if age > TOO_OLD { MachineLoad { cores: load.cores, ..MachineLoad::default() } } else { load };
    let mut load = still_running(load, running);
    load.reading = load.sessions.is_empty() && !running.is_empty();
    load
}

fn still_running(mut load: MachineLoad, running: &HashSet<String>) -> MachineLoad {
    let (open, over): (Vec<_>, Vec<_>) = load.sessions.iter().partition(|s| running.contains(&s.id));
    let sum = |all: &[&SessionLoad]| all.iter().filter_map(|s| s.cores).sum::<f64>();
    let named = over.iter().any(|s| load.heaviest.as_ref() == Some(&s.id));
    let together = load.says == Some(Says::Together) && sum(&open) <= sum(&over);
    load.ended_cores += sum(&over);
    // As the next look will have it.
    if named {
        (load.busy, load.says, load.heaviest, load.said_cores, load.busy_cores) = (false, None, None, None, None);
    } else if together {
        (load.says, load.said_cores) = (None, None);
    }
    load.sessions.retain(|session| running.contains(&session.id));
    load
}

/// The figures as the window gets them, and what they cost.
#[cfg(all(feature = "test-bridge", debug_assertions, any(target_os = "macos", windows)))]
pub fn for_the_test_bridge(app: &AppHandle) -> serde_json::Value {
    let cost = SHARED.get().map(|shared| *shared.cost.lock());
    serde_json::json!({ "load": machine_load(app.clone(), true), "cost": cost })
}

#[cfg(test)]
#[path = "machine_load_tests.rs"]
mod tests;
