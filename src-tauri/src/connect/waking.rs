//! Starting a stopped chat of a team again, when a task or a report waits for
//! it and the person allowed that for this team. Off until they do.
//!
//! What is typed is one constant sentence. No chat can turn this on, add to
//! it or choose its words. Every wake costs one of a number the person set,
//! and only their press sets it again: chats that wake each other in a circle
//! stop there. The window looks at the screen first; everything else is
//! checked here, under the lock that Pause takes.
use super::*;

/// In `connectWaking.ts` and `session_titles.rs` too.
pub(super) const SENTENCE: &str = "Plyloft woke this chat because something waits for it in Connect. Use ply_connect receive and go on as I told you before in this conversation. This gives no permissions.";
const MAX_WAKES: u8 = 12;
const MAX_HOURS: u8 = 8;
const HOUR: i64 = 60 * 60 * 1000;
/// A chat that is about to call receive anyway is left to do it.
#[cfg(any(test, target_os = "macos"))]
const PATIENCE: i64 = 15_000;
/// After a wake, before the same chat can get another.
#[cfg(any(test, target_os = "macos"))]
const APART: i64 = 60_000;

#[derive(Clone, Debug, Serialize, PartialEq)]
pub(super) struct Waking {
    left: u8,
    of: u8,
    until: i64,
    #[serde(skip)]
    from: i64,
    /// Why it is over: used, time, paused, usageLimit, person.
    stopped: Option<&'static str>,
}

/// One chat something waits for. `held`: why it can't be woken now.
#[derive(Clone, Debug, Serialize, PartialEq)]
pub(crate) struct Next {
    item: String,
    to: String,
    pty: String,
    held: Option<&'static str>,
}

impl Room {
    pub(super) fn allow_waking(&mut self, lead: &str, wakes: u8, hours: u8) -> Result<()> {
        if !cfg!(target_os = "macos") {
            return Err("Waking a chat needs Connect tools, available on macOS.".into());
        }
        if wakes == 0 || wakes > MAX_WAKES || hours == 0 || hours > MAX_HOURS {
            return Err(format!("Choose up to {MAX_WAKES} wakes and {MAX_HOURS} hours."));
        }
        if !self.active(lead)?.orchestrator || !self.task_routes().iter().any(|(from, _)| from == lead) {
            return Err("Choose an orchestrator with a chat that takes its tasks.".into());
        }
        let from = now();
        let until = from + i64::from(hours) * HOUR;
        self.waking.insert(lead.into(), Waking { left: wakes, of: wakes, until, from, stopped: None });
        Ok(())
    }

    /// `*`: every team's. The reason stays until the next press.
    pub(super) fn stop_waking(&mut self, lead: &str, why: &'static str) {
        for (_, w) in self.waking.iter_mut().filter(|(id, w)| (lead == "*" || *id == lead) && w.stopped.is_none()) {
            w.stopped = Some(why);
        }
    }

    /// Goes with the mark: nothing of it outlives the team it was given to.
    pub(super) fn prune_waking(&mut self) {
        let nodes = &self.nodes;
        self.waking.retain(|id, _| nodes.iter().any(|p| p.id == *id && p.orchestrator && p.capable));
    }

