//! What a card's edits send to its GitHub issue, off the main thread.
//!
//! The commands save the card at once, where they are called, so edits keep
//! their order and the window its answer; GitHub's half waits here. One line
//! per card: a card's edits reach its issue in order, and those made while
//! one is on its way go together, as the card is by then. [`AT_ONCE`] cards
//! are sent at a time, not one `gh` per card of a board moved in one go.
//!
//! From the save until the issue has it, the card is `sync_pending` with the
//! baselines of its edit (`issue_edit::owe`): a Sync meanwhile doesn't pull
//! the older text over it, and after a quit the next Sync sends it. A Sync
//! leaves a card in this line to it, and keeps a card it sends itself out of
//! it meanwhile ([`hold`]). A quit waits a moment for what is on its way
//! ([`finish_before_exit`]).

use crate::commands::{gh_push_area_label_soon, gh_sync_card_create, workspace_github_target};
use crate::issue_edit::gh_sync_card_edit;
use crate::kanban::{KanbanCard, KanbanStore};
use crate::workspace::WorkspaceStore;
use parking_lot::{Condvar, Mutex};
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, LazyLock};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

const AT_ONCE: usize = 2;
/// How long a new card's issue waits for a Sync of its board to finish
/// before it is left to the next one.
const BOARD_PATIENCE: Duration = Duration::from_secs(30);
/// The longest [`settle`] waits: a `gh` and its look-up are bounded.
const SETTLE: Duration = Duration::from_secs(120);
/// Past this, a press that waits says so.
const QUIET: Duration = Duration::from_secs(2);
pub const WAITING_EVENT: &str = "card-github://waiting";
/// The longest a quit waits: a `gh` that answers takes 1 to 3 seconds, and
/// what is cut is found again (`issue_attempt`).
const EXIT_WAIT: Duration = Duration::from_secs(4);

type Key = (String, String);

/// What is owed to a card's issue.
#[derive(Debug, Clone, Default)]
struct Owed {
    /// The repository the board was on. An edit of an issue goes there or
    /// nowhere, a Sync included (`GhLastRead::repo`); a card with no issue
    /// yet gets one where its board is by then.
    repo: String,
    /// The issue itself: the card was just made.
    create: bool,
    /// The card before the first of these edits.
    before: Option<Box<KanbanCard>>,
    text: bool,
    column: bool,
    /// `sync_pending` is this line's own, so it takes it off.
    own_pending: bool,
}

impl Owed {
    /// These and the ones that came after.
    fn and(self, later: Owed) -> Owed {
        if self.repo != later.repo {
            return later;
        }
        Owed {
            repo: self.repo,
            create: self.create || later.create,
            before: self.before.or(later.before),
            text: self.text || later.text,
            column: self.column || later.column,
            own_pending: self.own_pending,
        }
    }
}

/// The card as it was last sent, for what follows it in its line: the text
/// GitHub has by then is this one's, not the one before every edit.
struct Sent {
    card: KanbanCard,
    own_pending: bool,
}

type Send_ = Arc<dyn Fn(&Key, Owed, Option<Sent>) -> Option<Sent> + Send + Sync>;

struct Waiting {
    key: Key,
    owed: Owed,
    send: Send_,
}

#[derive(Default)]
struct State {
    waiting: VecDeque<Waiting>,
    /// The cards on their way.
    sending: Vec<Key>,
    /// The cards a Sync sends.
    held: Vec<Key>,
    /// Plyloft quits: nothing more goes.
    closed: bool,
    /// Only for a card with more waiting.
    sent: HashMap<Key, Sent>,
    workers: usize,
}

impl State {
    fn has(&self, key: &Key) -> bool {
        self.is_on_its_way(key) || self.waiting.iter().any(|w| w.key == *key)
    }

    fn is_on_its_way(&self, key: &Key) -> bool {
        self.sending.contains(key) || self.held.contains(key)
    }

    /// The first card not on its way, with everything it owes.
    fn next(&mut self) -> Option<(Key, Owed, Option<Sent>, Send_)> {
        if self.closed {
            return None;
        }
        let at = self.waiting.iter().position(|w| !self.is_on_its_way(&w.key))?;
        let first = self.waiting.remove(at)?;
        let mut owed = first.owed;
        let mut rest = VecDeque::new();
        for waiting in std::mem::take(&mut self.waiting) {
            if waiting.key == first.key {
                owed = owed.and(waiting.owed);
            } else {
                rest.push_back(waiting);
            }
        }
        self.waiting = rest;
        self.sending.push(first.key.clone());
        let sent = self.sent.remove(&first.key);
        Some((first.key, owed, sent, first.send))
    }
}

#[derive(Default)]
struct Line {
    state: Mutex<State>,
    moved: Condvar,
}

static LINE: LazyLock<Arc<Line>> = LazyLock::new(Arc::default);

