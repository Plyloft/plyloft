//! 1.180.0 (E1): the sharing engine between Claude's own folder (the
//! **primary**, Main) and a folder Plyloft added (a **secondary**).
//!
//! Pure folder work, with no window and no session: E4 and E5 call it and
//! turn its [`ShareError`]s and [`Recovered`]s into words.
//!
//! Rules this module keeps (owner, 2026-12-03, PLAN-1180 §3 and §13; E1
//! review):
//!
//! - **Nothing ever leaves the primary's folder**: not by a change, not by
//!   an undo, not by the launch pass. The only writes there are folders
//!   made in `projects/`, `plans/` and `file-history/`, and a secondary's
//!   own conversations renamed into them **one child at a time** (never a
//!   whole folder). One name clash stops a key before anything of it moves
//!   ([`ShareError::Clash`]). Once one child of a key has moved in, the key
//!   only goes **forward**: the rest follows and the link is made.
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
//!   Developer Mode, and Mac does the same for parity). Copies (with the
//!   hash written) and links are recorded in `<account>/.plyloft-share.json`:
//!   only those are ever removed. A copy edited since it was written is
//!   moved to `<account>/.plyloft-own/edited/<stamp>/`, never deleted and
//!   never written over unseen; then the primary's version is written (the
//!   primary rules).
//! - What the secondary had of its own when it started using the primary's
//!   things is **set aside** in `<account>/.plyloft-own/`, never deleted, and
//!   comes back when it stops ([`SharePair::use_main`] with `false`).
//! - A link is always removed as a link (`platform::remove_link`), never
//!   through it.
//! - `.claude.json`, `.credentials.json` and `sessions/` are never read or
//!   written here.
//! - Every change of several steps is written first to a journal
//!   (`<app-config>/ai-accounts/moves.json`, tempfile and rename, Hard rule
//!   3), one step per key, each dropped once done. A quit half-way is put
//!   right at the next launch ([`recover`]). A journal or record written by
//!   a newer Plyloft is never acted on.
//!
//! 1.180.1 (owner, 2026-12-07): **one conversation alone**, for Continue on
//! while other sessions of a secondary run (the whole-folder share would move
//! folders they write in):
//!
//! - [`SharePair::bring_home`] (D2): only the pressed conversation's own items
//!   in the secondary (`projects/<key>/<id>.jsonl`, `projects/<key>/<id>/`,
//!   `file-history/<id>/`, `plans/*-of-<id>.md`) are renamed into the
//!   primary's folder, the transcript last, never over a name there
//!   ([`platform::rename_no_replace`]): one name the primary already holds
//!   refuses all of it. Links Plyloft made for that conversation are removed
//!   as links. Journaled first ([`Step::BringHome`]); once anything reached
//!   the primary it only goes forward.
//! - [`SharePair::link_alone`] (D1): the secondary gets names of its own for
//!   only that conversation's items in the primary: a link per folder
//!   (`platform::link`), a second name per file ([`platform::link_file`]: a
//!   symlink, or a hard link on Windows). Recorded in `.plyloft-share.json`
//!   (`conversations`) before they are made; any name already taken refuses
//!   it. The primary only gets the empty folders `projects/<key>/<id>/` and
//!   `file-history/<id>/`.
//! - The whole-folder share later removes those names first (they reach the
//!   primary's same items) and then shares as before; one that no longer
//!   reaches the primary's item is never removed, and the share refuses on
//!   its name. A name is removed only while it still reaches the primary's
//!   item, in a folder of the secondary's own: never through a link.
//! - The launch pass drops a recorded name that is gone, or that is no longer
//!   Plyloft's (left untouched).

// E4 (Settings, launch recovery, before each session) calls this module;
// the items Continue on (E5, E6) will call carry their own
// `#[allow(dead_code)]` until those cards land.

use std::ffi::OsString;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::atomic::Loaded;
use crate::platform;

/// The secondary's own items, set aside, under its folder.
pub const OWN_DIR: &str = ".plyloft-own";
/// Copies that were edited, set aside under [`OWN_DIR`].
pub const EDITED_DIR: &str = "edited";
/// The account's own items moved out of the way by a forced turn-off or a
/// repair, under [`OWN_DIR`]. Never pruned.
pub const IN_THE_WAY_DIR: &str = "in-the-way";
/// A secondary's conversation whose name the primary already has, set
/// aside under `.plyloft-own/projects/<key>/` (or `.plyloft-own/<folder>/`).
pub const NOT_SHARED_DIR: &str = "not-shared";
/// What this module did in a secondary's folder: on or off, and the links
/// and copies it made there.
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
/// 1.180.1: 2. A journal holding a [`Step::BringHome`] is written as 2, so
/// 1.180.0 (which knows only 1) leaves it as a newer Plyloft's instead of
/// setting it aside and forgetting a move half done; any other journal is
/// still written as 1, which both read.
const JOURNAL_VERSION: u32 = 2;
const JOURNAL_VERSION_BEFORE_BRING_HOME: u32 = 1;
/// 1.180.1: 2. A record holding per-conversation names (`conversations`) is
/// written as 2, so 1.180.0 leaves the account as it is (it would drop the
/// field, and its turning off would delete the record that lists them); any
/// other record is still written as 1.
const STATE_VERSION: u32 = 2;
const STATE_VERSION_BEFORE_CONVERSATIONS: u32 = 1;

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

/// Which half of [`SharePair::link_when`] stopped.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinkPart {
    /// `projects/<key>`: nothing of the project moved.
    Projects,
    /// `plans/` or `file-history/`: the project folders are linked already.
    ConversationSide,
}

/// Why a change was refused or stopped.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ShareError {
    /// This name is already there: nothing of it moved (S17, S32, S46).
    Clash(PathBuf),
    /// This is a link to somewhere other than the primary's folder.
    LinkedElsewhere(PathBuf),
    /// A file, or nothing, where a folder is expected (an account folder
    /// that is gone included).
    NotAFolder(PathBuf),
    /// Not a project key or a folder name (empty, `..`, a separator).
    BadName(String),
    /// The two folders are on different disks: a rename can't move between
    /// them (S17).
    OtherDisk,
    /// A journal from an earlier change is still waiting for [`recover`].
    Pending,
    /// This file was written by a newer Plyloft: left as it is.
    Newer(PathBuf),
    /// A step failed before anything of it reached the primary's folder; it
    /// was undone. Keys before it stay shared.
    Failed(String),
    /// A step failed after part of `at`'s conversations reached the
    /// primary's folder. Nothing goes back: the journal keeps the step and
    /// the launch pass finishes it.
    Unfinished { at: PathBuf, why: String },
    /// Turning off, or the launch pass, stopped part way; the journal keeps
    /// what is left for the next launch.
    LeftForLaunch(String),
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
            ShareError::Newer(p) => write!(f, "written by a newer Plyloft, left as it is: {}", p.display()),
            ShareError::Failed(e) => write!(f, "failed, and undone: {e}"),
            ShareError::Unfinished { at, why } => {
                write!(f, "{} is half shared; finished at the next launch: {why}", at.display())
            }
            ShareError::LeftForLaunch(e) => write!(f, "left for the next launch: {e}"),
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

/// `moves.json`: the steps not yet done. Absent means nothing to put right.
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
    /// Make `at` (in the secondary `account`) a link to `target` (in the
    /// primary), after the renames in `moves`. Done once the link is there.
    #[serde(rename_all = "camelCase")]
    Share {
        account: PathBuf,
        at: PathBuf,
        target: PathBuf,
        /// Set-asides first, then the children that go into the primary.
        #[serde(default)]
        moves: Vec<Move>,
        /// `at` was a real folder before (so an undo makes it again).
        #[serde(default)]
        was_folder: bool,
        /// `at` was already the link (only `target` was missing), so an
        /// undo leaves it.
        #[serde(default)]
        linked_before: bool,
        /// A `memory/` found in `at` is set aside, not shared (projects).
        #[serde(default)]
        memory_aside: bool,
        /// Where this share sets things aside (`.plyloft-own/projects/<key>`
        /// or `.plyloft-own/<folder>`); absent: worked out from `at`.
        #[serde(default)]
        aside_dir: Option<PathBuf>,
    },
    /// Turn the use of the primary's skills and settings on or off for
    /// `account`. Put right by turning it off.
    #[serde(rename_all = "camelCase")]
    UseMain { main: PathBuf, account: PathBuf, on: bool },
    /// 1.180.1 (D2): one conversation of the secondary `account` brought into
    /// the primary's folder: `moves` (the secondary's own items, the
    /// transcript last) renamed into the primary, then `unlinks` (names
    /// Plyloft made for it, `from` in the secondary reaching `to` in the
    /// primary) removed as names. `key` is the secondary's project folder
    /// name (`None`: no project item), `id` the conversation, for the record.
    #[serde(rename_all = "camelCase")]
    BringHome {
        account: PathBuf,
        #[serde(default)]
        key: Option<String>,
        id: String,
        #[serde(default)]
        moves: Vec<Move>,
        #[serde(default)]
        unlinks: Vec<Move>,
    },
}

/// One rename.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Move {
    pub from: PathBuf,
    pub to: PathBuf,
    /// Into the account's own `.plyloft-own/` (the only kind an undo puts
    /// back); otherwise into the primary.
    #[serde(default)]
    pub aside: bool,
}

/// What [`recover`] did, step by step, for E4 to log or show.
// Used by E5/E6: E4 reads only `Detached` and `Repaired`; the other fields
// reach the log through `Debug`, which the lint doesn't count.
#[allow(dead_code)]
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Recovered {
    /// The link was already made: the share stays.
    Kept { at: PathBuf },
    /// Part of it had reached the primary: the rest followed and the link
    /// was made.
    Finished { at: PathBuf },
    /// Nothing of it had reached the primary: the set-asides were put back.
    Undone { at: PathBuf },
    /// A change of the primary's skills and settings was half done: the
    /// account now has its own again (E4 records `usesMain: false`).
    Detached { account: PathBuf },
    /// The step's account folder is gone: skipped, never made again.
    AccountGone { account: PathBuf },
    /// The journal couldn't be read and was set aside here.
    JournalSetAside { at: PathBuf },
    /// The journal was written by a newer Plyloft: left as it is.
    JournalNewer { version: u32 },
    /// After a journal that couldn't be read: this account was found half
    /// on and was turned off from what is on disk.
    Repaired { account: PathBuf },
    /// As [`Recovered::Finished`], but these children had names the primary
    /// already holds: they were set aside in the secondary's
    /// `.plyloft-own/…/not-shared/`, and the primary's were left alone.
    FinishedWith { at: PathBuf, set_aside: Vec<PathBuf> },
    /// After a journal that couldn't be read: this real folder of the
    /// secondary holds these names the primary's folder for the same key
    /// also holds. Nothing was changed; for the log.
    Overlap { at: PathBuf, names: Vec<String> },
    /// After a repair: links into the primary and files equal to the
    /// primary's that Plyloft has no record of making. Left where they are;
    /// for the log.
    Unrecorded { account: PathBuf, paths: Vec<PathBuf> },
    /// 1.180.1: a conversation brought into the primary's folder that a quit
    /// stopped: `finished` when part of it had reached the primary (the rest
    /// followed), else nothing of it had moved and the step was dropped.
    /// Only the account: never the conversation.
    BroughtHome { account: PathBuf, finished: bool },
    /// 1.180.1: this many per-conversation names were dropped from the
    /// account's record: gone, or no longer Plyloft's (left untouched).
    NamesDropped { account: PathBuf, count: usize },
}

fn step_account(step: &Step) -> &Path {
    match step {
        Step::Share { account, .. } | Step::UseMain { account, .. } | Step::BringHome { account, .. } => account,
    }
}

fn write_journal(journal: &Path, steps: &[Step]) -> Result<(), ShareError> {
    let version = if steps.iter().any(|s| matches!(s, Step::BringHome { .. })) {
        JOURNAL_VERSION
    } else {
        JOURNAL_VERSION_BEFORE_BRING_HOME
    };
    let body = Journal { version, steps: steps.to_vec() };
    crate::atomic::write_atomic_json(journal, &body).map_err(ShareError::Failed)
}

fn clear_journal(journal: &Path) {
    if let Err(e) = fs::remove_file(journal) {
        if e.kind() != io::ErrorKind::NotFound {
            log::warn!("claude_share: couldn't remove {}: {e}", journal.display());
        }
    }
}

