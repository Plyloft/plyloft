//! What the chats of the saved links are called, when the person gave them no
//! name. An automatic title can hold a piece of a prompt, so it is never
//! saved with the links nor shown to another chat: the window asks for it
//! when it draws them, from the record Terminals and History name them by.
use super::Hub;
use crate::terminal_sessions::{recorded_title, ListedSession, SessionKind};
use std::collections::HashMap;
use std::hash::{BuildHasher, RandomState};
use std::path::Path;
use std::sync::OnceLock;

/// One chat of the offer, for this run only. The conversation's own ID stays
/// in the backend.
pub(super) fn key(provider: &str, conversation: &str) -> String {
    static RUN: OnceLock<RandomState> = OnceLock::new();
    format!("{:016x}", RUN.get_or_init(RandomState::new).hash_one((provider, conversation)))
}

impl Hub {
    fn unnamed(&self, ws: &str) -> Vec<(String, String)> {
        let rooms = self.0.lock();
        let offer = rooms.get(ws).and_then(|r| r.team.as_ref());
        offer.map_or(vec![], |o| o.unnamed())
    }

    fn titles(&self, ws: &str, record: impl FnOnce() -> Vec<ListedSession>) -> HashMap<String, String> {
        let chats = self.unnamed(ws);
        if chats.is_empty() {
            return HashMap::new();
        }
        let record = record();
        chats
            .into_iter()
            .filter_map(|(provider, id)| {
                let kind = if provider == "Codex" { SessionKind::Codex } else { SessionKind::Claude };
                Some((key(&provider, &id), recorded_title(&record, kind, &id)?.0))
            })
            .collect()
    }

    fn titles_in(&self, config: &Path, ws: &str) -> HashMap<String, String> {
        self.titles(ws, || crate::terminal_sessions::list(config, ws))
    }
}

/// Off the window's thread: it reads a file.
#[tauri::command(async)]
pub(crate) fn connect_team_titles(
    app: tauri::AppHandle,
    registry: tauri::State<'_, crate::pty::PtyRegistry>,
    workspace_id: String,
) -> Result<HashMap<String, String>, String> {
    use tauri::Manager;
    let config = app.path().app_config_dir().map_err(|e| format!("config dir: {e}"))?;
    Ok(registry.connect.titles_in(&config, &workspace_id))
}

#[cfg(test)]
mod checks;
