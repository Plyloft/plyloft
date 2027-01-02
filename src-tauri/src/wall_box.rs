//! What a project's Wall keeps of its box: `projects/<ws>/wall_box.json`,
//! `{schemaVersion, pick: {provider, account, model}, text, files: [{path,
//! name}], unsent: [{text, files}], drafts: [{kind, conversation, text, files,
//! pressed}]}`. `pick` is the AI, account and model its
//! chats start with; `text` and `files` what is written and not sent;
//! `unsent` the first messages of chats that have not taken them yet, so that
//! a Plyloft closed meanwhile loses none; `drafts` what is written in the
//! chats and not sent, by conversation, with how many files went with it.
//!
//! One window writes it, whole each time. A file that doesn't parse is set
//! aside at the next write, a newer Plyloft's is read and left as it is, and
//! what this build doesn't know in its own file is written back. It holds the
//! person's own words: never logged, and only its owner reads it.

use crate::atomic::{load_or_set_aside_versioned, newer_refusal, Loaded};
use crate::project_config::ProjectConfigStore;
use crate::workspace::WorkspaceStore;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::io::Read;
use std::path::Path;
use tauri::State;

pub const FILE: &str = "wall_box.json";
const VERSION: u32 = 1;
const VERSION_KEY: &str = "schemaVersion";
const WHAT: &str = "The box of this Wall";
/// Far more than anybody writes in a box.
const MAX_BYTES: usize = 4 * 1024 * 1024;

/// Held from the read to the write, and while a project's file goes.
static LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Pick {
    provider: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    account: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    model: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Attached {
    path: String,
    name: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Message {
    text: String,
    files: Vec<Attached>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Draft {
    kind: String,
    conversation: String,
    text: String,
    files: u32,
    pressed: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Kept {
    #[serde(skip_serializing_if = "Option::is_none")]
    pick: Option<Pick>,
    text: String,
    files: Vec<Attached>,
    unsent: Vec<Message>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    drafts: Vec<Draft>,
}

#[derive(Debug, Default)]
struct File {
    version: u32,
    kept: Kept,
    /// Everything as it was read.
    whole: Map<String, Value>,
}

fn parse(bytes: &[u8]) -> Result<File, String> {
    if bytes.len() > MAX_BYTES {
        return Err(format!("it is larger than {MAX_BYTES} bytes"));
    }
    let whole: Map<String, Value> = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
    let version = match whole.get(VERSION_KEY) {
        None => VERSION,
        Some(v) => v.as_u64().map(|v| u32::try_from(v).unwrap_or(u32::MAX)).ok_or("schemaVersion is not a number")?,
    };
    let kept = serde_json::from_value(Value::Object(whole.clone())).map_err(|e| e.to_string())?;
    Ok(File { version, kept, whole })
}

/// Writes nothing, and moves nothing: a file it can't read says nothing.
fn read(dir: &Path) -> Kept {
    let path = dir.join(FILE);
    let bytes = std::fs::File::open(&path).and_then(|file| {
        let mut bytes = Vec::new();
        file.take(MAX_BYTES as u64 + 1).read_to_end(&mut bytes).map(|_| bytes)
    });
    let file = match bytes {
        Ok(bytes) => parse(&bytes),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Kept::default(),
        Err(e) => Err(e.to_string()),
    };
    file.map(|f| f.kept).unwrap_or_else(|_| {
        log::warn!("wall box: {} can't be read", path.display());
        Kept::default()
    })
}

/// Under [`LOCK`].
fn write(dir: &Path, kept: &Kept) -> Result<(), String> {
    let path = dir.join(FILE);
    let file = match load_or_set_aside_versioned(&path, (VERSION_KEY, VERSION), parse)? {
        Loaded::Read(file) if file.version > VERSION => return Err(newer_refusal(WHAT, file.version, VERSION)),
        Loaded::Newer(version) => return Err(newer_refusal(WHAT, version, VERSION)),
        Loaded::Read(file) => file,
        Loaded::Missing | Loaded::SetAside(_) => File::default(),
    };
    if file.kept == *kept {
        return Ok(());
    }
    let Value::Object(ours) = serde_json::to_value(kept).map_err(|e| e.to_string())? else {
        return Err("the box is not an object".into());
    };
    let mut out = file.whole;
    out.remove("pick");
    out.remove("drafts");
    out.extend(ours);
    out.insert(VERSION_KEY.into(), VERSION.into());
    if serde_json::to_vec(&out).map_err(|e| e.to_string())?.len() > MAX_BYTES {
        return Err("The text is too long to keep.".into());
    }
    crate::atomic::write_atomic_json(&path, &out)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).map_err(|e| format!("protect {FILE}: {e}"))?;
    }
    Ok(())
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

/// A project deleted meanwhile is nobody's: nothing is made for it.
fn save_for(dir: &Path, there: impl FnOnce() -> bool, kept: &Kept) -> Result<(), String> {
    let _serial = LOCK.lock();
    if there() {
        write(dir, kept)
    } else {
        Ok(())
    }
}

#[tauri::command(async)]
pub fn wall_box_load(configs: State<'_, ProjectConfigStore>, workspace_id: String) -> Kept {
    read(&configs.workspace_dir(&workspace_id))
}

#[tauri::command(async)]
pub fn wall_box_save(
    configs: State<'_, ProjectConfigStore>,
    workspaces: State<'_, WorkspaceStore>,
    workspace_id: String,
    kept: Kept,
) -> Result<(), String> {
    let there = || workspaces.snapshot().workspaces.iter().any(|w| w.id == workspace_id);
    save_for(&configs.workspace_dir(&workspace_id), there, &kept)
}

/// Which of the files of a kept text went (a dropped file's copy goes after a
/// while). One that can't be looked at isn't gone.
#[tauri::command(async)]
pub fn wall_box_gone(paths: Vec<String>) -> Vec<String> {
    paths.into_iter().filter(|p| Path::new(p).try_exists().is_ok_and(|there| !there)).collect()
}

#[cfg(test)]
#[path = "wall_box_tests.rs"]
mod tests;
