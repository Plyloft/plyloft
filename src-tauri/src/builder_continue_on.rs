//! 1.180.0 (E6): **Continue on {name}** on a card — the card's Claude Builder
//! moves to another of the person's Claude accounts, in the same
//! conversation and the same copy, only on their press (PLAN-1180 §5 E6).
//! The card's usage-limit line offers it, beside *Start fresh on {name}*.
//!
//! The steps are the tile's (`continue_on.rs`), in the same order, with the
//! Builder's own [`World`]:
//! 1. [`builder_continue_on_check`]: the checks (S3, S4, S15, S17)
//!    and whether it is the first time (the window then shows S5–S8).
//! 2. [`builder_continue_on`]: the checks again, the safety copy when the
//!    target is a secondary (S44), then the Builder's PTY ended and waited
//!    for (`PtyRegistry::end_and_wait`; S16: nothing changed, it keeps
//!    running). Its exit is marked as the move's own
//!    (`BuilderRegistry::mark_moving`), so the card isn't written "session
//!    ended" meanwhile, and no clean-up after a session runs on its copy.
//! 3. The links, or the conversation alone (S17, S54), then `builder::resume_with` on the
//!    target: `claude --resume <id>` in the same copy, through the one Builder spawn
//!    (cached PATH, `PtyRegistry`, so it is killed at exit). The card's new
//!    PTY, account and conversation are written in one card write; its run,
//!    phase, review and history stay as they were.
//!
//! If the move stops after the old session ended (S15 found after the end,
//! a link that failed, a spawn that failed), the card is written as a
//! session that ended on its old account, so its Resume works, and the
//! window shows the failure with the ways back (S18: *Continue on {from}*
//! and *Try {to} again*).
//!
//! Only a card's own Claude Builder: never a Reviewer, a verify, a pull
//! request review card, a card built by both, or a Codex Builder. A Builder
//! started before UX P-F (no conversation id) gets no Continue on (S4).
//!
//! The limit the card showed was read from the old session; the new
//! session reads only what Claude writes after it starts
//! (`TranscriptRead::since`), so the line doesn't come back on the new
//! account. Plyloft types nothing into Claude.

use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::ai_accounts::{SignedIn, MAIN_ID};
use crate::builder::{BuilderRegistry, ContinueTo};
use crate::claude_share::{KeyState, LinkPart, ShareError};
use crate::continue_on::{Checked, ContinueRequest, Real, World};
use crate::kanban::{KanbanCard, KanbanStore};
use crate::pty::{Ended, PtyRegistry};

/// Not words: the code the window gets when it asks this of a card it
/// isn't offered on (the card changed since it drew the button). The window
/// shows nothing for it; it reads the card again and the button goes.
pub const NOT_ON_THIS_CARD: &str = "continue-on:not-on-this-card";

/// S18.
pub fn did_not_open(to: &str) -> String {
    format!("Claude didn't open this conversation on {to}. It is still kept, and you can go back.")
}

/// The event the window hears when the old session is gone and the new one
/// is being opened (S13's second half).
pub const OPENING_EVENT: &str = "builder://continue-on-opening";

/// What the window sends.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuilderContinueRequest {
    pub workspace_id: String,
    pub card_id: String,
    /// The account pressed (`"main"`: the primary).
    #[serde(default)]
    pub to: Option<String>,
}

/// How a move went, once it started. A refusal before anything changed is
/// the command's `Err` (its words).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Continued {
    /// The Builder runs on the target now.
    Moved {
        #[serde(rename = "ptyId")]
        pty_id: String,
        #[serde(rename = "conversationId")]
        conversation_id: String,
    },
    /// The old session ended, but something else took the conversation up
    /// meanwhile (S15). The card's Resume goes on from the old account.
    Stopped { words: String, from: Option<String> },
    /// The old session ended, and the links or the new session failed. The
    /// card stays on `from`. `retry`: the window offers *Try {to} again*
    /// (S18); a link that failed (S17, S54) offers only the way back.
    Failed { words: String, from: Option<String>, retry: bool },
}

