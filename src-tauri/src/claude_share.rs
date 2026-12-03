//! 1.180.0 (E1): the sharing engine between Claude's own folder (the
//! **primary**, Main) and a folder Plyloft added (a **secondary**).
//!
//! Pure folder work, with no window and no session: E4 and E5 call it and
//! turn its [`ShareError`]s into words.
//!
//! Rules this module keeps (owner, 2026-12-03, PLAN-1180 §3 and §13):
//!
//! - **The primary is never changed**, except that a secondary's own
//!   conversations are renamed **into** its `projects/<key>`, `plans/` or
//!   `file-history/` (and such a folder is created there when it is
//!   missing, so a link has somewhere to point). Nothing there is deleted,
//!   moved or overwritten: one name clash stops the whole change before
//!   anything moves ([`ShareError::Clash`]).
//! - The secondary's own `projects/<key>/memory/` is not merged: it is set
//!   aside in `<account>/.plyloft-own/projects/<key>/` (owner's answer to Q1).
//! - **Child folders** of the primary's `skills/`, `agents/`, `commands/`,
//!   `rules/` and `output-styles/` are linked one by one into the
//!   secondary's own real folders (`platform::link`: a symlink, or a
//!   junction on Windows without Developer Mode). A whole top-level folder is
//!   never linked. `synced`, `.trash` and every name starting with a dot are
//!   skipped.
//! - **Child files** of those folders, and the primary's `settings.json` and
//!   `CLAUDE.md`, are **copied** (Windows can't link a single file without
//!   Developer Mode, and Mac does the same for parity). The copies are listed
//!   in `<account>/.plyloft-share.json`, so a file deleted in the primary is
//!   removed from the secondary, and a file the secondary made itself is
//!   never touched.
//! - What the secondary had of its own when it started using the primary's
//!   things is **set aside** in `<account>/.plyloft-own/`, never deleted, and
//!   comes back when it stops ([`SharePair::use_main`] with `false`).
//! - A link is always removed as a link (`platform::remove_link`), never
//!   through it.
//! - `.claude.json`, `.credentials.json` and `sessions/` are never read or
//!   written here.
//! - Every change of several steps is written first to a journal
//!   (`<app-config>/ai-accounts/moves.json`, tempfile and rename, Hard rule
//!   3). A quit half-way is put right at the next launch ([`recover`]).

// E4 (Settings, launch recovery) and E5/E6 (Continue on) call this module;
// until they are wired in, nothing outside the tests does.
#![allow(dead_code)]

use std::ffi::OsString;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};

use crate::platform;

/// The secondary's own items, set aside, under its folder.
pub const OWN_DIR: &str = ".plyloft-own";
/// What this module did in a secondary's folder: on or off, and the files it
/// copied there.
pub const STATE_FILE: &str = ".plyloft-share.json";
/// The journal's file name, under `<app-config>/ai-accounts/`.
pub const JOURNAL_FILE: &str = "moves.json";
/// The primary's folders whose children a secondary uses.
pub const LINKED_KINDS: [&str; 5] = ["skills", "agents", "commands", "rules", "output-styles"];
/// The primary's top-level files a secondary gets a copy of.
pub const COPIED_FILES: [&str; 2] = ["settings.json", "CLAUDE.md"];
/// The folders that go with conversations (owner's answer to Q2). `todos/`
/// is left out: Claude 2.1.335 no longer writes it (E0, T7).
pub const CONVERSATION_SIDE: [&str; 2] = ["plans", "file-history"];
/// Claude's folder of conversations, by project key.
pub const PROJECTS: &str = "projects";
/// A project's memory, inside its key folder.
const MEMORY: &str = "memory";
/// Children never shared: each account's claude.ai skills and Claude's bin.
/// Every name starting with a dot is skipped too.
const NEVER_SHARED: [&str; 2] = ["synced", ".trash"];
/// A card copy's key is its project's key, then this, then the card.
const WORKTREE_KEY_MARK: &str = "--plyloft-worktrees-";
/// The settings key Claude reads how long it keeps conversations from.
const CLEANUP_KEY: &str = "cleanupPeriodDays";
const JOURNAL_VERSION: u32 = 1;
const STATE_VERSION: u32 = 1;

/// `<config>/ai-accounts/moves.json`.
pub fn journal_path(config_dir: &Path) -> PathBuf {
    config_dir.join(crate::ai_accounts::ACCOUNTS_DIR).join(JOURNAL_FILE)
}

/// Whether a child of the primary's `skills/` (and the others) is shared.
pub fn shared_child(name: &str) -> bool {
    !name.starts_with('.') && !NEVER_SHARED.contains(&name)
}

/// The primary's `cleanupPeriodDays`, for a session on a secondary that
/// doesn't use the primary's settings (E0, T4: Claude's cleanup may work
/// through the links, so nothing of the primary's is cleaned sooner than the
/// primary itself would).
pub fn main_cleanup_period_days(main: &Path) -> Option<u64> {
    let bytes = fs::read(main.join("settings.json")).ok()?;
    serde_json::from_slice::<serde_json::Value>(&bytes).ok()?.get(CLEANUP_KEY)?.as_u64()
}

// ── Errors ─────────────────────────────────────────────────────────────

/// Why a change was refused or failed. Every one of them leaves both folders
/// as they were, except [`ShareError::UndoFailed`], whose journal is put
/// right at the next launch.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ShareError {
    /// This name is already there: nothing moved (S17, S32, S46).
    Clash(PathBuf),
    /// This is a link to somewhere other than the primary's folder.
    LinkedElsewhere(PathBuf),
    /// A file, or something else, where a folder is expected.
    NotAFolder(PathBuf),
    /// Not a project key or a folder name (empty, `..`, a separator).
    BadName(String),
    /// The two folders are on different disks: a rename can't move between
    /// them (S17).
    OtherDisk,
    /// A journal from an earlier change is still waiting for [`recover`].
    Pending,
    /// A step failed; every step done before it was undone.
    Failed(String),
    /// A step failed and undoing failed too. The journal stays, and
    /// [`recover`] finishes the undo at the next launch.
    UndoFailed(String),
}

