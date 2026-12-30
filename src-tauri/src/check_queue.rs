//! The one line for card checks (Verify runs), whatever their workspace: as
//! many run at once as Settings says, first come first served. Two that
//! share a folder never run together: they would build over each other. When
//! the computer is short of memory the next ones wait (`check_memory`).

use crate::check_memory::{may_start, Memory, Watch};
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tauri::Emitter;

pub const CHANGED_EVENT: &str = "check-queue://changed";
/// The most a hand-edited settings.json can ask for.
pub const MOST_PLACES: u32 = 8;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Check {
    pub workspace_id: String,
    /// The checkouts it works in ([`checkout_of`]).
    pub checkouts: Vec<PathBuf>,
}

impl Check {
    fn shares_a_checkout(&self, other: &Check) -> bool {
        self.workspace_id == other.workspace_id || self.checkouts.iter().any(|c| other.checkouts.contains(c))
    }
}

/// The real folder of the checkout `path` is in, so a link to it, or a
/// folder inside it opened as a workspace of its own, names the same one.
/// Outside a repository, the folder itself.
pub fn checkout_of(path: &Path) -> PathBuf {
    let real = crate::platform::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let root = real.ancestors().find(|dir| dir.join(".git").exists()).map(Path::to_path_buf);
    root.unwrap_or(real)
}

/// What the window is told.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Status {
    /// The workspace of each running one.
    running: Vec<String>,
    waiting: usize,
    /// Those of `waiting` whose turn it is and that wait for memory.
    #[serde(skip_serializing_if = "none")]
    held: usize,
}

fn none(count: &usize) -> bool {
    *count == 0
}

type Start = Box<dyn FnOnce(Place) + Send>;

struct Waiter {
    id: u64,
    check: Check,
    start: Start,
    /// When memory first held it. Kept once set (`check_memory::LONGEST`).
    held_since: Option<Duration>,
    /// It is its turn, and the computer is short of memory.
    held: bool,
    /// The person pressed *Start anyway*.
    anyway: bool,
}

struct State {
    places: usize,
    next: u64,
    waiting: VecDeque<Waiter>,
    running: Vec<(u64, Check)>,
    closed: bool,
    memory: Memory,
    /// When one last started for having waited its longest.
    waited_out: Option<Duration>,
    /// Memory holds somebody, said so or not.
    holds: bool,
    /// A thread looks at memory again (`Watch::every`).
    looking: bool,
}

impl State {
    fn held(&self) -> Vec<u64> {
        self.waiting.iter().filter(|w| w.held).map(|w| w.id).collect()
    }
}

struct Shared {
    state: Mutex<State>,
    /// `None`: memory holds nobody.
    watch: Option<Watch>,
    /// Locked while a change is read and told, so the last one told is the
    /// last one there was.
    told: Mutex<Option<Box<dyn Fn(Status) + Send>>>,
}

#[derive(Clone)]
pub struct CheckQueue(Arc<Shared>);

/// A place held. It goes back when this is dropped.
#[must_use = "dropping it gives the place back"]
pub struct Place {
    queue: CheckQueue,
    id: u64,
}

impl Drop for Place {
    fn drop(&mut self) {
        self.queue.0.state.lock().running.retain(|(id, _)| *id != self.id);
        self.queue.start_next();
    }
}

impl Default for CheckQueue {
    fn default() -> Self {
        Self::new(1)
    }
}

impl CheckQueue {
    pub fn new(places: usize) -> Self {
        Self::with(places, None)
    }

    pub fn watching(places: usize, watch: Watch) -> Self {
        Self::with(places, Some(watch))
    }

    fn with(places: usize, watch: Option<Watch>) -> Self {
        let state = State {
            places: places.max(1),
            next: 0,
            waiting: VecDeque::new(),
            running: Vec::new(),
            closed: false,
            memory: Memory::default(),
            waited_out: None,
            holds: false,
            looking: false,
        };
        Self(Arc::new(Shared { state: Mutex::new(state), watch, told: Mutex::new(None) }))
    }

    pub fn tell_window<R: tauri::Runtime>(&self, app: tauri::AppHandle<R>) {
        self.on_change(move |status| {
            let _ = app.emit(CHANGED_EVENT, status);
        });
    }

