//! The last team started from a project's Wall, for the next one to start
//! from: `projects/<ws>/last_team.json`, `{schemaVersion, lead, workers,
//! reviewer, limits, checks}`, with `{provider, model?, effort?, account?}`
//! for each chat. Never what was asked of it, and never that it worked in the
//! project folder: that one is chosen each time.
//!
//! What it says is judged in the window (`src/lib/newTeam.ts`): a model or an
//! account can be gone by then. As `wall_order.json`: a file that doesn't
//! parse is set aside at the next write, a newer Plyloft's is read and left as
//! it is, and what this build doesn't know in its own file is written back.

use crate::atomic::{load_or_set_aside_versioned, newer_refusal, Loaded};
use crate::project_config::ProjectConfigStore;
use crate::workspace::WorkspaceStore;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::io::Read;
use std::path::Path;
use tauri::State;

pub const FILE: &str = "last_team.json";
const VERSION: u32 = 1;
const VERSION_KEY: &str = "schemaVersion";
const WHAT: &str = "The last team of this project";
const MAX_BYTES: usize = 64 * 1024;

/// Held from the read to the write, and while a project's file goes.
static LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Pick {
    provider: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    effort: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    account: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Limits {
    extra: u32,
    wakes: u32,
    hours: u32,
    rounds: u32,
}

/// All that is kept: whatever else the window sends isn't written.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Team {
    lead: Pick,
    workers: Vec<Pick>,
    reviewer: Option<Pick>,
    limits: Limits,
    checks: bool,
}

struct File {
    version: u32,
    all: Map<String, Value>,
}

fn parse(bytes: &[u8]) -> Result<File, String> {
    if bytes.len() > MAX_BYTES {
        return Err(format!("it is larger than {MAX_BYTES} bytes"));
    }
    let all: Map<String, Value> = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
    let version = match all.get(VERSION_KEY) {
        None => VERSION,
        Some(v) => v.as_u64().map(|v| u32::try_from(v).unwrap_or(u32::MAX)).ok_or("schemaVersion is not a number")?,
    };
    Ok(File { version, all })
}

/// Writes nothing, and moves nothing: a file it can't read says nothing.
fn read(dir: &Path) -> Option<Map<String, Value>> {
    let path = dir.join(FILE);
    let bytes = std::fs::File::open(&path).and_then(|file| {
        let mut bytes = Vec::new();
        file.take(MAX_BYTES as u64 + 1).read_to_end(&mut bytes).map(|_| bytes)
    });
    let file = match bytes {
        Ok(bytes) => parse(&bytes),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return None,
        Err(e) => Err(e.to_string()),
    };
    file.map(|f| f.all).map_err(|error| log::warn!("last team: {} can't be read: {error}", path.display())).ok()
}

/// Under [`LOCK`].
fn save(dir: &Path, team: &Team) -> Result<(), String> {
    let path = dir.join(FILE);
    let mut all = match load_or_set_aside_versioned(&path, (VERSION_KEY, VERSION), parse)? {
        Loaded::Read(file) if file.version > VERSION => return Err(newer_refusal(WHAT, file.version, VERSION)),
        Loaded::Newer(version) => return Err(newer_refusal(WHAT, version, VERSION)),
        Loaded::Read(file) => file.all,
        Loaded::Missing | Loaded::SetAside(_) => Map::new(),
    };
    let Value::Object(its) = serde_json::to_value(team).map_err(|e| e.to_string())? else { return Err("not a team".into()) };
    all.extend(its);
    all.insert(VERSION_KEY.into(), VERSION.into());
    crate::atomic::write_atomic_json(&path, &all)
}

/// A deleted project's, with the ones set aside.
pub fn forget_workspace(dir: &Path) -> Result<(), String> {
    let _serial = LOCK.lock();
    let Ok(entries) = std::fs::read_dir(dir) else { return Ok(()) };
    for entry in entries.flatten().filter(|e| e.file_name().to_string_lossy().starts_with(FILE)) {
        std::fs::remove_file(entry.path()).map_err(|e| format!("remove {}: {e}", entry.path().display()))?;
    }
    Ok(())
}

/// Null: no team was started from this project's Wall.
#[tauri::command(async)]
pub fn last_team_load(configs: State<'_, ProjectConfigStore>, workspace_id: String) -> Option<Map<String, Value>> {
    read(&configs.workspace_dir(&workspace_id))
}

/// A project deleted meanwhile has no last team: nothing is made for it.
fn save_for(dir: &Path, there: impl FnOnce() -> bool, team: &Team) -> Result<(), String> {
    let _serial = LOCK.lock();
    if there() {
        save(dir, team)
    } else {
        Ok(())
    }
}

#[tauri::command(async)]
pub fn last_team_save(
    configs: State<'_, ProjectConfigStore>,
    workspaces: State<'_, WorkspaceStore>,
    workspace_id: String,
    team: Team,
) -> Result<(), String> {
    let there = || workspaces.snapshot().workspaces.iter().any(|w| w.id == workspace_id);
    save_for(&configs.workspace_dir(&workspace_id), there, &team)
}

#[cfg(test)]
#[path = "last_team_tests.rs"]
mod tests;
