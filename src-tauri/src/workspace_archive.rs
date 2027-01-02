//! Archive a project: it leaves every list, count and alert, and does nothing
//! by itself until the person brings it back, as it was. Not Remove
//! (`commands::workspace_delete`), which forgets its board and its chats: here
//! the folder, the conversations, the cards and the copies stay where they are.
//!
//! What a project does by itself (reading its pull requests, a Sync, Next
//! improvement, the trash of its copies) goes through the open projects
//! ([`WorkspaceStore::snapshot`]), where an archived one isn't, and no session
//! can start in it (`coordination`, [`is_archived`]). What was already on its
//! way asks again right before it acts: a merge (`pr_merge::merge_when_due`),
//! a ship or a push (`ship::ShipRegistry::hold`), the fixes of a pull
//! request's checks (`card_pr_auto_fix_begin`).
//!
//! Its open chats are paused as at a quit: the window says so first where one
//! is at work. What can't be paused and gone on with later holds the archive
//! back ([`held`]): a check, a review, a run, a release on its way.
use crate::coordination::{CoordinationRegistry, ExecutionKind};
use crate::kanban::KanbanStore;
use crate::pty::PtyRegistry;
use crate::workspace::{Workspace, WorkspaceStore, WorkspacesFile};
use serde::Serialize;
use std::collections::HashSet;
use tauri::{AppHandle, Manager};

/// What a start in an archived project is answered.
pub(crate) const ARCHIVED: &str = "This project is archived. Bring it back first.";

static AT_REST: parking_lot::RwLock<Option<HashSet<String>>> = parking_lot::RwLock::new(None);

/// Archived, or being archived now.
pub(crate) fn is_archived(workspace_id: &str) -> bool {
    AT_REST.read().as_ref().is_some_and(|its| its.contains(workspace_id))
}
/// Refuses what would change or send something of an archived project.
pub(crate) fn must_be_open(workspace_id: &str) -> Result<(), String> {
    if is_archived(workspace_id) { Err(ARCHIVED.into()) } else { Ok(()) }
}
pub(crate) fn rest(workspace_id: &str, on: bool) {
    let mut its = AT_REST.write();
    let its = its.get_or_insert_default();
    if on {
        its.insert(workspace_id.to_string());
    } else {
        its.remove(workspace_id);
    }
}
pub(crate) fn at_launch(file: &WorkspacesFile) {
    file.workspaces.iter().filter(|w| w.archived_at.is_some()).for_each(|w| rest(&w.id, true));
}

/// A session running in the project, as the window names it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenChat {
    pub pty_id: String,
    /// A card's Builder: its key (`builder::BuilderSession::card_id`).
    pub builder: Option<String>,
}

/// What archiving the project now would stop, or why it can't be.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Look {
    /// Why not now: a whole sentence.
    pub held: Option<String>,
    /// Its chats in a terminal. Whether one is at work is on its screen,
    /// which the window reads.
    pub chats: Vec<OpenChat>,
    /// Conversations about a card that answer now.
    pub answering: usize,
    /// Terminals running a command, or where that can't be told.
    pub terminals: usize,
    /// All its terminals, at rest too: they close.
    pub shells: usize,
    /// A team, or a line of cards, goes on by itself.
    pub team: bool,
    /// Pull requests Plyloft merges once their checks pass.
    pub merges: usize,
}

/// What can't be paused, in the words the person reads.
fn holds(kind: ExecutionKind) -> Option<&'static str> {
    match kind {
        ExecutionKind::ShellTile | ExecutionKind::ProviderTile | ExecutionKind::Intake | ExecutionKind::Setup | ExecutionKind::Internal => None,
        ExecutionKind::VerifyCollector => Some(CHECKS),
        ExecutionKind::Reviewer | ExecutionKind::ReviewerProbe => Some("A review is running."),
        ExecutionKind::DiscussionAnalysis | ExecutionKind::DiscussionCrossReview | ExecutionKind::DiscussionSynthesis | ExecutionKind::SwarmRole => {
            Some("Several AIs are working together on a card.")
        }
        ExecutionKind::AgentRepl | ExecutionKind::AgentOneshot => Some("An agent is running."),
        ExecutionKind::MemorySuggester => Some("Plyloft is noting what a shipped card taught."),
    }
}
const CHECKS: &str = "A card’s checks are running.";

