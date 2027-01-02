//! Terminals block, P1 (owner, 2026-10-21): the record of a workspace's
//! Claude and Codex tiles — which CLI conversation each one is, where it ran,
//! when it started and ended, and the short title it shows — for automatic
//! tile names, Resume… and History › Sessions. Research and design:
//! `~/ply-build/terminals-block-research.md`.
//!
//! - One file per workspace, `<config>/projects/<workspaceId>/terminal_sessions.json`,
//!   written whole and atomically (`atomic::write_atomic_json`, Hard rule 3)
//!   under one lock.
//! - Only what a list needs: never a message. The title is at most
//!   [`TITLE_MAX`] characters on one line.
//! - Rows older than [`WINDOW_DAYS`] go when the file is written (a tile
//!   still running keeps its row); at most [`MAX_ROWS`] stay.
//! - Lenient to read: a missing file is empty, missing fields take their
//!   defaults, unknown keys are kept. A file a newer Plyloft wrote (a higher
//!   `version`) is read but never written over; a file that doesn't parse is
//!   set aside (`terminal_sessions.json.unreadable-<ms>`) at the next write,
//!   and the record starts again.
//! - Shells, card sessions (Builders, chat, reviews) and Codex chat are not
//!   recorded: only a Terminals tile running the Claude or Codex CLI.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::codex_started::Whose;

#[cfg_attr(windows, path = "terminal_sessions/codex_writer_windows.rs")]
#[cfg(any(target_os = "macos", windows))]
mod codex_writer;
// Its parts that ask Windows nothing are tested on a Mac too.
#[cfg(all(test, not(windows)))]
#[path = "terminal_sessions/codex_writer_windows.rs"]
mod codex_writer_windows;
pub mod paused;

pub const FILE_NAME: &str = "terminal_sessions.json";
pub const VERSION: u32 = 1;
pub const WINDOW_DAYS: i64 = 28;
pub const MAX_ROWS: usize = 500;
pub const TITLE_MAX: usize = 60;
pub(crate) const DAY_MS: i64 = 24 * 60 * 60 * 1000;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SessionKind {
    Claude,
    Codex,
}

/// Where a title came from. A member's name always wins and is never
/// replaced; the CLI's own title wins over the first message's words.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "kebab-case")]
pub enum TitleSource {
    FirstMessage,
    Cli,
    User,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionRow {
    /// Plyloft's own id for the row.
    pub id: String,
    /// The tile's PTY while it runs (a live link only; a later launch's ids
    /// are new).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pty_id: Option<String>,
    pub kind: SessionKind,
    /// The folder it ran in: a conversation resumes there only.
    pub cwd: String,
    /// The CLI's conversation id: Claude's `--session-id` given at spawn (a
    /// `/clear` moves it, P2); Codex's, looked up after its first turn.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cli_session_id: Option<String>,
    /// ms since the epoch.
    pub started_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title_source: Option<TitleSource>,
    /// The row this one resumed (Resume…, P4).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resumed_from: Option<String>,
    /// Challenger round 2: the member's name as Plyloft passed it to the
    /// CLI (`/rename`). The CLI then holds it as its own name, so it never
    /// counts as one the CLI gave — "Use the automatic name" stays.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub passed_name: Option<String>,
    /// A pencil edit still waiting to be seen in the CLI transcript. A
    /// submitted /rename alone doesn't mean the old custom title is gone.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub awaiting_name: bool,
    /// QoL 1.168 (block 4, D11): its tile was running when Plyloft quit, at
    /// this time (ms) — what "Reopen the N sessions" offers after a relaunch.
    /// Cleared once the offer is taken or put away, or the conversation is
    /// resumed. An older Plyloft keeps it as an unknown key.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub open_at_quit: Option<i64>,
    /// 1.179.0: the Claude account the tile ran on (`ai_accounts`; `None`:
    /// Main, every Codex row and every row before it). Its conversation is
    /// in that account's folder: titles, Resume… and History look there,
    /// and a resume runs on it. An older Plyloft keeps it as an unknown key.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
    /// The Wall ([`paused`]): Plyloft stopped with its tile open (`true`), or
    /// the person closed it since (`false`). `None`: nothing was said. An
    /// older Plyloft keeps it as an unknown key.
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "crate::project_config::lenient_opt")]
    pub paused: Option<bool>,
    /// Where its conversation was moved since, closed, and not opened yet
    /// ([`moved`]): that account, or `"main"`. `account` stays where it ran,
    /// which [`transferred_copy`] goes by. An older Plyloft keeps it as an
    /// unknown key, and resumes on `account`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub moved_to: Option<String>,
    /// What its team called it when the team ended ("Worker 1 · ALPHA.md"),
    /// for this conversation alone. Shown where the member gave no name, and
    /// never one of theirs: it isn't typed in the CLI. An older Plyloft keeps
    /// it as an unknown key.
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "crate::project_config::lenient_opt")]
    pub team_name: Option<String>,
    /// Keys a newer Plyloft wrote: kept as they are.
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct SessionsFile {
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub sessions: Vec<SessionRow>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

/// A loaded file, and whether this build may write it.
#[derive(Debug)]
pub struct Loaded {
    pub file: SessionsFile,
    pub writable: bool,
    /// It doesn't parse: set aside at the next write.
    pub unreadable: bool,
}

pub fn path_for(config_dir: &Path, workspace_id: &str) -> PathBuf {
    config_dir.join("projects").join(workspace_id).join(FILE_NAME)
}

/// Read a workspace's file. Missing: empty and writable. From a newer
/// Plyloft: what could be read, not writable. Unparseable: empty, and
/// `unreadable` (set aside when the record is next written).
pub fn load(path: &Path) -> Loaded {
    let empty = || SessionsFile { version: VERSION, ..Default::default() };
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(_) => return Loaded { file: empty(), writable: true, unreadable: false },
    };
    match serde_json::from_slice::<SessionsFile>(&bytes) {
        Ok(mut file) => {
            let writable = file.version <= VERSION;
            if file.version == 0 {
                file.version = VERSION;
            }
            // Until 1.191.0 a Codex chat took its name from the project's
            // AGENTS.md. Without it the conversation is asked again.
            for row in &mut file.sessions {
                if row.title_source == Some(TitleSource::FirstMessage) && row.title.as_deref().is_some_and(crate::session_titles::from_agents_block) {
                    (row.title, row.title_source) = (None, None);
                }
            }
            Loaded { file, writable, unreadable: false }
        }
        Err(error) => {
            log::warn!("terminal sessions: {} does not parse: {error}", path.display());
            Loaded { file: empty(), writable: false, unreadable: true }
        }
    }
}

/// 1.174.0 E9 round 1: when a row was last used, as far as the record
/// knows — its end, else when Plyloft quit with it open, else its start.
pub fn last_used_at(r: &SessionRow) -> i64 {
    r.started_at.max(r.ended_at.unwrap_or(i64::MIN)).max(r.open_at_quit.unwrap_or(i64::MIN))
}

/// Rows not used within the window go — never a tile still running
/// (`live`) — then the least recently used beyond [`MAX_ROWS`]. 1.174.0 E9
/// round 1: by last use, as History and Resume… sort (was by start).
pub fn prune(rows: &mut Vec<SessionRow>, now_ms: i64, live: &HashSet<String>) {
    let since = now_ms - WINDOW_DAYS * DAY_MS;
    rows.retain(|r| last_used_at(r) >= since || (r.ended_at.is_none() && live.contains(&r.id)));
    if rows.len() > MAX_ROWS {
        rows.sort_by_key(last_used_at);
        let extra = rows.len() - MAX_ROWS;
        rows.drain(0..extra);
    }
}

/// One line, at most [`TITLE_MAX`] characters (an ellipsis when cut).
pub fn clean_title(raw: &str) -> Option<String> {
    let one: String = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    let one = one.trim();
    if one.is_empty() {
        return None;
    }
    if one.chars().count() <= TITLE_MAX {
        return Some(one.to_string());
    }
    let cut: String = one.chars().take(TITLE_MAX - 1).collect();
    Some(format!("{}…", cut.trim_end()))
}

/// Set a row's title, unless a stronger source already set it.
pub fn set_title(row: &mut SessionRow, raw: &str, source: TitleSource) -> bool {
    if let Some(current) = row.title_source {
        if current > source || (current == TitleSource::User && source != TitleSource::User) {
            return false;
        }
    }
    let Some(title) = clean_title(raw) else { return false };
    if row.title.as_deref() == Some(title.as_str()) && row.title_source == Some(source) {
        return false;
    }
    row.title = Some(title);
    row.title_source = Some(source);
    true
}

// ── Claude's session id at spawn ─────────────────────────────────────────

/// The flags that already name (or pick) a Claude conversation: a tile
/// that has one is not given another.
const CLAUDE_SESSION_FLAGS: &[&str] = &["--session-id", "--resume", "-r", "--continue", "-c", "--fork-session"];

/// A Claude tile's args, with `--session-id <new uuid>` when they name no
/// conversation, and the id the tile runs (the new one, or `--resume`'s).
pub fn claude_args_with_session(mut args: Vec<String>) -> (Vec<String>, Option<String>) {
    let named = args.iter().position(|a| CLAUDE_SESSION_FLAGS.contains(&a.as_str()) || a.starts_with("--session-id=") || a.starts_with("--resume="));
    match named {
        Some(i) => {
            let flag = args[i].as_str();
            let id = if let Some(v) = flag.strip_prefix("--session-id=").or_else(|| flag.strip_prefix("--resume=")) {
                Some(v.to_string())
            } else if matches!(flag, "--session-id" | "--resume" | "-r") {
                args.get(i + 1).filter(|v| !v.starts_with('-')).cloned()
            } else {
                None
            };
            (args, id)
        }
        None => {
            let id = uuid::Uuid::new_v4().to_string();
            args.push("--session-id".into());
            args.push(id.clone());
            (args, Some(id))
        }
    }
}

/// 1.179.0: the conversation a Claude tile's args resume (`--resume <id>`,
/// `-r <id>`, `--resume=<id>`): it resumes on the account it last ran on. `None`
/// for a new conversation, `--session-id` and `--continue` included.
pub fn claude_resumed_session(args: &[String]) -> Option<String> {
    args.iter().enumerate().find_map(|(i, a)| {
        if let Some(v) = a.strip_prefix("--resume=") {
            return Some(v.to_string());
        }
        if a == "--resume" || a == "-r" {
            return args.get(i + 1).filter(|v| !v.starts_with('-')).cloned();
        }
        None
    })
}

/// 1.179.0: the Claude account a tile that resumes conversation `id` runs
/// on. `None`: Main.
///
/// 1.180.0 (E3): the same rule as History, Resume… and Reopen
/// ([`resume_account_in`]), from every workspace's record, so a tile asked
/// for no account resumes where those lists said it would.
pub fn account_of_conversation(config_dir: &Path, _workspace_id: &str, homes: &CliHomes, cwd: &Path, id: &str) -> Option<String> {
    resume_account_in(&every_record(config_dir), homes, &homes.claude_all(), cwd, id).account
}

/// 1.180.0 (E3): the rows of every workspace's record. Two workspaces on the
/// same folder share its conversations, so the newest row of a conversation
/// is looked for in all of them.
pub(crate) fn every_record(config_dir: &Path) -> Vec<SessionRow> {
    let Ok(entries) = std::fs::read_dir(config_dir.join("projects")) else { return Vec::new() };
    entries.flatten().flat_map(|entry| load(&entry.path().join(FILE_NAME)).file.sessions).collect()
}

/// A conversation no terminal runs was moved to `account` (`None`: Main) with
/// Continue on's steps and is not open there yet: its newest row, in whatever
/// workspace, says so from now on (`moved_to`), since that is the row every way
/// of opening it again goes by ([`resume_account_in`]).
pub(crate) fn moved(config_dir: &Path, id: &str, account: Option<&str>) -> Result<(), String> {
    let guard = store().lock();
    if guard.quit.contains(config_dir) {
        return Err(QUIT_RECORDED.into());
    }
    let live = guard.live_rows();
    let its = |r: &SessionRow| r.kind == SessionKind::Claude && r.cli_session_id.as_deref() == Some(id);
    let entries = std::fs::read_dir(config_dir.join("projects")).map_err(|e| format!("terminal sessions: {e}"))?;
    let files = entries.flatten().map(|entry| entry.path().join(FILE_NAME));
    let rows = files.flat_map(|path| load(&path).file.sessions.into_iter().filter(its).map(|r| (path.clone(), r)).collect::<Vec<_>>());
    let (path, row) = rows.max_by_key(|(_, r)| r.started_at).ok_or("terminal sessions: this conversation has no row")?;
    if live.contains(&row.id) {
        return Err("terminal sessions: this conversation is open".into());
    }
    update(&path, &live, |rows| {
        let row = rows.iter_mut().find(|r| r.id == row.id);
        let changed = row.is_some_and(|r| {
            let to = (r.account.as_deref() != account).then(|| account.unwrap_or(crate::ai_accounts::MAIN_ID).to_owned());
            std::mem::replace(&mut r.moved_to, to.clone()) != to
        });
        (changed, ())
    })
}

/// 1.180.0 (E3): where a conversation resumes, and whether that is truly the
/// account it last ran on (only then may the window say so, S22).
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ResumeOn {
    /// `None`: Main.
    pub account: Option<String>,
    pub last_ran_on: bool,
}

/// 1.180.0 (E3, D1): the Claude account conversation `id` from `cwd`
/// resumes on, given record rows `rows` (every workspace's,
/// [`every_record`]) and every Claude folder `all`
/// ([`CliHomes::claude_all`], Main first):
/// - its newest row's account (F4: the one it last ran on, or was moved to
///   since), when that account's folder reaches the transcript, directly or through a link;
/// - Q3 (owner, 2026-12-03): that account was removed, but Main's folder
///   has the transcript: Main;
/// - that account's folder doesn't reach it: the first folder that does;
/// - no row: the first folder that has it, Main first.
///
/// `last_ran_on` is true only in the first case, or with no row when a
/// single account's folder has the transcript (Claude writes only into the
/// folder of the account it runs on). A removed account whose transcript
/// Main doesn't have stays that account, so the caller says it was removed.
pub(crate) fn resume_account_in(
    rows: &[SessionRow],
    homes: &CliHomes,
    all: &[(Option<String>, PathBuf)],
    cwd: &Path,
    id: &str,
) -> ResumeOn {
    let name = format!("{id}.jsonl");
    let holds = |dir: &Path| claude_project_dirs(dir, cwd).iter().any(|d| d.join(&name).is_file());
    let first_holding = || all.iter().find(|(_, dir)| holds(dir)).map(|(account, _)| account.clone());
    let fallback = |account: Option<String>| ResumeOn { account, last_ran_on: false };
    let last = rows
        .iter()
        .filter(|r| r.kind == SessionKind::Claude && r.cli_session_id.as_deref() == Some(id))
        .max_by_key(|r| r.started_at);
    let Some(last) = last else {
        let holders: Vec<&Option<String>> = all.iter().filter(|(_, dir)| holds(dir)).map(|(a, _)| a).collect();
        let account = holders.first().and_then(|a| (*a).clone());
        return ResumeOn { account, last_ran_on: holders.len() == 1 };
    };
    let account = match last.moved_to.as_deref() {
        Some(to) => Some(to.to_owned()).filter(|to| to != crate::ai_accounts::MAIN_ID),
        None => last.account.clone(),
    };
    if crate::ai_accounts::recorded_account_removed(account.as_deref()) {
        return fallback(if homes.claude.as_deref().is_some_and(holds) { None } else { account });
    }
    match homes.claude_for(account.as_deref()) {
        Some(dir) if holds(&dir) => ResumeOn { account, last_ran_on: true },
        _ => fallback(first_holding().unwrap_or(account)),
    }
}

/// Codex's `resume <id>` (Resume…, P4): the conversation a Codex tile
/// continues. `None` for a new one, whose id is looked up after its first
/// turn.
pub fn codex_resumed_session(args: &[String]) -> Option<String> {
    let i = args.iter().position(|a| a == "resume")?;
    args.get(i + 1).filter(|v| !v.starts_with('-')).cloned()
}