/// Every step in the journal; none when there is no journal. One that
/// can't be read, or a newer Plyloft's, is [`ShareError::Pending`]: nothing
/// may be added to it until the launch pass has dealt with it.
fn journal_steps(journal: &Path) -> Result<Vec<Step>, ShareError> {
    let bytes = match fs::read(journal) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(_) => return Err(ShareError::Pending),
    };
    match serde_json::from_slice::<Journal>(&bytes) {
        Ok(body) if body.version <= JOURNAL_VERSION => Ok(body.steps),
        _ => Err(ShareError::Pending),
    }
}

/// Replace `account`'s steps in the journal with `steps`, keeping every
/// other account's. An empty journal is removed.
fn write_account_steps(journal: &Path, account: &Path, steps: &[Step]) -> Result<(), ShareError> {
    let mut all = journal_steps(journal)?;
    all.retain(|step| !same_path(step_account(step), account));
    all.extend_from_slice(steps);
    if all.is_empty() {
        clear_journal(journal);
        Ok(())
    } else {
        write_journal(journal, &all)
    }
}

/// Drop `account`'s steps from the journal (logged when it can't).
fn clear_account_steps(journal: &Path, account: &Path) {
    if let Err(e) = write_account_steps(journal, account, &[]) {
        log::warn!("claude_share: couldn't update {}: {}", journal.display(), error_kind(&e));
    }
}

/// Refused while the journal holds a step of `account` (or can't be read).
/// Another account's steps never block this one.
fn not_pending(journal: &Path, account: &Path) -> Result<(), ShareError> {
    if has_pending(journal, account) {
        return Err(ShareError::Pending);
    }
    Ok(())
}

/// Whether the journal holds a step of `account`, so E4 refuses Remove
/// until the launch pass has run. A journal that can't be read, or one from
/// a newer Plyloft, counts as holding one.
pub fn has_pending(journal: &Path, account: &Path) -> bool {
    let bytes = match fs::read(journal) {
        Ok(bytes) => bytes,
        Err(e) => return e.kind() != io::ErrorKind::NotFound,
    };
    match serde_json::from_slice::<Journal>(&bytes) {
        Ok(body) if body.version <= JOURNAL_VERSION => {
            body.steps.iter().any(|step| same_path(step_account(step), account))
        }
        _ => true,
    }
}

/// The launch pass. Each step left in the journal is put right: a share
/// whose link was made is kept; one that had moved anything into the
/// primary goes forward; any other is undone (only its set-asides move).
/// A half-done change of the primary's skills and settings ends with the
/// account using its own. A step whose account folder is gone is skipped.
///
/// A journal that can't be read is set aside (`moves.json.unreadable-…`);
/// then each of `accounts` (the account folders the caller knows) found half
/// on is turned off from what is on disk ([`SharePair::repair`]). One from a
/// newer Plyloft is left as it is.
///
/// What can't be put right stays in the journal for the next launch.
///
/// 1.180.1: a conversation brought home half way goes forward (or, when
/// nothing of it had moved, its step is dropped). Then each of `accounts`
/// with no step left has its per-conversation names checked
/// ([`SharePair::settle_names`]); not while a newer Plyloft's journal is
/// there.
pub fn recover(journal: &Path, main: &Path, accounts: &[PathBuf]) -> Result<Vec<Recovered>, ShareError> {
    let _guard = lock();
    let result = recover_steps(journal, main, accounts);
    let newer = matches!(&result, Ok(done) if done.iter().any(|r| matches!(r, Recovered::JournalNewer { .. })));
    if newer {
        return result;
    }
    let mut dropped = Vec::new();
    for account in accounts {
        if has_pending(journal, account) || !is_real_dir(account) {
            continue;
        }
        match SharePair::new(main, account, journal).settle_names() {
            Ok(0) => {}
            Ok(count) => dropped.push(Recovered::NamesDropped { account: account.clone(), count }),
            Err(e) => log::warn!("claude_share: an account's per-conversation names not checked: {}", error_kind(&e)),
        }
    }
    match result {
        Ok(mut done) => {
            done.extend(dropped);
            Ok(done)
        }
        Err(e) => {
            for d in dropped {
                log::info!("claude_share: launch pass: {}", recovered_log(&d));
            }
            Err(e)
        }
    }
}

/// The kind of a sharing error, for the log: never a path (a clash names a
/// conversation's file).
pub fn error_kind(error: &ShareError) -> &'static str {
    match error {
        ShareError::Clash(_) => "a name both folders hold",
        ShareError::LinkedElsewhere(_) => "a link to somewhere else",
        ShareError::NotAFolder(_) => "not a folder",
        ShareError::BadName(_) => "not a folder name",
        ShareError::OtherDisk => "the two folders are on different disks",
        ShareError::Pending => "an earlier change waits to be put right",
        ShareError::Newer(_) => "written by a newer Plyloft",
        ShareError::Failed(_) => "failed, and undone",
        ShareError::Unfinished { .. } => "half done; finished at the next launch",
        ShareError::LeftForLaunch(_) => "left for the next launch",
    }
}

/// What a launch pass step did, for the log: its kind, the account's folder
/// name and counts only, never a path inside an account (a set-aside, an
/// overlap or an unrecorded name can be a conversation's file).
pub fn recovered_log(done: &Recovered) -> String {
    // An account's folder, or a place inside one: the name right after
    // `ai-accounts/claude/`. Anything else: no name at all.
    let id = |path: &Path| -> String {
        let parts: Vec<String> = path.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect();
        parts
            .windows(3)
            .find(|w| w[0] == crate::ai_accounts::ACCOUNTS_DIR && w[1] == crate::ai_accounts::CLAUDE_DIR)
            .map(|w| w[2].clone())
            .filter(|name| crate::ai_accounts::valid_id(name))
            .unwrap_or_else(|| "an account".into())
    };
    match done {
        Recovered::Kept { at } => format!("kept, on {}", id(at)),
        Recovered::Finished { at } => format!("finished, on {}", id(at)),
        Recovered::Undone { at } => format!("undone, on {}", id(at)),
        Recovered::Detached { account } => format!("turned off, on {}", id(account)),
        Recovered::AccountGone { account } => format!("account gone, {}", id(account)),
        Recovered::JournalSetAside { .. } => "an unreadable journal set aside".into(),
        Recovered::JournalNewer { version } => format!("a journal of a newer Plyloft (version {version}) left"),
        Recovered::Repaired { account } => format!("repaired, on {}", id(account)),
        Recovered::FinishedWith { at, set_aside } => format!("finished, {} set aside, on {}", set_aside.len(), id(at)),
        Recovered::Overlap { at, names } => format!("{} names both folders hold, on {}", names.len(), id(at)),
        Recovered::Unrecorded { account, paths } => format!("{} unrecorded names left, on {}", paths.len(), id(account)),
        Recovered::BroughtHome { account, finished } => format!("a conversation brought home (finished: {finished}), on {}", id(account)),
        Recovered::NamesDropped { account, count } => format!("{count} per-conversation names dropped, on {}", id(account)),
    }
}

/// [`recover`]'s journal half, under the engine's lock.
fn recover_steps(journal: &Path, main: &Path, accounts: &[PathBuf]) -> Result<Vec<Recovered>, ShareError> {
    let parse = |bytes: &[u8]| serde_json::from_slice::<Journal>(bytes).map_err(|e| e.to_string());
    let found = crate::atomic::load_or_set_aside_versioned(journal, ("version", JOURNAL_VERSION), parse)
        .map_err(ShareError::Failed)?;
    let body = match found {
        Loaded::Missing => return Ok(Vec::new()),
        Loaded::Newer(version) => return Ok(vec![Recovered::JournalNewer { version }]),
        Loaded::Read(body) if body.version > JOURNAL_VERSION => {
            return Ok(vec![Recovered::JournalNewer { version: body.version }]);
        }
        Loaded::Read(body) => body,
        Loaded::SetAside(at) => {
            log::warn!("claude_share: unreadable journal set aside as {}", at.display());
            let mut out = vec![Recovered::JournalSetAside { at }];
            let mut problem = None;
            for account in accounts {
                out.extend(overlaps(main, account));
                match SharePair::new(main, account, journal).repair_inner() {
                    Ok(Some(left)) => {
                        out.push(Recovered::Repaired { account: account.clone() });
                        if !left.is_empty() {
                            out.push(Recovered::Unrecorded { account: account.clone(), paths: left });
                        }
                    }
                    Ok(None) => {}
                    Err(e) => {
                        problem.get_or_insert(format!("{}: {e}", account.display()));
                    }
                }
            }
            return match problem {
                None => Ok(out),
                Some(p) => Err(ShareError::LeftForLaunch(p)),
            };
        }
    };
    let mut out = Vec::new();
    let mut left = Vec::new();
    let mut problem = None;
    for step in &body.steps {
        let result = match step {
            Step::Share { .. } => settle_share(step).map_err(|e| e.to_string()),
            Step::BringHome { .. } => settle_bring_home(main, step).map_err(|e| e.to_string()),
            Step::UseMain { main, account, .. } => {
                if !account.is_dir() {
                    Ok(Recovered::AccountGone { account: account.clone() })
                } else {
                    SharePair::new(main, account, journal)
                        .off_inner(true)
                        .map(|()| Recovered::Detached { account: account.clone() })
                        .map_err(|e| e.to_string())
                }
            }
        };
        match result {
            Ok(done) => out.push(done),
            Err(e) => {
                problem.get_or_insert(e);
                left.push(step.clone());
            }
        }
    }
    match problem {
        None => {
            clear_journal(journal);
            Ok(out)
        }
        Some(e) => {
            write_journal(journal, &left)?;
            Err(ShareError::LeftForLaunch(e))
        }
    }
}

/// After a journal that couldn't be read: each real folder in the
/// secondary's `projects/` that holds names the primary's folder for the
/// same key also holds (a share that may have stopped half way). Nothing is
/// changed; `memory` is left out (both normally have one).
fn overlaps(main: &Path, account: &Path) -> Vec<Recovered> {
    let mine = account.join(PROJECTS);
    let primary = main.join(PROJECTS);
    let mut out = Vec::new();
    for name in entries(&mine).unwrap_or_default() {
        let at = mine.join(&name);
        if !is_real_dir(&at) {
            continue;
        }
        let Some(key) = find_child(&primary, &name.to_string_lossy()) else { continue };
        let target = primary.join(key);
        if !target.is_dir() {
            continue;
        }
        let names: Vec<String> = entries(&at)
            .unwrap_or_default()
            .into_iter()
            .filter(|n| n != MEMORY && exists_here(&target.join(n)))
            .map(|n| n.to_string_lossy().into_owned())
            .collect();
        if !names.is_empty() {
            out.push(Recovered::Overlap { at, names });
        }
    }
    out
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
    /// Files this module copied into the account, with the hash written.
    /// Recorded before the copy, so none is ever unrecorded.
    #[serde(default)]
    copies: Vec<Copied>,
    /// Links this module made (`skills/x`); only these are ever removed.
    #[serde(default)]
    links: Vec<String>,
    /// Kind folders (`skills`, …) this module made, removed again when off
    /// leaves them empty.
    #[serde(default)]
    made_dirs: Vec<String>,
    /// 1.180.1 (D1): the names this module made in the account for one
    /// conversation each, reaching that conversation's items in the
    /// primary. Recorded before they are made; only these are ever removed,
    /// and only while they still reach the primary's item. Absent in a
    /// record written before 1.180.1: none.
    #[serde(default)]
    conversations: Vec<Alone>,
}

/// One conversation the account reaches by names of its own.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Alone {
    /// The primary's project folder name.
    key: String,
    /// The conversation.
    id: String,
    #[serde(default)]
    entries: Vec<AloneEntry>,
}

/// One name made for a conversation.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct AloneEntry {
    /// `/`-separated, relative to the account: `projects/<key>/<id>.jsonl`,
    /// `projects/<key>/<id>`, `file-history/<id>`, `plans/<slug>-of-<id>.md`.
    rel: String,
    /// The item it reaches, relative to the primary's folder.
    target: String,
    kind: EntryKind,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum EntryKind {
    File,
    Folder,
}

/// Whether `rel` names one of conversation `id`'s own items, in the shape
/// [`AloneEntry::rel`] allows; anything else (a path that could leave the
/// folder, another conversation's) is never followed.
fn valid_alone_rel(rel: &str, id: &str) -> bool {
    if check_name(id).is_err() {
        return false;
    }
    let parts: Vec<&str> = rel.split('/').collect();
    let plan = format!("-of-{id}.md");
    let transcript = format!("{id}.jsonl");
    match parts.as_slice() {
        ["projects", key, name] => check_name(key).is_ok() && (*name == id || *name == transcript),
        ["file-history", name] => *name == id,
        ["plans", name] => check_name(name).is_ok() && name.ends_with(&plan),
        _ => false,
    }
}