/// The kind and the terminal of what runs in the project.
fn running(coordination: &CoordinationRegistry, workspace_id: &str) -> Vec<(ExecutionKind, Option<String>)> {
    coordination.with_sessions(|all| {
        all.iter()
            .filter(|s| s.status.is_active() && s.project.project().is_some_and(|p| p.workspace_id == workspace_id))
            .map(|s| (s.execution_kind, s.pty_id.clone()))
            .collect()
    })
}

/// Why the project can't be archived now.
fn held(app: &AppHandle, workspace_id: &str) -> Option<String> {
    if app.state::<crate::ship::ShipRegistry>().is_held_for(workspace_id) {
        return Some("A card is being shipped.".into());
    }
    let configs = app.state::<crate::project_config::ProjectConfigStore>();
    match crate::ship::live_record(&configs.workspace_dir(workspace_id), &app.state::<KanbanStore>(), workspace_id) {
        Ok(None) => {}
        Ok(Some(record)) => return Some(format!("{} isn’t published yet. Publish it, or dismiss it, from its card.", record.tag)),
        Err(_) => return Some("Plyloft couldn’t read whether a release is on its way.".into()),
    }
    if app.state::<crate::verify::VerifyRegistry>().any_in(workspace_id) {
        return Some(CHECKS.into());
    }
    if app.state::<crate::plan_exchange::PlanExchanges>().any_in(workspace_id) {
        return Some("Two AIs are planning a card.".into());
    }
    if app.state::<crate::next_improvement::round::Rounds>().any_in(workspace_id) {
        return Some("Next improvement is looking for ideas.".into());
    }
    if app.state::<crate::swarms::SwarmRegistry>().active_in_workspace(workspace_id) {
        return Some("Several AIs are working together on a card.".into());
    }
    running(&app.state::<CoordinationRegistry>(), workspace_id).into_iter().find_map(|(kind, _)| holds(kind)).map(Into::into)
}

fn look(app: &AppHandle, workspace_id: &str) -> Look {
    let builders = app.state::<crate::builder::BuilderRegistry>().keys_in(workspace_id);
    let ptys = app.state::<PtyRegistry>();
    let mut out = Look {
        held: held(app, workspace_id),
        answering: app.state::<crate::chat::ChatRegistry>().answering_in(workspace_id),
        team: ptys.connect.going_on(workspace_id),
        ..Look::default()
    };
    out.answering += app.state::<crate::intake::IntakeRegistry>().list_active().iter().filter(|s| s.workspace_id == workspace_id).count();
    for (kind, pty) in running(&app.state::<CoordinationRegistry>(), workspace_id) {
        match (kind, pty) {
            (ExecutionKind::ProviderTile, Some(pty_id)) => {
                let builder = builders.iter().find(|(_, pty)| *pty == pty_id).map(|(key, _)| key.clone());
                out.chats.push(OpenChat { pty_id, builder });
            }
            (ExecutionKind::ShellTile, Some(pty)) => {
                out.shells += 1;
                out.terminals += usize::from(ptys.command_running(&pty).ok().flatten() != Some(false));
            }
            _ => {}
        }
    }
    if let Ok(cards) = app.state::<KanbanStore>().load(workspace_id) {
        out.merges = cards.iter().filter(|c| crate::pr_status::plyloft_merges_pending(c)).count();
    }
    out
}