// ── The store ────────────────────────────────────────────────────────────

/// One lock for every workspace's file, and the live tiles: PTY id → the
/// file and row it updates when it ends.
#[derive(Default)]
struct Store {
    switches: HashMap<String, CodexSwitch>,
    live: HashMap<String, (PathBuf, String)>,
    grid_orders: HashMap<PathBuf, GridOrder>,
    /// Whose quit was recorded ([`mark_quit`]): nothing of this launch
    /// changes that record any more.
    quit: HashSet<PathBuf>,
}

/// Why a tile that started after the quit was recorded has no row.
/// The file is a newer Plyloft's: trying again changes nothing.
pub(crate) const NEWER_FILE: &str = "terminal sessions: this file is a newer Plyloft's; not written";
const QUIT_RECORDED: &str = "Plyloft is quitting: what was open is already recorded";

const MAX_GRID_WORKSPACES: usize = 256;
const MAX_GRID_ID_BYTES: usize = 128;

struct GridOrder {
    revision: u64,
    ptys: Vec<String>,
}

/// The frontend's latest visual order. A hint only: this never records,
/// identifies, resumes or otherwise changes a terminal session.
pub(crate) fn grid_order(config_dir: &Path, workspace_id: &str, revision: u64, ptys: Vec<String>) {
    let mut seen = HashSet::new();
    if workspace_id.is_empty()
        || workspace_id.len() > MAX_GRID_ID_BYTES
        || workspace_id == "."
        || workspace_id == ".."
        || workspace_id.contains(['/', '\\', ':', '\0'])
        || ptys.len() > MAX_ROWS
        || ptys.iter().any(|id| id.is_empty() || id.len() > MAX_GRID_ID_BYTES || !seen.insert(id))
    {
        return;
    }
    let path = path_for(config_dir, workspace_id);
    let mut guard = store().lock();
    match guard.grid_orders.get(&path) {
        Some(before) if revision <= before.revision => return,
        None if guard.grid_orders.len() >= MAX_GRID_WORKSPACES => return,
        _ => {}
    }
    guard.grid_orders.insert(path, GridOrder { revision, ptys });
}

/// A screen change revokes an identity. It cannot supply its replacement.
/// Generations belong to one PTY and are never restored from disk.
#[derive(Clone, Debug, Default)]
struct CodexSwitch {
    generation: u32,
    previous: Option<String>,
    fresh_since: Option<i64>,
    /// A screen transition occurred but its new row has not been saved.
    pending: bool,
}

impl CodexSwitch {
    fn accepts(&self, id: &str, started: i64) -> bool {
        !self.pending
            && self.previous.as_deref() != Some(id)
            && self.fresh_since.is_none_or(|since| started >= since)
    }

    /// After /new Codex may still hold the conversation it left: that says
    /// nothing of the new one, which has no file before its first message.
    /// After /resume it may be the one picked again.
    fn left(&self, held: &Path) -> bool {
        let name = held.file_name().and_then(|n| n.to_str()).unwrap_or("");
        self.fresh_since.is_some() && self.previous.as_deref().is_some_and(|id| name.ends_with(&format!("-{id}.jsonl")))
    }

    // Only the current picker generation can corroborate an otherwise
    // ambiguous return to its previous writer. No timer or name is proof.
    fn accepts_writer(&self, id: &str, started: i64, status: Option<(u32, &str)>) -> bool {
        match status {
            None => self.accepts(id, started),
            Some((generation, shown)) => !self.pending && generation > 0
                && generation == self.generation && self.fresh_since.is_none()
                && shown == id && uuid::Uuid::parse_str(shown).is_ok_and(|u| u.to_string() == shown),
        }
    }
}

#[test]
fn codex_switch_rejects_the_stale_writer_even_after_a_long_wait() {
    let mut switch = CodexSwitch { generation: 1, previous: Some("older".into()), fresh_since: Some(100), pending: false };
    assert!(!switch.accepts("older", 200));
    assert!(!switch.accepts("unknown", 99));
    assert!(switch.accepts("new", 100));
    switch.fresh_since = None;
    assert!(!switch.accepts("older", 500));
    assert!(switch.accepts("different", 1));
}

#[test]
fn the_conversation_left_with_new_is_not_the_one_a_codex_is_in() {
    let held = Path::new("/s/2027/01/01/rollout-2027-01-01T00-00-00-older.jsonl");
    let mut switch = CodexSwitch { generation: 1, previous: Some("older".into()), fresh_since: Some(100), pending: false };
    assert!(switch.left(held), "after /new");
    assert!(!switch.left(Path::new("/s/2027/01/01/rollout-2027-01-01T00-01-00-new.jsonl")), "another one");
}

#[test]
fn the_conversation_left_with_resume_may_be_the_one_picked_again() {
    let held = Path::new("/s/2027/01/01/rollout-2027-01-01T00-00-00-older.jsonl");
    let switch = CodexSwitch { generation: 1, previous: Some("older".into()), fresh_since: None, pending: false };
    assert!(!switch.left(held));
    assert!(!CodexSwitch::default().left(held));
}

/// Where Codex says which file it writes, nobody else's is opened.
#[test]
fn codex_s_own_file_says_which_conversation_and_the_others_stay_closed() {
    let dir = tempfile::tempdir().unwrap();
    let (own, other) = (dir.path().join("own.jsonl"), dir.path().join("other.jsonl"));
    std::fs::write(&own, "").unwrap();
    std::fs::write(&other, "").unwrap();
    let real = |p: &Path| Some(Ok(Some(p.canonicalize().unwrap())));
    let closed = || -> bool { panic!("the others were opened") };
    assert!(!codex_elsewhere(real(&own), Some("a"), Some(&own), closed), "its own");
    assert!(codex_elsewhere(real(&other), Some("a"), Some(&own), closed), "after /new or /resume");
    assert!(codex_elsewhere(real(&other), None, None, closed), "one Plyloft didn't take as its own");
    assert!(!codex_elsewhere(Some(Ok(None)), None, None, closed), "not begun");
    // Another launcher, Windows, or no file held: as before.
    for held in [None, Some(Err(())), Some(Ok(None))] {
        for says in [true, false] {
            assert_eq!(codex_elsewhere(held.clone(), Some("a"), Some(&own), || says), says);
        }
    }
    assert!(codex_elsewhere(Some(Err(())), None, None, || true));
}

#[test]
fn same_codex_writer_needs_a_matching_status_after_resume_only() {
    let a = "0194074a-5000-7000-8000-0123456789ab";
    let b = "0194074a-5000-7000-8000-0123456789ac";
    let mut s = CodexSwitch { generation: 1, previous: Some(a.into()), fresh_since: Some(100), pending: false };
    assert!(!s.accepts_writer(a, 200, Some((1, a)))); // /new needs a new id
    s.generation = 2;
    s.fresh_since = None;
    assert!(!s.accepts_writer(a, 200, None));
    assert!(!s.accepts_writer(a, 200, Some((1, a))));
    assert!(!s.accepts_writer(a, 200, Some((2, b))));
    assert!(!s.accepts_writer(b, 200, Some((2, a))));
    assert!(!s.accepts_writer("invalid", 200, Some((2, "invalid"))));
    assert!(s.accepts_writer(a, 200, Some((2, a))));
    assert!(s.accepts_writer(b, 200, None));
    s.pending = true;
    assert!(!s.accepts_writer(a, 200, Some((2, a))));
}

/// Returns true once, on a committed transition. The caller also retires the
/// old Connect binding. A failed write must never return the old identity.
pub(crate) fn switch_codex(pty: &str, generation: u32, fresh_since: Option<i64>) -> Result<bool, String> {
    let mut guard = store().lock();
    let (path, old) = guard.live.get(pty).cloned().ok_or("Terminal ended")?;
    // Only record_start of an actual Codex PTY registers this state. Even
    // when the disk is unavailable, an invalidation can never target Claude.
    let Some(switch) = guard.switches.get_mut(pty) else {
        return if generation == 0 { Ok(false) } else { Err("No active Codex terminal".into()) };
    };
    if generation < switch.generation {
        return Err("Conversation changed".into());
    }
    if generation == switch.generation && !switch.pending {
        return Ok(false);
    }
    if generation > switch.generation {
        switch.generation = generation;
        switch.fresh_since = fresh_since;
        switch.pending = true;
    }
    // Revoke the old identity before disk I/O. A retry of the same
    // generation keeps the boundary supplied by the first invalidation.
    let fresh_since = switch.fresh_since;
    let mut previous = switch.previous.clone();
    let id = uuid::Uuid::new_v4().to_string();
    let mut live = guard.live_rows();
    live.remove(&old);
    live.insert(id.clone());
    let changed = update(&path, &live, |rows| {
        let Some(i) = rows.iter().position(|r| r.id == old && r.kind == SessionKind::Codex
            && r.pty_id.as_deref() == Some(pty) && r.ended_at.is_none()) else { return (false, false) };
        let row = &mut rows[i];
        let now = now_ms();
        let next = SessionRow {
            id: id.clone(), kind: SessionKind::Codex, cwd: row.cwd.clone(), pty_id: Some(pty.into()),
            started_at: now, ended_at: None, cli_session_id: None, account: None, moved_to: None, team_name: None, title: None,
            title_source: None, passed_name: None, awaiting_name: false, resumed_from: None,
            open_at_quit: None, paused: None, extra: Map::new(),
        };
        if row.cli_session_id.is_some() || row.title.is_some() {
            if row.cli_session_id.is_some() {
                previous.clone_from(&row.cli_session_id);
            }
            row.pty_id = None;
            row.ended_at = Some(now);
            row.open_at_quit = None;
            rows.push(next);
        } else {
            // Do not fill history with empty picker visits. A new row id
            // also invalidates a read that began just before this change.
            *row = next;
        }
        (true, true)
    })?;
    if !changed {
        return Err("No active Codex terminal".into());
    }
    guard.live.insert(pty.into(), (path, id));
    guard.switches.insert(pty.into(), CodexSwitch { generation, previous, fresh_since, pending: false });
    Ok(true)
}

fn store() -> &'static Mutex<Store> {
    static STORE: OnceLock<Mutex<Store>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(Store::default()))
}

impl Store {
    fn check_generation(&self, pty: &str, generation: u32) -> Result<(), String> {
        if self.switch_pending(pty) || self.switches.get(pty).map_or(0, |s| s.generation) != generation {
            return Err("Conversation changed".into());
        }
        Ok(())
    }

    fn switch_pending(&self, pty: &str) -> bool {
        self.switches.get(pty).is_some_and(|s| s.pending)
    }

    /// The rows a running tile is on.
    fn live_rows(&self) -> HashSet<String> {
        self.live.values().map(|(_, id)| id.clone()).collect()
    }
}

pub(crate) fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Apply `change` to the file at `path` and write it back, pruned, when it
/// changed something and this build may write it. Runs under the store's
/// lock (`store`), whose live rows `live` are.
fn update<T>(
    path: &Path,
    live: &HashSet<String>,
    change: impl FnOnce(&mut Vec<SessionRow>) -> (bool, T),
) -> Result<T, String> {
    let Loaded { mut file, writable, unreadable } = load(path);
    let (changed, out) = change(&mut file.sessions);
    if changed {
        if unreadable {
            // Kept for whoever wants to look; the record starts again.
            let aside = path.with_extension(format!("json.unreadable-{}", now_ms()));
            std::fs::rename(path, &aside)
                .map_err(|e| format!("terminal sessions: {} doesn't parse and couldn't be set aside: {e}", path.display()))?;
        } else if !writable {
            return Err(NEWER_FILE.into());
        }
        prune(&mut file.sessions, now_ms(), live);
        file.version = VERSION;
        crate::atomic::write_atomic_json(path, &file)?;
    }
    Ok(out)
}

/// A Claude or Codex tile started: its row, and its PTY linked to it until
/// it ends. Returns the row's id.
pub fn record_start(
    config_dir: &Path,
    workspace_id: &str,
    pty_id: &str,
    kind: SessionKind,
    cwd: &str,
    cli_session_id: Option<String>,
) -> Result<String, String> {
    record_start_on(config_dir, workspace_id, pty_id, kind, cwd, cli_session_id, None)
}

/// [`record_start`] of a tile on Claude account `account` (`None`: Main).
pub fn record_start_on(
    config_dir: &Path,
    workspace_id: &str,
    pty_id: &str,
    kind: SessionKind,
    cwd: &str,
    cli_session_id: Option<String>,
    account: Option<String>,
) -> Result<String, String> {
    let path = path_for(config_dir, workspace_id);
    let row = SessionRow {
        id: uuid::Uuid::new_v4().to_string(),
        pty_id: Some(pty_id.to_string()),
        kind,
        cwd: cwd.to_string(),
        cli_session_id,
        started_at: now_ms(),
        ended_at: None,
        title: None,
        title_source: None,
        resumed_from: None,
        passed_name: None,
        awaiting_name: false,
        open_at_quit: None,
        account,
        paused: None,
        moved_to: None,
        team_name: None,
        extra: Map::new(),
    };
    let id = row.id.clone();
    let mut guard = store().lock();
    // A start the quit didn't wait for (`PtyRegistry::stop_opening`): its
    // conversation stays on offer, as the quit left it.
    if guard.quit.contains(config_dir) {
        return Err(QUIT_RECORDED.into());
    }
    let mut live = guard.live_rows();
    live.insert(id.clone());
    update(&path, &live, |rows| {
        let mut row = row;
        // P4: a conversation the record already has (Resume…) — the row it
        // continues, and the name it had.
        if let Some(id) = row.cli_session_id.as_deref() {
            if let Some(before) = rows
                .iter()
                .filter(|r| r.kind == row.kind && r.cli_session_id.as_deref() == Some(id))
                .max_by_key(|r| r.started_at)
            {
                row.resumed_from = Some(before.id.clone());
                row.title = before.title.clone();
                row.title_source = before.title_source;
                row.team_name = before.team_name.clone();
                row.awaiting_name = before.awaiting_name
                    || (before.account != row.account && before.title_source == Some(TitleSource::User)
                        && before.passed_name.is_some() && before.passed_name == before.title);
            }
            // QoL 1.168 (D11): resumed, so no longer one to reopen.
            for r in rows.iter_mut().filter(|r| r.kind == row.kind && r.cli_session_id.as_deref() == Some(id)) {
                r.open_at_quit = None;
            }
        }
        rows.push(row);
        (true, ())
    })?;
    guard.live.insert(pty_id.to_string(), (path, id.clone()));
    if kind == SessionKind::Codex {
        guard.switches.insert(pty_id.to_string(), CodexSwitch::default());
    }
    // 1.181.0 (review S2-2): its Claude's session file is no older.
    spawned().lock().entry(pty_id.to_string()).or_insert_with(now_ms);
    Ok(id)
}

/// A tile's PTY ended (its exit thread): the row's end time. Nothing when
/// the PTY was not a recorded tile.
pub fn record_end(pty_id: &str) {
    entered().lock().remove(pty_id);
    spawned().lock().remove(pty_id);
    let mut guard = store().lock();
    let pending = guard.switches.remove(pty_id).is_some_and(|s| s.pending);
    let Some((path, row_id)) = guard.live.remove(pty_id) else { return };
    let at = now_ms();
    let live = guard.live_rows();
    if let Err(error) = update(&path, &live, |rows| match rows.iter_mut().find(|r| r.id == row_id) {
        Some(row) if row.ended_at.is_none() => {
            row.ended_at = Some(at);
            row.pty_id = None;
            if pending {
                row.open_at_quit = None;
            }
            (true, ())
        }
        _ => (false, ()),
    }) {
        log::warn!("terminal sessions: end not saved: {error}");
    }
}

// ── QoL 1.168 (block 4, D11): Reopen the sessions open at quit ──────────

