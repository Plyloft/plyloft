//! Safety copies (1.180.0, card E2; owner decision D6).
//!
//! Before every *Continue on* to a secondary Claude account, Plyloft keeps a
//! copy of two things of the primary account's folder (Main), and nothing
//! else:
//! - the project's memory, `<main>/projects/<key>/memory`, for each key of
//!   the project (the folder as written and as canonical);
//! - the primary's personal skills: the direct children of `<main>/skills/`
//!   except `synced`, `.trash` and any name starting with a dot.
//!
//! A link is never followed: a link met anywhere in those trees (a skill
//! that is a link, a link inside a skill) is written down in the manifest as
//! a link, with its target, and is put back as a link. A project or
//! `skills/` folder that is itself a link is not read through.
//! `.claude.json` and `.credentials.json` are never read, copied or listed.
//!
//! Each copy is `<app-config>/ai-accounts/safety-copies/<stamp>/`, with the
//! copied trees under `memory/<key>/` and `skills/<name>/` and a
//! `manifest.json` (versioned, unknown keys ignored). A copy is built in a
//! `.making-<stamp>` folder. Every file is flushed to the disk, then the
//! manifest is written last (atomically), and only then is the folder
//! renamed to `<stamp>`, so a half-made copy is never listed. A file the
//! newest copy already holds unchanged (same size and modified time) is a
//! hard link to it instead of a second copy. On any error the half-made copy
//! is removed and the caller must not start the switch ([`Error::Make`],
//! shown as S44).
//!
//! *Put back* ([`put_back_in`]) first makes a new copy of what is there now,
//! then replaces each memory folder and each skill the copy holds. It writes
//! a journal (`put-back.json`) before it touches Main, builds everything
//! beside its place, and swaps by rename. If a step fails, every swap done so
//! far is undone, so nothing changes ([`Error::PutBack`], S47). If the undo
//! itself fails, the journal stays and [`Error::PutBackPartial`] names the
//! copy that holds the state before. What a Put back replaced is never
//! deleted: it moves into the new copy, under `replaced/`. If Plyloft stops
//! in the middle, [`recover_in`] at the next launch finishes or undoes it
//! from the journal; an undo never deletes what it finds in Main's places,
//! it moves it into the new copy under `rolled-back/`. A journal that can't
//! be read, or names anything but Put back's own places, is renamed to
//! `put-back.rejected-<stamp>.json` and Main is not touched. While a
//! journal stays (something couldn't be moved), Put back refuses with
//! [`Error::PutBackPartial`]. Skills that exist now but are not in the copy
//! are left alone.
//!
//! Copies older than [`KEEP_DAYS`] are deleted ([`prune_in`]), at each
//! [`make_in`] and once at launch; the newest [`KEEP_NEWEST`] are always
//! kept, whatever their age.
//!
//! One lock covers [`make_in`], [`put_back_in`], [`prune_in`] and
//! [`recover_in`], so two of them never work on the copies at once. They are
//! synchronous: the caller runs them off the main thread (`spawn_blocking`).
//!
//! This module never asks where Main is: every function takes the folder
//! (`main_dir`) and the app's config folder (`config_dir`) from its caller.

// E4 wires the commands and E5 the call before Continue on.
#![cfg_attr(not(test), allow(dead_code))]

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

/// The folder under `<app-config>/ai-accounts` that holds the copies.
pub const FOLDER: &str = "safety-copies";
/// The manifest inside each copy.
pub const MANIFEST: &str = "manifest.json";
/// The Put back journal, in the copies' folder.
pub const JOURNAL: &str = "put-back.json";
/// The manifest's version. Any version is listed; Put back refuses a copy
/// made by a newer Plyloft.
pub const VERSION: u32 = 1;
/// Copies older than this many days are deleted…
pub const KEEP_DAYS: i64 = 30;
/// …except the newest this many, which are always kept.
pub const KEEP_NEWEST: usize = 3;
/// A copy made before a Continue on.
pub const REASON_CONTINUE_ON: &str = "continueOn";
/// A copy of the state a Put back replaced.
pub const REASON_PUT_BACK: &str = "putBack";

const MAKING_PREFIX: &str = ".making-";
/// A `.making-` folder a crash left behind is removed after this long.
const LEFTOVER_HOURS: i64 = 24;
const MEMORY: &str = "memory";
const SKILLS: &str = "skills";
const PROJECTS: &str = "projects";
/// Where a copy made by Put back keeps what Put back replaced.
const REPLACED: &str = "replaced";
/// Where it keeps what a recovery took out of Main's places: never deleted.
const ROLLED_BACK: &str = "rolled-back";
/// A journal that didn't fit is renamed to `put-back.rejected-<stamp>.json`.
const REJECTED_PREFIX: &str = "put-back.rejected-";
/// Main's `skills/` children that are not personal skills (besides dot names).
const NOT_PERSONAL: [&str; 1] = ["synced"];
/// Never read, copied or listed, at any depth.
const NEVER_COPIED: [&str; 2] = [".claude.json", ".credentials.json"];
/// The prefix of the folders Put back builds and sets aside beside their place.
const PUT_BACK_PREFIX: &str = ".plyloft-put-back-";
const PHASE_SWAPPING: &str = "swapping";
const PHASE_PLACED: &str = "placed";

static LOCK: Mutex<()> = Mutex::new(());

fn lock() -> MutexGuard<'static, ()> {
    LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// A link found in a copied tree, kept as a link: `path` is `/`-separated,
/// from the copy's root (`memory/<key>/…` or `skills/<name>/…`); `target` is
/// what the link said, as written.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LinkEntry {
    pub path: String,
    pub target: String,
}

/// `manifest.json`. The first six fields are the plan's (§4); the rest say
/// what the copy holds.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub version: u32,
    #[serde(default)]
    pub workspace_id: String,
    #[serde(default)]
    pub project_name: String,
    /// The project's keys under `projects/`.
    #[serde(default)]
    pub keys: Vec<String>,
    /// The secondary account's id the Continue on went to, when there is one.
    #[serde(default)]
    pub account: Option<String>,
    /// RFC 3339, UTC.
    pub made_at: String,
    /// [`REASON_CONTINUE_ON`] or [`REASON_PUT_BACK`].
    #[serde(default = "continue_on")]
    pub reason: String,
    /// The keys whose `memory` folder was there and is in the copy.
    #[serde(default)]
    pub memory: Vec<String>,
    /// The personal skills in the copy, by name.
    #[serde(default)]
    pub skills: Vec<String>,
    #[serde(default)]
    pub links: Vec<LinkEntry>,
    /// The size of every file in the copy, added up.
    #[serde(default)]
    pub bytes: u64,
    /// In a copy made by Put back: what that Put back took out of Main, by
    /// path in the copy (`memory/<key>`, `skills/<name>`), now kept under
    /// `replaced/`.
    #[serde(default)]
    pub replaced: Vec<String>,
    /// In a copy made by Put back: what a recovery of that Put back found at
    /// Main's places and took out (it may hold memory written meanwhile),
    /// now kept under `rolled-back/`.
    #[serde(default)]
    pub rolled_back: Vec<String>,
}

