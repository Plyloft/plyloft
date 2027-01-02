//! A run (owner, 1.191.0): one consent of the person for a team that works to
//! the end, with limits they see. This record says what was allowed, what was
//! used and who is in the team. It decides; the window only opens terminals
//! and types Plyloft's own constants.
//!
//! No agent can start a run, resume it or raise a limit. Anything that stops
//! it leads to the same state, paused, and only the person's press goes on.
#![cfg_attr(not(any(test, target_os = "macos", windows)), allow(dead_code))]
use super::*;

use std::time::{Duration, Instant};

pub(super) mod accounts;
pub(super) mod after;
pub(crate) mod block;
pub(super) mod cards;
pub(crate) mod commands;
mod git;
pub(super) mod models;
pub(super) mod steps;
pub(crate) mod still;
pub(super) mod store;
#[cfg(any(test, target_os = "macos", windows))]
mod tools;
#[cfg(any(test, target_os = "macos", windows))]
mod tasks;
#[cfg(any(test, target_os = "macos", windows))]
pub(super) use tasks::{NO_ASK, WAIT};

pub(super) const MAX_CHATS: usize = 12;
pub(super) const MAX_WORKERS: u8 = 5;
pub(super) const MAX_EXTRA: u8 = 6;
/// In all, with what the person adds later.
pub(super) const MAX_WAKES: u8 = 40;
pub(super) const MAX_HOURS: u8 = 12;
pub(super) const MAX_ROUNDS: u8 = 3;
/// Under this, no new copy and no checks.
pub(super) const DISK: u64 = 10 * 1024 * 1024 * 1024;
const HOUR: i64 = 60 * 60 * 1000;
#[cfg(any(test, target_os = "macos", windows))]
const NOT_DONE: &str = "A chat of this team is no longer open. What it had in hand isn't done: use tasks to see it.";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Part {
    Lead,
    Worker,
    Reviewer,
}

/// Where the chats that do the work are opened. The orchestrator is always in
/// the project folder.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Place {
    Copies,
    Project,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(super) struct Limits {
    pub(super) extra: u8,
    pub(super) wakes: u8,
    pub(super) hours: u8,
    pub(super) rounds: u8,
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(super) struct Used {
    pub(super) extra: u8,
    /// Each task with its report, each fix, each review, each role message and
    /// each second wake for the same task.
    pub(super) wakes: u8,
    /// Time while it was on, up to the last pause.
    pub(super) ms: i64,
}

/// The versions not measured that the person allowed, for one program.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct Trial {
    pub(super) version: Option<String>,
    /// Newer ones too, while this team lasts. Off unless ticked.
    pub(super) newer: bool,
}

/// `Opening` and `Messaging`: a window claimed that step, and nobody else can.
/// `Held`: the person has to do something in that chat, `why` says what.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum SlotState {
    #[default]
    ToOpen,
    Opening,
    ToMessage,
    Messaging,
    On,
    Held,
    Gone,
}

/// The place of one chat in the team, also while no chat is in it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Slot {
    pub(super) slot: String,
    pub(super) provider: String,
    pub(super) part: Part,
    /// Written by the orchestrator. Shown, never typed.
    #[serde(default)]
    pub(super) role: Option<String>,
    #[serde(default)]
    pub(super) by_lead: bool,
    #[serde(default)]
    pub(super) copy_id: Option<String>,
    #[serde(default)]
    pub(super) conversation: Option<String>,
    /// The person's choice. None: as they set it in Claude or Codex, and
    /// nothing is passed. Absent in a file written before 1.192.0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) effort: Option<String>,
    /// The account of its AI (`accounts.rs`). None: none was chosen and no
    /// chat was here yet. Absent in a file written before 1.193.0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) account: Option<String>,
    /// Where its folder was before its first task: the check scripts there
    /// are the project's own.
    #[serde(default)]
    pub(super) base: Option<String>,
    /// Its role message went: later it gets the other one.
    #[serde(default)]
    pub(super) told: bool,
    /// The person closed it or went on without it: Resume leaves it out.
    #[serde(default)]
    pub(super) closed: bool,
    /// Linked once since the chat is here. A link the person takes away
    /// afterwards stays away.
    #[serde(skip)]
    pub(super) linked: bool,
    #[serde(skip)]
    pub(super) state: SlotState,
    #[serde(skip)]
    pub(super) why: Option<String>,
    /// Its terminal, named before it is started: a reloaded window finds it.
    #[serde(skip)]
    pub(super) pty: Option<String>,
    /// The chat in it now, as in `nodes`.
    #[serde(skip)]
    pub(super) chat: Option<String>,
}