/// `<config>/terminal_last_quit.json`: when Plyloft last quit through its
/// exit cleanup. Only rows marked at that quit are offered, so a workspace
/// not opened since an earlier quit doesn't offer what was open then.
pub const LAST_QUIT_FILE: &str = "terminal_last_quit.json";

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct LastQuit {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    quit_at: Option<i64>,
    /// Rank by session row UUID, for identified live rows at this quit only.
    /// An absent or unreadable hint leaves the original opening order.
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "crate::project_config::lenient_opt")]
    grid_v1: Option<HashMap<String, usize>>,
    #[serde(flatten)]
    extra: Map<String, Value>,
}

fn read_last_quit(config_dir: &Path) -> Option<LastQuit> {
    let bytes = std::fs::read(config_dir.join(LAST_QUIT_FILE)).ok()?;
    serde_json::from_slice(&bytes).ok()
}

/// When Plyloft last quit (`None`: never recorded, or unreadable).
#[cfg(test)]
pub fn last_quit(config_dir: &Path) -> Option<i64> {
    read_last_quit(config_dir)?.quit_at
}

/// How long the quit's last look at the running tiles' conversations may
/// take, all of them together ([`mark_quit`]).
pub const QUIT_LOOK_BUDGET: std::time::Duration = std::time::Duration::from_millis(300);

/// The PTYs of the tiles running now (for their process ids at quit).
pub fn live_ptys() -> Vec<String> {
    store().lock().live.keys().cloned().collect()
}

/// Plyloft is quitting (`run_exit_cleanup`, before any PTY is killed).
///
/// Challenger round 1: first one last look at each running tile's
/// conversation, as the title poll does (`refresh_title`): a Codex tile that
/// hasn't been matched to its session yet takes it (`codex_claim`), a Claude
/// tile follows a `/clear` it made since the last poll. That look runs on its
/// own thread and is waited for at most `budget` in all ([`QUIT_LOOK_BUDGET`]):
/// the quit never waits longer, and a tile not looked at in time is marked
/// as it is. `pids` are the tiles' process ids (Claude's `/clear` follow).
pub fn mark_quit_looking(
    config_dir: &Path,
    homes: CliHomes,
    pids: HashMap<String, u32>,
    budget: std::time::Duration,
) -> usize {
    let ptys = live_ptys();
    // In production the account root is process-wide. The synthetic root
    // is thread-local, so this short-lived lookup must inherit it explicitly.
    #[cfg(test)]
    let test_root = crate::ai_accounts::test_root::get();
    mark_quit_after(
        config_dir,
        move || {
            #[cfg(test)]
            crate::ai_accounts::test_root::set(test_root);
            for pty in ptys {
                let _ = refresh_title(&pty, pids.get(&pty).copied(), &homes);
            }
        },
        budget,
    )
}

/// [`mark_quit`] after `look` has run, or after `budget`, whichever is
/// first (`look` may go on past it; nothing it writes after the mark lands:
/// the live links are gone).
pub fn mark_quit_after(config_dir: &Path, look: impl FnOnce() + Send + 'static, budget: std::time::Duration) -> usize {
    let (tx, rx) = std::sync::mpsc::channel::<()>();
    let spawned = std::thread::Builder::new().name("quit-session-look".into()).spawn(move || {
        look();
        let _ = tx.send(());
    });
    if spawned.is_ok() {
        let _ = rx.recv_timeout(budget);
    }
    mark_quit(config_dir)
}

/// Every running tile's row ends now, and one with a conversation is marked
/// as open at this quit; then the quit's time is written. A tile's exit that
/// follows finds its row ended and writes nothing. Returns how many rows
/// were marked. Never blocks the quit on an error (logged).
pub fn mark_quit(config_dir: &Path) -> usize {
    let mut guard = store().lock();
    let at = now_ms();
    let mut by_path: HashMap<PathBuf, Vec<String>> = HashMap::new();
    for (path, row_id) in guard.live.values() {
        by_path.entry(path.clone()).or_default().push(row_id.clone());
    }
    let live = guard.live_rows();
    let pending_rows: HashSet<_> = guard.live.iter()
        .filter(|(pty, _)| guard.switch_pending(pty))
        .map(|(_, (path, row))| (path, row))
        .collect();
    let before = read_last_quit(config_dir);
    let mut marked = 0usize;
    let mut grid = HashMap::new();
    let projects = config_dir.join("projects");
    for (path, ids) in by_path {
        let order = guard
            .grid_orders
            .get(&path)
            .filter(|_| path.parent().and_then(Path::parent) == Some(projects.as_path()));
        let mut ranks = HashMap::new();
        let done = update(&path, &live, |rows| {
            let mut changed = false;
            let mut n = 0usize;
            for row in rows.iter_mut().filter(|r| ids.contains(&r.id) && r.ended_at.is_none()) {
                row.ended_at = Some(at);
                // A named or used Codex terminal without an id needs a choice.
                // Keep untouched blank terminals out of the offer.
                let used_codex = row.kind == SessionKind::Codex &&
                    (row.title.is_some() || row.pty_id.as_deref().and_then(last_enter).is_some());
                if pending_rows.contains(&(&path, &row.id)) {
                    // The prior conversation remains in history, but the
                    // unresolved screen transition took the tile away from it.
                    row.open_at_quit = None;
                } else if row.cli_session_id.is_some() || used_codex {
                    row.open_at_quit = Some(at);
                    row.paused = Some(true);
                    n += 1;
                    // Position belongs to the row. It grants no identity, even
                    // when the member has to pick a conversation from history.
                    if crate::pty_tile_id::valid_tile_id(&row.id).is_ok() {
                        // Resolve the hint at quit: a tile can have moved to
                        // a new conversation and row since the last reorder.
                        let rank = order.and_then(|order| {
                            let pty = row.pty_id.as_ref()?;
                            guard.live.get(pty).filter(|(file, id)| file == &path && id == &row.id)?;
                            order.ptys.iter().position(|id| id == pty)
                        });
                        if let Some(rank) = rank {
                            ranks.insert(row.id.clone(), rank);
                        }
                    }
                }
                row.pty_id = None;
                changed = true;
            }
            (changed, n)
        });
        match done {
            Ok(n) => {
                marked += n;
                grid.extend(ranks);
            }
            Err(error) => log::warn!("terminal sessions: quit not saved for {}: {error}", path.display()),
        }
    }
    paused::keep(config_dir, before.as_ref().and_then(|b| b.quit_at), &live);
    if let Some(before) = before {
        carry_offered(config_dir, &before, at, &live, &mut grid);
    }
    // Nothing of this launch is updated from here on.
    guard.quit.insert(config_dir.to_path_buf());
    guard.live.clear();
    guard.switches.clear();
    guard.grid_orders.clear();
    let stamp = LastQuit { quit_at: Some(at), grid_v1: (!grid.is_empty()).then_some(grid), extra: Map::new() };
    if let Err(error) = crate::atomic::write_atomic_json(&config_dir.join(LAST_QUIT_FILE), &stamp) {
        log::warn!("terminal sessions: quit time not saved: {error}");
    }
    marked
}

/// The project is archived: its running tiles' rows end as paused, as a quit
/// writes them, so that their exits write nothing and the chats are there when
/// it is back. `look` and `budget` as for [`mark_quit_after`]. How many.
pub(crate) fn put_down(config_dir: &Path, workspace_id: &str, pids: HashMap<String, u32>, homes: CliHomes) -> Result<usize, String> {
    let path = path_for(config_dir, workspace_id);
    let ptys: Vec<String> = store().lock().live.iter().filter(|(_, (file, _))| *file == path).map(|(pty, _)| pty.clone()).collect();
    if ptys.is_empty() {
        return Ok(0);
    }
    let (tx, rx) = std::sync::mpsc::channel::<()>();
    let look = ptys.clone();
    let spawned = std::thread::Builder::new().name("archive-session-look".into()).spawn(move || {
        for pty in look {
            let _ = refresh_title(&pty, pids.get(&pty).copied(), &homes);
        }
        let _ = tx.send(());
    });
    if spawned.is_ok() {
        let _ = rx.recv_timeout(QUIT_LOOK_BUDGET);
    }
    let mut guard = store().lock();
    let its: HashMap<String, String> = ptys.iter().filter_map(|pty| Some((guard.live.get(pty)?.1.clone(), pty.clone()))).collect();
    let live = guard.live_rows();
    let at = now_ms();
    let paused = update(&path, &live, |rows| {
        let mut n = 0;
        for row in rows.iter_mut().filter(|r| its.contains_key(&r.id) && r.ended_at.is_none()) {
            row.ended_at = Some(at);
            let used_codex = row.kind == SessionKind::Codex && (row.title.is_some() || row.pty_id.as_deref().and_then(last_enter).is_some());
            if !guard.switch_pending(&its[&row.id]) && (row.cli_session_id.is_some() || used_codex) {
                row.paused = Some(true);
                n += 1;
            }
            row.pty_id = None;
        }
        (true, n)
    })?;
    for pty in its.values() {
        guard.live.remove(pty);
        guard.switches.remove(pty);
    }
    Ok(paused)
}

/// An offer nobody answered is carried over a quit this long after the
/// session itself ended, so it doesn't come back for ever.
pub const CARRY_DAYS: i64 = 7;
/// And at most this many of a project, the latest ones.
pub const CARRY_MAX: usize = 30;

/// 1.186.0: what the last quit offered and nobody reopened or put away is
/// offered after this one too: quitting half way through "Reopen all" lost
/// the rest. A session resumed since, or put away, holds no mark any more.
/// They come after the ones open now, in the order they had.
fn carry_offered(config_dir: &Path, before: &LastQuit, at: i64, live: &HashSet<String>, grid: &mut HashMap<String, usize>) {
    let Some(quit_at) = before.quit_at else { return };
    let Ok(projects) = std::fs::read_dir(config_dir.join("projects")) else { return };
    let was = |id: &str| before.grid_v1.as_ref().and_then(|g| g.get(id)).copied().unwrap_or(MAX_ROWS);
    for path in projects.flatten().map(|p| p.path().join(FILE_NAME)).filter(|p| p.is_file()) {
        let offered = |r: &SessionRow| r.open_at_quit == Some(quit_at);
        if !load(&path).file.sessions.iter().any(offered) {
            continue;
        }
        let done = update(&path, live, |rows| {
            let mut keep: Vec<(usize, i64, String)> = rows
                .iter()
                .filter(|r| offered(r) && r.ended_at.is_some_and(|e| at - e <= CARRY_DAYS * DAY_MS))
                .map(|r| (was(&r.id), r.started_at, r.id.clone()))
                .collect();
            keep.sort_by_key(|(_, started, _)| std::cmp::Reverse(*started));
            keep.truncate(CARRY_MAX);
            keep.sort();
            let first = rows.iter().filter_map(|r| grid.get(&r.id)).max().map_or(0, |last| last + 1);
            let ids: HashSet<&String> = keep.iter().map(|(_, _, id)| id).collect();
            for row in rows.iter_mut().filter(|r| ids.contains(&r.id)) {
                row.open_at_quit = Some(at);
            }
            let ranks: Vec<(String, usize)> = keep
                .iter()
                .enumerate()
                .map(|(i, (_, _, id))| (id.clone(), first + i))
                .filter(|(id, rank)| *rank < MAX_ROWS && crate::pty_tile_id::valid_tile_id(id).is_ok())
                .collect();
            (!keep.is_empty(), ranks)
        });
        match done {
            Ok(ranks) => grid.extend(ranks),
            Err(error) => log::warn!("terminal sessions: an offer not carried over for {}: {error}", path.display()),
        }
    }
}

/// The workspace's sessions that were open when Plyloft last quit and can be
/// offered again, in saved grid order when known, then opening order. A
/// Codex row without an id is a hint for manual selection only. Never
/// collapse multiple such hints.
pub fn reopen_offer(config_dir: &Path, workspace_id: &str) -> Vec<ListedSession> {
    let Some(stamp) = read_last_quit(config_dir) else { return Vec::new() };
    let Some(quit_at) = stamp.quit_at else { return Vec::new() };
    let mut seen: HashSet<String> = HashSet::new();
    let mut out: Vec<ListedSession> = list(config_dir, workspace_id)
        .into_iter()
        .filter(|s| !s.live && s.row.open_at_quit == Some(quit_at)
            && (s.row.cli_session_id.is_some() || s.row.kind == SessionKind::Codex))
        .collect();
    out.sort_by_key(|s| s.row.started_at);
    out.retain(|s| s.row.cli_session_id.as_ref().is_none_or(|id| seen.insert(format!("{:?}:{id}", s.row.kind))));
    // Deduplication above always keeps the same row of a conversation.
    // Ranks from different workspaces can repeat; within this offer they
    // must be unique. Leave opening order in place if the hint is malformed.
    if let Some(grid) = stamp.grid_v1.filter(|grid| {
        grid.len() <= MAX_GRID_WORKSPACES * MAX_ROWS
            && grid.iter().all(|(id, rank)| *rank < MAX_ROWS && crate::pty_tile_id::valid_tile_id(id).is_ok())
    }) {
        let rank_of = |s: &ListedSession| grid.get(&s.row.id).copied();
        let mut ranks = HashSet::new();
        if out.iter().filter_map(rank_of).all(|rank| ranks.insert(rank)) {
            out.sort_by_key(|s| rank_of(s).unwrap_or(MAX_ROWS));
        }
    }
    out
}

/// 1.174.0 walk G3 Windows: [`reopen_offer`], less the sessions with no
/// conversation to come back to — a Claude tile nobody wrote in leaves no
/// transcript, so `claude --resume` has nothing to open. Only a transcript
/// holding a message the member typed (or a name they gave) is offered
/// for direct resume. Unmatched Codex hints are passed through separately.
///
/// 1.180.0 (E3, D1): each row says the account it resumes on
/// (`resume_account`, the one its conversation last ran on, from every
/// workspace's record), and its transcript is looked for there.
pub fn reopen_offer_resumable(config_dir: &Path, workspace_id: &str, homes: &CliHomes) -> Vec<ListedSession> {
    let offer = reopen_offer(config_dir, workspace_id);
    if offer.is_empty() {
        return offer;
    }
    let rows = every_record(config_dir);
    let all = homes.claude_all();
    offer
        .into_iter()
        .filter(|s| !s.row.cli_session_id.as_deref().is_some_and(|id| crate::orchestrator::closed(config_dir, id)))
        .filter_map(|s| resumable(s, &rows, &all, homes))
        .collect()
}

/// `s` with the account it resumes on, or `None` with no conversation to
/// come back to. `rows`: every workspace's; `all`: every Claude folder.
fn resumable(mut s: ListedSession, rows: &[SessionRow], all: &[(Option<String>, PathBuf)], homes: &CliHomes) -> Option<ListedSession> {
    // A missing id is a recovery hint only. The client must use Resume.
    let Some(id) = s.row.cli_session_id.clone() else { return Some(s) };
    let cwd = PathBuf::from(&s.row.cwd);
    let on = match s.row.kind {
        SessionKind::Claude => resume_account_in(rows, homes, all, &cwd, &id),
        SessionKind::Codex => ResumeOn { account: None, last_ran_on: true },
    };
    if !has_conversation(homes, s.row.kind, on.account.as_deref(), &cwd, &id) {
        return None;
    }
    s.resume_account = Some(on.account);
    s.resume_last_ran_on = Some(on.last_ran_on);
    Some(s)
}

/// Whether conversation `id` from `cwd` has anything to resume: its
/// transcript is there and holds a message the member typed or a name.
fn has_conversation(homes: &CliHomes, kind: SessionKind, account: Option<&str>, cwd: &Path, id: &str) -> bool {
    let Some(path) = transcript_from(homes, kind, account, cwd, id) else { return false };
    let found = match kind {
        SessionKind::Claude => crate::session_titles::read_claude(&path),
        SessionKind::Codex => {
            let index = homes.codex.as_deref().map(|c| c.join("session_index.jsonl")).filter(|p| p.is_file());
            crate::session_titles::read_codex(&path, index.as_deref(), id)
        }
    };
    // 1.181.0: a copy that goes on with an earlier conversation (Continue on)
    // holds that conversation, even before a new message.
    found.first_message.is_some() || found.renamed.is_some() || found.continued
}

