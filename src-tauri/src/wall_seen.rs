//! When the person last looked at each thing on a project's Wall, kept across
//! a restart: `projects/<ws>/wall_seen.json`,
//! `{schemaVersion, seen: {<key>: {at}}}`. Only the keys of
//! `src/lib/wallItems.ts` and times: never a title or any text.
//!
//! A mark that is wrong the other way costs nothing, one more look at what was
//! seen. So whatever is in doubt reads as not seen: a time still to come (the
//! clock was set back) is dropped, never waited for, or it would hide the news
//! until the clock gets there again.
//!
//! A file that doesn't parse is set aside at the next write, a newer
//! Plyloft's is read and left as it is, and what this build doesn't know in
//! its own file is written back.

use crate::atomic::{load_or_set_aside_versioned, newer_refusal, Loaded};
use crate::project_config::ProjectConfigStore;
use crate::workspace::WorkspaceStore;
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::path::Path;
use tauri::State;

pub const FILE: &str = "wall_seen.json";
const VERSION: u32 = 1;
const VERSION_KEY: &str = "schemaVersion";
const KEPT_MS: i64 = 28 * 24 * 60 * 60 * 1000;
/// Clocks are put right by a little all the time: that is not a time to come.
const SLACK_MS: i64 = 60 * 1000;
const KEY_MAX: usize = 300;

/// Held from the read to the write, and while a project's file goes.
static LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

type Marks = BTreeMap<String, i64>;

#[derive(Debug, Default)]
struct File {
    version: u32,
    /// Each entry whole, with what this build doesn't know in it.
    seen: Map<String, Value>,
    extra: Map<String, Value>,
}

fn parse(bytes: &[u8]) -> Result<File, String> {
    let mut extra: Map<String, Value> = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
    let version = match extra.remove(VERSION_KEY) {
        None => VERSION,
        Some(v) => v.as_u64().map(|v| u32::try_from(v).unwrap_or(u32::MAX)).ok_or("schemaVersion is not a number")?,
    };
    let seen = match extra.remove("seen") {
        None => Map::new(),
        Some(Value::Object(seen)) => seen,
        Some(_) => return Err("seen is not an object".into()),
    };
    Ok(File { version, seen, extra })
}

fn at(entry: &Value) -> Option<i64> {
    entry.get("at")?.as_i64()
}

/// Not too old, and not still to come.
fn believed(at: i64, now: i64) -> bool {
    at >= now - KEPT_MS && at <= now + SLACK_MS
}

/// `<kind>:<project>:<what>`, of this project: two can have the same card id.
/// A `tile:` is of this run alone, nothing to remember after a restart.
fn lasting(key: &str, workspace_id: &str) -> bool {
    let its = |rest: &str| rest.strip_prefix(workspace_id).and_then(|rest| rest.strip_prefix(':')).is_some_and(|what| !what.is_empty());
    key.len() <= KEY_MAX
        && !key.chars().any(char::is_control)
        && ["run:", "card:", "copy:", "chat:"].iter().any(|kind| key.strip_prefix(kind).is_some_and(its))
}

/// Writes nothing, and moves nothing: a file it can't read says nothing.
fn read(dir: &Path, now: i64) -> Marks {
    let path = dir.join(FILE);
    let file = match std::fs::read(&path) {
        Ok(bytes) => parse(&bytes),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Marks::new(),
        Err(e) => Err(e.to_string()),
    };
    match file {
        Ok(file) => file.seen.iter().filter_map(|(k, v)| at(v).filter(|t| believed(*t, now)).map(|t| (k.clone(), t))).collect(),
        Err(error) => {
            log::warn!("wall seen: {} can't be read: {error}", path.display());
            Marks::new()
        }
    }
}

/// The later of two looks stays, whichever is written last. Under [`LOCK`].
fn mark(dir: &Path, workspace_id: &str, marks: &Marks, now: i64) -> Result<(), String> {
    let path = dir.join(FILE);
    let mut file = match load_or_set_aside_versioned(&path, (VERSION_KEY, VERSION), parse)? {
        Loaded::Read(file) if file.version > VERSION => return Err(newer_refusal("What you have seen on the Wall", file.version, VERSION)),
        Loaded::Newer(version) => return Err(newer_refusal("What you have seen on the Wall", version, VERSION)),
        Loaded::Read(file) => file,
        Loaded::Missing | Loaded::SetAside(_) => File::default(),
    };
    // Without a time it can read it would be there for good.
    file.seen.retain(|_, entry| at(entry).is_some_and(|t| believed(t, now)));
    let mut news = false;
    for (key, seen) in marks.iter().filter(|(key, seen)| lasting(key, workspace_id) && **seen >= now - KEPT_MS) {
        let seen = (*seen).min(now);
        let entry = file.seen.entry(key.clone()).or_insert_with(|| Value::Object(Map::new()));
        if at(entry).is_some_and(|t| t >= seen) {
            continue;
        }
        if !entry.is_object() {
            *entry = Value::Object(Map::new());
        }
        entry["at"] = seen.into();
        news = true;
    }
    if !news {
        return Ok(());
    }
    let mut out = file.extra;
    out.insert(VERSION_KEY.into(), VERSION.into());
    out.insert("seen".into(), Value::Object(file.seen));
    crate::atomic::write_atomic_json(&path, &out)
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

/// Every project's, once at the start. One with nothing to say is left out.
#[tauri::command(async)]
pub fn wall_seen_load(configs: State<'_, ProjectConfigStore>, workspaces: State<'_, WorkspaceStore>) -> BTreeMap<String, Marks> {
    let now = chrono::Utc::now().timestamp_millis();
    // An archived one's too: it can be back before the next start.
    let ids = workspaces.everything().workspaces.into_iter().map(|w| w.id);
    ids.map(|id| (read(&configs.workspace_dir(&id), now), id)).filter(|(marks, _)| !marks.is_empty()).map(|(marks, id)| (id, marks)).collect()
}

/// The look of a project deleted meanwhile is nobody's: nothing is made for it.
fn mark_for(dir: &Path, workspace_id: &str, there: impl FnOnce() -> bool, marks: &Marks, now: i64) -> Result<(), String> {
    let _serial = LOCK.lock();
    if there() {
        mark(dir, workspace_id, marks, now)
    } else {
        Ok(())
    }
}

#[tauri::command(async)]
pub fn wall_seen_mark(
    configs: State<'_, ProjectConfigStore>,
    workspaces: State<'_, WorkspaceStore>,
    workspace_id: String,
    marks: Marks,
) -> Result<(), String> {
    let there = || workspaces.everything().workspaces.iter().any(|w| w.id == workspace_id);
    mark_for(&configs.workspace_dir(&workspace_id), &workspace_id, there, &marks, chrono::Utc::now().timestamp_millis())
}

#[cfg(test)]
#[path = "wall_seen_tests.rs"]
mod tests;