/// Where a task is, from its first hand-over to the orchestrator's note.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Stage {
    /// The chat has it.
    #[default]
    Working,
    /// The chat said completed. Nothing was looked at yet.
    Reported,
    /// It changed the checks: they wait for the person (`checksOk`).
    AsksChecks,
    Checking,
    Reviewing,
    Fixing,
    Done,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Checks {
    /// Only when at least one ran.
    Passed,
    Failed,
    /// Others work in the same folder.
    SharedFolder,
    NotAllowed,
    /// The project has no check to run.
    NoneSet,
    NoDisk,
    /// Only steps Plyloft can't run by itself (`notRun` names them).
    NotRun,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Verdict {
    Approve,
    Changes,
    /// No reviewer, a shared folder, or it didn't take it.
    NotDone,
}

/// What Plyloft does with one task. `task` is the one the orchestrator gave;
/// `now` the fix or the review it waits for.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(super) struct After {
    pub(super) task: String,
    /// Whose work it is.
    pub(super) slot: String,
    /// Fix rounds used.
    pub(super) round: u8,
    pub(super) stage: Stage,
    pub(super) now: Option<String>,
    /// The commit at the first hand-over, never replaced.
    pub(super) base: Option<String>,
    pub(super) commit: Option<String>,
    pub(super) checks: Option<Checks>,
    /// Names of the steps that weren't run.
    pub(super) not_run: Vec<String>,
    /// The person's answer when the task changed the checks.
    pub(super) checks_ok: Option<bool>,
    /// A mark of the check files the person was asked about.
    pub(super) asked: Option<String>,
    /// The commands it waits for an OK to run (`npm test`). Empty where the
    /// task changed the check files.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(super) commands: Vec<String>,
    pub(super) review: Option<Verdict>,
    /// Taken up again after a pause: "no change" since then proves nothing.
    pub(super) resumed: bool,
    /// Its report came after Plyloft had given it up.
    pub(super) late: bool,
    /// The orchestrator read the note.
    pub(super) told: bool,
    /// Fix rounds the person gave it past the limit. Absent in a file written
    /// before 1.193.0, like the next.
    pub(super) more: u8,
    /// The person took it as it is: over, and never approved.
    pub(super) taken: bool,
    /// What its last check or review found. Not kept across a restart.
    #[serde(skip)]
    pub(super) found: Option<String>,
    /// The commit its folder was at when an answer was turned down for it.
    /// `commit` stays the one that was looked at.
    #[serde(skip)]
    pub(super) at: Option<String>,
    /// It is read again with findings still open. One that can't be read then
    /// still has them.
    pub(super) open: bool,
}

/// One chat as the person chose it.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Chosen {
    /// `Claude` or `Codex`, as in `nodes`.
    pub(super) provider: String,
    #[serde(default)]
    pub(super) model: Option<String>,
    #[serde(default)]
    pub(super) effort: Option<String>,
    /// None: the one new chats of this AI start on.
    #[serde(default)]
    pub(super) account: Option<String>,
    /// At Resume only: its conversation went with its account.
    #[serde(default)]
    pub(super) fresh: bool,
}

/// What the person's sheet says, whole.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Consent {
    pub(super) goal: String,
    pub(super) lead: Chosen,
    pub(super) workers: Vec<Chosen>,
    pub(super) reviewer: Option<Chosen>,
    pub(super) place: Place,
    pub(super) limits: Limits,
    /// Run the project's allowed checks.
    pub(super) checks: bool,
    /// By provider.
    #[serde(default)]
    pub(super) trials: HashMap<String, Trial>,
    /// The goal has a task for each chat, by number ("Worker 2"): each has
    /// that as its role, which is what the planner sees of it.
    #[serde(default)]
    pub(super) numbered: bool,
    /// The page that starts it had on screen that Codex commits in its copies
    /// without asking. A start that doesn't say so gives nothing: Codex asks.
    #[serde(default)]
    codex_commits: bool,
}
/// Added to what is there. The ceilings are for the sum.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct More {
    pub(super) wakes: u8,
    pub(super) hours: u8,
}

