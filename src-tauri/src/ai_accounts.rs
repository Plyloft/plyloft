//! 1.179.0 (C1): several Claude accounts on one computer.
//!
//! A Claude account is the official CLI's own login kept in its own
//! configuration folder: Claude Code reads `CLAUDE_CONFIG_DIR` and keeps that
//! folder's settings, history and login apart (Anthropic's documentation,
//! "Log in with multiple accounts"). The account Claude uses with no folder
//! given is **Main**: exactly what `claude_session::claude_config_dir`
//! answers today, and its sessions get no new variable at all.
//!
//! Rules this module keeps:
//!
//! - **Plyloft never reads, copies or stores a credential.** Sign-in and
//!   sign-out are the CLI's own (`claude auth login` / `logout` in Setup's
//!   guided terminal, `setup_actions::ActionId::LoginAccountClaude`). Whether
//!   an account is signed in is read from attributes only
//!   (`claude_auth::read_for_dir`: the keychain item keyed to the folder,
//!   asked for its attributes; a `stat` of `.credentials.json`).
//! - **Each folder is Plyloft's own**, `<app-config>/ai-accounts/claude/<id>/`,
//!   never inside `~/.claude`. Its path is derived from the id and never
//!   stored, so no machine path lives in settings; the id is made here
//!   ([`new_id`]) and carries no text the member typed.
//! - **Removal never follows a link** ([`remove_folder_in`]): a link is
//!   removed as a link, never what it points to.
//! - The list lives in `settings.json` (`aiAccounts.claude`), written only by
//!   these commands through `SettingsStore::update` (tempfile and rename,
//!   Hard rule 3).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::doctor::CredentialSeen;
use crate::settings::{AiAccountEntry, ClaudeAccountsSettings, SettingsStore};

/// Plyloft's folder for AI account folders, under its app config folder.
pub const ACCOUNTS_DIR: &str = "ai-accounts";
/// Claude's accounts, under [`ACCOUNTS_DIR`].
pub const CLAUDE_DIR: &str = "claude";
/// What Main is called until the member names it.
pub const MAIN_NAME: &str = "Main";
/// The longest name an account may have, in characters.
pub const NAME_MAX_CHARS: usize = 40;
/// The variable Claude Code reads its configuration folder from.
pub const CONFIG_DIR_VAR: &str = "CLAUDE_CONFIG_DIR";
/// Hex characters in an id Plyloft makes.
const ID_LEN: usize = 8;
/// 1.179.0 (C3): what the window sends to ask for Main by name (the
/// new-session menu's `Claude on Main`, a Start fresh on Main) while another
/// account is current: Main's row has no id, and an absent account means the
/// current one. No id Plyloft makes is this (8 hex characters).
pub const MAIN_ID: &str = "main";

/// Plyloft's app config folder, told once at startup ([`init`]), so a spawn
/// path deep in the app derives an account's folder exactly as the commands
/// here made it.
static CONFIG_ROOT: OnceLock<PathBuf> = OnceLock::new();

/// 1.180.0 (E4): the window's thread (Tauri's `setup` runs on it, and so
/// does every command that isn't async). A session started there, or by a
/// tile ([`without_waiting`]), never waits for a sharing change
/// ([`change_finished`]).
static UI_THREAD: OnceLock<std::thread::ThreadId> = OnceLock::new();

/// Called once at startup, from Tauri's `setup` (on the window's thread),
/// with the app config folder `SettingsStore` uses.
pub fn init(config_dir: &Path) {
    let _ = CONFIG_ROOT.set(config_dir.to_path_buf());
    let _ = UI_THREAD.set(std::thread::current().id());
}

