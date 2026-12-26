//! 1.186.0: the checks' result the card's Builder has not heard yet.
//!
//! It used to be typed into the session by the card's own page, on the
//! running → ended change it happened to watch: with the card closed the
//! Builder never heard how its work went. As for a review's verdict
//! (`BuilderState::undelivered_verdict`, GH #135), the card records it as
//! unsent in the same write as the result; the window delivers it once
//! (`src/store/checksDelivery.ts`) and says so here. The key is the run's id:
//! the delivery of an older run never clears a newer one's.
//!
//! What is sent is read from the card's own history (`VerifyEntry`), never
//! kept twice. A newer run, newer work, a ship, a card moved back and a new
//! session all drop it. After a restart the card shows it and asks.

use crate::kanban::{BuilderState, KanbanCard, KanbanStore, ShipStatus, VerifyEntry, VerifyStatus};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

/// Which run's result the Builder is still owed.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct UndeliveredChecks {
    /// `VerifyEntry::verify_run_id`.
    pub verify_run_id: String,
    /// When the run ended.
    pub at: i64,
    /// Plyloft had started to type it: the Builder may have it. Written
    /// before the first key, so a crash, or a delivery that couldn't be
    /// recorded, never reads as "not heard".
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub tried: bool,
}

/// `entry` just ended as the card's last run. Owed only to a session that is
/// open: a closed one hears of it from the person (the card's own buttons),
/// and a card that has shipped owes its Builder nothing.
pub(crate) fn record(card: &mut KanbanCard, entry: &VerifyEntry) {
    let shipped = card.ship_status == ShipStatus::Shipped;
    let Some(b) = card.builder.as_mut() else { return };
    let said = matches!(entry.status, VerifyStatus::Passed | VerifyStatus::Failed);
    b.undelivered_checks = (said && !shipped && b.pty_id.is_some())
        .then(|| UndeliveredChecks { verify_run_id: entry.verify_run_id.clone(), at: entry.ended_at, tried: false });
}

/// Newer checks were asked for, or the work moved on: the old result is
/// nobody's news.
pub(crate) fn forget(card: &mut KanbanCard) {
    if let Some(b) = card.builder.as_mut() {
        b.undelivered_checks = None;
    }
}

/// True when the card owed exactly this run's result and owes it no longer.
fn clear(b: &mut BuilderState, verify_run_id: &str) -> bool {
    if b.undelivered_checks.as_ref().is_none_or(|u| u.verify_run_id != verify_run_id) {
        return false;
    }
    b.undelivered_checks = None;
    true
}

/// Its first key is about to go in (`on`), or its screen refused it.
fn note_typing(b: &mut BuilderState, verify_run_id: &str, on: bool) -> bool {
    let Some(owed) = b.undelivered_checks.as_mut().filter(|u| u.verify_run_id == verify_run_id) else { return false };
    std::mem::replace(&mut owed.tried, on) != on
}

/// The same for the review settled at `at` (1.187.0).
fn note_verdict_typing(b: &mut BuilderState, at: i64, on: bool) -> bool {
    let Some(owed) = b.undelivered_verdict.as_mut().filter(|v| v.at == at) else { return false };
    std::mem::replace(&mut owed.tried, on) != on
}

/// Remember, or take back, that the person copied the review settled at `at`
/// to send it themselves, so a restart doesn't send it too.
fn note_copied(b: &mut BuilderState, at: i64, copied: bool) -> bool {
    let next = if copied {
        Some(at)
    } else if b.copied_verdict == Some(at) {
        None
    } else {
        b.copied_verdict
    };
    let changed = next != b.copied_verdict;
    b.copied_verdict = next;
    changed
}

/// All or nothing, like the verdict's: the cache never says the Builder has
/// what the board on disk still owes it. Does nothing twice.
fn write(
    kanban: &KanbanStore,
    workspace_id: &str,
    card_id: &str,
    change: impl FnOnce(&mut BuilderState) -> bool,
) -> Result<bool, String> {
    let mut changed = false;
    kanban.with_card_saved(workspace_id, card_id, |c| {
        changed = c.builder.as_mut().is_some_and(change);
        Ok(())
    })?;
    Ok(changed)
}

/// The Builder has that run's result, or the person discarded it.
#[tauri::command]
pub fn builder_checks_delivered(
    app: AppHandle,
    kanban: State<'_, KanbanStore>,
    workspace_id: String,
    card_id: String,
    verify_run_id: String,
) -> Result<(), String> {
    if write(&kanban, &workspace_id, &card_id, |b| clear(b, &verify_run_id))? {
        crate::kanban::emit_kanban_changed(&app, &workspace_id);
    }
    Ok(())
}

/// That run's result starts to go in, or nothing of it was typed. The window
/// knows already: the board isn't read again.
#[tauri::command]
pub fn builder_checks_typing(
    kanban: State<'_, KanbanStore>,
    workspace_id: String,
    card_id: String,
    verify_run_id: String,
    on: bool,
) -> Result<(), String> {
    write(&kanban, &workspace_id, &card_id, |b| note_typing(b, &verify_run_id, on)).map(|_| ())
}

/// The review settled at `at` starts to go in, or nothing of it was typed.
#[tauri::command]
pub fn builder_verdict_typing(
    kanban: State<'_, KanbanStore>,
    workspace_id: String,
    card_id: String,
    at: i64,
    on: bool,
) -> Result<(), String> {
    write(&kanban, &workspace_id, &card_id, |b| note_verdict_typing(b, at, on)).map(|_| ())
}

/// The person copied the Reviewer's findings to send them themselves, or
/// pressed Send after all (`copied: false`).
#[tauri::command]
pub fn builder_verdict_copied(
    app: AppHandle,
    kanban: State<'_, KanbanStore>,
    workspace_id: String,
    card_id: String,
    at: i64,
    copied: bool,
) -> Result<(), String> {
    if write(&kanban, &workspace_id, &card_id, |b| note_copied(b, at, copied))? {
        crate::kanban::emit_kanban_changed(&app, &workspace_id);
    }
    Ok(())
}

/// The person discarded the review settled at `at` (1.187.0). It stays owed
/// on the card, so nothing says the Builder has it; it is never sent by itself.
#[tauri::command]
pub fn builder_verdict_discarded(
    app: AppHandle,
    kanban: State<'_, KanbanStore>,
    workspace_id: String,
    card_id: String,
    at: i64,
) -> Result<(), String> {
    if write(&kanban, &workspace_id, &card_id, |b| b.discarded_verdict.replace(at) != Some(at))? {
        crate::kanban::emit_kanban_changed(&app, &workspace_id);
    }
    Ok(())
}

#[cfg(test)]
#[path = "undelivered_checks_tests.rs"]
mod tests;
