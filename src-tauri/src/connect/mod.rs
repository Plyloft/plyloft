//! Workspace-local coordination. No command runner. Messages are never saved;
//! tasks and proposals are (`work`). The only words written to a terminal are
//! the constants of `wake` and `waking`.
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use uuid::Uuid;
#[cfg(any(target_os = "macos", windows))]
pub(crate) mod caller;
#[cfg(any(target_os = "macos", windows))]
pub(crate) mod compatibility;
mod launch;
mod listening;
pub(crate) mod names;
mod progress;
use progress::Progress;
mod evidence;
pub(crate) mod facts;
pub(crate) mod proposals;
mod restore;
pub(crate) mod run;
mod standby;
mod team;
pub(crate) mod tick;
mod topology;
mod typed;
pub(crate) use typed::Enter;
pub(crate) mod waking;
mod work;
use evidence::{Evidence, Requirement};
use restore::RestoreOffer;
use team::{ChatState, Member, TaskReport};
#[cfg(test)]
mod said;
#[cfg(test)]
mod tests;
#[cfg(any(target_os = "macos", windows))]
pub(crate) mod transport;
#[cfg(target_os = "macos")]
pub(crate) use {caller::process_path, ply_channel::peer_pid};
#[cfg(windows)]
pub(crate) use caller::{is_started_by, is_tiles, read_helper_ahead, Helper};
#[cfg(target_os = "macos")]
mod wake;