thread_local! {
    static WITHOUT_WAITING: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// `run` with sharing left as [`must_not_wait`] says: a tile opens as soon
/// as it can, on whatever thread prepares it.
pub(crate) fn without_waiting<T>(run: impl FnOnce() -> T) -> T {
    struct Before(bool);
    impl Drop for Before {
        fn drop(&mut self) {
            WITHOUT_WAITING.set(self.0);
        }
    }
    let _before = Before(WITHOUT_WAITING.replace(true));
    run()
}

/// Whether a session starting on this thread leaves for later whatever
/// would keep it waiting: a sharing change under way, a safety copy, a
/// folder whose items would each be moved.
pub(crate) fn must_not_wait() -> bool {
    WITHOUT_WAITING.get() || on_window_thread()
}

pub(crate) fn on_window_thread() -> bool {
    UI_THREAD.get() == Some(&std::thread::current().id())
}

pub(crate) fn config_root() -> Option<PathBuf> {
    // Tests point a thread at a temporary folder instead (`test_root`), so
    // no test calls [`init`] and leaves a global behind for another.
    #[cfg(test)]
    if let Some(root) = test_root::get() {
        return Some(root);
    }
    CONFIG_ROOT.get().cloned()
}

/// 1.180.0 (E4): the primary's folder (Main's, `claude_dir(None)`), for the
/// sharing work and the safety copies. In tests only the folder a test set
/// (`test_root::set_main`), never the real one: no test reaches `~/.claude`.
pub(crate) fn primary_dir() -> Option<PathBuf> {
    #[cfg(test)]
    {
        test_root::main()
    }
    #[cfg(not(test))]
    {
        claude_dir(None)
    }
}

// ── Words a person reads ───────────────────────────────────────────────

pub fn name_taken(name: &str) -> String {
    format!("You already have an account named {name}.")
}

pub fn sessions_running(n: usize, name: &str) -> String {
    let sessions = if n == 1 { "session" } else { "sessions" };
    format!("Close {n} {sessions} running on {name} first.")
}

/// Remove's refusal while `running` sessions run on account `name`, or
/// `None` when none do. One function for the removal and for the sheet's
/// read before it ([`ai_account_remove_blocked`]), so the two can't word it
/// differently.
pub fn removal_blocked(running: usize, name: &str) -> Option<String> {
    (running > 0).then(|| sessions_running(running, name))
}

/// Not in the approved table (C1 report): an empty name.
pub const NAME_EMPTY: &str = "Give this account a name.";
/// Not in the approved table (C1 report): a name over [`NAME_MAX_CHARS`].
pub const NAME_TOO_LONG: &str = "Keep the name to 40 characters or fewer.";
/// Not in the approved table (C1 report): an id no account has (a window
/// that read the list before a removal).
pub const UNKNOWN_ACCOUNT: &str = "Plyloft doesn't know this Claude account.";

/// Not in the approved table (C1 report).
pub fn folder_not_made(name: &str) -> String {
    format!("Plyloft couldn't make the folder for {name}.")
}

/// Not in the approved table (C1 report).
pub fn folder_not_deleted(name: &str) -> String {
    format!("Plyloft couldn't delete the folder for {name}.")
}

/// S51 (1.180.0): Remove while a change of this account's folders waits for
/// the next launch.
pub fn change_waits(name: &str) -> String {
    format!("Plyloft is finishing a change for {name}. Restart Plyloft, then remove it.")
}

/// S53 (1.180.0): turning the primary's skills and settings on or off, or
/// Add, stopped half way; the launch pass finishes it.
pub fn finishing_change(name: &str) -> String {
    format!("Plyloft is finishing this change for {name}. Restart Plyloft to complete it.")
}

/// S32 (1.180.0): turning on the primary's skills and settings, or Add,
/// didn't work.
pub fn not_linked(name: &str, main: &str) -> String {
    format!("Plyloft couldn't link {name} to {main}'s skills and settings. Nothing was changed.")
}

/// S46 (1.180.0): turning them off didn't work.
pub fn not_given_back(name: &str) -> String {
    format!("Plyloft couldn't give {name} back its own skills and settings. Nothing was changed.")
}

// ── Ids and folders ────────────────────────────────────────────────────

/// An id as Plyloft makes them: lowercase ASCII letters and digits, at most
/// 32. Anything else names no folder.
pub fn valid_id(id: &str) -> bool {
    (1..=32).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}

/// A new id: 8 hex characters of a random uuid, none `taken` says is in use
/// (listed, or a folder already on disk).
pub fn new_id(taken: impl Fn(&str) -> bool) -> String {
    loop {
        let id: String = uuid::Uuid::new_v4().simple().to_string().chars().take(ID_LEN).collect();
        if !taken(&id) {
            return id;
        }
    }
}

/// `<config>/ai-accounts/claude`.
pub fn claude_accounts_root(config_dir: &Path) -> PathBuf {
    config_dir.join(ACCOUNTS_DIR).join(CLAUDE_DIR)
}

/// The Claude configuration folder of `account` under `config_dir`. Main
/// (`None`) is exactly `claude_session::claude_config_dir()`: Plyloft's own
/// `$CLAUDE_CONFIG_DIR` when set, else `~/.claude`. `None` for an id that
/// isn't one Plyloft makes, or a Main whose home can't be told.
pub fn claude_dir_in(config_dir: &Path, account: Option<&str>) -> Option<PathBuf> {
    match account {
        None => crate::claude_session::claude_config_dir(),
        Some(id) if valid_id(id) => Some(claude_accounts_root(config_dir).join(id)),
        Some(_) => None,
    }
}

/// [`claude_dir_in`] under the app config folder [`init`] was told.
pub fn claude_dir(account: Option<&str>) -> Option<PathBuf> {
    match account {
        None => crate::claude_session::claude_config_dir(),
        Some(_) => claude_dir_in(&config_root()?, account),
    }
}

/// The folders of the Claude accounts other than Main that a reader of
/// every conversation covers besides Main's (History, Resume…): each
/// account folder on disk under `<config>/ai-accounts/claude`, by id. A
/// removed account's folder went with it, so it is not here.
pub fn account_dirs() -> Vec<(Option<String>, PathBuf)> {
    config_root().map(|root| account_dirs_in(&root)).unwrap_or_default()
}

/// Each account folder under `config_dir` that is a real folder (never a
/// link) named by an id Plyloft makes, by id.
pub fn account_dirs_in(config_dir: &Path) -> Vec<(Option<String>, PathBuf)> {
    let mut found: Vec<(Option<String>, PathBuf)> = std::fs::read_dir(claude_accounts_root(config_dir))
        .map(|entries| {
            entries
                .flatten()
                .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
                .filter_map(|entry| {
                    let id = entry.file_name().to_str().filter(|id| valid_id(id))?.to_string();
                    Some((Some(id), entry.path()))
                })
                .collect()
        })
        .unwrap_or_default();
    found.sort();
    found
}

/// The folder of a session recorded on `account`, for a reader of its
/// files: Main's, or the account's while its folder is there. `None` once
/// the account was removed (its folder went with it): nothing of it is read
/// from another folder in its place.
pub fn recorded_claude_dir(account: Option<&str>) -> Option<PathBuf> {
    match account {
        None => claude_dir(None),
        Some(_) => claude_dir(account).filter(|dir| dir.is_dir()),
    }
}

/// Whether a session recorded on `account` lost it: an account whose folder
/// is gone (Remove deletes the folder before the entry). Main never is.
pub fn recorded_account_removed(account: Option<&str>) -> bool {
    account.is_some() && recorded_claude_dir(account).is_none()
}

/// The environment a Claude session on `account` gets on top of today's:
/// nothing for Main, `CLAUDE_CONFIG_DIR=<its folder>` for another account.
/// `None` when the account's folder can't be told: the caller refuses the
/// start instead of running it on Main without saying so
/// (`pty::account_env`).
///
/// 1.180.0 (E4, F13): every Claude session on an account passes through
/// here (`pty::account_env`), so this is where a secondary is made ready for
/// its session ([`before_session_in`]). That never refuses the start.
pub fn spawn_env(account: Option<&str>) -> Option<Vec<(String, String)>> {
    match account {
        None => Some(Vec::new()),
        Some(id) => {
            let config = config_root()?;
            let env = spawn_env_in(&config, account)?;
            if let Some(main) = primary_dir() {
                let started = Instant::now();
                before_session_in(&config, &main, id);
                let took = started.elapsed();
                if took > HOOK_SLOW {
                    log::info!("ai_accounts: getting {id} ready for its session took {} ms", took.as_millis());
                }
            }
            Some(env)
        }
    }
}

/// 1.180.0 (E4): the sharing engine for secondary `id` under `config_dir`,
/// with the primary's folder `main` and the journal every change of theirs
/// is written to first.
pub fn share_pair_in(config_dir: &Path, main: &Path, id: &str) -> crate::claude_share::SharePair {
    crate::claude_share::SharePair::new(
        main,
        &claude_accounts_root(config_dir).join(id),
        &crate::claude_share::journal_path(config_dir),
    )
}

/// [`share_pair_in`] under the app's own folders. `None` for an id Plyloft
/// doesn't make, or while either folder can't be told. E5 and E6 call
/// `link_projects` and `link_conversation_side` on it at Continue on.
pub fn share_pair(id: &str) -> Option<crate::claude_share::SharePair> {
    if !valid_id(id) {
        return None;
    }
    Some(share_pair_in(&config_root()?, &primary_dir()?, id))
}

/// Over this, getting a secondary ready for its session is logged.
const HOOK_SLOW: Duration = Duration::from_millis(100);
/// The longest a session started off the window's thread waits for a
/// sharing change of its account to finish.
const CHANGE_WAIT: Duration = Duration::from_millis(1500);
/// How often that wait looks again.
const CHANGE_POLL: Duration = Duration::from_millis(25);

/// 1.180.0 (E4, plan §3.4–3.5): before each session on secondary `id`: its
/// links to the primary's skills (and the rest) brought up to date, and a
/// fresh copy of the primary's settings and instructions — only while it
/// uses the primary's things (the engine does nothing otherwise). Never
/// stops the session: a failure is logged and the session starts with the
/// copies it had (owner's answer to Q4). Folder links of shared
/// conversations stay either way.
///
/// Nothing is read twice for nothing: when no file or folder the refresh
/// looks at changed size or time since the last refresh of this account
/// ([`Fingerprint`]), nothing is opened or hashed.
pub fn before_session_in(config_dir: &Path, main: &Path, id: &str) {
    if !valid_id(id) {
        return;
    }
    let pair = share_pair_in(config_dir, main, id);
    if !pair.account.is_dir() {
        return;
    }
    if !change_finished(&pair, id) {
        return;
    }
    let before = Fingerprint::of(&pair);
    if last_refreshed().lock().unwrap_or_else(|p| p.into_inner()).get(&pair.account) == Some(&before) {
        return;
    }
    // Never waits for the engine: busy, the session starts with the links
    // and settings copy it already has.
    let Some(problems) = pair.try_before_session() else {
        log::info!("ai_accounts: before a session on {id}: a sharing change is under way; nothing refreshed");
        return;
    };
    // Accepted race: the fingerprint is taken after the refresh, so a file
    // changed in between is only seen once it changes again.
    let clean = problems.is_empty();
    for problem in problems {
        log::warn!("ai_accounts: before a session on {id}: {problem}");
    }
    let mut seen = last_refreshed().lock().unwrap_or_else(|p| p.into_inner());
    if clean {
        seen.insert(pair.account.clone(), Fingerprint::of(&pair));
    } else {
        // Tried again at the next session.
        seen.remove(&pair.account);
    }
}

/// Whether no sharing change of this account is waiting in the journal, or
/// it finished within [`CHANGE_WAIT`]. A tile's session never waits
/// ([`must_not_wait`]);
/// it starts with the links and copies it has, as one does while the engine
/// is busy.
fn change_finished(pair: &crate::claude_share::SharePair, id: &str) -> bool {
    let pending = || crate::claude_share::has_pending(&pair.journal, &pair.account);
    if !pending() {
        return true;
    }
    // Waited for only while a change really runs (it holds the engine); a
    // step left in the journal with the engine free waits for the launch.
    if !must_not_wait() {
        let until = Instant::now() + CHANGE_WAIT;
        // The writer clears the journal before releasing the engine. Seeing
        // the file disappear first would send us into a still-busy try_lock
        // and skip this session's refresh. Recheck the journal once free.
        while Instant::now() < until {
            if !crate::claude_share::engine_busy() {
                if !pending() {
                    return true;
                }
                break;
            }
            std::thread::sleep(CHANGE_POLL);
        }
    }
    log::info!("ai_accounts: before a session on {id}: a change of its folders is under way or waits for the next launch; nothing refreshed");
    false
}

/// Each account folder's [`Fingerprint`] after its last clean refresh.
fn last_refreshed() -> &'static Mutex<HashMap<PathBuf, Fingerprint>> {
    static SEEN: OnceLock<Mutex<HashMap<PathBuf, Fingerprint>>> = OnceLock::new();
    SEEN.get_or_init(Default::default)
}

