//! A run (owner, 1.191.0): one consent of the person for a team that works to
//! the end, with limits they see. This record says what was allowed, what was
//! used and who is in the team. It decides; the window only opens terminals
//! and types Plyloft's own constants.
//!
//! No agent can start a run, resume it or raise a limit. Anything that stops
//! it leads to the same state, paused, and only the person's press goes on.
#![cfg_attr(not(any(test, target_os = "macos", windows)), allow(dead_code))]
use super::*;

pub(super) mod after;
pub(super) mod cards;

pub(super) const MAX_CHATS: usize = 12;
pub(super) const MAX_WORKERS: u8 = 5;
pub(super) const MAX_EXTRA: u8 = 6;
/// In all, with what the person adds later.
pub(super) const MAX_WAKES: u8 = 40;
pub(super) const MAX_HOURS: u8 = 12;
pub(super) const MAX_ROUNDS: u8 = 3;
/// Under this, no new copy and no checks.
pub(super) const DISK: u64 = 10 * 1024 * 1024 * 1024;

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
pub(super) struct Trial {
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
    pub(super) review: Option<Verdict>,
    /// Taken up again after a pause: "no change" since then proves nothing.
    pub(super) resumed: bool,
    /// The orchestrator read the note.
    pub(super) told: bool,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Workers {
    pub(super) claude: u8,
    pub(super) codex: u8,
}

/// What the person's sheet says, whole.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Consent {
    pub(super) goal: String,
    /// `Claude` or `Codex`, as in `nodes`.
    pub(super) lead: String,
    pub(super) workers: Workers,
    pub(super) reviewer: Option<String>,
    pub(super) place: Place,
    pub(super) limits: Limits,
    /// Run the project's allowed checks.
    pub(super) checks: bool,
    /// By provider.
    #[serde(default)]
    pub(super) trials: HashMap<String, Trial>,
}
/// Added to what is there. The ceilings are for the sum.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct More {
    pub(super) wakes: u8,
    pub(super) hours: u8,
}

/// One thing to look at before the work is called finished.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Look {
    /// blocked, declined, noAnswer, findings, checksFailed, checksNotRun,
    /// notReviewed, chatEnded.
    what: &'static str,
    task: Option<String>,
    slot: Option<String>,
}

/// The run as the window may show it. No conversation ID but the ones to open
/// again, which Terminals' own record has.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct View {
    id: String,
    state: &'static str,
    why: Option<&'static str>,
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
    /// Chats still in a turn while it is paused.
    finishing: Vec<String>,
    /// Paused with no wake or no time left: Resume needs more.
    spent: bool,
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
    place: Place,
    state: SlotState,
    why: Option<String>,
    pty: Option<String>,
    chat: Option<String>,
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
}

const SOON: &str = "Not available yet.";

impl Room {
    pub(super) fn start_run(&mut self, _consent: Consent) -> Result<()> {
        Err(SOON.into())
    }
    pub(super) fn claim_slot(&mut self, _slot: &str) -> Result<()> {
        Err(SOON.into())
    }
    pub(super) fn join_run(&mut self, _slot: &str, _pty: &str, _copy: Option<String>) -> Result<()> {
        Err(SOON.into())
    }
    pub(super) fn set_slot(&mut self, _slot: &str, _state: SlotState, _why: Option<String>, _pty: Option<String>, _copy: Option<String>) -> Result<()> {
        Err(SOON.into())
    }
    pub(super) fn set_checks_ok(&mut self, _task: &str, _ok: bool) -> Result<()> {
        Err(SOON.into())
    }
    pub(super) fn pause_run(&mut self, _why: &'static str) {}
    pub(super) fn resume_run(&mut self, _more: Option<More>) -> Result<()> {
        Err(SOON.into())
    }
    pub(super) fn end_run(&mut self) {}
}

/// What `after.rs` calls. Under the room lock, all of them.
#[cfg(any(test, target_os = "macos", windows))]
#[allow(dead_code)] // `after.rs` uses them once it is written.
impl Room {
    /// The entry of a task, by its own ID or by the fix or review it waits for.
    pub(super) fn after_of(&mut self, _task: &str) -> Option<&mut After> {
        None
    }
    /// The reviewer chat, while it can take a task.
    pub(super) fn reviewer(&self) -> Option<String> {
        None
    }
    /// A task for the chat that did the work. Costs one wake and one round,
    /// and refuses past either. Its ID goes in `now`.
    pub(super) fn queue_fix(&mut self, _task: &str, _text: &str) -> Result<String> {
        Err(SOON.into())
    }
    /// A task for the reviewer, which has to report with a verdict. Costs one
    /// wake. Its ID goes in `now`.
    pub(super) fn queue_review(&mut self, _task: &str, _text: &str) -> Result<String> {
        Err(SOON.into())
    }
    /// The note held back goes to the orchestrator, with what was checked.
    pub(super) fn tell_lead(&mut self, _task: &str) -> Result<()> {
        Err(SOON.into())
    }
}

#[cfg(any(test, target_os = "macos", windows))]
#[allow(dead_code)]
impl Hub {
    /// Another number at every pause and resume. None: the run isn't on, and
    /// whatever runs for it has to end. Asked often by a running check.
    pub(super) fn run_live(&self, _ws: &str) -> Option<u64> {
        None
    }
}

/// Given once at the start: checks need the app's own records.
pub(super) static APP: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();
pub(crate) fn follow(app: &tauri::AppHandle) {
    let _ = APP.set(app.clone());
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct Disk {
    enough: bool,
    free: Option<u64>,
}
/// Whether another copy fits, asked before one is made. `folder`: the project.
#[tauri::command(async)]
pub(crate) fn connect_run_disk(folder: String) -> Disk {
    let free = crate::cli_repair_run::free_bytes(std::path::Path::new(&folder));
    Disk { enough: free.is_none_or(|n| n >= DISK), free }
}
