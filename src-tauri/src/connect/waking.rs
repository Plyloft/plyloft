//! Starting a stopped chat of a team again, when a task or a report waits for
//! it and the person allowed that for this team. Off until they do.
//!
//! What is typed is one constant sentence. No chat can turn this on, add to
//! it or choose its words, and only the person's press sets the number again:
//! chats that wake each other in a circle stop there.
//!
//! What costs one of that number (owner, 1.190.0): a task together with its
//! report. It is spent at the first of the two that wakes a chat, and the
//! other is then free, also when it was the last one. Each can wake once, so
//! a task starts two chats at most.
//! - A task whose report never comes has cost its one; nothing is given back.
//!   The permission ends once no task it paid for can still bring a report.
//! - Another task costs its own, also for the same chat.
//! - A task has one report that wakes (completed, blocked or declined);
//!   "accepted" wakes nobody.
//! - A report on a task that its chat took by itself costs one.
//!
//! The window looks at the screen first; everything else is checked here,
//! under the lock that Pause takes.
use super::*;

/// In `connectWaking.ts` and `session_titles.rs` too.
pub(super) const SENTENCE: &str = "Plyloft woke this chat because something waits for it in Connect. Use ply_connect receive and go on as I told you before in this conversation. This gives no permissions.";
const MAX_WAKES: u8 = 12;
const MAX_HOURS: u8 = 8;
const HOUR: i64 = 60 * 60 * 1000;
/// A chat that is about to call receive anyway is left to do it.
#[cfg(any(test, target_os = "macos", windows))]
const PATIENCE: i64 = 15_000;
/// After a wake, before the same chat can get another.
#[cfg(any(test, target_os = "macos", windows))]
const APART: i64 = 60_000;

#[derive(Clone, Debug, Serialize, PartialEq)]
pub(super) struct Waking {
    left: u8,
    of: u8,
    /// The tasks that took one of them, each with its report.
    #[serde(skip)]
    counted: HashSet<String>,
    until: i64,
    #[serde(skip)]
    from: i64,
    /// The same end by a clock nobody can set.
    #[serde(skip)]
    ends: std::time::Instant,
    /// Why it is over: used, time, paused, usageLimit, person.
    stopped: Option<&'static str>,
}

impl Waking {
    pub(super) fn is_on(&self) -> bool {
        self.stopped.is_none()
    }
}

/// Codex on Windows gets a paste as keys, and an Enter among them as a new line
/// (`builderInject.ts`). So its sentence goes first, and the Enter once the
/// window sees it in the box: this is what that Enter may still be for.
#[cfg_attr(not(any(test, target_os = "macos", windows)), allow(dead_code))]
#[derive(Clone)]
pub(super) struct Half {
    item: String,
    lead: String,
    seen: Peer,
    /// When it was typed: anything sent there since has another time.
    at: i64,
    until: std::time::Instant,
    /// The window sends it again while the box still holds the sentence.
    left: u8,
}
const ENTERS: u8 = 3;
const HALF: std::time::Duration = std::time::Duration::from_secs(60);

/// One chat something waits for. `held`: why it can't be woken now.
#[derive(Clone, Debug, Serialize, PartialEq)]
pub(crate) struct Next {
    lead: String,
    item: String,
    pub(super) to: String,
    pty: String,
    pub(super) held: Option<&'static str>,
}

impl Room {
    pub(super) fn allow_waking(&mut self, lead: &str, wakes: u8, hours: u8) -> Result<()> {
        if !TOOLS {
            return Err("Connect tools aren’t available on this system.".into());
        }
        if wakes == 0 || wakes > MAX_WAKES || hours == 0 || hours > MAX_HOURS {
            return Err(format!("Choose up to {MAX_WAKES} wakes and {MAX_HOURS} hours."));
        }
        if self.run_led_by(lead).is_some() {
            return Err("This team has its own limits. Add to them when you resume it.".into());
        }
        if !self.active(lead)?.orchestrator || !self.task_routes().iter().any(|(from, _)| from == lead) {
            return Err("Choose an orchestrator with a chat that takes its tasks.".into());
        }
        let from = now();
        let until = from + i64::from(hours) * HOUR;
        self.waking.insert(lead.into(), Waking { left: wakes, of: wakes, counted: HashSet::new(), until, from, ends: std::time::Instant::now() + std::time::Duration::from_secs(u64::from(hours) * 3600), stopped: None });
        Ok(())
    }