    fn on_change(&self, told: impl Fn(Status) + Send + 'static) {
        *self.0.told.lock() = Some(Box::new(told));
    }

    fn tell(&self) {
        if let Some(told) = self.0.told.lock().as_ref() {
            told(self.status());
        }
    }

    /// Fewer places never stop a check that runs; more start the next ones
    /// now.
    pub fn set_places(&self, places: usize) {
        self.0.state.lock().places = places.max(1);
        self.start_next();
    }

    /// Get in line. `start` is called once, with the place, on the thread
    /// that made room (this one, when there is a place now): it must hand
    /// the work to another thread and return.
    pub fn join(&self, check: Check, start: impl FnOnce(Place) + Send + 'static) -> u64 {
        let id = {
            let mut s = self.0.state.lock();
            s.next += 1;
            let id = s.next;
            if !s.closed {
                s.waiting.push_back(Waiter { id, check, start: Box::new(start), held_since: None, held: false, anyway: false });
            }
            id
        };
        self.start_next();
        id
    }

    /// Out of the line: its `start` is never called. False when it isn't
    /// waiting any more, because its place came first or Plyloft quits.
    pub fn leave(&self, id: u64) -> bool {
        let left = {
            let mut s = self.0.state.lock();
            let at = s.waiting.iter().position(|w| w.id == id);
            at.and_then(|at| s.waiting.remove(at))
        };
        // One behind it may have waited only for its checkout.
        if left.is_some() {
            self.start_next();
        }
        left.is_some()
    }

    /// 1 for the next in line; 0 when it isn't waiting.
    pub fn position(&self, id: u64) -> usize {
        self.0.state.lock().waiting.iter().position(|w| w.id == id).map_or(0, |at| at + 1)
    }

    /// The workspace whose check one in line waits for, when it isn't a place:
    /// there is a free one, and that check uses its checkout.
    pub fn waits_for(&self, id: u64) -> Option<String> {
        let s = self.0.state.lock();
        if s.running.len() >= s.places {
            return None;
        }
        let at = s.waiting.iter().position(|w| w.id == id)?;
        let check = &s.waiting[at].check;
        s.running
            .iter()
            .map(|(_, running)| running)
            .chain(s.waiting.range(..at).map(|w| &w.check))
            .find(|other| other.shares_a_checkout(check))
            .map(|other| other.workspace_id.clone())
    }

    /// It is its turn, and it waits for memory.
    pub fn is_held(&self, id: u64) -> bool {
        self.0.state.lock().waiting.iter().any(|w| w.id == id && w.held)
    }

    /// *Start anyway*: this one, now, however little memory there is. False
    /// when memory isn't what it waits for.
    pub fn start_anyway(&self, id: u64) -> bool {
        let held = {
            let mut s = self.0.state.lock();
            let waiter = s.waiting.iter_mut().find(|w| w.id == id && w.held);
            waiter.map(|w| w.anyway = true).is_some()
        };
        if held {
            self.start_next();
        }
        held
    }

    pub fn status(&self) -> Status {
        let s = self.0.state.lock();
        Status {
            running: s.running.iter().map(|(_, check)| check.workspace_id.clone()).collect(),
            waiting: s.waiting.len(),
            held: s.waiting.iter().filter(|w| w.held).count(),
        }
    }

    /// Plyloft quits: nobody else gets a place.
    pub fn close(&self) {
        let dropped = {
            let mut s = self.0.state.lock();
            s.closed = true;
            std::mem::take(&mut s.waiting)
        };
        drop(dropped);
    }

    fn start_next(&self) {
        self.start_ready();
        self.tell();
        self.keep_looking();
    }

    /// Starts every check whose turn it is and that memory doesn't hold;
    /// true when it started one.
    fn start_ready(&self) -> bool {
        let mut started = false;
        loop {
            let waiter = {
                let mut s = self.0.state.lock();
                let Some(at) = self.next_ready(&mut s) else { break };
                let Some(waiter) = s.waiting.remove(at) else { break };
                if let (true, Some(watch)) = (waiter.held, &self.0.watch) {
                    s.memory = Memory::after_a_start((watch.now)());
                }
                s.running.push((waiter.id, waiter.check.clone()));
                waiter
            };
            started = true;
            (waiter.start)(Place { queue: self.clone(), id: waiter.id });
        }
        started
    }