impl std::fmt::Display for ShareError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ShareError::Clash(p) => write!(f, "already there: {}", p.display()),
            ShareError::LinkedElsewhere(p) => write!(f, "a link to somewhere else: {}", p.display()),
            ShareError::NotAFolder(p) => write!(f, "not a folder: {}", p.display()),
            ShareError::BadName(n) => write!(f, "not a folder name: {n:?}"),
            ShareError::OtherDisk => write!(f, "the two folders are on different disks"),
            ShareError::Pending => write!(f, "an earlier change is still waiting to be put right"),
            ShareError::Failed(e) => write!(f, "failed, and undone: {e}"),
            ShareError::UndoFailed(e) => write!(f, "failed, and the undo failed too: {e}"),
        }
    }
}

impl std::error::Error for ShareError {}

fn failed(e: io::Error) -> ShareError {
    if is_cross_device(&e) {
        ShareError::OtherDisk
    } else {
        ShareError::Failed(e.to_string())
    }
}

fn is_cross_device(e: &io::Error) -> bool {
    #[cfg(unix)]
    {
        e.raw_os_error() == Some(libc::EXDEV)
    }
    #[cfg(windows)]
    {
        const ERROR_NOT_SAME_DEVICE: i32 = 17;
        e.raw_os_error() == Some(ERROR_NOT_SAME_DEVICE)
    }
}

// ── Journal ────────────────────────────────────────────────────────────

/// `moves.json`: the change in progress. Absent means nothing to put right.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Journal {
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub steps: Vec<Step>,
}

/// One planned change, written before any of it is done.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Step {
    /// Make `at` (in the secondary) a link to `target` (in the primary),
    /// after the renames in `moves`. Done once the link is there.
    #[serde(rename_all = "camelCase")]
    Share {
        at: PathBuf,
        target: PathBuf,
        #[serde(default)]
        moves: Vec<Move>,
        /// `at` was a real folder before (so an undo makes it again).
        #[serde(default)]
        was_folder: bool,
        /// `at` was already the link (only `target` was missing), so an
        /// undo leaves it.
        #[serde(default)]
        linked_before: bool,
        /// `target` wasn't there and is made empty, so an undo removes it
        /// again (only while it is still empty).
        #[serde(default)]
        made_target: bool,
    },
    /// Turn the use of the primary's skills and settings on or off for
    /// `account`. Put right by turning it off.
    #[serde(rename_all = "camelCase")]
    UseMain { main: PathBuf, account: PathBuf, on: bool },
}

/// One rename.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Move {
    pub from: PathBuf,
    pub to: PathBuf,
}

/// What [`recover`] did with each step it found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Recovered {
    /// The link was made: the share stays, and so do its moves.
    Kept { at: PathBuf },
    /// The link wasn't made: every move was put back.
    Undone { at: PathBuf },
    /// A change of the primary's skills and settings was half done: the
    /// account now has its own again (E4 records `usesMain: false`).
    Detached { account: PathBuf },
}

fn write_journal(journal: &Path, steps: &[Step]) -> Result<(), ShareError> {
    let body = Journal { version: JOURNAL_VERSION, steps: steps.to_vec() };
    crate::atomic::write_atomic_json(journal, &body).map_err(ShareError::Failed)
}

fn clear_journal(journal: &Path) {
    if let Err(e) = fs::remove_file(journal) {
        if e.kind() != io::ErrorKind::NotFound {
            log::warn!("claude_share: couldn't remove {}: {e}", journal.display());
        }
    }
}

fn not_pending(journal: &Path) -> Result<(), ShareError> {
    if fs::symlink_metadata(journal).is_ok() {
        return Err(ShareError::Pending);
    }
    Ok(())
}

/// The launch pass: a journal left behind by a quit half-way is put right.
/// A share whose link was made is kept; any other is undone. A half-done
/// change of the primary's skills and settings ends with the account using
/// its own. An unreadable journal is set aside (`moves.json.unreadable-…`)
/// and nothing is done; one from a newer Plyloft is left as it is.
///
/// The journal is removed only when everything was put right; otherwise it
/// stays for the next launch, and the error says what failed.
pub fn recover(journal: &Path) -> Result<Vec<Recovered>, ShareError> {
    let _guard = lock();
    let parse = |bytes: &[u8]| serde_json::from_slice::<Journal>(bytes).map_err(|e| e.to_string());
    let found = crate::atomic::load_or_set_aside_versioned(journal, ("version", JOURNAL_VERSION), parse)
        .map_err(ShareError::Failed)?;
    let journal_body = match found {
        crate::atomic::Loaded::Read(body) => body,
        crate::atomic::Loaded::SetAside(at) => {
            log::warn!("claude_share: unreadable journal set aside as {}", at.display());
            return Ok(Vec::new());
        }
        crate::atomic::Loaded::Missing | crate::atomic::Loaded::Newer(_) => return Ok(Vec::new()),
    };
    let mut out = Vec::new();
    let mut problem: Option<String> = None;
    for step in journal_body.steps.iter().rev() {
        match step {
            Step::Share { .. } => match undo_share(step, true) {
                Ok(done) => out.push(done),
                Err(e) => {
                    problem.get_or_insert_with(|| e.to_string());
                }
            },
            Step::UseMain { main, account, .. } => {
                let pair = SharePair::new(main, account, journal);
                match pair.off_inner() {
                    Ok(()) => out.push(Recovered::Detached { account: account.clone() }),
                    Err(e) => {
                        problem.get_or_insert_with(|| e.to_string());
                    }
                }
            }
        }
    }
    match problem {
        None => {
            clear_journal(journal);
            out.reverse();
            Ok(out)
        }
        Some(e) => Err(ShareError::UndoFailed(e)),
    }
}