/// What [`recover_report_in`] found.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Recovered {
    /// No journal: nothing to do.
    Nothing,
    /// A Put back stopped before every item was in place: undone.
    Undone,
    /// A Put back stopped after: finished.
    Finished,
    /// The journal couldn't be parsed or named paths that are not Put back's
    /// own: renamed to `put-back.rejected-<stamp>.json`, Main untouched.
    /// The caller shows or logs this as a warning that names the copy
    /// holding the state before ([`rejected_kept_in`]).
    Rejected,
}

fn continue_on() -> String {
    REASON_CONTINUE_ON.to_string()
}

/// One copy, as the Safety copies sheet lists it.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SafetyCopy {
    pub stamp: String,
    #[serde(flatten)]
    pub manifest: Manifest,
}

/// What a copy is made of: the project's keys and who it is for.
#[derive(Clone, Copy, Debug)]
pub struct CopyOf<'a> {
    pub workspace_id: &'a str,
    pub project_name: &'a str,
    pub keys: &'a [String],
    /// The secondary account's id.
    pub account: Option<&'a str>,
}

/// Why a call failed. The words are the caller's: `Make` → S44; `NotFound`
/// and `PutBack` → S47. `PutBackPartial` must not be shown as "Nothing was
/// changed". The text inside is for the log only.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    /// No copy was made; the switch must not start.
    Make(String),
    /// No such copy (or its manifest can't be read).
    NotFound,
    /// Put back failed and nothing was changed.
    PutBack(String),
    /// Put back failed and its undo failed too: Main may be half put back.
    /// `kept` is the copy that holds the state before; the journal stays,
    /// so [`recover_in`] tries again.
    PutBackPartial { kept: String },
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::Make(e) => write!(f, "safety copy not made: {e}"),
            Error::NotFound => write!(f, "safety copy not found"),
            Error::PutBack(e) => write!(f, "safety copy not put back: {e}"),
            Error::PutBackPartial { kept } => {
                write!(f, "safety copy put back only in part; the state before is in safety copy {kept}")
            }
        }
    }
}

/// `<config_dir>/ai-accounts/safety-copies`. Outside `ai-accounts/claude/`,
/// so no account reader ever sees it.
pub fn root_in(config_dir: &Path) -> PathBuf {
    config_dir.join(crate::ai_accounts::ACCOUNTS_DIR).join(FOLDER)
}

/// Makes a copy of the project's memory and of Main's personal skills, then
/// deletes old copies ([`prune_in`]). Returns the new copy's stamp. On error
/// nothing is left behind and the caller must not start the switch.
pub fn make_in(config_dir: &Path, main_dir: &Path, of: &CopyOf, now: DateTime<Utc>) -> Result<String, Error> {
    let _guard = lock();
    let stamp = make_copy(config_dir, main_dir, of, REASON_CONTINUE_ON, now).map_err(Error::Make)?;
    prune_locked(config_dir, now);
    Ok(stamp)
}

/// Every readable copy, newest first.
pub fn list_in(config_dir: &Path) -> Vec<SafetyCopy> {
    let Ok(entries) = fs::read_dir(root_in(config_dir)) else { return Vec::new() };
    let mut found: Vec<(DateTime<Utc>, SafetyCopy)> = entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter_map(|entry| {
            let stamp = entry.file_name().to_str().filter(|s| valid_stamp(s))?.to_string();
            let manifest = read_manifest(&entry.path())?;
            let made = parse_time(&manifest.made_at)?;
            Some((made, SafetyCopy { stamp, manifest }))
        })
        .collect();
    found.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.stamp.cmp(&a.1.stamp)));
    found.into_iter().map(|(_, copy)| copy).collect()
}

/// Puts the copy `stamp` back into Main: first a new copy of what is there
/// now ([`REASON_PUT_BACK`]), then each memory folder and skill the copy
/// holds replaces the one there. All or nothing. Returns the new copy's
/// stamp. An unfinished earlier Put back is recovered first.
pub fn put_back_in(config_dir: &Path, main_dir: &Path, stamp: &str, now: DateTime<Utc>) -> Result<String, Error> {
    let _guard = lock();
    if !valid_stamp(stamp) {
        return Err(Error::NotFound);
    }
    recover_locked(config_dir, main_dir)?;
    let root = root_in(config_dir);
    if exists(&root.join(JOURNAL)) {
        // An earlier Put back could not be finished; never write over its journal.
        let kept = read_journal(&root).map(|journal| journal.kept).unwrap_or_default();
        return Err(Error::PutBackPartial { kept });
    }
    let copy_dir = root.join(stamp);
    if is_link(&copy_dir) {
        return Err(Error::NotFound);
    }
    let manifest = read_manifest(&copy_dir).ok_or(Error::NotFound)?;
    if manifest.version > VERSION {
        return Err(Error::PutBack(format!("the copy was made by a newer Plyloft (version {})", manifest.version)));
    }
    let items = plan_items(main_dir, &copy_dir, &manifest).map_err(Error::PutBack)?;
    let created = missing_parents(main_dir, &items);
    let mut keys = manifest.keys.clone();
    for key in &manifest.memory {
        if !keys.contains(key) {
            keys.push(key.clone());
        }
    }
    let of = CopyOf {
        workspace_id: &manifest.workspace_id,
        project_name: &manifest.project_name,
        keys: &keys,
        account: manifest.account.as_deref(),
    };
    let kept = make_copy(config_dir, main_dir, &of, REASON_PUT_BACK, now).map_err(Error::PutBack)?;
    let mut journal = Journal {
        version: VERSION,
        source: stamp.to_string(),
        kept: kept.clone(),
        phase: PHASE_SWAPPING.to_string(),
        items,
        created,
    };
    if let Err(e) = write_journal(&root, &journal) {
        let _ = remove_tree(&root.join(&kept));
        return Err(Error::PutBack(format!("write the journal: {e}")));
    }
    match swap(&copy_dir, &manifest.links, &journal) {
        SwapEnd::Done => {}
        SwapEnd::Undone(error) => {
            // Nothing changed: the new copy would only be a duplicate.
            let _ = fs::remove_file(root.join(JOURNAL));
            let _ = remove_tree(&root.join(&kept));
            return Err(Error::PutBack(error));
        }
        SwapEnd::Stuck(error) => {
            log::error!("safety copies: Put back of {stamp} failed and its undo did not finish: {error}");
            return Err(Error::PutBackPartial { kept });
        }
        SwapEnd::Crashed => return Err(Error::PutBack("stopped (test)".to_string())),
    }
    journal.phase = PHASE_PLACED.to_string();
    if let Err(e) = write_journal(&root, &journal) {
        log::warn!("safety copies: couldn't mark Put back of {stamp} as placed: {e}");
    }
    if crash("crash-finish") {
        return Err(Error::PutBack("stopped (test)".to_string()));
    }
    finish(&root, &mut journal);
    // Normally `kept`; `finish` names a fresh copy only if that one vanished.
    Ok(journal.kept)
}