pub(crate) use launch::Launch;
/// Whether a chat can have the Connect tools on this system.
const TOOLS: bool = cfg!(any(target_os = "macos", windows));
/// Whether a notice can go to Claude's own mailbox (`wake`). On Windows Claude
/// asks there for a token it gives only to what it starts itself. Plyloft
/// doesn't have it, and doesn't look for it.
const MAILBOX: bool = cfg!(target_os = "macos");
type Result<T> = std::result::Result<T, String>;
fn id() -> String {
    Uuid::new_v4().to_string()
}
fn now() -> i64 {
    crate::terminal_sessions::now_ms()
}
const TTL: i64 = 35 * 60 * 1000;
const MAX_ITEMS: usize = 100;
fn full_commit(value: &str) -> bool {
    matches!(value.len(), 40 | 64) && value.bytes().all(|c| c.is_ascii_hexdigit())
}
fn clean(s: &str, limit: usize) -> Result<String> {
    called("text", s, limit)
}
fn called(what: &str, s: &str, limit: usize) -> Result<String> {
    ply_collab::said::said(what, s, limit)
}
#[derive(Clone, Default)]
pub(crate) struct Hub(
    Arc<Mutex<HashMap<String, Room>>>,
    Arc<topology::Store>,
    Arc<std::sync::OnceLock<crate::coordination::CoordinationRegistry>>,
    Arc<std::sync::OnceLock<proposals::ReadCards>>,
    Arc<work::Store>,
    Arc<run::store::Store>,
);
#[derive(Default, Serialize, Clone)]
pub(crate) struct Room {
    enabled: bool,
    trials: HashMap<String, String>,
    // On the window's copy alone, while Connect is off: whose installed
    // version would ask for a trial.
    #[serde(rename = "asksTrial")]
    asks_trial: Vec<&'static str>,
    paused: bool,
    version: u64,
    // The version at which the team itself last changed, and what it was.
    #[serde(skip)]
    shaped: (u64, u64),
    nodes: Vec<Peer>,
    edges: Vec<Edge>,
    items: Vec<Item>,
    restores: Vec<RestoreOffer>,
    // IDs only. A verified receive is waiting, not a delivery receipt.
    listening: HashSet<String>,
    waits: HashMap<String, listening::Wait>,
    #[serde(skip)]
    renew: HashSet<String>,
    // By orchestrator. In memory only: a restart gives none back.
    waking: HashMap<String, waking::Waking>,
    // When each chat was last woken.
    #[serde(skip)]
    woke: HashMap<String, i64>,
    // Whose sentence is typed and not sent yet (`waking`).
    #[serde(skip)]
    half_woken: HashMap<String, waking::Half>,
    // What was sent in each Codex chat since a Connect call settled it.
    #[serde(skip)]
    typed: HashMap<String, typed::Typed>,
    #[serde(skip)]
    enters: HashMap<String, i64>,
    standby: HashMap<String, standby::Standby>,
    // The saved team still to be decided on, as the window may show it.
    team: Option<topology::Offer>,
    #[serde(skip)]
    saved: Option<topology::Team>,
    #[serde(skip)]
    loaded: bool,
    // Conversations of the tiles whose CLI ended by itself, by PTY.
    #[serde(skip)]
    ended: HashMap<String, Vec<String>>,
    /// Terminals whose Claude went on to another conversation (`/clear`,
    /// `/resume`): it runs, outside Connect.
    left: HashSet<String>,
    #[serde(skip)]
    states: HashMap<String, (ChatState, i64)>,
    // Of the same beat.
    #[serde(skip)]
    drafts: HashSet<String>,
    // What the person let this team do by itself (`run`).
    #[serde(skip)]
    run: Option<run::Run>,
    #[serde(rename = "run")]
    run_view: Option<run::View>,
    /// Whether there was a team last time couldn't be read.
    #[serde(skip)]
    run_unknown: bool,
    #[serde(rename = "cardRun")]
    card_run: Option<run::cards::CardRun>,
    proposals: Vec<proposals::Proposal>,
    lost: Vec<proposals::Lost>,
    // When each chat proposed, for the hourly limit.
    #[serde(skip)]
    proposed: Vec<(String, i64)>,
    // Tasks of last time, and those of a chat that ended by itself.
    #[serde(skip)]
    kept: Vec<work::Task>,
    // The first ones, as the window may show them.
    before: Vec<work::Kept>,
    /// The person put the line about it away.
    hushed: bool,
    // Whose a finished task was, once its chat is gone.
    #[serde(skip)]
    gone: HashMap<String, work::Who>,
    trouble: Option<work::Trouble>,
    /// The same, for the team of last time.
    run_trouble: Option<work::Trouble>,
    #[serde(skip)]
    bell: Option<work::Bell>,
}
#[derive(Serialize, Clone)]
struct Peer {
    // Display-only data. Neither field participates in routing or authority.
    name: Option<String>,
    role: Option<String>,
    id: String,
    pty: String,
    account: Option<String>,
    cwd: String,
    provider: String,
    version: Option<String>,
    trial: bool,
    #[serde(rename = "trialAvailable")]
    trial_available: bool,
    // Its CLI runs through another program (Windows): by hand until it ends.
    launcher: bool,
    capable: bool,
    ready: bool,
    paused: bool,
    // The person's mark on this launch. It opens no route by itself.
    orchestrator: bool,
    // Only whether it is known leaves the backend: a link is saved by it.
    #[serde(rename = "identified", serialize_with = "is_known")]
    thread: Option<String>,
    #[serde(skip)]
    pid: Option<u32>,
    #[serde(skip)]
    epoch: u64,
    // Only the first live conversation of a Claude --resume launch may
    // differ from the source UUID. Only the flag leaves the backend.
    pending_resume: bool,
    #[serde(skip)]
    resume_source: Option<String>,
}
fn is_known<S: serde::Serializer>(thread: &Option<String>, to: S) -> std::result::Result<S::Ok, S::Error> {
    to.serialize_bool(thread.is_some())
}
#[derive(Serialize, Clone)]
struct Edge {
    requirements: Vec<Requirement>,
    id: String,
    from: String,
    to: String,
    both: bool,
    topic: String,
    paused: bool,
    delegate: Option<String>,
    remaining: u8,
    until: i64,
    #[serde(skip)]
    in_flight: Option<String>,
    wake: u8,
    #[serde(skip)]
    wake_until: i64,
    // The end that takes tasks from the other, chosen by the person.
    #[serde(rename = "tasksTo")]
    tasks_to: Option<String>,
}
impl Edge {
    fn revoke(&mut self) {
        self.delegate = None;
        self.remaining = 0;
        self.in_flight = None;
    }
    fn pair(&self, a: &str, b: &str) -> bool {
        (self.from == a && self.to == b) || (self.from == b && self.to == a)
    }
    fn permits(&self, a: &str, b: &str, ask: bool) -> bool {
        !self.paused && self.pair(a, b) && (self.both || (!ask && self.from == a))
    }
}
#[derive(Serialize, Clone)]
struct Review {
    origin: &'static str,
    by: String,
    approve: bool,
    text: String,
}
#[derive(Serialize, Clone)]
struct Item {
    topic: Option<String>,
    reason: Option<String>,
    evidence: Vec<Evidence>,
    progress: Vec<Progress>,
    report: Option<TaskReport>,
    // Plyloft's own reading of the chat's folder: before the task was handed
    // over (never leaves the backend), and when the chat reported its end.
    #[serde(skip)]
    start: Option<Arc<facts::Start>>,
    facts: Option<facts::TaskFacts>,
    // When the chat's CLI took a task. None for anything else.
    #[serde(rename = "receivedAt")]
    received_at: Option<i64>,
    #[serde(skip)]
    reportable: bool,
    id: String,
    from: String,
    to: Vec<String>,
    text: String,
    revision: String,
    kind: &'static str,
    status: &'static str,
    reviews: Vec<Review>,
    received: Vec<String>,
    notices: HashMap<String, &'static str>,
    // A matched receive suppresses a competing notice before validation
    // and through the ACK. This internal reservation is not a receipt.
    #[serde(skip)]
    claimed: HashSet<String>,
    created: i64,
    delegated: bool,
    origin: &'static str,
    held: bool,
    // Preserve the historical verdict when withdrawing a manual relay.
    relayable: bool,
    deadline: i64,
    // A task closed by the person's own choice in the window. False when a
    // chat ended or time ran out: Plyloft can't say who or what did that.
    #[serde(skip)]
    #[cfg_attr(not(any(test, target_os = "macos", windows)), allow(dead_code))]
    by_person: bool,
    // The person queued it again after a restart: the chat may have begun.
    resumed: bool,
    // It started its chat again once, and never does twice.
    woken: bool,
    // The place of its chat in a run, also once that chat is gone.
    #[serde(skip)]
    place: Option<String>,
}
impl Item {
    fn task(id: String, from: String, to: String, text: String) -> Self {
        let created = now();
        Self {
            topic: None,
            reason: None,
            evidence: vec![],
            progress: vec![],
            report: None,
            start: None,
            facts: None,
            received_at: None,
            reportable: false,
            id,
            from,
            to: vec![to],
            text,
            revision: String::new(),
            kind: "task",
            status: "sent",
            reviews: vec![],
            received: vec![],
            notices: HashMap::new(),
            claimed: HashSet::new(),
            created,
            delegated: false,
            origin: "agent",
            held: false,
            relayable: false,
            deadline: created + TTL,
            by_person: false,
            resumed: false,
            woken: false,
            place: None,
        }
    }
    fn open(&self) -> bool {
        matches!(self.status, "waiting" | "manual" | "sent")
            || (self.held && self.status == "approved")
            || matches!(self.status, "received" | "accepted")
    }
    fn protected_review(&self, peer: &str) -> bool {
        self.kind == "ask"
            && self.involves(peer)
            && (self.open() || self.relayable || self.reportable || self.held)
    }
    fn involves(&self, peer: &str) -> bool {
        self.from == peer || self.to.iter().any(|p| p == peer)
    }
    fn uses(&self, e: &Edge) -> bool {
        self.to.iter().any(|p| e.pair(&self.from, p))
    }
    fn close(&mut self, status: &'static str) {
        self.status = status;
        self.delegated = false;
        self.relayable = self.origin == "member" && matches!(status, "approved" | "rejected");
    }
    fn withdraw(&mut self, reason: &'static str) {
        if self.open() {
            self.close(reason);
        }
        if self.status == "rejected" && self.held {
            // Keep the historical verdict, but never relay text across revocation.
            self.held = false;
        }
        self.relayable = false;
        self.reportable = false;
    }
}
#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Action {
    View,
    Trial { id: String, version: String },
    Names {
        names: HashMap<String, Option<String>>,
    },
    DismissProposal {
        id: String,
    },
    Role {
        id: String,
        role: Option<String>,
    },
    Standby {
        id: String,
        enabled: bool,
    },
    RetireCodex {
        id: String,
        pty: String,
    },
    RememberLinks {
        pty: String,
        to: Option<String>,
    },
    RestoreLinks {
        id: String,
        target: String,
        #[serde(default)]
        team: bool,
    },
    DismissRestore {
        id: String,
    },
    Wake {
        id: String,
        enabled: bool,
    },
    /// Start a stopped chat of this orchestrator's team again.
    AllowWaking {
        id: String,
        wakes: u8,
        hours: u8,
    },
    StopWaking {
        id: String,
    },
    /// The person's consent to a run, whole. Turns Connect on.
    StartRun {
        consent: run::Consent,
    },
    /// The window does the step listed for this slot. Granted once.
    ClaimSlot {
        slot: String,
    },
    /// The chat of this slot is open. `copy`: the copy it works in.
    JoinRun {
        slot: String,
        pty: String,
        #[serde(default)]
        copy: Option<String>,
    },
    /// What the window saw: `opening` with the terminal's name before it is
    /// started, `on` once the message went, `held` with why, back to `toOpen`
    /// or `toMessage` when nothing was opened or typed, or `gone` when the
    /// person goes on without it.
    SlotState {
        slot: String,
        state: run::SlotState,
        #[serde(default)]
        why: Option<String>,
        #[serde(default)]
        pty: Option<String>,
        #[serde(default)]
        copy: Option<String>,
    },
    /// The person's answer when a task changed the project's checks.
    ChecksOk {
        task: String,
        ok: bool,
    },
    /// A chat that goes on without a tile, since the window was loaded again:
    /// its place opens the same conversation, with its tasks.
    BringBack {
        slot: String,
    },
    /// The person's answer about a task that stopped. Only through
    /// `Hub::unblock`, which reads its folder first.
    #[serde(skip)]
    Unblock {
        task: String,
        mark: String,
        way: run::block::Way,
    },
    PauseRun,
    ResumeRun {
        #[serde(default)]
        more: Option<run::More>,
        #[serde(default)]
        trials: HashMap<String, run::Trial>,
        /// By place: another model or account for a chat whose own can't be used.
        #[serde(default)]
        chosen: HashMap<String, run::Chosen>,
    },
    EndRun,
    StartCards {
        consent: run::cards::CardConsent,
    },
    CardStep {
        id: String,
        step: run::cards::CardStep,
    },
    PauseCards {
        why: String,
    },
    ResumeCards {
        #[serde(default)]
        hours: Option<u8>,
    },
    EndCards,
    Orchestrate {
        id: String,
        topic: String,
        links: Vec<Member>,
    },
    StopOrchestrating {
        id: String,
    },
    States {
        states: HashMap<String, ChatState>,
        /// The chats with text of the person's in their box, at their prompt.
        #[serde(default)]
        drafts: HashSet<String>,
    },
    /// For the chats that wait in `receive` now: the wait begins again.
    KeepListening {
        ids: Vec<String>,
    },
    RestoreTeam,
    DismissTeam,
    /// One task of last time, queued again.
    ResumeTask {
        id: String,
    },
    /// Off that list. `*`: every finished one.
    DropTask {
        id: String,
    },
    DismissTrouble,
    /// Every task and proposal of last time, and the copies of their file.
    ForgetWork,
    /// Not said again above the terminals until there is something new.
    HushWork,
    CheckRelay {
        id: String,
    },
    Enable {
        enabled: bool,
    },
    Link {
        #[serde(default)]
        requirements: Vec<Requirement>,
        from: String,
        to: String,
        both: bool,
        topic: String,
        delegate: Option<String>,
        #[serde(default)]
        repeat: bool,
    },
    Revoke {
        id: String,
    },
    Unlink {
        id: String,
    },
    Pause {
        id: String,
        paused: bool,
    },
    Post {
        from: String,
        to: Vec<String>,
        text: String,
        revision: String,
        ask: bool,
    },
    Decide {
        reason: Option<String>,
        id: String,
        approve: bool,
    },
    Cancel {
        id: String,
    },
    Takeover {
        id: String,
    },
    Review {
        id: String,
        by: String,
        approve: bool,
        text: String,
    },
}
impl Room {
    fn changed(&mut self) {
        // Unused decisions survive only an uninterrupted delegated review.
        // An approval remains in flight until the transport acknowledges it.
        for edge in &mut self.edges {
            if let Some(key) = &edge.in_flight {
                if !self.items.iter().any(|x| x.id == *key && x.delegated) {
                    edge.revoke();
                }
            }
        }
        self.prune_proposals();
        self.prune_waking();
        self.version += 1;
        self.note_team();
        if let Some(bell) = &self.bell {
            bell.ring();
        }
    }
    #[cfg(any(test, target_os = "macos", windows))]
    fn acknowledge_decision(&mut self, key: &str) {
        for edge in &mut self.edges {
            if edge.in_flight.as_deref() == Some(key) {
                edge.in_flight = None;
            }
        }
    }
    fn expire(&mut self, t: i64) {
        let mut changed = self.prune_restores(t);
        let kept: Vec<String> = self.items.iter().filter(|x| self.run_keeps(x)).map(|x| x.id.clone()).collect();
        changed |= self.expire_waking(t);
        let before = self.standby.len();
        self.standby
            .retain(|_, s| t >= s.until - TTL && t < s.until);
        changed |= self.standby.len() != before;
        for item in &mut self.items {
            if (item.open()
                || item.relayable
                || item.reportable
                || (item.held && item.status == "rejected"))
                && (t < item.created || t >= item.deadline)
                && !kept.contains(&item.id)
            {
                item.withdraw("expired");
                changed = true;
            }
        }
        for e in &mut self.edges {
            if e.wake > 0 && (t >= e.wake_until || t < e.wake_until - TTL) {
                e.wake = 0;
                changed = true;
            }
            if e.delegate.is_some() && (t >= e.until || t < e.until - TTL) {
                e.revoke();
                changed = true;
            }
        }
        changed |= self.tick_run(t);
        if changed {
            self.changed()
        }
    }
    fn peer(&self, id: &str) -> Result<&Peer> {
        self.nodes
            .iter()
            .find(|p| p.id == id)
            .ok_or_else(|| "This session has ended. Select the new session.".into())
    }
    fn active(&self, id: &str) -> Result<&Peer> {
        let p = self.peer(id)?;
        if !self.enabled || self.paused || p.paused {
            return Err("Connect is off or paused.".into());
        }
        Ok(p)
    }
    fn invalidate(&mut self, id: &str) {
        self.stop_standby_for(id);
        for p in &mut self.nodes {
            if id == "*" || p.id == id {
                self.listening.remove(&p.id);
                p.epoch += 1;
            }
        }
        for key in self.waits.keys().filter(|k| id == "*" || *k == id).cloned().collect::<Vec<_>>() {
            self.forget_wait(&key);
        }
        self.stop_waking(id, "paused");
        // Pause all keeps what a run has in hand: Resume goes on with it.
        let kept: Vec<String> = self.items.iter().filter(|x| id == "*" && self.run_keeps(x)).map(|x| x.id.clone()).collect();
        for item in self.items.iter_mut().filter(|x| !kept.contains(&x.id)) {
            if id == "*" || item.involves(id) {
                item.withdraw("cancelled");
            }
        }
        for e in &mut self.edges {
            if id == "*" || e.from == id || e.to == id {
                e.revoke();
                e.wake = 0;
            }
        }
    }
    // Claude may start a resumed conversation under a new UUID. Its
    // account-specific PID file can be observed first by the title poll
    // or the first tool call. Neither observation grants a route or marks
    // the tools ready. Later changes (including /clear) still fail closed.
    fn observe_claude(&mut self, key: &str, account: Option<&str>, session: &str) -> bool {
        let Some(i) = self.nodes.iter().position(|p| p.id == key) else {
            return false;
        };
        let node = &self.nodes[i];
        if node.provider != "Claude"
            || node.account.as_deref() != account
            || Uuid::parse_str(session).is_err()
            || !node.capable
        {
            return false;
        }
        if node.thread.as_deref() == Some(session) {
            if std::mem::take(&mut self.nodes[i].pending_resume) {
                self.changed(); // now it can be offered for a link or a saved team
            }
            return true;
        }
        if !node.pending_resume
            || node.ready
            || self
                .nodes
                .iter()
                .any(|other| other.provider == "Claude" && other.thread.as_deref() == Some(session))
        {
            return false;
        }
        // A link drawn during startup must not authorize the copy.
        self.invalidate(key);
        self.edges.retain(|e| e.from != key && e.to != key);
        let old = self.nodes[i].thread.replace(session.to_owned());
        self.nodes[i].pending_resume = false;
        if let Some(old) = old {
            self.follow_copy(&old, session);
            self.follow_work(&old, session);
        }
        self.changed();
        true
    }