/// Size, time and kind of each place the refresh before a session reads:
/// the primary's folders that are linked and each child in them, the
/// secondary's same folders and children, the two copied files on both
/// sides, and the secondary's sharing record. Read with `stat` only, never
/// opened. A child added to or removed from a folder changes that folder's
/// time; an edited copy changes its own.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Fingerprint(Vec<(PathBuf, Option<(u64, Option<SystemTime>, bool, bool)>)>);

impl Fingerprint {
    fn of(pair: &crate::claude_share::SharePair) -> Self {
        let stat = |meta: std::io::Result<std::fs::Metadata>| {
            meta.ok().map(|m| (m.len(), m.modified().ok(), m.is_dir(), m.file_type().is_symlink()))
        };
        let mut seen = Vec::new();
        let mut note = |path: PathBuf| {
            let found = stat(std::fs::symlink_metadata(&path));
            seen.push((path, found));
        };
        // The primary's side is also read through its links: a
        // `settings.json` linked into a dotfiles repository changes when its
        // target is edited.
        let mut primary_seen = Vec::new();
        let mut note_primary = |path: PathBuf| {
            primary_seen.push((path.clone(), stat(std::fs::metadata(&path))));
            primary_seen.push((path.clone(), stat(std::fs::symlink_metadata(&path))));
        };
        for kind in crate::claude_share::LINKED_KINDS {
            let primary = pair.main.join(kind);
            let own = pair.account.join(kind);
            note_primary(primary.clone());
            note(own.clone());
            let mut names: Vec<std::ffi::OsString> = std::fs::read_dir(&primary)
                .map(|entries| entries.flatten().map(|e| e.file_name()).collect())
                .unwrap_or_default();
            names.sort();
            for name in names {
                note_primary(primary.join(&name));
                note(own.join(&name));
            }
        }
        for file in crate::claude_share::COPIED_FILES {
            note_primary(pair.main.join(file));
            note(pair.account.join(file));
        }
        note(pair.account.join(crate::claude_share::STATE_FILE));
        seen.extend(primary_seen);
        Fingerprint(seen)
    }
}

/// 1.180.0 (E0, T4): the primary's `cleanupPeriodDays`, for every session on
/// secondary `account`. Claude's cleanup may work through the folder links,
/// so nothing of the primary's is cleaned sooner than the primary itself
/// would. A secondary that uses the primary's settings has the same value in
/// its copy already, so it is given to every secondary alike: no lock is
/// taken on the way to a spawn. `None` for Main, and when the primary sets
/// none. `claude_theme::session_args` puts it in the `--settings` it adds.
pub fn cleanup_days_for(account: Option<&str>) -> Option<u64> {
    let pair = share_pair(account?)?;
    crate::claude_share::main_cleanup_period_days(&pair.main)
}

/// [`spawn_env`] under `config_dir`. The value is the folder spelled exactly
/// as [`claude_dir_in`] gives it, which is the text the CLI hashes for the
/// account's keychain item and the text [`signed_in_at`] hashes too.
pub fn spawn_env_in(config_dir: &Path, account: Option<&str>) -> Option<Vec<(String, String)>> {
    match account {
        None => Some(Vec::new()),
        Some(_) => {
            let dir = claude_dir_in(config_dir, account)?;
            Some(vec![(CONFIG_DIR_VAR.to_string(), dir.to_string_lossy().into_owned())])
        }
    }
}

fn is_link(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink())
}

fn through_link(config_dir: &Path) -> std::io::Result<()> {
    let accounts = config_dir.join(ACCOUNTS_DIR);
    if is_link(&accounts) || is_link(&accounts.join(CLAUDE_DIR)) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::PermissionDenied,
            "an accounts folder is a link",
        ));
    }
    Ok(())
}

/// Make the folder for a new account `id`. Refused when the id isn't one
/// Plyloft makes, when a folder of that id is already there, and when the
/// accounts folder itself is a link (a folder made through it would be
/// somewhere else).
pub fn create_folder_in(config_dir: &Path, id: &str) -> std::io::Result<PathBuf> {
    if !valid_id(id) {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "not an account id"));
    }
    through_link(config_dir)?;
    let root = claude_accounts_root(config_dir);
    std::fs::create_dir_all(&root)?;
    through_link(config_dir)?;
    let dir = root.join(id);
    std::fs::create_dir(&dir)?;
    // The CLI's own login file can land here (Windows, the macOS fallback):
    // the folder is the member's alone.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(dir)
}

/// Delete account `id`'s folder without following a link, the rule
/// `codex_home::remove_overlay_dir` keeps (its helper is shaped for an
/// overlay's levels, so the same rule is applied here to every level): the
/// folder itself, when a link, is removed as a link; inside it every link is
/// removed as a link first, then what is left. A folder already gone is
/// fine.
pub fn remove_folder_in(config_dir: &Path, id: &str) -> std::io::Result<()> {
    if !valid_id(id) {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "not an account id"));
    }
    through_link(config_dir)?;
    let dir = claude_accounts_root(config_dir).join(id);
    let meta = match std::fs::symlink_metadata(&dir) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    };
    if meta.file_type().is_symlink() {
        return crate::platform::remove_link(&dir);
    }
    if !meta.is_dir() {
        return std::fs::remove_file(&dir);
    }
    remove_links_within(&dir)?;
    std::fs::remove_dir_all(&dir)
}

/// Every link below `dir`, removed as a link; real folders are walked, never
/// a linked one (`DirEntry::file_type` does not follow links; a junction
/// reads as a link on Windows).
fn remove_links_within(dir: &Path) -> std::io::Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        if kind.is_symlink() {
            crate::platform::remove_link(&entry.path())?;
        } else if kind.is_dir() {
            remove_links_within(&entry.path())?;
        }
    }
    Ok(())
}

/// The folders Repair never acts on as a whole (`cli_repair_run::Roots`):
/// the accounts folders and every account folder in them.
pub fn protected_dirs_in(config_dir: &Path) -> Vec<PathBuf> {
    let root = claude_accounts_root(config_dir);
    let mut dirs = vec![config_dir.join(ACCOUNTS_DIR), root.clone()];
    if let Ok(entries) = std::fs::read_dir(&root) {
        dirs.extend(entries.flatten().map(|entry| entry.path()));
    }
    dirs
}

/// [`protected_dirs_in`] under the app config folder [`init`] was told.
pub fn protected_dirs() -> Vec<PathBuf> {
    config_root().map(|root| protected_dirs_in(&root)).unwrap_or_default()
}

// ── Signed in ──────────────────────────────────────────────────────────

/// Whether an account is signed in, as the row says it: "Signed in", "Not
/// signed in", or "Plyloft can't tell whether this account is signed in."
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SignedIn {
    Yes,
    No,
    Unknown,
}

/// The two attribute reads, as one answer. Present anywhere is signed in. For
/// Main, nothing seen is "can't tell" (`claude_auth`: an API key or a helper
/// signs Claude in without either trace, as Diagnostics says); for a folder
/// Plyloft made, nothing seen is "not signed in". A place Plyloft couldn't
/// look in is never "not signed in".
pub fn seen(keychain: CredentialSeen, file: CredentialSeen, main: bool) -> SignedIn {
    match (keychain, file) {
        (CredentialSeen::Present, _) | (_, CredentialSeen::Present) => SignedIn::Yes,
        (CredentialSeen::Absent, CredentialSeen::Absent) if !main => SignedIn::No,
        _ => SignedIn::Unknown,
    }
}