// ── The secondary's own record ─────────────────────────────────────────

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct State {
    #[serde(default)]
    version: u32,
    /// The account uses the primary's skills and settings.
    #[serde(default)]
    on: bool,
    /// Files this module copied into the account, `/`-separated, relative
    /// to it (`settings.json`, `agents/x.md`). Written before the copy, so
    /// it never misses one.
    #[serde(default)]
    copied: Vec<String>,
    /// Kind folders (`skills`, …) this module made, removed again when off
    /// leaves them empty.
    #[serde(default)]
    made_dirs: Vec<String>,
}

fn rel_path(rel: &str) -> PathBuf {
    rel.split('/').collect()
}

// ── One lock for every change ──────────────────────────────────────────

/// Two sessions starting at once on one secondary, or a press while a
/// refresh runs: one at a time.
static LOCK: Mutex<()> = Mutex::new(());

fn lock() -> MutexGuard<'static, ()> {
    LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

// ── Test hooks: a failure or a "quit" before any step ──────────────────

#[cfg(test)]
pub(crate) mod test_hooks {
    use std::cell::Cell;

    thread_local! {
        static DONE: Cell<usize> = const { Cell::new(0) };
        static STOP_AT: Cell<Option<usize>> = const { Cell::new(None) };
        static CRASH: Cell<bool> = const { Cell::new(false) };
        static FIRED: Cell<bool> = const { Cell::new(false) };
        static CRASHED: Cell<bool> = const { Cell::new(false) };
    }

    /// The `n`th step from now (0 = the first) fails. With `crash`, the
    /// change stops there as a quit would: no undo, the journal stays.
    pub fn arm(n: usize, crash: bool) {
        DONE.with(|c| c.set(0));
        STOP_AT.with(|c| c.set(Some(n)));
        CRASH.with(|c| c.set(crash));
        FIRED.with(|c| c.set(false));
        CRASHED.with(|c| c.set(false));
    }

    pub fn disarm() {
        STOP_AT.with(|c| c.set(None));
        CRASHED.with(|c| c.set(false));
    }

    /// Whether the armed step was reached.
    pub fn fired() -> bool {
        FIRED.with(|c| c.get())
    }

    pub(super) fn checkpoint() -> std::io::Result<()> {
        let n = DONE.with(|c| {
            let n = c.get();
            c.set(n + 1);
            n
        });
        if STOP_AT.with(|c| c.get()) == Some(n) {
            STOP_AT.with(|c| c.set(None));
            FIRED.with(|c| c.set(true));
            if CRASH.with(|c| c.get()) {
                CRASHED.with(|c| c.set(true));
            }
            return Err(std::io::Error::other("injected"));
        }
        Ok(())
    }

    pub(super) fn take_crashed() -> bool {
        CRASHED.with(|c| c.replace(false))
    }
}

/// Before every step that changes a folder.
fn checkpoint() -> io::Result<()> {
    #[cfg(test)]
    {
        test_hooks::checkpoint()
    }
    #[cfg(not(test))]
    {
        Ok(())
    }
}

/// Tests: the change stopped as a quit would; leave the journal.
fn crashed() -> bool {
    #[cfg(test)]
    {
        test_hooks::take_crashed()
    }
    #[cfg(not(test))]
    {
        false
    }
}

// ── Paths and links ────────────────────────────────────────────────────

fn exists_here(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok()
}

fn is_link(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink())
}

fn is_real_dir(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink())
}

fn is_real_file(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_file() && !m.file_type().is_symlink())
}

/// A folder's entries by name, sorted; nothing for a folder that isn't
/// there.
fn entries(dir: &Path) -> io::Result<Vec<OsString>> {
    let mut names = match fs::read_dir(dir) {
        Ok(read) => read.map(|e| e.map(|e| e.file_name())).collect::<io::Result<Vec<_>>>()?,
        Err(e) if e.kind() == io::ErrorKind::NotFound => Vec::new(),
        Err(e) => return Err(e),
    };
    names.sort();
    Ok(names)
}

/// A path's text for comparing: on Windows without case, with `\` only and
/// no trailing separator.
fn compare_text(path: &Path) -> String {
    let text = path.to_string_lossy();
    if cfg!(windows) {
        text.replace('/', "\\").trim_end_matches('\\').to_lowercase()
    } else {
        text.trim_end_matches('/').to_string()
    }
}

/// `path` with its folder canonical, so `/var` and `/private/var` compare
/// equal; a path that isn't there keeps its last name.
fn canonical_lenient(path: &Path) -> Option<PathBuf> {
    if let Ok(real) = platform::canonicalize(path) {
        return Some(real);
    }
    let parent = platform::canonicalize(path.parent()?).ok()?;
    Some(parent.join(path.file_name()?))
}

fn same_path(a: &Path, b: &Path) -> bool {
    if a == b || compare_text(a) == compare_text(b) {
        return true;
    }
    matches!((canonical_lenient(a), canonical_lenient(b)), (Some(x), Some(y)) if compare_text(&x) == compare_text(&y))
}

fn within(path: &Path, dir: &Path) -> bool {
    fn plain(path: &Path, dir: &Path) -> bool {
        if platform::is_within(path, dir) {
            return true;
        }
        let (p, d) = (compare_text(path), compare_text(dir));
        let sep = if cfg!(windows) { '\\' } else { '/' };
        p == d || p.starts_with(&format!("{d}{sep}"))
    }
    if plain(path, dir) {
        return true;
    }
    matches!((canonical_lenient(path), canonical_lenient(dir)), (Some(p), Some(d)) if plain(&p, &d))
}