/// The live Builder session of a card, as `BuilderRegistry` has it.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub(crate) struct LiveBuilder {
    pub pty_id: String,
    pub vendor: String,
    pub conversation_id: Option<String>,
    pub account: Option<String>,
}

/// `None`: the primary.
fn account_of(raw: Option<&str>) -> Option<String> {
    match raw {
        None | Some(MAIN_ID) | Some("") => None,
        Some(id) => Some(id.to_string()),
    }
}

/// The press, as the tile's steps read it, for `card`'s Builder (`live`:
/// its running session, if any). Refused on any card that isn't a single
/// Claude Builder's, and on one whose conversation id isn't known (S4).
pub(crate) fn request_for(card: &KanbanCard, live: Option<&LiveBuilder>, to: Option<&str>) -> Result<ContinueRequest, String> {
    let builder = card.builder.as_ref().ok_or_else(|| NOT_ON_THIS_CARD.to_string())?;
    if builder.vendor != "claude"
        || card.pr_review.is_some()
        || crate::build_both::is_undecided(card)
        || live.is_some_and(|l| l.vendor != "claude")
    {
        return Err(NOT_ON_THIS_CARD.into());
    }
    let cwd = card.worktree_path.clone().ok_or_else(|| NOT_ON_THIS_CARD.to_string())?;
    let conversation = live
        .and_then(|l| l.conversation_id.clone())
        .or_else(|| builder.claude_session_id.clone())
        .filter(|id| !id.is_empty())
        .ok_or_else(|| crate::continue_on::NO_CONVERSATION_YET.to_string())?;
    let from = match live {
        Some(l) => l.account.clone(),
        None => builder.account.clone(),
    };
    Ok(ContinueRequest {
        workspace_id: card.workspace_id.clone(),
        cwd,
        pty_id: live.map(|l| l.pty_id.clone()),
        conversation_id: Some(conversation),
        from: account_of(from.as_deref()),
        to: to.map(str::to_string),
        record: false,
    })
}

/// What only a card does at a move: write its card, tell the window, start
/// its new Builder. [`CardSteps`] in the app, a recorder in the tests.
pub(crate) trait Steps {
    /// The move ended the card's session `old_pty` and stops: the card is
    /// written as a session that ended on its old account (Resume works).
    fn ended_here(&self, old_pty: &str);
    /// The old session is gone; the new one is being opened (S13).
    fn opening(&self);
    /// `builder::resume_with` on the target. `Ok`: the new PTY.
    fn resume_on(&self, to: &ContinueTo) -> Result<String, NotResumed>;
}

/// Why the new Builder didn't start.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum NotResumed {
    /// The card's own refusal of a resume (a drain under way, the card put
    /// back in To do, …), in the words the card already says it with.
    Refused(String),
    /// The spawn failed: S18.
    DidNotOpen(String),
}

/// Writes the card as a session that ended on its old account when it is
/// dropped, unless the move went through ([`Self::done`]). Armed once the
/// old session may be gone, so every way out after that — an early return,
/// a panic — leaves no card "running" on a dead session.
struct EndedHere<'a> {
    steps: &'a dyn Steps,
    old_pty: Option<&'a str>,
}

impl EndedHere<'_> {
    fn done(mut self) {
        self.old_pty = None;
    }
}

impl Drop for EndedHere<'_> {
    fn drop(&mut self) {
        if let Some(old) = self.old_pty {
            self.steps.ended_here(old);
        }
    }
}