/// Signed in at `dir`, an account folder Plyloft made (attributes only).
pub fn signed_in_at(dir: &Path) -> SignedIn {
    let (keychain, file) = crate::claude_auth::read_for_dir(dir);
    seen(keychain, file, false)
}

/// Whether `account` is signed in (`None`: Main, as Diagnostics reads it).
/// Never opens a secret and runs nothing.
pub fn signed_in(account: Option<&str>) -> SignedIn {
    match account {
        None => {
            let (keychain, file) = crate::claude_auth::read();
            seen(keychain, file, true)
        }
        Some(_) => match claude_dir(account) {
            Some(dir) => signed_in_at(&dir),
            None => SignedIn::Unknown,
        },
    }
}

// ── Names ──────────────────────────────────────────────────────────────

/// Which account a name is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Target<'a> {
    /// A new account.
    New,
    Main,
    Account(&'a str),
}

/// The name as kept: control characters dropped, runs of spaces one space,
/// trimmed.
pub fn clean_name(raw: &str) -> String {
    let visible: String = raw.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    visible.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn same_name(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

/// Main's name as shown.
pub fn main_name(accounts: &ClaudeAccountsSettings) -> String {
    accounts
        .main_name
        .clone()
        .filter(|name| !name.trim().is_empty())
        .unwrap_or_else(|| MAIN_NAME.to_string())
}

/// Check `raw` as the name of `target`: not empty, at most
/// [`NAME_MAX_CHARS`], "Main" only for Main, and no other Claude account
/// (Main included) of the same name ignoring case. Gives the cleaned name.
pub fn check_name(accounts: &ClaudeAccountsSettings, target: Target<'_>, raw: &str) -> Result<String, String> {
    let name = clean_name(raw);
    if name.is_empty() {
        return Err(NAME_EMPTY.into());
    }
    if name.chars().count() > NAME_MAX_CHARS {
        return Err(NAME_TOO_LONG.into());
    }
    if target != Target::Main && (same_name(&name, MAIN_NAME) || same_name(&name, &main_name(accounts))) {
        return Err(name_taken(&name));
    }
    let clash = accounts
        .accounts
        .iter()
        .filter(|a| target != Target::Account(a.id.as_str()))
        .any(|a| same_name(&a.name, &name));
    if clash {
        return Err(name_taken(&name));
    }
    Ok(name)
}

pub fn find<'a>(accounts: &'a ClaudeAccountsSettings, id: &str) -> Option<&'a AiAccountEntry> {
    accounts.accounts.iter().find(|a| a.id == id)
}

// ── Rows ───────────────────────────────────────────────────────────────

/// One row of Settings › AI and models › Claude accounts.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountRow {
    /// `None`: Main.
    pub id: Option<String>,
    pub name: String,
    pub signed_in: SignedIn,
    /// New sessions start on this account.
    pub is_current: bool,
    /// The account's folder, for "Show folder" (`None`: Main's home can't be
    /// told).
    pub folder: Option<String>,
    /// 1.180.0 (E4): the primary, Claude's own folder (Main's row). Every
    /// other row is a secondary (S35).
    pub primary: bool,
    /// 1.180.0 (E4): this secondary's `usesMain`: `true`, `false` (chosen
    /// its own, or found detached) or `None` (a 1.179.0 account nobody chose
    /// for yet: its row asks once). Always `None` on the primary's row.
    pub uses_main: Option<bool>,
    /// 1.180.1: Continue on's first-time sheet was confirmed for a move
    /// involving this secondary (`continueOnExplained`). Always false on the
    /// primary's row.
    pub continue_on_explained: bool,
    /// 1.180.0 (E4, S20): how many projects this secondary shares
    /// conversations in with the primary. 0 on the primary's row.
    pub shared_projects: usize,
}

/// The rows: Main first, then each account in the order it was added.
/// `signed_in` reads each row's state; `dir` gives each row's folder.
pub fn rows_with(
    accounts: &ClaudeAccountsSettings,
    dir: impl Fn(Option<&str>) -> Option<PathBuf>,
    signed_in: impl Fn(Option<&str>) -> SignedIn,
) -> Vec<AccountRow> {
    let current = accounts.current_id();
    let folder = |account: Option<&str>| dir(account).map(|p| p.to_string_lossy().into_owned());
    let mut rows = vec![AccountRow {
        id: None,
        name: main_name(accounts),
        signed_in: signed_in(None),
        is_current: current.is_none(),
        folder: folder(None),
        primary: true,
        uses_main: None,
        continue_on_explained: false,
        shared_projects: 0,
    }];
    rows.extend(accounts.accounts.iter().map(|a| AccountRow {
        id: Some(a.id.clone()),
        name: a.name.clone(),
        signed_in: signed_in(Some(a.id.as_str())),
        is_current: current == Some(a.id.as_str()),
        folder: folder(Some(a.id.as_str())),
        primary: false,
        uses_main: a.uses_main,
        continue_on_explained: a.continue_on_explained,
        shared_projects: 0,
    }));
    rows
}

/// `rows` with each secondary's shared projects counted by `shared` (S20).
pub fn with_shares(mut rows: Vec<AccountRow>, shared: impl Fn(&str) -> usize) -> Vec<AccountRow> {
    for row in rows.iter_mut() {
        if let Some(id) = row.id.as_deref() {
            row.shared_projects = shared(id);
        }
    }
    rows
}

/// How many projects secondary `id` shares with the primary, read on disk.
fn shared_projects_of(id: &str) -> usize {
    share_pair(id).map(|pair| pair.shared_projects()).unwrap_or(0)
}

fn rows(accounts: &ClaudeAccountsSettings) -> Vec<AccountRow> {
    with_shares(rows_with(accounts, claude_dir, signed_in), shared_projects_of)
}

/// 1.180.0 (E4, plan §3.4): when Settings › Claude accounts opens, each
/// secondary that uses the primary's things gets its links brought up to
/// date (a new skill of the primary's linked, a broken link removed), so its
/// row tells the truth.
fn refresh_shares(accounts: &ClaudeAccountsSettings) {
    for entry in accounts.accounts.iter().filter(|a| a.uses_main == Some(true)) {
        let Some(pair) = share_pair(&entry.id) else { continue };
        if !pair.account.is_dir() {
            continue;
        }
        for problem in pair.refresh() {
            log::warn!("ai_accounts: refresh of {}: {problem}", entry.id);
        }
    }
}

fn row_of(accounts: &ClaudeAccountsSettings, id: Option<&str>) -> Option<AccountRow> {
    rows(accounts).into_iter().find(|row| row.id.as_deref() == id)
}

/// Each account's folder, for Setup's sign-in and sign-out steps
/// (`setup_actions::plan_request_with`): the folder comes from the stored id,
/// never from a string the window sent.
#[derive(Debug, Clone, PartialEq)]
pub struct AccountFolder {
    pub id: String,
    pub dir: PathBuf,
}

pub fn setup_folders(accounts: &ClaudeAccountsSettings) -> Vec<AccountFolder> {
    accounts
        .accounts
        .iter()
        .filter_map(|a| Some(AccountFolder { id: a.id.clone(), dir: claude_dir(Some(a.id.as_str()))? }))
        .collect()
}

// ── Sessions on an account (seam) ──────────────────────────────────────

/// How many sessions run on account `id` now: every Claude PTY Plyloft
/// started on it (tiles, Builders, reviewers, intake, card chats, Plan with
/// two AIs, discussions, agent runs), counted by `PtyRegistry`, which notes
/// each one's account at its start and forgets it when it ends. Setup's
/// sign-in or sign-out for an account is refused separately
/// ([`ai_account_remove`]). Remove is refused while this is above 0.
pub fn sessions_running_on<R: Runtime>(app: &AppHandle<R>, id: &str) -> usize {
    app.try_state::<crate::pty::PtyRegistry>()
        .map(|registry| registry.sessions_on_account(id))
        .unwrap_or(0)
}

// ── Which account a session runs on (C2) ───────────────────────────────