    /// The first in line that can have a free place now. Marks those that
    /// could and that memory holds.
    fn next_ready(&self, s: &mut State) -> Option<usize> {
        let were_held = s.held();
        for waiter in &mut s.waiting {
            waiter.held = false;
        }
        s.holds = false;
        if s.closed || s.running.len() >= s.places {
            return None;
        }
        let places = s.places - s.running.len();
        // One whose checkout is in use keeps its turn, takes no place and
        // holds up only those that share a checkout with it.
        let free: Vec<usize> = (0..s.waiting.len())
            .filter(|&at| {
                let check = &s.waiting[at].check;
                !s.running.iter().any(|(_, r)| r.shares_a_checkout(check))
                    && !s.waiting.range(..at).any(|w| w.check.shares_a_checkout(check))
            })
            .collect();
        let (Some(watch), Some(first)) = (&self.0.watch, free.first()) else { return free.first().copied() };
        let now = (watch.now)();
        let before = s.memory;
        let read = (watch.read)();
        s.memory = match &read {
            Some((facts, pressure)) => before.after(now, facts.total_bytes, facts.available_bytes, *pressure),
            None => Memory::Enough,
        };
        if s.memory.is_short() != before.is_short() {
            let facts = read.map(|(facts, _)| crate::memory_facts::log_text(&facts)).unwrap_or_default();
            log::info!("card checks: {} ({facts})", if s.memory.is_short() { "new ones wait for memory" } else { "memory is back" });
        }
        if s.memory == Memory::Enough {
            let next = &mut s.waiting[*first];
            next.held = were_held.contains(&next.id);
            return Some(*first);
        }
        let others_run = !s.running.is_empty();
        let since_last = s.waited_out.map(|last| now.saturating_sub(last));
        for &at in free.iter().take(places) {
            let short = s.memory.is_short();
            let waiter = &mut s.waiting[at];
            let since = *waiter.held_since.get_or_insert(now);
            waiter.held = short;
            if may_start(s.memory, others_run, now.saturating_sub(since), since_last, waiter.anyway) {
                if !waiter.anyway {
                    s.waited_out = Some(now);
                }
                return Some(at);
            }
        }
        // One asked for by hand goes even when fewer places are free now.
        let asked = free.into_iter().find(|&at| s.waiting[at].anyway);
        s.holds = asked.is_none();
        asked
    }

    /// Memory again, a while later. Tells the window only what changed.
    /// False when nobody waits for it any more.
    fn look_again(&self) -> bool {
        let before = self.0.state.lock().held();
        let started = self.start_ready();
        let (held, more) = {
            let mut s = self.0.state.lock();
            s.looking = s.holds && !s.closed;
            (s.held(), s.looking)
        };
        if started || held != before {
            self.tell();
        }
        more
    }

    /// While memory holds a check, a thread looks again: nothing else would
    /// wake the line when memory comes back.
    fn keep_looking(&self) {
        let Some(every) = self.0.watch.as_ref().and_then(|watch| watch.every) else { return };
        {
            let mut s = self.0.state.lock();
            if s.looking || s.closed || !s.holds {
                return;
            }
            s.looking = true;
        }
        let queue = self.clone();
        let looks = move || loop {
            std::thread::sleep(every);
            if !queue.look_again() {
                break;
            }
        };
        if let Err(error) = std::thread::Builder::new().name("check-memory".into()).spawn(looks) {
            log::warn!("card checks: nobody can look at memory again: {error}");
            self.0.state.lock().looking = false;
        }
    }
}

#[tauri::command]
pub fn check_queue_status(queue: tauri::State<'_, CheckQueue>) -> Status {
    queue.status()
}

/// The card's *Start anyway*. False when its checks don't wait for memory
/// (any more): there is nothing to say, what they do now is on the card.
#[tauri::command]
pub fn check_start_anyway(verify: tauri::State<'_, crate::verify::VerifyRegistry>, workspace_id: String, card_id: String) -> bool {
    verify.start_anyway(&workspace_id, &card_id)
}

#[cfg(test)]
#[path = "check_queue_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "check_queue_memory_tests.rs"]
mod memory_tests;