/// An entry whose two paths are both [`valid_alone_rel`] and of one place.
fn valid_alone(entry: &AloneEntry, id: &str) -> bool {
    valid_alone_rel(&entry.rel, id)
        && valid_alone_rel(&entry.target, id)
        && entry.rel.split('/').next() == entry.target.split('/').next()
        && entry.rel.rsplit('/').next() == entry.target.rsplit('/').next()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Copied {
    /// `/`-separated, relative to the account: `settings.json`, `agents/x.md`.
    path: String,
    /// SHA-256 of the bytes written, lowercase hex.
    sha256: String,
}

impl State {
    fn copy(&self, rel: &str) -> Option<&Copied> {
        self.copies.iter().find(|c| c.path == rel)
    }

    fn set_copy(&mut self, rel: &str, sha256: String) {
        match self.copies.iter_mut().find(|c| c.path == rel) {
            Some(c) => c.sha256 = sha256,
            None => self.copies.push(Copied { path: rel.to_string(), sha256 }),
        }
    }

    /// Only entries that name a place this module may write: a top file,
    /// or `<kind>/<name>` with a plain shared name. Anything else (a path
    /// that could leave the account folder) is dropped.
    fn sanitized(mut self) -> State {
        let names = |s: &State| s.conversations.iter().map(|c| c.entries.len()).sum::<usize>();
        let before = (self.copies.len(), self.links.len(), self.made_dirs.len(), names(&self));
        self.copies.retain(|c| valid_rel(&c.path));
        self.links.retain(|l| l.contains('/') && valid_rel(l));
        self.made_dirs.retain(|d| LINKED_KINDS.contains(&d.as_str()));
        for alone in &mut self.conversations {
            let id = alone.id.clone();
            alone.entries.retain(|e| valid_alone(e, &id));
        }
        self.conversations.retain(|c| !c.entries.is_empty() && check_name(&c.key).is_ok());
        if before != (self.copies.len(), self.links.len(), self.made_dirs.len(), names(&self)) {
            log::warn!("claude_share: entries naming no place of this account were skipped");
        }
        self
    }

    /// The version this record is written as: 2 only with per-conversation
    /// names (see [`STATE_VERSION`]).
    fn written_version(&self) -> u32 {
        if self.conversations.is_empty() {
            STATE_VERSION_BEFORE_CONVERSATIONS
        } else {
            STATE_VERSION
        }
    }

    /// Every recorded per-conversation name.
    fn alone_entries(&self) -> impl Iterator<Item = &AloneEntry> {
        self.conversations.iter().flat_map(|c| c.entries.iter())
    }

    /// Drop the names at these `rels` from the record (and a conversation
    /// left with none).
    fn forget(&mut self, rels: &[String]) {
        for alone in &mut self.conversations {
            alone.entries.retain(|e| !rels.contains(&e.rel));
        }
        self.conversations.retain(|c| !c.entries.is_empty());
    }
}

fn valid_rel(rel: &str) -> bool {
    let parts: Vec<&str> = rel.split('/').collect();
    match parts.as_slice() {
        [file] => COPIED_FILES.contains(file),
        [kind, name] => LINKED_KINDS.contains(kind) && check_name(name).is_ok() && shared_child(name),
        _ => false,
    }
}

/// A recorded relative path; only ever called on a [`valid_rel`] or a
/// [`valid_alone_rel`] one.
fn rel_path(rel: &str) -> PathBuf {
    rel.split('/').collect()
}

// ── One lock for every change ──────────────────────────────────────────

/// Two sessions starting at once on one secondary, or a press while a
/// refresh runs: one at a time.
static LOCK: Mutex<()> = Mutex::new(());

/// The engine's lock: [`LOCK`], or in a test the thread's own
/// ([`test_lock`]).
fn engine() -> &'static Mutex<()> {
    #[cfg(test)]
    if let Some(own) = test_lock::own() {
        return own;
    }
    &LOCK
}

fn lock() -> MutexGuard<'static, ()> {
    engine().lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// The engine's lock when it is free now; `None` while a change holds it.
/// Never waits (a session start on the window's thread uses it).
fn try_lock() -> Option<MutexGuard<'static, ()>> {
    match engine().try_lock() {
        Ok(guard) => Some(guard),
        Err(std::sync::TryLockError::Poisoned(poisoned)) => Some(poisoned.into_inner()),
        Err(std::sync::TryLockError::WouldBlock) => None,
    }
}

/// Whether a change holds the engine right now (E4: a session waits for one
/// only while it is really running).
pub fn engine_busy() -> bool {
    matches!(engine().try_lock(), Err(std::sync::TryLockError::WouldBlock))
}

/// Tests: a test thread can take an engine lock of its own, so what the app
/// does with a free or a busy lock is tested on the app's own path, and never
/// decided by another test holding [`LOCK`] at the same time.
#[cfg(test)]
pub(crate) mod test_lock {
    use std::cell::Cell;
    use std::sync::Mutex;

    thread_local! {
        static OWN: Cell<Option<&'static Mutex<()>>> = const { Cell::new(None) };
    }

