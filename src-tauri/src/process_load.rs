//! What one session of Plyloft started, as a whole: which processes, and the
//! processor time they used between two looks.
//!
//! **Short-lived ones.** A look every few seconds misses most of what a test
//! run starts. macOS keeps, for each process, the time of its ended children
//! too (`Usage::reaped`), and Windows keeps it for the whole Job Object, so
//! their time is counted when they end even though nobody saw them. Seen ones
//! that end would then count twice: what was already counted is taken off.
//!
//! **Detached ones** (macOS; on Windows the Job Object holds them) stay with
//! their session on proof only: seen under it before and still the same
//! process, or in a process group or terminal session where such a one still
//! runs. The system gives no new process the number of a group that has
//! members, so the number can't mean another one. Or started by one seen
//! under it, which the system remembers after that one ended
//! (`Processes::origin`). Or marked with the session it started in
//! (`session_mark.rs`): so is a server whose starter came and went between two
//! looks (`pg_ctl`).
//!
//! **What escapes:** one with no mark that can be read, or that of a session
//! that ended. When the system says it started in Plyloft it is counted apart
//! ([`Strays`]), never as another program and never as a session's. What an
//! ended detached one used since the last look is lost, and programs run as
//! another user count when they end.

use crate::process_table::{Listed, Place, Processes, Usage, THE_SYSTEM};
use crate::session_mark::{Mark, Told};
use std::collections::{HashMap, HashSet};

#[path = "process_doing.rs"]
mod doing;
#[cfg_attr(not(target_os = "macos"), allow(unused_imports))]
pub use doing::{run_by, Doing};

/// The processes at one look.
pub struct Table {
    all: Vec<Listed>,
    at: HashMap<u32, usize>,
    children: HashMap<u32, Vec<u32>>,
}

impl Table {
    pub fn of(all: Vec<Listed>) -> Self {
        let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
        for p in &all {
            children.entry(p.ppid).or_default().push(p.pid);
        }
        let at = all.iter().enumerate().map(|(i, p)| (p.pid, i)).collect();
        Self { all, at, children }
    }
    pub fn len(&self) -> usize {
        self.all.len()
    }
    pub fn pids(&self) -> HashSet<u32> {
        self.at.keys().copied().collect()
    }
    fn get(&self, pid: u32) -> Option<&Listed> {
        self.at.get(&pid).map(|&i| &self.all[i])
    }
}

#[derive(Debug, Clone, Copy)]
struct Seen {
    usage: Usage,
    ppid: u32,
    /// `Origin::id`; 0 when not known.
    id: u64,
    runs: Runs,
}

/// Which known tool a language's program runs: asked while it computes, a few
/// times, since a tool can name itself a moment after it started.
#[derive(Debug, Clone, Copy, Default)]
struct Runs {
    known: Option<Doing>,
    asked: u8,
}
const ASKS: u8 = 3;

/// One of another user: its time can't be read.
#[derive(Debug, Clone, Copy)]
struct Unread {
    ppid: u32,
    /// How long it ran up to the last look, all of it uncounted: what comes
    /// back when it ends is older than this look by one core of that at most.
    /// None for one born since the look before it was first seen: nothing
    /// comes back that is old.
    ran: u64,
}

/// In the place of a name, for the programs nobody saw running (Windows).
pub const ENDED: &str = "programs that ended";

/// One program of a session: all the processes with its name.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Program {
    pub name: String,
    pub work: u64,
    pub memory: u64,
}

/// Between the last look and this one.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Look {
    /// Nanoseconds of processor time.
    pub work: u64,
    pub memory: u64,
    pub programs: Vec<Program>,
    /// What that work was for, where a program says it.
    pub doing: Vec<(Doing, u64)>,
}

/// A session's processes, from one look to the next.
#[derive(Default)]
pub struct Tree {
    root: Option<(u32, u64)>,
    seen: HashMap<u32, Seen>,
    /// Those of another user, with their parent: their time can't be read.
    unread: HashMap<u32, Unread>,
    job: Option<u64>,
    /// Counted by parents while the Job Object couldn't be read: the job
    /// holds it too.
    without_job: u64,
}

/// Why a process belongs to the session.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Joins {
    /// The Job Object says so.
    Job,
    /// It did at the last look, if it is still the same one.
    Known,
    /// Its parent does, or its group.
    Under,
    /// Plyloft's own process, for Plyloft's own part.
    Plyloft,
}

