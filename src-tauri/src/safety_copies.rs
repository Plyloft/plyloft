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
//! `.making-<stamp>` folder, its manifest written last (atomically), and only
//! then renamed to `<stamp>`, so a half-made copy is never listed. On any
//! error the half-made copy is removed and the caller must not start the
//! switch ([`Error::Make`], shown as S44).
//!
//! *Put back* ([`put_back_in`]) first makes a new copy of what is there now,
//! then replaces each memory folder and each skill the copy holds. It builds
//! everything beside its place first and swaps by rename; if any step fails,
//! every swap done so far is undone, so nothing changes ([`Error::PutBack`],
//! S47). Skills that exist now but are not in the copy are left alone.
//!
//! Copies older than [`KEEP_DAYS`] are deleted ([`prune_in`]): at each
//! [`make_in`] and once at launch.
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

/// The folder under `<app-config>/ai-accounts` that holds the copies.
pub const FOLDER: &str = "safety-copies";
/// The manifest inside each copy.
pub const MANIFEST: &str = "manifest.json";
/// The manifest's version. A reader takes any version and ignores keys it
/// doesn't know.
pub const VERSION: u32 = 1;
/// Copies older than this many days are deleted.
pub const KEEP_DAYS: i64 = 30;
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
/// Main's `skills/` children that are not personal skills (besides dot names).
const NOT_PERSONAL: [&str; 1] = ["synced"];
/// Never read, copied or listed, at any depth.
const NEVER_COPIED: [&str; 2] = [".claude.json", ".credentials.json"];
/// The prefix of the folders Put back builds and sets aside beside their place.
const PUT_BACK_PREFIX: &str = ".plyloft-put-back-";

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

/// Why a call failed. The words are the caller's: `Make` → S44, `PutBack`
/// and `NotFound` → S47. The text inside is for the log only.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    /// No copy was made; the switch must not start.
    Make(String),
    /// No such copy (or its manifest can't be read).
    NotFound,
    /// Put back failed; nothing was changed (unless the text says an undo
    /// step failed too).
    PutBack(String),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::Make(e) => write!(f, "safety copy not made: {e}"),
            Error::NotFound => write!(f, "safety copy not found"),
            Error::PutBack(e) => write!(f, "safety copy not put back: {e}"),
        }
    }
}

/// `<config_dir>/ai-accounts/safety-copies`. Outside `ai-accounts/claude/`,
/// so no account reader ever sees it.
pub fn root_in(config_dir: &Path) -> PathBuf {
    config_dir.join(crate::ai_accounts::ACCOUNTS_DIR).join(FOLDER)
}

/// Makes a copy of the project's memory and of Main's personal skills, then
/// deletes copies older than [`KEEP_DAYS`]. Returns the new copy's stamp.
/// On error nothing is left behind and the caller must not start the switch.
pub fn make_in(config_dir: &Path, main_dir: &Path, of: &CopyOf, now: DateTime<Utc>) -> Result<String, Error> {
    let stamp = make_copy(config_dir, main_dir, of, REASON_CONTINUE_ON, now).map_err(Error::Make)?;
    prune_in(config_dir, now);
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
/// stamp.
pub fn put_back_in(config_dir: &Path, main_dir: &Path, stamp: &str, now: DateTime<Utc>) -> Result<String, Error> {
    if !valid_stamp(stamp) {
        return Err(Error::NotFound);
    }
    let root = root_in(config_dir);
    let copy_dir = root.join(stamp);
    if is_link(&copy_dir) {
        return Err(Error::NotFound);
    }
    let manifest = read_manifest(&copy_dir).ok_or(Error::NotFound)?;
    let items = plan_items(main_dir, &copy_dir, &manifest).map_err(Error::PutBack)?;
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
    match swap(main_dir, &copy_dir, &manifest.links, &items) {
        Ok(()) => Ok(kept),
        Err((error, clean)) => {
            if clean {
                // Nothing changed: the new copy would only be a duplicate.
                let _ = remove_any(&root.join(&kept));
                Err(Error::PutBack(error))
            } else {
                Err(Error::PutBack(format!("{error}; the state before is kept in safety copy {kept}")))
            }
        }
    }
}

/// Deletes copies made more than [`KEEP_DAYS`] before `now` (by the
/// manifest's time, else the folder's), and `.making-` folders a crash left.
/// Returns how many copies were deleted.
pub fn prune_in(config_dir: &Path, now: DateTime<Utc>) -> usize {
    let Ok(entries) = fs::read_dir(root_in(config_dir)) else { return 0 };
    let mut removed = 0;
    for entry in entries.flatten() {
        if !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            continue;
        }
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        let modified = entry.metadata().ok().and_then(|m| m.modified().ok()).map(DateTime::<Utc>::from);
        if name.starts_with(MAKING_PREFIX) {
            if modified.is_some_and(|at| now - at > chrono::Duration::hours(LEFTOVER_HOURS)) {
                let _ = fs::remove_dir_all(&path);
            }
            continue;
        }
        if !valid_stamp(&name) {
            continue;
        }
        let made = read_manifest(&path).and_then(|m| parse_time(&m.made_at)).or(modified);
        if made.is_some_and(|at| now - at > chrono::Duration::days(KEEP_DAYS)) {
            match fs::remove_dir_all(&path) {
                Ok(()) => removed += 1,
                Err(e) => log::warn!("safety copies: couldn't delete old copy {name}: {e}"),
            }
        }
    }
    removed
}