/// Steps 2 and 3 (see the module's notes). `Err`: refused before anything
/// changed (the words). `Ok`: the move started, and how it went.
pub(crate) fn run(world: &dyn World, steps: &dyn Steps, req: &ContinueRequest) -> Result<Continued, String> {
    let closed = crate::continue_on::close(world, req)?;
    // From here the old session may be gone: the card is written on every
    // way out but a move that went through.
    let guard = EndedHere { steps, old_pty: req.pty_id.as_deref() };
    let from = closed.from.clone();
    let failed = |words: String, retry: bool| Continued::Failed { words, from: from.clone(), retry };
    if let Some(words) = closed.stopped.clone() {
        return Ok(Continued::Stopped { words, from: from.clone() });
    }
    steps.opening();
    let link = ContinueRequest {
        pty_id: None,
        conversation_id: Some(closed.conversation_id.clone()),
        from: closed.from.clone(),
        ..req.clone()
    };
    if let Err(words) = crate::continue_on::link(world, &link) {
        return Ok(failed(words, false));
    }
    let to = ContinueTo { account: account_of(req.to.as_deref()), conversation_id: closed.conversation_id.clone() };
    match steps.resume_on(&to) {
        Ok(pty_id) => {
            guard.done();
            Ok(Continued::Moved { pty_id, conversation_id: closed.conversation_id })
        }
        // Its own words; trying again wouldn't change it.
        Err(NotResumed::Refused(words)) => Ok(failed(words, false)),
        Err(NotResumed::DidNotOpen(error)) => {
            log::warn!("continue on (card): the Builder didn't start on the target: {error}");
            Ok(failed(did_not_open(&world.name(to.account.as_deref())), true))
        }
    }
}

/// The conversation a live Claude process is in now, from Claude Code's own
/// per-process file in its account's folder (`<dir>/sessions/<pid>.json`;
/// read, never written). It follows a `/clear`. `None`: no such file.
pub(crate) fn current_conversation(claude_dir: &Path, pid: u32) -> Option<String> {
    let bytes = std::fs::read(claude_dir.join("sessions").join(format!("{pid}.json"))).ok()?;
    let v: serde_json::Value = serde_json::from_slice(&bytes).ok()?;
    v.get("sessionId").and_then(serde_json::Value::as_str).filter(|s| !s.is_empty()).map(str::to_string)
}

// ── The app's world ───────────────────────────────────────────────────

/// The tile's world (`continue_on::Real`), but the session is the card's
/// Builder: its conversation and account are the Builder's, the Builder
/// itself isn't "open elsewhere", and ending it marks the exit as the
/// move's own.
struct BuilderWorld<R: Runtime> {
    real: Real<R>,
    app: AppHandle<R>,
    card_id: String,
}

impl<R: Runtime> BuilderWorld<R> {
    fn builders(&self) -> Option<tauri::State<'_, BuilderRegistry>> {
        self.app.try_state::<BuilderRegistry>()
    }
}