/// Where the link `link` points, resolved from its folder when relative.
fn link_target(link: &Path) -> Option<PathBuf> {
    let target = platform::read_link(link).ok()?;
    Some(if target.is_relative() { link.parent()?.join(target) } else { target })
}

/// `link` is a link to `target` (whether `target` is there or not).
fn points_to(link: &Path, target: &Path) -> bool {
    is_link(link) && link_target(link).is_some_and(|t| same_path(&t, target))
}

/// `link` is a link to something inside `dir` (not `dir` itself).
fn points_into(link: &Path, dir: &Path) -> bool {
    is_link(link) && link_target(link).is_some_and(|t| within(&t, dir) && !same_path(&t, dir))
}

/// The name of `dir`'s child that is `name`: exactly, or on Windows also
/// without regard to case (as `terminal_sessions::claude_project_dirs`
/// matches keys there).
fn find_child(dir: &Path, name: &str) -> Option<String> {
    let names: Vec<String> = entries(dir).ok()?.into_iter().map(|n| n.to_string_lossy().into_owned()).collect();
    if names.iter().any(|n| n == name) {
        return Some(name.to_string());
    }
    if cfg!(windows) {
        return names.into_iter().find(|n| n.eq_ignore_ascii_case(name));
    }
    None
}

fn same_name(a: &str, b: &str) -> bool {
    a == b || (cfg!(windows) && a.eq_ignore_ascii_case(b))
}

fn check_name(name: &str) -> Result<(), ShareError> {
    let bad = name.is_empty()
        || name == "."
        || name == ".."
        || name.contains('/')
        || name.contains('\\')
        || name.contains('\0')
        || (cfg!(windows) && name.contains(':'));
    if bad {
        return Err(ShareError::BadName(name.to_string()));
    }
    Ok(())
}

/// The nearest part of `path` that is there.
fn existing(path: &Path) -> Option<PathBuf> {
    path.ancestors().find(|p| p.exists()).map(Path::to_path_buf)
}

#[cfg(unix)]
fn volume_of(path: &Path) -> Option<String> {
    use std::os::unix::fs::MetadataExt;
    fs::metadata(existing(path)?).ok().map(|m| m.dev().to_string())
}

#[cfg(windows)]
fn volume_of(path: &Path) -> Option<String> {
    let real = platform::canonicalize(existing(path)?).ok()?;
    match real.components().next()? {
        std::path::Component::Prefix(prefix) => Some(prefix.as_os_str().to_string_lossy().to_lowercase()),
        _ => None,
    }
}

/// Both on one disk, so a rename moves between them. Unknown reads as yes:
/// the rename itself then says no, and the change is undone.
fn same_disk(a: &Path, b: &Path) -> bool {
    match (volume_of(a), volume_of(b)) {
        (Some(x), Some(y)) => x == y,
        _ => true,
    }
}

/// `path`, or `path-2`, `path-3`… the first that isn't there.
fn free_name(path: &Path) -> PathBuf {
    if !exists_here(path) {
        return path.to_path_buf();
    }
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    (2..)
        .map(|n| path.with_file_name(format!("{name}-{n}")))
        .find(|p| !exists_here(p))
        .expect("a free name")
}

/// Rename `from` to `to`, never over something already at `to` (a rename
/// would replace a file, or an empty folder, without a word).
fn move_entry(from: &Path, to: &Path) -> io::Result<()> {
    checkpoint()?;
    if exists_here(to) {
        return Err(io::Error::new(io::ErrorKind::AlreadyExists, format!("already there: {}", to.display())));
    }
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    platform::rename(from, to)
}

/// Put `src`'s bytes at `dst` through a temporary file and a rename, so a
/// session never reads half a file.
fn copy_atomic(src: &Path, dst: &Path) -> io::Result<()> {
    checkpoint()?;
    let bytes = fs::read(src)?;
    let name = dst.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let tmp = dst.with_file_name(format!("{name}.{}{}", std::process::id(), crate::atomic::TEMP_SUFFIX));
    let written = fs::write(&tmp, &bytes).and_then(|()| platform::rename(&tmp, dst));
    if written.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    written
}

fn same_bytes(a: &Path, b: &Path) -> bool {
    matches!((fs::read(a), fs::read(b)), (Ok(x), Ok(y)) if x == y)
}

// ── Shares: projects and the conversation side ─────────────────────────

/// What [`SharePair::project_state`] finds for a key in the secondary.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyState {
    /// No folder for it yet.
    Absent,
    /// A link into the primary's `projects/`: shared.
    Linked,
    /// A real folder of its own: sharing moves it (S45 applies first).
    Own,
    /// A link to somewhere else, or not a folder: sharing is refused.
    Elsewhere,
}