    fn remove(&mut self, id: &str) {
        self.finish_restore_source(id);
        self.slot_lost(id, "ended");
        self.note_gone(id);
        self.typed.remove(id);
        self.enters.remove(id);
        self.woke.remove(id);
        self.half_woken.remove(id);
        self.hold_cards(id);
        self.lose_proposal(id, false);
        self.invalidate(id);
        self.nodes.retain(|p| p.id != id);
        self.edges.retain(|e| e.from != id && e.to != id);
        self.changed()
    }
    fn break_edge(&mut self, i: usize) {
        self.stop_standby_link(&self.edges[i].id.clone());
        let edge = &self.edges[i];
        for item in &mut self.items {
            if item.uses(edge) {
                item.withdraw("cancelled")
            }
        }
        self.edges[i].revoke();
        self.edges[i].wake = 0;
    }
    fn reaches(&self, from: &str, target: &str) -> bool {
        let mut todo = vec![from.to_string()];
        let mut seen = HashSet::new();
        while let Some(p) = todo.pop() {
            if p == target {
                return true;
            }
            if seen.insert(p.clone()) {
                for item in self
                    .items
                    .iter()
                    .filter(|x| x.from == p && x.status == "waiting")
                {
                    for next in &item.to {
                        if !item.reviews.iter().any(|r| &r.by == next) {
                            todo.push(next.clone())
                        }
                    }
                }
            }
        }
        false
    }
    fn post(
        &mut self,
        from: String,
        to: Vec<String>,
        text: String,
        revision: String,
        ask: bool,
        agent: bool,
    ) -> Result<String> {
        self.post_scoped(from, to, text, revision, ask, agent, None)
    }
    #[allow(clippy::too_many_arguments)]
    fn post_scoped(
        &mut self,
        from: String,
        to: Vec<String>,
        text: String,
        revision: String,
        ask: bool,
        agent: bool,
        topic: Option<&str>,
    ) -> Result<String> {
        let held = ask && agent;
        let topic = topic.map(|s| called("topic", s, 180)).transpose()?;
        let sender = self.active(&from)?;
        if to.is_empty() || to.len() > 16 || to.iter().collect::<HashSet<_>>().len() != to.len() {
            return Err("Select up to 16 different recipients.".into());
        }
        let text = clean(&text, 4000)?;
        let revision = if ask {
            called("revision", &revision, 128)?
        } else {
            String::new()
        };
        let mut grant = None;
        let mut evidence = Vec::<Evidence>::new();
        for target in &to {
            let recipient = self.active(target)?;
            let (i, e) = self
                .edges
                .iter()
                .enumerate()
                .find(|(_, e)| e.permits(&from, target, ask))
                .ok_or(
                    "Check the link direction and pause settings. A review needs a two-way link.",
                )?;
            if topic.as_ref().is_some_and(|scope| scope != &e.topic) {
                return Err("Topic changed. Check the current link before asking.".into());
            }
            if ask && !e.requirements.is_empty() {
                if !held || !full_commit(&revision) {
                    return Err("With GitHub prerequisites, ask through the connected agent using the full work commit.".into());
                }
                for rule in &e.requirements {
                    if evidence.iter().any(|v| v.rule == *rule) {
                        continue;
                    }
                    if evidence.len() >= 8
                        || evidence
                            .first()
                            .is_some_and(|v| !rule.repo.eq_ignore_ascii_case(&v.rule.repo))
                    {
                        return Err(
                            "A group can check up to eight conditions on one repository.".into(),
                        );
                    }
                    evidence.push(Evidence::pending(rule.clone()));
                }
            }
            if ask && self.reaches(target, &from) {
                return Err("Circular wait. Resolve the earlier review first.".into());
            }
            if held
                && ask
                && to.len() == 1
                && e.from == from
                && !sender.trial && !recipient.trial
                // Older clients only had text. Never infer scope from a substring.
                && e.topic == topic.as_deref().unwrap_or(&text)
                && e.delegate.as_ref() == Some(&revision)
                && e.until > now()
            {
                if e.in_flight.is_some() {
                    return Err(
                        "The previous delegated review is still awaiting confirmation.".into(),
                    );
                }
                grant = Some(i)
            }
        }
        if self.items.iter().any(|x| {
            // Recipients are distinct and bounded above. Their display order
            // must not change the identity of an open exchange.
            x.open()
                && x.kind != "task"
                && x.from == from
                && x.text == text
                && x.revision == revision
                && x.to.len() == to.len()
                && to.iter().all(|target| x.to.contains(target))
        }) {
            return Err("This request is already open.".into());
        }
        self.reserve(1)?;
        let created = now();
        let key = id();
        let deadline = grant.map(|i| self.edges[i].until).unwrap_or(created + TTL);
        if let Some(i) = grant {
            let edge = &mut self.edges[i];
            if created >= edge.until || created < edge.until - TTL || edge.remaining == 0 {
                return Err("Delegation expired. Check the link.".into());
            }
            edge.remaining -= 1;
            if edge.remaining == 0 {
                edge.revoke();
            } else {
                edge.in_flight = Some(key.clone());
            }
        }
        self.items.insert(
            0,
            Item {
                topic,
                reason: None,
                evidence,
                progress: vec![],
                report: None,
                start: None,
                facts: None,
                received_at: None,
                reportable: false,
                id: key.clone(),
                from,
                to,
                text,
                revision,
                kind: if ask { "ask" } else { "note" },
                status: if ask { "waiting" } else { "sent" },
                reviews: vec![],
                received: vec![],
                notices: HashMap::new(),
                claimed: HashSet::new(),
                created,
                origin: if agent { "agent" } else { "member" },
                deadline,
                by_person: false,
                resumed: false,
                woken: false,
                place: None,
                delegated: grant.is_some(),
                held,
                relayable: false,
            },
        );
        self.changed();
        Ok(key)
    }
    fn item(&mut self, id: &str) -> Result<&mut Item> {
        self.items
            .iter_mut()
            .find(|x| x.id == id && x.open())
            .ok_or_else(|| "This request is already closed.".into())
    }
    fn review(
        &mut self,
        key: &str,
        by: String,
        approve: bool,
        text: String,
        agent: bool,
    ) -> Result<()> {
        self.active(&by)?;
        let text = clean(&text, 4000)?;
        let item = self.item(key)?;
        if item.status != "waiting"
            || !item.to.contains(&by)
            || item.reviews.iter().any(|r| r.by == by)
            || (agent && !item.received.contains(&by))
        {
            return Err("This review is not available to this session.".into());
        }
        if !agent {
            item.delegated = false;
        }
        item.reviews.push(Review {
            origin: if agent { "agent" } else { "member" },
            by,
            approve,
            text,
        });
        if !approve {
            item.close("rejected")
        } else if item.reviews.len() == item.to.len() {
            item.update_decision();
        }
        self.changed();
        Ok(())
    }
    fn control(&mut self, action: Action) -> Result<()> {
        let open: Vec<String> = if action.ends_tasks() {
            self.items.iter().filter(|x| x.kind == "task" && x.open()).map(|x| x.id.clone()).collect()
        } else {
            vec![]
        };
        let done = self.perform(action);
        for item in self.items.iter_mut().filter(|x| x.status == "cancelled") {
            item.by_person |= open.contains(&item.id);
        }
        done
    }
    fn perform(&mut self, action: Action) -> Result<()> {
        if !self.enabled && !matches!(action, Action::Enable { .. } | Action::View | Action::DismissTeam | Action::DismissTrouble | Action::ForgetWork | Action::HushWork) && !action.of_run() {
            return Err("Enable Connect first.".into());
        }
        match action {
            Action::View => return Ok(()),
            Action::Trial { id, version } => {
                let p = self.active(&id)?;
                if !TOOLS || !p.trial_available || p.capable
                    || p.version.as_ref() != Some(&version)
                    || !trial_candidate(&p.provider, &version)
                {
                    return Err("Select a session with an eligible patch first.".into());
                }
                self.trials.insert(p.provider.clone(), version);
            }
            Action::Names { names } => {
                let mut updates = Vec::new();
                for (id, value) in names {
                    let name = value.map(|s| called("name", &s, 256)).transpose()?;
                    if name
                        .as_deref()
                        .is_some_and(|n| n.chars().any(char::is_control))
                    {
                        return Err("Choose a single-line name.".into());
                    }
                    if self.active(&id)?.name != name {
                        updates.push((id, name));
                    }
                }
                if updates.is_empty() {
                    return Ok(());
                }
                for (id, name) in updates {
                    self.settle_name(&id, &name);
                    if let Some(peer) = self.nodes.iter_mut().find(|p| p.id == id) {
                        peer.name = name;
                    }
                }
            }
            Action::DismissProposal { id } => self.dismiss_proposal(&id)?,
            Action::Role { id, role } => {
                self.active(&id)?;
                let role = role.map(|s| called("role", &s, 180)).transpose()?;
                if role
                    .as_deref()
                    .is_some_and(|s| s.chars().any(char::is_control))
                {
                    return Err("Choose a single-line role.".into());
                }
                self.settle_role(&id, &role);
                if let Some(peer) = self.nodes.iter_mut().find(|p| p.id == id) {
                    peer.role = role;
                }
            }
            Action::Standby { id, enabled } => self.set_standby(&id, enabled)?,
            Action::RetireCodex { id, pty } => {
                let peer = self.peer(&id)?;
                if peer.provider != "Codex" || peer.pty != pty {
                    return Err("The Codex session has changed.".into());
                }
                self.leave_chat(&pty);
                return Ok(());
            }
            Action::AllowWaking { id, wakes, hours } => self.allow_waking(&id, wakes, hours)?,
            Action::StopWaking { id } => self.stop_waking(&id, "person"),
            Action::StartRun { consent } => self.start_run(consent)?,
            Action::ClaimSlot { slot } => self.claim_slot(&slot)?,
            Action::JoinRun { slot, pty, copy } => self.join_run(&slot, &pty, copy)?,
            Action::SlotState { slot, state, why, pty, copy } => self.set_slot(&slot, state, why, pty, copy)?,
            Action::ChecksOk { task, ok } => self.set_checks_ok(&task, ok)?,
            Action::BringBack { slot } => self.bring_back(&slot)?,
            Action::Unblock { task, mark, way } => self.unblock(&task, &mark, way)?,
            Action::PauseRun => self.pause_run("person"),
            Action::ResumeRun { more, trials, chosen } => self.resume_run(more, trials, chosen)?,
            Action::EndRun => self.end_run(),
            Action::StartCards { consent } => self.start_cards(consent)?,
            Action::CardStep { id, step } => self.step_card(&id, step)?,
            Action::PauseCards { why } => self.pause_cards(&why),
            Action::ResumeCards { hours } => self.resume_cards(hours)?,
            Action::EndCards => self.end_cards(),
            Action::Orchestrate { id, topic, links } => self.orchestrate(&id, &topic, links)?,
            Action::StopOrchestrating { id } => self.stop_orchestrating(&id)?,
            Action::States { states, drafts } => {
                self.drafts = drafts;
                self.set_states(states);
                return Ok(());
            }
            Action::KeepListening { ids } => self.keep_listening(ids)?,
            Action::RestoreTeam => self.restore_team()?,
            Action::DismissTeam => self.dismiss_team(),
            Action::ResumeTask { id } => self.resume_task(&id)?,
            Action::DropTask { id } => self.drop_task(&id)?,
            Action::DismissTrouble => (self.trouble, self.run_trouble) = (None, None),
            Action::ForgetWork => self.forget_work(),
            Action::HushWork => self.hushed = true,
            Action::RememberLinks { pty, to } => return self.remember_links(&pty, to),
            Action::RestoreLinks { id, target, team } => return self.restore_links(&id, &target, team),
            Action::DismissRestore { id } => return self.dismiss_restore(&id),
            Action::Wake { id, enabled } => {
                let edge = self
                    .edges
                    .iter()
                    .find(|e| e.id == id)
                    .ok_or("Link removed.")?;
                if enabled {
                    let a = self.active(&edge.from)?;
                    let b = self.active(&edge.to)?;
                    if !MAILBOX
                        || a.trial || b.trial
                        || !edge.both
                        || edge.paused
                        || !(a.ready && b.ready && a.capable && b.capable)
                        || !matches!(
                            (a.provider.as_str(), b.provider.as_str()),
                            ("Claude", "Codex") | ("Codex", "Claude")
                        )
                    {
                        return Err("Verify both sessions on an active two-way Claude and Codex link first.".into());
                    }
                }
                let e = self.edges.iter_mut().find(|e| e.id == id).unwrap();
                e.wake = if enabled { 6 } else { 0 };
                e.wake_until = now() + TTL;
            }
            Action::CheckRelay { id } => {
                // A stale renderer must not reissue a decision after an edit,
                // disconnect, account change, new task, or expiry.
                let item = self
                    .items
                    .iter()
                    .find(|x| x.id == id && x.relayable)
                    .ok_or("This decision can no longer be copied. Request a new review.")?;
                self.active(&item.from)?;
                for target in &item.to {
                    self.active(target)?;
                    if !self
                        .edges
                        .iter()
                        .any(|e| e.permits(&item.from, target, true))
                    {
                        return Err("The connection changed. Request a new review.".into());
                    }
                }
                return Ok(());
            }
            Action::Enable { enabled } => {
                self.hushed = false;
                if !enabled {
                    self.end_run();
                    self.invalidate("*");
                    self.trials.clear();
                    self.restores.clear();
                    self.saved = None;
                    self.ended.clear();
                    self.states.clear();
                    self.waking.clear();
                    self.edges.clear();
                    self.items.clear();
                    self.proposals.clear();
                    self.lost.clear();
                    self.kept.clear();
                    self.gone.clear();
                    self.paused = false;
                    for p in &mut self.nodes {
                        p.paused = false;
                        p.name = None;
                        p.role = None;
                        p.orchestrator = false;
                        if p.trial {
                            p.ready = false;
                            p.capable = false;
                            p.trial = false;
                            p.trial_available = true;
                            p.thread = None;
                            p.pid = None;
                            p.pending_resume = false;
                            p.resume_source = None;
                        }
                    }
                }
                self.enabled = enabled;
            }
            Action::Link {
                requirements,
                from,
                to,
                both,
                topic,
                delegate,
                repeat,
            } => {
                let a = self.active(&from)?;
                let b = self.active(&to)?;
                if from == to {
                    return Err("Select two different sessions.".into());
                }
                if !requirements.is_empty() {
                    if !(both && a.ready && b.ready && a.capable && b.capable) {
                        return Err("GitHub prerequisites need a verified two-way link.".into());
                    }
                    if requirements.len() > 3
                        || requirements.iter().enumerate().any(|(i, r)| {
                            !r.valid()
                                || !r.repo.eq_ignore_ascii_case(&requirements[0].repo)
                                || requirements[..i].contains(r)
                        })
                    {
                        return Err(
                            "Choose up to three distinct prerequisites in the same repository."
                                .into(),
                        );
                    }
                }
                let topic = called("topic", &topic, 180)?;
                if topic.chars().any(char::is_control) {
                    return Err("Choose a single-line topic.".into());
                }
                let delegate = delegate.map(|v| called("commit ID", &v, 128)).transpose()?;
                if delegate.as_ref().is_some_and(|sha| !full_commit(sha)) {
                    return Err(
                        "Delegation needs the full commit ID of the requesting session.".into(),
                    );
                }
                if repeat && delegate.is_none() {
                    return Err("Choose a revision for delegated reviews.".into());
                }
                if delegate.is_some() && (a.trial || b.trial) {
                    return Err("Trial versions require your decision on every review.".into());
                }
                if delegate.is_some() && !(both && a.ready && b.ready && a.capable && b.capable) {
                    return Err("Delegation needs two verified sessions and a two-way link.".into());
                }
                if let Some(i) = self.edges.iter().position(|e| e.pair(&from, &to)) {
                    self.break_edge(i);
                    self.edges.remove(i);
                }
                self.edges.push(Edge {
                    requirements,
                    id: id(),
                    from,
                    to,
                    both,
                    topic,
                    paused: false,
                    remaining: if repeat {
                        3
                    } else {
                        u8::from(delegate.is_some())
                    },
                    in_flight: None,
                    delegate,
                    until: now() + TTL,
                    wake: 0,
                    wake_until: 0,
                    tasks_to: None,
                });
            }
            Action::Revoke { id } => {
                let edge = self
                    .edges
                    .iter_mut()
                    .find(|e| e.id == id)
                    .ok_or("Link not found.")?;
                edge.revoke();
                for item in &mut self.items {
                    if item.delegated && item.open() && item.uses(edge) {
                        item.delegated = false;
                        if item.status == "approved" {
                            item.status = "manual";
                        }
                    }
                }
            }
            Action::Unlink { id } => {
                let i = self
                    .edges
                    .iter()
                    .position(|e| e.id == id)
                    .ok_or("Link already removed.")?;
                self.break_edge(i);
                self.edges.remove(i);
            }
            Action::Pause { id, paused } => {
                if id == "*" {
                    self.paused = paused;
                    if paused {
                        self.pause_run("pausedAll");
                        self.invalidate("*")
                    }
                } else if let Some(i) = self.edges.iter().position(|e| e.id == id) {
                    self.edges[i].paused = paused;
                    if paused {
                        self.break_edge(i)
                    }
                } else {
                    let node = self
                        .nodes
                        .iter_mut()
                        .find(|p| p.id == id)
                        .ok_or("Session ended.")?;
                    node.paused = paused;
                    if paused {
                        self.invalidate(&id)
                    }
                }
            }
            Action::Post {
                from,
                to,
                text,
                revision,
                ask,
            } => return self.post(from, to, text, revision, ask, false).map(|_| ()),
            Action::Review {
                id,
                by,
                approve,
                text,
            } => return self.review(&id, by, approve, text, false),
            Action::Cancel { id } => self.item(&id)?.close("cancelled"),
            Action::Takeover { id } => {
                let item = self.item(&id)?;
                if item.kind != "ask" {
                    return Err("Select a review.".into());
                }
                item.delegated = false;
                if item.status == "approved" {
                    item.status = "manual";
                }
            }
            Action::Decide {
                id,
                approve,
                reason,
            } => {
                let reason = reason.map(|s| called("reason", &s, 1000)).transpose()?;
                if approve && reason.is_some() {
                    return Err("A rejection reason needs a rejection.".into());
                }
                let item = self.item(&id)?;
                if item.kind != "ask" || (approve && item.status != "manual") {
                    return Err("All required reviews must agree first.".into());
                }
                item.reason = reason;
                item.close(if approve { "approved" } else { "rejected" });
            }
        }
        self.changed();
        Ok(())
    }
}
// Strict canonical decimal components exclude prereleases and ambiguous output.
fn trial_candidate(provider: &str, version: &str) -> bool {
    can_try(provider, version, cfg!(windows))
}
/// Any later stable one of the families measured with this transport: Claude
/// 2.x and Codex 0.x. Whether its chat is the one it says is checked at every
/// call, as for a measured one. On Windows from the first a Mac measured: that
/// says the CLI can do it, not that it does there. One proved there goes in
/// the list of `transport`, which is read first.
fn can_try(provider: &str, version: &str, windows: bool) -> bool {
    let mut parts = [0u32; 3];
    let mut said = version.split('.');
    for part in &mut parts {
        let Some(n) = said.next().and_then(|s| s.parse::<u32>().ok().filter(|n| n.to_string() == s)) else { return false };
        *part = n;
    }
    if said.next().is_some() {
        return false;
    }
    let (first, measured): ([u32; 3], &[[u32; 3]]) = match (provider, parts[0]) {
        ("Claude", 2) => ([2, 1, 353], &[[2, 1, 353]]),
        ("Codex", 0) => ([0, 178, 0], &[[0, 178, 0], [0, 179, 0], [0, 180, 0]]),
        _ => return false,
    };
    parts >= first && (windows || !measured.contains(&parts))
}
/// Whether Plyloft can tell which program this one runs.
#[cfg(windows)]
fn told(path: &str, all: &str) -> bool {
    compatibility::behind_its_launcher(path, all)
        || !compatibility::through_another(path, all) && matches!(crate::platform::launch_argv(path, all).as_slice(),
            [program] if std::path::Path::new(program).extension().is_some_and(|e| e.eq_ignore_ascii_case("exe")))
}
/// One that starts another program Plyloft can't tell is by hand, and asks nothing.
#[cfg(windows)]
fn asks_trial(env: &crate::shell_env::ShellEnv) -> Vec<&'static str> {
    let asks = |provider: &str, path: &Option<String>, version: &Option<String>| {
        let Some((path, (a, b, c))) = path.as_ref().zip(version.as_deref().and_then(crate::shell_env::parse_semver)) else {
            return false;
        };
        let version = format!("{a}.{b}.{c}");
        trial_candidate(provider, &version)
            && !transport::compatible(provider, Some(&version))
            && told(path, &env.path)
    };
    [("Claude", &env.claude_path, &env.claude_version), ("Codex", &env.codex_path, &env.codex_version)]
        .into_iter()
        .filter(|(provider, path, version)| asks(provider, path, version))
        .map(|(provider, ..)| provider)
        .collect()
}
impl Hub {
    #[cfg(any(target_os = "macos", windows))]
    pub(crate) fn enabled(&self, ws: &str) -> bool {
        self.0.lock().get(ws).is_some_and(|r| r.enabled)
    }
    #[cfg(any(target_os = "macos", windows))]
    fn trial_allowed(&self, ws: &str, provider: &str, version: &str) -> bool {
        self.0.lock().get(ws).is_some_and(|r| r.may_try(provider, version))
    }
    fn apply(&self, ws: &str, action: Action, version: Option<u64>) -> Result<Room> {
        let ws = &clean(ws, 256)?;
        let remember = action.shapes_team();
        let drives = matches!(action, Action::StartRun { .. } | Action::ResumeRun { .. });
        // Only the first time, so nothing later waits for a write. Read before
        // the room lock: `remember` takes the two in this order.
        let first = !self.0.lock().get(ws).is_some_and(|r| r.loaded);
        let saved = if first { self.1.team(ws) } else { None };
        let work = if first { self.4.work(ws) } else { None };
        let run = if first { self.5.run(ws) } else { None };
        // Here too, not in the room below: the thread that saves takes the
        // teams and then the rooms, and the two would wait for each other.
        let run_unknown = first && self.5.unknown();
        let forget = matches!(action, Action::ForgetWork);
        let dismiss = matches!(action, Action::DismissTrouble);
        let (trouble, run_trouble, bell) = (self.4.trouble(), self.5.trouble(), self.4.bell());
        let mut rooms = self.0.lock();
        let room = rooms.entry(ws.clone()).or_default();
        if !room.loaded {
            room.loaded = true;
            room.saved = saved;
            room.trouble = trouble;
            room.run_trouble = run_trouble;
            room.bell = bell;
            if let Some(work) = work {
                room.load_work(work);
            }
            match run {
                Some(run) => room.load_run(run),
                None => room.run_unknown = run_unknown,
            }
        }
        room.expire(now());
        if !matches!(action, Action::View | Action::States { .. }) && Some(room.version) != version && !room.same_team(&action, version) {
            return Err("Connect changed. Check the latest state before trying again.".into());
        }
        // The file it names goes too.
        let over = |t: &Option<work::Trouble>| dismiss || (forget && t.as_ref().is_some_and(|t| t.names_a_file()));
        let (heard, run_heard) = (over(&room.trouble), over(&room.run_trouble));
        room.control(action)?;
        if heard {
            room.trouble = None;
        }
        if run_heard {
            room.run_trouble = None;
        }
        room.expire(now());
        room.settle_team();
        room.settle_work();
        #[cfg_attr(not(windows), allow(unused_mut))]
        let mut view = room.clone();
        // One file for all the projects: said once.
        for other in rooms.values_mut().filter(|r| (heard && r.trouble.is_some()) || (run_heard && r.run_trouble.is_some())) {
            if heard {
                other.trouble = None;
            }
            if run_heard {
                other.run_trouble = None;
            }
            other.changed();
        }
        drop(rooms);
        #[cfg(windows)]
        if let Some(env) = crate::shell_env::try_get().filter(|_| !view.enabled) {
            view.asks_trial = asks_trial(&env);
        }
        if heard {
            self.4.dismiss_trouble();
        }
        if run_heard {
            self.5.dismiss_trouble();
        }
        if forget {
            self.5.forget(ws);
            self.4.forget(ws);
        }
        if remember {
            self.remember(ws);
        }
        #[cfg(any(test, target_os = "macos", windows))]
        if drives {
            self.drive(ws);
        }
        #[cfg(not(any(test, target_os = "macos", windows)))]
        let _ = drives;
        Ok(view)
    }
    /// What the window's call gets back. Runs on the main thread.
    fn command(&self, ws: &str, action: Action, version: Option<u64>) -> Result<Option<Room>> {
        if matches!(action, Action::View) && version.is_some() {
            let mut rooms = self.0.lock();
            if let Some(room) = rooms.get_mut(ws) {
                room.expire(now());
                if Some(room.version) == version {
                    return Ok(None);
                }
            }
        }
        // A beat every five seconds. The room can be hundreds of kilobytes,
        // and the file of saved links has nothing to do with it.
        if let Action::States { states, drafts } = action {
            if let Some(room) = self.0.lock().get_mut(ws).filter(|r| r.enabled) {
                room.drafts = drafts;
                room.set_states(states);
                room.expire(now());
            }
            return Ok(None);
        }
        self.apply(ws, action, version).map(Some)
    }
    // A submit or interrupt during an outstanding ask may replace the task
    // even if the CLI keeps the same conversation ID. Never parse or retain
    // terminal input. A reviewer can still initiate receive in a new turn.
    #[cfg(test)]
    pub(crate) fn submitted(&self, pty: &str) {
        self.input(pty, Some(Enter::new()), false);
    }
    pub(crate) fn sent(&self, pty: &str, enter: Enter) {
        self.input(pty, Some(enter), false);
    }