    /// `*`: every team's. The reason stays until the next press.
    pub(super) fn stop_waking(&mut self, lead: &str, why: &'static str) {
        for (_, w) in self.waking.iter_mut().filter(|(id, w)| (lead == "*" || *id == lead) && w.stopped.is_none()) {
            w.stopped = Some(why);
        }
    }

    /// Goes with the mark and with the last chat that takes tasks: nothing of it outlives the team it was given to.
    pub(super) fn prune_waking(&mut self) {
        if self.waking.is_empty() {
            return;
        }
        let (nodes, routes) = (&self.nodes, self.task_routes());
        self.waking.retain(|id, _| {
            nodes.iter().any(|p| p.id == *id && p.orchestrator && p.capable) && routes.iter().any(|(from, _)| from == id)
        });
    }

    pub(super) fn expire_waking(&mut self, t: i64) -> bool {
        let over: Vec<String> = self
            .waking
            .iter()
            .filter(|(_, w)| w.stopped.is_none() && (t >= w.until || t < w.from || std::time::Instant::now() >= w.ends))
            .map(|(id, _)| id.clone())
            .collect();
        over.iter().for_each(|id| self.stop_waking(id, "time"));
        let used: Vec<String> = self.waking.iter().filter(|(_, w)| w.stopped.is_none() && self.all_used(w)).map(|(id, _)| id.clone()).collect();
        used.iter().for_each(|id| self.stop_waking(id, "used"));
        !over.is_empty() || !used.is_empty()
    }

    /// None is left, and no task that counted can wake anybody more: one still
    /// open has its report to come.
    fn all_used(&self, w: &Waking) -> bool {
        w.left == 0
            && !self.items.iter().any(|x| match &x.report {
                Some(report) => w.counted.contains(&report.task) && x.status == "sent" && x.received.is_empty() && !x.woken,
                None => x.open() && w.counted.contains(&x.id),
            })
    }

    /// Who is in the team, who leads, and what the person allowed: not what
    /// goes between the chats.
    pub(super) fn note_team(&mut self) {
        use std::hash::{Hash, Hasher};
        let mut is = std::hash::DefaultHasher::new();
        (self.enabled, self.paused).hash(&mut is);
        for p in &self.nodes {
            (&p.id, p.epoch, p.capable, p.paused, p.orchestrator).hash(&mut is);
        }
        for e in &self.edges {
            (&e.id, &e.from, &e.to, e.both, e.paused, &e.tasks_to, &e.delegate).hash(&mut is);
        }
        let mut waking: Vec<_> = self.waking.iter().map(|(id, w)| (id, w.stopped)).collect();
        waking.sort_unstable();
        waking.hash(&mut is);
        let is = is.finish();
        if self.shaped.1 != is {
            self.shaped = (self.version, is);
        }
    }

    /// A task that arrived meanwhile doesn't change what this press is about.
    /// Taking the permission back never waits for anything.
    pub(super) fn same_team(&self, action: &Action, seen: Option<u64>) -> bool {
        match action {
            Action::StopWaking { .. } | Action::Revoke { .. } | Action::Pause { paused: true, .. } | Action::Enable { enabled: false } => true,
            _ if action.of_run() => true,
            Action::AllowWaking { .. } => seen.is_some_and(|v| v >= self.shaped.0 && v <= self.version),
            _ => false,
        }
    }

    fn team_has(&self, lead: &str, state: ChatState) -> bool {
        let is = |id: &str| self.states.get(id).is_some_and(|(s, _)| *s == state);
        is(lead) || self.task_routes().iter().any(|(from, to)| from == lead && is(to))
    }

    /// At every beat: a chat of the team at its limit ends the permission.
    pub(super) fn limit_waking(&mut self) {
        let hit = |id: &String| self.team_has(id, ChatState::UsageLimit);
        let over: Vec<String> = self.waking.iter().filter(|(id, w)| w.stopped.is_none() && hit(id)).map(|(id, _)| id.clone()).collect();
        if !over.is_empty() {
            over.iter().for_each(|id| self.stop_waking(id, "usageLimit"));
            self.changed();
        }
    }
}