impl Line {
    fn join(self: &Arc<Self>, key: Key, owed: Owed, send: Send_) {
        self.state.lock().waiting.push_back(Waiting { key, owed, send });
        self.start_worker();
    }

    fn start_worker(self: &Arc<Self>) {
        let mut state = self.state.lock();
        if state.workers >= AT_ONCE || state.waiting.is_empty() || state.closed {
            return;
        }
        state.workers += 1;
        drop(state);
        let line = self.clone();
        if let Err(error) = std::thread::Builder::new().name("card-github".into()).spawn(move || line.work()) {
            // The cards stay pending: the next edit, or a Sync, sends them.
            log::warn!("cards: couldn't start sending to GitHub: {error}");
            self.state.lock().workers -= 1;
        }
    }

    fn work(&self) {
        loop {
            let (key, owed, sent, send) = {
                let mut state = self.state.lock();
                match state.next() {
                    Some(next) => next,
                    None => {
                        state.workers -= 1;
                        return;
                    }
                }
            };
            let sent = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| send(&key, owed, sent))).unwrap_or_else(|_| {
                log::error!("cards: sending card '{}' to GitHub panicked", key.1);
                None
            });
            let mut state = self.state.lock();
            state.sending.retain(|k| *k != key);
            if let (Some(sent), true) = (sent, state.has(&key)) {
                state.sent.insert(key, sent);
            }
            drop(state);
            self.moved.notify_all();
        }
    }

    /// Keep `key` out of the line until this is dropped; `None` when it is
    /// in it.
    fn hold(self: &Arc<Self>, key: Key) -> Option<Held> {
        let mut state = self.state.lock();
        if state.has(&key) {
            return None;
        }
        state.held.push(key.clone());
        Some(Held { line: self.clone(), key })
    }

    /// Nothing more goes; wait for what is on its way. How many cards still
    /// were when the wait ended.
    fn finish(&self, longest: Duration) -> usize {
        let until = Instant::now() + longest;
        let mut state = self.state.lock();
        state.closed = true;
        while !state.sending.is_empty() {
            if self.moved.wait_until(&mut state, until).timed_out() {
                break;
            }
        }
        state.sending.len()
    }

    /// Wait until nothing of `key` is owed, ahead of the other cards. False
    /// when something still is after `longest`.
    fn settle(&self, key: &Key, longest: Duration) -> bool {
        let until = Instant::now() + longest;
        let mut state = self.state.lock();
        if state.has(key) {
            let (first, rest): (VecDeque<_>, VecDeque<_>) = std::mem::take(&mut state.waiting).into_iter().partition(|w| w.key == *key);
            state.waiting = first.into_iter().chain(rest).collect();
        }
        while state.has(key) {
            if state.closed || self.moved.wait_until(&mut state, until).timed_out() {
                return !state.has(key);
            }
        }
        true
    }
}

/// See [`hold`].
pub(crate) struct Held {
    line: Arc<Line>,
    key: Key,
}

impl Drop for Held {
    fn drop(&mut self) {
        self.line.state.lock().held.retain(|key| *key != self.key);
        self.line.moved.notify_all();
        // What came meanwhile.
        self.line.start_worker();
    }
}

/// For a Sync about to send this card itself: `None` when the card is in the
/// line, which sends it; else its edits wait in it until this is dropped.
pub(crate) fn hold(workspace_id: &str, card_id: &str) -> Option<Held> {
    LINE.hold((workspace_id.into(), card_id.into()))
}

/// Plyloft quits: see [`Line::finish`]. Before the `gh` children are killed.
pub(crate) fn finish_before_exit() -> usize {
    LINE.finish(EXIT_WAIT)
}

/// Wait until GitHub has what was edited on this card, or couldn't be given
/// it: a card just made has its issue then. For a command on a worker that
/// needs the issue; never on the main thread, nor under a lock GitHub's half
/// takes. `tell`: a person waits for it, and is told when it takes a while.
pub(crate) fn settle<R: tauri::Runtime>(tell: Option<&tauri::AppHandle<R>>, workspace_id: &str, card_id: &str) {
    let key = (workspace_id.into(), card_id.into());
    if let Some(app) = tell {
        if LINE.settle(&key, QUIET) {
            return;
        }
        let _ = app.emit(WAITING_EVENT, workspace_id);
    }
    LINE.settle(&key, SETTLE);
}

/// Wait at most `longest` for this card's half to be over, sent or not. False
/// when it is still here: it goes on by itself.
pub(crate) fn settle_within(workspace_id: &str, card_id: &str, longest: Duration) -> bool {
    LINE.settle(&(workspace_id.into(), card_id.into()), longest)
}

/// A card just made, already saved: its issue on a GitHub Issues board, and
/// its area's label. Nothing on any other.
pub(crate) fn made<R: tauri::Runtime>(app: &tauri::AppHandle<R>, store: &KanbanStore, card: &KanbanCard) {
    let Some(repo) = on_github(app, card) else { return };
    // Pending until it has one: after a quit, a Sync makes it.
    let _ = store.set_github_sync(&card.workspace_id, &card.id, None, Some(true), None);
    join(app, card, Owed { repo, create: true, own_pending: true, ..Default::default() });
}

