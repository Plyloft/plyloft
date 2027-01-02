//! What Ship asks of a copy with other repositories in it: only about work
//! that would be left out.
use std::path::Path;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::submodules;
use crate::kanban::KanbanCard;

/// The window's mark (`backendMarks.ts`): which card *Ship anyway* is for.
pub(crate) const UNREAD_PREFIX: &str = "PLY_SUBMODULES_UNREAD_V1:";

/// What the card's ship says of its submodules: *Ship anyway*, on ones
/// Plyloft couldn't tell about, and the commits others may not get.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SubmodulesUnread {
    pub at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub by: Option<String>,
    /// The folders asked about.
    pub paths: Vec<String>,
    /// What was in each when it was asked: with anything else there, Ship
    /// asks again.
    pub states: Vec<String>,
    /// The ones on a commit none of their remotes is known to have.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub only_here: Vec<String>,
}

/// Before the card's commit leaves its copy, by any way of shipping it.
pub(crate) fn may_ship(card: &KanbanCard, copy: &Path) -> Result<(), String> {
    let found = submodules::look(copy)?;
    if let Some(why) = submodules::left_out(&found) {
        return Err(why);
    }
    if let Some(base) = card.worktree_base.as_ref() {
        if let Some(path) = submodules::unnamed(copy, &base.commit)? {
            return Err(format!(
                "{path} is a Git repository of its own that was committed in this copy, so others would get an empty folder. In the copy's terminal, run git rm --cached {path} and commit, or add it as a submodule. Then try again."
            ));
        }
    }
    let unsure = submodules::unsure(found);
    let said = card.submodules_unread.as_ref();
    let new: Vec<&str> = unsure.iter().filter(|one| !answered(said, one)).map(|(path, _)| path.as_str()).collect();
    if new.is_empty() {
        return Ok(());
    }
    let (named, has, left) = match new.len() {
        1 => (format!("submodule in {}", new[0]), "has", "If it has, they are left out."),
        _ => (format!("submodules in {}", new.join(", ")), "have", "If they have, those changes are left out."),
    };
    Err(format!(
        "{UNREAD_PREFIX}{}\nPlyloft couldn't tell whether the {named} {has} changes that aren't committed. {left}",
        serde_json::json!({ "workspace": card.workspace_id, "card": card.id, "asked": of(&unsure) })
    ))
}

/// Whether the answer was given for this submodule as it is now.
fn answered(said: Option<&SubmodulesUnread>, one: &(String, String)) -> bool {
    said.is_some_and(|said| said.paths.iter().zip(&said.states).any(|(path, state)| (path, state) == (&one.0, &one.1)))
}

/// What a question is about, for its answer to name.
fn of(unsure: &[(String, String)]) -> String {
    let mut all = Sha256::new();
    unsure.iter().for_each(|(path, state)| all.update(format!("{path}\0{state}\0")));
    format!("{:x}", all.finalize())
}

/// What the receipt and the pull request say (`submodulesUnread.ts` has the
/// same words).
pub(crate) fn lines(said: Option<&SubmodulesUnread>) -> Vec<String> {
    let Some(said) = said else { return Vec::new() };
    let mut lines = Vec::new();
    let all = |paths: &[String]| format!("submodule{} in {}", if paths.len() == 1 { "" } else { "s" }, paths.join(", "));
    if !said.paths.is_empty() {
        lines.push(format!("Shipped without knowing whether the {} had changes not committed.", all(&said.paths)));
    }
    match said.only_here.len() {
        0 => {}
        1 => lines.push(format!("The {} is on a commit that may not have been pushed. Until it is, others can't get it.", all(&said.only_here))),
        _ => lines.push(format!("The {} are on commits that may not have been pushed. Until they are, others can't get them.", all(&said.only_here))),
    }
    lines
}

/// What is true of the copy as it ships: the answers that still count, and
/// the commits this card brought that others may not get.
pub(crate) fn as_shipped(card: &KanbanCard, copy: &Path) -> Option<SubmodulesUnread> {
    let before = card.submodules_unread.as_ref();
    let Ok(found) = submodules::look(copy) else { return before.cloned() };
    let only_here = submodules::brought(copy, card.worktree_base.as_ref().map(|base| base.commit.as_str()), &found);
    let (paths, states): (Vec<_>, Vec<_>) = submodules::unsure(found).into_iter().filter(|one| answered(before, one)).unzip();
    if paths.is_empty() && only_here.is_empty() {
        return None;
    }
    let by = before.filter(|_| !paths.is_empty());
    let at = by.map_or_else(|| chrono::Utc::now().timestamp_millis(), |said| said.at);
    Some(SubmodulesUnread { at, by: by.and_then(|said| said.by.clone()), paths, states, only_here })
}

/// [`as_shipped`], kept on the card for its receipt: once Ship may go on. A
/// board that can't be written doesn't hold the ship back.
pub(crate) fn note(kanban: &crate::kanban::KanbanStore, card: &KanbanCard, copy: &Path) -> Vec<String> {
    let said = as_shipped(card, copy);
    let lines = lines(said.as_ref());
    if said != card.submodules_unread {
        let kept = kanban.with_card(&card.workspace_id, &card.id, |c| {
            c.submodules_unread = said;
            Ok(())
        });
        if let Err(e) = kept {
            log::warn!("ship: what {} says of its submodules wasn't kept: {e}", card.id);
        }
    }
    lines
}

/// The answer to the question that carried `asked`; `None` when what is
/// there isn't what was asked about any more.
fn answer(copy: &Path, asked: &str, by: Option<String>) -> Result<Option<SubmodulesUnread>, String> {
    let unsure = submodules::unsure(submodules::look(copy)?);
    if of(&unsure) != asked {
        return Ok(None);
    }
    let (paths, states) = unsure.into_iter().unzip();
    Ok(Some(SubmodulesUnread { at: chrono::Utc::now().timestamp_millis(), by, paths, states, only_here: Vec::new() }))
}

#[cfg(test)]
pub(super) fn answer_for_test(copy: &Path, asked: &str) -> Option<SubmodulesUnread> {
    answer(copy, asked, None).unwrap()
}

/// *Ship anyway*: the person's answer, kept on the card.
#[tauri::command]
pub async fn card_submodules_ship_anyway(app: tauri::AppHandle, workspace_id: String, card_id: String, asked: String) -> Result<(), String> {
    use tauri::Manager;
    let by = app.state::<crate::settings::SettingsStore>().snapshot().identity.user_email;
    tauri::async_runtime::spawn_blocking(move || {
        let kanban = app.state::<crate::kanban::KanbanStore>();
        let card = kanban.get_card(&workspace_id, &card_id)?;
        let copy = card.worktree_path.as_deref().ok_or("This card has no copy of the repository.")?;
        // Ship asks again about what changed meanwhile.
        let Some(said) = answer(Path::new(copy), &asked, by)? else { return Ok(()) };
        kanban.with_card(&workspace_id, &card_id, |c| {
            c.submodules_unread = Some(said);
            Ok(())
        })?;
        crate::kanban::emit_kanban_changed(&app, &workspace_id);
        Ok(())
    })
    .await
    .map_err(|e| format!("Plyloft couldn't keep your answer: {e}"))?
}