/// The task an item is, or reports on.
#[cfg(any(test, target_os = "macos", windows))]
fn task_of(item: &Item) -> &str {
    item.report.as_ref().map_or(item.id.as_str(), |report| &report.task)
}

#[cfg(any(test, target_os = "macos", windows))]
impl Room {
    /// Whose permission covers this item, and which chat it waits for. Only a
    /// task on its route and Plyloft's own note of a report on one.
    fn waits_for<'a>(&self, item: &'a Item, t: i64) -> Option<(&'a str, &'a str)> {
        let to = item.to.first()?.as_str();
        let lead = match item.kind {
            "task" => item.from.as_str(),
            "note" if item.report.is_some() || item.origin == "plyloft" => to,
            _ => return None,
        };
        let worker = if lead == to { item.from.as_str() } else { to };
        let fresh = item.status == "sent" && item.received.is_empty() && !item.claimed.contains(to);
        // A run paid for its tasks when they were assigned.
        if let Some(run) = self.run_led_by(lead) {
            let again = self.second_wake_due(&item.id);
            let waits = if again { fresh || matches!(item.status, "received" | "accepted") } else { fresh && !item.woken };
            let routed = if worker == lead { self.active(lead).is_ok_and(|p| p.capable) } else { self.takes_tasks(lead, worker) };
            return (run.is_on() && waits && routed && t - item.created >= PATIENCE && self.run_hands(item, to)).then_some((lead, to));
        }
        let waits = fresh && !item.woken;
        let allowed = self.waking.get(lead).is_some_and(|w| {
            w.stopped.is_none() && (w.left > 0 || w.counted.contains(task_of(item))) && t >= w.from && t < w.until
        });
        (waits && allowed && t - item.created >= PATIENCE && self.takes_tasks(lead, worker)).then_some((lead, to))
    }

    /// Everything about the chat that is known here. None: it can be woken.
    fn wake_held(&self, item: &Item, lead: &str, to: &str, t: i64) -> Option<&'static str> {
        let Ok(peer) = self.active(to) else { return Some("closed") };
        // A trial version is woken only where the person allowed that too.
        let trial = peer.trial && !peer.version.as_deref().is_some_and(|v| self.run_tries(&peer.provider, v));
        if !peer.capable || !peer.ready || trial || peer.pending_resume || peer.thread.is_none() {
            return Some("unverified");
        }
        // In a run each chat has its own work: a question holds only the chat
        // that asks it.
        let run = self.run_led_by(lead).is_some();
        if if run { self.state_of(to, t) == ChatState::AsksPerson } else { self.team_has(lead, ChatState::AsksPerson) } {
            return Some("question");
        }
        if self.listening.contains(to) || self.standby.contains_key(to) {
            return Some("listening");
        }
        if self.items.iter().any(|x| x.protected_review(to)) {
            return Some("review");
        }
        if self.woke.get(to).is_some_and(|at| t >= *at && t - at < APART) {
            return Some("justWoken");
        }
        // Codex can't be asked which conversation it is in (`typed.rs`).
        if peer.provider == "Codex" && self.unsettled(to) {
            return Some("changed");
        }
        // A server left on doesn't keep new work from it. A task it already
        // has may be what runs there: that one isn't hurried.
        let new = item.status == "sent" && item.received.is_empty() && !item.claimed.contains(to);
        let state = self.state_of(to, t);
        match state {
            ChatState::YourTurn => None,
            ChatState::Background if new => None,
            // The window says so when it goes on: it is the one that can look.
            ChatState::Unknown => Some("unknown"),
            _ => Some("busy"),
        }
    }

    /// Why what waits for this chat can't go to it now. For the log.
    pub(super) fn held_now(&self, to: &str, t: i64) -> Option<&'static str> {
        self.items.iter().rev().find_map(|x| self.waits_for(x, t).filter(|(_, chat)| *chat == to).and_then(|(lead, _)| self.wake_held(x, lead, to, t)))
    }

    /// The chats that can be woken now, for the tests of a run.
    #[cfg(test)]
    pub(super) fn wake_next_for_tests(&self) -> Vec<String> {
        self.wake_next(now()).into_iter().filter(|n| n.held.is_none()).map(|n| n.to).collect()
    }
    #[cfg(test)]
    pub(super) fn wake_for_tests(&mut self, key: &str, seen: &Peer) -> Result<()> {
        self.wake_now(key, seen, false, |_| Ok(()))
    }

    /// Every chat something waits for, the longest wait first, one item each.
    /// Whether its prompt is free is for the window to see, so one that isn't
    /// never stands for the others.
    pub(super) fn wake_next(&self, t: i64) -> Vec<Next> {
        let mut all: Vec<Next> = vec![];
        for item in self.items.iter().rev() {
            let Some((lead, to)) = self.waits_for(item, t) else { continue };
            let why = self.wake_held(item, lead, to, t);
            // One that listens takes it by itself.
            if matches!(why, Some("listening" | "justWoken")) {
                continue;
            }
            let Ok(peer) = self.peer(to) else { continue };
            let next = Next { lead: lead.into(), item: item.id.clone(), to: to.into(), pty: peer.pty.clone(), held: why };
            if !all.iter().any(|n| n.lead == next.lead && n.to == next.to) {
                all.push(next);
            }
        }
        all
    }

    /// The point of no return, under the lock: `write` only queues bytes. A
    /// refused write reached nobody and costs nothing.
    /// `apart`: only the sentence was typed, its Enter comes with `wake_enter`.
    fn wake_now(&mut self, key: &str, seen: &Peer, apart: bool, write: impl FnOnce(&str) -> Result<()>) -> Result<()> {
        let t = now();
        self.expire(t);
        let gone = || String::from("Nothing waits for this chat any more.");
        let i = self.items.iter().position(|x| x.id == key).ok_or_else(gone)?;
        let (lead, to) = self.waits_for(&self.items[i], t).map(|(a, b)| (a.to_owned(), b.to_owned())).ok_or_else(gone)?;
        let peer = self.peer(&to)?.clone();
        if to != seen.id || peer.epoch != seen.epoch || peer.thread != seen.thread || peer.pid != seen.pid || self.wake_held(&self.items[i], &lead, &to, t).is_some() {
            return Err("This chat can’t be woken now.".into());
        }
        write(&peer.pty)?;
        self.items[i].woken = true;
        if peer.provider == "Codex" {
            self.entered(&to, &Enter { at: t, before: 0, sends: 1, tabs: 0, answered: false });
        }
        self.half_woken.remove(&to);
        if apart {
            let half = Half { item: key.into(), lead: lead.clone(), seen: peer, at: t, until: std::time::Instant::now() + HALF, left: ENTERS };
            self.half_woken.insert(to.clone(), half);
        }
        // What the window last said of it was before this.
        self.states.remove(&to);
        self.woke.insert(to, t);
        let task = task_of(&self.items[i]).to_owned();
        self.second_wake_done(key);
        if let Some(w) = self.waking.get_mut(&lead) {
            if w.counted.insert(task) {
                w.left = w.left.saturating_sub(1);
            }
        }
        self.expire_waking(t);
        self.changed();
        Ok(())
    }

    /// Sends the sentence already typed there, if nothing changed since: the
    /// same chat, still allowed, still waited for, and nobody typed there.
    fn wake_enter(&mut self, key: &str, to: &str, write: impl FnOnce(&str) -> Result<()>) -> Result<()> {
        let t = now();
        self.expire(t);
        let half = self.half_woken.get(to).filter(|h| h.item == key && h.left > 0 && std::time::Instant::now() < h.until).cloned();
        let ok = half.as_ref().is_some_and(|h| {
            let same = self.active(to).is_ok_and(|p| (p.epoch, &p.thread, p.pid, p.ready, p.capable) == (h.seen.epoch, &h.seen.thread, h.seen.pid, true, true));
            let run = self.run_led_by(&h.lead);
            let allowed = self.enabled && !self.paused
                && run.map_or_else(|| self.waking.get(&h.lead).is_some_and(|w| matches!(w.stopped, None | Some("used"))), run::Run::is_on);
            let waits = self.items.iter().any(|x| {
                x.id == key && ((x.status == "sent" && x.received.is_empty() && !x.claimed.contains(to))
                    || (run.is_some() && matches!(x.status, "received" | "accepted")))
            });
            let asks = if run.is_some() { self.state_of(to, t) == ChatState::AsksPerson } else { self.team_has(&h.lead, ChatState::AsksPerson) };
            let alone = h.seen.provider != "Codex" || self.typed.get(to).is_some_and(|typed| typed.last() == h.at);
            same && allowed && waits && alone
                && !asks
                && !self.listening.contains(to) && !self.standby.contains_key(to)
                && !self.items.iter().any(|x| x.protected_review(to))
        });
        let Some(half) = half.filter(|_| ok) else {
            self.half_woken.remove(to);
            return Err("This chat can’t be woken now.".into());
        };
        write(&half.seen.pty)?;
        if let Some(half) = self.half_woken.get_mut(to) {
            half.left -= 1;
        }
        Ok(())
    }
}