/// What the look is taken with.
pub struct Around<'a, S: Processes> {
    pub system: &'a S,
    pub table: &'a Table,
    /// The numbers in use at the last look; `None` when there was none. One
    /// that wasn't there started since, so all it used is new: no clock is
    /// asked, and none can be wrong.
    pub before: Option<&'a HashSet<u32>>,
    /// Plyloft's own process groups and session, never a proof.
    pub own_groups: &'a [u32],
    /// Plyloft itself.
    pub own_pid: u32,
    /// Nanoseconds since the last look; 0 when not known.
    pub since: u64,
    /// What the whole computer can do in that time.
    pub most: u64,
    /// The person has the figures open: arguments are looked at only then.
    pub watched: bool,
}

impl<S: Processes> Around<'_, S> {
    fn is_new(&self, pid: u32) -> bool {
        self.before.is_some_and(|before| !before.contains(&pid))
    }
}

impl Tree {
    /// `None` when the session's own process is gone. `marked`: left with the
    /// system, and with this session's mark.
    pub fn look<S: Processes>(&mut self, root: u32, marked: &[u32], around: &Around<S>, claimed: &mut HashSet<u32>) -> Option<Look> {
        let born = around.table.get(root).and_then(|_| around.system.usage(root))?.born;
        if self.root != Some((root, born)) {
            *self = Self { root: Some((root, born)), ..Self::default() };
        }
        let job = around.system.job(root);
        let mut now: HashMap<u32, Seen> = HashMap::new();
        let mut unread: HashMap<u32, Unread> = HashMap::new();
        match &job {
            Some((pids, _)) => {
                for &pid in pids {
                    self.add(pid, Joins::Job, around, &mut now, &mut unread);
                }
            }
            None => self.gather(root, marked, around, claimed, &mut now, &mut unread),
        }
        claimed.extend(now.keys());
        let mut look = self.count(now, unread, around);
        match job {
            Some((_, total)) => {
                look.work = match self.job {
                    Some(last) => total.saturating_sub(last).saturating_sub(self.without_job),
                    None if around.is_new(root) => total,
                    None => 0,
                };
                self.job = Some(total);
                self.without_job = 0;
                // Of what came and went between two looks the job keeps the
                // time and no name: without this the work would have none.
                let named: u64 = look.programs.iter().map(|p| p.work).sum();
                look.programs.push(Program { name: ENDED.into(), work: look.work.saturating_sub(named), memory: 0 });
            }
            None => self.without_job = self.without_job.saturating_add(look.work),
        }
        Some(look)
    }

    /// `tops` and all under them, whoever they belong to, without what a
    /// session has.
    fn look_under<S: Processes>(&mut self, tops: &[(u32, Joins)], around: &Around<S>, claimed: &HashSet<u32>) -> Look {
        let mut now = HashMap::new();
        let mut unread = HashMap::new();
        for &(pid, how) in tops {
            if self.add(pid, how, around, &mut now, &mut unread) {
                self.below(pid, around, claimed, &mut now, &mut unread);
            }
        }
        // The time of ended sessions, which had their own figures.
        if let Some(plyloft) = now.get_mut(&around.own_pid) {
            plyloft.usage.reaped = 0;
        }
        self.count(now, unread, around)
    }

    fn count<S: Processes>(&mut self, mut now: HashMap<u32, Seen>, unread: HashMap<u32, Unread>, around: &Around<S>) -> Look {
        let mut owed = self.already_counted(&now, &unread);
        let mut programs: HashMap<String, Program> = HashMap::new();
        let mut look = Look::default();
        let mut doing: HashMap<Doing, u64> = HashMap::new();
        for (&pid, seen) in &mut now {
            let (own, reaped) = match self.seen.get(&pid) {
                Some(last) if last.usage.born == seen.usage.born => (
                    seen.usage.own.saturating_sub(last.usage.own),
                    seen.usage.reaped.saturating_sub(last.usage.reaped),
                ),
                Some(_) => (seen.usage.own, seen.usage.reaped),
                None if around.is_new(pid) => (seen.usage.own, seen.usage.reaped),
                None => (0, 0),
            };
            let (counted, long) = owed.remove(&pid).unwrap_or_default();
            let mut back = reaped.saturating_sub(counted);
            // More than can be of now came back with one that had run for
            // long unread: it is of then, and how much isn't is not known.
            if long && back > around.most {
                back = 0;
            }
            let work = own + back;
            look.work += work;
            look.memory += seen.usage.memory;
            if let Some(name) = around.system.name(pid) {
                // Under a twentieth of a core nobody asks what it does.
                if work > 0 && work.saturating_mul(20) >= around.since {
                    let kind = doing::by_name(&name).or_else(|| {
                        let runs = &mut seen.runs;
                        if around.watched && runs.known.is_none() && runs.asked < ASKS && doing::is_a_language(&name) {
                            runs.asked += 1;
                            runs.known = around.system.runs(pid);
                        }
                        runs.known
                    });
                    if let Some(kind) = kind {
                        *doing.entry(kind).or_default() += work;
                    }
                }
                let program = programs.entry(name.to_lowercase()).or_insert_with(|| Program { name, ..Program::default() });
                program.work += work;
                program.memory += seen.usage.memory;
            }
        }
        look.programs = programs.into_values().collect();
        look.doing = doing.into_iter().collect();
        self.seen = now;
        self.unread = unread;
        look
    }