/// The offer was taken or put away: no row of the workspace is offered
/// again. Returns whether the file changed.
pub fn reopen_dismiss(config_dir: &Path, workspace_id: &str) -> Result<bool, String> {
    reopen_dismiss_rows(config_dir, workspace_id, None)
}

/// [`reopen_dismiss`], of these rows alone when given: the ones whose folder
/// or conversation is gone, while the others stay on offer.
pub fn reopen_dismiss_rows(config_dir: &Path, workspace_id: &str, only: Option<&[String]>) -> Result<bool, String> {
    let path = path_for(config_dir, workspace_id);
    let guard = store().lock();
    if guard.quit.contains(config_dir) {
        return Ok(false);
    }
    let quit_at = read_last_quit(config_dir).and_then(|q| q.quit_at);
    update(&path, &guard.live_rows(), |rows| {
        let mut changed = false;
        let asked = |r: &SessionRow| only.is_none_or(|ids| ids.contains(&r.id));
        for row in rows.iter_mut().filter(|r| r.open_at_quit.is_some() && asked(r)) {
            // Marked by a Plyloft from before `paused`: only the offer goes.
            if row.paused.is_none() && row.open_at_quit == quit_at {
                row.paused = Some(true);
            }
            row.open_at_quit = None;
            changed = true;
        }
        (changed, changed)
    })
}

/// A row as a list shows it: `live` while its tile runs in this launch.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ListedSession {
    #[serde(flatten)]
    pub row: SessionRow,
    pub live: bool,
    /// 1.180.0 (E3, D1): the Claude account a resume of its conversation
    /// runs on — the one that conversation last ran on ([`resume_account_in`]),
    /// which can differ from the row's own `account`. Filled by History and
    /// Reopen only (`None`: not looked up); `Some(None)` is Main and goes out
    /// as `null`. Response only, never stored.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resume_account: Option<Option<String>>,
    /// 1.180.0 (E3): `resume_account` is truly the account its conversation
    /// last ran on ([`ResumeOn::last_ran_on`]): only then does the window
    /// say so (S22). False for Q3's Main and for a fallback folder. Filled
    /// with `resume_account`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resume_last_ran_on: Option<bool>,
}

/// A workspace's rows of the window, newest first.
pub fn list(config_dir: &Path, workspace_id: &str) -> Vec<ListedSession> {
    let path = path_for(config_dir, workspace_id);
    let guard = store().lock();
    let mut rows = load(&path).file.sessions;
    prune(&mut rows, now_ms(), &guard.live_rows());
    rows.sort_by(|a, b| b.started_at.cmp(&a.started_at));
    rows.into_iter()
        .map(|row| {
            let live = row
                .pty_id
                .as_ref()
                .is_some_and(|pty| guard.live.get(pty).is_some_and(|(_, id)| id == &row.id));
            ListedSession { row, live, resume_account: None, resume_last_ran_on: None }
        })
        .collect()
}

/// What a tile shows: its row, its title and where the title came from.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TileTitle {
    pub row_id: String,
    pub title: Option<String>,
    pub title_source: Option<TitleSource>,
    /// The CLI conversation the tile is in now (a restart resumes it).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cli_session_id: Option<String>,
    /// This look followed the tile to another conversation (`/clear`,
    /// `/resume` inside the CLI).
    #[serde(default)]
    pub followed: bool,
    /// That conversation has a name of its own — a `/rename` inside the CLI
    /// that Plyloft didn't pass — not just its first words or the CLI's own
    /// title (a fresh one after `/clear` never has).
    #[serde(default)]
    pub conversation_named: bool,
    /// 1.181.0: that conversation goes on with the one before (Claude's copy
    /// of it, Continue on): the tile kept its title. Response only.
    #[serde(default)]
    pub continued: bool,
    /// 1.179.0: the Claude account the tile runs on (`None`: Main), for its
    /// header ("Claude · Work").
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
    /// [`SessionRow::team_name`].
    #[serde(skip_serializing_if = "Option::is_none")]
    pub team_name: Option<String>,
}

impl TileTitle {
    fn of(row: &SessionRow) -> Self {
        TileTitle {
            row_id: row.id.clone(),
            title: row.title.clone(),
            title_source: row.title_source,
            cli_session_id: row.cli_session_id.clone(),
            followed: false,
            conversation_named: false,
            continued: false,
            account: row.account.clone(),
            team_name: row.team_name.clone(),
        }
    }
}

/// Where the CLIs keep their files, so tests can point elsewhere.
#[derive(Debug, Clone)]
pub struct CliHomes {
    /// Main's Claude Code config dir (`~/.claude`, or `CLAUDE_CONFIG_DIR`).
    /// 1.179.0: a row on another Claude account reads that account's own
    /// folder instead ([`Self::claude_for`]).
    pub claude: Option<PathBuf>,
    /// Codex's home (`~/.codex`).
    pub codex: Option<PathBuf>,
}

impl CliHomes {
    pub fn real() -> Self {
        CliHomes { claude: crate::ai_accounts::claude_dir(None), codex: Some(crate::codex_home::real_codex_home()) }
    }

    /// 1.179.0: the Claude folder of a row recorded on `account`: Main's
    /// (`claude`), or the account's own while it is there — `None` once the
    /// account was removed, so nothing of it is looked for elsewhere.
    pub fn claude_for(&self, account: Option<&str>) -> Option<PathBuf> {
        match account {
            None => self.claude.clone(),
            Some(_) => crate::ai_accounts::recorded_claude_dir(account),
        }
    }

    /// 1.179.0: every Claude folder a list of all conversations covers:
    /// Main's first, then each account's (`ai_accounts::account_dirs`).
    pub fn claude_all(&self) -> Vec<(Option<String>, PathBuf)> {
        let mut all: Vec<(Option<String>, PathBuf)> = self.claude.clone().map(|main| (None, main)).into_iter().collect();
        all.extend(crate::ai_accounts::account_dirs());
        all
    }
}

/// The Claude conversation a live Claude process is in now, from Claude
/// Code's own per-process file (`sessions/<pid>.json`, undocumented: only a
/// hint — absent or unreadable means "unchanged"), in the folder of the
/// account the tile runs on.
///
/// 1.181.0: `pid` is the PTY's own child; when Claude runs as a process under
/// it (a launcher on Windows, a relaunch), the file is that process's
/// ([`resolve_claude_pid`], the tile's folder `cwd`).
pub(crate) fn claude_current_session(homes: &CliHomes, account: Option<&str>, pid: Option<u32>, cwd: &Path, since: Option<i64>) -> Option<String> {
    let sessions = homes.claude_for(account)?.join("sessions");
    let root = pid?;
    // Only a file that is this tile's Claude's (review S2-2: never a stale
    // one whose pid was reused).
    let pid = claude_session_pid_with(&sessions, root, cwd, since, || crate::pty::tile_pids_of(root))?;
    let v = session_file(&sessions, pid)?;
    v.get("sessionId").and_then(Value::as_str).map(str::to_string)
}

/// 1.181.0 (review S2-2): how long before the tile's spawn a Claude may
/// say it started (its `startedAt`, ms) and still be the tile's: the spawn
/// is noted a moment after the process exists.
pub(crate) const SESSION_FILE_SLACK_MS: i64 = 2_000;

/// `sessions/<pid>.json`, parsed.
fn session_file(sessions: &Path, pid: u32) -> Option<Value> {
    serde_json::from_slice(&std::fs::read(sessions.join(format!("{pid}.json"))).ok()?).ok()
}

/// Claude's `startedAt` (ms since the epoch) in a session file.
fn started_at(v: &Value) -> Option<i64> {
    v.get("startedAt").and_then(Value::as_i64)
}

/// The PTY child's own file counts unless it says it started before the
/// tile was spawned (`since`): then it is a file left by an earlier process
/// with the same pid. A file with no `startedAt`, or no `since` known,
/// counts, as before.
fn root_file_fresh(v: &Value, since: Option<i64>) -> bool {
    match (started_at(v), since) {
        (Some(at), Some(since)) => at >= since - SESSION_FILE_SLACK_MS,
        _ => true,
    }
}

/// 1.181.0 (Windows walk): the pid whose `sessions/<pid>.json` Claude keeps
/// for a tile whose PTY child is `root`, among `members` (the tile's own
/// processes: `pty::tile_pids_of`), the tile spawned at `since` (ms):
/// - `root` when its own file is there and isn't older than the tile (as
///   before; a file with no `startedAt` counts);
/// - else the one member, other than `root`, whose file names that same
///   pid, ran in the tile's folder `cwd`, says it started no earlier than
///   the tile (review S2-2: `startedAt` and `since` both needed — a stale
///   file whose pid Windows gave to another process never counts), and
///   whose process is alive;
/// - none, or several (a `claude` started inside Claude's own shell): `None`.
///   Never a pid outside `members`;
/// - `None` too while `root`'s file is there and can't be read (Claude is
///   writing it, Windows holds it): the one under it could be a script's
///   `claude -p` in the same folder.
///
/// Claude's own files: read, never written.
pub(crate) fn claude_session_pid(sessions: &Path, root: u32, members: &[u32], cwd: &Path, since: Option<i64>) -> Option<u32> {
    claude_session_pid_with(sessions, root, cwd, since, || members.to_vec())
}