/// Finishes or undoes a Put back that Plyloft stopped in the middle, from
/// its journal: before every item was in place, each one goes back as it
/// was; after, what it replaced moves into the new copy. Only the paths the
/// journal names are touched. `Ok(false)` when there was nothing to do.
/// Call it at launch, before [`prune_in`].
pub fn recover_in(config_dir: &Path, main_dir: &Path) -> Result<bool, Error> {
    recover_report_in(config_dir, main_dir).map(|found| found != Recovered::Nothing)
}

/// [`recover_in`], saying what it found.
pub fn recover_report_in(config_dir: &Path, main_dir: &Path) -> Result<Recovered, Error> {
    let _guard = lock();
    recover_locked(config_dir, main_dir)
}

/// Deletes copies made more than [`KEEP_DAYS`] before `now` (by the
/// manifest's time, else the folder's), except the newest [`KEEP_NEWEST`]
/// and the two copies an unfinished Put back names; and `.making-` folders a
/// crash left. A time in the future is never old. Returns how many copies
/// were deleted.
pub fn prune_in(config_dir: &Path, now: DateTime<Utc>) -> usize {
    let _guard = lock();
    prune_locked(config_dir, now)
}

// ── Making a copy ──────────────────────────────────────────────────────

/// What a copy is being filled with, as the walk goes.
struct Fill<'a> {
    links: Vec<LinkEntry>,
    bytes: u64,
    /// The newest copy, whose unchanged files are hard-linked.
    previous: Option<&'a Path>,
    /// The test failure point for each file.
    point: &'static str,
}

fn make_copy(config_dir: &Path, main_dir: &Path, of: &CopyOf, reason: &str, now: DateTime<Utc>) -> Result<String, String> {
    let mut keys: Vec<String> = Vec::new();
    for key in of.keys {
        if !valid_key(key) {
            return Err(format!("not a project key: {key:?}"));
        }
        if !keys.contains(key) {
            keys.push(key.clone());
        }
    }
    let root = root_in(config_dir);
    fs::create_dir_all(&root).map_err(|e| format!("create {}: {e}", root.display()))?;
    let previous = list_in(config_dir).first().map(|copy| root.join(&copy.stamp));
    let stamp = new_stamp(&root, now);
    let building = root.join(format!("{MAKING_PREFIX}{stamp}"));
    fs::create_dir(&building).map_err(|e| format!("create {}: {e}", building.display()))?;
    let mut fill = Fill { links: Vec::new(), bytes: 0, previous: previous.as_deref(), point: "copy" };
    let made = fill_copy(&building, main_dir, &keys, &mut fill).and_then(|(memory, skills)| {
        sync_dir(&building).map_err(|e| format!("flush the copy: {e}"))?;
        let manifest = Manifest {
            version: VERSION,
            workspace_id: of.workspace_id.to_string(),
            project_name: of.project_name.to_string(),
            keys: keys.clone(),
            account: of.account.map(str::to_string),
            made_at: now.to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
            reason: reason.to_string(),
            memory,
            skills,
            links: std::mem::take(&mut fill.links),
            bytes: fill.bytes,
            replaced: Vec::new(),
            rolled_back: Vec::new(),
        };
        crate::atomic::write_atomic_json(&building.join(MANIFEST), &manifest)?;
        crate::platform::rename(&building, &root.join(&stamp)).map_err(|e| format!("finish the copy: {e}"))?;
        let _ = sync_dir(&root);
        Ok(())
    });
    match made {
        Ok(()) => Ok(stamp),
        Err(e) => {
            let _ = remove_tree(&building);
            Err(e)
        }
    }
}

/// Fills `building`; returns the keys whose memory it copied and the skills.
fn fill_copy(building: &Path, main_dir: &Path, keys: &[String], fill: &mut Fill) -> Result<(Vec<String>, Vec<String>), String> {
    let mut memory = Vec::new();
    for key in keys {
        let project = main_dir.join(PROJECTS).join(key);
        // A project folder that is a link is not read through.
        if is_link(&project) || !project.is_dir() {
            continue;
        }
        let source = project.join(MEMORY);
        match fs::symlink_metadata(&source) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
            Err(e) => return Err(format!("read {}: {e}", source.display())),
            Ok(_) => {}
        }
        copy_entry(&source, &building.join(MEMORY).join(key), &format!("{MEMORY}/{key}"), fill)
            .map_err(|e| format!("copy {}: {e}", source.display()))?;
        memory.push(key.clone());
    }
    let mut skills = Vec::new();
    let skills_dir = main_dir.join(SKILLS);
    if !is_link(&skills_dir) && skills_dir.is_dir() {
        let read = |e: io::Error| format!("read {}: {e}", skills_dir.display());
        let mut names = Vec::new();
        for entry in fs::read_dir(&skills_dir).map_err(read)? {
            let name = entry.map_err(read)?.file_name();
            let name = name.into_string().map_err(|name| format!("a skill's name is not UTF-8: {name:?}"))?;
            if is_personal_skill(&name) {
                names.push(name);
            }
        }
        names.sort();
        for name in names {
            let source = skills_dir.join(&name);
            copy_entry(&source, &building.join(SKILLS).join(&name), &format!("{SKILLS}/{name}"), fill)
                .map_err(|e| format!("copy {}: {e}", source.display()))?;
            skills.push(name);
        }
    }
    Ok((memory, skills))
}