/// One thing to look at before the work is called finished.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Look {
    /// blocked, declined, noAnswer, findings, checksFailed, checksNotRun,
    /// notReviewed, chatEnded, noChange, lost,
    /// chatPaused.
    what: String,
    task: Option<String>,
    slot: Option<String>,
}

/// The person's consent, with what was used of it and who is in the team.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Run {
    pub(super) id: String,
    pub(super) goal: String,
    pub(super) started_at: i64,
    /// Read back as false: only a press goes on.
    #[serde(skip)]
    on: bool,
    /// Why it is paused.
    #[serde(default)]
    why: Option<String>,
    pub(super) limits: Limits,
    #[serde(default)]
    used: Used,
    pub(super) place: Place,
    #[serde(default)]
    pub(super) checks: bool,
    /// The page said, before Start, that Codex commits in its copies without
    /// asking. A team an older version started was never told: its Codex asks.
    #[serde(default)]
    codex_commits: bool,
    #[serde(default)]
    trials: HashMap<String, Trial>,
    #[serde(rename = "chats")]
    pub(super) slots: Vec<Slot>,
    #[serde(default)]
    pub(super) after: Vec<After>,
    /// The marks of changed check files the person said yes to.
    #[serde(default)]
    pub(super) checks_ok: Vec<String>,
    /// It was ready for the person, by `ready_for`, and nothing since. Only
    /// this says it after a restart. Absent in a file written before 1.193.0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    finished: Option<bool>,
    /// What doesn't show in `after`.
    #[serde(default)]
    look: Vec<Look>,
    /// Tasks the orchestrator gave.
    #[serde(default)]
    given: u32,
    #[serde(skip)]
    moment: Moment,
}
/// What only this process knows.
#[derive(Clone, Debug, Default)]
struct Moment {
    /// Another one at every pause and resume.
    turn: u64,
    since: Option<(i64, Instant)>,
    /// Something was refused for want of a wake.
    short: bool,
    failures: u8,
    /// By slot: when the window last spoke of the step it took.
    claims: HashMap<String, Instant>,
    /// Since when the orchestrator is seen at its prompt.
    lead_free: Option<i64>,
    /// By item: since when its chat sits at its prompt without an answer.
    idle: HashMap<String, i64>,
    /// Items that had their second wake.
    nudged: HashSet<String>,
    /// Of those, the ones it is still to go to.
    nudge: HashSet<String>,
    /// Tasks given up because nobody answered, each with the one the
    /// orchestrator gave and where that was. A late report is still taken.
    given_up: HashMap<String, GivenUp>,
    /// One thread at a time works for it.
    driver: Arc<Mutex<()>>,
    /// Links were drawn that aren't saved yet.
    drew: bool,
    /// What is due, and since when nothing moves on it.
    waits: still::Waits,
    /// Since when the window could say that the team is ready.
    ready: Option<Instant>,
}

/// A task given up: the one the orchestrator gave, where that was, and whether
/// it counts toward a pause.
#[derive(Clone, Debug)]
struct GivenUp {
    task: String,
    stage: Stage,
    counts: bool,
}