/// [`claude_session_pid`], `members` asked for only when `root` has no
/// file of its own that counts.
fn claude_session_pid_with(
    sessions: &Path,
    root: u32,
    cwd: &Path,
    since: Option<i64>,
    members: impl FnOnce() -> Vec<u32>,
) -> Option<u32> {
    match std::fs::read(sessions.join(format!("{root}.json"))) {
        Ok(file) => {
            if root_file_fresh(&serde_json::from_slice(&file).ok()?, since) {
                return Some(root);
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return None,
    }
    let since = since?;
    let want = crate::codex_sessions::normalized(cwd);
    let mut found = members().into_iter().filter(|&p| p != root).filter(|&p| {
        let Some(v) = session_file(sessions, p) else { return false };
        v.get("pid").and_then(Value::as_u64) == Some(u64::from(p))
            && started_at(&v).is_some_and(|at| at >= since - SESSION_FILE_SLACK_MS)
            && v.get("cwd").and_then(Value::as_str).is_some_and(|c| crate::codex_sessions::normalized(Path::new(c)) == want)
            && pid_alive(p)
    });
    let one = found.next()?;
    found.next().is_none().then_some(one)
}

/// [`claude_session_pid`], or `root` when it says nothing (the pid a press
/// leaves out of its counts, the one an end waits on). `members` is only
/// asked for when `root` has no file of its own that counts.
pub(crate) fn resolve_claude_pid(
    sessions: &Path,
    root: u32,
    cwd: &Path,
    since: Option<i64>,
    members: impl FnOnce() -> Vec<u32>,
) -> u32 {
    claude_session_pid_with(sessions, root, cwd, since, members).unwrap_or(root)
}

/// 1.181.0 (review S2-2): when each recorded tile's PTY was spawned (ms; in
/// memory only, gone with the PTY).
fn spawned() -> &'static Mutex<HashMap<String, i64>> {
    static SPAWNED: OnceLock<Mutex<HashMap<String, i64>>> = OnceLock::new();
    SPAWNED.get_or_init(|| Mutex::new(HashMap::new()))
}

/// When PTY `pty_id`'s tile was spawned, if it is a recorded tile.
pub(crate) fn spawned_at(pty_id: &str) -> Option<i64> {
    spawned().lock().get(pty_id).copied()
}

/// What the CLI's files say about a conversation (a Claude one in the
/// folder of the account it ran on).
fn read_title(homes: &CliHomes, kind: SessionKind, account: Option<&str>, id: &str) -> Option<crate::session_titles::Found> {
    let found = match kind {
        SessionKind::Claude => homes
            .claude_for(account)
            .and_then(|dir| crate::claude_session::find_transcript(&dir, id))
            .map(|t| crate::session_titles::read_claude(&t)),
        SessionKind::Codex => homes.codex.as_ref().and_then(|home| {
            let rollout = crate::codex_sessions::rollout_for(&home.join("sessions"), id)?;
            let index = home.join("session_index.jsonl");
            Some(crate::session_titles::read_codex(&rollout, index.is_file().then_some(index.as_path()), id))
        }),
    };
    found
}

/// Challenger round 1 (owner's rule): the Codex session a tile with none
/// yet may take — only when no other tile could own it. Codex picks its id
/// itself and writes its rollout at its first turn, and a session starts
/// no earlier than its tile, so a rollout started before every waiting
/// tile is never one of theirs (a `codex` run elsewhere in that folder),
/// and one started before the next waiting tile in that folder can only be
/// the earliest one's. Several such: ambiguous, the tile waits.
fn codex_claim(homes: &CliHomes, rows: &[SessionRow], row: &SessionRow, live: &HashSet<String>) -> Option<String> {
    let root = homes.codex.as_ref()?.join("sessions");
    let folder = crate::codex_sessions::normalized(Path::new(&row.cwd));
    let mut waiting: Vec<&SessionRow> = rows
        .iter()
        .filter(|r| {
            r.kind == SessionKind::Codex
                && r.cli_session_id.is_none()
                && r.ended_at.is_none()
                && live.contains(&r.id)
                && crate::codex_sessions::normalized(Path::new(&r.cwd)) == folder
        })
        .collect();
    waiting.sort_by_key(|r| r.started_at);
    if waiting.first().map(|r| r.id.as_str()) != Some(row.id.as_str()) {
        // A later tile: an earlier one may own anything this one could.
        return None;
    }
    let until = waiting.get(1).map(|r| r.started_at).unwrap_or(i64::MAX);
    let claimed: HashSet<&str> = rows.iter().filter_map(|r| r.cli_session_id.as_deref()).collect();
    let begun: Vec<(i64, String, PathBuf)> = crate::codex_sessions::rollouts_for_folder(&root, Path::new(&row.cwd), Some(row.started_at))
        .into_iter()
        .filter(|(started, id, _)| *started >= row.started_at && *started < until && !claimed.contains(id.as_str()))
        .collect();
    // Review round 2 (R2-M1): Plyloft's own Codex card intake runs in the
    // project folder too; it is never a tile's. Card 3.2a: known by its mark;
    // while one of Plyloft's own isn't matched yet, nothing that began as it
    // ran is taken.
    crate::codex_started::look(root.parent()?);
    let mut mine: Vec<String> = Vec::new();
    for (started, id, path) in begun {
        match whose(&path) {
            Whose::Plyloft => {}
            Whose::Other if !unmatched_in(&folder, started, started) => mine.push(id),
            _ => return None,
        }
    }
    match mine.len() {
        0 => {}
        1 => return mine.into_iter().next(),
        _ => return None,
    }
    // 1.179.0 Windows walk (step 14): the tile's first action was Codex's own
    // `/resume` of an older session, so no session began after it. An older
    // session of its folder that got new lines after a look since the tile
    // started (`codex_appended_since`: the length, not the file's time, which
    // stays put on Windows) is the one it resumed only when:
    //  - this tile's own PTY took an Enter after it started and no later than
    //    the look that saw the growth (a `codex` outside Plyloft or a card's
    //    Builder writing there never gives this tile an Enter);
    //  - no other Codex tile runs in that folder, in any workspace (two
    //    waiting tiles can't be told apart, and a running tile that resumed
    //    that session itself holds only its own first id);
    //  - no running tile holds it, and no tile that held it ended after the
    //    look before the growth (its own last lines);
    //  - it is the only such session.
    // A tile that held it and closed before that doesn't stop it. Every
    // rollout is stat'ed (the lengths stay current); only the grown ones are
    // opened.
    if waiting.len() != 1 {
        return None;
    }
    let paths = crate::codex_sessions::rollout_paths(&root);
    // Forget the lengths of this folder's rollouts that are gone.
    let here: HashSet<&PathBuf> = paths.iter().collect();
    codex_seen().lock().retain(|p, _| !p.starts_with(&root) || here.contains(p));
    let grown: Vec<(PathBuf, (i64, i64))> = paths
        .iter()
        .filter_map(|path| codex_appended_since(path, row.started_at).map(|window| (path.clone(), window)))
        .collect();
    if grown.is_empty() {
        return None;
    }
    let enter_at = row.pty_id.as_deref().and_then(last_enter);
    let cwd = Path::new(&row.cwd);
    if other_live_codex_in(&folder, &row.id) {
        return None;
    }
    let held = live_cli_ids();
    let ended = ended_codex_claims(rows);
    let mut resumed = grown.into_iter().filter_map(|(path, (after, by))| {
        if !enter_at.is_some_and(|at| at >= row.started_at && at <= by) {
            return None;
        }
        let (id, started) = crate::codex_sessions::session_of(&path, cwd)?;
        if ended.get(&id).is_some_and(|&end| end >= after) {
            return None;
        }
        (started < row.started_at && !held.contains(&id) && whose(&path) == Whose::Other && !unmatched_in(&folder, after, by)).then_some(id)
    });
    let first = resumed.next()?;
    resumed.next().is_none().then_some(first)
}

/// 1.179.0: what the looks saw of one Codex rollout (in memory only).
#[derive(Clone, Copy)]
struct Seen {
    /// Its length at the latest look.
    len: u64,
    /// When that look was.
    looked: i64,
    /// The time of its last complete line at this length; `None`: not read.
    last: Option<Option<i64>>,
    /// The latest look that saw it shorter: it grew after that time.
    grew_after: Option<i64>,
    /// The look that first saw that growth: it grew no later than this.
    grew_seen: Option<i64>,
}

fn codex_seen() -> &'static Mutex<HashMap<PathBuf, Seen>> {
    static SEEN: OnceLock<Mutex<HashMap<PathBuf, Seen>>> = OnceLock::new();
    SEEN.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Stats a rollout and notes its length: its mtime (unix ms) and what the
/// looks have seen of it now. `None` when it can't be read.
fn codex_look(path: &Path) -> Option<(Option<i64>, Seen)> {
    let meta = std::fs::metadata(path).ok()?;
    let modified = meta
        .modified()
        .ok()
        .and_then(|at| at.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64);
    let len = meta.len();
    let now = now_ms();
    let mut map = codex_seen().lock();
    let seen = match map.get(path).copied() {
        Some(s) if s.len == len => Seen { looked: now, ..s },
        Some(s) => Seen { len, looked: now, last: None, grew_after: Some(s.looked), grew_seen: Some(now) },
        None => Seen { len, looked: now, last: None, grew_after: None, grew_seen: None },
    };
    map.insert(path.to_path_buf(), seen);
    Some((modified, seen))
}

/// 1.179.0: whether a Codex rollout was written at or after `since` (unix
/// ms). Its mtime says so where it follows the writes (macOS), and nothing of
/// it is read there. On Windows it
/// can stay at the file's creation while Codex appends (measured), so a
/// rollout that grew between two looks is dated by its last complete line
/// instead (`codex_sessions::last_line_at`: its tail only, read once per
/// length). One first seen with an older mtime isn't read: nothing says it
/// grew. Each look stats every rollout, which keeps the lengths current.
fn codex_written_since(path: &Path, since: i64) -> bool {
    let Some((modified, seen)) = codex_look(path) else { return false };
    if modified.is_some_and(|m| m >= since) {
        return true;
    }
    if file_time_follows() {
        return modified.is_none();
    }
    if seen.grew_after.is_none() {
        return false;
    }
    let last = match seen.last {
        Some(last) => last,
        None => {
            let last = crate::codex_sessions::last_line_at(path);
            if let Some(s) = codex_seen().lock().get_mut(path) {
                if s.len == seen.len {
                    s.last = Some(last);
                }
            }
            last
        }
    };
    last.is_some_and(|at| at >= since)
}

/// 1.179.0: a Codex rollout a look at or after `since` saw, that has grown
/// since: lines were appended to a file that was already there, after
/// `since`. Its growth window: after the first time, no later than the
/// second. `None` for a file first seen already written (a session begun
/// elsewhere before the tile and written meanwhile can't be told from one
/// the tile resumed by its file alone).
fn codex_appended_since(path: &Path, since: i64) -> Option<(i64, i64)> {
    let (_, seen) = codex_look(path)?;
    match (seen.grew_after, seen.grew_seen) {
        (Some(after), Some(by)) if after >= since => Some((after, by)),
        _ => None,
    }
}

/// 1.179.0 (review of the resume fallback): when each PTY last took an
/// Enter (in memory only; gone when the PTY ends).
fn entered() -> &'static Mutex<HashMap<String, i64>> {
    static ENTERED: OnceLock<Mutex<HashMap<String, i64>>> = OnceLock::new();
    ENTERED.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Bytes written to PTY `pty_id` (`PtyRegistry::write`: the member's keys,
/// Plyloft's own writes): an Enter, a carriage return outside a bracketed
/// paste, is noted with its time. A Codex tile only submits a `/resume`
/// or a turn with one.
pub fn note_input(pty_id: &str, data: &[u8]) {
    if data.contains(&b'\r') && !data.windows(6).any(|w| w == b"\x1b[200~") {
        entered().lock().insert(pty_id.to_string(), now_ms());
    }
}

/// The folder of the project whose record PTY `pty_id` is in.
pub(crate) fn project_dir_of(pty_id: &str) -> Option<PathBuf> {
    store().lock().live.get(pty_id).and_then(|(path, _)| path.parent().map(Path::to_path_buf))
}

/// When PTY `pty_id` last took an Enter.
fn last_enter(pty_id: &str) -> Option<i64> {
    entered().lock().get(pty_id).copied()
}

/// A running Codex tile other than row `row_id`, in any workspace, whose
/// folder is `folder` (normalized).
fn other_live_codex_in(folder: &Path, row_id: &str) -> bool {
    let live: Vec<(PathBuf, String)> = store().lock().live.values().cloned().collect();
    let mut files: HashMap<PathBuf, Vec<SessionRow>> = HashMap::new();
    live.into_iter().any(|(path, id)| {
        if id == row_id {
            return false;
        }
        let rows = files.entry(path.clone()).or_insert_with(|| load(&path).file.sessions);
        rows.iter().find(|r| r.id == id).is_some_and(|r| {
            r.kind == SessionKind::Codex && crate::codex_sessions::normalized(Path::new(&r.cwd)) == folder
        })
    })
}

/// P2: look at a live tile's conversation again — follow a `/clear` to the
/// new conversation (the old row ends; owner, 2026-10-21), take up the one
/// a tile started with `--continue` is in, find a Codex tile's session once
/// it has one, and take the best title the CLI's files give (never over the
/// member's own name). `None` when the PTY is not a recorded tile.
///
/// The CLI's files are read without the store's lock (a transcript can be
/// large, and a tile starting waits on that lock); what was read is applied
/// under it, only if the tile is still on the same row.
pub fn refresh_title(pty_id: &str, pid: Option<u32>, homes: &CliHomes) -> Option<TileTitle> {
    refresh_with_status(pty_id, pid, homes, None)
}

/// One freshly displayed session id, never a screen, account or message.
/// The ordinary direct-child probe and competing live claims still apply.
pub(crate) fn refresh_with_status(
    pty_id: &str, pid: Option<u32>, homes: &CliHomes, status: Option<(u32, &str)>,
) -> Option<TileTitle> {
    let (path, row_id, live, switch) = {
        let guard = store().lock();
        if guard.switch_pending(pty_id) {
            return None;
        }
        let (path, row_id) = guard.live.get(pty_id).cloned()?;
        (path, row_id, guard.live_rows(), guard.switches.get(pty_id).cloned())
    };
    // Read: which conversation, and its title.
    let rows = load(&path).file.sessions;
    let row = rows.iter().find(|r| r.id == row_id)?.clone();
    let mut follow: Option<String> = None;
    let mut adopt: Option<String> = None;
    if row.kind == SessionKind::Claude {
        if let Some(now_in) = claude_current_session(homes, row.account.as_deref(), pid, Path::new(&row.cwd), spawned_at(pty_id)) {
            match row.cli_session_id.as_deref() {
                Some(id) if id != now_in => follow = Some(now_in),
                // Started with `--continue`/`-r` and no id: the one it is in.
                None => adopt = Some(now_in),
                _ => {}
            }
        }
    } else if row.cli_session_id.is_none() {
        #[cfg(any(target_os = "macos", windows))]
        let observed = pid.zip(homes.codex.as_deref()).and_then(|(pid, home)| {
            codex_writer::probe(pid, home, Path::new(&row.cwd))
        });
        #[cfg(not(any(target_os = "macos", windows)))]
        let observed: Option<Option<(String, i64)>> = None;
        adopt = match observed {
            Some(Some((id, started))) if switch.as_ref().map_or(status.is_none(), |s| s.accepts_writer(&id, started, status)) => Some(id),
            // Preserve the legacy path for a fresh terminal on platforms
            // without a writer probe. Never infer a replacement by time.
            None if status.is_none() && switch.as_ref().is_none_or(|s| s.generation <= 1 && s.previous.is_none() && s.fresh_since.is_none()) =>
                codex_claim(homes, &rows, &row, &live),
            _ => None,
        };
    }
    let session = follow.clone().or_else(|| adopt.clone()).or_else(|| row.cli_session_id.clone());
    // Claude may copy a name across conversations on an account change.
    // Codex echoes only count for this tile or this exact thread. An older
    // unassociated tile with the same label cannot veto the CLI's own name.
    let passed: HashSet<&str> = rows.iter()
        .filter(|r| row.kind == SessionKind::Claude || r.id == row.id
            || (r.kind == SessionKind::Codex && session.is_some() && r.cli_session_id == session))
        .filter_map(|r| r.passed_name.as_deref())
        .collect();
    let mut found = session.as_deref().and_then(|id| read_title(homes, row.kind, row.account.as_deref(), id));
    let observed_name = found.as_ref().and_then(|f| f.renamed.as_deref()).and_then(clean_title);
    if let Some(f) = found.as_mut() {
        if f.renamed.as_deref().is_some_and(|n| passed.contains(n)) {
            f.renamed = None;
        }
    }
    let conversation_named = found.as_ref().is_some_and(|f| f.renamed.is_some());
    // 1.181.0: a conversation that goes on with the one before — Claude's copy
    // of it (Continue on another account) — keeps the tile's title, whatever
    // gave it: its file starts with Claude's summary of the earlier one, or,
    // at a follow, it opens with the very message the earlier one did (a
    // whole copy; a `/clear` starts empty). In memory only.
    let continued = found.as_ref().is_some_and(|f| {
        f.continued
            || (follow.is_some()
                && f.first_message.is_some()
                && row.cli_session_id.as_deref().is_some_and(|before| {
                    read_title(homes, row.kind, row.account.as_deref(), before)
                        .is_some_and(|b| b.first_message == f.first_message)
                }))
    });
    let found = found.and_then(|f| f.best());

    // Apply, under the lock.
    let mut guard = store().lock();
    if guard.switch_pending(pty_id) || guard.live.get(pty_id).map(|(_, id)| id.as_str()) != Some(row_id.as_str()) {
        return None;
    }
    let now = now_ms();
    let live = guard.live_rows();
    // Check under the same lock as assignment, including other workspaces.
    // A tile elsewhere may have resumed this id while its files were read.
    if row.kind == SessionKind::Codex && adopt.is_some() {
        let others: HashSet<_> = guard.live.values().map(|(p, _)| p).filter(|p| *p != &path).collect();
        if others.into_iter().any(|p| load(p).file.sessions.iter().any(|r| {
            live.contains(&r.id) && r.kind == SessionKind::Codex && r.cli_session_id == adopt
        })) {
            return None;
        }
    }
    let applied = update(&path, &live, |rows| {
        let mut changed = false;
        let Some(mut i) = rows.iter().position(|r| r.id == row_id) else { return (false, None) };
        let followed = follow.is_some();
        if let Some(now_in) = follow {
            rows[i].ended_at = Some(now);
            rows[i].pty_id = None;
            let mut next = rows[i].clone();
            next.id = uuid::Uuid::new_v4().to_string();
            next.pty_id = Some(pty_id.to_string());
            next.cli_session_id = Some(now_in);
            next.started_at = now;
            next.ended_at = None;
            // What a team called the conversation before says nothing of this.
            next.team_name = next.team_name.filter(|_| continued);
            // A name the member gave goes with the tile; 1.181.0: so does any
            // title, into a conversation that goes on with this one.
            if next.title_source != Some(TitleSource::User) && !continued {
                next.title = None;
                next.title_source = None;
            }
            // A `/resume` inside Claude into an earlier copy the record
            // already named: that copy's own name, not this tile's.
            if continued && next.title_source != Some(TitleSource::User) {
                if let Some(known) = rows
                    .iter()
                    .filter(|r| r.kind == next.kind && r.cli_session_id == next.cli_session_id && r.title.is_some())
                    .max_by_key(|r| r.started_at)
                {
                    next.title = known.title.clone();
                    next.title_source = known.title_source;
                }
            }
            // The original file can already have acknowledged the name when
            // the copy still has an older custom title. Only look up submissions
            // on this source conversation, not other tiles with the same label.
            if continued && next.title_source == Some(TitleSource::User) && next.title.is_some()
                && rows.iter().any(|r| r.kind == row.kind && r.cli_session_id == row.cli_session_id && r.passed_name == next.title)
            {
                next.awaiting_name = true;
            } else if !continued && conversation_named {
                // A different named conversation selected with /resume owns its title.
                next.awaiting_name = false;
            }
            next.resumed_from = None;
            next.open_at_quit = None;
            next.extra = Map::new();
            rows.push(next);
            i = rows.len() - 1;
            changed = true;
        } else if let Some(id) = adopt {
            // Not taken by another row meanwhile. 1.179.0: for Codex, by
            // another running tile's row — a closed tile's row may name the
            // session this tile resumed (`codex_claim`).
            let taken = rows.iter().any(|r| {
                r.id != row_id
                    && (row.kind != SessionKind::Codex || live.contains(&r.id))
                    && r.cli_session_id.as_deref() == Some(id.as_str())
            });
            if rows[i].cli_session_id.is_none() && !taken {
                if row.kind == SessionKind::Codex {
                    // Same precedence as New → Resume. A title echoed by /rename
                    // can be suppressed below, so restore the record by id first.
                    let previous = rows.iter().filter(|r| r.kind == SessionKind::Codex &&
                        r.cli_session_id.as_deref() == Some(&id)).max_by_key(|r| r.started_at).cloned();
                    if let Some(previous) = previous {
                        rows[i].resumed_from = Some(previous.id);
                        rows[i].team_name = rows[i].team_name.take().or(previous.team_name);
                        if rows[i].title_source != Some(TitleSource::User) {
                            rows[i].title = previous.title;
                            rows[i].title_source = previous.title_source;
                            rows[i].awaiting_name = previous.awaiting_name;
                        }
                    }
                }
                rows[i].cli_session_id = Some(id);
                changed = true;
            }
        }
        if rows[i].cli_session_id == session {
            // Read the latest row under the lock. The user can rename the tile
            // while we're reading the CLI files, or quit before the CLI echoes it.
            if rows[i].awaiting_name && observed_name.is_some() && observed_name == rows[i].title {
                rows[i].awaiting_name = false;
                changed = true;
            }
            if let Some((title, source)) = &found {
                // 1.181.0: a continued conversation's title is the one it
                // came with; only a name the member gives it (a `/rename`
                // inside Claude) replaces it.
                let kept = continued && rows[i].title.is_some() && *source != TitleSource::User;
                if !kept && !rows[i].awaiting_name {
                    changed |= set_title(&mut rows[i], title, *source);
                }
            }
        }
        let mut view = TileTitle::of(&rows[i]);
        view.followed = followed;
        view.conversation_named = conversation_named;
        view.continued = followed && continued;
        (changed, Some(view))
    });
    match applied {
        Ok(view) => {
            if let Some(v) = &view {
                if v.row_id != row_id {
                    guard.live.insert(pty_id.to_string(), (path, v.row_id.clone()));
                }
            }
            view
        }
        Err(error) => {
            log::warn!("terminal sessions: title not saved: {error}");
            None
        }
    }
}

/// The member renamed the tile: their name, kept over every later title.
#[cfg(test)]
pub fn rename(pty_id: &str, title: &str) -> Result<Option<TileTitle>, String> {
    rename_at(pty_id, title, 0)
}

pub(crate) fn rename_at(pty_id: &str, title: &str, generation: u32) -> Result<Option<TileTitle>, String> {
    let guard = store().lock();
    guard.check_generation(pty_id, generation)?;
    let Some((path, row_id)) = guard.live.get(pty_id).cloned() else { return Ok(None) };
    update(&path, &guard.live_rows(), |rows| {
        let Some(row) = rows.iter_mut().find(|r| r.id == row_id) else { return (false, None) };
        let changed = set_title(row, title, TitleSource::User);
        if changed {
            row.awaiting_name = true;
        }
        (changed, Some(TileTitle::of(row)))
    })
}

/// A team ended: what it called the conversation in this terminal, or the one
/// with this ID where its chat is closed. Kept beside the title, which stays.
pub fn name_from_team(config_dir: &Path, workspace_id: &str, pty_id: Option<&str>, conversation: Option<&str>, name: &str) -> Result<bool, String> {
    let guard = store().lock();
    let live = pty_id.and_then(|p| guard.live.get(p).cloned());
    let path = live.as_ref().map_or_else(|| path_for(config_dir, workspace_id), |(path, _)| path.clone());
    update(&path, &guard.live_rows(), |rows| {
        let row = match (&live, conversation) {
            (Some((_, id)), _) => rows.iter_mut().find(|r| r.id == *id),
            (None, Some(talk)) => rows.iter_mut().filter(|r| r.cli_session_id.as_deref() == Some(talk)).max_by_key(|r| r.started_at),
            _ => None,
        };
        let (Some(row), Some(name)) = (row, clean_title(name)) else { return (false, false) };
        let changed = row.team_name.as_ref() != Some(&name);
        row.team_name = Some(name);
        (changed, true)
    })
}

/// Walk of blocks A+B: Plyloft has typed the member's name into the CLI
/// (`/rename <name>`, submitted). Recorded only then, so a name that never
/// reached the CLI is never mistaken for one the CLI holds.
#[cfg(test)]
pub fn name_passed(pty_id: &str, name: &str) -> Result<(), String> {
    name_passed_at(pty_id, name, 0)
}

pub(crate) fn name_passed_at(pty_id: &str, name: &str, generation: u32) -> Result<(), String> {
    let guard = store().lock();
    guard.check_generation(pty_id, generation)?;
    let Some((path, row_id)) = guard.live.get(pty_id).cloned() else { return Ok(()) };
    update(&path, &guard.live_rows(), |rows| {
        let Some(row) = rows.iter_mut().find(|r| r.id == row_id) else { return (false, ()) };
        let passed = clean_title(name);
        let changed = passed.is_some() && row.passed_name != passed;
        if changed {
            row.passed_name = passed;
        }
        (changed, ())
    })
}

/// Challenger round 1 (owner): "Use the automatic name" — the member's name
/// is dropped from the row, and the next look takes the conversation's own
/// title again. The CLI's own name (a `/rename` inside it) is left alone:
/// it comes back as the member's on that look.
#[cfg(test)]
pub fn use_automatic_name(pty_id: &str) -> Result<Option<TileTitle>, String> {
    use_automatic_name_at(pty_id, 0)
}

pub(crate) fn use_automatic_name_at(pty_id: &str, generation: u32) -> Result<Option<TileTitle>, String> {
    let guard = store().lock();
    guard.check_generation(pty_id, generation)?;
    let Some((path, row_id)) = guard.live.get(pty_id).cloned() else { return Ok(None) };
    update(&path, &guard.live_rows(), |rows| {
        let Some(row) = rows.iter_mut().find(|r| r.id == row_id) else { return (false, None) };
        let changed = row.title_source == Some(TitleSource::User);
        if changed {
            row.title = None;
            row.title_source = None;
            row.awaiting_name = false;
        }
        (changed, Some(TileTitle::of(row)))
    })
}

// ── P4: the project's conversations (Resume…) ───────────────────────────

/// At most this many conversations in Resume…, newest first.
pub const CONVERSATIONS_MAX: usize = 50;
/// Transcripts read at most for one list (each is read at its head and
/// tail only, `session_titles`).
pub(crate) const CONVERSATIONS_READ_MAX: usize = 200;

/// A conversation of the project folder, as Resume… lists it: its name and
/// when it was last written — never what was said.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    /// Resume picker only. Never used for routing, identity or access.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub earlier_account_copy: bool,
    pub kind: SessionKind,
    pub cli_session_id: String,
    pub title: Option<String>,
    pub title_source: Option<TitleSource>,
    /// ms: the transcript's last write.
    pub updated_at: i64,
    /// A tile of this workspace runs it now: that tile's PTY.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub live_pty_id: Option<String>,
    pub live: bool,
    /// QoL 1.168 (block 4): its first message's short title (the same rule
    /// as every title: one line, at most [`TITLE_MAX`] characters), when the
    /// name shown is another — so two conversations of the same name can be
    /// told apart. Never more of what was said.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub opening: Option<String>,
    /// 1.174.0 walk G3b: the copy's folder it ran in, for a conversation of
    /// one of the project's copies; absent for the project folder's own.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    /// 1.179.0: the Claude account a resume runs on (`None`: Main, and
    /// every Codex conversation).
    /// 1.180.0 (E3): the account it last ran on ([`resume_account_in`]): a
    /// conversation shared between accounts through a folder link is listed
    /// once, under that account.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
    /// 1.180.0 (E3, D1): the account a resume runs on — the same as
    /// `account`, named as History's and Reopen's rows name it. Always sent;
    /// `null` is Main (and every Codex conversation).
    pub resume_account: Option<String>,
    /// 1.180.0 (E3): `resume_account` is truly the account it last ran on
    /// ([`ResumeOn::last_ran_on`]): only then does the window say so (S22).
    pub resume_last_ran_on: bool,
}

/// Claude Code's directory name for a folder: every character that is not
/// an ASCII letter or digit becomes `-` (measured, Claude Code 2.1.306;
/// `C:\Users\me\app` → `C--Users-me-app` on Windows).
pub fn claude_project_key(cwd: &str) -> String {
    cwd.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect()
}

/// The folders under Claude's `projects/` that may hold `cwd`'s transcripts:
/// its key as written and canonical (`/tmp` is `/private/tmp`); on Windows
/// also a name that differs only in case (a drive letter).
pub(crate) fn claude_project_dirs(claude: &Path, cwd: &Path) -> Vec<PathBuf> {
    let projects = claude.join("projects");
    let mut keys = vec![claude_project_key(&cwd.to_string_lossy())];
    if let Ok(real) = crate::platform::canonicalize(cwd) {
        let key = claude_project_key(&real.to_string_lossy());
        if !keys.contains(&key) {
            keys.push(key);
        }
    }
    let mut out: Vec<PathBuf> = Vec::new();
    for key in &keys {
        let dir = projects.join(key);
        if dir.is_dir() && !out.contains(&dir) {
            out.push(dir);
        }
    }
    if cfg!(windows) && out.is_empty() {
        if let Ok(entries) = std::fs::read_dir(&projects) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_lowercase();
                if keys.iter().any(|k| k.to_lowercase() == name) {
                    out.push(entry.path());
                }
            }
        }
    }
    out
}

