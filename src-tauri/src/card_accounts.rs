//! The Claude account chosen for one card's Builder or Reviewer.
//!
//! Chosen beside the model, for that card only and on this computer only:
//! never written to the card's issue, its pull request or the shared setup.
//! With none chosen, both start where new chats start, as before. A chosen
//! account that was removed, or isn't signed in, stops what it was chosen
//! for: another one is never put in its place.

use crate::ai_accounts;
use crate::coordination::Provider;
use crate::kanban::{KanbanCard, KanbanStore};
use crate::settings::{AgentRole, ClaudeAccountsSettings};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime};

/// One AI's accounts, by role: an `ai_accounts` id, or `main`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RoleAccounts {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub builder: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub challenger: Option<String>,
}

/// `KanbanCard::accounts`. By AI, because the accounts are an AI's own: a
/// card reviewed by Codex keeps what was chosen for a Claude reviewer.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CardAccounts {
    #[serde(skip_serializing_if = "RoleAccounts::is_blank")]
    pub claude: RoleAccounts,
    #[serde(skip_serializing_if = "RoleAccounts::is_blank")]
    pub codex: RoleAccounts,
}

impl RoleAccounts {
    fn is_blank(&self) -> bool {
        *self == RoleAccounts::default()
    }
}

impl CardAccounts {
    /// The one chosen, or `None`: where new chats start.
    pub fn get(&self, vendor: &str, role: AgentRole) -> Option<&str> {
        let row = if vendor == "codex" { &self.codex } else { &self.claude };
        match role {
            AgentRole::Builder => row.builder.as_deref(),
            AgentRole::Challenger => row.challenger.as_deref(),
        }
    }

    /// `accounts` with one choice changed; `None` when nothing is chosen.
    pub fn with(accounts: Option<CardAccounts>, vendor: &str, role: AgentRole, account: Option<String>) -> Option<CardAccounts> {
        let mut all = accounts.unwrap_or_default();
        let row = if vendor == "codex" { &mut all.codex } else { &mut all.claude };
        match role {
            AgentRole::Builder => row.builder = account,
            AgentRole::Challenger => row.challenger = account,
        }
        (all != CardAccounts::default()).then_some(all)
    }
}

/// The account this card asks for, or `None`.
pub fn wanted<'a>(card: &'a KanbanCard, vendor: &str, role: AgentRole) -> Option<&'a str> {
    card.accounts.as_ref()?.get(vendor, role)
}

/// A choice the window sends: only a listed account of an AI that can have
/// several here.
pub(crate) fn acceptable_in(accounts: &ClaudeAccountsSettings, vendor: &str, account: Option<&str>) -> Result<(), String> {
    match (vendor, account) {
        ("claude" | "codex", None) => Ok(()),
        ("claude", Some(_)) => ai_accounts::chosen_in(accounts, account).map(|_| ()),
        ("codex", Some(_)) => Err("Codex has one account in Plyloft.".into()),
        _ => Err(format!("Plyloft doesn't know the AI '{vendor}'.")),
    }
}

/// The reason kept with the review. A pull request's text can quote it, so
/// it never names the account.
pub const REVIEW_STOP_REASON: &str = "The Reviewer's account wasn't ready.";

/// Where `role` starts for this card (none: a card that is gone, or no card):
/// `Ok(None)` is Main. `current` is asked only when nothing was chosen.
pub(crate) fn for_role_in(
    card: Option<&KanbanCard>,
    provider: Provider,
    role: AgentRole,
    current: impl FnOnce() -> Option<String>,
    ready: impl FnOnce(&str) -> Result<Option<String>, String>,
) -> Result<Option<String>, String> {
    if provider != Provider::Claude {
        return Ok(None);
    }
    match card.and_then(|card| wanted(card, "claude", role)) {
        None => Ok(current()),
        Some(id) => ready(id),
    }
}

/// [`for_role_in`] from the app's settings.
fn for_role<R: Runtime>(app: &AppHandle<R>, card: Option<&KanbanCard>, provider: Provider, role: AgentRole) -> Result<Option<String>, String> {
    let who = match role {
        AgentRole::Builder => "the Builder",
        AgentRole::Challenger => "the Reviewer",
    };
    for_role_in(
        card,
        provider,
        role,
        || ai_accounts::for_new_session(app, provider),
        |id| ai_accounts::ready(app, Some(id), who),
    )
}

/// Where the Reviewer of this card starts, decided once for a whole review.
pub fn for_review<R: Runtime>(app: &AppHandle<R>, card: &KanbanCard, provider: Provider) -> Result<Option<String>, String> {
    for_role(app, Some(card), provider, AgentRole::Challenger)
}

/// Where a session that works for a card in the place of `role` starts: its
/// planning, its chat, its plan with two AIs, an agent, a Claude check. They
/// have no choice of their own: they follow the card's, as their model does.
pub fn for_session<R: Runtime>(
    app: &AppHandle<R>,
    workspace_id: &str,
    card_id: Option<&str>,
    provider: Provider,
    role: AgentRole,
) -> Result<Option<String>, String> {
    for_role(app, card_of(app, workspace_id, card_id)?.as_ref(), provider, role)
}