/// The step that makes `at` a link to `target`, or `None` when it already
/// is one and `target` is there. Every name is checked here, before
/// anything moves.
fn plan_share(at: &Path, target: &Path, memory_aside: Option<&Path>) -> Result<Option<Step>, ShareError> {
    let step = |moves: Vec<Move>, was_folder: bool, linked_before: bool, made_target: bool| Step::Share {
        at: at.to_path_buf(),
        target: target.to_path_buf(),
        moves,
        was_folder,
        linked_before,
        made_target,
    };
    let meta = match fs::symlink_metadata(at) {
        Ok(meta) => meta,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            return Ok(Some(step(Vec::new(), false, false, !exists_here(target))));
        }
        Err(e) => return Err(failed(e)),
    };
    if meta.file_type().is_symlink() {
        if !points_to(at, target) {
            return Err(ShareError::LinkedElsewhere(at.to_path_buf()));
        }
        return Ok((!target.is_dir()).then(|| step(Vec::new(), false, true, true)));
    }
    if !meta.is_dir() {
        return Err(ShareError::NotAFolder(at.to_path_buf()));
    }
    if !same_disk(at, target) {
        return Err(ShareError::OtherDisk);
    }
    let mut moves = Vec::new();
    let mut rest = Vec::new();
    for name in entries(at).map_err(failed)? {
        match memory_aside {
            Some(aside) if name == MEMORY => moves.push(Move { from: at.join(&name), to: free_name(aside) }),
            _ => rest.push(name),
        }
    }
    match fs::symlink_metadata(target) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            moves.push(Move { from: at.to_path_buf(), to: target.to_path_buf() });
        }
        Err(e) => return Err(failed(e)),
        Ok(_) if target.is_dir() => {
            for name in rest {
                let to = target.join(&name);
                if exists_here(&to) {
                    return Err(ShareError::Clash(to));
                }
                moves.push(Move { from: at.join(&name), to });
            }
        }
        Ok(_) => return Err(ShareError::NotAFolder(target.to_path_buf())),
    }
    Ok(Some(step(moves, true, false, false)))
}

fn execute_share(step: &Step) -> io::Result<()> {
    let Step::Share { at, target, moves, .. } = step else { return Ok(()) };
    for mv in moves {
        move_entry(&mv.from, &mv.to)?;
    }
    if is_real_dir(at) {
        // Empty by now; a file written into it meanwhile stops the change
        // here, and the undo puts everything back.
        checkpoint()?;
        fs::remove_dir(at)?;
    }
    if !target.is_dir() {
        checkpoint()?;
        fs::create_dir_all(target)?;
    }
    if !points_to(at, target) {
        checkpoint()?;
        if let Some(parent) = at.parent() {
            fs::create_dir_all(parent)?;
        }
        platform::link(target, at)?;
    }
    Ok(())
}

/// Undo a share. With `keep_linked` (the launch pass), a share whose link
/// was made is kept as it is. Every rename is put back only when it was
/// done (its `to` is there and its `from` isn't), so this is safe at any
/// point and twice.
fn undo_share(step: &Step, keep_linked: bool) -> io::Result<Recovered> {
    let Step::Share { at, target, moves, was_folder, linked_before, made_target } = step else {
        return Err(io::Error::other("not a share"));
    };
    if points_to(at, target) && target.is_dir() && keep_linked {
        return Ok(Recovered::Kept { at: at.clone() });
    }
    if points_to(at, target) && !*linked_before {
        platform::remove_link(at)?;
    }
    if *made_target {
        // Only an empty folder this change made; anything written into it
        // since keeps it.
        let _ = fs::remove_dir(target);
    }
    for mv in moves.iter().rev() {
        if exists_here(&mv.to) && !exists_here(&mv.from) {
            if let Some(parent) = mv.from.parent() {
                fs::create_dir_all(parent)?;
            }
            platform::rename(&mv.to, &mv.from)?;
            prune_own_parents(&mv.to);
        }
    }
    if *was_folder && !exists_here(at) {
        fs::create_dir_all(at)?;
    }
    Ok(Recovered::Undone { at: at.clone() })
}

/// After a set-aside was put back: the `.plyloft-own/…` folders it made,
/// removed while empty, never above `.plyloft-own` and never anywhere else.
fn prune_own_parents(path: &Path) {
    if !path.ancestors().any(|a| a.file_name().and_then(|n| n.to_str()) == Some(OWN_DIR)) {
        return;
    }
    for dir in path.ancestors().skip(1) {
        if fs::remove_dir(dir).is_err() || dir.file_name().and_then(|n| n.to_str()) == Some(OWN_DIR) {
            break;
        }
    }
}

/// Journal, run every step, and on a failure undo every step (the one that
/// failed included), last first.
fn run_batch(journal: &Path, steps: Vec<Step>) -> Result<(), ShareError> {
    if steps.is_empty() {
        return Ok(());
    }
    write_journal(journal, &steps)?;
    let mut failure = None;
    let mut reached = 0;
    for (i, step) in steps.iter().enumerate() {
        reached = i;
        if let Err(e) = execute_share(step) {
            failure = Some(e);
            break;
        }
    }
    let Some(error) = failure else {
        clear_journal(journal);
        return Ok(());
    };
    if crashed() {
        return Err(failed(error));
    }
    let mut undo_error = None;
    for step in steps[..=reached].iter().rev() {
        if let Err(e) = undo_share(step, false) {
            undo_error.get_or_insert(e);
        }
    }
    match undo_error {
        Some(u) => Err(ShareError::UndoFailed(format!("{error}; undo: {u}"))),
        None => {
            clear_journal(journal);
            Err(failed(error))
        }
    }
}

// ── The pair ───────────────────────────────────────────────────────────

/// The primary's folder, one secondary's folder, and the journal every
/// change of theirs is written to first.
#[derive(Debug, Clone)]
pub struct SharePair {
    pub main: PathBuf,
    pub account: PathBuf,
    pub journal: PathBuf,
}

/// What [`SharePair::off_inner`] will do, worked out before it does any of
/// it, so a clash changes nothing.
#[derive(Default)]
struct OffPlan {
    links: Vec<PathBuf>,
    copies: Vec<PathBuf>,
    clear_before: Vec<PathBuf>,
    restores: Vec<Move>,
    clear_after: Vec<PathBuf>,
}

impl SharePair {
    pub fn new(main: &Path, account: &Path, journal: &Path) -> Self {
        SharePair { main: main.to_path_buf(), account: account.to_path_buf(), journal: journal.to_path_buf() }
    }

