//! The one line for card checks (Verify runs), whatever their workspace: as
//! many run at once as Settings says, first come first served. Two that
//! share a folder never run together: they would build over each other.

use parking_lot::Mutex;
use serde::Serialize;
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::Arc;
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
}

type Start = Box<dyn FnOnce(Place) + Send>;

struct Waiter {
    id: u64,
    check: Check,
    start: Start,
}

struct State {
    places: usize,
    next: u64,
    waiting: VecDeque<Waiter>,
    running: Vec<(u64, Check)>,
    closed: bool,
}

struct Shared {
    state: Mutex<State>,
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
        let state = State {
            places: places.max(1),
            next: 0,
            waiting: VecDeque::new(),
            running: Vec::new(),
            closed: false,
        };
        Self(Arc::new(Shared { state: Mutex::new(state), told: Mutex::new(None) }))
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
                s.waiting.push_back(Waiter { id, check, start: Box::new(start) });
            }
            id
        };
        self.start_next();
        id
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

    pub fn status(&self) -> Status {
        let s = self.0.state.lock();
        Status {
            running: s.running.iter().map(|(_, check)| check.workspace_id.clone()).collect(),
            waiting: s.waiting.len(),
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
        loop {
            let waiter = {
                let mut s = self.0.state.lock();
                if s.closed || s.running.len() >= s.places {
                    break;
                }
                // One whose checkout is in use keeps its turn, takes no place
                // and holds up only those that share a checkout with it.
                let free = (0..s.waiting.len()).find(|&at| {
                    let check = &s.waiting[at].check;
                    !s.running.iter().any(|(_, r)| r.shares_a_checkout(check))
                        && !s.waiting.range(..at).any(|w| w.check.shares_a_checkout(check))
                });
                let Some(waiter) = free.and_then(|at| s.waiting.remove(at)) else { break };
                s.running.push((waiter.id, waiter.check.clone()));
                waiter
            };
            (waiter.start)(Place { queue: self.clone(), id: waiter.id });
        }
        self.tell();
    }
}

#[tauri::command]
pub fn check_queue_status(queue: tauri::State<'_, CheckQueue>) -> Status {
    queue.status()
}

#[cfg(test)]
#[path = "check_queue_tests.rs"]
mod tests;