    // The automatic flag can only refuse a write. Recheck both the name
    // and its delayed Enter against the live room, under the same lock as
    // invalidation. An ordinary keyboard write never waits for a decision.
    pub(crate) fn may_rename(&self, pty: &str) -> bool {
        self.input(pty, None, true)
    }
    #[cfg(test)]
    fn prepare_input(&self, pty: &str, submit: bool, automatic_rename: bool) -> bool {
        self.input(pty, submit.then(Enter::new), automatic_rename)
    }
    fn input(&self, pty: &str, enter: Option<Enter>, automatic_rename: bool) -> bool {
        let mut rooms = self.0.lock();
        if automatic_rename {
            for room in rooms.values_mut().filter(|r| r.enabled) {
                if !room.nodes.iter().any(|p| p.pty == pty) {
                    continue;
                }
                room.expire(now());
                if room.nodes.iter().filter(|p| p.pty == pty).any(|p| {
                    room.listening.contains(&p.id)
                        || room.standby.get(&p.id).is_some_and(|s| s.started)
                        || room.items.iter().any(|x| x.protected_review(&p.id))
                }) {
                    return false;
                }
            }
        }
        let Some(enter) = enter else { return true };
        for room in rooms.values_mut() {
            if !room.enabled {
                continue;
            }
            let Some(peer) = room.nodes.iter().find(|p| p.pty == pty) else {
                continue;
            };
            let peer = peer.clone();
            if peer.provider == "Codex" {
                room.entered(&peer.id, &enter);
            }
            if enter.only_tabs() {
                continue;
            }
            room.stirred(&peer.id);
            let mut changed = false;
            if room.standby.get(&peer.id).is_some_and(|s| s.started) {
                room.standby.remove(&peer.id);
                changed = true;
            }
            for x in &mut room.items {
                if !x.protected_review(&peer.id) {
                    continue;
                }
                if x.reportable || x.from == peer.id || x.reviews.iter().any(|r| r.by == peer.id) {
                    x.withdraw("cancelled");
                    changed = true;
                } else if x.delegated && x.received.contains(&peer.id) {
                    x.delegated = false;
                    changed = true;
                }
            }
            if changed {
                room.changed();
            }
        }
        true
    }