// ── Making a copy ──────────────────────────────────────────────────────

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
    let stamp = new_stamp(&root, now);
    let building = root.join(format!("{MAKING_PREFIX}{stamp}"));
    fs::create_dir(&building).map_err(|e| format!("create {}: {e}", building.display()))?;
    let made = fill(&building, main_dir, &keys).and_then(|(memory, skills, links)| {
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
            links,
        };
        crate::atomic::write_atomic_json(&building.join(MANIFEST), &manifest)?;
        fs::rename(&building, root.join(&stamp)).map_err(|e| format!("finish the copy: {e}"))
    });
    match made {
        Ok(()) => Ok(stamp),
        Err(e) => {
            let _ = fs::remove_dir_all(&building);
            Err(e)
        }
    }
}

type Filled = (Vec<String>, Vec<String>, Vec<LinkEntry>);

fn fill(building: &Path, main_dir: &Path, keys: &[String]) -> Result<Filled, String> {
    let mut links = Vec::new();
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
        let rel = format!("{MEMORY}/{key}");
        copy_entry(&source, &building.join(MEMORY).join(key), &rel, &mut links, "copy")
            .map_err(|e| format!("copy {}: {e}", source.display()))?;
        memory.push(key.clone());
    }
    let mut skills = Vec::new();
    let skills_dir = main_dir.join(SKILLS);
    if !is_link(&skills_dir) && skills_dir.is_dir() {
        let mut names: Vec<String> = fs::read_dir(&skills_dir)
            .map_err(|e| format!("read {}: {e}", skills_dir.display()))?
            .flatten()
            .filter_map(|entry| entry.file_name().to_str().map(str::to_string))
            .filter(|name| is_personal_skill(name))
            .collect();
        names.sort();
        for name in names {
            let rel = format!("{SKILLS}/{name}");
            let source = skills_dir.join(&name);
            copy_entry(&source, &building.join(SKILLS).join(&name), &rel, &mut links, "copy")
                .map_err(|e| format!("copy {}: {e}", source.display()))?;
            skills.push(name);
        }
    }
    Ok((memory, skills, links))
}

/// Copies `src` to `dst` without following any link: a link is written down
/// in `links` (at `rel`) and not copied; a folder is walked; a file is
/// copied; anything else is skipped. `.claude.json` and `.credentials.json`
/// are skipped at any depth.
fn copy_entry(src: &Path, dst: &Path, rel: &str, links: &mut Vec<LinkEntry>, point: &'static str) -> io::Result<()> {
    let kind = fs::symlink_metadata(src)?.file_type();
    if kind.is_symlink() {
        let target = crate::platform::read_link(src)?;
        let target = target
            .to_str()
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "a link's target is not UTF-8"))?;
        links.push(LinkEntry { path: rel.to_string(), target: target.to_string() });
        return Ok(());
    }
    if kind.is_dir() {
        fs::create_dir_all(dst)?;
        let mut children: Vec<_> = fs::read_dir(src)?.collect::<io::Result<Vec<_>>>()?;
        children.sort_by_key(|entry| entry.file_name());
        for child in children {
            let name = child.file_name();
            let Some(name) = name.to_str() else {
                return Err(io::Error::new(io::ErrorKind::InvalidData, "a file name is not UTF-8"));
            };
            if NEVER_COPIED.contains(&name) {
                continue;
            }
            copy_entry(&child.path(), &dst.join(name), &format!("{rel}/{name}"), links, point)?;
        }
        return Ok(());
    }
    if kind.is_file() {
        hook(point)?;
        fs::copy(src, dst)?;
    }
    Ok(())
}

// ── Putting a copy back ────────────────────────────────────────────────