    fn own_dir(&self) -> PathBuf {
        self.account.join(OWN_DIR)
    }

    fn state_path(&self) -> PathBuf {
        self.account.join(STATE_FILE)
    }

    fn read_state(&self) -> State {
        match crate::atomic::load_or_set_aside::<State>(&self.state_path()) {
            Ok(found) => found.unwrap_or_default(),
            Err(e) => {
                log::warn!("claude_share: {e}");
                State::default()
            }
        }
    }

    fn write_state(&self, state: &State) -> io::Result<()> {
        let mut state = state.clone();
        state.version = STATE_VERSION;
        crate::atomic::write_atomic_json(&self.state_path(), &state).map_err(io::Error::other)
    }

    /// Whether the account uses the primary's skills and settings, as this
    /// module last left it.
    pub fn is_using_main(&self) -> bool {
        let _guard = lock();
        self.read_state().on
    }

    /// What the secondary has for project `key`.
    pub fn project_state(&self, key: &str) -> KeyState {
        let projects = self.account.join(PROJECTS);
        let Some(name) = find_child(&projects, key) else { return KeyState::Absent };
        let at = projects.join(&name);
        if is_link(&at) {
            if points_into(&at, &self.main.join(PROJECTS)) {
                KeyState::Linked
            } else {
                KeyState::Elsewhere
            }
        } else if is_real_dir(&at) {
            KeyState::Own
        } else {
            KeyState::Elsewhere
        }
    }

    /// Share each of `keys` (the session's project keys: as written and
    /// canonical; card copies' keys too): the secondary's
    /// `projects/<key>` becomes a link to the primary's. Its own
    /// conversations are renamed into the primary's folder first, and its
    /// own `memory/` is set aside in `.plyloft-own/projects/<key>/`. A key
    /// already linked into the primary's does nothing; a link to anywhere
    /// else is refused. One clash anywhere moves nothing at all.
    pub fn link_projects(&self, keys: &[String]) -> Result<(), ShareError> {
        let _guard = lock();
        not_pending(&self.journal)?;
        let mine = self.account.join(PROJECTS);
        let main = self.main.join(PROJECTS);
        let mut steps = Vec::new();
        let mut seen: Vec<String> = Vec::new();
        for key in keys {
            check_name(key)?;
            let at_name = find_child(&mine, key).unwrap_or_else(|| key.clone());
            if seen.iter().any(|s| same_name(s, &at_name)) {
                continue;
            }
            seen.push(at_name.clone());
            let target_name = find_child(&main, &at_name).unwrap_or_else(|| at_name.clone());
            let aside = self.own_dir().join(PROJECTS).join(&at_name).join(MEMORY);
            if let Some(step) = plan_share(&mine.join(&at_name), &main.join(&target_name), Some(&aside))? {
                steps.push(step);
            }
        }
        run_batch(&self.journal, steps)
    }

    /// Share `plans/` and `file-history/` (they go with conversations: a
    /// transcript names its plan by path, and rewind needs the history).
    /// The same way as [`Self::link_projects`]; kept when the account stops
    /// using the primary's skills and settings.
    pub fn link_conversation_side(&self) -> Result<(), ShareError> {
        let _guard = lock();
        not_pending(&self.journal)?;
        let mut steps = Vec::new();
        for name in CONVERSATION_SIDE {
            if let Some(step) = plan_share(&self.account.join(name), &self.main.join(name), None)? {
                steps.push(step);
            }
        }
        run_batch(&self.journal, steps)
    }

    /// How many projects the secondary shares with the primary (S20): its
    /// `projects/` links into the primary's, a card copy's key counted under
    /// its project.
    pub fn shared_projects(&self) -> usize {
        let main = self.main.join(PROJECTS);
        let mut projects: Vec<String> = Vec::new();
        for name in entries(&self.account.join(PROJECTS)).unwrap_or_default() {
            let at = self.account.join(PROJECTS).join(&name);
            if !points_into(&at, &main) {
                continue;
            }
            let name = name.to_string_lossy();
            let project = name.find(WORKTREE_KEY_MARK).map_or(&*name, |at| &name[..at]).to_string();
            if !projects.iter().any(|p| same_name(p, &project)) {
                projects.push(project);
            }
        }
        projects.len()
    }

    /// On: the account's own skills, agents, commands, rules, output styles,
    /// `settings.json` and `CLAUDE.md` are set aside in `.plyloft-own/`;
    /// then each of the primary's child folders is linked and each child
    /// file, `settings.json` and `CLAUDE.md` copied. Off: those links and
    /// copies are removed (links as links) and what was set aside comes
    /// back. Shared conversations stay shared either way. One clash changes
    /// nothing (S32, S46). E4 refuses it while sessions run on the account
    /// (S33).
    pub fn use_main(&self, on: bool) -> Result<(), ShareError> {
        let _guard = lock();
        not_pending(&self.journal)?;
        if on {
            self.use_main_on()
        } else {
            let plan = self.off_plan(&self.read_state())?;
            write_journal(&self.journal, &[self.use_main_step(false)])?;
            match self.run_off(plan) {
                Ok(()) => {
                    clear_journal(&self.journal);
                    Ok(())
                }
                // The journal stays: the launch pass finishes turning it off.
                Err(e) => Err(ShareError::UndoFailed(e.to_string())),
            }
        }
    }

    fn use_main_step(&self, on: bool) -> Step {
        Step::UseMain { main: self.main.clone(), account: self.account.clone(), on }
    }

    /// A child of the account's `kind` folder that this module put there:
    /// a link into the primary's `kind`, or a listed copy.
    fn is_ours(&self, state: &State, kind: &str, path: &Path, name: &str) -> bool {
        points_into(path, &self.main.join(kind))
            || (state.copied.iter().any(|c| c == &format!("{kind}/{name}")) && is_real_file(path))
    }