/// The member's edit that turned `before` into `after`, already saved:
/// `text` (title, brief, knowledge) and `column` say what it touched.
pub(crate) fn edited<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    store: &KanbanStore,
    before: KanbanCard,
    after: &KanbanCard,
    text: bool,
    column: bool,
) {
    let Some(repo) = on_github(app, after).filter(|_| text || column) else { return };
    let own_pending = !before.sync_pending || LINE.state.lock().has(&key_of(after));
    crate::issue_edit::owe(store, &repo, &before, after, text, column);
    join(app, after, Owed { repo, before: Some(Box::new(before)), text, column, own_pending, ..Default::default() });
}

fn key_of(card: &KanbanCard) -> Key {
    (card.workspace_id.clone(), card.id.clone())
}

/// The repository of its issue. A card that reviews a pull request never has
/// one.
fn on_github<R: tauri::Runtime>(app: &tauri::AppHandle<R>, card: &KanbanCard) -> Option<String> {
    let workspaces = app.try_state::<WorkspaceStore>().filter(|_| card.pr_review.is_none())?;
    workspace_github_target(&workspaces, &card.workspace_id)
}

fn join<R: tauri::Runtime>(app: &tauri::AppHandle<R>, card: &KanbanCard, owed: Owed) {
    let app = app.clone();
    #[cfg(test)]
    let Some(prepare) = ON_WORKERS.with(|slot| slot.borrow().clone()) else {
        send(&app, &key_of(card), owed, None);
        return;
    };
    let send: Send_ = Arc::new(move |key, owed, sent| {
        #[cfg(test)]
        prepare();
        send(&app, key, owed, sent)
    });
    LINE.join(key_of(card), owed, send);
}

#[cfg(test)]
thread_local! {
    /// The `gh` a test pretends is its own thread's, so its cards are sent
    /// on that thread, unless it says how a worker prepares its own.
    static ON_WORKERS: std::cell::RefCell<Option<Arc<dyn Fn() + Send + Sync>>> = const { std::cell::RefCell::new(None) };
}

fn send<R: tauri::Runtime>(app: &tauri::AppHandle<R>, key: &Key, owed: Owed, sent: Option<Sent>) -> Option<Sent> {
    let (workspace_id, card_id) = (key.0.as_str(), key.1.as_str());
    let (workspaces, store) = (app.try_state::<WorkspaceStore>()?, app.try_state::<KanbanStore>()?);
    let repo = workspace_github_target(&workspaces, workspace_id)?;
    if repo != owed.repo {
        log::info!("cards: card '{card_id}' was edited for {}, its board is on {repo} now; left to a Sync", owed.repo);
        return None;
    }
    // OB-7b: the workspace's GitHub account for its issue calls.
    let _github = crate::github_account::enter_for_workspace(&workspaces, workspace_id);
    let own_pending = sent.as_ref().map_or(owed.own_pending, |sent| sent.own_pending);
    let mut last = sent.map(|sent| sent.card);
    if owed.create {
        if let Ok(card) = store.get_card(workspace_id, card_id) {
            last = gh_sync_card_create(&store, &repo, workspace_id, &card, BOARD_PATIENCE).or(last);
            gh_push_area_label_soon(app, workspace_id, card_id);
        }
    }
    // Quitting: the card is pending, and a Sync sends the rest.
    let go_on = (owed.text || owed.column) && !LINE.state.lock().closed;
    if let (true, Ok(card)) = (go_on, store.get_card(workspace_id, card_id)) {
        let before = last.take().or(owed.before.map(|card| *card)).unwrap_or_else(|| card.clone());
        // The issue just made has these edits already.
        let text = owed.text && !(owed.create && same_text(&before, &card));
        let landed = gh_sync_card_edit(&store, &repo, workspace_id, Some(&before), &card, text, owed.column);
        if text && landed && own_pending {
            let done = store.with_card_unstamped(workspace_id, card_id, |now| {
                // An edit made meanwhile is still owed.
                now.sync_pending = now.sync_pending && !same_text(now, &card);
                Ok(())
            });
            if let Err(error) = done {
                log::warn!("cards: card '{card_id}' stays pending: {error}");
            }
        }
        last = Some(card);
    }
    crate::kanban::emit_kanban_changed(app, workspace_id);
    last.map(|card| Sent { card, own_pending })
}

fn same_text(a: &KanbanCard, b: &KanbanCard) -> bool {
    a.title == b.title && a.notes == b.notes && a.knowledge == b.knowledge && a.gh_raw_remainder == b.gh_raw_remainder
}

#[cfg(test)]
#[path = "card_github_line_tests.rs"]
mod tests;