    fn add<S: Processes>(
        &self,
        pid: u32,
        how: Joins,
        around: &Around<S>,
        now: &mut HashMap<u32, Seen>,
        unread: &mut HashMap<u32, Unread>,
    ) -> bool {
        let Some(listed) = around.table.get(pid) else { return false };
        if (pid == around.own_pid && how != Joins::Plyloft) || now.contains_key(&pid) || unread.contains_key(&pid) {
            return false;
        }
        let Some(usage) = around.system.usage(pid) else {
            if how != Joins::Known {
                let ran = match self.unread.get(&pid) {
                    Some(last) => last.ran.saturating_add(around.since),
                    None if around.is_new(pid) => 0,
                    // Older than the first look: nobody knows.
                    None => u64::MAX,
                };
                unread.insert(pid, Unread { ppid: listed.ppid, ran });
            }
            return how != Joins::Known;
        };
        if how == Joins::Known && self.seen.get(&pid).is_none_or(|last| last.usage.born != usage.born) {
            return false;
        }
        // A parent's number given to another process since (Windows).
        if how != Joins::Job && now.get(&listed.ppid).is_some_and(|parent| parent.usage.born > usage.born) {
            return false;
        }
        let last = self.seen.get(&pid).filter(|last| last.usage.born == usage.born);
        let id = last.map_or_else(|| around.system.origin(pid).map_or(0, |origin| origin.id), |last| last.id);
        let runs = last.map(|last| last.runs).unwrap_or_default();
        now.insert(pid, Seen { usage, ppid: listed.ppid, id, runs });
        true
    }

    fn gather<S: Processes>(
        &self,
        root: u32,
        marked: &[u32],
        around: &Around<S>,
        claimed: &HashSet<u32>,
        now: &mut HashMap<u32, Seen>,
        unread: &mut HashMap<u32, Unread>,
    ) {
        self.add(root, Joins::Under, around, now, unread);
        self.below(root, around, claimed, now, unread);
        let known: Vec<u32> = self.seen.keys().copied().filter(|pid| !claimed.contains(pid)).collect();
        for pid in known {
            if self.add(pid, Joins::Known, around, now, unread) {
                self.below(pid, around, claimed, now, unread);
            }
        }
        for &pid in marked.iter().filter(|pid| !claimed.contains(pid)) {
            if self.add(pid, Joins::Under, around, now, unread) {
                self.below(pid, around, claimed, now, unread);
            }
        }
        let proof = |group: u32| group != 0 && !around.own_groups.contains(&group);
        let mut groups: HashSet<u32> = HashSet::new();
        let mut sessions: HashSet<u32> = HashSet::new();
        for pid in now.keys() {
            groups.extend(around.table.get(*pid).map(|p| p.group).filter(|g| proof(*g)));
            sessions.extend(Some(around.system.session(*pid)).filter(|s| proof(*s)));
        }
        // Of the last look too: a parent that ended since was running then,
        // or its child would have been seen under it.
        let ids: HashSet<u64> = self.seen.values().chain(now.values()).map(|p| p.id).filter(|id| *id > THE_SYSTEM).collect();
        let started_by_one = |pid: u32| {
            around.is_new(pid) && around.system.origin(pid).is_some_and(|origin| ids.contains(&origin.parent))
        };
        for p in around.table.all.iter().filter(|p| p.ppid == 1 && p.mine) {
            if now.contains_key(&p.pid) || claimed.contains(&p.pid) {
                continue;
            }
            if (groups.contains(&p.group) || sessions.contains(&around.system.session(p.pid)) || started_by_one(p.pid))
                && self.add(p.pid, Joins::Under, around, now, unread)
            {
                self.below(p.pid, around, claimed, now, unread);
            }
        }
    }

