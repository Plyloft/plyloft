//! The Wall's paused chats: what was open when Plyloft last stopped, less
//! what went on since, was closed by the person, or can't come back. The
//! Reopen offer (`open_at_quit`) keeps its own rules: putting it away closes
//! no chat here.
//!
//! The newest row of a conversation, of any project, speaks for it, so one
//! resumed from anywhere is never here too. [`SessionRow::paused`] says it
//! once a quit has written it; before that it is read from the row
//! ([`was_open`]), so a crash, which writes nothing, loses nothing.

use super::*;
use std::sync::Arc;
use std::time::{Duration, Instant};

/// Whether Plyloft stopped with this row's tile open, as far as the row says.
/// One with no end that isn't live: Plyloft crashed. Only since the last
/// quit: an older one was left by a crash nobody came back to.
fn was_open(row: &SessionRow, quit_at: Option<i64>) -> bool {
    let crashed = row.ended_at.is_none()
        && quit_at.is_none_or(|at| row.started_at > at)
        && (row.cli_session_id.is_some() || (row.kind == SessionKind::Codex && row.title.is_some()));
    crashed || (row.open_at_quit.is_some() && row.open_at_quit == quit_at)
}

fn every_file(config_dir: &Path) -> Vec<PathBuf> {
    let Ok(projects) = std::fs::read_dir(config_dir.join("projects")) else { return Vec::new() };
    projects.flatten().map(|p| p.path().join(FILE_NAME)).filter(|p| p.is_file()).collect()
}

/// At the quit, before its time is written: what only the rows and the quit
/// before say is written down, or the new time would hide it.
pub(super) fn keep(config_dir: &Path, quit_at: Option<i64>, live: &HashSet<String>) {
    let unsaid = |r: &SessionRow| r.paused.is_none() && !live.contains(&r.id) && was_open(r, quit_at);
    for path in every_file(config_dir) {
        if !load(&path).file.sessions.iter().any(unsaid) {
            continue;
        }
        if let Err(error) = update(&path, live, |rows| {
            rows.iter_mut().filter(|r| unsaid(r)).for_each(|r| r.paused = Some(true));
            (true, ())
        }) {
            log::warn!("terminal sessions: paused chats not kept for {}: {error}", path.display());
        }
    }
}

/// The rows of `workspace_ids` that are paused, whatever their conversation
/// has become. Writes nothing.
fn rows(config_dir: &Path, workspace_ids: &[String]) -> HashMap<String, Vec<SessionRow>> {
    let guard = store().lock();
    let live = guard.live_rows();
    let quit_at = read_last_quit(config_dir).and_then(|q| q.quit_at);
    let mut newest: HashMap<(bool, String), (i64, String)> = HashMap::new();
    let every = every_record(config_dir);
    let talk = |r: &SessionRow| r.cli_session_id.clone().map(|id| (r.kind == SessionKind::Codex, id));
    for row in &every {
        let Some(key) = talk(row) else { continue };
        let it = (row.started_at, row.id.clone());
        if newest.get(&key).is_none_or(|known| *known < it) {
            newest.insert(key, it);
        }
    }
    workspace_ids
        .iter()
        .map(|ws| {
            let mut all = load(&path_for(config_dir, ws)).file.sessions;
            prune(&mut all, now_ms(), &live);
            all.retain(|r| {
                !live.contains(&r.id)
                    && r.paused.unwrap_or_else(|| was_open(r, quit_at))
                    && talk(r).is_none_or(|key| newest.get(&key).is_some_and(|(_, id)| *id == r.id))
            });
            (ws.clone(), all)
        })
        .collect()
}

/// For the folders and the conversations of all the projects, which are looked
/// at together. A disk that takes longer isn't there, or still wakes up.
const LOOK: Duration = Duration::from_secs(2);
/// The records whose folders are being looked at, also by a thread nobody
/// waits for any more: a second one would hang beside it.
static LOOKING: parking_lot::Mutex<Option<HashSet<PathBuf>>> = parking_lot::Mutex::new(None);

/// One reading at a time: a second one that came while the first was looking
/// would find its projects taken, and give them all as not looked at.
static TURN: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PausedSession {
    #[serde(flatten)]
    session: ListedSession,
    /// Its disk didn't answer in time: nobody looked whether its folder and
    /// its conversation are there, nor for the account it goes on with.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    not_checked: bool,
}