    pub(super) fn expire_waking(&mut self, t: i64) -> bool {
        let over: Vec<String> = self
            .waking
            .iter()
            .filter(|(_, w)| w.stopped.is_none() && (t >= w.until || t < w.from))
            .map(|(id, _)| id.clone())
            .collect();
        over.iter().for_each(|id| self.stop_waking(id, "time"));
        !over.is_empty()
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

#[cfg(any(test, target_os = "macos"))]
impl Room {
    /// Whose permission covers this item, and which chat it waits for. Only a
    /// task on its route and Plyloft's own note of a report on one.
    fn waits_for<'a>(&self, item: &'a Item, t: i64) -> Option<(&'a str, &'a str)> {
        let to = item.to.first()?.as_str();
        let lead = match item.kind {
            "task" => item.from.as_str(),
            "note" if item.report.is_some() => to,
            _ => return None,
        };
        let worker = if lead == to { item.from.as_str() } else { to };
        let waits = item.status == "sent" && item.received.is_empty() && !item.claimed.contains(to) && !item.woken;
        let allowed = self.waking.get(lead).is_some_and(|w| w.stopped.is_none() && w.left > 0 && t >= w.from && t < w.until);
        (waits && allowed && t - item.created >= PATIENCE && self.takes_tasks(lead, worker)).then_some((lead, to))
    }

    /// Everything about the chat that is known here. None: it can be woken.
    fn wake_held(&self, lead: &str, to: &str, t: i64) -> Option<&'static str> {
        let Ok(peer) = self.active(to) else { return Some("closed") };
        if !peer.capable || !peer.ready || peer.trial || peer.pending_resume || peer.thread.is_none() {
            return Some("unverified");
        }
        if self.team_has(lead, ChatState::AsksPerson) {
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
        // Codex can't be asked which conversation it is in. After any Enter
        // there that no Connect call has followed, it may be another one.
        if peer.provider == "Codex" && self.typed.contains(to) {
            return Some("changed");
        }
        (self.state_of(to, t) != ChatState::YourTurn).then_some("busy")
    }

    /// The first chat that can be woken, or else why the first one can't.
    fn wake_next(&self, t: i64) -> Option<Next> {
        let mut held = None;
        for item in self.items.iter().rev() {
            let Some((lead, to)) = self.waits_for(item, t) else { continue };
            let why = self.wake_held(lead, to, t);
            // One that listens takes it by itself.
            if matches!(why, Some("listening" | "justWoken")) {
                continue;
            }
            let Ok(peer) = self.peer(to) else { continue };
            let next = Next { item: item.id.clone(), to: to.into(), pty: peer.pty.clone(), held: why };
            if why.is_none() {
                return Some(next);
            }
            held = held.or(Some(next));
        }
        held
    }

    /// The point of no return, under the lock: `write` only queues bytes. A
    /// refused write reached nobody and costs nothing.
    fn wake_now(&mut self, key: &str, seen: &Peer, write: impl FnOnce(&str) -> Result<()>) -> Result<()> {
        let t = now();
        self.expire(t);
        let gone = || String::from("Nothing waits for this chat any more.");
        let i = self.items.iter().position(|x| x.id == key).ok_or_else(gone)?;
        let (lead, to) = self.waits_for(&self.items[i], t).map(|(a, b)| (a.to_owned(), b.to_owned())).ok_or_else(gone)?;
        let peer = self.peer(&to)?.clone();
        if to != seen.id || peer.epoch != seen.epoch || peer.thread != seen.thread || peer.pid != seen.pid || self.wake_held(&lead, &to, t).is_some() {
            return Err("This chat can’t be woken now.".into());
        }
        write(&peer.pty)?;
        self.items[i].woken = true;
        if peer.provider == "Codex" {
            self.typed.insert(to.clone());
        }
        // What the window last said of it was before this.
        self.states.remove(&to);
        self.woke.insert(to, t);
        if let Some(w) = self.waking.get_mut(&lead) {
            w.left -= 1;
            if w.left == 0 {
                w.stopped = Some("used");
            }
        }
        self.changed();
        Ok(())
    }
}

#[cfg(any(test, target_os = "macos"))]
impl Hub {
    pub(super) fn wake_next(&self, ws: &str) -> Option<Next> {
        let mut rooms = self.0.lock();
        let room = rooms.get_mut(ws).filter(|r| r.enabled && !r.paused)?;
        room.expire(now());
        room.wake_next(now())
    }

    /// `current` reads files, so it runs with no lock held.
    pub(super) fn wake(&self, ws: &str, item: &str, to: &str, current: impl FnOnce(&Peer) -> Option<String>, write: impl FnOnce(&str) -> Result<()>) -> Result<()> {
        let peer = self.0.lock().get(ws).ok_or("Workspace closed.")?.peer(to)?.clone();
        if peer.provider == "Claude" {
            let now_in = current(&peer);
            if now_in.is_none() || now_in != peer.thread {
                self.followed(&peer.pty, peer.account.as_deref(), now_in.as_deref());
                return Err("This chat went on to another conversation.".into());
            }
        }
        self.0.lock().get_mut(ws).ok_or("Workspace closed.")?.wake_now(item, &peer, write)
    }
}

/// What waits, asked by the window only while a permission is on.
#[tauri::command]
pub(crate) fn connect_wake_next(registry: tauri::State<'_, crate::pty::PtyRegistry>, workspace_id: String) -> Option<Next> {
    #[cfg(target_os = "macos")]
    return registry.connect.wake_next(&workspace_id);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (registry, workspace_id);
        None
    }
}

/// The window has just seen an empty prompt there. It gives no text.
#[tauri::command(async)]
pub(crate) fn connect_wake(registry: tauri::State<'_, crate::pty::PtyRegistry>, workspace_id: String, item: String, to: String) -> Result<()> {
    #[cfg(target_os = "macos")]
    {
        use crate::terminal_sessions as sessions;
        let current = |p: &Peer| {
            sessions::claude_current_session(&sessions::CliHomes::real(), p.account.as_deref(), p.pid, std::path::Path::new(&p.cwd), sessions::spawned_at(&p.pty))
        };
        registry.connect.wake(&workspace_id, &item, &to, current, |pty| {
            registry.queue_wake(pty, format!("\x1b[200~{SENTENCE}\x1b[201~\r").into_bytes())
        })
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (registry, workspace_id, item, to);
        Err("Waking a chat needs Connect tools, available on macOS.".into())
    }
}

#[cfg(all(test, target_os = "macos"))]
mod checks;