impl<R: Runtime> World for BuilderWorld<R> {
    fn known(&self, account: Option<&str>) -> bool {
        self.real.known(account)
    }
    fn name(&self, account: Option<&str>) -> String {
        self.real.name(account)
    }
    fn signed_in(&self, account: Option<&str>) -> SignedIn {
        self.real.signed_in(account)
    }
    fn live_pid(&self, pty: &str) -> Option<u32> {
        self.real.live_pid(pty)
    }
    fn live_conversation(&self, pty: &str, pid: u32) -> Option<(Option<String>, Option<String>)> {
        let (own_pty, _, started_with, account) = self.builders()?.session_facts(&self.card_id)?;
        if own_pty != pty {
            return None;
        }
        let now_in = crate::terminal_sessions::CliHomes::real()
            .claude_for(account.as_deref())
            .and_then(|dir| current_conversation(&dir, pid));
        Some((now_in.or(started_with), account))
    }
    fn transcript_on(&self, account: Option<&str>, id: &str) -> bool {
        self.real.transcript_on(account, id)
    }
    fn open_elsewhere(&self, id: &str, cwd: &Path, except_pty: Option<&str>, except_pid: Option<u32>) -> bool {
        crate::terminal_sessions::live_tile_in(id, except_pty)
            || self.builders().is_some_and(|b| b.runs_conversation_except(id, &self.card_id))
            || crate::terminal_sessions::conversation_open_anywhere(id, cwd, except_pid)
    }
    fn key_state(&self, secondary: &str, key: &str) -> KeyState {
        self.real.key_state(secondary, key)
    }
    fn side_linked(&self, secondary: &str) -> bool {
        self.real.side_linked(secondary)
    }
    fn others_in_project(&self, secondary: &str, keys: &[String], except_pty: Option<&str>, except_pid: Option<u32>) -> usize {
        self.real.others_in_project(secondary, keys, except_pty, except_pid)
    }
    fn sessions_on(&self, secondary: &str, except_pty: Option<&str>, except_pid: Option<u32>) -> usize {
        self.real.sessions_on(secondary, except_pty, except_pid)
    }
    fn safety_copy(&self, workspace_id: &str, keys: &[String], secondary: &str) -> Result<(), String> {
        self.real.safety_copy(workspace_id, keys, secondary)
    }
    fn end(&self, pty: &str, from: Option<&str>) -> Ended {
        let Some(builders) = self.builders() else { return Ended::NotFound };
        // Marked first: its exit event may come before the wait returns.
        builders.mark_moving(pty);
        let ended = self.real.end(pty, from);
        match ended {
            Ended::StillRunning => builders.unmark_moving(pty),
            Ended::Gone | Ended::NotFound => builders.forget_if(&self.card_id, pty),
        }
        ended
    }
    fn link(&self, secondary: &str, keys: &[String], still_free: &dyn Fn() -> bool) -> Result<bool, (LinkPart, ShareError)> {
        self.real.link(secondary, keys, still_free)
    }
    fn bring_home(&self, secondary: &str, keys: &[String], id: &str) -> Result<(), ShareError> {
        self.real.bring_home(secondary, keys, id)
    }
    fn link_alone(&self, secondary: &str, keys: &[String], id: &str) -> Result<(), ShareError> {
        self.real.link_alone(secondary, keys, id)
    }
}

/// The card's own steps in the app.
struct CardSteps {
    app: AppHandle,
    workspace_id: String,
    card_id: String,
}

impl Steps for CardSteps {
    fn ended_here(&self, old_pty: &str) {
        let written = self.app.state::<KanbanStore>().with_card(&self.workspace_id, &self.card_id, |c| {
            crate::builder::apply_session_ended(c, old_pty, false);
            Ok(())
        });
        if let Err(error) = written {
            log::warn!("continue on (card): writing the ended session: {error}");
        }
        crate::kanban::emit_kanban_changed(&self.app, &self.workspace_id);
        // As after any session of the card (`builder_session_ended`).
        crate::kept_copy::retry_after_session(&self.app, &self.workspace_id, &self.card_id);
        crate::pr_status::clean_up_after_session(&self.app, &self.workspace_id, &self.card_id);
    }

    fn opening(&self) {
        let _ = self.app.emit(
            OPENING_EVENT,
            serde_json::json!({ "workspaceId": self.workspace_id, "cardId": self.card_id }),
        );
    }

    fn resume_on(&self, to: &ContinueTo) -> Result<String, NotResumed> {
        let app = &self.app;
        // As `builder_resume`: a card lifecycle event, under the same lock,
        // with the same admission, refused in its own words.
        let _start = crate::commands::CARD_START_LOCK.lock().unwrap_or_else(|p| p.into_inner());
        admitted(app, &self.workspace_id, &self.card_id).map_err(NotResumed::Refused)?;
        let workspace_cwd = workspace_cwd(app, &self.workspace_id).map_err(NotResumed::DidNotOpen)?;
        let onboarding = app.state::<crate::settings::SettingsStore>().snapshot().onboarding.clone();
        crate::builder::resume_with(
            app.clone(),
            &app.state::<BuilderRegistry>(),
            &app.state::<PtyRegistry>(),
            &app.state::<KanbanStore>(),
            &self.workspace_id,
            &workspace_cwd,
            &self.card_id,
            onboarding.first_card.as_ref(),
            onboarding.tutorial.as_ref(),
            Some(to),
        )
        .map(|started| started.pty_id)
        .map_err(NotResumed::DidNotOpen)
    }
}