    fn use_main_on(&self) -> Result<(), ShareError> {
        let state = self.read_state();
        let own = self.own_dir();
        let mut moves = Vec::new();
        for kind in LINKED_KINDS {
            let dir = self.account.join(kind);
            let Ok(meta) = fs::symlink_metadata(&dir) else { continue };
            if meta.is_dir() && !meta.file_type().is_symlink() {
                for name in entries(&dir).map_err(failed)? {
                    let text = name.to_string_lossy();
                    let from = dir.join(&name);
                    if !shared_child(&text) || self.is_ours(&state, kind, &from, &text) {
                        continue;
                    }
                    let to = own.join(kind).join(&name);
                    if exists_here(&to) {
                        return Err(ShareError::Clash(to));
                    }
                    moves.push(Move { from, to });
                }
            } else {
                // A whole folder that is a link, or a file: set aside as it is.
                let to = own.join(kind);
                if exists_here(&to) {
                    return Err(ShareError::Clash(to));
                }
                moves.push(Move { from: dir, to });
            }
        }
        for file in COPIED_FILES {
            let from = self.account.join(file);
            if !exists_here(&from) || (state.copied.iter().any(|c| c == file) && is_real_file(&from)) {
                continue;
            }
            let to = own.join(file);
            if exists_here(&to) {
                return Err(ShareError::Clash(to));
            }
            moves.push(Move { from, to });
        }
        write_journal(&self.journal, &[self.use_main_step(true)])?;
        let done = (|| -> io::Result<()> {
            for mv in &moves {
                move_entry(&mv.from, &mv.to)?;
            }
            let mut state = self.read_state();
            state.on = true;
            checkpoint()?;
            self.write_state(&state)?;
            match self.refresh_inner(true).into_iter().next() {
                Some(problem) => Err(io::Error::other(problem)),
                None => Ok(()),
            }
        })();
        let Err(error) = done else {
            clear_journal(&self.journal);
            return Ok(());
        };
        if crashed() {
            return Err(failed(error));
        }
        match self.off_inner() {
            Ok(()) => {
                clear_journal(&self.journal);
                Err(failed(error))
            }
            Err(u) => Err(ShareError::UndoFailed(format!("{error}; undo: {u}"))),
        }
    }

    /// Turn the use of the primary's things off, whatever state a change
    /// left: safe at any point and twice.
    fn off_inner(&self) -> Result<(), ShareError> {
        let plan = self.off_plan(&self.read_state())?;
        self.run_off(plan).map_err(failed)
    }

    fn off_plan(&self, state: &State) -> Result<OffPlan, ShareError> {
        let own = self.own_dir();
        let mut plan = OffPlan::default();
        for kind in LINKED_KINDS {
            let dst = self.account.join(kind);
            let dst_is_dir = is_real_dir(&dst);
            let mut ours: Vec<OsString> = Vec::new();
            let mut all = Vec::new();
            if dst_is_dir {
                all = entries(&dst).map_err(failed)?;
                for name in &all {
                    let path = dst.join(name);
                    if points_into(&path, &self.main.join(kind)) {
                        plan.links.push(path);
                        ours.push(name.clone());
                    } else if self.is_ours(state, kind, &path, &name.to_string_lossy()) {
                        plan.copies.push(path);
                        ours.push(name.clone());
                    }
                }
            }
            let only_ours = all.len() == ours.len();
            let aside = own.join(kind);
            match fs::symlink_metadata(&aside) {
                Err(e) if e.kind() == io::ErrorKind::NotFound => {
                    if dst_is_dir && only_ours && state.made_dirs.iter().any(|d| d == kind) {
                        plan.clear_after.push(dst);
                    }
                }
                Err(e) => return Err(failed(e)),
                Ok(meta) if meta.is_dir() && !meta.file_type().is_symlink() => {
                    for name in entries(&aside).map_err(failed)? {
                        let to = dst.join(&name);
                        if exists_here(&to) && !ours.contains(&name) {
                            return Err(ShareError::Clash(to));
                        }
                        plan.restores.push(Move { from: aside.join(&name), to });
                    }
                    plan.clear_after.push(aside);
                }
                Ok(_) => {
                    if exists_here(&dst) {
                        if !dst_is_dir || !only_ours {
                            return Err(ShareError::Clash(dst));
                        }
                        plan.clear_before.push(dst.clone());
                    }
                    plan.restores.push(Move { from: aside, to: dst });
                }
            }
        }
        for file in COPIED_FILES {
            let dst = self.account.join(file);
            let ours = state.copied.iter().any(|c| c == file) && is_real_file(&dst);
            if ours {
                plan.copies.push(dst.clone());
            }
            let aside = own.join(file);
            if exists_here(&aside) {
                if exists_here(&dst) && !ours {
                    return Err(ShareError::Clash(dst));
                }
                plan.restores.push(Move { from: aside, to: dst });
            }
        }
        plan.clear_after.push(own);
        Ok(plan)
    }

