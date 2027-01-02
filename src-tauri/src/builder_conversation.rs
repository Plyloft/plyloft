//! Which conversation a live Claude Builder is in now.
//!
//! Claude can go on under a new conversation id: after a `/clear` or a
//! `/resume` typed inside it, or when it takes a conversation up on another
//! account (Continue on). Terminals follow it from Claude Code's own
//! per-process file (`terminal_sessions::claude_current_session`). A Builder
//! kept the id it was started with: a later Resume then opened the old
//! conversation, without what was done since, and a usage limit in the new
//! one wasn't seen. This reads the same file, on the account the session
//! runs on, and saves the id on the card before the session is forgotten.
//!
//! A build of Build with both is a Builder too (its key names the build):
//! what it is in now becomes the card's when that build is picked.
//!
//! Read while the window asks what stops each session
//! (`builder_session_blocks`), when a session is closed on purpose and when
//! Plyloft quits. A conversation Claude hasn't written yet is not followed:
//! it could not be resumed.

use std::path::Path;

use crate::builder::{BuilderRegistry, LiveClaude};
use crate::kanban::{KanbanCard, KanbanStore};
use crate::pty::PtyRegistry;
use crate::terminal_sessions::{claude_current_session, CliHomes};

/// How often a running session is looked at (on Windows a look can list the
/// computer's processes).
pub(crate) const LOOK_EVERY: std::time::Duration = std::time::Duration::from_secs(10);

/// How long a quit waits for the last look.
pub(crate) const QUIT_BUDGET: std::time::Duration = std::time::Duration::from_secs(2);

/// Where `live`'s conversation is saved on its card, and the folder it runs
/// in: only while the card still records that very session.
fn saved_on<'a>(card: &'a mut KanbanCard, live: &LiveClaude) -> Option<(String, &'a mut Option<String>)> {
    if let Some((_, lane)) = crate::build_both::parse_lane_key(&live.key) {
        let lane = card.build_both.as_mut().filter(|bb| bb.undecided())?.lane_mut(lane)?;
        let same = lane.pty_id.as_deref() == Some(live.pty_id.as_str());
        return same.then(|| (lane.worktree_path.clone(), &mut lane.claude_session_id));
    }
    let folder = card.worktree_path.clone()?;
    let builder = card.builder.as_mut().filter(|b| b.pty_id.as_deref() == Some(live.pty_id.as_str()))?;
    Some((folder, &mut builder.claude_session_id))
}

fn card_of(key: &str) -> &str {
    crate::build_both::parse_lane_key(key).map_or(key, |(card, _)| card)
}

/// The conversation `live` is in now, when Claude says so and has written it.
pub(crate) fn now_in(homes: &CliHomes, live: &LiveClaude, pid: Option<u32>, folder: &str) -> Option<String> {
    let account = live.account.as_deref();
    let id = claude_current_session(homes, account, pid, Path::new(folder), Some(live.started))?;
    if live.conversation.as_deref() == Some(id.as_str()) {
        return Some(id);
    }
    crate::claude_session::find_transcript(&homes.claude_for(account)?, &id).map(|_| id)
}

/// Save the conversation of `sessions` where it changed: on the card first,
/// then on the running session. Returns the workspaces whose cards changed.
pub(crate) fn follow_in(
    registry: &BuilderRegistry,
    kanban: &KanbanStore,
    sessions: Vec<LiveClaude>,
    look: impl Fn(&LiveClaude, &str) -> Option<String>,
) -> Vec<String> {
    let mut changed = Vec::new();
    for live in sessions {
        let card_id = card_of(&live.key);
        let Ok(mut card) = kanban.get_card(&live.workspace_id, card_id) else { continue };
        let Some((folder, saved)) = saved_on(&mut card, &live) else { continue };
        let Some(id) = look(&live, &folder) else { continue };
        if saved.as_deref() != Some(id.as_str()) {
            let mut written = false;
            let result = kanban.with_card_unstamped(&live.workspace_id, card_id, |c| {
                if let Some((_, saved)) = saved_on(c, &live) {
                    *saved = Some(id.clone());
                    written = true;
                }
                Ok(())
            });
            if let Err(e) = result {
                log::warn!("builder {}: its conversation wasn't saved: {e}", live.key);
                continue;
            }
            if !written {
                continue;
            }
            if !changed.contains(&live.workspace_id) {
                changed.push(live.workspace_id.clone());
            }
        }
        if live.conversation.as_deref() != Some(id.as_str()) {
            registry.went_on_in(&live.key, &live.pty_id, &id);
        }
    }
    changed
}

/// Look at the session under `key` now, or (`None`) at each one not looked
/// at for [`LOOK_EVERY`].
pub(crate) fn follow(registry: &BuilderRegistry, pty: &PtyRegistry, kanban: &KanbanStore, key: Option<&str>) -> Vec<String> {
    let sessions = registry.live_claude(key, LOOK_EVERY);
    if sessions.is_empty() {
        return Vec::new();
    }
    let homes = CliHomes::real();
    follow_in(registry, kanban, sessions, |live, folder| now_in(&homes, live, pty.process_id(&live.pty_id), folder))
}

/// The last look before a quit ends every session. Never holds the quit
/// longer than [`QUIT_BUDGET`].
pub(crate) fn follow_at_quit(app: &tauri::AppHandle) {
    use tauri::Manager;
    let (done, wait) = std::sync::mpsc::channel();
    let app = app.clone();
    let started = std::thread::Builder::new().name("builder-conversations".into()).spawn(move || {
        if let (Some(registry), Some(pty), Some(kanban)) =
            (app.try_state::<BuilderRegistry>(), app.try_state::<PtyRegistry>(), app.try_state::<KanbanStore>())
        {
            for live in registry.live_claude(None, std::time::Duration::ZERO) {
                follow(&registry, &pty, &kanban, Some(&live.key));
            }
        }
        let _ = done.send(());
    });
    if started.is_ok() && wait.recv_timeout(QUIT_BUDGET).is_err() {
        log::warn!("exit: a Builder's conversation wasn't read in time");
    }
}

#[cfg(test)]
#[path = "builder_conversation_tests.rs"]
mod tests;