    /// From now on this thread's engine changes use a lock of their own,
    /// given back so a test can hold it (a busy engine).
    pub(crate) fn own_for_this_thread() -> &'static Mutex<()> {
        OWN.with(|cell| match cell.get() {
            Some(own) => own,
            None => {
                let own: &'static Mutex<()> = Box::leak(Box::new(Mutex::new(())));
                cell.set(Some(own));
                own
            }
        })
    }

    pub(super) fn own() -> Option<&'static Mutex<()>> {
        OWN.with(|cell| cell.get())
    }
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
    /// change stops there as a quit would: nothing more, the journal stays.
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

    /// Steps counted since [`arm`].
    pub fn steps_done() -> usize {
        DONE.with(|c| c.get())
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

/// Tests: the change stopped as a quit would; do nothing more.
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

// ── Paths, links, hashes ───────────────────────────────────────────────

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
/// the rename itself then says no.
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

fn sha_bytes(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn sha_of(path: &Path) -> Option<String> {
    fs::read(path).ok().map(|bytes| sha_bytes(&bytes))
}

fn same_bytes(a: &Path, b: &Path) -> bool {
    matches!((fs::read(a), fs::read(b)), (Ok(x), Ok(y)) if x == y)
}

/// A name for one change's set-aside edited copies.
fn stamp() -> String {
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    ms.to_string()
}

/// Put `bytes` at `dst` through a temporary file made new (`create_new`,
/// which never opens through a link already there) and a rename, so a
/// session never reads half a file.
fn write_new_then_rename(dst: &Path, bytes: &[u8]) -> io::Result<()> {
    checkpoint()?;
    let parent = dst.parent().ok_or_else(|| io::Error::other("no folder"))?;
    let name = dst.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let mut n = 0u32;
    let (tmp, mut file) = loop {
        let tmp = parent.join(format!("{name}.{}-{n}{}", std::process::id(), crate::atomic::TEMP_SUFFIX));
        match fs::OpenOptions::new().write(true).create_new(true).open(&tmp) {
            Ok(file) => break (tmp, file),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists && n < 100 => n += 1,
            Err(e) => return Err(e),
        }
    };
    let written = file.write_all(bytes).and_then(|()| file.flush());
    drop(file);
    let result = written.and_then(|()| platform::rename(&tmp, dst));
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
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

/// Whether `path`'s real place lies inside the primary's folder (or is it):
/// a secondary folder reached through a link into the primary. Sharing it
/// would move the primary's own files, so it is refused.
fn inside_primary(path: &Path, main: &Path) -> bool {
    match (platform::canonicalize(path), platform::canonicalize(main)) {
        (Ok(real), Ok(main)) => within(&real, &main),
        _ => false,
    }
}

/// The step that makes `at` a link to `target`, or `None` when it already
/// is one and `target` is there. Every name is checked here, before
/// anything moves: one clash refuses the whole share (S17). `ours`: children
/// of `at` that are Plyloft's own per-conversation names reaching `target`'s
/// same-named child (1.180.1); they are left out here and removed by the
/// caller just before the share runs.
fn plan_share(
    main: &Path,
    account: &Path,
    at: &Path,
    target: &Path,
    aside_dir: &Path,
    memory_aside: bool,
    ours: &[OsString],
) -> Result<Option<Step>, ShareError> {
    let step = |moves: Vec<Move>, was_folder: bool, linked_before: bool| Step::Share {
        account: account.to_path_buf(),
        at: at.to_path_buf(),
        target: target.to_path_buf(),
        moves,
        was_folder,
        linked_before,
        memory_aside,
        aside_dir: Some(aside_dir.to_path_buf()),
    };
    let meta = match fs::symlink_metadata(at) {
        Ok(meta) => meta,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Some(step(Vec::new(), false, false))),
        Err(e) => return Err(failed(e)),
    };
    if meta.file_type().is_symlink() {
        if !points_to(at, target) {
            return Err(ShareError::LinkedElsewhere(at.to_path_buf()));
        }
        return Ok((!target.is_dir()).then(|| step(Vec::new(), false, true)));
    }
    if !meta.is_dir() {
        return Err(ShareError::NotAFolder(at.to_path_buf()));
    }
    if inside_primary(at, main) {
        return Err(ShareError::LinkedElsewhere(at.to_path_buf()));
    }
    match fs::symlink_metadata(target) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(failed(e)),
        Ok(_) if target.is_dir() => {}
        Ok(_) => return Err(ShareError::NotAFolder(target.to_path_buf())),
    }
    if !same_disk(at, target) {
        return Err(ShareError::OtherDisk);
    }
    let mut asides = Vec::new();
    let mut children = Vec::new();
    for name in entries(at).map_err(failed)? {
        if ours.contains(&name) {
            continue;
        }
        if memory_aside && name == MEMORY {
            asides.push(Move { from: at.join(&name), to: free_name(&aside_dir.join(MEMORY)), aside: true });
            continue;
        }
        let to = target.join(&name);
        if exists_here(&to) {
            return Err(ShareError::Clash(to));
        }
        children.push(Move { from: at.join(&name), to, aside: false });
    }
    asides.extend(children);
    Ok(Some(step(asides, true, false)))
}

/// Where a share sets things aside: the step's own folder, or, for a step
/// written without one, `.plyloft-own/<at's name>` in its account.
fn aside_dir_of(step: &Step) -> PathBuf {
    match step {
        Step::Share { aside_dir: Some(dir), .. } => dir.clone(),
        Step::Share { account, at, .. } => account.join(OWN_DIR).join(at.file_name().unwrap_or_default()),
        Step::UseMain { account, .. } | Step::BringHome { account, .. } => account.join(OWN_DIR),
    }
}

/// Move one child of `at`: a `memory/` to the set-aside folder (projects
/// only), a name the primary already holds to `not-shared/` (the primary's
/// is never touched), anything else into the primary. Returns where a
/// not-shared child went.
fn move_child(from: &Path, to: &Path, aside_dir: &Path, memory_aside: bool) -> io::Result<Option<PathBuf>> {
    if memory_aside && from.file_name().and_then(|n| n.to_str()) == Some(MEMORY) {
        move_entry(from, &free_name(&aside_dir.join(MEMORY)))?;
        return Ok(None);
    }
    if exists_here(to) {
        let name = from.file_name().unwrap_or_default();
        let aside = free_name(&aside_dir.join(NOT_SHARED_DIR).join(name));
        move_entry(from, &aside)?;
        return Ok(Some(aside));
    }
    move_entry(from, to)?;
    Ok(None)
}

/// Do a share, or finish one, so it never gets stuck: the target folder
/// made; the planned moves not yet done; then `at` listed again, so a child
/// written meanwhile goes too; `at` (empty by now) removed; the link made.
/// Returns the children set aside because the primary already had their
/// names. Safe to run again.
fn execute_share(step: &Step) -> io::Result<Vec<PathBuf>> {
    let Step::Share { at, target, moves, memory_aside, .. } = step else { return Ok(Vec::new()) };
    let aside_dir = aside_dir_of(step);
    let mut set_aside = Vec::new();
    if !target.is_dir() {
        checkpoint()?;
        fs::create_dir_all(target)?;
    }
    // The planned moves first, in order: a quit is judged by them.
    for mv in moves {
        if !exists_here(&mv.from) {
            continue;
        }
        if mv.aside {
            move_entry(&mv.from, &mv.to)?;
        } else if let Some(aside) = move_child(&mv.from, &mv.to, &aside_dir, false)? {
            set_aside.push(aside);
        }
    }
    let mut tries = 0;
    while is_real_dir(at) {
        for name in entries(at)? {
            if let Some(aside) = move_child(&at.join(&name), &target.join(&name), &aside_dir, *memory_aside)? {
                set_aside.push(aside);
            }
        }
        checkpoint()?;
        if let Err(e) = fs::remove_dir(at) {
            // Something was written into it meanwhile: list it again.
            tries += 1;
            if tries >= 3 || !entries(at).is_ok_and(|left| !left.is_empty()) {
                return Err(e);
            }
        }
    }
    if !points_to(at, target) {
        checkpoint()?;
        if let Some(parent) = at.parent() {
            fs::create_dir_all(parent)?;
        }
        platform::link(target, at)?;
    }
    Ok(set_aside)
}

/// Put a share that stopped part way right: kept when its link is there,
/// finished when anything of it reached the primary, else undone. Nothing
/// leaves the primary either way. A step whose account is gone is skipped.
fn settle_share(step: &Step) -> io::Result<Recovered> {
    let Step::Share { account, at, target, moves, .. } = step else {
        return Err(io::Error::other("not a share"));
    };
    if !account.is_dir() {
        return Ok(Recovered::AccountGone { account: account.clone() });
    }
    if points_to(at, target) && target.is_dir() {
        return Ok(Recovered::Kept { at: at.clone() });
    }
    let moved_in = moves.iter().any(|m| !m.aside && exists_here(&m.to) && !exists_here(&m.from));
    if !moved_in {
        undo_share(step)?;
        return Ok(Recovered::Undone { at: at.clone() });
    }
    let set_aside = execute_share(step)?;
    if set_aside.is_empty() {
        Ok(Recovered::Finished { at: at.clone() })
    } else {
        Ok(Recovered::FinishedWith { at: at.clone(), set_aside })
    }
}

/// Undo a share that moved nothing into the primary: its set-asides come
/// back and a link it made goes. The primary is not touched (a folder made
/// there stays).
fn undo_share(step: &Step) -> io::Result<()> {
    let Step::Share { at, target, moves, was_folder, linked_before, .. } = step else {
        return Err(io::Error::other("not a share"));
    };
    if !*linked_before && points_to(at, target) {
        platform::remove_link(at)?;
    }
    for mv in moves.iter().rev().filter(|m| m.aside) {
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
    Ok(())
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

/// Journal `account`'s steps (other accounts' steps stay as they are), then
/// do them one by one, each dropped from the journal once done. A failure
/// on a step: when nothing of it reached the primary it is undone and the
/// later steps are not started ([`Failed`]); otherwise it is finished once
/// more, and if that fails too it stays in the journal for the launch pass
/// ([`Unfinished`]). Steps before it stay shared either way. Returns the
/// children set aside in `not-shared/`.
///
/// [`Failed`]: ShareError::Failed
/// [`Unfinished`]: ShareError::Unfinished
fn run_batch(journal: &Path, account: &Path, steps: Vec<Step>) -> Result<Vec<PathBuf>, ShareError> {
    let mut set_aside = Vec::new();
    if steps.is_empty() {
        return Ok(set_aside);
    }
    write_account_steps(journal, account, &steps)?;
    for (i, step) in steps.iter().enumerate() {
        match execute_share(step) {
            Ok(aside) => set_aside.extend(aside),
            Err(error) => {
                if crashed() {
                    return Err(failed(error));
                }
                let at = match step {
                    Step::Share { at, .. } => at.clone(),
                    Step::UseMain { account, .. } | Step::BringHome { account, .. } => account.clone(),
                };
                match settle_share(step) {
                    Ok(Recovered::Undone { .. }) | Ok(Recovered::AccountGone { .. }) => {
                        clear_account_steps(journal, account);
                        return Err(failed(error));
                    }
                    Ok(Recovered::FinishedWith { set_aside: aside, .. }) => set_aside.extend(aside),
                    Ok(_) => {}
                    Err(again) => {
                        write_account_steps(journal, account, std::slice::from_ref(step))?;
                        return Err(ShareError::Unfinished { at, why: format!("{error}; then: {again}") });
                    }
                }
            }
        }
        write_account_steps(journal, account, &steps[i + 1..])?;
    }
    Ok(set_aside)
}

// ── One conversation alone (1.180.1) ───────────────────────────────────

/// What a recorded per-conversation name is now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum EntryNow {
    /// It still reaches the primary's item, from a folder of the secondary's
    /// own: Plyloft's to remove.
    Ours,
    /// Nothing at that name.
    Gone,
    /// Something else is there, or it is reached through a link (then it is
    /// the primary's own item): never touched.
    Other,
}

/// `at` reaches the primary's `target`: a link to it (whether `target` is
/// there or not), or on Windows the same file under a second name (a hard
/// link; only while `target` is there, else `at` holds the only name).
fn reaches(at: &Path, target: &Path) -> bool {
    if is_link(at) {
        return points_to(at, target);
    }
    same_item(at, target)
}

/// Both names hold one file (a hard link). Never on unix, where Plyloft's
/// names are symbolic links and a rename leaves no second name.
fn same_item(a: &Path, b: &Path) -> bool {
    #[cfg(windows)]
    {
        is_real_file(a) && is_real_file(b) && platform::same_file(a, b)
    }
    #[cfg(not(windows))]
    {
        let _ = (a, b);
        false
    }
}

/// Remove a name Plyloft made, never what it reaches: a link as a link; on
/// Windows a hard link's name (the file stays under the primary's name).
/// Only called once [`SharePair::entry_now`] said [`EntryNow::Ours`].
fn remove_name(at: &Path) -> io::Result<()> {
    checkpoint()?;
    if is_link(at) {
        return platform::retry_shared(|| platform::remove_link(at));
    }
    if cfg!(windows) && is_real_file(at) {
        return platform::retry_shared(|| fs::remove_file(at));
    }
    Err(io::Error::other("not a name Plyloft made"))
}

/// The plan files of conversation `id` in `dir`: Claude names them
/// `<slug>-of-<id>.md` (`compare.rs`, measured on 2.1.331). A plan named
/// only by its slug can't be tied to the conversation and is left out.
fn conversation_plans(dir: &Path, id: &str) -> Vec<String> {
    let end = format!("-of-{id}.md");
    entries(dir)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|n| n.into_string().ok())
        .filter(|n| n.ends_with(&end) && check_name(n).is_ok())
        .collect()
}

/// Whether part of a bring-home reached the primary: a move whose name the
/// primary now holds, and the secondary no longer (or holds as the same
/// file: the Windows rename's first half).
fn reached_primary(step: &Step) -> bool {
    let Step::BringHome { moves, .. } = step else { return false };
    moves.iter().any(|m| exists_here(&m.to) && (!exists_here(&m.from) || same_item(&m.from, &m.to)))
}

/// Where a bring-home sets aside an item whose name the primary got
/// meanwhile: `.plyloft-own/projects/<key>/` or `.plyloft-own/<folder>/`,
/// as a share does.
fn bring_home_aside(account: &Path, from: &Path) -> PathBuf {
    let parent = from.parent().unwrap_or(account);
    let rel = parent.strip_prefix(account).map(Path::to_path_buf).unwrap_or_default();
    account.join(OWN_DIR).join(rel)
}

/// Do a bring-home, or finish one, so it never gets stuck: each move not yet
/// done is renamed into the primary, never over a name there (one the
/// primary got meanwhile: set aside in `not-shared/`, the primary's left
/// alone); then each of Plyloft's names is removed while it still reaches
/// the primary's item; then the account's record lets go of the
/// conversation's names that are gone. Safe to run again.
fn execute_bring_home(main: &Path, step: &Step) -> io::Result<()> {
    let Step::BringHome { account, id, moves, unlinks, .. } = step else {
        return Err(io::Error::other("not a bring-home"));
    };
    // A move whose folder is no longer the secondary's own (it became a link
    // into the primary since the step was written), or whose two ends are
    // one place, would move or remove the primary's own item: skipped, and
    // the step stays for the launch pass (only forward, never undone).
    let mut skipped = false;
    for mv in moves {
        if !exists_here(&mv.from) {
            continue;
        }
        if !own_move(main, mv) {
            skipped = true;
            continue;
        }
        if exists_here(&mv.to) {
            if same_item(&mv.from, &mv.to) {
                // The Windows rename stopped after its hard link.
                checkpoint()?;
                platform::retry_shared(|| fs::remove_file(&mv.from))?;
                continue;
            }
            let name = mv.from.file_name().unwrap_or_default();
            let aside = free_name(&bring_home_aside(account, &mv.from).join(NOT_SHARED_DIR).join(name));
            move_entry(&mv.from, &aside)?;
            continue;
        }
        checkpoint()?;
        if let Some(parent) = mv.to.parent() {
            fs::create_dir_all(parent)?;
        }
        platform::rename_no_replace(&mv.from, &mv.to)?;
    }
    for un in unlinks {
        if !exists_here(&un.from) {
            continue;
        }
        let own_folder = un.from.parent().is_some_and(|p| is_real_dir(p) && !inside_primary(p, main));
        if own_folder && reaches(&un.from, &un.to) {
            remove_name(&un.from)?;
        }
        // Otherwise it is no longer Plyloft's name: never touched.
    }
    let pair = SharePair::new(main, account, Path::new(""));
    let mut state = pair.read_state().map_err(|e| io::Error::other(e.to_string()))?;
    let before = state.clone();
    for alone in state.conversations.iter_mut().filter(|c| c.id == *id) {
        alone.entries.retain(|e| pair.entry_now(e) == EntryNow::Ours);
    }
    state.conversations.retain(|c| !c.entries.is_empty());
    if state != before {
        checkpoint()?;
        pair.write_state(&state)?;
    }
    if skipped {
        return Err(io::Error::other("a move's folder is no longer the account's own"));
    }
    Ok(())
}

/// A bring-home's move may run: `from`'s folder is a real folder of the
/// secondary's own (not reached through a link, not inside the primary), and
/// `from` and `to` are not one place.
fn own_move(main: &Path, mv: &Move) -> bool {
    let own_folder = mv.from.parent().is_some_and(|p| is_real_dir(p) && !inside_primary(p, main));
    own_folder && !same_path(&mv.from, &mv.to)
}

/// Put a bring-home that a quit stopped right: when nothing of it reached
/// the primary it is dropped (nothing had changed); otherwise it goes
/// forward. Nothing leaves the primary either way.
fn settle_bring_home(main: &Path, step: &Step) -> io::Result<Recovered> {
    let Step::BringHome { account, moves, .. } = step else {
        return Err(io::Error::other("not a bring-home"));
    };
    if !account.is_dir() {
        return Ok(Recovered::AccountGone { account: account.clone() });
    }
    if !moves.is_empty() && !reached_primary(step) {
        return Ok(Recovered::BroughtHome { account: account.clone(), finished: false });
    }
    execute_bring_home(main, step)?;
    Ok(Recovered::BroughtHome { account: account.clone(), finished: true })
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

/// What turning off will do, worked out before it does any of it, so a
/// clash changes nothing.
#[derive(Default)]
struct OffPlan {
    links: Vec<PathBuf>,
    /// The copy, its recorded path and the hash written.
    copies: Vec<(PathBuf, String, String)>,
    clear_before: Vec<PathBuf>,
    /// Only when forced: what stands where a set-aside item comes back, and
    /// its path under `in-the-way/`.
    in_the_way: Vec<(PathBuf, PathBuf)>,
    restores: Vec<Move>,
    clear_after: Vec<PathBuf>,
}

/// What the refresh does with one of the primary's files.
#[derive(PartialEq)]
enum CopyAction {
    Write,
    /// The copy there was edited since it was written: set it aside first.
    AsideThenWrite,
    /// It already holds the primary's bytes: only the record changes.
    Record,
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

    /// The account folder is there, and isn't reached through the primary.
    fn account_there(&self) -> Result<(), ShareError> {
        if !is_real_dir(&self.account) {
            return Err(ShareError::NotAFolder(self.account.clone()));
        }
        if inside_primary(&self.account, &self.main) {
            return Err(ShareError::LinkedElsewhere(self.account.clone()));
        }
        Ok(())
    }

    fn read_state(&self) -> Result<State, ShareError> {
        let path = self.state_path();
        let parse = |bytes: &[u8]| serde_json::from_slice::<State>(bytes).map_err(|e| e.to_string());
        match crate::atomic::load_or_set_aside_versioned(&path, ("version", STATE_VERSION), parse) {
            Ok(Loaded::Read(state)) if state.version > STATE_VERSION => Err(ShareError::Newer(path)),
            Ok(Loaded::Read(state)) => Ok(state.sanitized()),
            Ok(Loaded::Newer(_)) => Err(ShareError::Newer(path)),
            Ok(Loaded::Missing | Loaded::SetAside(_)) => Ok(State::default()),
            Err(e) => Err(ShareError::Failed(e)),
        }
    }

    fn write_state(&self, state: &State) -> io::Result<()> {
        let mut state = state.clone();
        state.version = state.written_version();
        crate::atomic::write_atomic_json(&self.state_path(), &state).map_err(io::Error::other)
    }

    /// Move an item of the account's own that is in the way to
    /// `.plyloft-own/in-the-way/<stamp>/<rel>`. Never pruned.
    fn set_aside_edited(&self, path: &Path, rel: &Path, stamp: &str) -> io::Result<()> {
        let to = free_name(&self.own_dir().join(IN_THE_WAY_DIR).join(stamp).join(rel));
        move_entry(path, &to)
    }

    /// Move an edited copy to `.plyloft-own/edited/<stamp>/<rel>`, keeping
    /// only the newest set-aside of each file: an older one of the same file
    /// goes.
    fn set_aside_copy(&self, path: &Path, rel: &Path, stamp: &str) -> io::Result<()> {
        let edited = self.own_dir().join(EDITED_DIR);
        for older in entries(&edited)? {
            let old = edited.join(&older).join(rel);
            if is_real_file(&old) {
                fs::remove_file(&old)?;
                for dir in old.ancestors().skip(1) {
                    if dir == edited || fs::remove_dir(dir).is_err() {
                        break;
                    }
                }
            }
        }
        move_entry(path, &free_name(&edited.join(stamp).join(rel)))
    }

    /// Whether the account uses the primary's skills and settings, as this
    /// module last left it.
    #[allow(dead_code)] // used by E5/E6
    pub fn is_using_main(&self) -> bool {
        let _guard = lock();
        self.read_state().is_ok_and(|s| s.on)
    }

    /// [`Self::is_using_main`], or `None` when the record can't be read
    /// (the launch pass then keeps `usesMain` as it was).
    pub fn using_main_state(&self) -> Option<bool> {
        let _guard = lock();
        self.read_state().ok().map(|s| s.on)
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
    /// conversations are renamed into the primary's folder one by one first,
    /// and its own `memory/` is set aside in `.plyloft-own/projects/<key>/`.
    /// A key already linked into the primary's does nothing; a link to
    /// anywhere else is refused, and so is a `projects/` that is itself a
    /// link or lies inside the primary. Every name is checked first: one
    /// clash moves nothing at all.
    #[cfg_attr(not(test), allow(dead_code))] // Continue on uses link_when
    pub fn link_projects(&self, keys: &[String]) -> Result<(), ShareError> {
        self.link_projects_report(keys).map(|_| ())
    }

    /// [`Self::link_projects`], returning the children set aside in
    /// `.plyloft-own/projects/<key>/not-shared/` because the primary got the
    /// same name between the check and the move.
    #[cfg_attr(not(test), allow(dead_code))] // Continue on uses link_when
    pub fn link_projects_report(&self, keys: &[String]) -> Result<Vec<PathBuf>, ShareError> {
        let _guard = lock();
        self.link_projects_locked(keys)
    }

    fn link_projects_locked(&self, keys: &[String]) -> Result<Vec<PathBuf>, ShareError> {
        self.account_there()?;
        not_pending(&self.journal, &self.account)?;
        let mine = self.account.join(PROJECTS);
        let main = self.main.join(PROJECTS);
        if is_link(&mine) || (is_real_dir(&mine) && inside_primary(&mine, &self.main)) {
            return Err(ShareError::LinkedElsewhere(mine));
        }
        let state = self.read_state()?;
        let mut steps = Vec::new();
        let mut converge = Vec::new();
        let mut seen: Vec<String> = Vec::new();
        for key in keys {
            check_name(key)?;
            let at_name = find_child(&mine, key).unwrap_or_else(|| key.clone());
            if seen.iter().any(|s| same_name(s, &at_name)) {
                continue;
            }
            seen.push(at_name.clone());
            let target_name = find_child(&main, &at_name).unwrap_or_else(|| at_name.clone());
            let aside_dir = self.own_dir().join(PROJECTS).join(&at_name);
            let at = mine.join(&at_name);
            let (ours, found) = self.ours_in(&state, &format!("{PROJECTS}/{at_name}"));
            if let Some(step) = plan_share(&self.main, &self.account, &at, &main.join(&target_name), &aside_dir, true, &ours)? {
                steps.push(step);
            }
            converge.extend(found);
        }
        self.run_converged(steps, converge)
    }

    /// Share `plans/` and `file-history/` (they go with conversations: a
    /// transcript names its plan by path, and rewind needs the history).
    /// The same way as [`Self::link_projects`]; kept when the account stops
    /// using the primary's skills and settings. 1.180.1: Add calls it on a
    /// new account's folder (`ai_accounts::link_side_for_new`).
    pub fn link_conversation_side(&self) -> Result<(), ShareError> {
        self.link_conversation_side_report().map(|_| ())
    }

    /// [`Self::link_conversation_side`], returning what was set aside in
    /// `.plyloft-own/<folder>/not-shared/`.
    pub fn link_conversation_side_report(&self) -> Result<Vec<PathBuf>, ShareError> {
        let _guard = lock();
        self.link_conversation_side_locked()
    }

    fn link_conversation_side_locked(&self) -> Result<Vec<PathBuf>, ShareError> {
        self.account_there()?;
        not_pending(&self.journal, &self.account)?;
        let state = self.read_state()?;
        let mut steps = Vec::new();
        let mut converge = Vec::new();
        for name in CONVERSATION_SIDE {
            let at = self.account.join(name);
            let aside_dir = self.own_dir().join(name);
            let (ours, found) = self.ours_in(&state, name);
            if let Some(step) = plan_share(&self.main, &self.account, &at, &self.main.join(name), &aside_dir, false, &ours)? {
                steps.push(step);
            }
            converge.extend(found);
        }
        self.run_converged(steps, converge)
    }

    // ── 1.180.1: one conversation alone ────────────────────────────────

    /// What the recorded name `entry` is now ([`EntryNow`]). A name whose
    /// folder isn't the secondary's own (a link, or inside the primary)
    /// reads as the primary's own item: [`EntryNow::Other`].
    fn entry_now(&self, entry: &AloneEntry) -> EntryNow {
        let at = self.account.join(rel_path(&entry.rel));
        if !exists_here(&at) {
            return EntryNow::Gone;
        }
        let own_folder = at.parent().is_some_and(|p| is_real_dir(p) && !inside_primary(p, &self.main));
        if own_folder && reaches(&at, &self.main.join(rel_path(&entry.target))) {
            EntryNow::Ours
        } else {
            EntryNow::Other
        }
    }

    /// The recorded names directly in the account's folder `dir`
    /// (`projects/<key>`, `plans`, `file-history`) that are still
    /// [`EntryNow::Ours`]: their names, for [`plan_share`] to leave out, and
    /// their entries, for [`Self::run_converged`]. One that no longer is
    /// stays where it is and is logged (its kind only); the share then
    /// refuses on its name when the primary holds it too.
    fn ours_in(&self, state: &State, dir: &str) -> (Vec<OsString>, Vec<AloneEntry>) {
        let mut names = Vec::new();
        let mut found = Vec::new();
        for entry in state.alone_entries() {
            let Some((parent, name)) = entry.rel.rsplit_once('/') else { continue };
            let in_dir = parent.split('/').zip(dir.split('/')).all(|(a, b)| same_name(a, b))
                && parent.split('/').count() == dir.split('/').count();
            if !in_dir {
                continue;
            }
            match self.entry_now(entry) {
                EntryNow::Ours => {
                    names.push(OsString::from(name));
                    found.push(entry.clone());
                }
                EntryNow::Gone => {}
                EntryNow::Other => {
                    log::warn!("claude_share: a per-conversation name was changed since Plyloft made it; it is left as it is");
                }
            }
        }
        (names, found)
    }

    /// The whole-folder share's batch, with Plyloft's own per-conversation
    /// names (`ours`) removed first: they reach the primary's same items, so
    /// they would make the share refuse. When the share stops before
    /// anything of it reached the primary, they are made again; when it
    /// shares (or goes forward), the record lets go of them.
    fn run_converged(&self, steps: Vec<Step>, ours: Vec<AloneEntry>) -> Result<Vec<PathBuf>, ShareError> {
        if !ours.is_empty() {
            let mut removed = Vec::new();
            for entry in &ours {
                if let Err(e) = remove_name(&self.account.join(rel_path(&entry.rel))) {
                    self.restore_ours(&removed);
                    return Err(failed(e));
                }
                removed.push(entry.clone());
            }
            log::info!("claude_share: {} per-conversation names removed before the whole-folder share", ours.len());
        }
        let result = run_batch(&self.journal, &self.account, steps);
        if !ours.is_empty() {
            if !matches!(result, Ok(_) | Err(ShareError::Unfinished { .. })) {
                self.restore_ours(&ours);
            }
            self.forget_gone(&ours);
        }
        result
    }

    /// Make Plyloft's removed names again (a share that stopped and was
    /// undone), each only where its folder is still the secondary's own and
    /// nothing is at the name. Logged when one can't be.
    fn restore_ours(&self, entries: &[AloneEntry]) {
        for entry in entries {
            let at = self.account.join(rel_path(&entry.rel));
            let target = self.main.join(rel_path(&entry.target));
            let own_folder = at.parent().is_some_and(|p| is_real_dir(p) && !inside_primary(p, &self.main));
            if !own_folder || exists_here(&at) || !exists_here(&target) {
                continue;
            }
            let made = match entry.kind {
                EntryKind::Folder => platform::link(&target, &at),
                EntryKind::File => platform::link_file(&target, &at),
            };
            if made.is_err() {
                log::warn!("claude_share: a per-conversation name couldn't be made again");
            }
        }
    }

    /// Drop these names from the record when they are no longer Plyloft's
    /// (gone, or reached through the share's link now).
    fn forget_gone(&self, entries: &[AloneEntry]) {
        let Ok(mut state) = self.read_state() else { return };
        let rels: Vec<String> =
            entries.iter().filter(|e| self.entry_now(e) != EntryNow::Ours).map(|e| e.rel.clone()).collect();
        if rels.is_empty() {
            return;
        }
        state.forget(&rels);
        if let Err(e) = self.write_state(&state) {
            log::warn!("claude_share: the record of per-conversation names not updated: {}", e.kind());
        }
    }

    /// The launch pass, for one account (under the engine's lock): each
    /// recorded per-conversation name that is gone, or is no longer
    /// Plyloft's, is dropped from the record and never touched. Returns how
    /// many were dropped.
    pub(crate) fn settle_names(&self) -> Result<usize, ShareError> {
        let mut state = self.read_state()?;
        let rels: Vec<String> =
            state.alone_entries().filter(|e| self.entry_now(e) != EntryNow::Ours).map(|e| e.rel.clone()).collect();
        if rels.is_empty() {
            return Ok(0);
        }
        state.forget(&rels);
        self.write_state(&state).map_err(failed)?;
        Ok(rels.len())
    }

    /// The name of the primary's project folder holding conversation `id`'s
    /// transcript (a real file): one of `keys` first, else any.
    fn primary_key_of(&self, keys: &[String], transcript: &str) -> Option<String> {
        let projects = self.main.join(PROJECTS);
        let holds = |name: &str| is_real_dir(&projects.join(name)) && is_real_file(&projects.join(name).join(transcript));
        keys.iter()
            .filter_map(|key| find_child(&projects, key))
            .find(|name| holds(name))
            .or_else(|| {
                entries(&projects)
                    .unwrap_or_default()
                    .into_iter()
                    .filter_map(|n| n.into_string().ok())
                    .find(|name| check_name(name).is_ok() && holds(name))
            })
    }

    /// The name of the secondary's project folder that has something at
    /// conversation `id`'s transcript name: one of `keys` first, else any.
    fn own_key_of(&self, keys: &[String], transcript: &str) -> Option<String> {
        let projects = self.account.join(PROJECTS);
        let holds = |name: &str| exists_here(&projects.join(name).join(transcript));
        keys.iter()
            .filter_map(|key| find_child(&projects, key))
            .find(|name| holds(name))
            .or_else(|| {
                entries(&projects)
                    .unwrap_or_default()
                    .into_iter()
                    .filter_map(|n| n.into_string().ok())
                    .find(|name| check_name(name).is_ok() && holds(name))
            })
    }

    /// 1.180.1 (D1): the secondary reaches conversation `id` (in the
    /// primary's folder) by names of its own, while other sessions of it run:
    /// `projects/<key>/<id>/`, `file-history/<id>/` (links) and
    /// `projects/<key>/<id>.jsonl`, `plans/*-of-<id>.md` (second names,
    /// [`platform::link_file`]), each only where that side isn't linked as a
    /// whole already. Every name is checked first: one already there refuses
    /// it all ([`ShareError::Clash`]), except one Plyloft recorded that still
    /// reaches the same item (a press again). The names are recorded before
    /// they are made; the primary gets only the two empty folders when
    /// absent. When one can't be made, or the transcript isn't reached from
    /// the secondary afterwards, the names made are removed and the record
    /// lets go of them.
    pub fn link_alone(&self, keys: &[String], id: &str) -> Result<(), ShareError> {
        let _guard = lock();
        self.link_alone_locked(keys, id)
    }

    fn link_alone_locked(&self, keys: &[String], id: &str) -> Result<(), ShareError> {
        self.account_there()?;
        not_pending(&self.journal, &self.account)?;
        check_name(id)?;
        for key in keys {
            check_name(key)?;
        }
        let transcript = format!("{id}.jsonl");
        let key = self
            .primary_key_of(keys, &transcript)
            .ok_or_else(|| ShareError::Failed("the conversation isn't in the primary's folder".into()))?;
        let mine = self.account.join(PROJECTS);
        if is_link(&mine) || (is_real_dir(&mine) && inside_primary(&mine, &self.main)) {
            return Err(ShareError::LinkedElsewhere(mine));
        }
        if exists_here(&mine) && !is_real_dir(&mine) {
            return Err(ShareError::NotAFolder(mine));
        }
        let at_name = find_child(&mine, &key).unwrap_or_else(|| key.clone());
        check_name(&at_name)?;
        let entry = |rel: String, target: String, kind: EntryKind| AloneEntry { rel, target, kind };
        let mut planned = Vec::new();
        let mut last = None;
        let at_key = mine.join(&at_name);
        if !points_to(&at_key, &self.main.join(PROJECTS).join(&key)) {
            match fs::symlink_metadata(&at_key) {
                Ok(m) if m.file_type().is_symlink() => return Err(ShareError::LinkedElsewhere(at_key)),
                Ok(m) if !m.is_dir() => return Err(ShareError::NotAFolder(at_key)),
                _ => {}
            }
            planned.push(entry(format!("{PROJECTS}/{at_name}/{id}"), format!("{PROJECTS}/{key}/{id}"), EntryKind::Folder));
            last = Some(entry(
                format!("{PROJECTS}/{at_name}/{transcript}"),
                format!("{PROJECTS}/{key}/{transcript}"),
                EntryKind::File,
            ));
        }
        for side in CONVERSATION_SIDE {
            let at_side = self.account.join(side);
            let target_side = self.main.join(side);
            if points_to(&at_side, &target_side) {
                continue;
            }
            match fs::symlink_metadata(&at_side) {
                Ok(m) if m.file_type().is_symlink() => return Err(ShareError::LinkedElsewhere(at_side)),
                Ok(m) if !m.is_dir() => return Err(ShareError::NotAFolder(at_side)),
                Ok(_) if inside_primary(&at_side, &self.main) => return Err(ShareError::LinkedElsewhere(at_side)),
                _ => {}
            }
            if side == "file-history" {
                planned.push(entry(format!("{side}/{id}"), format!("{side}/{id}"), EntryKind::Folder));
            } else {
                for name in conversation_plans(&target_side, id) {
                    if is_real_file(&target_side.join(&name)) {
                        planned.push(entry(format!("{side}/{name}"), format!("{side}/{name}"), EntryKind::File));
                    }
                }
            }
        }
        // The transcript last: whoever finds it finds the rest.
        planned.extend(last);
        if planned.iter().any(|e| !valid_alone(e, id)) {
            return Err(ShareError::BadName(id.to_string()));
        }
        let mut state = self.read_state()?;
        let mut to_make = Vec::new();
        for e in &planned {
            let at = self.account.join(rel_path(&e.rel));
            if !exists_here(&at) {
                to_make.push(e.clone());
                continue;
            }
            let recorded = state.alone_entries().any(|r| r.rel == e.rel && r.target == e.target);
            if recorded && self.entry_now(e) == EntryNow::Ours {
                continue;
            }
            return Err(ShareError::Clash(at));
        }
        if !to_make.is_empty() && !same_disk(&self.account, &self.main) {
            return Err(ShareError::OtherDisk);
        }
        if !to_make.is_empty() {
            // Recorded before they are made, so none is ever unrecorded. An
            // entry recorded at the same name (toward a target since gone,
            // or under another key) is replaced: one name, one record.
            for c in state.conversations.iter_mut() {
                c.entries.retain(|x| !to_make.iter().any(|e| e.rel == x.rel));
            }
            state.conversations.retain(|c| !c.entries.is_empty() || (c.key == key && c.id == id));
            let at = match state.conversations.iter().position(|c| c.key == key && c.id == id) {
                Some(at) => at,
                None => {
                    state.conversations.push(Alone { key: key.clone(), id: id.to_string(), entries: Vec::new() });
                    state.conversations.len() - 1
                }
            };
            state.conversations[at].entries.extend(to_make.iter().cloned());
            checkpoint().map_err(failed)?;
            self.write_state(&state).map_err(failed)?;
        }
        let mut made: Vec<AloneEntry> = Vec::new();
        let result = (|| -> io::Result<()> {
            for e in &to_make {
                let at = self.account.join(rel_path(&e.rel));
                let target = self.main.join(rel_path(&e.target));
                if e.kind == EntryKind::Folder && !target.is_dir() {
                    // The only kind of write the primary takes here.
                    checkpoint()?;
                    fs::create_dir_all(&target)?;
                }
                if let Some(parent) = at.parent() {
                    if !parent.is_dir() {
                        checkpoint()?;
                        fs::create_dir_all(parent)?;
                    }
                }
                checkpoint()?;
                match e.kind {
                    EntryKind::Folder => platform::link(&target, &at)?,
                    EntryKind::File => platform::link_file(&target, &at)?,
                }
                made.push(e.clone());
            }
            Ok(())
        })();
        let error = match result {
            Ok(()) if mine.join(&at_name).join(&transcript).is_file() => return Ok(()),
            Ok(()) => ShareError::Failed("the conversation isn't reached from the secondary".into()),
            Err(e) => {
                if crashed() {
                    return Err(failed(e));
                }
                failed(e)
            }
        };
        // Undone: the names made go (as names), and the record lets go of
        // those that are gone. A folder made in the primary stays.
        for e in made.iter().rev() {
            if self.entry_now(e) == EntryNow::Ours {
                if let Err(err) = remove_name(&self.account.join(rel_path(&e.rel))) {
                    log::warn!("claude_share: a per-conversation name not removed after a failure: {}", err.kind());
                }
            }
        }
        self.forget_gone(&to_make);
        Err(error)
    }

    /// 1.180.1 (D2): conversation `id` of the secondary goes into the
    /// primary's folder alone, while other sessions of the secondary run: its
    /// own items there (`projects/<key>/<id>/`, `file-history/<id>/`,
    /// `plans/*-of-<id>.md`, then `projects/<key>/<id>.jsonl` last) are
    /// renamed into the primary's, never over a name there; the names
    /// Plyloft made for it ([`Self::link_alone`]) are removed as names. A
    /// side linked as a whole is the primary's already and left. Every name
    /// is checked first: one the primary also has, or a link Plyloft didn't
    /// make, refuses it all with nothing changed. Journaled first
    /// ([`Step::BringHome`]): a failure before anything reached the primary
    /// changes nothing ([`ShareError::Failed`]); after, it goes forward, and
    /// what still fails is left for the launch pass
    /// ([`ShareError::Unfinished`]).
    pub fn bring_home(&self, keys: &[String], id: &str) -> Result<(), ShareError> {
        let _guard = lock();
        self.bring_home_locked(keys, id)
    }

    fn bring_home_locked(&self, keys: &[String], id: &str) -> Result<(), ShareError> {
        self.account_there()?;
        not_pending(&self.journal, &self.account)?;
        check_name(id)?;
        for key in keys {
            check_name(key)?;
        }
        let state = self.read_state()?;
        let transcript = format!("{id}.jsonl");
        let mine = self.account.join(PROJECTS);
        if is_link(&mine) || (is_real_dir(&mine) && inside_primary(&mine, &self.main)) {
            return Err(ShareError::LinkedElsewhere(mine));
        }
        // (the secondary's item, the primary's, its path in the record)
        let mut items: Vec<(PathBuf, PathBuf, String)> = Vec::new();
        let mut last = None;
        let key = self.own_key_of(keys, &transcript);
        if let Some(at_name) = &key {
            let at_key = mine.join(at_name);
            let main_projects = self.main.join(PROJECTS);
            if is_real_dir(&at_key) {
                if inside_primary(&at_key, &self.main) {
                    return Err(ShareError::LinkedElsewhere(at_key));
                }
                let target_key = main_projects.join(find_child(&main_projects, at_name).unwrap_or_else(|| at_name.clone()));
                items.push((at_key.join(id), target_key.join(id), format!("{PROJECTS}/{at_name}/{id}")));
                last = Some((
                    at_key.join(&transcript),
                    target_key.join(&transcript),
                    format!("{PROJECTS}/{at_name}/{transcript}"),
                ));
            } else if !points_into(&at_key, &main_projects) {
                return Err(ShareError::LinkedElsewhere(at_key));
            }
            // A link into the primary's: its items are the primary's already.
        }
        for side in CONVERSATION_SIDE {
            let at_side = self.account.join(side);
            let target_side = self.main.join(side);
            if !is_real_dir(&at_side) {
                if is_link(&at_side) && !points_to(&at_side, &target_side) {
                    return Err(ShareError::LinkedElsewhere(at_side));
                }
                continue;
            }
            if inside_primary(&at_side, &self.main) {
                return Err(ShareError::LinkedElsewhere(at_side));
            }
            if side == "file-history" {
                items.push((at_side.join(id), target_side.join(id), format!("{side}/{id}")));
            } else {
                for name in conversation_plans(&at_side, id) {
                    items.push((at_side.join(&name), target_side.join(&name), format!("{side}/{name}")));
                }
            }
        }
        items.extend(last);
        let mut moves = Vec::new();
        let mut unlinks = Vec::new();
        for (from, to, rel) in items {
            if !exists_here(&from) {
                continue;
            }
            let ours = state
                .alone_entries()
                .find(|e| e.rel == rel && same_path(&self.main.join(rel_path(&e.target)), &to))
                .is_some_and(|e| self.entry_now(e) == EntryNow::Ours);
            if ours {
                unlinks.push(Move { from, to, aside: false });
                continue;
            }
            if is_link(&from) {
                return Err(ShareError::LinkedElsewhere(from));
            }
            if exists_here(&to) {
                return Err(ShareError::Clash(to));
            }
            moves.push(Move { from, to, aside: false });
        }
        if moves.is_empty() && unlinks.is_empty() {
            return Ok(());
        }
        if !moves.is_empty() && !same_disk(&self.account, &self.main) {
            return Err(ShareError::OtherDisk);
        }
        let step = Step::BringHome { account: self.account.clone(), key, id: id.to_string(), moves, unlinks };
        write_account_steps(&self.journal, &self.account, std::slice::from_ref(&step))?;
        let Err(error) = execute_bring_home(&self.main, &step) else {
            clear_account_steps(&self.journal, &self.account);
            return Ok(());
        };
        if crashed() {
            return Err(failed(error));
        }
        let started = matches!(&step, Step::BringHome { moves, .. } if moves.is_empty()) || reached_primary(&step);
        if !started {
            // Nothing reached the primary, and the names come after the
            // moves: nothing changed.
            clear_account_steps(&self.journal, &self.account);
            return Err(failed(error));
        }
        // Only forward from here: once more, then the launch pass.
        match execute_bring_home(&self.main, &step) {
            Ok(()) => {
                clear_account_steps(&self.journal, &self.account);
                Ok(())
            }
            Err(again) => {
                Err(ShareError::Unfinished { at: self.account.clone(), why: format!("{}; then: {}", error.kind(), again.kind()) })
            }
        }
    }

    /// Whether `plans/` and `file-history/` are already links to the
    /// primary's (E5 refuses a first link of them while any session runs on
    /// the account, in any project).
    pub fn conversation_side_linked(&self) -> bool {
        CONVERSATION_SIDE.iter().all(|name| points_to(&self.account.join(name), &self.main.join(name)))
    }

    /// 1.180.1: whether linking `plans/` and `file-history/` would move
    /// anything (one rename per item): one of them is a real folder of the
    /// secondary's with something in it (Plyloft's own names included). An
    /// absent or empty one is replaced by a link at once.
    pub fn side_holds_own(&self) -> bool {
        CONVERSATION_SIDE.iter().any(|name| {
            let at = self.account.join(name);
            // A folder that can't be read counts as holding items.
            is_real_dir(&at) && !entries(&at).is_ok_and(|names| names.is_empty())
        })
    }

    /// [`Self::link_projects`] for `keys`, then
    /// [`Self::link_conversation_side`], with `still_free` asked first while
    /// the engine's lock is held (E5 counts the account's sessions there
    /// again). `Ok(false)` when it says no: nothing changed. An error says
    /// which half stopped: after [`LinkPart::ConversationSide`] the project
    /// folders are already linked (E5 says S54, not S17).
    pub fn link_when(&self, keys: &[String], still_free: impl FnOnce() -> bool) -> Result<bool, (LinkPart, ShareError)> {
        let _guard = lock();
        if !still_free() {
            return Ok(false);
        }
        self.link_projects_locked(keys).map_err(|e| (LinkPart::Projects, e))?;
        self.link_conversation_side_locked().map(|_| true).map_err(|e| (LinkPart::ConversationSide, e))
    }

    /// 1.180.1: [`Self::link_conversation_side`] ahead of a session
    /// (`continue_on::share_ahead`), with `still_free` asked first under the
    /// engine's lock, which is never waited for. `None`: another change holds
    /// the engine, nothing done. `Ok(false)`: `still_free` said no, nothing
    /// changed.
    pub fn try_link_side_when(&self, still_free: impl FnOnce() -> bool) -> Option<Result<bool, ShareError>> {
        let _guard = try_lock()?;
        if !still_free() {
            return Some(Ok(false));
        }
        Some(self.link_conversation_side_locked().map(|_| true))
    }

    /// 1.180.1: [`Self::link_projects`] for `keys` ahead of a session, the
    /// same way as [`Self::try_link_side_when`].
    pub fn try_link_projects_when(&self, keys: &[String], still_free: impl FnOnce() -> bool) -> Option<Result<bool, ShareError>> {
        let _guard = try_lock()?;
        if !still_free() {
            return Some(Ok(false));
        }
        Some(self.link_projects_locked(keys).map(|_| true))
    }

    /// 1.180.1: whether the secondary's own folder for one of `keys` holds
    /// something a link would move into the primary's: anything but its
    /// `memory/`, which is set aside instead. A key that is a link, or has
    /// no folder, holds nothing of its own.
    ///
    /// Plyloft's own per-conversation names (1.180.1) aren't its own either:
    /// the share removes them, it doesn't move them.
    pub fn project_holds_own(&self, keys: &[String]) -> bool {
        let projects = self.account.join(PROJECTS);
        let state = self.read_state().unwrap_or_default();
        keys.iter().any(|key| {
            let Some(name) = find_child(&projects, key) else { return false };
            let at = projects.join(&name);
            let (ours, _) = self.ours_in(&state, &format!("{PROJECTS}/{name}"));
            is_real_dir(&at) && entries(&at).is_ok_and(|names| names.iter().any(|n| n != MEMORY && !ours.contains(n)))
        })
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
            let project = name.find(WORKTREE_KEY_MARK).map_or(&*name, |end| &name[..end]).to_string();
            if !projects.iter().any(|p| same_name(p, &project)) {
                projects.push(project);
            }
        }
        projects.len()
    }

    /// On: the account's own skills, agents, commands, rules, output styles,
    /// `settings.json` and `CLAUDE.md` are set aside in `.plyloft-own/`;
    /// then each of the primary's child folders is linked and each child
    /// file, `settings.json` and `CLAUDE.md` copied. Off: the links and
    /// copies this module recorded are removed (links as links; an edited
    /// copy set aside in `.plyloft-own/edited/`) and what was set aside
    /// comes back. Shared conversations stay shared either way. One clash
    /// changes nothing (S32, S46). E4 refuses it while sessions run on the
    /// account (S33).
    pub fn use_main(&self, on: bool) -> Result<(), ShareError> {
        let _guard = lock();
        self.use_main_locked(on)
    }

    /// [`Self::use_main`], with `still_free` asked first while the engine's
    /// lock is held (E4 counts the account's sessions there again). `Ok(false)`
    /// when it says no: nothing changed.
    pub fn use_main_when(&self, on: bool, still_free: impl FnOnce() -> bool) -> Result<bool, ShareError> {
        let _guard = lock();
        if !still_free() {
            return Ok(false);
        }
        self.use_main_locked(on).map(|()| true)
    }

    fn use_main_locked(&self, on: bool) -> Result<(), ShareError> {
        self.account_there()?;
        not_pending(&self.journal, &self.account)?;
        if on {
            return self.use_main_on();
        }
        let plan = self.off_plan(&self.read_state()?, false)?;
        write_account_steps(&self.journal, &self.account, &[self.use_main_step(false)])?;
        match self.run_off(plan) {
            Ok(()) => {
                clear_account_steps(&self.journal, &self.account);
                Ok(())
            }
            // The journal keeps the step: the launch pass finishes turning
            // it off.
            Err(e) => Err(ShareError::LeftForLaunch(e.to_string())),
        }
    }

    /// After a journal that couldn't be read ([`recover`] calls it for the
    /// accounts it is given): an account found half on (items set aside in
    /// `.plyloft-own/` while its record doesn't say on) is turned off from
    /// what is on disk. Only the links and copies recorded go; the set-aside
    /// items come back, and anything in their way is set aside in
    /// `.plyloft-own/in-the-way/`. `Ok(false)` when there was nothing to do.
    #[allow(dead_code)] // used by E5/E6
    pub fn repair(&self) -> Result<bool, ShareError> {
        self.repair_report().map(|done| done.is_some())
    }

    /// [`Self::repair`], returning `None` when there was nothing to do, else
    /// the links into the primary and the files equal to the primary's that
    /// Plyloft has no record of making: left where they are, for the log.
    pub fn repair_report(&self) -> Result<Option<Vec<PathBuf>>, ShareError> {
        let _guard = lock();
        self.repair_inner()
    }

    fn repair_inner(&self) -> Result<Option<Vec<PathBuf>>, ShareError> {
        if !is_real_dir(&self.account) {
            return Ok(None);
        }
        let state = self.read_state()?;
        let own = self.own_dir();
        let has_aside = LINKED_KINDS.iter().chain(COPIED_FILES.iter()).any(|n| exists_here(&own.join(n)));
        if state.on || !has_aside {
            return Ok(None);
        }
        let stamp = stamp();
        // Unrecorded things that look like ours: (where, the primary's
        // folder of that kind, the primary's file of that name).
        let mut unrecorded: Vec<(PathBuf, PathBuf, PathBuf)> = Vec::new();
        let mut run = || -> io::Result<()> {
            for kind in LINKED_KINDS {
                let src = self.main.join(kind);
                let dst = self.account.join(kind);
                if is_real_dir(&dst) {
                    for name in entries(&dst)? {
                        let path = dst.join(&name);
                        let rel = format!("{kind}/{}", name.to_string_lossy());
                        if state.links.contains(&rel) && points_into(&path, &src) {
                            checkpoint()?;
                            platform::remove_link(&path)?;
                        } else if let Some(copied) = state.copy(&rel).filter(|_| is_real_file(&path)) {
                            if sha_of(&path).as_deref() == Some(copied.sha256.as_str()) {
                                checkpoint()?;
                                fs::remove_file(&path)?;
                            } else {
                                self.set_aside_copy(&path, &rel_path(&rel), &stamp)?;
                            }
                        } else if points_into(&path, &src) || (is_real_file(&path) && same_bytes(&path, &src.join(&name))) {
                            unrecorded.push((path, src.clone(), src.join(&name)));
                        }
                    }
                }
                let aside = own.join(kind);
                if is_real_dir(&aside) {
                    for name in entries(&aside)? {
                        let to = dst.join(&name);
                        if exists_here(&to) {
                            self.set_aside_edited(&to, &Path::new(kind).join(&name), &stamp)?;
                        }
                        move_entry(&aside.join(&name), &to)?;
                    }
                    let _ = fs::remove_dir(&aside);
                } else if exists_here(&aside) {
                    if is_real_dir(&dst) && entries(&dst)?.is_empty() {
                        fs::remove_dir(&dst)?;
                    } else if exists_here(&dst) {
                        self.set_aside_edited(&dst, Path::new(kind), &stamp)?;
                    }
                    move_entry(&aside, &dst)?;
                }
            }
            for file in COPIED_FILES {
                let dst = self.account.join(file);
                let src = self.main.join(file);
                if let Some(copied) = state.copy(file).filter(|_| is_real_file(&dst)) {
                    if sha_of(&dst).as_deref() == Some(copied.sha256.as_str()) {
                        checkpoint()?;
                        fs::remove_file(&dst)?;
                    } else {
                        self.set_aside_copy(&dst, Path::new(file), &stamp)?;
                    }
                } else if is_real_file(&dst) && same_bytes(&dst, &src) {
                    unrecorded.push((dst.clone(), src.clone(), src));
                }
                let aside = own.join(file);
                if exists_here(&aside) {
                    if exists_here(&dst) {
                        self.set_aside_edited(&dst, Path::new(file), &stamp)?;
                    }
                    move_entry(&aside, &dst)?;
                }
            }
            let _ = fs::remove_dir(&own);
            self.clear_record()
        };
        run().map_err(failed)?;
        // Only what is still there as it was found (not moved out of the way).
        let left = unrecorded
            .into_iter()
            .filter(|(path, dir, file)| points_into(path, dir) || (is_real_file(path) && same_bytes(path, file)))
            .map(|(path, _, _)| path)
            .collect();
        Ok(Some(left))
    }

    fn use_main_step(&self, on: bool) -> Step {
        Step::UseMain { main: self.main.clone(), account: self.account.clone(), on }
    }

    /// A child of the account's `kind` folder that this module put there and
    /// recorded: a link into the primary's `kind`, or a copy.
    fn is_ours(&self, state: &State, kind: &str, path: &Path, name: &str) -> bool {
        let rel = format!("{kind}/{name}");
        (state.links.contains(&rel) && points_into(path, &self.main.join(kind)))
            || (state.copy(&rel).is_some() && is_real_file(path))
    }

    fn use_main_on(&self) -> Result<(), ShareError> {
        let state = self.read_state()?;
        let own = self.own_dir();
        let mut moves = Vec::new();
        for kind in LINKED_KINDS {
            let dir = self.account.join(kind);
            let Ok(meta) = fs::symlink_metadata(&dir) else { continue };
            let real_dir = meta.is_dir() && !meta.file_type().is_symlink();
            if real_dir && inside_primary(&dir, &self.main) {
                // A real folder of the account's that lies inside the
                // primary: moving its children would move the primary's.
                // (A whole-folder link is only renamed aside, as a link.)
                return Err(ShareError::LinkedElsewhere(dir));
            }
            if real_dir {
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
                    moves.push(Move { from, to, aside: true });
                }
            } else {
                // A whole folder that is a link, or a file: set aside as it is.
                let to = own.join(kind);
                if exists_here(&to) {
                    return Err(ShareError::Clash(to));
                }
                moves.push(Move { from: dir, to, aside: true });
            }
        }
        for file in COPIED_FILES {
            let from = self.account.join(file);
            if !exists_here(&from) || (state.copy(file).is_some() && is_real_file(&from)) {
                continue;
            }
            let to = own.join(file);
            if exists_here(&to) {
                return Err(ShareError::Clash(to));
            }
            moves.push(Move { from, to, aside: true });
        }
        write_account_steps(&self.journal, &self.account, &[self.use_main_step(true)])?;
        let done = (|| -> io::Result<()> {
            for mv in &moves {
                move_entry(&mv.from, &mv.to)?;
            }
            let mut state = self.read_state().map_err(|e| io::Error::other(e.to_string()))?;
            state.on = true;
            checkpoint()?;
            self.write_state(&state)?;
            match self.refresh_inner(true).into_iter().next() {
                Some(problem) => Err(io::Error::other(problem)),
                None => Ok(()),
            }
        })();
        let Err(error) = done else {
            clear_account_steps(&self.journal, &self.account);
            return Ok(());
        };
        if crashed() {
            return Err(failed(error));
        }
        match self.off_inner(true) {
            Ok(()) => {
                clear_account_steps(&self.journal, &self.account);
                Err(failed(error))
            }
            Err(u) => Err(ShareError::LeftForLaunch(format!("{error}; turning it off again: {u}"))),
        }
    }

    /// Turn the use of the primary's things off, whatever state a change
    /// left: safe at any point and twice.
    /// With `force` (the launch pass, and an undo of turning on), never
    /// stuck on a clash: what is in the way is set aside in
    /// `.plyloft-own/in-the-way/` first.
    fn off_inner(&self, force: bool) -> Result<(), ShareError> {
        let plan = self.off_plan(&self.read_state()?, force)?;
        self.run_off(plan).map_err(failed)
    }

    fn off_plan(&self, state: &State, force: bool) -> Result<OffPlan, ShareError> {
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
                    let rel = format!("{kind}/{}", name.to_string_lossy());
                    if state.links.contains(&rel) && points_into(&path, &self.main.join(kind)) {
                        plan.links.push(path);
                        ours.push(name.clone());
                    } else if let Some(copied) = state.copy(&rel).filter(|_| is_real_file(&path)) {
                        plan.copies.push((path, rel, copied.sha256.clone()));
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
                            if !force {
                                return Err(ShareError::Clash(to));
                            }
                            plan.in_the_way.push((to.clone(), Path::new(kind).join(&name)));
                        }
                        plan.restores.push(Move { from: aside.join(&name), to, aside: false });
                    }
                    plan.clear_after.push(aside);
                }
                Ok(_) => {
                    if exists_here(&dst) {
                        if dst_is_dir && only_ours {
                            plan.clear_before.push(dst.clone());
                        } else if force {
                            plan.in_the_way.push((dst.clone(), PathBuf::from(kind)));
                        } else {
                            return Err(ShareError::Clash(dst));
                        }
                    }
                    plan.restores.push(Move { from: aside, to: dst, aside: false });
                }
            }
        }
        for file in COPIED_FILES {
            let dst = self.account.join(file);
            let copied = state.copy(file).filter(|_| is_real_file(&dst));
            if let Some(copied) = copied {
                plan.copies.push((dst.clone(), file.to_string(), copied.sha256.clone()));
            }
            let aside = own.join(file);
            if exists_here(&aside) {
                if exists_here(&dst) && copied.is_none() {
                    if !force {
                        return Err(ShareError::Clash(dst));
                    }
                    plan.in_the_way.push((dst.clone(), PathBuf::from(file)));
                }
                plan.restores.push(Move { from: aside, to: dst, aside: false });
            }
        }
        plan.clear_after.push(own);
        Ok(plan)
    }

    fn run_off(&self, plan: OffPlan) -> io::Result<()> {
        let stamp = stamp();
        for link in &plan.links {
            if is_link(link) {
                checkpoint()?;
                platform::remove_link(link)?;
            }
        }
        for (path, rel, sha256) in &plan.copies {
            if !is_real_file(path) {
                continue;
            }
            if sha_of(path).as_deref() == Some(sha256.as_str()) {
                checkpoint()?;
                fs::remove_file(path)?;
            } else {
                self.set_aside_copy(path, &rel_path(rel), &stamp)?;
            }
        }
        // Recorded before anything comes back, so a second pass never takes
        // a restored file of the account's own for a copy. `madeDirs` stays
        // until the end, so a second pass still clears the folders made.
        let mut state = self.read_state().map_err(|e| io::Error::other(e.to_string()))?;
        state.on = false;
        state.copies.clear();
        state.links.clear();
        checkpoint()?;
        self.write_state(&state)?;
        for dir in &plan.clear_before {
            checkpoint()?;
            fs::remove_dir(dir)?;
        }
        for (path, rel) in &plan.in_the_way {
            if exists_here(path) {
                self.set_aside_edited(path, rel, &stamp)?;
            }
        }
        for mv in &plan.restores {
            move_entry(&mv.from, &mv.to)?;
        }
        for dir in &plan.clear_after {
            // Only when empty: `.plyloft-own/projects/` (set-aside memory)
            // `edited/` and `in-the-way/` stay.
            let _ = fs::remove_dir(dir);
        }
        self.clear_record()
    }

    /// Off leaves no record behind (absent reads as off), except the
    /// per-conversation names (1.180.1), which stay recorded: they have
    /// nothing to do with the primary's skills and settings.
    fn clear_record(&self) -> io::Result<()> {
        let keep = self.read_state().map_err(|e| io::Error::other(e.to_string()))?.conversations;
        if !keep.is_empty() {
            return self.write_state(&State { conversations: keep, ..State::default() });
        }
        match fs::remove_file(self.state_path()) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        }
    }

    /// Bring the links and copies up to date (§3.4): a link for each new
    /// child folder of the primary's, a copy for each child file, a broken
    /// link this module made removed, a copy whose file the primary no
    /// longer has removed (set aside when edited). A file or folder of the
    /// account's own is never touched. Nothing when the account doesn't use
    /// the primary's things. Returns what failed, for the log.
    pub fn refresh(&self) -> Vec<String> {
        let _guard = lock();
        if has_pending(&self.journal, &self.account) {
            return vec!["an earlier change is still waiting to be put right".into()];
        }
        self.refresh_inner(false)
    }

    /// At each session start on a secondary (inside `spawn_env`): the refresh
    /// plus fresh copies of `settings.json` and `CLAUDE.md`. Never stops the
    /// session: what failed is returned for the log, and the session starts
    /// with the previous copies (owner's answer to Q4).
    #[allow(dead_code)] // used by E5/E6, which may wait for the engine
    pub fn before_session(&self) -> Vec<String> {
        let _guard = lock();
        if has_pending(&self.journal, &self.account) {
            return vec!["an earlier change is still waiting to be put right".into()];
        }
        self.refresh_inner(true)
    }

    /// [`Self::before_session`] that never waits (E4: `pty_spawn` runs on
    /// the window's thread). `None` when another change holds the engine or
    /// a journal waits to be put right: the session then starts with the
    /// links and copies it already has. The settings copy is not done apart
    /// from the lock: it records its hash and sets an edited copy aside in
    /// the account's record, which a change under way may be rewriting.
    pub fn try_before_session(&self) -> Option<Vec<String>> {
        let _guard = try_lock()?;
        if has_pending(&self.journal, &self.account) {
            return None;
        }
        Some(self.refresh_inner(true))
    }

    fn refresh_inner(&self, top_files: bool) -> Vec<String> {
        let mut problems = Vec::new();
        if !is_real_dir(&self.account) {
            return vec![format!("{} is gone", self.account.display())];
        }
        let mut state = match self.read_state() {
            Ok(state) => state,
            Err(e) => return vec![e.to_string()],
        };
        if !state.on {
            return problems;
        }
        let stamp = stamp();
        let mut new_links: Vec<(PathBuf, PathBuf, String)> = Vec::new();
        let mut writes: Vec<(Vec<u8>, PathBuf, String, CopyAction)> = Vec::new();
        let mut plan_copy = |state: &State, problems: &mut Vec<String>, src: &Path, dst: PathBuf, rel: String| {
            let bytes = match fs::read(src) {
                Ok(bytes) => bytes,
                Err(e) => {
                    problems.push(format!("{}: {e}", src.display()));
                    return;
                }
            };
            match fs::symlink_metadata(&dst) {
                Err(e) if e.kind() == io::ErrorKind::NotFound => writes.push((bytes, dst, rel, CopyAction::Write)),
                Ok(m) if m.is_file() && !m.file_type().is_symlink() => {
                    // A file the account made itself is never touched.
                    let Some(record) = state.copy(&rel) else { return };
                    let now = sha_of(&dst);
                    let primary = sha_bytes(&bytes);
                    if now.as_deref() == Some(primary.as_str()) {
                        if record.sha256 != primary {
                            writes.push((bytes, dst, rel, CopyAction::Record));
                        }
                    } else if now.as_deref() == Some(record.sha256.as_str()) || rel == "settings.json" {
                        // `settings.json` is written over at each start: a
                        // setting changed on the secondary lasts until then
                        // (S34).
                        writes.push((bytes, dst, rel, CopyAction::Write));
                    } else {
                        writes.push((bytes, dst, rel, CopyAction::AsideThenWrite));
                    }
                }
                // A link or a folder of the account's own: left.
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
                    if let Err(e) = checkpoint().and_then(|()| fs::create_dir(&dst_dir)) {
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
                    let Some(text) = name.to_str() else { continue };
                    if !shared_child(text) || check_name(text).is_err() {
                        continue;
                    }
                    let src = src_dir.join(text);
                    let dst = dst_dir.join(text);
                    let rel = format!("{kind}/{text}");
                    if src.is_dir() {
                        if !exists_here(&dst) {
                            new_links.push((src, dst, rel));
                        }
                    } else if src.is_file() {
                        plan_copy(&state, &mut problems, &src, dst, rel);
                    }
                }
            }
            // The links this module made for this kind: a broken one goes; one
            // that is no longer this module's link is no longer recorded.
            let prefix = format!("{kind}/");
            let mut kept = Vec::new();
            for rel in std::mem::take(&mut state.links) {
                if !rel.starts_with(&prefix) {
                    kept.push(rel);
                    continue;
                }
                let dst = self.account.join(rel_path(&rel));
                if !points_into(&dst, &src_dir) {
                    continue;
                }
                if fs::metadata(&dst).is_err() {
                    if let Err(e) = checkpoint().and_then(|()| platform::remove_link(&dst)) {
                        problems.push(format!("{}: {e}", dst.display()));
                        kept.push(rel);
                    }
                    continue;
                }
                kept.push(rel);
            }
            state.links = kept;
        }
        if top_files {
            for file in COPIED_FILES {
                let src = self.main.join(file);
                if src.is_file() {
                    plan_copy(&state, &mut problems, &src, self.account.join(file), file.to_string());
                }
            }
        }
        // A copy whose file the primary no longer has goes; an edited one is
        // set aside instead.
        let mut kept = Vec::new();
        for record in std::mem::take(&mut state.copies) {
            let top = COPIED_FILES.contains(&record.path.as_str());
            if (top && !top_files) || self.main.join(rel_path(&record.path)).is_file() {
                kept.push(record);
                continue;
            }
            let dst = self.account.join(rel_path(&record.path));
            if !is_real_file(&dst) {
                continue;
            }
            let gone = if sha_of(&dst).as_deref() == Some(record.sha256.as_str()) {
                checkpoint().and_then(|()| fs::remove_file(&dst))
            } else {
                self.set_aside_copy(&dst, &rel_path(&record.path), &stamp)
            };
            if let Err(e) = gone {
                problems.push(format!("{}: {e}", dst.display()));
                kept.push(record);
            }
        }
        state.copies = kept;
        // An edited copy is set aside before the primary's version is
        // written over it.
        let mut ready = Vec::new();
        for (bytes, dst, rel, action) in writes {
            if action == CopyAction::AsideThenWrite {
                if let Err(e) = self.set_aside_copy(&dst, &rel_path(&rel), &stamp) {
                    problems.push(format!("{}: {e}", dst.display()));
                    continue;
                }
            }
            ready.push((bytes, dst, rel, action));
        }
        // Recorded before they are made, so none is ever unrecorded.
        for (bytes, _, rel, _) in &ready {
            state.set_copy(rel, sha_bytes(bytes));
        }
        for (_, _, rel) in &new_links {
            if !state.links.contains(rel) {
                state.links.push(rel.clone());
            }
        }
        if let Err(e) = self.write_state(&state) {
            problems.push(format!("{}: {e}", self.state_path().display()));
            return problems;
        }
        for (bytes, dst, _, action) in ready {
            if action != CopyAction::Record {
                if let Err(e) = write_new_then_rename(&dst, &bytes) {
                    problems.push(format!("{}: {e}", dst.display()));
                }
            }
        }
        for (src, dst, _) in new_links {
            if let Err(e) = checkpoint().and_then(|()| platform::link(&src, &dst)) {
                if !points_to(&dst, &src) {
                    problems.push(format!("{}: {e}", dst.display()));
                }
            }
        }
        problems
    }
}

#[cfg(test)]
#[path = "claude_share_tests.rs"]
mod tests;