pub(crate) fn mtime_ms(path: &Path) -> Option<i64> {
    let at = std::fs::metadata(path).ok()?.modified().ok()?;
    Some(at.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as i64)
}

/// The title a found transcript gives a list row, unless it is a card's
/// intake, holds nothing the member typed, or ran somewhere else.
pub(crate) fn listable(found: &crate::session_titles::Found) -> Option<(String, TitleSource)> {
    if found.first_message.as_deref().is_some_and(crate::intake::opens_an_intake) {
        return None;
    }
    if found.first_message.is_none() && found.renamed.is_none() {
        // No message the member typed: an empty session (or only a command).
        return None;
    }
    let (title, source) = found.listed()?;
    Some((clean_title(&title)?, source))
}

/// 1.181.0: the title the record keeps for conversation `id` (its newest
/// row that has one) — what a continued copy with no message of its own yet
/// is listed under. `None`: the record names it nowhere, and it isn't listed.
pub(crate) fn recorded_title(record: &[ListedSession], kind: SessionKind, id: &str) -> Option<(String, TitleSource)> {
    let row = &record
        .iter()
        .filter(|s| s.row.kind == kind && s.row.cli_session_id.as_deref() == Some(id) && s.row.title.is_some())
        .max_by_key(|s| s.row.started_at)?
        .row;
    Some((row.title.clone()?, row.title_source.unwrap_or(TitleSource::FirstMessage)))
}

/// The project's copies' folders (A2: `.plyloft-worktrees/copy-<id>`):
/// those on disk now, and those the record has a session in — a copy thrown
/// away since, whose conversation still lists (and says so on Resume).
pub(crate) fn copy_folders(config_dir: &Path, workspace_id: &str, cwd: &Path) -> Vec<PathBuf> {
    let root = cwd.join(".plyloft-worktrees");
    let mut out: Vec<PathBuf> = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&root) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if crate::copies::is_copy_id(&name) && entry.path().is_dir() {
                out.push(entry.path());
            }
        }
    }
    let want_root = crate::codex_sessions::normalized(&root);
    for s in list(config_dir, workspace_id) {
        let path = PathBuf::from(&s.row.cwd);
        let Some(name) = path.file_name().map(|n| n.to_string_lossy().to_string()) else { continue };
        let Some(parent) = path.parent() else { continue };
        if !crate::copies::is_copy_id(&name) || crate::codex_sessions::normalized(parent) != want_root {
            continue;
        }
        let path = root.join(&name);
        if !out.contains(&path) {
            out.push(path);
        }
    }
    out.sort();
    out
}

/// A fork alone could be a deliberate branch. Require the exact row boundary
/// written by refresh_with_status, following a resume on a different account.
/// Missing or pruned history and later activity keep both choices visible.
pub(crate) fn transferred_copy(record: &[ListedSession], cwd: &str, child: &str, parent: &str, parent_write: i64) -> bool {
    let here = |r: &&SessionRow| r.kind == SessionKind::Claude && r.cwd == cwd;
    let rows = record.iter().map(|s| &s.row).filter(here);
    let Some(first) = rows.clone().filter(|r| r.cli_session_id.as_deref() == Some(child))
        .min_by_key(|r| r.started_at) else { return false };
    if first.resumed_from.is_some() || parent_write > first.started_at {
        return false;
    }
    let mut prior = rows.filter(|r| r.cli_session_id.as_deref() == Some(parent));
    if prior.clone().any(|r| r.ended_at.is_none_or(|end| end > first.started_at)) {
        return false;
    }
    let mut boundary = prior.clone().filter(|r| r.ended_at == Some(first.started_at) && r.account == first.account);
    let Some(moved) = boundary.next() else { return false };
    if boundary.next().is_some() {
        return false;
    }
    prior.any(|r| moved.resumed_from.as_deref() == Some(r.id.as_str())
        && r.account != moved.account && r.ended_at.is_some_and(|end| end <= moved.started_at))
}

/// P4 (owner, 2026-10-21): every Claude and Codex conversation of the
/// project folder `cwd` from the last [`WINDOW_DAYS`] — Plyloft's tiles' and
/// any other the member had there, like `claude --resume` — newest first, at
/// most [`CONVERSATIONS_MAX`]. A conversation the record has is named as its
/// tile was; any other by the CLI's own title or its first words. A card's
/// conversations are not listed: a Builder runs in its card's own folder,
/// so only an intake (in the project folder) is left out by its opening.
pub fn conversations(config_dir: &Path, workspace_id: &str, cwd: &Path, homes: &CliHomes) -> Vec<Conversation> {
    let since = now_ms() - WINDOW_DAYS * DAY_MS;
    // 1.174.0 walk G3b: a conversation started in one of the project's copies
    // (`.plyloft-worktrees/copy-…`, A2) is the project's too — as History ›
    // Sessions has it — and resumes in that copy's folder (`cwd`, `None` for
    // the project folder's own). A card's own folder stays out (its
    // Builder's). G3b review (1a): every folder's candidates are gathered
    // first and read newest first within one budget, so the project folder
    // never crowds the copies out.
    let mut folders: Vec<(PathBuf, Option<String>)> = vec![(cwd.to_path_buf(), None)];
    for folder in copy_folders(config_dir, workspace_id, cwd) {
        let tag = folder.to_string_lossy().to_string();
        folders.push((folder, Some(tag)));
    }
    let wants: Vec<PathBuf> = folders.iter().map(|(f, _)| crate::codex_sessions::normalized(f)).collect();
    let mut out: Vec<Conversation> = Vec::new();
    let mut forks = HashMap::new();
    let mut read = 0usize;

    // The record: the name the tile had, the tile that runs it now, and
    // (1.180.0) the account each conversation last ran on.
    let record = list(config_dir, workspace_id);

    // 1.179.0: Main's folder and every Claude account's.
    // 1.180.0 (E3): a transcript reached from two accounts — Main's own file
    // and a secondary's link to the same folder — is one conversation: it is
    // kept once, by its real path (each project folder resolved once), and
    // credited to the account it last ran on ([`resume_account_in`], from
    // every workspace's record). Should a real path not resolve, the same
    // conversation id is still listed once (the newest file).
    let claude_homes = homes.claude_all();
    if !claude_homes.is_empty() {
        let record_rows = every_record(config_dir);
        let mut seen: HashSet<PathBuf> = HashSet::new();
        let mut files: Vec<(i64, String, PathBuf, usize)> = Vec::new();
        for (_, claude) in &claude_homes {
            for (i, (folder, _)) in folders.iter().enumerate() {
                for dir in claude_project_dirs(claude, folder) {
                    let Ok(entries) = std::fs::read_dir(&dir) else { continue };
                    let real_dir = crate::platform::canonicalize(&dir).unwrap_or_else(|_| dir.clone());
                    for entry in entries.flatten() {
                        let path = entry.path();
                        let Some(id) = path.file_name().and_then(|n| n.to_str()).and_then(|n| n.strip_suffix(".jsonl"))
                        else {
                            continue;
                        };
                        let Some(at) = mtime_ms(&path) else { continue };
                        if at >= since && path.is_file() && seen.insert(real_dir.join(entry.file_name())) {
                            files.push((at, id.to_string(), path, i));
                        }
                    }
                }
            }
        }
        files.sort_by(|a, b| b.0.cmp(&a.0));
        let mut kept = 0usize;
        let mut listed_ids: HashSet<String> = HashSet::new();
        for (at, id, path, i) in files {
            if kept >= CONVERSATIONS_MAX || read >= CONVERSATIONS_READ_MAX {
                break;
            }
            if !listed_ids.insert(id.clone()) {
                continue;
            }
            read += 1;
            let found = crate::session_titles::read_claude(&path);
            // Two folders can share a key (`a-b` and `a/b`): the transcript's
            // own `cwd` decides when it has one.
            let at_folder = match found.cwd.as_deref() {
                Some(c) => {
                    let c = crate::codex_sessions::normalized(Path::new(c));
                    match wants.iter().position(|w| *w == c) {
                        Some(j) => j,
                        None => continue,
                    }
                }
                None => i,
            };
            // 1.181.0: a copy that goes on with an earlier conversation, with
            // no message of its own yet, lists under the name the record
            // kept for it.
            let listed = listable(&found)
                .or_else(|| found.continued.then(|| recorded_title(&record, SessionKind::Claude, &id)).flatten());
            let Some((title, source)) = listed else { continue };
            kept += 1;
            let on = resume_account_in(&record_rows, homes, &claude_homes, &folders[at_folder].0, &id);
            if let (Some(parent), Some(folder)) = (found.fork_parent, found.cwd) {
                forks.insert(id.clone(), (parent, folder));
            }
            out.push(Conversation {
                earlier_account_copy: false,
                kind: SessionKind::Claude,
                cli_session_id: id,
                title: Some(title),
                title_source: Some(source),
                updated_at: at,
                live_pty_id: None,
                live: false,
                cwd: folders[at_folder].1.clone(),
                opening: found.first_message.as_deref().and_then(crate::session_titles::from_first_message),
                resume_account: on.account.clone(),
                resume_last_ran_on: on.last_ran_on,
                account: on.account,
            });
        }
    }

    if let Some(codex) = homes.codex.as_deref() {
        let index = codex.join("session_index.jsonl");
        let index = index.is_file().then_some(index);
        // G3b review (1b): one walk of the sessions folder for every folder.
        let all: Vec<PathBuf> = folders.iter().map(|(f, _)| f.clone()).collect();
        let mut files: Vec<(i64, String, PathBuf, usize)> =
            crate::codex_sessions::rollouts_for_folders(&codex.join("sessions"), &all, Some(since))
                .into_iter()
                .filter_map(|(_, id, path, i)| mtime_ms(&path).filter(|at| *at >= since).map(|at| (at, id, path, i)))
                .collect();
        files.sort_by(|a, b| b.0.cmp(&a.0));
        let mut kept = 0usize;
        for (at, id, path, i) in files {
            if kept >= CONVERSATIONS_MAX || read >= 2 * CONVERSATIONS_READ_MAX {
                break;
            }
            read += 1;
            let found = crate::session_titles::read_codex(&path, index.as_deref(), &id);
            let Some((title, source)) = listable(&found) else { continue };
            kept += 1;
            out.push(Conversation {
                earlier_account_copy: false,
                kind: SessionKind::Codex,
                cli_session_id: id,
                title: Some(title),
                title_source: Some(source),
                updated_at: at,
                live_pty_id: None,
                live: false,
                cwd: folders[i].1.clone(),
                opening: found.first_message.as_deref().and_then(crate::session_titles::from_first_message),
                account: None,
                resume_account: None,
                resume_last_ran_on: true,
            });
        }
    }

    for c in &mut out {
        let mine = record
            .iter()
            .filter(|s| s.row.kind == c.kind && s.row.cli_session_id.as_deref() == Some(c.cli_session_id.as_str()));
        if let Some(named) = mine.clone().filter(|s| s.row.title.is_some()).max_by_key(|s| s.row.started_at) {
            c.title = named.row.title.clone();
            c.title_source = named.row.title_source;
        }
        if let Some(live) = mine.filter(|s| s.live).max_by_key(|s| s.row.started_at) {
            c.live = true;
            c.live_pty_id = live.row.pty_id.clone();
        }
        if c.opening.is_some() && c.opening == c.title {
            c.opening = None;
        }
    }
    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    out.truncate(CONVERSATIONS_MAX);
    // Only collapse an older, inactive row behind a newer visible successor
    // of the same name. Ties and unrelated homonyms remain separate.
    for i in 0..out.len() {
        let (newer, rest) = out.split_at_mut(i);
        let old = &mut rest[0];
        if old.kind != SessionKind::Claude || old.live { continue; }
        old.earlier_account_copy = newer.iter().any(|c| {
            if c.kind != SessionKind::Claude || c.cwd != old.cwd || c.title != old.title
                || c.updated_at <= old.updated_at { return false; }
            let Some((parent, folder)) = forks.get(&c.cli_session_id) else { return false };
            parent == &old.cli_session_id && transferred_copy(&record, folder, &c.cli_session_id, parent, old.updated_at)
        });
    }
    out
}