/// The paused chats of each project that can go on: the folder and the
/// conversation are there, as for the Reopen offer. A Codex chat whose
/// conversation was never known is here too; the person picks it. Where the
/// disk doesn't answer in time they are all here, not looked at: the record
/// knows they were open, and hiding them would lose them.
pub fn paused(config_dir: &Path, workspace_ids: &[String], homes: &CliHomes) -> HashMap<String, Vec<PausedSession>> {
    paused_where(config_dir, workspace_ids, homes, |path| path.is_dir())
}

/// `is_there` is `Path::is_dir`, but for the tests.
fn paused_where(
    config_dir: &Path,
    workspace_ids: &[String],
    homes: &CliHomes,
    is_there: impl Fn(&Path) -> bool + Send + Sync + 'static,
) -> HashMap<String, Vec<PausedSession>> {
    let _turn = TURN.lock();
    let mut found = rows(config_dir, workspace_ids);
    // An orchestrator's that was turned off is only read, in History.
    found.values_mut().for_each(|its| its.retain(|r| !r.cli_session_id.as_deref().is_some_and(|id| crate::orchestrator::closed(config_dir, id))));
    found.retain(|_, rows| !rows.is_empty());
    if found.is_empty() {
        return HashMap::new();
    }
    let with = Arc::new((every_record(config_dir), homes.claude_all(), homes.clone(), is_there));
    let (tell, told) = std::sync::mpsc::channel();
    let listed = |row: SessionRow| ListedSession { row, live: false, resume_account: None, resume_last_ran_on: None };
    let mut waiting = 0;
    for (ws, rows) in &found {
        let key = path_for(config_dir, ws);
        if !LOOKING.lock().get_or_insert_default().insert(key.clone()) {
            continue;
        }
        let (ws, rows, with, tell, looking) = (ws.clone(), rows.clone(), with.clone(), tell.clone(), key.clone());
        let started = std::thread::Builder::new().name("paused-chats".into()).spawn(move || {
            let (every, all, homes, is_there) = &*with;
            let there = rows.into_iter().filter(|r| is_there(Path::new(&r.cwd)));
            let can_go_on: Vec<_> = there.filter_map(|row| resumable(listed(row), every, all, homes)).collect();
            LOOKING.lock().get_or_insert_default().remove(&looking);
            let _ = tell.send((ws, can_go_on));
        });
        match started {
            Ok(_) => waiting += 1,
            Err(_) => {
                LOOKING.lock().get_or_insert_default().remove(&key);
            }
        }
    }
    let until = Instant::now() + LOOK;
    let mut out: HashMap<String, Vec<PausedSession>> = HashMap::new();
    while waiting > 0 {
        let Ok((ws, its)) = told.recv_timeout(until.saturating_duration_since(Instant::now())) else { break };
        found.remove(&ws);
        out.insert(ws, its.into_iter().map(|session| PausedSession { session, not_checked: false }).collect());
        waiting -= 1;
    }
    out.extend(found.into_iter().map(|(ws, rows)| (ws, rows.into_iter().map(|row| PausedSession { session: listed(row), not_checked: true }).collect())));
    out.retain(|_, rows| !rows.is_empty());
    out
}

/// Closed by the person, or gone on in a chat with another conversation:
/// these rows are never paused again. History keeps them.
pub fn close(config_dir: &Path, workspace_id: &str, ids: &[String]) -> Result<(), String> {
    let guard = store().lock();
    update(&path_for(config_dir, workspace_id), &guard.live_rows(), |rows| {
        let mut changed = false;
        for row in rows.iter_mut().filter(|r| ids.contains(&r.id) && r.paused != Some(false)) {
            row.paused = Some(false);
            changed = true;
        }
        (changed, ())
    })
}

#[tauri::command(async)]
pub fn terminal_paused(app: tauri::AppHandle, workspace_ids: Vec<String>) -> Result<HashMap<String, Vec<PausedSession>>, String> {
    use tauri::Manager;
    let config_dir = app.path().app_config_dir().map_err(|e| format!("config dir: {e}"))?;
    Ok(paused(&config_dir, &workspace_ids, &CliHomes::real()))
}

#[tauri::command(async)]
pub fn terminal_paused_close(app: tauri::AppHandle, workspace_id: String, rows: Vec<String>) -> Result<(), String> {
    use tauri::Manager;
    let config_dir = app.path().app_config_dir().map_err(|e| format!("config dir: {e}"))?;
    close(&config_dir, &workspace_id, &rows)
}

#[cfg(test)]
#[path = "paused_tests.rs"]
mod tests;
