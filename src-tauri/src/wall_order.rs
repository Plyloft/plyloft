//! Where the person put the tiles they moved on a project's Wall, kept across
//! a restart: `projects/<ws>/wall_order.json`,
//! `{schemaVersion, places: {<key>: {place, at, seen}}}`. `place` counts the
//! tiles from 0, `at` is when it was put there, `seen` the last day it was on
//! the Wall. Only the keys of `src/lib/wallItems.ts`, numbers and times:
//! never a title or any text.
//!
//! A tile that is there no more keeps its place for 28 days, for a chat that
//! is resumed or leaves its team; one that is there keeps it for good.
//!
//! As `wall_seen.json`: a file that doesn't parse is set aside at the next
//! write, a newer Plyloft's is read and left as it is, and what this build
//! doesn't know in its own file is written back.

use crate::atomic::{load_or_set_aside_versioned, newer_refusal, Loaded};
use crate::project_config::ProjectConfigStore;
use crate::workspace::WorkspaceStore;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::io::Read;
use std::path::Path;
use tauri::State;

pub const FILE: &str = "wall_order.json";
const VERSION: u32 = 1;
const VERSION_KEY: &str = "schemaVersion";
const WHAT: &str = "The order of this Wall";
const DAY_MS: i64 = 24 * 60 * 60 * 1000;
const KEPT_MS: i64 = 28 * DAY_MS;
const KEY_MAX: usize = 300;
/// More than any Wall fills: what is larger isn't this file.
const MAX_BYTES: usize = 1024 * 1024;

/// Held from the read to the write, and while a project's file goes.
static LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Place {
    place: u32,
    at: i64,
}
type Places = BTreeMap<String, Place>;

/// What the window says at once: the tiles put somewhere, the ones put back
/// in order, and the moved ones that are on the Wall now.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Change {
    set: Places,
    free: Vec<String>,
    there: Vec<String>,
}

#[derive(Debug, Default)]
struct File {
    version: u32,
    /// Each entry whole, with what this build doesn't know in it.
    places: Map<String, Value>,
    extra: Map<String, Value>,
}

fn parse(bytes: &[u8]) -> Result<File, String> {
    if bytes.len() > MAX_BYTES {
        return Err(format!("it is larger than {MAX_BYTES} bytes"));
    }
    let mut extra: Map<String, Value> = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
    let version = match extra.remove(VERSION_KEY) {
        None => VERSION,
        Some(v) => v.as_u64().map(|v| u32::try_from(v).unwrap_or(u32::MAX)).ok_or("schemaVersion is not a number")?,
    };
    let places = match extra.remove("places") {
        None => Map::new(),
        Some(Value::Object(places)) => places,
        Some(_) => return Err("places is not an object".into()),
    };
    Ok(File { version, places, extra })
}

/// None: this build can't tell where it is, so it is in no place of its own.
fn place_of(entry: &Value) -> Option<Place> {
    let place = u32::try_from(entry.get("place")?.as_u64()?).ok()?;
    Some(Place { place, at: entry.get("at").and_then(Value::as_i64).unwrap_or(0) })
}

/// The last time it is known to have been on the Wall.
fn last(entry: &Value) -> Option<i64> {
    entry.get("seen").and_then(Value::as_i64).or_else(|| entry.get("at")?.as_i64())
}

/// What can be remembered after a restart: a `tile:` is of this run alone.
fn lasting(key: &str) -> bool {
    key.len() <= KEY_MAX
        && !key.chars().any(char::is_control)
        && ["run:", "card:", "copy:", "chat:"].iter().any(|kind| key.strip_prefix(kind).is_some_and(|id| !id.is_empty()))
}

/// Writes nothing, and moves nothing: a file it can't read says nothing.
fn read(dir: &Path) -> Places {
    let path = dir.join(FILE);
    let bytes = std::fs::File::open(&path).and_then(|file| {
        let mut bytes = Vec::new();
        file.take(MAX_BYTES as u64 + 1).read_to_end(&mut bytes).map(|_| bytes)
    });
    let file = match bytes {
        Ok(bytes) => parse(&bytes),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Places::new(),
        Err(e) => Err(e.to_string()),
    };
    match file {
        Ok(file) => file.places.iter().filter_map(|(k, v)| Some((k.clone(), place_of(v)?))).collect(),
        Err(error) => {
            log::warn!("wall order: {} can't be read: {error}", path.display());
            Places::new()
        }
    }
}

/// The last change written wins. Under [`LOCK`].
fn change(dir: &Path, change: &Change, now: i64) -> Result<(), String> {
    let path = dir.join(FILE);
    let mut file = match load_or_set_aside_versioned(&path, (VERSION_KEY, VERSION), parse)? {
        Loaded::Read(file) if file.version > VERSION => return Err(newer_refusal(WHAT, file.version, VERSION)),
        Loaded::Newer(version) => return Err(newer_refusal(WHAT, version, VERSION)),
        Loaded::Read(file) => file,
        Loaded::Missing | Loaded::SetAside(_) => File::default(),
    };
    let before = file.places.clone();
    for key in &change.free {
        file.places.remove(key);
    }
    for (key, Place { place, at }) in change.set.iter().filter(|(key, _)| lasting(key)) {
        let entry = file.places.entry(key.clone()).or_insert_with(|| Value::Object(Map::new()));
        if !entry.is_object() {
            *entry = Value::Object(Map::new());
        }
        entry["place"] = (*place).into();
        entry["at"] = (*at).into();
        entry["seen"] = now.into();
    }
    // Once a day is enough, and a time to come (the clock was set back) isn't.
    for key in &change.there {
        if let Some(entry) = file.places.get_mut(key).filter(|e| e.is_object()) {
            if last(entry).is_none_or(|t| t <= now - DAY_MS || t > now) {
                entry["seen"] = now.into();
            }
        }
    }
    // An entry this build can't read the time of is left alone.
    file.places.retain(|_, entry| last(entry).is_none_or(|t| t >= now - KEPT_MS));
    if file.places == before {
        return Ok(());
    }
    let mut out = file.extra;
    out.insert(VERSION_KEY.into(), VERSION.into());
    out.insert("places".into(), Value::Object(file.places));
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

/// Every project's, once a run. One where nothing was moved is left out.
#[tauri::command(async)]
pub fn wall_order_load(configs: State<'_, ProjectConfigStore>, workspaces: State<'_, WorkspaceStore>) -> BTreeMap<String, Places> {
    // An archived one's too: it can be back before the next start.
    let ids = workspaces.everything().workspaces.into_iter().map(|w| w.id);
    ids.map(|id| (read(&configs.workspace_dir(&id)), id)).filter(|(places, _)| !places.is_empty()).map(|(places, id)| (id, places)).collect()
}

/// A tile of a project deleted meanwhile is nobody's: nothing is made for it.
fn change_for(dir: &Path, there: impl FnOnce() -> bool, its: &Change, now: i64) -> Result<(), String> {
    let _serial = LOCK.lock();
    if there() {
        change(dir, its, now)
    } else {
        Ok(())
    }
}

#[tauri::command(async)]
pub fn wall_order_change(
    configs: State<'_, ProjectConfigStore>,
    workspaces: State<'_, WorkspaceStore>,
    workspace_id: String,
    change: Change,
) -> Result<(), String> {
    let there = || workspaces.everything().workspaces.iter().any(|w| w.id == workspace_id);
    change_for(&configs.workspace_dir(&workspace_id), there, &change, chrono::Utc::now().timestamp_millis())
}

#[cfg(test)]
#[path = "wall_order_tests.rs"]
mod tests;