/// One thing Put back replaces: `rel` in the copy, `live` in Main, built at
/// `staged` beside it and the current one moved to `aside` meanwhile.
#[derive(Debug)]
struct Item {
    rel: String,
    live: PathBuf,
    staged: PathBuf,
    aside: PathBuf,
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
        items.push(Item {
            live: parent.join(name),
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

enum Step {
    Aside(usize),
    Placed(usize),
}

/// Builds every item beside its place, then swaps them in by rename. On an
/// error undoes every swap and removes what it built; the `bool` says
/// whether the undo went through whole.
fn swap(main_dir: &Path, copy_dir: &Path, links: &[LinkEntry], items: &[Item]) -> Result<(), (String, bool)> {
    let mut created: Vec<PathBuf> = Vec::new();
    let mut done: Vec<Step> = Vec::new();
    let result = (|| -> io::Result<()> {
        for item in items {
            if let Some(parent) = item.live.parent() {
                create_parents(main_dir, parent, &mut created)?;
            }
            build(copy_dir, links, item)?;
        }
        for (i, item) in items.iter().enumerate() {
            if fs::symlink_metadata(&item.live).is_ok() {
                hook("place")?;
                fs::rename(&item.live, &item.aside)?;
                done.push(Step::Aside(i));
            }
            hook("place")?;
            fs::rename(&item.staged, &item.live)?;
            done.push(Step::Placed(i));
        }
        Ok(())
    })();
    match result {
        Ok(()) => {
            for item in items {
                if fs::symlink_metadata(&item.aside).is_ok() {
                    if let Err(e) = remove_any(&item.aside) {
                        log::warn!("safety copies: couldn't remove {} after Put back: {e}", item.aside.display());
                    }
                }
            }
            Ok(())
        }
        Err(error) => {
            let mut clean = true;
            for step in done.iter().rev() {
                let undone = match *step {
                    Step::Placed(i) => fs::rename(&items[i].live, &items[i].staged),
                    Step::Aside(i) => fs::rename(&items[i].aside, &items[i].live),
                };
                if let Err(e) = undone {
                    log::error!("safety copies: undoing a Put back step failed: {e}");
                    clean = false;
                }
            }
            for item in items {
                if fs::symlink_metadata(&item.staged).is_ok() && remove_any(&item.staged).is_err() {
                    clean = false;
                }
            }
            for dir in created.iter().rev() {
                let _ = fs::remove_dir(dir);
            }
            Err((error.to_string(), clean))
        }
    }
}

/// Creates `dir` and its missing parents up to `main_dir`, noting each one
/// made so an undo can take it away again.
fn create_parents(main_dir: &Path, dir: &Path, created: &mut Vec<PathBuf>) -> io::Result<()> {
    let mut missing = Vec::new();
    let mut at = Some(dir);
    while let Some(path) = at {
        if fs::symlink_metadata(path).is_ok() || path == main_dir {
            break;
        }
        missing.push(path.to_path_buf());
        at = path.parent();
    }
    for path in missing.into_iter().rev() {
        fs::create_dir(&path)?;
        created.push(path);
    }
    Ok(())
}

/// Builds `item` at its `staged` path from the copy: the tree, then its
/// links. Links in the copy's tree itself are not followed or copied.
fn build(copy_dir: &Path, links: &[LinkEntry], item: &Item) -> io::Result<()> {
    if let Some(link) = links.iter().find(|link| link.path == item.rel) {
        hook("stage")?;
        return crate::platform::link(Path::new(&link.target), &item.staged);
    }
    let mut ignored = Vec::new();
    copy_entry(&copy_dir.join(rel_path(&item.rel)), &item.staged, &item.rel, &mut ignored, "stage")?;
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
    let taken = |name: &str| {
        fs::symlink_metadata(root.join(name)).is_ok()
            || fs::symlink_metadata(root.join(format!("{MAKING_PREFIX}{name}"))).is_ok()
    };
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

fn is_link(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink())
}

/// Removes `path` without following a link: a link itself, a folder with
/// everything in it, or a file.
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

#[cfg(not(test))]
fn hook(_point: &'static str) -> io::Result<()> {
    Ok(())
}

#[cfg(test)]
fn hook(point: &'static str) -> io::Result<()> {
    fail_at::check(point)
}

/// Tests make one step fail: `set("copy", 2)` lets two file copies through
/// and fails the third. Points: `copy` (a file copied into a new copy),
/// `stage` (a file or link built for Put back), `place` (a Put back rename).
#[cfg(test)]
pub(crate) mod fail_at {
    use std::cell::Cell;

    thread_local! {
        static AT: Cell<Option<(&'static str, usize)>> = const { Cell::new(None) };
    }

    pub fn set(point: &'static str, after: usize) {
        AT.with(|at| at.set(Some((point, after))));
    }

    pub fn clear() {
        AT.with(|at| at.set(None));
    }

    pub fn check(point: &'static str) -> std::io::Result<()> {
        AT.with(|at| match at.get() {
            Some((p, 0)) if p == point => {
                at.set(None);
                Err(std::io::Error::other(format!("test failure at {point}")))
            }
            Some((p, n)) if p == point => {
                at.set(Some((p, n - 1)));
                Ok(())
            }
            _ => Ok(()),
        })
    }
}

#[cfg(test)]
#[path = "safety_copies_tests.rs"]
mod tests;