/// Why a conversation can't be resumed from here, or where it already runs.
/// Claude's `--resume <id>` finds a conversation only under its folder's
/// key, so a transcript elsewhere doesn't count.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum ResumeCheck {
    /// Nothing stops it.
    Ready,
    /// A tile of this Plyloft runs it (in any workspace): show that one.
    #[serde(rename_all = "camelCase")]
    InTile { workspace_id: String, pty_id: String },
    /// Another Claude on this computer is in it now (a Terminal of the
    /// member's own, another Plyloft profile).
    Elsewhere,
    /// The folder it ran in is gone (moved or deleted).
    FolderGone,
    /// Its transcript is no longer there.
    ConversationGone,
    /// 1.179.0: the Claude account it last ran on was removed from Plyloft
    /// (its folder with it): it is not resumed on another account.
    AccountRemoved,
    /// 1.193.0: an orchestrator's that was turned off: only read.
    Orchestrator,
}

#[cfg(unix)]
pub(crate) fn pid_alive(pid: u32) -> bool {
    // 0 and anything past i32 would name a process group, not a process.
    if pid == 0 || pid > i32::MAX as u32 {
        return false;
    }
    // SAFETY: signal 0 only asks whether the process exists.
    let r = unsafe { libc::kill(pid as libc::pid_t, 0) };
    r == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

/// A pid that can't be opened, or whose process has an exit code, is gone.
#[cfg(windows)]
pub(crate) fn pid_alive(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, STILL_ACTIVE};
    use windows_sys::Win32::System::Threading::{GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
    // SAFETY: a query-only handle, closed below.
    let h = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if h.is_null() {
        return false;
    }
    let mut code = 0u32;
    // SAFETY: `h` is an open process handle, closed once.
    unsafe {
        let running = GetExitCodeProcess(h, &mut code) != 0 && code == STILL_ACTIVE as u32;
        CloseHandle(h);
        running
    }
}

/// A running Claude is in conversation `id` in folder `cwd`: Claude Code's
/// per-process files (`sessions/<pid>.json`, undocumented — only a hint),
/// read, never written. A file left by a crash whose pid was reused could
/// still match: the sheet offers "Open it anyway" (Challenger round 2).
///
/// 1.180.0 (E3): `except_pid` (the session being moved itself) never counts.
fn claude_open_elsewhere(claude: &Path, id: &str, cwd: &Path, except_pid: Option<u32>) -> bool {
    let want = crate::codex_sessions::normalized(cwd);
    let Ok(entries) = std::fs::read_dir(claude.join("sessions")) else { return false };
    entries.flatten().any(|entry| {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            return false;
        }
        let Ok(bytes) = std::fs::read(&path) else { return false };
        let Ok(v) = serde_json::from_slice::<Value>(&bytes) else { return false };
        let pid = v.get("pid").and_then(Value::as_u64).and_then(|p| u32::try_from(p).ok()).or_else(|| {
            path.file_stem().and_then(|s| s.to_str()).and_then(|s| s.parse().ok())
        });
        v.get("sessionId").and_then(Value::as_str) == Some(id)
            && v.get("cwd").and_then(Value::as_str).is_some_and(|c| crate::codex_sessions::normalized(Path::new(c)) == want)
            && pid.is_some_and(|p| Some(p) != except_pid && pid_alive(p))
    })
}

/// 1.180.0 (E3, F5): a running Claude on **any** account — Main's
/// `sessions/` and every other account's — is in conversation `id` in
/// `cwd`, other than the process `except_pid`. A conversation shared through
/// folder links can be open on an account other than the one it is listed
/// under. Only Claude Code's per-process files: the caller also checks
/// Plyloft's own tiles and Builders (plan §3.6).
pub(crate) fn conversation_open_anywhere(id: &str, cwd: &Path, except_pid: Option<u32>) -> bool {
    conversation_open_anywhere_in(&CliHomes::real(), id, cwd, except_pid)
}

/// [`conversation_open_anywhere`] over `homes` (tests point it elsewhere).
pub(crate) fn conversation_open_anywhere_in(homes: &CliHomes, id: &str, cwd: &Path, except_pid: Option<u32>) -> bool {
    let mut read: HashSet<PathBuf> = HashSet::new();
    for (_, claude) in homes.claude_all() {
        // A `sessions/` reached twice (a link) is read once.
        let sessions = claude.join("sessions");
        let real = crate::platform::canonicalize(&sessions).unwrap_or(sessions);
        if read.insert(real) && claude_open_elsewhere(&claude, id, cwd, except_pid) {
            return true;
        }
    }
    false
}

/// 1.180.0 (E5, plan §3.6): a running tile of this Plyloft, in any
/// workspace, other than PTY `except_pty`, is in Claude conversation `id`.
pub(crate) fn live_tile_in(id: &str, except_pty: Option<&str>) -> bool {
    let live: Vec<(PathBuf, String, String)> = {
        let guard = store().lock();
        guard.live.iter().map(|(pty, (path, row))| (path.clone(), row.clone(), pty.clone())).collect()
    };
    let mut files: HashMap<PathBuf, Vec<SessionRow>> = HashMap::new();
    live.iter().filter(|(_, _, pty)| Some(pty.as_str()) != except_pty).any(|(path, row_id, _)| {
        let rows = files.entry(path.clone()).or_insert_with(|| load(path).file.sessions);
        rows.iter()
            .any(|r| &r.id == row_id && r.kind == SessionKind::Claude && r.cli_session_id.as_deref() == Some(id))
    })
}

/// Its transcript where the CLI would look for it from `cwd`.
fn transcript_from(homes: &CliHomes, kind: SessionKind, account: Option<&str>, cwd: &Path, id: &str) -> Option<PathBuf> {
    match kind {
        SessionKind::Claude => {
            let name = format!("{id}.jsonl");
            claude_project_dirs(&homes.claude_for(account)?, cwd).into_iter().map(|d| d.join(&name)).find(|p| p.is_file())
        }
        SessionKind::Codex => crate::codex_sessions::rollout_for(&homes.codex.as_deref()?.join("sessions"), id),
    }
}

/// Challenger round 1: just before Resume opens conversation `id` from
/// `cwd` — a tile of this Plyloft that runs it (any workspace), another
/// Claude in it, a folder or transcript gone. Codex keeps no per-process
/// file, so a Codex open outside Plyloft is not seen.
///
/// 1.179.0: `account` is the Claude account the conversation last ran on
/// (`None`: Main), where it is looked for; a removed one says so first.
pub fn resume_check(homes: &CliHomes, kind: SessionKind, id: &str, cwd: &Path, account: Option<&str>) -> ResumeCheck {
    // The orchestrator's consent names Main by its id.
    let account = account.filter(|a| kind == SessionKind::Claude && *a != crate::ai_accounts::MAIN_ID);
    let live: Vec<(PathBuf, String, String)> = {
        let guard = store().lock();
        guard.live.iter().map(|(pty, (path, row))| (path.clone(), row.clone(), pty.clone())).collect()
    };
    let mut files: HashMap<PathBuf, Vec<SessionRow>> = HashMap::new();
    for (path, row_id, pty) in &live {
        let rows = files.entry(path.clone()).or_insert_with(|| load(path).file.sessions);
        if rows.iter().any(|r| &r.id == row_id && r.kind == kind && r.cli_session_id.as_deref() == Some(id)) {
            let workspace_id = path
                .parent()
                .and_then(|d| d.file_name())
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            return ResumeCheck::InTile { workspace_id, pty_id: pty.clone() };
        }
    }
    // Challenger round 3: what can't be opened at all first, so "Open it
    // anyway" never spawns in a missing folder.
    if crate::ai_accounts::recorded_account_removed(account) {
        return ResumeCheck::AccountRemoved;
    }
    if !cwd.is_dir() {
        return ResumeCheck::FolderGone;
    }
    if transcript_from(homes, kind, account, cwd, id).is_none() {
        return ResumeCheck::ConversationGone;
    }
    // 1.180.0 (E3): open on any account, not only the one it resumes on.
    if kind == SessionKind::Claude && conversation_open_anywhere_in(homes, id, cwd, None) {
        return ResumeCheck::Elsewhere;
    }
    ResumeCheck::Ready
}

// ── P5: History › Sessions ───────────────────────────────────────────────

/// Why a History row can't be resumed (none: it can, when it has an id).
#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Gone {
    Folder,
    Conversation,
    /// 1.179.0: its Claude account was removed from Plyloft ("Its account
    /// was removed from Plyloft."): not resumed on another one.
    Account,
    /// 1.193.0: an orchestrator's that was turned off: it is there to be
    /// read, not resumed.
    Orchestrator,
}

/// A row as History › Sessions shows it: the record's row, its workspace,
/// and whether its conversation can still be resumed.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HistorySession {
    pub workspace_id: String,
    #[serde(flatten)]
    pub session: ListedSession,
    pub resumable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gone: Option<Gone>,
    /// 1.174.0 E9 round 1: when its conversation's transcript was last
    /// written (unix ms) — the clock Resume… keeps — from the one file the
    /// lookup above already found. Response only, never stored.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_write_at: Option<i64>,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HistoryAll {
    pub sessions: Vec<HistorySession>,
    /// Workspaces whose record doesn't parse (set aside at its next write).
    pub unreadable: Vec<String>,
}

/// P5: every workspace's tile sessions of the window, newest first, each
/// with whether its conversation can still be resumed — looked for where
/// the CLI would look (Claude: under its folder's key; Codex: its tree,
/// walked once), never read — except a row with no title of its own, which
/// takes the CLI's (as Resume… shows it).
pub fn history_all(config_dir: &Path, workspace_ids: &[String], homes: &CliHomes) -> HistoryAll {
    let mut out = HistoryAll::default();
    let mut codex_paths: Option<Vec<PathBuf>> = None;
    let mut claude_all: Option<Vec<(Option<String>, PathBuf)>> = None;
    // 1.180.0 (E3): every workspace's rows, so two workspaces on one folder
    // agree on where a conversation last ran.
    let record_rows = every_record(config_dir);
    for ws in workspace_ids {
        if load(&path_for(config_dir, ws)).unreadable {
            out.unreadable.push(ws.clone());
        }
        for session in list(config_dir, ws) {
            let row = &session.row;
            // 1.180.0 (E3, D1): every row of a conversation resumes on the
            // account it last ran on; a removed account's whose transcript
            // is in Main's folder resumes on Main (Q3).
            let on: ResumeOn = match (row.kind, row.cli_session_id.as_deref()) {
                (SessionKind::Claude, Some(id)) => {
                    let all = claude_all.get_or_insert_with(|| homes.claude_all());
                    resume_account_in(&record_rows, homes, all, Path::new(&row.cwd), id)
                }
                (SessionKind::Claude, None) => ResumeOn { account: row.account.clone(), last_ran_on: true },
                (SessionKind::Codex, _) => ResumeOn { account: None, last_ran_on: true },
            };
            let resume_on: Option<String> = on.account.clone();
            let mut last_write_at = None;
            let gone = match row.cli_session_id.as_deref() {
                None => None,
                Some(_) if row.kind == SessionKind::Claude && crate::ai_accounts::recorded_account_removed(resume_on.as_deref()) => {
                    Some(Gone::Account)
                }
                Some(_) if !Path::new(&row.cwd).is_dir() => Some(Gone::Folder),
                Some(id) => {
                    let found: Option<PathBuf> = match row.kind {
                        SessionKind::Claude => homes.claude_for(resume_on.as_deref()).and_then(|c| {
                            let name = format!("{id}.jsonl");
                            claude_project_dirs(&c, Path::new(&row.cwd))
                                .iter()
                                .map(|d| d.join(&name))
                                .find(|p| p.is_file())
                        }),
                        SessionKind::Codex => {
                            let paths = codex_paths.get_or_insert_with(|| {
                                homes
                                    .codex
                                    .as_deref()
                                    .map(|c| crate::codex_sessions::rollout_paths(&c.join("sessions")))
                                    .unwrap_or_default()
                            });
                            let suffix = format!("{id}.jsonl");
                            paths
                                .iter()
                                .find(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.ends_with(&suffix)))
                                .cloned()
                        }
                    };
                    // One stat, of the file just found.
                    last_write_at = found.as_deref().and_then(mtime_ms);
                    match found {
                        None => Some(Gone::Conversation),
                        Some(_) => crate::orchestrator::closed(config_dir, id).then_some(Gone::Orchestrator),
                    }
                }
            };
            let resumable = row.cli_session_id.is_some() && gone.is_none();
            let mut session = session;
            // Walk of blocks A+B: a row with a conversation but no stored
            // title (one recorded before its title was found) is named as
            // Resume… names it — from the CLI's files, at most one short line.
            if session.row.title.is_none() && matches!(gone, None | Some(Gone::Orchestrator)) {
                if let Some(id) = session.row.cli_session_id.clone() {
                    if let Some((title, source)) =
                        read_title(homes, session.row.kind, resume_on.as_deref(), &id).as_ref().and_then(listable)
                    {
                        session.row.title = Some(title);
                        session.row.title_source = Some(source);
                    }
                }
            }
            session.resume_account = Some(resume_on);
            session.resume_last_ran_on = Some(on.last_ran_on);
            out.sessions.push(HistorySession { workspace_id: ws.clone(), session, resumable, gone, last_write_at });
        }
    }
    out.sessions.sort_by(|a, b| b.session.row.started_at.cmp(&a.session.row.started_at));
    out
}