    fn below<S: Processes>(
        &self,
        top: u32,
        around: &Around<S>,
        claimed: &HashSet<u32>,
        now: &mut HashMap<u32, Seen>,
        unread: &mut HashMap<u32, Unread>,
    ) {
        let mut next = vec![top];
        while let Some(pid) = next.pop() {
            for &child in around.table.children.get(&pid).into_iter().flatten() {
                if !claimed.contains(&child) && self.add(child, Joins::Under, around, now, unread) {
                    next.push(child);
                }
            }
        }
    }

    /// Ended since the last look: what each used up to then was counted, and
    /// comes back in the time of the nearest one above it that still runs.
    /// Of an unread one what may be old is taken off ([`Unread::ran`]), and
    /// true says that one had run for more than a look.
    fn already_counted(&self, now: &HashMap<u32, Seen>, unread: &HashMap<u32, Unread>) -> HashMap<u32, (u64, bool)> {
        let runs = |pid: u32| match (now.get(&pid), self.seen.get(&pid)) {
            (Some(now), Some(last)) => now.usage.born == last.usage.born,
            _ => false,
        };
        let above = |mut ppid: u32| {
            for _ in 0..64 {
                if runs(ppid) {
                    return Some(ppid);
                }
                ppid = self.seen.get(&ppid).map(|p| p.ppid).or_else(|| self.unread.get(&ppid).map(|p| p.ppid))?;
            }
            None
        };
        let mut owed: HashMap<u32, (u64, bool)> = HashMap::new();
        for (&pid, last) in &self.seen {
            if !runs(pid) {
                if let Some(heir) = above(last.ppid) {
                    let (sum, _) = owed.entry(heir).or_default();
                    *sum = sum.saturating_add(last.usage.own).saturating_add(last.usage.reaped);
                }
            }
        }
        for (pid, last) in &self.unread {
            if !unread.contains_key(pid) {
                if let Some(heir) = above(last.ppid) {
                    let (sum, long) = owed.entry(heir).or_default();
                    *sum = sum.saturating_add(last.ran);
                    *long |= last.ran > 0;
                }
            }
        }
        owed
    }
}

/// Who a process left with the system as its parent comes from.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Stray {
    /// It started in Plyloft; from which session nobody knows any more.
    Unplaced,
    /// A helper the system runs for Plyloft: its window's, on a Mac.
    Helper,
    /// The system can't say whether it started in Plyloft.
    Unsaid,
    Stranger,
}

struct Known {
    born: u64,
    stray: Stray,
    mark: Option<Mark>,
    /// Its mark is still to be asked, and again as long as it hides it: `sh`
    /// does until it becomes, or starts, the server.
    ask: bool,
    again: bool,
}

/// The mark of `top`, or of the first one under it that shows one, through
/// those that hide theirs: an environment comes from the parent.
fn mark_of<S: Processes>(top: u32, around: &Around<S>) -> Told {
    const MOST: usize = 32;
    let mut next = vec![top];
    let mut asked = 0;
    while let Some(pid) = next.pop().filter(|_| asked < MOST) {
        asked += 1;
        match around.system.mark(pid) {
            Told::Mark(mark) => return Told::Mark(mark),
            Told::Unmarked if pid == top => return Told::Unmarked,
            Told::Unmarked => {}
            Told::Hidden => next.extend(around.table.children.get(&pid).into_iter().flatten()),
        }
    }
    Told::Hidden
}

/// What no session has: Plyloft's own part, and what started in it without a
/// session that can be named.
#[derive(Default)]
pub struct Strays {
    /// By pid: asked once for each process.
    known: HashMap<u32, Known>,
    unplaced: Tree,
    plyloft: Tree,
}

impl Strays {
    /// Of those running now and not in `before`, called `name`: the time used
    /// by the ones not known whose, and by Plyloft's own.
    #[cfg(all(test, target_os = "macos"))]
    pub fn used_by_new<S: Processes>(&self, system: &S, before: &HashSet<u32>, name: &str) -> (u64, u64) {
        let of = |tree: &Tree| {
            let new = tree.seen.iter().filter(|(pid, _)| !before.contains(pid) && system.name(**pid).as_deref() == Some(name));
            new.map(|(_, seen)| seen.usage.own).sum()
        };
        (of(&self.unplaced), of(&self.plyloft))
    }