/// The run as the window may show it. No conversation ID but the ones to open
/// again, which Terminals' own record has.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct View {
    id: String,
    state: &'static str,
    why: Option<String>,
    goal: String,
    started_at: i64,
    /// While it is on.
    until: Option<i64>,
    limits: Limits,
    used: Used,
    place: Place,
    checks: bool,
    trials: HashMap<String, Trial>,
    slots: Vec<SlotView>,
    todo: Vec<Todo>,
    after: Vec<After>,
    /// Every place is settled, nothing is open, and the orchestrator is at
    /// its prompt. `look` says whether it is all good.
    ready: bool,
    look: Vec<Look>,
    /// Tasks that stopped with something wrong, for the person to settle.
    blocks: Vec<block::Block>,
    /// Chats still in a turn while it is paused.
    finishing: Vec<String>,
    /// Paused with no wake or no time left: Resume needs more.
    spent: bool,
    /// Where something is due and nothing has moved for some minutes.
    still: Vec<still::Still>,
    /// The proposals of the chat that plans, by their ID.
    proposals: Vec<String>,
}
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct SlotView {
    slot: String,
    provider: String,
    part: Part,
    role: Option<String>,
    by_lead: bool,
    copy_id: Option<String>,
    model: Option<String>,
    effort: Option<String>,
    account: Option<String>,
    /// While it is paused, of a chat to open again.
    conversation: Option<String>,
    place: Place,
    state: SlotState,
    why: Option<String>,
    pty: Option<String>,
    chat: Option<String>,
    /// Resume leaves it out, unless it plans the work.
    closed: bool,
}
/// The one step the window may claim now. At most one is listed.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Todo {
    slot: String,
    #[serde(rename = "do")]
    act: &'static str,
    provider: String,
    part: Part,
    place: Place,
    copy_id: Option<String>,
    /// For `message` and `resume`: the terminal it goes to.
    pty: Option<String>,
    /// For `reopen` only.
    conversation: Option<String>,
    account: Option<String>,
}

/// Given once at the start: checks need the app's own records.
pub(super) static APP: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();
pub(crate) fn follow(app: &tauri::AppHandle) {
    let _ = APP.set(app.clone());
}

/// Every reason for a pause. The window has words for each.
const WHYS: [&str; 8] = ["person", "time", "used", "usageLimit", "failures", "pausedAll", "lead", "quit"];

fn provider(name: &str) -> Result<&str> {
    matches!(name, "Claude" | "Codex").then_some(name).ok_or_else(|| "Choose Claude or Codex.".into())
}

fn may_all_try(trials: &HashMap<String, Trial>) -> Result<()> {
    for (name, trial) in trials {
        provider(name)?;
        if trial.version.as_deref().is_some_and(|v| !trial_candidate(name, v)) {
            return Err("This version can’t be tried.".into());
        }
    }
    Ok(())
}

impl Slot {
    fn new(provider: &str, part: Part) -> Self {
        Self {
            slot: id(),
            provider: provider.into(),
            part,
            role: None,
            by_lead: false,
            copy_id: None,
            conversation: None,
            model: None,
            effort: None,
            account: None,
            base: None,
            told: false,
            closed: false,
            linked: false,
            state: SlotState::ToOpen,
            why: None,
            pty: None,
            chat: None,
        }
    }
    fn leave(&mut self, why: &str) {
        self.state = SlotState::Gone;
        self.why = Some(why.into());
        self.chat = None;
        self.pty = None;
    }
}