// ── Compare (1.177.0) ────────────────────────────────────────────────────

/// The conversation a live tile is in, looked at again just now (Compare
/// reads its last answer from it). Only names and paths: never a message.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct LiveConversation {
    pub kind: SessionKind,
    /// The CLI's conversation id; `None` while a Codex tile's session isn't
    /// claimed (no turn yet, or ambiguous) or a `--continue` Claude's isn't
    /// known.
    pub id: Option<String>,
    pub title: Option<String>,
    /// Its transcript or rollout, where the CLI would look from the tile's
    /// folder; `None` while the CLI hasn't written one.
    pub file: Option<PathBuf>,
    /// Claude only: what Claude's per-process file says right after the look
    /// — `Some(true)` it names this conversation, `Some(false)` another one
    /// (it moved again meanwhile), `None` no file to read.
    pub pid_names_it: Option<bool>,
    /// Another conversation of the same CLI, held by no running tile, was
    /// written in the tile's folder since the tile started (Codex always;
    /// Claude when it has no per-process file). For a Codex tile with no
    /// session claimed: one it might be in began there since it started.
    pub newer_elsewhere: bool,
    /// Claude only: where Claude writes the plan files of plan mode
    /// (`<claude config>/plans/`).
    pub plans_dir: Option<PathBuf>,
    /// When this tile's CLI was started.
    pub spawned_ms: Option<i64>,
}

/// Compare (1.177.0): a fresh [`refresh_title`] first (a `/clear` or
/// `/resume` followed, a Codex session claimed — never the cached id), then
/// the tile's row as it now stands. `None` when the PTY is not a recorded
/// Claude or Codex tile (a shell, a card session, Codex chat).
pub(crate) fn live_conversation(pty_id: &str, pid: Option<u32>, homes: &CliHomes) -> Option<LiveConversation> {
    let view = refresh_title(pty_id, pid, homes)?;
    let path = {
        let guard = store().lock();
        if guard.switch_pending(pty_id) {
            return None;
        }
        guard.live.get(pty_id).filter(|(_, row)| row == &view.row_id).map(|(path, _)| path.clone())?
    };
    let rows = load(&path).file.sessions;
    let row = rows.iter().find(|r| r.id == view.row_id)?.clone();
    let id = row.cli_session_id.clone();
    // 1.179.0: a Claude tile's files are in the folder of the account it
    // runs on (its row's).
    let account = row.account.as_deref();
    let file = id.as_deref().and_then(|id| transcript_from(homes, row.kind, account, Path::new(&row.cwd), id));
    let pid_names_it = match row.kind {
        SessionKind::Claude => {
            claude_current_session(homes, account, pid, Path::new(&row.cwd), spawned_at(pty_id)).map(|now_in| id.as_deref() == Some(now_in.as_str()))
        }
        SessionKind::Codex => None,
    };
    // Review round 1 (M2, S3): another conversation of the same CLI written
    // in that folder since the tile started, that no running tile holds —
    // the tile may be in it (Codex `/new` or `/resume`, which the record
    // doesn't follow; a Claude `/clear` with no per-process file to say so),
    // or it is somebody else's. Either way not this tile's for sure.
    // The system says which file Codex itself has open; the other
    // conversations are looked at only where that isn't known.
    #[cfg(any(target_os = "macos", windows))]
    let held = pid.zip(homes.codex.as_deref()).filter(|_| row.kind == SessionKind::Codex).and_then(|(pid, home)| codex_writer::held(pid, home))
        .map(|held| match held {
            Ok(Some(file)) if id.is_none() && store().lock().switches.get(pty_id).is_some_and(|s| s.left(&file)) => Ok(None),
            held => held,
        });
    #[cfg(not(any(target_os = "macos", windows)))]
    let held: Option<Result<Option<PathBuf>, ()>> = None;
    let look = || match (row.kind, id.as_deref(), file.as_deref()) {
        (SessionKind::Codex, Some(own), Some(own_file)) => {
            let ended = ended_codex_claims(&rows);
            homes.codex.as_deref().is_some_and(|home| codex_written_elsewhere(home, &row, own, own_file, &ended))
        }
        // Not claimed yet: any unclaimed session begun in the folder since
        // the tile started is one it might be in ("unstarted" when none).
        // Review round 2 (R2-S1): written since the tile started, whatever
        // its start — the tile's first action may be `/resume` of an older one.
        (SessionKind::Codex, None, _) => homes.codex.as_deref().is_some_and(|home| codex_unclaimed_since(home, &row)),
        (SessionKind::Claude, Some(own), _) if pid_names_it.is_none() => {
            homes.claude_for(account).is_some_and(|claude| claude_written_elsewhere(&claude, &row, own))
        }
        _ => false,
    };
    let newer_elsewhere = codex_elsewhere(held, id.as_deref(), file.as_deref(), look);
    let plans_dir = match row.kind {
        SessionKind::Claude => homes.claude_for(account).map(|c| c.join("plans")),
        SessionKind::Codex => None,
    };
    let guard = store().lock();
    if guard.switch_pending(pty_id) || !guard.live.get(pty_id).is_some_and(|(file, id)| file == &path && id == &row.id) {
        return None;
    }
    Some(LiveConversation { kind: row.kind, id, title: view.title, file, pid_names_it, newer_elsewhere, plans_dir, spawned_ms: spawned_at(pty_id) })
}

/// The transcripts the Codex of a session Plyloft started itself holds open.
#[cfg(target_os = "macos")]
pub(crate) fn codex_files_of(root: u32, home: &Path) -> Vec<PathBuf> {
    codex_writer::held_in_session(root, home)
}

/// Whose the Codex rollout `path` is, by the marks of the sessions Plyloft
/// started itself. On Windows also by the planning's own words in it, as
/// before the marks: nothing there says which file a planning writes.
fn whose(path: &Path) -> Whose {
    let marked = crate::codex_started::whose(path, |at| codex_written_since(path, at + 1));
    if marked == Whose::Other && !file_time_follows() && crate::intake::rollout_is_intake(path) {
        return Whose::Plyloft;
    }
    marked
}

/// Whether one of Plyloft's own, not matched to its rollout, ran in `folder`
/// then. On Windows its words tell it apart ([`whose`]).
fn unmatched_in(folder: &Path, from: i64, to: i64) -> bool {
    file_time_follows() && crate::codex_started::unnamed(folder, from, to)
}

/// Whether a file's time follows what is written to it: on Windows a Codex
/// transcript's can stay at its creation while Codex appends (measured).
#[cfg(not(test))]
fn file_time_follows() -> bool {
    !cfg!(windows)
}

#[cfg(test)]
thread_local! {
    /// The platform whose rules this test runs.
    pub(crate) static FILE_TIME_FOLLOWS: std::cell::Cell<bool> = const { std::cell::Cell::new(!cfg!(windows)) };
}

#[cfg(test)]
fn file_time_follows() -> bool {
    FILE_TIME_FOLLOWS.with(std::cell::Cell::get)
}

/// The conversation of a file a terminal's Codex has open, by its own first
/// line: one of that folder, never Plyloft's own intake.
#[cfg(any(target_os = "macos", windows))]
fn named_by(path: &Path, cwd: &Path) -> Option<(String, i64)> {
    let (id, started) = crate::codex_sessions::session_of(path, cwd)?;
    let own = uuid::Uuid::parse_str(&id).ok()?.to_string() == id
        && path.file_name()?.to_str()?.ends_with(&format!("-{id}.jsonl"))
        && !crate::intake::rollout_is_intake(path);
    own.then_some((id, started))
}

/// The CLI conversation ids every running tile is in, in every workspace.
fn live_cli_ids() -> HashSet<String> {
    let live: Vec<(PathBuf, String)> = store().lock().live.values().cloned().collect();
    let mut files: HashMap<PathBuf, Vec<SessionRow>> = HashMap::new();
    let mut ids = HashSet::new();
    for (path, row_id) in live {
        let rows = files.entry(path.clone()).or_insert_with(|| load(&path).file.sessions);
        if let Some(id) = rows.iter().find(|r| r.id == row_id).and_then(|r| r.cli_session_id.clone()) {
            ids.insert(id);
        }
    }
    ids
}

/// R2-S1: an unclaimed interactive Codex rollout in the tile's folder,
/// written since the tile started — never Plyloft's own intake.
fn codex_unclaimed_since(codex: &Path, row: &SessionRow) -> bool {
    let cwd = Path::new(&row.cwd);
    let claimed = live_cli_ids();
    // 1.179.0: written since, by the file's time or its last line's
    // (`codex_written_since`). Every rollout is looked at (`filter` then
    // `any` would stop at the first): the lengths stay current for the next
    // look.
    let written: Vec<PathBuf> = crate::codex_sessions::rollout_paths(&codex.join("sessions"))
        .into_iter()
        .filter(|path| codex_written_since(path, row.started_at))
        .collect();
    crate::codex_started::look(codex);
    written.into_iter().any(|path| {
        crate::codex_sessions::session_of(&path, cwd).is_some_and(|(id, _)| !claimed.contains(&id)) && whose(&path) != Whose::Plyloft
    })
}

/// 1.179.0: the Codex sessions claimed by this record's tiles that have
/// ended, each with when its tile ended (the latest, when several did).
fn ended_codex_claims(rows: &[SessionRow]) -> HashMap<String, i64> {
    let mut ended: HashMap<String, i64> = HashMap::new();
    for r in rows.iter().filter(|r| r.kind == SessionKind::Codex) {
        if let (Some(id), Some(at)) = (r.cli_session_id.as_deref(), r.ended_at) {
            let slot = ended.entry(id.to_string()).or_insert(at);
            *slot = (*slot).max(at);
        }
    }
    ended
}

/// Whether a tile may be in another conversation than its own (`own`, at
/// `own_file`), by the file its Codex holds open. `look` opens the others.
fn codex_elsewhere(held: Option<Result<Option<PathBuf>, ()>>, own: Option<&str>, own_file: Option<&Path>, look: impl FnOnce() -> bool) -> bool {
    match (held, own) {
        (Some(Ok(Some(now_in))), Some(_)) => own_file.and_then(|f| f.canonicalize().ok()).is_none_or(|f| f != now_in),
        (Some(Ok(Some(_))), None) => true,
        // Codex writes nothing before the first message.
        (Some(Ok(None)), None) => false,
        _ => look(),
    }
}

/// M2: an unclaimed interactive Codex rollout in the tile's folder, written
/// since the tile started, that either started after the tile's own (and
/// after the tile: `/new`, a `codex` run outside) or was written later than
/// the tile's own (`/resume` of an older one).
///
/// 1.179.0: a rollout another tile of this record claimed and that tile has
/// since closed (`ended`) is set aside while it was last written no later
/// than that tile ended and no later than this tile's own.
/// Otherwise a second Codex tile opened and closed in the same folder left
/// the first "can't tell" for good. Written after the other tile closed
/// (this tile resumed it), or after this tile's own (the other tile's claim
/// was wrong and this tile is in it), or at a time that can't be read, it
/// still counts: then it may be this tile's. On a Mac the files' dates say
/// when (card 3.2a: of another conversation nothing past its first line is
/// read). On Windows a Codex rollout's mtime doesn't advance as turns are
/// appended, so there the last lines' own times do.
fn codex_written_elsewhere(
    codex: &Path,
    row: &SessionRow,
    own: &str,
    own_file: &Path,
    ended: &HashMap<String, i64>,
) -> bool {
    let cwd = Path::new(&row.cwd);
    let own_started = crate::codex_sessions::session_of(own_file, cwd).map_or(i64::MIN, |(_, s)| s);
    let own_written = mtime_ms(own_file).unwrap_or(i64::MIN);
    let last_written = |path: &Path| if file_time_follows() { mtime_ms(path) } else { crate::codex_sessions::last_line_at(path) };
    let own_last: std::cell::OnceCell<Option<i64>> = std::cell::OnceCell::new();
    let claimed = live_cli_ids();
    let paths = crate::codex_sessions::rollout_paths(&codex.join("sessions"));
    crate::codex_started::look(codex);
    paths.into_iter().any(|path| {
        if path == own_file {
            return false;
        }
        // Stat first: nothing last written before the tile started matters
        // (1.179.0: by the file's time or, where that stays put, its last
        // line's: `codex_written_since`).
        if !codex_written_since(&path, row.started_at) {
            return false;
        }
        let written = mtime_ms(&path).unwrap_or(i64::MIN);
        let Some((id, started)) = crate::codex_sessions::session_of(&path, cwd) else { return false };
        if id == own || claimed.contains(&id) {
            return false;
        }
        if let Some(&at) = ended.get(&id) {
            let last = last_written(&path);
            let own_at = *own_last.get_or_init(|| last_written(own_file));
            if let (Some(last), Some(own_at)) = (last, own_at) {
                if last <= at && last <= own_at {
                    return false;
                }
            }
        }
        // 1.179.0: on Windows both files' times can stay at their creation,
        // so "written later than the tile's own" is also read from the lines
        // (the Mac keeps the file times, which follow the writes there).
        let later = written > own_written
            || (!file_time_follows()
                && match (last_written(&path), *own_last.get_or_init(|| last_written(own_file))) {
                    (Some(last), Some(own_at)) => last > own_at,
                    // A time that can't be read: it may be the later one.
                    _ => true,
                });
        ((started > own_started && started >= row.started_at) || later) && whose(&path) != Whose::Plyloft
    })
}

/// S3: with no per-process file to say which conversation a Claude tile is
/// in — another transcript in its project folder written since the tile
/// started, that no running tile holds.
fn claude_written_elsewhere(claude: &Path, row: &SessionRow, own: &str) -> bool {
    let claimed = live_cli_ids();
    claude_project_dirs(claude, Path::new(&row.cwd)).into_iter().any(|dir| {
        let Ok(entries) = std::fs::read_dir(&dir) else { return false };
        entries.flatten().any(|entry| {
            let path = entry.path();
            let Some(id) = path.file_name().and_then(|n| n.to_str()).and_then(|n| n.strip_suffix(".jsonl")) else {
                return false;
            };
            id != own && !claimed.contains(id) && mtime_ms(&path).is_some_and(|w| w >= row.started_at)
        })
    })
}

/// Tests: the live links are one process-wide map, so every test module
/// that touches them takes this lock.
#[cfg(test)]
pub(crate) fn serial_for_tests() -> parking_lot::MutexGuard<'static, ()> {
    static LOCK: parking_lot::Mutex<()> = parking_lot::const_mutex(());
    LOCK.lock()
}

/// Tests: link a PTY to a row as a running tile would be.
#[cfg(test)]
pub fn link_for_tests(path: &Path, pty_id: &str, row_id: &str) {
    store().lock().live.insert(pty_id.to_string(), (path.to_path_buf(), row_id.to_string()));
}

/// Tests: forget the live links.
#[cfg(test)]
pub fn reset_for_tests() {
    *store().lock() = Store::default();
    entered().lock().clear();
    spawned().lock().clear();
    crate::codex_started::reset_for_tests();
    FILE_TIME_FOLLOWS.with(|f| f.set(!cfg!(windows)));
}