/// What a session recorded on an account that is no longer listed says
/// (History, Resume…, a card's Resume): it is not resumed anywhere else.
pub const ACCOUNT_REMOVED: &str = "Its account was removed from Plyloft.";

/// The account a new Claude session starts on: `aiAccounts.claude.current`
/// while it names a listed account, else Main (`None`). Read once where the
/// session starts and passed down; never read again by what follows it.
pub fn current_in(accounts: &ClaudeAccountsSettings) -> Option<String> {
    accounts.current_id().map(str::to_string)
}

/// [`current_in`] from the app's settings; `None` (Main) for a provider
/// other than Claude, and while the settings aren't loaded.
pub fn for_new_session<R: Runtime>(app: &AppHandle<R>, provider: crate::coordination::Provider) -> Option<String> {
    if provider != crate::coordination::Provider::Claude {
        return None;
    }
    let settings = app.try_state::<SettingsStore>()?.snapshot();
    current_in(&settings.ai_accounts.claude)
}

/// A new session on the account the window asked for (`requested`), else
/// on the current one. [`MAIN_ID`] asks for Main (`None`: no variable at the
/// spawn). An id no account has is refused, never run on Main.
pub fn chosen_in(accounts: &ClaudeAccountsSettings, requested: Option<&str>) -> Result<Option<String>, String> {
    match requested {
        None => Ok(current_in(accounts)),
        Some(MAIN_ID) => Ok(None),
        Some(id) if find(accounts, id).is_some() => Ok(Some(id.to_string())),
        Some(_) => Err(UNKNOWN_ACCOUNT.into()),
    }
}

/// [`chosen_in`], and signed in, before anything opens for `who` ("chat 1",
/// "Claude’s build"): said, and another account is never put in its place.
pub(crate) fn ready_in(
    accounts: &ClaudeAccountsSettings,
    signed_in: impl FnOnce(Option<&str>) -> SignedIn,
    requested: Option<&str>,
    who: &str,
) -> Result<Option<String>, String> {
    let on = chosen_in(accounts, requested)
        .map_err(|_| format!("The account chosen for {who} was removed from Plyloft. Choose another one."))?;
    // Main by name with no other account left is the same as none chosen: its
    // own session asks for the sign-in, as with one account.
    let only = requested == Some(MAIN_ID) && accounts.accounts.is_empty();
    if !only && signed_in(on.as_deref()) == SignedIn::No {
        let name = on.as_deref().and_then(|id| find(accounts, id)).map_or_else(|| main_name(accounts), |a| a.name.clone());
        return Err(format!("{name} isn’t signed in. Sign in to it in Settings, or choose another account for {who}."));
    }
    Ok(on)
}

/// [`ready_in`] from the app's settings.
pub(crate) fn ready<R: Runtime>(app: &AppHandle<R>, requested: Option<&str>, who: &str) -> Result<Option<String>, String> {
    ready_in(&store(app)?.snapshot().ai_accounts.claude, signed_in, requested, who)
}

/// [`chosen_in`] from the app's settings.
pub fn chosen<R: Runtime>(app: &AppHandle<R>, requested: Option<&str>) -> Result<Option<String>, String> {
    let accounts = store(app)?.snapshot().ai_accounts.claude;
    chosen_in(&accounts, requested)
}

/// The account a recorded session resumes on: the one it was started on,
/// whatever new sessions start on now. Main stays Main; an account no
/// longer listed refuses the resume with [`ACCOUNT_REMOVED`].
pub fn for_resume_in(accounts: &ClaudeAccountsSettings, recorded: Option<&str>) -> Result<Option<String>, String> {
    match recorded {
        None | Some(MAIN_ID) => Ok(None),
        Some(id) if find(accounts, id).is_some() => Ok(Some(id.to_string())),
        Some(_) => Err(ACCOUNT_REMOVED.into()),
    }
}

/// The Claude account a Claude tile runs on. A tile that resumes a
/// conversation (`--resume <id>`: Resume…, History, Reopen the sessions)
/// runs on the account that conversation is kept on — the one `requested`
/// names (the row's), else the one its record or its folder says — and an
/// account removed since refuses it ([`ACCOUNT_REMOVED`]). Any other tile
/// starts on `requested`, else on the account new sessions start on now.
/// [`MAIN_ID`] asks for Main either way (C3), whatever is current.
pub fn for_tile<R: Runtime>(
    app: &AppHandle<R>,
    workspace_id: Option<&str>,
    cwd: Option<&str>,
    args: &[String],
    requested: Option<&str>,
) -> Result<Option<String>, String> {
    match (requested, crate::terminal_sessions::claude_resumed_session(args)) {
        (Some(_), Some(_)) => for_resume(app, requested),
        (Some(_), None) => chosen(app, requested),
        (None, Some(conversation)) => {
            let recorded = match (app.path().app_config_dir(), workspace_id, cwd) {
                (Ok(config), Some(ws), Some(dir)) => crate::terminal_sessions::account_of_conversation(
                    &config,
                    ws,
                    &crate::terminal_sessions::CliHomes::real(),
                    Path::new(dir),
                    &conversation,
                ),
                _ => None,
            };
            for_resume(app, recorded.as_deref())
        }
        (None, None) => Ok(for_new_session(app, crate::coordination::Provider::Claude)),
    }
}

/// [`for_resume_in`] from the app's settings. With no settings loaded,
/// only Main resumes.
pub fn for_resume<R: Runtime>(app: &AppHandle<R>, recorded: Option<&str>) -> Result<Option<String>, String> {
    match app.try_state::<SettingsStore>() {
        Some(store) => for_resume_in(&store.snapshot().ai_accounts.claude, recorded),
        None if matches!(recorded, None | Some(MAIN_ID)) => Ok(None),
        None => Err(ACCOUNT_REMOVED.into()),
    }
}

// ── Commands ───────────────────────────────────────────────────────────

fn store<R: Runtime>(app: &AppHandle<R>) -> Result<tauri::State<'_, SettingsStore>, String> {
    app.try_state::<SettingsStore>()
        .ok_or_else(|| "The settings aren't ready.".to_string())
}

fn changed<R: Runtime>(app: &AppHandle<R>, saved: &crate::settings::Settings) {
    // The window's copy hears it, as for every backend settings write.
    let _ = app.emit("settings://changed", saved.clone());
}

/// The Claude accounts, Main first.
#[tauri::command(async)]
pub fn ai_accounts_list(app: AppHandle) -> Result<Vec<AccountRow>, String> {
    let settings = store(&app)?.snapshot();
    refresh_shares(&settings.ai_accounts.claude);
    Ok(rows(&settings.ai_accounts.claude))
}

/// Add a Claude account: make its folder, make it use the primary's skills
/// and settings (1.180.0, E4), then list it. If that can't be done, the
/// folder goes again and nothing changed (S32); if it stopped half way, the
/// account is listed on its own things and the launch pass finishes it
/// (S53). The window then starts Setup's `login-account.claude` with the id
/// this gives back.
#[tauri::command(async)]
pub fn ai_account_add(app: AppHandle, name: String) -> Result<AccountRow, String> {
    let store = store(&app)?;
    let config = config_root().ok_or_else(|| folder_not_made(&clean_name(&name)))?;
    let added = add_in(&store, &config, primary_dir().as_deref(), &name)?;
    changed(&app, &added.saved);
    if added.half_done {
        return Err(finishing_change(&added.name));
    }
    row_of(&added.saved.ai_accounts.claude, Some(added.id.as_str())).ok_or_else(|| UNKNOWN_ACCOUNT.to_string())
}

/// What [`add_in`] did.
#[derive(Debug, Clone)]
pub struct Added {
    pub saved: crate::settings::Settings,
    pub id: String,
    pub name: String,
    /// The link to the primary's things stopped half way: the account is
    /// listed on its own things and the launch pass finishes it (S53).
    pub half_done: bool,
}