impl Run {
    pub(super) fn is_on(&self) -> bool {
        self.on
    }
    /// It is ready for the person: what a restart reads back.
    pub(super) fn was_finished(&self) -> bool {
        self.finished == Some(true)
    }
    /// It was finished when Plyloft was closed. Nothing of it is on, and it
    /// isn't paused either.
    fn is_over(&self) -> bool {
        !self.on && self.was_finished()
    }
    fn lead(&self) -> Option<&str> {
        self.slots.iter().find(|s| s.part == Part::Lead)?.chat.as_deref()
    }
    /// The places in use. The orchestrator's is never left out: Resume opens
    /// it again.
    fn places(&self) -> usize {
        self.slots.iter().filter(|s| !s.closed || s.part == Part::Lead).count()
    }
    fn at(&mut self, slot: &str) -> Result<&mut Slot> {
        self.slots.iter_mut().find(|s| s.slot == slot).ok_or_else(|| "This place is no longer in the team.".into())
    }
    fn holding(&self, chat: &str) -> Option<&Slot> {
        self.slots.iter().find(|s| s.chat.as_deref() == Some(chat))
    }
    /// Whether this chat of the team only reviews. None: not of the team.
    pub(super) fn reviews(&self, chat: &str) -> Option<bool> {
        self.holding(chat).map(|s| s.part == Part::Reviewer)
    }
    fn place_of(&self, slot: &Slot) -> Place {
        if slot.part == Part::Lead { Place::Project } else { self.place }
    }
    pub(super) fn wakes_left(&self) -> u8 {
        self.limits.wakes.saturating_sub(self.used.wakes)
    }
    /// Time used until `t`, by the clock that says more: the computer may have
    /// slept, and somebody may have set it back.
    fn ms(&self, t: i64) -> i64 {
        let now = self.moment.since.map_or(0, |(from, at)| (t - from).max(at.elapsed().as_millis() as i64).max(0));
        self.used.ms.saturating_add(now)
    }
    /// The conversation of the chat that plans.
    pub(super) fn planner(&self) -> Option<String> {
        self.slots.iter().find(|s| s.part == Part::Lead)?.conversation.clone()
    }
    fn whole(&self) -> i64 {
        i64::from(self.limits.hours) * HOUR
    }
    fn spent(&self) -> bool {
        self.wakes_left() == 0 || self.used.ms >= self.whole()
    }
    /// `n` of the number, or the word that there aren't so many.
    fn pay(&mut self, n: usize) -> Result<()> {
        if usize::from(self.wakes_left()) < n {
            self.moment.short = true;
            return Err("The wakes the user allowed for this team are used up. Say what is open and finish your turn.".into());
        }
        self.used.wakes += n as u8;
        Ok(())
    }
    /// One number is never used twice, not even by the next team.
    fn turn() -> u64 {
        static TURN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
        TURN.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    }
    fn begin(&mut self) {
        self.on = true;
        self.why = None;
        self.finished = Some(false);
        self.moment = Moment {
            turn: Self::turn(),
            since: Some((now(), Instant::now())),
            claims: std::mem::take(&mut self.moment.claims),
            driver: self.moment.driver.clone(),
            // Paid for, and not typed yet.
            nudged: self.moment.nudge.clone(),
            nudge: std::mem::take(&mut self.moment.nudge),
            given_up: std::mem::take(&mut self.moment.given_up),
            ..Moment::default()
        };
    }
    fn after_at(&mut self, task: &str) -> Option<&mut After> {
        self.after.iter_mut().find(|a| a.task == task || a.now.as_deref() == Some(task))
    }
    fn note(&mut self, what: &str, task: Option<String>, slot: Option<String>) {
        let look = Look { what: what.into(), task, slot };
        if !self.look.contains(&look) {
            self.look.push(look);
        }
    }
}

impl Room {
    /// Whether this version may be tried: ticked by hand for this room, or in
    /// the consent of the team that is on.
    pub(super) fn may_try(&self, provider: &str, version: &str) -> bool {
        self.enabled && (self.trials.get(provider).is_some_and(|v| v == version) || self.run_tries(provider, version))
    }
    pub(super) fn run_tries(&self, provider: &str, version: &str) -> bool {
        self.run.as_ref().filter(|r| r.on).and_then(|r| r.trials.get(provider)).is_some_and(|t| {
            let at = crate::shell_env::parse_semver;
            t.version.as_deref() == Some(version)
                || (t.newer && trial_candidate(provider, version) && t.version.as_deref().is_none_or(|old| at(version) > at(old)))
        })
    }

