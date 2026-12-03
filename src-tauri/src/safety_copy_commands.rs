//! 1.180.0 (E4): the window's side of the safety copies (`safety_copies.rs`,
//! E2): Settings › Claude accounts › Safety copies… lists them and puts one
//! back, and Continue on (E5, E6) makes one before it moves anything.
//!
//! The copies' folder work blocks, so every command runs it on a blocking
//! thread (`spawn_blocking`), never on the window's.
//!
//! The words are the approved ones (STRINGS-1180 S44, S47, S50, S52). A Put
//! back whose undo also failed (`Error::PutBackPartial`) is S50: never
//! "Nothing was changed", and it names the copy that holds what was there.

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::safety_copies::{self, CopyOf, Error, SafetyCopy};

/// S44: no copy, so Continue on doesn't start.
pub const NOT_MADE: &str = "Plyloft couldn't make the safety copy, so nothing was moved.";
/// S47: Put back failed and nothing was changed.
pub const NOT_PUT_BACK: &str = "Plyloft couldn't put this safety copy back. Nothing was changed.";
/// S50: Put back failed and its undo too; `date` is the kept copy's.
pub fn put_back_partly(date: &str) -> String {
    format!("Plyloft put only part of this safety copy back. What was there before is kept in the safety copy of {date}.")
}

/// S52: Put back while sessions run on the primary in that project.
pub fn sessions_in_project(main: &str) -> String {
    format!("Close the sessions running on {main} in this project first.")
}

/// A copy's time as the sheet shows it (`claudeAccounts.ts::copyDate`), in
/// this computer's time zone: "3 Dec, 10:42", with the year when it isn't
/// this year's.
pub fn copy_date(made_at: &str, now: chrono::DateTime<chrono::Local>) -> String {
    use chrono::Datelike;
    let Ok(at) = chrono::DateTime::parse_from_rfc3339(made_at) else { return made_at.to_string() };
    let at = at.with_timezone(&chrono::Local);
    if at.year() == now.year() {
        at.format("%-d %b, %H:%M").to_string()
    } else {
        at.format("%-d %b %Y, %H:%M").to_string()
    }
}

/// What a Put back that worked gives back: the new copy that holds what it
/// replaced.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PutBackDone {
    pub kept: String,
}

/// The words for a Put back that didn't work. `kept_date` gives the date of
/// the copy a half-done Put back kept.
pub fn put_back_words(error: &Error, kept_date: impl Fn(&str) -> String) -> String {
    match error {
        Error::PutBackPartial { kept } => put_back_partly(&kept_date(kept)),
        Error::Make(_) | Error::NotFound | Error::PutBack(_) => NOT_PUT_BACK.to_string(),
    }
}

/// Whether a session's working folder belongs to one of a project's keys:
/// the key itself, or a card copy's key (`<key>--plyloft-worktrees-…`).
fn in_project(key: &str, keys: &[String]) -> bool {
    let same = |a: &str, b: &str| if cfg!(windows) { a.eq_ignore_ascii_case(b) } else { a == b };
    keys.iter().any(|k| {
        same(key, k) || {
            let mark = format!("{k}--plyloft-worktrees-");
            key.len() > mark.len() && same(&key[..mark.len()], &mark)
        }
    })
}

/// How many live Claude sessions, on any account (`claudes`: the primary's
/// folder and every secondary's), run in the project of `keys`. A secondary
/// sharing the project writes its memory in the primary's folder too, so
/// each counts. Read from Claude's own `sessions/<pid>.json`, a pid that is
/// still alive; a `sessions/` reached twice (a link) is read once.
pub fn live_sessions_in_project(claudes: &[PathBuf], keys: &[String]) -> usize {
    let mut read: Vec<PathBuf> = Vec::new();
    let mut count = 0;
    for claude in claudes {
        let sessions = claude.join("sessions");
        let real = crate::platform::canonicalize(&sessions).unwrap_or_else(|_| sessions.clone());
        if read.contains(&real) {
            continue;
        }
        read.push(real);
        let Ok(entries) = std::fs::read_dir(&sessions) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            let Ok(bytes) = std::fs::read(&path) else { continue };
            let Ok(v) = serde_json::from_slice::<serde_json::Value>(&bytes) else { continue };
            let pid = v
                .get("pid")
                .and_then(serde_json::Value::as_u64)
                .and_then(|p| u32::try_from(p).ok())
                .or_else(|| path.file_stem().and_then(|s| s.to_str()).and_then(|s| s.parse().ok()));
            let Some(cwd) = v.get("cwd").and_then(serde_json::Value::as_str) else { continue };
            let key = crate::terminal_sessions::claude_project_key(cwd);
            if in_project(&key, keys) && pid.is_some_and(crate::terminal_sessions::pid_alive) {
                count += 1;
            }
        }
    }
    count
}

