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
//! members, so the number can't mean another one.
//!
//! **What escapes:** a process that detached into a group of its own before
//! the first look at it, what an ended detached one used since the last look,
//! and programs run as another user, until they end.

use crate::process_table::{Listed, Processes, Usage};
use std::collections::{HashMap, HashSet};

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
}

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
}

/// A session's processes, from one look to the next.
#[derive(Default)]
pub struct Tree {
    root: Option<(u32, u64)>,
    seen: HashMap<u32, Seen>,
    /// Those of another user, with their parent: their time can't be read.
    unread: HashMap<u32, u32>,
    job: Option<u64>,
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
}

impl Tree {
    /// `None` when the session's own process is gone.
    pub fn look<S: Processes>(&mut self, root: u32, around: &Around<S>, claimed: &mut HashSet<u32>) -> Option<Look> {
        let born = around.table.get(root).and_then(|_| around.system.usage(root))?.born;
        if self.root != Some((root, born)) {
            *self = Self { root: Some((root, born)), ..Self::default() };
        }
        let job = around.system.job(root);
        let mut now: HashMap<u32, Seen> = HashMap::new();
        let mut unread: HashMap<u32, u32> = HashMap::new();
        match &job {
            Some((pids, _)) => {
                for &pid in pids {
                    self.add(pid, Joins::Job, around, &mut now, &mut unread);
                }
            }
            None => self.gather(root, around, claimed, &mut now, &mut unread),
        }
        claimed.extend(now.keys());

        let is_new = |pid: u32| around.before.is_some_and(|before| !before.contains(&pid));
        let mut owed = self.already_counted(&now, &unread);
        let mut programs: HashMap<String, Program> = HashMap::new();
        let mut look = Look::default();
        for (&pid, seen) in &now {
            let (own, reaped) = match self.seen.get(&pid) {
                Some(last) if last.usage.born == seen.usage.born => (
                    seen.usage.own.saturating_sub(last.usage.own),
                    seen.usage.reaped.saturating_sub(last.usage.reaped),
                ),
                Some(_) => (seen.usage.own, seen.usage.reaped),
                None if is_new(pid) => (seen.usage.own, seen.usage.reaped),
                None => (0, 0),
            };
            let work = own + reaped.saturating_sub(owed.remove(&pid).unwrap_or(0));
            look.work += work;
            look.memory += seen.usage.memory;
            if let Some(name) = around.system.name(pid) {
                let program = programs.entry(name.to_lowercase()).or_insert_with(|| Program { name, ..Program::default() });
                program.work += work;
                program.memory += seen.usage.memory;
            }
        }
        if let Some((_, total)) = job {
            look.work = match self.job {
                Some(last) => total.saturating_sub(last),
                None if is_new(root) => total,
                None => 0,
            };
            self.job = Some(total);
        }
        look.programs = programs.into_values().collect();
        self.seen = now;
        self.unread = unread;
        Some(look)
    }

    fn add<S: Processes>(
        &self,
        pid: u32,
        how: Joins,
        around: &Around<S>,
        now: &mut HashMap<u32, Seen>,
        unread: &mut HashMap<u32, u32>,
    ) -> bool {
        let Some(listed) = around.table.get(pid) else { return false };
        if pid == around.own_pid || now.contains_key(&pid) || unread.contains_key(&pid) {
            return false;
        }
        let Some(usage) = around.system.usage(pid) else {
            if how != Joins::Known {
                unread.insert(pid, listed.ppid);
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
        now.insert(pid, Seen { usage, ppid: listed.ppid });
        true
    }

    fn gather<S: Processes>(
        &self,
        root: u32,
        around: &Around<S>,
        claimed: &HashSet<u32>,
        now: &mut HashMap<u32, Seen>,
        unread: &mut HashMap<u32, u32>,
    ) {
        self.add(root, Joins::Under, around, now, unread);
        self.below(root, around, now, unread);
        let known: Vec<u32> = self.seen.keys().copied().filter(|pid| !claimed.contains(pid)).collect();
        for pid in known {
            if self.add(pid, Joins::Known, around, now, unread) {
                self.below(pid, around, now, unread);
            }
        }
        let proof = |group: u32| group != 0 && !around.own_groups.contains(&group);
        let mut groups: HashSet<u32> = HashSet::new();
        let mut sessions: HashSet<u32> = HashSet::new();
        for pid in now.keys() {
            groups.extend(around.table.get(*pid).map(|p| p.group).filter(|g| proof(*g)));
            sessions.extend(Some(around.system.session(*pid)).filter(|s| proof(*s)));
        }
        if groups.is_empty() && sessions.is_empty() {
            return;
        }
        for p in around.table.all.iter().filter(|p| p.ppid == 1 && p.mine) {
            if now.contains_key(&p.pid) || claimed.contains(&p.pid) {
                continue;
            }
            if (groups.contains(&p.group) || sessions.contains(&around.system.session(p.pid)))
                && self.add(p.pid, Joins::Under, around, now, unread)
            {
                self.below(p.pid, around, now, unread);
            }
        }
    }

    fn below<S: Processes>(
        &self,
        top: u32,
        around: &Around<S>,
        now: &mut HashMap<u32, Seen>,
        unread: &mut HashMap<u32, u32>,
    ) {
        let mut next = vec![top];
        while let Some(pid) = next.pop() {
            for &child in around.table.children.get(&pid).into_iter().flatten() {
                if self.add(child, Joins::Under, around, now, unread) {
                    next.push(child);
                }
            }
        }
    }

    /// Ended since the last look: what each used up to then was counted, and
    /// comes back in the time of the nearest one above it that still runs.
    /// Of an unread one nothing is known, so what comes back isn't counted.
    fn already_counted(&self, now: &HashMap<u32, Seen>, unread: &HashMap<u32, u32>) -> HashMap<u32, u64> {
        let runs = |pid: u32| match (now.get(&pid), self.seen.get(&pid)) {
            (Some(now), Some(last)) => now.usage.born == last.usage.born,
            _ => false,
        };
        let above = |mut ppid: u32| {
            for _ in 0..64 {
                if runs(ppid) {
                    return Some(ppid);
                }
                ppid = self.seen.get(&ppid).map(|p| p.ppid).or_else(|| self.unread.get(&ppid).copied())?;
            }
            None
        };
        let mut owed: HashMap<u32, u64> = HashMap::new();
        for (&pid, last) in &self.seen {
            if !runs(pid) {
                if let Some(heir) = above(last.ppid) {
                    let sum = owed.entry(heir).or_default();
                    *sum = sum.saturating_add(last.usage.own).saturating_add(last.usage.reaped);
                }
            }
        }
        for (pid, ppid) in &self.unread {
            if !unread.contains_key(pid) {
                if let Some(heir) = above(*ppid) {
                    owed.insert(heir, u64::MAX);
                }
            }
        }
        owed
    }
}

#[cfg(test)]
#[path = "process_load_tests.rs"]
mod tests;