    pub(super) fn start_run(&mut self, consent: Consent) -> Result<()> {
        if !TOOLS {
            return Err("Connect tools aren’t available on this system.".into());
        }
        if self.run.is_some() {
            return Err("End the team that is here first.".into());
        }
        if self.paused {
            return Err("Connect is paused. Resume its links first.".into());
        }
        let goal = called("goal", &consent.goal, 4000)?;
        let l = consent.limits;
        let workers = consent.workers.len();
        if workers == 0 || workers > usize::from(MAX_WORKERS) {
            return Err(format!("Choose 1 to {MAX_WORKERS} chats that do the work."));
        }
        if l.extra > MAX_EXTRA || l.wakes > MAX_WAKES || l.hours == 0 || l.hours > MAX_HOURS || l.rounds == 0 || l.rounds > MAX_ROUNDS {
            return Err(format!("Choose up to {MAX_EXTRA} more chats, {MAX_WAKES} wakes, {MAX_HOURS} hours and {MAX_ROUNDS} fix rounds."));
        }
        if usize::from(l.wakes) <= 1 + workers + usize::from(consent.reviewer.is_some()) {
            return Err("Choose more wakes: the first message of each chat takes one.".into());
        }
        may_all_try(&consent.trials)?;
        let mut slots = vec![consent.lead.slot(Part::Lead)?];
        for (i, one) in consent.workers.iter().enumerate() {
            let role = consent.numbered.then(|| format!("Worker {}", i + 1));
            slots.push(Slot { role, ..one.slot(Part::Worker)? });
        }
        if let Some(one) = &consent.reviewer {
            slots.push(one.slot(Part::Reviewer)?);
        }
        let mut run = Run {
            id: id(),
            goal,
            started_at: now(),
            on: false,
            why: None,
            limits: l,
            used: Used::default(),
            place: consent.place,
            checks: consent.checks,
            // Never from the team alone: the page says that the person could read it.
            codex_commits: consent.codex_commits && consent.place == Place::Copies && consent.workers.iter().any(|w| w.provider == "Codex"),
            trials: consent.trials,
            slots,
            after: vec![],
            checks_ok: vec![],
            finished: Some(false),
            look: vec![],
            given: 0,
            moment: Moment::default(),
        };
        run.begin();
        self.run = Some(run);
        self.enabled = true;
        self.hushed = false;
        Ok(())
    }

    /// Chats at work finish their turn. Nothing new is opened, typed, handed
    /// out or checked.
    pub(super) fn pause_run(&mut self, why: &str) {
        debug_assert!(WHYS.contains(&why));
        self.pause_cards("team");
        let Some(run) = self.run.as_mut().filter(|r| r.on) else { return };
        run.used.ms = run.ms(now());
        run.on = false;
        run.finished = Some(false);
        run.why = Some(why.into());
        run.moment.turn = Run::turn();
        run.moment.since = None;
    }

    /// `trials`: ticked with this press, for a version that wasn't there before.
    pub(super) fn resume_run(&mut self, more: Option<More>, trials: HashMap<String, Trial>, chosen: HashMap<String, Chosen>) -> Result<()> {
        may_all_try(&trials)?;
        let run = self.run.as_mut().ok_or("This team is no longer here.")?;
        if run.on {
            return Err("This team is already on.".into());
        }
        run.may_choose(&chosen)?;
        let mut limits = run.limits;
        if let Some(more) = more {
            limits.wakes = limits.wakes.saturating_add(more.wakes);
            limits.hours = limits.hours.saturating_add(more.hours);
            if limits.wakes > MAX_WAKES || limits.hours > MAX_HOURS {
                return Err(format!("A team has up to {MAX_WAKES} wakes and {MAX_HOURS} hours in all. End it and start another."));
            }
        }
        let was = std::mem::replace(&mut run.limits, limits);
        if run.spent() {
            run.limits = was;
            return Err("Nothing is left to use. Add wakes or hours.".into());
        }
        run.trials.extend(trials);
        run.choose(chosen);
        for a in run.after.iter_mut().filter(|a| a.stage != Stage::Done) {
            a.resumed = true;
        }
        let nodes = &self.nodes;
        let mut back = vec![];
        for slot in &mut run.slots {
            let here = slot.chat.as_ref().is_some_and(|c| nodes.iter().any(|p| p.id == *c && p.capable));
            // It may have been told that the team is paused.
            if here && slot.part == Part::Lead && slot.told && slot.state == SlotState::On {
                slot.state = SlotState::ToMessage;
            }
            if here || (slot.closed && slot.part != Part::Lead) {
                continue;
            }
            // One the window was opening keeps its terminal: it says how it went.
            if slot.has_terminal() {
                run.moment.claims.insert(slot.slot.clone(), Instant::now());
                continue;
            }
            (slot.state, slot.why, slot.chat, slot.pty, slot.closed) = (SlotState::ToOpen, None, None, None, false);
            back.push(slot.slot.clone());
        }
        run.look.retain(|l| l.what != "chatEnded" || !l.slot.as_ref().is_some_and(|s| back.contains(s)));
        // A link of its own that is gone is drawn again by this press.
        let (lead, edges) = (run.lead().map(str::to_owned), &self.edges);
        for slot in &mut run.slots {
            let has = |a: &str, b: &str| edges.iter().any(|e| e.pair(a, b) && e.tasks_to.as_deref() == Some(b));
            slot.linked = lead.as_deref().zip(slot.chat.as_deref()).is_some_and(|(a, b)| has(a, b));
        }
        run.begin();
        self.release_held();
        self.enabled = true;
        self.paused = false;
        self.hushed = false;
        Ok(())
    }