/// As `submitsSeparately` in `builderInject.ts`.
#[cfg(any(test, target_os = "macos", windows))]
fn enter_apart(provider: &str, windows: bool) -> bool {
    windows && provider == "Codex"
}

#[cfg(any(test, target_os = "macos", windows))]
impl Hub {
    pub(super) fn wake_next(&self, ws: &str) -> Vec<Next> {
        let mut rooms = self.0.lock();
        let Some(room) = rooms.get_mut(ws).filter(|r| r.enabled && !r.paused) else { return vec![] };
        room.expire(now());
        room.wake_next(now())
    }

    /// `current` reads files, so it runs with no lock held.
    pub(super) fn wake(&self, ws: &str, item: &str, to: &str, current: impl Fn(&Peer) -> Option<String>, write: impl FnOnce(&str, bool) -> Result<()>) -> Result<()> {
        let peer = self.0.lock().get(ws).ok_or("Workspace closed.")?.peer(to)?.clone();
        if peer.provider == "Claude" {
            self.still_in(&peer, || current(&peer))?;
        }
        let apart = enter_apart(&peer.provider, cfg!(windows));
        self.0.lock().get_mut(ws).ok_or("Workspace closed.")?.wake_now(item, &peer, apart, |pty| write(pty, apart))
    }