/// Copies `src` to `dst` without following any link: a link is written down
/// in `fill.links` (at `rel`) and not copied; a folder is walked; a file is
/// copied; anything else is skipped. `.claude.json` and `.credentials.json`
/// are skipped at any depth. A name that is not UTF-8 is an error.
fn copy_entry(src: &Path, dst: &Path, rel: &str, fill: &mut Fill) -> io::Result<()> {
    let kind = fs::symlink_metadata(src)?.file_type();
    if kind.is_symlink() {
        let target = crate::platform::read_link(src)?;
        let target = target
            .to_str()
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "a link's target is not UTF-8"))?;
        fill.links.push(LinkEntry { path: rel.to_string(), target: target.to_string() });
        return Ok(());
    }
    if kind.is_dir() {
        fs::create_dir_all(dst)?;
        let mut children: Vec<_> = fs::read_dir(src)?.collect::<io::Result<Vec<_>>>()?;
        children.sort_by_key(|entry| entry.file_name());
        for child in children {
            let name = child.file_name();
            let Some(name) = name.to_str() else {
                return Err(io::Error::new(io::ErrorKind::InvalidData, format!("a file name is not UTF-8: {name:?}")));
            };
            if NEVER_COPIED.contains(&name) {
                continue;
            }
            copy_entry(&child.path(), &dst.join(name), &format!("{rel}/{name}"), fill)?;
        }
        return sync_dir(dst);
    }
    if kind.is_file() {
        hook(fill.point)?;
        let previous = fill.previous.map(|root| root.join(rel_path(rel)));
        fill.bytes += copy_file(src, dst, previous.as_deref())?;
    }
    Ok(())
}

/// Copies one file and flushes it to the disk, keeping its modified time
/// and permissions. When `previous` has the same size and modified time and
/// holds exactly the same bytes, it is hard-linked instead; any error there
/// falls back to a copy. Returns the file's size.
fn copy_file(src: &Path, dst: &Path, previous: Option<&Path>) -> io::Result<u64> {
    let meta = fs::metadata(src)?;
    let size = meta.len();
    let modified = meta.modified().ok();
    if let (Some(previous), Some(modified)) = (previous, modified) {
        // Bytes are compared only when size and modified time already match.
        let same = fs::symlink_metadata(previous).is_ok_and(|p| {
            p.file_type().is_file() && p.len() == size && p.modified().ok() == Some(modified)
        }) && same_bytes(src, previous).unwrap_or(false);
        if same && fs::hard_link(previous, dst).is_ok() {
            return Ok(size);
        }
    }
    let mut input = fs::File::open(src)?;
    let mut output = fs::OpenOptions::new().write(true).create_new(true).open(dst)?;
    io::copy(&mut input, &mut output)?;
    if let Some(modified) = modified {
        // Best effort: without it the next copy only copies instead of linking.
        let _ = output.set_modified(modified);
    }
    sync_file(&output)?;
    drop(output);
    // Last: a read-only file can't be opened for writing afterwards.
    fs::set_permissions(dst, meta.permissions())?;
    Ok(size)
}

/// Whether two files hold the same bytes, read side by side.
fn same_bytes(a: &Path, b: &Path) -> io::Result<bool> {
    fn fill(file: &mut fs::File, buf: &mut [u8]) -> io::Result<usize> {
        use std::io::Read;
        let mut total = 0;
        while total < buf.len() {
            let n = file.read(&mut buf[total..])?;
            if n == 0 {
                break;
            }
            total += n;
        }
        Ok(total)
    }
    let (mut x, mut y) = (fs::File::open(a)?, fs::File::open(b)?);
    let (mut bx, mut by) = (vec![0u8; 64 * 1024], vec![0u8; 64 * 1024]);
    loop {
        let (n, m) = (fill(&mut x, &mut bx)?, fill(&mut y, &mut by)?);
        if n != m || bx[..n] != by[..m] {
            return Ok(false);
        }
        if n == 0 {
            return Ok(true);
        }
    }
}

// ── Putting a copy back ────────────────────────────────────────────────

/// One thing Put back replaces: `rel` in the copy, `live` in Main, built at
/// `staged` beside it, and the one there now moved to `aside` meanwhile.
/// `had_live`: something was at `live` when Put back started.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Item {
    rel: String,
    live: PathBuf,
    staged: PathBuf,
    aside: PathBuf,
    had_live: bool,
}

/// `put-back.json`: written before Put back touches Main, removed when it is
/// done or undone.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Journal {
    version: u32,
    /// The copy being put back.
    source: String,
    /// The copy of the state before.
    kept: String,
    /// [`PHASE_SWAPPING`] until every item is in place, then [`PHASE_PLACED`].
    phase: String,
    items: Vec<Item>,
    /// Folders in Main that Put back creates (parents first).
    #[serde(default)]
    created: Vec<PathBuf>,
}

fn write_journal(root: &Path, journal: &Journal) -> Result<(), String> {
    crate::atomic::write_atomic_json(&root.join(JOURNAL), journal)
}

fn read_journal(root: &Path) -> Option<Journal> {
    serde_json::from_str(&fs::read_to_string(root.join(JOURNAL)).ok()?).ok()
}