    /// Its open tasks are cancelled. The chats, their links and copies stay.
    pub(super) fn end_run(&mut self) {
        self.pause_cards("team");
        let mine: Vec<String> = self.items.iter().filter(|x| self.run_keeps(x)).map(|x| x.id.clone()).collect();
        after::forget(self.run.take());
        self.run_unknown = false;
        let t = now();
        for item in self.items.iter_mut().filter(|x| mine.contains(&x.id)) {
            if item.kind == "task" {
                item.withdraw("cancelled");
            } else {
                // From here it ends by the clock, like any note.
                (item.created, item.deadline) = (t, t + TTL);
            }
        }
    }

    pub(super) fn set_checks_ok(&mut self, task: &str, ok: bool) -> Result<()> {
        const NO: &str = "These checks no longer wait for you.";
        let run = self.run.as_mut().ok_or(NO)?;
        let a = run.after_at(task).filter(|a| a.stage == Stage::AsksChecks).ok_or(NO)?;
        a.checks_ok = Some(ok);
        a.stage = Stage::Reported;
        if let Some(mark) = a.asked.clone().filter(|_| ok) {
            run.checks_ok.push(mark);
        }
        Ok(())
    }

    /// The run this chat leads, on or paused.
    pub(super) fn run_led_by(&self, chat: &str) -> Option<&Run> {
        self.run.as_ref().filter(|r| r.lead() == Some(chat))
    }
    /// For a chat of the run: whether it is on.
    #[cfg(any(test, target_os = "macos", windows))]
    pub(super) fn run_member(&self, chat: &str) -> Option<bool> {
        self.run.as_ref().filter(|r| r.holding(chat).is_some()).map(|r| r.on)
    }

    /// A task of the run, or Plyloft's note to its orchestrator. None of them
    /// ends by the clock: the run has its own.
    pub(super) fn run_keeps(&self, item: &Item) -> bool {
        let Some(lead) = self.run.as_ref().and_then(Run::lead) else { return false };
        match item.kind {
            "task" => item.from == lead,
            "note" => (item.report.is_some() || item.origin == "plyloft") && item.to[0] == lead && item.status == "sent",
            _ => false,
        }
    }