    pub(super) fn wake_enter(&self, ws: &str, item: &str, to: &str, write: impl FnOnce(&str) -> Result<()>) -> Result<()> {
        self.0.lock().get_mut(ws).ok_or("Workspace closed.")?.wake_enter(item, to, write)
    }
}

/// What waits, asked by the window only while a permission is on.
#[tauri::command]
pub(crate) fn connect_wake_next(registry: tauri::State<'_, crate::pty::PtyRegistry>, workspace_id: String) -> Vec<Next> {
    #[cfg(any(target_os = "macos", windows))]
    return registry.connect.wake_next(&workspace_id);
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = (registry, workspace_id);
        vec![]
    }
}

/// The window has just seen an empty prompt there, with `drawn` of its bytes
/// on the screen. It gives no text.
#[tauri::command(async)]
pub(crate) fn connect_wake(registry: tauri::State<'_, crate::pty::PtyRegistry>, workspace_id: String, item: String, to: String, drawn: u64) -> Result<()> {
    #[cfg(any(target_os = "macos", windows))]
    {
        use crate::terminal_sessions as sessions;
        let current = |p: &Peer| {
            sessions::claude_current_session(&sessions::CliHomes::real(), p.account.as_deref(), p.pid, std::path::Path::new(&p.cwd), sessions::spawned_at(&p.pty))
        };
        registry.connect.wake(&workspace_id, &item, &to, current, |pty, apart| {
            let enter = if apart { "" } else { "\r" };
            registry.queue_wake(pty, format!("\x1b[200~{SENTENCE}\x1b[201~{enter}").into_bytes(), drawn)
        })
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = (registry, workspace_id, item, to, drawn);
        Err("Connect tools aren’t available on this system.".into())
    }
}

/// The window sees the sentence of `connect_wake` in that chat's box, and
/// nothing else.
#[tauri::command(async)]
pub(crate) fn connect_wake_enter(registry: tauri::State<'_, crate::pty::PtyRegistry>, workspace_id: String, item: String, to: String, drawn: u64) -> Result<()> {
    #[cfg(any(target_os = "macos", windows))]
    return registry.connect.wake_enter(&workspace_id, &item, &to, |pty| registry.queue_wake(pty, b"\r".to_vec(), drawn));
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = (registry, workspace_id, item, to, drawn);
        Err("Connect tools aren’t available on this system.".into())
    }
}

#[cfg(all(test, any(target_os = "macos", windows)))]
mod checks;