/// Checks the copy's manifest against what it holds and where it goes, and
/// names every path, before anything is written.
fn plan_items(main_dir: &Path, copy_dir: &Path, manifest: &Manifest) -> Result<Vec<Item>, String> {
    let tag = uuid::Uuid::new_v4().simple().to_string()[..8].to_string();
    let mut items: Vec<Item> = Vec::new();
    let mut place = |rel: String, parent: PathBuf, name: &str| {
        if items.iter().any(|item| item.rel == rel) {
            return;
        }
        let n = items.len();
        let live = parent.join(name);
        items.push(Item {
            had_live: exists(&live),
            live,
            staged: parent.join(format!("{PUT_BACK_PREFIX}{tag}-{n}")),
            aside: parent.join(format!("{PUT_BACK_PREFIX}old-{tag}-{n}")),
            rel,
        });
    };
    for key in &manifest.memory {
        if !valid_key(key) {
            return Err(format!("not a project key: {key:?}"));
        }
        let projects = main_dir.join(PROJECTS);
        let project = projects.join(key);
        if is_link(&projects) || is_link(&project) {
            return Err(format!("{} is a link; nothing is written through it", project.display()));
        }
        place(format!("{MEMORY}/{key}"), project, MEMORY);
    }
    if !manifest.skills.is_empty() && is_link(&main_dir.join(SKILLS)) {
        return Err("Main's skills folder is a link; nothing is written through it".to_string());
    }
    for name in &manifest.skills {
        if !is_personal_skill(name) || !valid_name(name) {
            return Err(format!("not a personal skill: {name:?}"));
        }
        place(format!("{SKILLS}/{name}"), main_dir.join(SKILLS), name);
    }
    for link in &manifest.links {
        if !valid_rel(&link.path) {
            return Err(format!("a link's path is not safe: {:?}", link.path));
        }
        let belongs = items
            .iter()
            .any(|item| link.path == item.rel || link.path.starts_with(&format!("{}/", item.rel)));
        if !belongs {
            return Err(format!("a link belongs to nothing in the copy: {:?}", link.path));
        }
    }
    for item in &items {
        let held = manifest.links.iter().any(|link| link.path == item.rel)
            || fs::symlink_metadata(copy_dir.join(rel_path(&item.rel))).is_ok_and(|m| !m.file_type().is_symlink());
        if !held {
            return Err(format!("the copy is missing {}", item.rel));
        }
    }
    Ok(items)
}

/// The folders between `main_dir` and the items' places that are not there
/// yet, parents first.
fn missing_parents(main_dir: &Path, items: &[Item]) -> Vec<PathBuf> {
    let mut missing: Vec<PathBuf> = Vec::new();
    for item in items {
        let mut at = item.live.parent();
        while let Some(path) = at {
            if path == main_dir || exists(path) {
                break;
            }
            if !missing.iter().any(|known| known == path) {
                missing.push(path.to_path_buf());
            }
            at = path.parent();
        }
    }
    missing.sort_by_key(|path| path.components().count());
    missing
}

enum Step {
    Aside(usize),
    Placed(usize),
}

enum SwapEnd {
    Done,
    /// Failed, and every step was undone: nothing changed.
    Undone(String),
    /// Failed, and an undo step failed too.
    Stuck(String),
    /// A test stopped it as a crash would: nothing undone.
    #[cfg_attr(not(test), allow(dead_code))]
    Crashed,
}

/// Builds every item beside its place, then swaps them in by rename. On an
/// error undoes every swap and removes what it built.
fn swap(copy_dir: &Path, links: &[LinkEntry], journal: &Journal) -> SwapEnd {
    let items = &journal.items;
    let mut done: Vec<Step> = Vec::new();
    let result = (|| -> io::Result<bool> {
        for dir in &journal.created {
            if !exists(dir) {
                fs::create_dir(dir)?;
            }
        }
        for item in items {
            build(copy_dir, links, item)?;
        }
        for (i, item) in items.iter().enumerate() {
            if exists(&item.live) {
                hook("place")?;
                crate::platform::rename(&item.live, &item.aside)?;
                done.push(Step::Aside(i));
            }
            hook("place")?;
            crate::platform::rename(&item.staged, &item.live)?;
            done.push(Step::Placed(i));
            if crash("crash-place") {
                return Ok(true);
            }
        }
        Ok(false)
    })();
    let error = match result {
        Ok(false) => return SwapEnd::Done,
        Ok(true) => return SwapEnd::Crashed,
        Err(error) => error.to_string(),
    };
    let mut clean = true;
    // An item whose placed copy couldn't be taken out keeps its set-aside
    // one aside: never moved onto (or into) what is at its place.
    let mut stuck: Vec<usize> = Vec::new();
    for step in done.iter().rev() {
        let (i, from, to) = match *step {
            Step::Placed(i) => (i, &items[i].live, &items[i].staged),
            Step::Aside(i) if stuck.contains(&i) => continue,
            Step::Aside(i) => (i, &items[i].aside, &items[i].live),
        };
        if let Err(e) = hook("undo").and_then(|()| crate::platform::rename(from, to)) {
            log::error!("safety copies: undoing a Put back step failed: {e}");
            clean = false;
            stuck.push(i);
        }
    }
    if !clean {
        return SwapEnd::Stuck(error);
    }
    for item in items {
        if remove_tree(&item.staged).is_err() {
            clean = false;
        }
    }
    for dir in journal.created.iter().rev() {
        let _ = fs::remove_dir(dir);
    }
    if clean {
        SwapEnd::Undone(error)
    } else {
        SwapEnd::Stuck(error)
    }
}

/// Builds `item` at its `staged` path from the copy: the tree, then its
/// links. Links in the copy's tree itself are not followed or copied.
fn build(copy_dir: &Path, links: &[LinkEntry], item: &Item) -> io::Result<()> {
    if let Some(link) = links.iter().find(|link| link.path == item.rel) {
        hook("stage")?;
        return crate::platform::link(Path::new(&link.target), &item.staged);
    }
    let mut fill = Fill { links: Vec::new(), bytes: 0, previous: None, point: "stage" };
    copy_entry(&copy_dir.join(rel_path(&item.rel)), &item.staged, &item.rel, &mut fill)?;
    let prefix = format!("{}/", item.rel);
    let mut nested: Vec<&LinkEntry> = links.iter().filter(|link| link.path.starts_with(&prefix)).collect();
    nested.sort_by_key(|link| link.path.matches('/').count());
    for link in nested {
        let at = item.staged.join(rel_path(&link.path[prefix.len()..]));
        if let Some(parent) = at.parent() {
            fs::create_dir_all(parent)?;
        }
        hook("stage")?;
        crate::platform::link(Path::new(&link.target), &at)?;
    }
    Ok(())
}

/// After every item is in place: moves what Put back replaced into the new
/// copy, under `replaced/`, and records it there; then removes the journal.
/// Something that can't be moved stays where it is, and so does the
/// journal, for the next try.
fn finish(root: &Path, journal: &mut Journal) {
    let items = journal.items.clone();
    let mut keeper = Keeper { root, journal: &mut *journal };
    let mut left = false;
    for item in &items {
        if exists(&item.staged) {
            let _ = remove_tree(&item.staged);
        }
        if !exists(&item.aside) {
            continue;
        }
        if let Err(e) = keeper.keep(REPLACED, &item.rel, &item.aside) {
            log::warn!("safety copies: couldn't keep {} in copy {}: {e}", item.aside.display(), keeper.journal.kept);
            left = true;
        }
    }
    record(&root.join(&journal.kept), |_| {});
    if !left {
        let _ = fs::remove_file(root.join(JOURNAL));
    }
}