    pub(super) fn slot_of(&self, chat: &str) -> Option<String> {
        Some(self.run.as_ref()?.holding(chat)?.slot.clone())
    }
    /// Also while its chat isn't in the team yet.
    pub(super) fn slot_at(&self, pty: &str) -> Option<String> {
        Some(self.run.as_ref()?.slots.iter().find(|s| s.pty.as_deref() == Some(pty))?.slot.clone())
    }
    /// The chat is no longer there. Its place says why. Before its tasks go.
    pub(super) fn slot_lost(&mut self, chat: &str, why: &str) {
        let had_work = self.items.iter().any(|x| x.kind == "task" && x.open() && x.to[0] == chat && self.run_keeps(x));
        let had_work = had_work
            || self.nodes.iter().find(|p| p.id == chat).and_then(|p| p.thread.as_ref()).is_some_and(|c| self.held_for(c))
            || self.slot_of(chat).is_some_and(|s| self.kept_for(&s));
        let pty = self.nodes.iter().find(|p| p.id == chat).map(|p| p.pty.clone());
        let Some(run) = &mut self.run else { return };
        if let Some(slot) = run.slots.iter_mut().find(|s| s.chat.is_none() && s.pty.is_some() && s.pty == pty) {
            // It ended before it was in the team: opening it again is safe.
            slot.leave("failed");
            slot.state = SlotState::Held;
            return;
        }
        let Some(slot) = run.slots.iter_mut().find(|s| s.chat.as_deref() == Some(chat)) else { return };
        slot.leave(why);
        let (key, lead) = (slot.slot.clone(), slot.part == Part::Lead);
        run.moment.claims.remove(&key);
        if had_work {
            run.note("chatEnded", None, Some(key));
        }
        if lead {
            self.pause_run("lead");
        } else if had_work {
            #[cfg(any(test, target_os = "macos", windows))]
            self.say_to_lead(NOT_DONE);
        }
    }
    /// The plainer word came first, from `slot_lost`.
    pub(super) fn slot_closed(&mut self, slot: Option<String>, why: &str) {
        let Some(run) = &mut self.run else { return };
        let Some(slot) = slot.and_then(|s| run.slots.iter_mut().find(|x| x.slot == s)) else { return };
        // The orchestrator's place is never empty for good.
        if slot.part == Part::Lead && slot.state == SlotState::Held {
            return;
        }
        slot.leave(why);
        slot.closed = why == "closed" || why == "skipped";
        if slot.closed {
            // Nobody takes its work up again. A fix it was at ends there.
            let key = slot.slot.clone();
            run.after.retain(|a| a.slot != key || a.stage != Stage::Working);
            for a in run.after.iter_mut().filter(|a| a.slot == key && a.stage == Stage::Fixing) {
                (a.stage, a.now) = (Stage::Done, None);
            }
        }
    }

    /// At every beat, like the permission to wake.
    pub(super) fn limit_run(&mut self) {
        let Some(run) = self.run.as_ref().filter(|r| r.on) else { return };
        let hit = |s: &Slot| s.chat.as_ref().and_then(|c| self.states.get(c)).is_some_and(|(s, _)| *s == ChatState::UsageLimit);
        if run.slots.iter().any(hit) {
            self.pause_run("usageLimit");
            self.changed();
        }
    }
}

#[cfg(any(test, target_os = "macos", windows))]
fn prints(app: &tauri::AppHandle) -> HashMap<String, u64> {
    use tauri::Manager;
    app.state::<crate::pty::PtyRegistry>().printed_so_far()
}

#[cfg(any(test, target_os = "macos", windows))]
impl Hub {
    /// Another number at every pause and resume. None: the run isn't on, and
    /// whatever runs for it has to end. Asked often by a running check.
    pub(super) fn run_live(&self, ws: &str) -> Option<u64> {
        self.0.lock().get(ws)?.run.as_ref().filter(|r| r.on).map(|r| r.moment.turn)
    }

    /// One thread while the run is on. It ends with the pause, and one that
    /// started meanwhile waits for it.
    pub(super) fn drive(&self, ws: &str) {
        let found = self.0.lock().get(ws).and_then(|r| r.run.as_ref()).filter(|r| r.on).map(|r| (r.moment.turn, r.moment.driver.clone()));
        let Some((turn, driver)) = found else { return };
        let (hub, ws) = (self.clone(), ws.to_owned());
        let started = std::thread::Builder::new().name("connect-run".into()).spawn(move || {
            let _one = driver.lock();
            while hub.run_live(&ws) == Some(turn) {
                let prints = APP.get().map(prints);
                let drew = hub.0.lock().get_mut(&ws).is_some_and(|room| {
                    if let Some(all) = &prints {
                        room.saw_prints(all, now());
                    }
                    room.expire(now());
                    room.run.as_mut().is_some_and(|r| std::mem::take(&mut r.moment.drew))
                });
                if drew {
                    hub.remember(&ws);
                }
                after::step(&hub, &ws, APP.get());
                std::thread::sleep(Duration::from_millis(if cfg!(test) { 5 } else { 1000 }));
            }
        });
        if started.is_err() {
            log::warn!("connect: a team's reports can't be followed: no thread");
        }
    }
}

#[cfg(all(test, any(target_os = "macos", windows)))]
pub(super) mod checks;