/// [`ai_account_add`] on a given settings store, app config folder and
/// primary's folder (`None`: it can't be told).
pub fn add_in(store: &SettingsStore, config: &Path, main: Option<&Path>, name: &str) -> Result<Added, String> {
    let before = store.snapshot().ai_accounts.claude;
    let name = check_name(&before, Target::New, name)?;
    let root = claude_accounts_root(config);
    let id = new_id(|id| find(&before, id).is_some() || std::fs::symlink_metadata(root.join(id)).is_ok());
    create_folder_in(config, &id).map_err(|error| {
        log::warn!("ai_accounts: folder for a new account not made: {error}");
        folder_not_made(&name)
    })?;
    // Linked to the primary's things, or not listed at all (S32). A link
    // that stopped half way stays for the launch pass, which finishes it:
    // the account is listed, on its own things, and says so (S53).
    let half_done = match use_main_for_new(config, main, &id) {
        Ok(()) => false,
        Err(NewNotLinked::LeftForLaunch(error)) => {
            log::warn!("ai_accounts: a new account's link to the primary waits for the next launch: {error}");
            true
        }
        Err(NewNotLinked::Refused(error)) => {
            log::warn!("ai_accounts: a new account not linked to the primary's skills and settings: {error}");
            remove_new_folder(config, &id);
            return Err(not_linked(&name, &main_name(&before)));
        }
    };
    // Checked again under the store's lock: another add may have landed.
    let mut refused = None;
    let saved = store.update(|s| {
        let claude = &mut s.ai_accounts.claude;
        match check_name(claude, Target::New, &name) {
            Ok(name) => claude.accounts.push(AiAccountEntry {
                id: id.clone(),
                name,
                added_at: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
                uses_main: Some(!half_done),
                continue_on_explained: false,
                extra: serde_json::Map::new(),
            }),
            Err(words) => refused = Some(words),
        }
    });
    match (saved, refused) {
        (Ok(saved), None) => {
            // 1.180.1: its plans and file history go with the primary's from
            // the start, so a first Continue on has nothing of them to move.
            if let (false, Some(main)) = (half_done, main) {
                link_side_for_new(config, main, &id);
            }
            Ok(Added { saved, id, name, half_done })
        }
        (Ok(_), Some(words)) | (Err(words), _) => {
            // A half-done link is never deleted under the journal.
            if !half_done {
                remove_new_folder(config, &id);
            }
            Err(words)
        }
    }
}

/// Rename an account; `id` `None` renames Main (kept as `mainName`; "Main"
/// itself is kept as no name).
#[tauri::command(async)]
pub fn ai_account_rename(app: AppHandle, id: Option<String>, name: String) -> Result<AccountRow, String> {
    let store = store(&app)?;
    let mut refused = None;
    let saved = store.update(|s| {
        let claude = &mut s.ai_accounts.claude;
        let target = match id.as_deref() {
            None => Target::Main,
            Some(id) if find(claude, id).is_some() => Target::Account(id),
            Some(_) => {
                refused = Some(UNKNOWN_ACCOUNT.to_string());
                return;
            }
        };
        match (check_name(claude, target, &name), target) {
            (Err(words), _) => refused = Some(words),
            (Ok(name), Target::Main) => {
                claude.main_name = (name != MAIN_NAME).then_some(name);
            }
            (Ok(name), Target::Account(id)) => {
                if let Some(entry) = claude.accounts.iter_mut().find(|a| a.id == id) {
                    entry.name = name;
                }
            }
            (Ok(_), Target::New) => {}
        }
    })?;
    if let Some(words) = refused {
        return Err(words);
    }
    changed(&app, &saved);
    row_of(&saved.ai_accounts.claude, id.as_deref()).ok_or_else(|| UNKNOWN_ACCOUNT.to_string())
}

/// The account new sessions start on (`id` `None`: Main). A running session
/// keeps its own. Gives back every row.
#[tauri::command(async)]
pub fn ai_account_use_for_new(app: AppHandle, id: Option<String>) -> Result<Vec<AccountRow>, String> {
    let store = store(&app)?;
    let mut refused = false;
    let saved = store.update(|s| {
        let claude = &mut s.ai_accounts.claude;
        match id.as_deref() {
            None => claude.current = None,
            Some(id) if find(claude, id).is_some() => claude.current = Some(id.to_string()),
            Some(_) => refused = true,
        }
    })?;
    if refused {
        return Err(UNKNOWN_ACCOUNT.into());
    }
    changed(&app, &saved);
    Ok(rows(&saved.ai_accounts.claude))
}

// ── 1.180.0 (E4): primary and secondary ────────────────────────────────

/// Why a new account isn't linked to the primary's things.
#[derive(Debug, Clone, PartialEq)]
pub enum NewNotLinked {
    /// Nothing changed: the folder can go (S32).
    Refused(String),
    /// Stopped half way; the journal keeps it for the launch pass (S53).
    LeftForLaunch(String),
}

impl std::fmt::Display for NewNotLinked {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            NewNotLinked::Refused(e) | NewNotLinked::LeftForLaunch(e) => f.write_str(e),
        }
    }
}

/// A new account's folder made to use the primary's skills and settings.
/// Refused when the primary's folder can't be told.
pub fn use_main_for_new(config_dir: &Path, main: Option<&Path>, id: &str) -> Result<(), NewNotLinked> {
    let main = main.ok_or_else(|| NewNotLinked::Refused("the primary's folder can't be told".into()))?;
    share_pair_in(config_dir, main, id).use_main(true).map_err(|e| match e {
        crate::claude_share::ShareError::LeftForLaunch(why) => NewNotLinked::LeftForLaunch(why),
        other => NewNotLinked::Refused(other.to_string()),
    })
}

/// 1.180.1: a new account's `plans/` and `file-history/` made links to the
/// primary's at once. Its folder is new, so nothing moves, and no session
/// can run on it yet. Never fails the add: what didn't work is logged, and
/// the share before its first session tries again
/// (`continue_on::share_ahead`).
pub fn link_side_for_new(config_dir: &Path, main: &Path, id: &str) {
    if let Err(error) = share_pair_in(config_dir, main, id).link_conversation_side() {
        log::warn!("ai_accounts: a new account's plans and file history not shared yet: {}", crate::continue_on::share_error_kind(&error));
    }
}

/// 1.180.1: at launch, off the window's thread, each listed secondary
/// (`ids`) whose `plans/` and `file-history/` aren't links to the primary's
/// yet gets them linked, when no session runs on it (`sessions`, the count
/// Continue on uses: `continue_on::sessions_on_secondary`), counted again
/// under the engine's lock, which is never waited for. So a secondary used
/// before 1.180.1 has its items moved here, not by a tile's start on the
/// window's thread (`continue_on::share_ahead` leaves a side holding items
/// there). One with a change waiting in the journal is left. Never fails:
/// what didn't happen is logged by kind and left for the next launch or a
/// start. Gives back how many were linked.
pub fn link_sides_in(config_dir: &Path, main: &Path, ids: &[String], sessions: impl Fn(&str) -> usize) -> usize {
    let journal = crate::claude_share::journal_path(config_dir);
    let mut linked = 0;
    for id in ids.iter().filter(|id| valid_id(id)) {
        let pair = share_pair_in(config_dir, main, id);
        if !pair.account.is_dir()
            || pair.conversation_side_linked()
            || crate::claude_share::has_pending(&journal, &pair.account)
            || sessions(id) > 0
        {
            continue;
        }
        match pair.try_link_side_when(|| sessions(id) == 0) {
            Some(Ok(true)) => linked += 1,
            Some(Ok(false)) => {}
            None => log::info!("ai_accounts: at launch, {id}'s plans and file history not shared: the engine is busy"),
            Some(Err(error)) => log::warn!(
                "ai_accounts: at launch, {id}'s plans and file history not shared: {}",
                crate::claude_share::error_kind(&error)
            ),
        }
    }
    linked
}

/// A new account's folder deleted after S32. One that can't be is logged
/// and left: it is never listed, and nothing else deletes unlisted folders.
fn remove_new_folder(config_dir: &Path, id: &str) {
    if let Err(error) = remove_folder_in(config_dir, id) {
        log::warn!("ai_accounts: the folder of a new account that wasn't added is left: {error}");
    }
}