/// Moves what Put back or its recovery takes out of Main into the copy the
/// journal names (`kept`). When that copy is missing or can't be read, a
/// fresh one is made to take it (reason `putBack`, with its manifest) and
/// the journal names it from then on, so a Put back is never stuck for
/// want of a place to keep things.
struct Keeper<'a> {
    root: &'a Path,
    journal: &'a mut Journal,
}

impl Keeper<'_> {
    fn keep(&mut self, under: &str, rel: &str, from: &Path) -> io::Result<String> {
        hook("keep")?;
        let dir = self.dir()?;
        keep_in(&dir, under, rel, from)
    }

    fn dir(&mut self) -> io::Result<PathBuf> {
        let dir = self.root.join(&self.journal.kept);
        if !is_link(&dir) && dir.is_dir() && read_manifest(&dir).is_some() {
            return Ok(dir);
        }
        let stamp = fresh_copy(self.root, &self.journal.source)?;
        log::warn!("safety copies: copy {} is missing; copy {stamp} keeps what Put back takes out instead", self.journal.kept);
        self.journal.kept = stamp;
        if let Err(e) = write_journal(self.root, self.journal) {
            log::warn!("safety copies: couldn't name copy {} in the journal: {e}", self.journal.kept);
        }
        Ok(self.root.join(&self.journal.kept))
    }
}

/// An empty copy made by Put back, described like the copy `source` it puts
/// back (when that can be read). Returns its stamp.
fn fresh_copy(root: &Path, source: &str) -> io::Result<String> {
    let like = read_manifest(&root.join(source));
    let now = Utc::now();
    let stamp = new_stamp(root, now);
    let building = root.join(format!("{MAKING_PREFIX}{stamp}"));
    fs::create_dir(&building)?;
    let manifest = Manifest {
        version: VERSION,
        workspace_id: like.as_ref().map(|m| m.workspace_id.clone()).unwrap_or_default(),
        project_name: like.as_ref().map(|m| m.project_name.clone()).unwrap_or_default(),
        keys: like.as_ref().map(|m| m.keys.clone()).unwrap_or_default(),
        account: like.as_ref().and_then(|m| m.account.clone()),
        made_at: now.to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
        reason: REASON_PUT_BACK.to_string(),
        memory: Vec::new(),
        skills: Vec::new(),
        links: Vec::new(),
        bytes: 0,
        replaced: Vec::new(),
        rolled_back: Vec::new(),
    };
    let made = crate::atomic::write_atomic_json(&building.join(MANIFEST), &manifest)
        .map_err(io::Error::other)
        .and_then(|()| crate::platform::rename(&building, &root.join(&stamp)));
    match made {
        Ok(()) => Ok(stamp),
        Err(e) => {
            let _ = remove_tree(&building);
            Err(e)
        }
    }
}

/// Moves `from` into `<kept_dir>/<under>/<rel>` (with `-2`, `-3`… when that
/// is taken) and returns the path it got there, from `<under>`.
fn keep_in(kept_dir: &Path, under: &str, rel: &str, from: &Path) -> io::Result<String> {
    let mut name = rel.to_string();
    let mut n = 1;
    while exists(&kept_dir.join(under).join(rel_path(&name))) {
        n += 1;
        name = format!("{rel}-{n}");
    }
    let to = kept_dir.join(under).join(rel_path(&name));
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    crate::platform::rename(from, &to)?;
    Ok(name)
}

/// Brings the manifest of the copy at `kept_dir` up to date with what is
/// really in its `replaced/` and `rolled-back/` folders, so an earlier
/// manifest write that failed loses nothing.
fn record(kept_dir: &Path, change: impl FnOnce(&mut Manifest)) {
    let Some(mut manifest) = read_manifest(kept_dir) else { return };
    let before = manifest.clone();
    change(&mut manifest);
    for (under, list) in [(REPLACED, &mut manifest.replaced), (ROLLED_BACK, &mut manifest.rolled_back)] {
        for rel in held_under(&kept_dir.join(under)) {
            if !list.contains(&rel) {
                list.push(rel);
            }
        }
    }
    if manifest != before {
        if let Err(e) = crate::atomic::write_atomic_json(&kept_dir.join(MANIFEST), &manifest) {
            log::warn!("safety copies: couldn't record what {} keeps: {e}", kept_dir.display());
        }
    }
}

/// What a `replaced/` or `rolled-back/` folder holds, as `memory/<key>` and
/// `skills/<name>`, sorted.
fn held_under(dir: &Path) -> Vec<String> {
    let mut found = Vec::new();
    for kind in [MEMORY, SKILLS] {
        let Ok(entries) = fs::read_dir(dir.join(kind)) else { continue };
        for entry in entries.flatten() {
            if let Some(name) = entry.file_name().to_str() {
                found.push(format!("{kind}/{name}"));
            }
        }
    }
    found.sort();
    found
}

fn recover_locked(config_dir: &Path, main_dir: &Path) -> Result<Recovered, Error> {
    let root = root_in(config_dir);
    let path = root.join(JOURNAL);
    let text = match fs::read_to_string(&path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Recovered::Nothing),
        // Maybe only for now (a disk, a lock): left for the next launch.
        Err(e) => return Err(Error::PutBack(format!("read the journal: {e}"))),
        Ok(text) => text,
    };
    let mut journal: Journal = match serde_json::from_str(&text) {
        Ok(journal) => journal,
        Err(e) => return reject(&root, &format!("could not be parsed ({e})")),
    };
    if !journal_is_ours(main_dir, &journal) {
        return reject(&root, "names paths that are not Put back's own");
    }
    if journal.phase == PHASE_PLACED {
        finish(&root, &mut journal);
        return Ok(Recovered::Finished);
    }
    let items = journal.items.clone();
    let mut keeper = Keeper { root: &root, journal: &mut journal };
    let mut clean = true;
    for item in items.iter().rev() {
        if let Err(e) = roll_back(item, &mut keeper) {
            log::error!("safety copies: couldn't undo {} at launch: {e}", item.rel);
            clean = false;
        }
    }
    record(&root.join(&journal.kept), |_| {});
    for dir in journal.created.iter().rev() {
        // Only an empty folder: never anything in it.
        let _ = fs::remove_dir(dir);
    }
    if !clean {
        return Err(Error::PutBackPartial { kept: journal.kept });
    }
    let _ = fs::remove_file(&path);
    Ok(Recovered::Undone)
}