/// Pauses what is open in the project, as a quit does with all of them.
fn put_down(app: &AppHandle, workspace_id: &str) {
    let ptys = app.state::<PtyRegistry>();
    let kanban = app.state::<KanbanStore>();
    let builders = app.state::<crate::builder::BuilderRegistry>();
    // Before any chat ends: closing one drops its links.
    ptys.connect.put_down(workspace_id);
    let config_dir = app.state::<WorkspaceStore>().config_dir.clone();
    let pids = running(&app.state::<CoordinationRegistry>(), workspace_id)
        .into_iter()
        .filter_map(|(_, pty)| pty.and_then(|id| ptys.process_id(&id).map(|pid| (id, pid))))
        .collect();
    match crate::terminal_sessions::put_down(&config_dir, workspace_id, pids, crate::terminal_sessions::CliHomes::real()) {
        Ok(paused) => log::info!("archive {workspace_id}: {paused} chat(s) paused"),
        Err(error) => log::warn!("archive {workspace_id}: the paused chats weren't saved: {error}"),
    }
    for (key, pty) in builders.keys_in(workspace_id) {
        // Its Resume goes on where it is now.
        crate::builder_conversation::follow(&builders, &ptys, &kanban, Some(&key));
        let closed = if crate::build_both::parse_lane_key(&key).is_some() {
            builders.end_session(&ptys, &key);
            crate::build_both::lane_session_ended(app, workspace_id, &key, &pty)
        } else {
            crate::builder::close(app.clone(), &builders, &ptys, &kanban, workspace_id, &key)
        };
        if let Err(error) = closed {
            log::warn!("archive {workspace_id}: {key} not marked as paused: {error}");
        }
    }
    app.state::<crate::chat::ChatRegistry>().close_in(workspace_id);
    let intakes = app.state::<crate::intake::IntakeRegistry>();
    for intake in intakes.list_active().iter().filter(|s| s.workspace_id == workspace_id) {
        intakes.end_session_with(&intake.card_id, |pty| {
            let _ = ptys.kill(pty);
        });
    }
    // Tiles and terminals; one that was starting has no terminal to end yet.
    for _ in 0..30 {
        let left = running(&app.state::<CoordinationRegistry>(), workspace_id);
        if left.is_empty() {
            return;
        }
        for pty in left.into_iter().filter_map(|(_, pty)| pty) {
            if let Err(error) = ptys.kill(&pty) {
                log::warn!("archive {workspace_id}: a session wasn't ended: {error}");
            }
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    log::warn!("archive {workspace_id}: something still runs in it");
}

/// `stop` is what ends the chats: after the project is saved as archived, so
/// one that can't be saved stops nothing.
fn archive_with(store: &WorkspaceStore, workspace_id: &str, now: i64, held: impl FnOnce() -> Option<String>, stop: impl FnOnce()) -> Result<(), String> {
    if !store.snapshot().workspaces.iter().any(|w| w.id == workspace_id) {
        return Err("This project isn’t open in Plyloft any more.".into());
    }
    // Nothing starts from here on, so what holds it now is all there is.
    rest(workspace_id, true);
    let saved = held().map_or(Ok(()), Err).and_then(|()| store.set_archived(workspace_id, Some(now)));
    if saved.is_err() {
        rest(workspace_id, false);
        return saved;
    }
    stop();
    Ok(())
}

pub(crate) fn bring_back(store: &WorkspaceStore, workspace_id: &str) -> Result<(), String> {
    store.set_archived(workspace_id, None)?;
    rest(workspace_id, false);
    Ok(())
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|error| format!("join archive: {error}"))
}

/// Read when the person presses Archive, before anything is stopped.
#[tauri::command]
pub async fn workspace_archive_look(app: AppHandle, id: String) -> Result<Look, String> {
    blocking(move || look(&app, &id)).await
}

/// The person's press, after the window said what it stops.
#[tauri::command]
pub async fn workspace_archive(app: AppHandle, id: String) -> Result<(), String> {
    blocking(move || {
        let now = chrono::Utc::now().timestamp_millis();
        archive_with(&app.state::<WorkspaceStore>(), &id, now, || held(&app, &id), || put_down(&app, &id))
    })
    .await?
}

#[tauri::command]
pub async fn workspace_bring_back(app: AppHandle, id: String) -> Result<(), String> {
    blocking(move || bring_back(&app.state::<WorkspaceStore>(), &id)).await?
}

#[tauri::command]
pub fn workspace_archived(store: tauri::State<'_, WorkspaceStore>) -> Vec<Workspace> {
    store.archived()
}

#[cfg(test)]
#[path = "workspace_archive_tests.rs"]
mod tests;