/// Remove waits while the journal still holds a step of account `id`
/// (`claude_share::has_pending`): the launch pass puts it right first.
pub fn removal_waits_for_launch(config_dir: &Path, id: &str) -> bool {
    crate::claude_share::has_pending(
        &crate::claude_share::journal_path(config_dir),
        &claude_accounts_root(config_dir).join(id),
    )
}

/// What turning the primary's skills and settings on or off for account
/// `entry` says when it can't: S32 for on, S46 for off.
pub fn use_main_refusal(on: bool, name: &str, main: &str) -> String {
    if on {
        not_linked(name, main)
    } else {
        not_given_back(name)
    }
}

/// What the switch says when the engine refused it: S53 when it stopped half
/// way and the launch pass finishes it (it did change things), else
/// [`use_main_refusal`].
pub fn share_refusal(on: bool, error: &crate::claude_share::ShareError, name: &str, main: &str) -> String {
    match error {
        crate::claude_share::ShareError::LeftForLaunch(_) => finishing_change(name),
        _ => use_main_refusal(on, name, main),
    }
}

/// S28 (`on`) and S29 (off): account `id` uses the primary's skills and
/// settings, or its own again. Refused while sessions run on it (S33), since
/// Claude reads them at the start of a session. Gives back every row.
#[tauri::command(async)]
pub fn ai_account_use_main(app: AppHandle, id: String, on: bool) -> Result<Vec<AccountRow>, String> {
    let store = store(&app)?;
    let pair = share_pair(&id);
    let saved = use_main_in(&store, pair.as_ref(), &id, on, || sessions_running_on(&app, &id))?;
    changed(&app, &saved);
    Ok(rows(&saved.ai_accounts.claude))
}

/// 1.180.1: the person confirmed Continue on's first-time sheet (S5–S8) for
/// a move involving these secondaries, so it isn't shown for them again
/// (except with S56). Ids no account has, and `main`, are ignored. Every row
/// back.
#[tauri::command(async)]
pub fn continue_on_mark_explained(app: AppHandle, accounts: Vec<String>) -> Result<Vec<AccountRow>, String> {
    let store = store(&app)?;
    let before = store.snapshot();
    if !mark_explained(&mut before.ai_accounts.claude.clone(), &accounts) {
        // Nothing to mark: no write.
        return Ok(rows(&before.ai_accounts.claude));
    }
    let saved = store.update(|s| {
        mark_explained(&mut s.ai_accounts.claude, &accounts);
    })?;
    changed(&app, &saved);
    Ok(rows(&saved.ai_accounts.claude))
}

/// [`continue_on_mark_explained`]'s core: sets the flag on each listed
/// account that exists. Gives back whether anything changed.
pub fn mark_explained(accounts: &mut ClaudeAccountsSettings, ids: &[String]) -> bool {
    let mut changed = false;
    for entry in accounts.accounts.iter_mut().filter(|a| ids.iter().any(|id| *id == a.id)) {
        if !entry.continue_on_explained {
            entry.continue_on_explained = true;
            changed = true;
        }
    }
    changed
}

/// [`ai_account_use_main`] on a given settings store and engine (`pair`:
/// `None` when the folders can't be told). `running` counts the account's
/// sessions: once before anything, and again while the engine's lock is held
/// (a session that started in between is seen there, and the switch is
/// refused with S33). The folders change first, then `usesMain`; if the
/// setting can't be saved, the folders go back.
pub fn use_main_in(
    store: &SettingsStore,
    pair: Option<&crate::claude_share::SharePair>,
    id: &str,
    on: bool,
    running: impl Fn() -> usize,
) -> Result<crate::settings::Settings, String> {
    let accounts = store.snapshot().ai_accounts.claude;
    let entry = find(&accounts, id).cloned().ok_or_else(|| UNKNOWN_ACCOUNT.to_string())?;
    let main = main_name(&accounts);
    let now = running();
    if now > 0 {
        return Err(sessions_running(now, &entry.name));
    }
    let pair = pair.ok_or_else(|| use_main_refusal(on, &entry.name, &main))?;
    let mut started = 0;
    match pair.use_main_when(on, || {
        started = running();
        started == 0
    }) {
        Ok(true) => {}
        Ok(false) => return Err(sessions_running(started, &entry.name)),
        Err(error) => {
            log::warn!("ai_accounts: use_main({on}) on {id}: {}", crate::claude_share::error_kind(&error));
            return Err(share_refusal(on, &error, &entry.name, &main));
        }
    }
    let saved = store.update(|s| {
        if let Some(account) = s.ai_accounts.claude.accounts.iter_mut().find(|a| a.id == id) {
            account.uses_main = Some(on);
        }
    });
    saved.map_err(|error| {
        log::warn!("ai_accounts: usesMain of {id} not saved: {error}");
        match pair.use_main(!on) {
            Ok(()) => use_main_refusal(on, &entry.name, &main),
            Err(undo) => {
                log::error!("ai_accounts: use_main({}) on {id} after a failed save: {}", !on, crate::claude_share::error_kind(&undo));
                share_refusal(on, &undo, &entry.name, &main)
            }
        }
    })
}

/// What the launch pass found and did.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct LaunchPass {
    /// The accounts a half-done change was turned off on (`Detached`,
    /// `Repaired`): each is saved with `usesMain` false.
    pub detached: Vec<String>,
    /// Each account folder on disk, by id, and whether it uses the primary's
    /// things, as the folder says after the pass (`None`: its record can't
    /// be read, so it isn't known).
    pub folders: Vec<(String, Option<bool>)>,
}

/// 1.180.0 (E4): the launch pass, under `config_dir` with the primary's
/// folder `main`. First a change of the sharing engine that a quit left half
/// done is put right (`claude_share::recover`, an unreadable journal set
/// aside); then a Put back that a quit stopped (`safety_copies::recover_in`);
/// then safety copies past 30 days are deleted (`prune_in`). Last, each
/// account folder is read for whether it uses the primary's things. Never
/// fails: what can't be put right is logged and waits for the next launch.
pub fn launch_pass_in(config_dir: &Path, main: &Path, now: chrono::DateTime<chrono::Utc>) -> LaunchPass {
    use crate::claude_share::Recovered;
    let journal = crate::claude_share::journal_path(config_dir);
    let folders: Vec<(Option<String>, PathBuf)> = account_dirs_in(config_dir);
    let dirs: Vec<PathBuf> = folders.iter().map(|(_, dir)| dir.clone()).collect();
    let mut pass = LaunchPass::default();
    match crate::claude_share::recover(&journal, main, &dirs) {
        Ok(done) => {
            for step in done {
                log::info!("ai_accounts: launch pass: {}", crate::claude_share::recovered_log(&step));
                if let Recovered::Detached { account } | Recovered::Repaired { account } = step {
                    let id = account.file_name().and_then(|n| n.to_str()).filter(|id| valid_id(id));
                    if let Some(id) = id {
                        pass.detached.push(id.to_string());
                    }
                }
            }
        }
        Err(error) => log::warn!("ai_accounts: launch pass left for the next launch: {}", crate::claude_share::error_kind(&error)),
    }
    match crate::safety_copies::recover_in(config_dir, main) {
        Ok(true) => log::info!("ai_accounts: a stopped Put back was put right"),
        Ok(false) => {}
        Err(error) => log::warn!("ai_accounts: a stopped Put back not put right: {error}"),
    }
    let pruned = crate::safety_copies::prune_in(config_dir, now);
    if pruned > 0 {
        log::info!("ai_accounts: {pruned} old safety copies deleted");
    }
    for (id, dir) in folders {
        let Some(id) = id else { continue };
        let using = crate::claude_share::SharePair::new(main, &dir, &journal).using_main_state();
        pass.folders.push((id, using));
    }
    pass
}