    /// Whether this Claude chat is still in the conversation known here. Its
    /// file can be half written, so a failed read is tried again, and then
    /// refuses without a word on the chat: only another ID takes it out.
    #[cfg(any(test, target_os = "macos", windows))]
    fn still_in(&self, peer: &Peer, current: impl Fn() -> Option<String>) -> Result<()> {
        let again = |n| {
            if n > 0 {
                std::thread::sleep(std::time::Duration::from_millis(if cfg!(test) { 1 } else { 100 }));
            }
            current()
        };
        let Some(now_in) = (0..3).find_map(again) else {
            return Err("Plyloft couldn’t read which conversation it is in, so it left it alone.".into());
        };
        if peer.thread.as_ref() != Some(&now_in) {
            self.followed(&peer.pty, peer.account.as_deref(), Some(&now_in));
            return Err("It went on to another conversation.".into());
        }
        Ok(())
    }

    pub(crate) fn followed(&self, pty: &str, account: Option<&str>, session: Option<&str>) {
        self.each_room(|room| {
            let before = room.version;
            let key = room.nodes.iter().find(|p| p.pty == pty).map(|p| p.id.clone());
            match (key, session) {
                (Some(key), Some(id)) => {
                    if !room.observe_claude(&key, account, id) {
                        room.leave_chat(pty);
                        room.left.insert(pty.into());
                    }
                }
                // No conversation to name: the CLI may only be ending.
                (Some(key), None) => room.set_aside(&key),
                // It hadn't ended after all.
                (None, Some(id)) if room.ended.contains_key(pty) => {
                    if room.left.insert(pty.into()) {
                        room.changed();
                    }
                    if room.ended_elsewhere(pty, id) {
                        return room.leave_chat(pty);
                    }
                }
                (None, _) => {}
            }
            room.version != before
        });
    }