    /// Before the sessions' looks: whose each one left with the system is. No
    /// mark is asked of what the system says didn't start in Plyloft.
    pub fn sort<S: Processes>(&mut self, around: &Around<S>) {
        self.known.retain(|pid, _| around.table.get(*pid).is_some_and(|p| p.ppid == 1));
        for p in around.table.all.iter().filter(|p| p.ppid == 1 && p.mine && p.pid != around.own_pid) {
            let born = around.system.usage(p.pid).map_or(0, |usage| usage.born);
            if self.known.get(&p.pid).is_none_or(|known| known.born != born) {
                let stray = match around.system.ours(p.pid) {
                    Some(true) if around.system.service(p.pid) => Stray::Helper,
                    Some(true) => Stray::Unplaced,
                    Some(false) => Stray::Stranger,
                    None => Stray::Unsaid,
                };
                let ask = matches!(stray, Stray::Unplaced | Stray::Unsaid);
                // All that was there before Plyloft looked is asked once.
                let again = stray == Stray::Unplaced || around.is_new(p.pid);
                self.known.insert(p.pid, Known { born, stray, mark: None, ask, again });
            }
            let Some(known) = self.known.get_mut(&p.pid).filter(|known| known.ask) else { continue };
            match mark_of(p.pid, around) {
                Told::Mark(mark) => (known.mark, known.ask) = (Some(mark), false),
                Told::Unmarked => known.ask = false,
                Told::Hidden => known.ask = known.again,
            }
        }
    }

    /// Those with this mark.
    pub fn marked(&self, mark: Mark) -> Vec<u32> {
        self.known.iter().filter(|(_, known)| known.mark == Some(mark)).map(|(pid, _)| *pid).collect()
    }

    /// Found by the last look.
    fn has(&self, pid: u32) -> bool {
        self.plyloft.seen.contains_key(&pid) || self.unplaced.seen.contains_key(&pid)
    }

    /// After every session's look: (Plyloft's own, not known whose).
    pub fn look<S: Processes>(&mut self, around: &Around<S>, claimed: &HashSet<u32>) -> (Look, Look) {
        let mut unplaced = Vec::new();
        let mut plyloft = vec![(around.own_pid, Joins::Plyloft)];
        for (&pid, known) in self.known.iter().filter(|(pid, _)| !claimed.contains(pid)) {
            match known.stray {
                Stray::Unplaced => unplaced.push((pid, Joins::Under)),
                Stray::Helper => plyloft.push((pid, Joins::Under)),
                Stray::Unsaid | Stray::Stranger => {}
            }
        }
        (self.plyloft.look_under(&plyloft, around, claimed), self.unplaced.look_under(&unplaced, around, claimed))
    }
}

/// What runs beside Plyloft, by the app it belongs to: looked at only while
/// the person reads the figures. Only programs of this user can be read, and
/// only while they run; the rest stays without a name.
#[derive(Default)]
pub struct Outside {
    seen: HashMap<u32, (Usage, Option<Place>)>,
    looked: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Beside {
    pub place: Place,
    /// `None` at the first look.
    pub work: Option<u64>,
    pub memory: u64,
}

impl Outside {
    /// After every session's look and `strays`'.
    pub fn look<S: Processes>(&mut self, around: &Around<S>, claimed: &HashSet<u32>, strays: &Strays) -> Vec<Beside> {
        let mut now = HashMap::new();
        let mut all: HashMap<Place, (u64, u64)> = HashMap::new();
        for p in around.table.all.iter().filter(|p| p.mine && p.pid != around.own_pid) {
            if claimed.contains(&p.pid) || strays.has(p.pid) {
                continue;
            }
            let Some(usage) = around.system.usage(p.pid) else { continue };
            let last = self.seen.remove(&p.pid).filter(|(last, _)| last.born == usage.born);
            let (before, place) = match last {
                Some((last, place)) => (last.own, place),
                None => (if around.is_new(p.pid) { 0 } else { usage.own }, around.system.place(p.pid)),
            };
            if let Some(place) = &place {
                let (work, memory) = all.entry(place.clone()).or_default();
                *work += usage.own.saturating_sub(before);
                *memory += usage.memory;
            }
            now.insert(p.pid, (usage, place));
        }
        self.seen = now;
        let looked = std::mem::replace(&mut self.looked, true);
        all.into_iter().map(|(place, (work, memory))| Beside { place, work: looked.then_some(work), memory }).collect()
    }
}

#[cfg(test)]
#[path = "process_load_tests.rs"]
mod tests;