/// `usesMain` set from what the launch pass found: `false` for each account
/// it turned off; otherwise the folder's state wins where the two disagree.
/// An absent `usesMain` (a 1.179.0 account nobody chose for yet) on a folder
/// that doesn't use the primary's things stays absent: they agree. A folder
/// whose record can't be read leaves `usesMain` as it was. Gives back
/// whether anything changed.
pub fn settle_uses_main(accounts: &mut ClaudeAccountsSettings, pass: &LaunchPass) -> bool {
    let mut changed = false;
    for account in accounts.accounts.iter_mut() {
        let folder = pass.folders.iter().find(|(id, _)| *id == account.id).and_then(|(_, on)| *on);
        let next = if pass.detached.contains(&account.id) {
            Some(false)
        } else {
            match (folder, account.uses_main) {
                (Some(true), _) => Some(true),
                (Some(false), None) => None,
                (Some(false), Some(_)) => Some(false),
                (None, now) => now,
            }
        };
        if next != account.uses_main {
            account.uses_main = next;
            changed = true;
        }
    }
    changed
}

/// [`launch_pass_in`], then `usesMain` saved from it ([`settle_uses_main`])
/// when anything changed. Gives back the saved settings, or `None` when
/// nothing needed saving.
pub fn launch_pass_with(
    store: &SettingsStore,
    config_dir: &Path,
    main: &Path,
    now: chrono::DateTime<chrono::Utc>,
) -> Result<Option<crate::settings::Settings>, String> {
    let pass = launch_pass_in(config_dir, main, now);
    let mut check = store.snapshot().ai_accounts.claude;
    if !settle_uses_main(&mut check, &pass) {
        return Ok(None);
    }
    store
        .update(|s| {
            settle_uses_main(&mut s.ai_accounts.claude, &pass);
        })
        .map(Some)
}

/// [`launch_pass_with`] on its own thread, so the window never waits on the
/// folder work (Hard rule: a launch once froze 50 s on filesystem work).
pub fn launch_pass<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    let started = std::thread::Builder::new().name("claude-accounts-launch".into()).spawn(move || {
        let (Some(config), Some(main)) = (config_root(), primary_dir()) else { return };
        let Some(store) = app.try_state::<SettingsStore>() else { return };
        match launch_pass_with(&store, &config, &main, chrono::Utc::now()) {
            Ok(Some(saved)) => {
                let _ = app.emit("settings://changed", saved);
            }
            Ok(None) => {}
            Err(error) => log::warn!("ai_accounts: usesMain after the launch pass not saved: {error}"),
        }
        // 1.180.1: the sides a tile's start on the window's thread leaves
        // (they hold items), after the journal was put right above.
        let ids: Vec<String> = store.snapshot().ai_accounts.claude.accounts.iter().map(|a| a.id.clone()).collect();
        let sessions = |id: &str| {
            let registry = app.try_state::<crate::pty::PtyRegistry>();
            crate::continue_on::sessions_on_secondary(registry.as_deref(), id, None, None, None, None)
        };
        let linked = link_sides_in(&config, &main, &ids, sessions);
        if linked > 0 {
            log::info!("ai_accounts: at launch, {linked} accounts' plans and file history shared");
        }
    });
    if let Err(error) = started {
        log::warn!("ai_accounts: launch pass not started: {error}");
    }
}

/// What a removal did.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoveResult {
    pub name: String,
    /// What the window asked: `true` after it ran `logout-account.claude`.
    pub sign_out: bool,
    /// Whether Claude's own login for the account is still saved on this
    /// computer, read after the folder went (attributes only). `yes` on a
    /// Mac whose keychain item Claude didn't remove (*Remove without signing
    /// out*, or a sign-out that didn't take); on Windows the login file was
    /// in the folder, so it went with it.
    pub login_left: SignedIn,
}

/// Remove account `id`: its folder, then its entry. Main has no id, so it is
/// never removed. Refused while sessions run on it, and while Setup's sign-in
/// or sign-out of an account runs. `sign_out` says whether the window ran
/// `logout-account.claude` first; Plyloft removes no login itself.
#[tauri::command(async)]
pub fn ai_account_remove(app: AppHandle, id: String, sign_out: bool) -> Result<RemoveResult, String> {
    let store = store(&app)?;
    let accounts = store.snapshot().ai_accounts.claude;
    let entry = find(&accounts, &id).cloned().ok_or_else(|| UNKNOWN_ACCOUNT.to_string())?;
    let config = &config_root().ok_or_else(|| folder_not_deleted(&entry.name))?;
    if let Some(words) = removal_blocked(sessions_running_on(&app, &id), &entry.name) {
        return Err(words);
    }
    if let Some(runner) = app.try_state::<crate::setup_run::SetupRunner>() {
        let account_step = runner
            .active()
            .and_then(|run| crate::setup_actions::ActionId::parse(&run.action_id))
            .filter(|action| action.is_account_step());
        if let Some(action) = account_step {
            return Err(crate::setup_run::busy(action));
        }
    }
    // 1.180.0 (E4): a change of this account's folders left half done waits
    // for the launch pass; deleting the folder now could lose what it holds.
    if removal_waits_for_launch(config, &id) {
        log::warn!("ai_accounts: {id} not removed: a change of its folders waits for the next launch");
        return Err(change_waits(&entry.name));
    }
    remove_folder_in(config, &id).map_err(|error| {
        log::warn!("ai_accounts: account folder not deleted: {error}");
        folder_not_deleted(&entry.name)
    })?;
    let saved = store.update(|s| {
        let claude = &mut s.ai_accounts.claude;
        claude.accounts.retain(|a| a.id != id);
        if claude.current.as_deref() == Some(id.as_str()) {
            claude.current = None;
        }
    })?;
    changed(&app, &saved);
    Ok(RemoveResult {
        name: entry.name,
        sign_out,
        login_left: signed_in_at(&claude_accounts_root(config).join(&id)),
    })
}

/// What Remove would refuse on account `id` now because sessions run on it
/// (the same sentence), or `None`. Read when Remove's sheet opens so the
/// member knows before pressing; the removal still checks again, since a
/// session can start in between. Reads only; an id no account has gives
/// `None` and is left to the removal's own refusal.
#[tauri::command(async)]
pub fn ai_account_remove_blocked(app: AppHandle, id: String) -> Result<Option<String>, String> {
    let accounts = store(&app)?.snapshot().ai_accounts.claude;
    let Some(entry) = find(&accounts, &id) else {
        return Ok(None);
    };
    Ok(removal_blocked(sessions_running_on(&app, &id), &entry.name))
}

/// "Show folder": the account's folder in Finder or Explorer (`id` `None`:
/// Main's).
#[tauri::command(async)]
pub fn ai_account_show_folder(app: AppHandle, id: Option<String>) -> Result<(), String> {
    let accounts = store(&app)?.snapshot().ai_accounts.claude;
    if let Some(id) = id.as_deref() {
        if find(&accounts, id).is_none() {
            return Err(UNKNOWN_ACCOUNT.into());
        }
    }
    let dir = claude_dir(id.as_deref()).ok_or_else(|| UNKNOWN_ACCOUNT.to_string())?;
    crate::platform::open_path(&dir).map_err(|e| format!("open: {e}"))
}

#[cfg(test)]
#[path = "ai_accounts_tests.rs"]
mod tests;

/// Tests: the app config folder the account folders are under, for this
/// thread only (`config_root`), so tests of other modules can run a session
/// on an account without calling [`init`].
#[cfg(test)]
pub(crate) mod test_root {
    use std::cell::RefCell;
    use std::path::PathBuf;

    thread_local! {
        static ROOT: RefCell<Option<PathBuf>> = const { RefCell::new(None) };
        static MAIN: RefCell<Option<PathBuf>> = const { RefCell::new(None) };
    }

    pub(crate) fn set(root: Option<PathBuf>) {
        ROOT.with(|r| *r.borrow_mut() = root);
    }

    pub(crate) fn get() -> Option<PathBuf> {
        ROOT.with(|r| r.borrow().clone())
    }

    /// 1.180.0 (E4): the primary's folder for this thread
    /// (`ai_accounts::primary_dir`). Unset: no primary, so a test never
    /// reaches the real `~/.claude`.
    pub(crate) fn set_main(main: Option<PathBuf>) {
        MAIN.with(|m| *m.borrow_mut() = main);
    }

    pub(crate) fn main() -> Option<PathBuf> {
        MAIN.with(|m| m.borrow().clone())
    }
}