/// What a resume of the card asks before it spawns (`builder_resume`'s
/// drain guard and admission): asked before the old session is ended too,
/// so a move that would be refused ends nothing.
fn admitted(app: &AppHandle, workspace_id: &str, card_id: &str) -> Result<(), String> {
    crate::drain::guard_dispatch(&app.state::<crate::drain::DrainCoordinator>(), "builder")?;
    crate::commands::resume_admission(&app.state::<KanbanStore>(), workspace_id, card_id)
}

fn workspace_cwd(app: &AppHandle, workspace_id: &str) -> Result<String, String> {
    app.state::<crate::workspace::WorkspaceStore>()
        .snapshot()
        .workspaces
        .into_iter()
        .find(|w| w.id == workspace_id)
        .map(|w| w.cwd)
        .ok_or_else(|| format!("workspace '{workspace_id}' not found"))
}

/// The card and its live Builder, read now. A session whose PTY already
/// exited counts as none.
fn read_card(app: &AppHandle, req: &BuilderContinueRequest) -> Result<(KanbanCard, Option<LiveBuilder>), String> {
    let card = app.state::<KanbanStore>().get_card(&req.workspace_id, &req.card_id)?;
    let pty = app.state::<PtyRegistry>();
    let live = app
        .state::<BuilderRegistry>()
        .session_facts(&req.card_id)
        .filter(|(pty_id, ..)| !pty.exited(pty_id))
        .map(|(pty_id, vendor, conversation_id, account)| LiveBuilder { pty_id, vendor, conversation_id, account });
    Ok((card, live))
}

fn world(app: &AppHandle, req: &BuilderContinueRequest) -> BuilderWorld<tauri::Wry> {
    BuilderWorld { real: Real::new(app, &req.workspace_id), app: app.clone(), card_id: req.card_id.clone() }
}

/// Step 1: whether the press may go on, and whether it is the first time
/// (S5–S8). `Err` holds the words to show; nothing changed.
#[tauri::command]
pub async fn builder_continue_on_check(app: AppHandle, request: BuilderContinueRequest) -> Result<Checked, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (card, live) = read_card(&app, &request)?;
        let req = request_for(&card, live.as_ref(), request.to.as_deref())?;
        crate::continue_on::check(&world(&app, &request), &req)
    })
    .await
    .map_err(|e| {
        log::warn!("continue on (card): the check didn't finish: {e}");
        String::new()
    })?
}

/// Before a way back resumes the card's Builder on account `to` (the one
/// the card is on): nothing else has the conversation open (S15), and
/// whether that account's folder reaches it; when not, the window offers
/// the primary (as the tile's `continue_on_resume_check`).
#[tauri::command]
pub async fn builder_continue_on_resume_check(
    app: AppHandle,
    request: BuilderContinueRequest,
) -> Result<crate::continue_on::Resumable, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (card, live) = read_card(&app, &request)?;
        let req = request_for(&card, live.as_ref(), request.to.as_deref())?;
        crate::continue_on::resume_check(&world(&app, &request), &req)
    })
    .await
    .map_err(|e| {
        log::warn!("continue on (card): the resume check didn't finish: {e}");
        String::new()
    })?
}

/// Steps 2 and 3: the checks again, the safety copy, the Builder ended and
/// waited for, the links, the Builder resumed on the target. `Err`: refused,
/// nothing changed (S3, S4, S15, S16, S17, S44).
#[tauri::command]
pub async fn builder_continue_on(app: AppHandle, request: BuilderContinueRequest) -> Result<Continued, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (card, live) = read_card(&app, &request)?;
        let req = request_for(&card, live.as_ref(), request.to.as_deref())?;
        admitted(&app, &request.workspace_id, &request.card_id)?;
        let steps = CardSteps { app: app.clone(), workspace_id: request.workspace_id.clone(), card_id: request.card_id.clone() };
        run(&world(&app, &request), &steps, &req)
    })
    .await
    .map_err(|e| {
        log::warn!("continue on (card): the move didn't finish: {e}");
        String::new()
    })?
}

#[cfg(test)]
#[path = "builder_continue_on_tests.rs"]
mod tests;