    // A generation change revokes the old route even when the session
    // file cannot be updated. A stale event must never retire Claude.
    pub(crate) fn retire_codex(&self, pty: &str) {
        self.each_room(|room| {
            room.nodes.iter().any(|p| p.pty == pty && p.provider == "Codex") && room.leave_chat(pty)
        });
    }

    /// The person closed the chat while Plyloft stays open. Also called when
    /// the tile of a CLI that already ended goes (its terminal unmounts).
    /// A quit calls `quitting` before it ends any chat.
    pub(crate) fn end(&self, pty: &str) {
        self.each_room(|room| {
            room.left.remove(pty);
            room.forget_chat(pty)
        });
    }
    /// The CLI's process is gone. The person closed nothing.
    fn ended(&self, ws: &str, key: &str) {
        if let Some(room) = self.0.lock().get_mut(ws) {
            room.set_aside(key);
        }
    }
    /// Saves what changed after the room lock is released.
    fn each_room(&self, mut change: impl FnMut(&mut Room) -> bool) {
        let mut moved = vec![];
        for (ws, room) in self.0.lock().iter_mut() {
            if change(room) {
                moved.push(ws.clone());
            }
        }
        for ws in moved {
            self.remember(&ws);
        }
    }
    /// Chats end with Plyloft from here on. What is saved stays as it is.
    pub(crate) fn quitting(&self) {
        self.5.close(&self.0);
        self.4.close(&self.0);
        self.1.close();
    }
    pub(crate) fn shutdown(&self) {
        self.quitting();
        self.0.lock().clear()
    }
}
#[tauri::command]
pub(crate) fn connect_control(
    app: tauri::AppHandle,
    registry: tauri::State<'_, crate::pty::PtyRegistry>,
    workspace_id: String,
    mut action: Action,
    version: Option<u64>,
) -> Result<Option<Room>> {
    if matches!(&action, Action::Link { requirements, .. } if !requirements.is_empty()) {
        evidence::APP.get_or_init(|| app.clone());
    }
    match &mut action {
        Action::StartRun { consent } => {
            consent.available(&crate::model_catalog::current())?;
            run::accounts::now_in(&app, |a| a.for_team(consent))?;
        }
        Action::ResumeRun { chosen, .. } => {
            run::models::all_available(chosen, &crate::model_catalog::current())?;
            run::accounts::now_in(&app, |a| a.for_resume(chosen))?;
        }
        _ => {}
    }
    registry.connect.command(&workspace_id, action, version)
}