/// How many of `cwds`, the working folders of the Claude sessions Plyloft
/// started that still run (`PtyRegistry::claude_session_cwds`), are in the
/// project of `keys`. A session Claude hasn't written its own session file
/// for yet is still seen here.
pub fn plyloft_sessions_in_project(cwds: &[PathBuf], keys: &[String]) -> usize {
    cwds.iter()
        .filter(|cwd| in_project(&crate::terminal_sessions::claude_project_key(&cwd.to_string_lossy()), keys))
        .count()
}

/// The primary's folder and every secondary's, for [`live_sessions_in_project`].
fn every_claude(config_dir: &Path, main: &Path) -> Vec<PathBuf> {
    let mut all = vec![main.to_path_buf()];
    all.extend(crate::ai_accounts::account_dirs_in(config_dir).into_iter().map(|(_, dir)| dir));
    all
}

/// Put copy `stamp` back, refused while sessions run in its project (S52,
/// with the primary's name): Claude would write the memory while it is
/// swapped. Both are asked: Claude's own session files, and the sessions
/// Plyloft started (`plyloft_cwds`). `Ok` holds the new copy of what was
/// replaced.
pub fn put_back_checked(
    config_dir: &Path,
    main: &Path,
    main_name: &str,
    stamp: &str,
    plyloft_cwds: &[PathBuf],
    now: chrono::DateTime<chrono::Utc>,
) -> Result<PutBackDone, String> {
    let copy = safety_copies::list_in(config_dir)
        .into_iter()
        .find(|c| c.stamp == stamp)
        .ok_or_else(|| NOT_PUT_BACK.to_string())?;
    let mut keys = copy.manifest.keys.clone();
    keys.extend(copy.manifest.memory.iter().filter(|k| !copy.manifest.keys.contains(*k)).cloned());
    let running = live_sessions_in_project(&every_claude(config_dir, main), &keys)
        + plyloft_sessions_in_project(plyloft_cwds, &keys);
    if running > 0 {
        return Err(sessions_in_project(main_name));
    }
    match safety_copies::put_back_in(config_dir, main, stamp, now) {
        Ok(kept) => Ok(PutBackDone { kept }),
        Err(error) => {
            log::warn!("safety copies: Put back of {stamp}: {error}");
            let kept_date = |kept: &str| {
                let made = safety_copies::list_in(config_dir).into_iter().find(|c| c.stamp == kept).map(|c| c.manifest.made_at);
                copy_date(&made.unwrap_or_else(|| now.to_rfc3339()), chrono::Local::now())
            };
            Err(put_back_words(&error, kept_date))
        }
    }
}

/// For Continue on (E5, E6), before anything moves: a copy of the project's
/// memory and of the primary's skills. Blocking: call it on a blocking
/// thread. The error is S44, and the switch must not start.
#[allow(dead_code)] // E5 and E6 call it.
pub fn make_before_continue(of: &CopyOf) -> Result<String, String> {
    let (Some(config), Some(main)) = (crate::ai_accounts::config_root(), crate::ai_accounts::primary_dir()) else {
        return Err(NOT_MADE.to_string());
    };
    safety_copies::make_in(&config, &main, of, chrono::Utc::now()).map_err(|error| {
        log::warn!("safety copies: {error}");
        NOT_MADE.to_string()
    })
}

fn main_name<R: tauri::Runtime>(app: &AppHandle<R>) -> String {
    app.try_state::<crate::settings::SettingsStore>()
        .map(|store| crate::ai_accounts::main_name(&store.snapshot().ai_accounts.claude))
        .unwrap_or_else(|| crate::ai_accounts::MAIN_NAME.to_string())
}

/// Every safety copy, newest first (S39, S40; S43 when none).
#[tauri::command]
pub async fn safety_copies_list() -> Result<Vec<SafetyCopy>, String> {
    tauri::async_runtime::spawn_blocking(|| match crate::ai_accounts::config_root() {
        Some(config) => safety_copies::list_in(&config),
        None => Vec::new(),
    })
    .await
    .map_err(|e| e.to_string())
}

/// Put copy `stamp` back (S41, S42): refused while sessions run in its
/// project; S47 when it didn't work.
#[tauri::command]
pub async fn safety_copy_put_back(app: AppHandle, stamp: String) -> Result<PutBackDone, String> {
    let name = main_name(&app);
    let cwds = app
        .try_state::<crate::pty::PtyRegistry>()
        .map(|registry| registry.claude_session_cwds())
        .unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        let (Some(config), Some(main)) = (crate::ai_accounts::config_root(), crate::ai_accounts::primary_dir()) else {
            return Err(NOT_PUT_BACK.to_string());
        };
        put_back_checked(&config, &main, &name, &stamp, &cwds, chrono::Utc::now())
    })
    .await
    .map_err(|_| NOT_PUT_BACK.to_string())?
}

#[cfg(test)]
#[path = "safety_copy_commands_tests.rs"]
mod tests;