    fn run_off(&self, plan: OffPlan) -> io::Result<()> {
        for link in &plan.links {
            checkpoint()?;
            platform::remove_link(link)?;
        }
        for copy in &plan.copies {
            checkpoint()?;
            fs::remove_file(copy)?;
        }
        // Recorded before anything comes back, so a second pass never takes
        // a restored file of the account's own for a copy. `madeDirs` stays
        // until the end, so a second pass still clears the folders made.
        let mut state = self.read_state();
        state.on = false;
        state.copied.clear();
        checkpoint()?;
        self.write_state(&state)?;
        for dir in &plan.clear_before {
            checkpoint()?;
            fs::remove_dir(dir)?;
        }
        for mv in &plan.restores {
            move_entry(&mv.from, &mv.to)?;
        }
        for dir in &plan.clear_after {
            // Only when empty: `.plyloft-own/projects/` (set-aside memory)
            // stays.
            let _ = fs::remove_dir(dir);
        }
        // Off leaves no record behind: absent reads as off.
        match fs::remove_file(self.state_path()) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        }
    }

    /// Bring the links up to date (§3.4): a link for each new child folder of
    /// the primary's, a copy for each child file, a broken link into the
    /// primary's removed, a copy whose file the primary no longer has
    /// removed. A real file or folder of the account's own is never touched.
    /// Nothing when the account doesn't use the primary's things. Returns
    /// what failed, for the log.
    pub fn refresh(&self) -> Vec<String> {
        let _guard = lock();
        if exists_here(&self.journal) {
            return vec!["an earlier change is still waiting to be put right".into()];
        }
        self.refresh_inner(false)
    }

    /// At each session start on a secondary (inside `spawn_env`): the refresh
    /// plus fresh copies of `settings.json` and `CLAUDE.md`. Never stops the
    /// session: what failed is returned for the log, and the session starts
    /// with the previous copies (owner's answer to Q4).
    pub fn before_session(&self) -> Vec<String> {
        let _guard = lock();
        if exists_here(&self.journal) {
            return vec!["an earlier change is still waiting to be put right".into()];
        }
        self.refresh_inner(true)
    }

    fn refresh_inner(&self, top_files: bool) -> Vec<String> {
        let mut problems = Vec::new();
        let mut state = self.read_state();
        if !state.on {
            return problems;
        }
        let mut copies: Vec<(PathBuf, PathBuf, String)> = Vec::new();
        let mut consider_copy = |state: &State, src: PathBuf, dst: PathBuf, rel: String| {
            let listed = state.copied.iter().any(|c| c == &rel);
            match fs::symlink_metadata(&dst) {
                Err(e) if e.kind() == io::ErrorKind::NotFound => copies.push((src, dst, rel)),
                Ok(m) if listed && m.is_file() && !m.file_type().is_symlink() => {
                    if !same_bytes(&src, &dst) {
                        copies.push((src, dst, rel));
                    }
                }
                // The account's own file, or something in the way: left.
                _ => {}
            }
        };
        for kind in LINKED_KINDS {
            let src_dir = self.main.join(kind);
            let dst_dir = self.account.join(kind);
            match fs::symlink_metadata(&dst_dir) {
                Ok(m) if m.is_dir() && !m.file_type().is_symlink() => {}
                Ok(_) => continue,
                Err(e) if e.kind() == io::ErrorKind::NotFound => {
                    if !src_dir.is_dir() {
                        continue;
                    }
                    if let Err(e) = checkpoint().and_then(|()| fs::create_dir_all(&dst_dir)) {
                        problems.push(format!("{}: {e}", dst_dir.display()));
                        continue;
                    }
                    if !state.made_dirs.iter().any(|d| d == kind) {
                        state.made_dirs.push(kind.to_string());
                    }
                }
                Err(e) => {
                    problems.push(format!("{}: {e}", dst_dir.display()));
                    continue;
                }
            }
            if src_dir.is_dir() {
                for name in entries(&src_dir).unwrap_or_default() {
                    let text = name.to_string_lossy().into_owned();
                    if !shared_child(&text) {
                        continue;
                    }
                    let src = src_dir.join(&name);
                    let dst = dst_dir.join(&name);
                    if src.is_dir() {
                        if exists_here(&dst) {
                            continue;
                        }
                        let made = checkpoint().and_then(|()| platform::link(&src, &dst));
                        if let Err(e) = made {
                            if !points_to(&dst, &src) {
                                problems.push(format!("{}: {e}", dst.display()));
                            }
                        }
                    } else if src.is_file() {
                        consider_copy(&state, src, dst, format!("{kind}/{text}"));
                    }
                }
            }
            for name in entries(&dst_dir).unwrap_or_default() {
                let path = dst_dir.join(&name);
                if points_into(&path, &src_dir) && fs::metadata(&path).is_err() {
                    if let Err(e) = checkpoint().and_then(|()| platform::remove_link(&path)) {
                        problems.push(format!("{}: {e}", path.display()));
                    }
                }
            }
        }
        if top_files {
            for file in COPIED_FILES {
                let src = self.main.join(file);
                if src.is_file() {
                    consider_copy(&state, src, self.account.join(file), file.to_string());
                }
            }
        }
        // A copy whose file the primary no longer has goes (only a copy).
        let mut kept = Vec::new();
        for rel in std::mem::take(&mut state.copied) {
            let top = COPIED_FILES.contains(&rel.as_str());
            if self.main.join(rel_path(&rel)).is_file() || (top && !top_files) {
                kept.push(rel);
                continue;
            }
            let dst = self.account.join(rel_path(&rel));
            if is_real_file(&dst) {
                if let Err(e) = checkpoint().and_then(|()| fs::remove_file(&dst)) {
                    problems.push(format!("{}: {e}", dst.display()));
                    kept.push(rel);
                }
            }
        }
        state.copied = kept;
        // Listed before they are written, so no copy is ever unlisted.
        for (_, _, rel) in &copies {
            if !state.copied.contains(rel) {
                state.copied.push(rel.clone());
            }
        }
        if let Err(e) = self.write_state(&state) {
            problems.push(format!("{}: {e}", self.state_path().display()));
            return problems;
        }
        for (src, dst, _) in copies {
            if let Err(e) = copy_atomic(&src, &dst) {
                problems.push(format!("{}: {e}", dst.display()));
            }
        }
        problems
    }
}

#[cfg(test)]
#[path = "claude_share_tests.rs"]
mod tests;
