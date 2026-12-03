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

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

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

/// Called once at startup with the app config folder `SettingsStore` uses.
pub fn init(config_dir: &Path) {
    let _ = CONFIG_ROOT.set(config_dir.to_path_buf());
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
                before_session_in(&config, &main, id);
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

/// 1.180.0 (E4, plan §3.4–3.5): before each session on secondary `id`: its
/// links to the primary's skills (and the rest) brought up to date, and a
/// fresh copy of the primary's settings and instructions — only while it
/// uses the primary's things (the engine does nothing otherwise). Never
/// stops the session: a failure is logged and the session starts with the
/// copies it had (owner's answer to Q4). Folder links of shared
/// conversations stay either way.
pub fn before_session_in(config_dir: &Path, main: &Path, id: &str) {
    if !valid_id(id) {
        return;
    }
    let pair = share_pair_in(config_dir, main, id);
    if !pair.account.is_dir() {
        return;
    }
    // `pty_spawn` runs on the window's thread: it never waits for the
    // engine. Busy, or a change waiting for the launch pass: the session
    // starts with the links and settings copy it already has.
    if crate::claude_share::has_pending(&pair.journal, &pair.account) {
        log::info!("ai_accounts: before a session on {id}: a change waits for the next launch; nothing refreshed");
        return;
    }
    #[cfg_attr(not(test), allow(unused_mut))]
    let mut attempt = pair.try_before_session();
    // Tests: other tests hold the engine's process-wide lock in parallel, so
    // a busy lock is waited out here (bounded); the app never waits.
    #[cfg(test)]
    for _ in 0..1000 {
        if attempt.is_some() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
        attempt = pair.try_before_session();
    }
    let Some(problems) = attempt else {
        log::info!("ai_accounts: before a session on {id}: a sharing change is under way; nothing refreshed");
        return;
    };
    for problem in problems {
        log::warn!("ai_accounts: before a session on {id}: {problem}");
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
    /// 1.180.0 (E4): this secondary uses the primary's skills and settings
    /// (`usesMain`). Always false on the primary's row.
    pub uses_main: bool,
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
        uses_main: false,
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
    for entry in accounts.accounts.iter().filter(|a| a.uses_main) {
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
/// folder goes again and nothing changed (S32). The window then starts
/// Setup's `login-account.claude` with the id this gives back.
#[tauri::command(async)]
pub fn ai_account_add(app: AppHandle, name: String) -> Result<AccountRow, String> {
    let store = store(&app)?;
    let config = &config_root().ok_or_else(|| folder_not_made(&clean_name(&name)))?;
    let before = store.snapshot().ai_accounts.claude;
    let name = check_name(&before, Target::New, &name)?;
    let root = claude_accounts_root(config);
    let id = new_id(|id| find(&before, id).is_some() || std::fs::symlink_metadata(root.join(id)).is_ok());
    create_folder_in(config, &id).map_err(|error| {
        log::warn!("ai_accounts: folder for a new account not made: {error}");
        folder_not_made(&name)
    })?;
    if let Err(error) = use_main_for_new(config, primary_dir().as_deref(), &id) {
        log::warn!("ai_accounts: a new account not linked to the primary's skills and settings: {error}");
        let _ = remove_folder_in(config, &id);
        return Err(not_linked(&name, &main_name(&before)));
    }
    // Checked again under the store's lock: another add may have landed.
    let mut refused = None;
    let saved = store.update(|s| {
        let claude = &mut s.ai_accounts.claude;
        match check_name(claude, Target::New, &name) {
            Ok(name) => claude.accounts.push(AiAccountEntry {
                id: id.clone(),
                name,
                added_at: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
                uses_main: true,
                extra: serde_json::Map::new(),
            }),
            Err(words) => refused = Some(words),
        }
    });
    let saved = match (saved, refused) {
        (Ok(saved), None) => saved,
        (Ok(_), Some(words)) | (Err(words), _) => {
            let _ = remove_folder_in(config, &id);
            return Err(words);
        }
    };
    changed(&app, &saved);
    row_of(&saved.ai_accounts.claude, Some(id.as_str())).ok_or_else(|| UNKNOWN_ACCOUNT.to_string())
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

/// A new account's folder made to use the primary's skills and settings.
/// Refused when the primary's folder can't be told.
pub fn use_main_for_new(config_dir: &Path, main: Option<&Path>, id: &str) -> Result<(), String> {
    let main = main.ok_or_else(|| "the primary's folder can't be told".to_string())?;
    share_pair_in(config_dir, main, id).use_main(true).map_err(|e| e.to_string())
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

/// S28 (`on`) and S29 (off): account `id` uses the primary's skills and
/// settings, or its own again. Refused while sessions run on it (S33), since
/// Claude reads them at the start of a session. The folders change first,
/// then `usesMain`; if the setting can't be saved, the folders go back.
/// Gives back every row.
#[tauri::command(async)]
pub fn ai_account_use_main(app: AppHandle, id: String, on: bool) -> Result<Vec<AccountRow>, String> {
    let store = store(&app)?;
    let accounts = store.snapshot().ai_accounts.claude;
    let entry = find(&accounts, &id).cloned().ok_or_else(|| UNKNOWN_ACCOUNT.to_string())?;
    let refusal = || use_main_refusal(on, &entry.name, &main_name(&accounts));
    let running = sessions_running_on(&app, &id);
    if running > 0 {
        return Err(sessions_running(running, &entry.name));
    }
    let pair = share_pair(&id).ok_or_else(refusal)?;
    if let Err(error) = pair.use_main(on) {
        log::warn!("ai_accounts: use_main({on}) on {id}: {error}");
        return Err(refusal());
    }
    let saved = store.update(|s| {
        if let Some(account) = s.ai_accounts.claude.accounts.iter_mut().find(|a| a.id == id) {
            account.uses_main = on;
        }
    });
    match saved {
        Ok(saved) => {
            changed(&app, &saved);
            Ok(rows(&saved.ai_accounts.claude))
        }
        Err(error) => {
            log::warn!("ai_accounts: usesMain of {id} not saved: {error}");
            if let Err(undo) = pair.use_main(!on) {
                log::error!("ai_accounts: use_main({}) on {id} after a failed save: {undo}", !on);
            }
            Err(refusal())
        }
    }
}

/// 1.180.0 (E4): the launch pass, under `config_dir` with the primary's
/// folder `main`. First a change of the sharing engine that a quit left half
/// done is put right (`claude_share::recover`, an unreadable journal set
/// aside); then a Put back that a quit stopped (`safety_copies::recover_in`);
/// then safety copies past 30 days are deleted (`prune_in`). Gives back the
/// ids of the accounts that now use their own skills and settings again
/// (`Detached`, `Repaired`), whose `usesMain` the caller sets to false.
/// Never fails: what can't be put right is logged and waits for the next
/// launch.
pub fn launch_pass_in(config_dir: &Path, main: &Path, now: chrono::DateTime<chrono::Utc>) -> Vec<String> {
    use crate::claude_share::Recovered;
    let journal = crate::claude_share::journal_path(config_dir);
    let folders: Vec<PathBuf> = account_dirs_in(config_dir).into_iter().map(|(_, dir)| dir).collect();
    let mut detached = Vec::new();
    match crate::claude_share::recover(&journal, main, &folders) {
        Ok(done) => {
            for step in done {
                log::info!("ai_accounts: launch pass: {step:?}");
                if let Recovered::Detached { account } | Recovered::Repaired { account } = step {
                    let id = account.file_name().and_then(|n| n.to_str()).filter(|id| valid_id(id));
                    if let Some(id) = id {
                        detached.push(id.to_string());
                    }
                }
            }
        }
        Err(error) => log::warn!("ai_accounts: launch pass left for the next launch: {error}"),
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
    detached
}

/// [`launch_pass_in`] on its own thread, so the window never waits on the
/// folder work (Hard rule: a launch once froze 50 s on filesystem work).
/// The accounts it detached are saved with `usesMain` false.
pub fn launch_pass<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    let started = std::thread::Builder::new().name("claude-accounts-launch".into()).spawn(move || {
        let (Some(config), Some(main)) = (config_root(), primary_dir()) else { return };
        let detached = launch_pass_in(&config, &main, chrono::Utc::now());
        if detached.is_empty() {
            return;
        }
        let Some(store) = app.try_state::<SettingsStore>() else { return };
        let saved = store.update(|s| {
            for account in s.ai_accounts.claude.accounts.iter_mut() {
                if detached.contains(&account.id) {
                    account.uses_main = false;
                }
            }
        });
        match saved {
            Ok(saved) => {
                let _ = app.emit("settings://changed", saved);
            }
            Err(error) => log::warn!("ai_accounts: usesMain after the launch pass not saved: {error}"),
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