/// A journal that can't be parsed or doesn't fit: renamed out of the way so
/// it never blocks Put back, and Main is not touched.
fn reject(root: &Path, why: &str) -> Result<Recovered, Error> {
    let base = format!("{REJECTED_PREFIX}{}", Utc::now().format("%Y%m%d-%H%M%S%3f"));
    let mut name = format!("{base}.json");
    let mut n = 1;
    while exists(&root.join(&name)) {
        n += 1;
        name = format!("{base}-{n}.json");
    }
    crate::platform::rename(&root.join(JOURNAL), &root.join(&name))
        .map_err(|e| Error::PutBack(format!("set aside a journal that {why}: {e}")))?;
    log::warn!("safety copies: a Put back journal {why}; set aside as {name}, nothing in Main touched");
    Ok(Recovered::Rejected)
}

/// The journals set aside, newest first, that can be parsed.
fn rejected_journals(root: &Path) -> Vec<Journal> {
    let Ok(entries) = fs::read_dir(root) else { return Vec::new() };
    let mut names: Vec<String> = entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file()))
        .filter_map(|entry| entry.file_name().to_str().map(str::to_string))
        .filter(|name| name.starts_with(REJECTED_PREFIX))
        .collect();
    names.sort();
    names.reverse();
    names
        .iter()
        .filter_map(|name| serde_json::from_str(&fs::read_to_string(root.join(name)).ok()?).ok())
        .collect()
}

/// The copy named by the newest set-aside journal: the one that holds the
/// state from before that Put back. `None` when no set-aside journal names
/// one (or none can be parsed). For the warning after [`Recovered::Rejected`].
pub fn rejected_kept_in(config_dir: &Path) -> Option<String> {
    rejected_journals(&root_in(config_dir))
        .into_iter()
        .map(|journal| journal.kept)
        .find(|kept| valid_stamp(kept))
}

/// Puts one item back as it was before Put back started. Nothing at its
/// place is ever deleted: what is there (the copy's, or memory written into
/// it since) moves into the new copy, under `rolled-back/`.
fn roll_back(item: &Item, keeper: &mut Keeper) -> io::Result<()> {
    let set_aside = exists(&item.aside);
    let placed = exists(&item.live) && (set_aside || (!item.had_live && !exists(&item.staged)));
    if placed {
        keeper.keep(ROLLED_BACK, &item.rel, &item.live)?;
    }
    if set_aside {
        crate::platform::rename(&item.aside, &item.live)?;
    }
    // Put back's own build, never at Main's place: a copy of the copy.
    if exists(&item.staged) {
        remove_tree(&item.staged)?;
    }
    Ok(())
}

/// The one place in Main that `rel` names: `memory/<key>` is
/// `<main>/projects/<key>/memory`, `skills/<name>` is `<main>/skills/<name>`.
fn place_of(main_dir: &Path, rel: &str) -> Option<PathBuf> {
    let (kind, name) = rel.split_once('/')?;
    match kind {
        MEMORY if valid_key(name) => Some(main_dir.join(PROJECTS).join(name).join(MEMORY)),
        SKILLS if is_personal_skill(name) && valid_name(name) => Some(main_dir.join(SKILLS).join(name)),
        _ => None,
    }
}

/// The journal is Put back's own: each item's place is exactly where its
/// `rel` points, its built and set-aside folders sit beside it with Put
/// back's prefix, the folders it creates are the ones above those places,
/// and nothing on the way (`projects`, `projects/<key>`, `skills`) is a
/// link today.
fn journal_is_ours(main_dir: &Path, journal: &Journal) -> bool {
    let beside = |path: &Path, live: &Path| {
        path.parent() == live.parent()
            && path.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with(PUT_BACK_PREFIX))
    };
    let mut parents: Vec<PathBuf> = Vec::new();
    for item in &journal.items {
        let Some(place) = place_of(main_dir, &item.rel) else { return false };
        if item.live != place || !beside(&item.staged, &item.live) || !beside(&item.aside, &item.live) {
            return false;
        }
        let mut at = place.parent();
        while let Some(dir) = at {
            if dir == main_dir {
                break;
            }
            if is_link(dir) {
                return false;
            }
            parents.push(dir.to_path_buf());
            at = dir.parent();
        }
    }
    valid_stamp(&journal.source)
        && valid_stamp(&journal.kept)
        && journal.created.iter().all(|dir| parents.contains(dir))
}

// ── Old copies ─────────────────────────────────────────────────────────

fn prune_locked(config_dir: &Path, now: DateTime<Utc>) -> usize {
    let root = root_in(config_dir);
    let old = |at: Option<DateTime<Utc>>| at.is_some_and(|at| now - at > chrono::Duration::days(KEEP_DAYS));
    let modified_of = |entry: &fs::DirEntry| entry.metadata().ok().and_then(|m| m.modified().ok()).map(DateTime::<Utc>::from);
    // First, set-aside journals older than a copy may be are deleted; the
    // ones left keep the copies they name.
    if let Ok(entries) = fs::read_dir(&root) {
        for entry in entries.flatten() {
            let is_rejected = entry.file_type().is_ok_and(|kind| kind.is_file())
                && entry.file_name().to_string_lossy().starts_with(REJECTED_PREFIX);
            if is_rejected && old(modified_of(&entry)) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
    let Ok(entries) = fs::read_dir(&root) else { return 0 };
    let mut kept: Vec<String> = list_in(config_dir).into_iter().take(KEEP_NEWEST).map(|copy| copy.stamp).collect();
    for journal in read_journal(&root).into_iter().chain(rejected_journals(&root)) {
        kept.push(journal.source);
        kept.push(journal.kept);
    }
    let mut removed = 0;
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        let modified = modified_of(&entry);
        if !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            continue;
        }
        if name.starts_with(MAKING_PREFIX) {
            if modified.is_some_and(|at| now - at > chrono::Duration::hours(LEFTOVER_HOURS)) {
                let _ = remove_tree(&path);
            }
            continue;
        }
        if !valid_stamp(&name) || kept.contains(&name) {
            continue;
        }
        let made = read_manifest(&path).and_then(|m| parse_time(&m.made_at)).or(modified);
        if old(made) {
            match remove_tree(&path) {
                Ok(()) => removed += 1,
                Err(e) => log::warn!("safety copies: couldn't delete old copy {name}: {e}"),
            }
        }
    }
    removed
}

// ── Small helpers ──────────────────────────────────────────────────────