fn card_of<R: Runtime>(app: &AppHandle<R>, workspace_id: &str, card_id: Option<&str>) -> Result<Option<KanbanCard>, String> {
    match (card_id.filter(|id| !id.is_empty()), app.try_state::<KanbanStore>()) {
        (Some(id), Some(board)) => card_in(&board, workspace_id, id),
        _ => Ok(None),
    }
}

const CARD_NOT_READ: &str = "Plyloft couldn't read this card, so it doesn't know which account was chosen. Nothing was started.";

/// `None`: the board has no such card (a Next improvement round's id isn't
/// one). A board that can't be read says so: what was chosen on the card isn't
/// known, and nothing starts on another account instead.
pub(crate) fn card_in(board: &KanbanStore, workspace_id: &str, card_id: &str) -> Result<Option<KanbanCard>, String> {
    let cards = board.load_whole(workspace_id).map_err(|_| CARD_NOT_READ.to_string())?;
    Ok(cards.into_iter().find(|c| c.id == card_id))
}

/// The account Claude's step in the checks asks for by name: the one the
/// card's Claude Builder is on, which may no longer be the one chosen
/// (Continue on, Start fresh, a build picked of two); without one, the card's
/// choice. `None`: where new sessions start.
pub(crate) fn checks_ask_for(card: &KanbanCard) -> Option<&str> {
    match card.builder.as_ref().filter(|b| b.vendor == "claude") {
        Some(builder) => Some(builder.account.as_deref().unwrap_or(ai_accounts::MAIN_ID)),
        None => wanted(card, "claude", AgentRole::Builder),
    }
}

/// Where Claude's step in the checks runs ([`checks_ask_for`]).
pub fn for_checks<R: Runtime>(app: &AppHandle<R>, workspace_id: &str, card_id: &str) -> Result<Option<String>, String> {
    let card = card_of(app, workspace_id, Some(card_id))?;
    match card.as_ref().and_then(checks_ask_for) {
        None => Ok(ai_accounts::for_new_session(app, Provider::Claude)),
        Some(id) => ai_accounts::ready(app, Some(id), "the Builder"),
    }
}

/// What a review keeps of `account` ([`for_review`]'s answer): `main` by
/// name, so it is told apart from a review that says nothing. A review by
/// Codex says nothing.
pub(crate) fn kept(provider: Provider, account: Option<&str>) -> Option<String> {
    (provider == Provider::Claude).then(|| account.unwrap_or(ai_accounts::MAIN_ID).to_string())
}

/// Whether `provider` can review, proved on the account its review will run
/// on. An account that can't be used is not Claude being unable to review:
/// the review then stops and says so, and doesn't go to the other AI.
pub(crate) fn can_review(
    provider: Provider,
    claude: &Result<Option<String>, String>,
    prove: impl FnOnce(Provider, Option<&str>) -> Result<(), String>,
) -> Result<(), String> {
    match (provider, claude) {
        (Provider::Claude, Err(_)) => Ok(()),
        (Provider::Claude, Ok(account)) => prove(provider, account.as_deref()),
        _ => prove(provider, None),
    }
}

/// Whether the Claude account chosen for this card's reviews waits for the
/// person to trust Plyloft's review folder, so that `fallback` must not
/// review in its place.
pub(crate) fn waits_for_trust(
    card: &KanbanCard,
    fallback: &str,
    claude: &Result<Option<String>, String>,
    trusted: impl FnOnce(Option<&str>) -> Option<bool>,
) -> bool {
    fallback != "claude"
        && wanted(card, "claude", AgentRole::Challenger).is_some()
        && claude.as_ref().is_ok_and(|account| trusted(account.as_deref()) == Some(false))
}

/// What a Builder's start asks for: the account named by the press (Start
/// fresh on), else the card's, which must be ready, else `None` (where new
/// chats start). Read before the card moves.
pub(crate) fn for_builder_start_in(
    card: &KanbanCard,
    vendor: &str,
    named: Option<String>,
    listed: impl FnOnce(&str) -> Result<(), String>,
    ready: impl FnOnce(&str) -> Result<(), String>,
) -> Result<Option<String>, String> {
    if vendor != "claude" {
        return Ok(None);
    }
    if let Some(id) = named {
        listed(&id)?;
        return Ok(Some(id));
    }
    match wanted(card, vendor, AgentRole::Builder) {
        None => Ok(None),
        Some(id) => ready(id).map(|_| Some(id.to_string())),
    }
}

/// [`for_builder_start_in`] from the app's settings and the board.
pub fn for_builder_start<R: Runtime>(
    app: &AppHandle<R>,
    workspace_id: &str,
    card_id: &str,
    vendor: &str,
    named: Option<String>,
) -> Result<Option<String>, String> {
    let card = app.state::<crate::kanban::KanbanStore>().get_card(workspace_id, card_id)?;
    for_builder_start_in(
        &card,
        vendor,
        named,
        |id| ai_accounts::chosen(app, Some(id)).map(|_| ()),
        |id| ai_accounts::ready(app, Some(id), "the Builder").map(|_| ()),
    )
}

#[cfg(test)]
#[path = "card_accounts_tests.rs"]
mod tests;