/// A personal skill's name: not `synced`, not a dot name (`.trash` included).
pub fn is_personal_skill(name: &str) -> bool {
    !name.is_empty() && !name.starts_with('.') && !NOT_PERSONAL.contains(&name)
}

/// One plain file name on this system: not empty, not `.` or `..`, and
/// nothing that would make a path step out of its folder (a separator, or
/// on Windows a drive's `:`). Any name read from this system's disk passes.
fn valid_name(name: &str) -> bool {
    #[cfg(windows)]
    let refused = |c: char| matches!(c, '/' | '\\' | ':' | '\0');
    #[cfg(not(windows))]
    let refused = |c: char| matches!(c, '/' | '\0');
    !name.is_empty() && name.len() <= 255 && name != "." && name != ".." && !name.chars().any(refused)
}

/// A project key under `projects/`: a plain name, not a dot name.
fn valid_key(key: &str) -> bool {
    valid_name(key) && !key.starts_with('.')
}

/// A `/`-separated path inside a copy, every part a plain name.
fn valid_rel(rel: &str) -> bool {
    rel.split('/').all(valid_name)
}

fn rel_path(rel: &str) -> PathBuf {
    rel.split('/').collect()
}

/// A stamp Plyloft makes: digits and `-` only.
fn valid_stamp(stamp: &str) -> bool {
    (1..=64).contains(&stamp.len())
        && stamp.bytes().all(|b| b.is_ascii_digit() || b == b'-')
        && !stamp.starts_with('-')
}

/// `YYYYMMDD-HHMMSSmmm`, with `-2`, `-3`… when that name is taken.
fn new_stamp(root: &Path, now: DateTime<Utc>) -> String {
    let base = now.format("%Y%m%d-%H%M%S%3f").to_string();
    let taken = |name: &str| exists(&root.join(name)) || exists(&root.join(format!("{MAKING_PREFIX}{name}")));
    if !taken(&base) {
        return base;
    }
    (2..).map(|n| format!("{base}-{n}")).find(|name| !taken(name)).unwrap_or(base)
}

fn read_manifest(dir: &Path) -> Option<Manifest> {
    let text = fs::read_to_string(dir.join(MANIFEST)).ok()?;
    serde_json::from_str(&text).ok()
}

fn parse_time(text: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(text).ok().map(|at| at.with_timezone(&Utc))
}

/// Something is at `path` (a link counts, whether or not it leads anywhere).
fn exists(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok()
}

fn is_link(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink())
}

/// Removes `path` without following a link: a link itself, a folder with
/// everything in it, or a file. Nothing there is not an error. On Windows a
/// read-only file inside refuses the removal; then the read-only flag is
/// taken off everything inside (links not followed) and it is tried again.
fn remove_tree(path: &Path) -> io::Result<()> {
    match remove_any(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        #[cfg(windows)]
        Err(first) => {
            clear_read_only(path);
            remove_any(path).map_err(|_| first)
        }
        other => other,
    }
}

fn remove_any(path: &Path) -> io::Result<()> {
    let kind = fs::symlink_metadata(path)?.file_type();
    if kind.is_symlink() {
        crate::platform::remove_link(path)
    } else if kind.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    }
}

/// Windows only: a read-only file can't be deleted there.
#[cfg(windows)]
#[allow(clippy::permissions_set_readonly_false)]
fn clear_read_only(path: &Path) {
    let Ok(meta) = fs::symlink_metadata(path) else { return };
    if meta.file_type().is_symlink() {
        return;
    }
    if meta.is_dir() {
        if let Ok(children) = fs::read_dir(path) {
            for child in children.flatten() {
                clear_read_only(&child.path());
            }
        }
    }
    let mut permissions = meta.permissions();
    if permissions.readonly() {
        permissions.set_readonly(false);
        let _ = fs::set_permissions(path, permissions);
    }
}

/// Flushes a copied file to the disk. Not under `cargo test`, as in
/// `atomic.rs`: no test can see a flush, and each one is slow.
fn sync_file(file: &fs::File) -> io::Result<()> {
    if cfg!(test) {
        return Ok(());
    }
    file.sync_all()
}

/// Flushes a folder's list of entries, so the files in it survive a crash.
/// Unix only (Windows has no folder flush); not under `cargo test`.
fn sync_dir(dir: &Path) -> io::Result<()> {
    #[cfg(unix)]
    if !cfg!(test) {
        fs::File::open(dir)?.sync_all()?;
    }
    let _ = dir;
    Ok(())
}

#[cfg(not(test))]
fn hook(_point: &'static str) -> io::Result<()> {
    Ok(())
}

#[cfg(test)]
fn hook(point: &'static str) -> io::Result<()> {
    fail_at::check(point)
}

/// Whether a test stops Plyloft here, as a crash would. Never outside tests.
#[cfg(not(test))]
fn crash(_point: &'static str) -> bool {
    false
}

#[cfg(test)]
fn crash(point: &'static str) -> bool {
    fail_at::check(point).is_err()
}

/// Tests make a step fail: `set("copy", 2)` lets two file copies through
/// and fails the third. Several points can be set at once, each failing
/// once. Points: `copy` (a file copied into a new copy),
/// `stage` (a file or link built for Put back), `place` (a Put back rename),
/// `undo` (a rename that undoes one), and the stops `crash-place` (after an
/// item is put in place) and `crash-finish` (before what was replaced is
/// moved into the new copy).
#[cfg(test)]
pub(crate) mod fail_at {
    use std::cell::RefCell;

    thread_local! {
        static AT: RefCell<Vec<(&'static str, usize)>> = const { RefCell::new(Vec::new()) };
    }

    pub fn set(point: &'static str, after: usize) {
        AT.with(|at| {
            let mut at = at.borrow_mut();
            at.retain(|(p, _)| *p != point);
            at.push((point, after));
        });
    }

    pub fn clear() {
        AT.with(|at| at.borrow_mut().clear());
    }

    pub fn check(point: &'static str) -> std::io::Result<()> {
        AT.with(|at| {
            let mut at = at.borrow_mut();
            let Some(i) = at.iter().position(|(p, _)| *p == point) else { return Ok(()) };
            if at[i].1 == 0 {
                at.remove(i);
                Err(std::io::Error::other(format!("test failure at {point}")))
            } else {
                at[i].1 -= 1;
                Ok(())
            }
        })
    }
}

#[cfg(test)]
#[path = "safety_copies_tests.rs"]
mod tests;
