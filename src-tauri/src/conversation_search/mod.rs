//! 1.188.0: searching inside past Claude and Codex conversations (⌘K's
//! History scope).
//!
//! - **Nothing is copied.** The CLIs' own files are read at search time, read
//!   only. No index, no cache, no file of Plyloft's: the words typed and the
//!   words found go to the window and nowhere else, never to a log (none of
//!   the types that hold them is `Debug`). The window drops them when the
//!   search closes.
//! - **Which conversations.** Those Resume… lists (`terminal_sessions`): of a
//!   project's own folder and its copies' without a card, on every Claude
//!   account and in Codex, of any age. Not a card's Builder, a subagent, a
//!   planning conversation, or a folder that is no project of Plyloft's.
//! - **What is looked at.** Only what the person or the AI wrote
//!   (`words.rs`). One conversation gives one result: the first message that
//!   has every word.
//! - **How.** Two threads at a low priority, the most recently used
//!   conversation first, and results in that order. A new search stops the one
//!   before at its next piece of file.

mod fold;
mod scan;
mod secret_open;
mod words;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc};

use parking_lot::Mutex;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::codex_sessions::{normalized, RolloutFolders};
use crate::history_search::HistoryScope;
use crate::terminal_sessions as sessions;
use crate::terminal_sessions::{CliHomes, ListedSession, SessionKind, SessionRow, TitleSource};
use crate::workspace::WorkspaceStore;
use fold::Query;
use scan::{Outcome, Stop, Vendor};
use words::Who;

const THREADS: usize = 2;
/// Conversations shown at most for one search.
pub const HITS_MAX: usize = 100;

pub const HIT_EVENT: &str = "conversation-search://hit";
pub const DONE_EVENT: &str = "conversation-search://done";

/// A conversation the words were found in.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    /// The window's own number for the search: an older one's is dropped.
    pub search_id: u64,
    pub kind: SessionKind,
    pub cli_session_id: String,
    pub workspace_id: String,
    /// The folder it ran in, where it resumes.
    pub cwd: String,
    /// `cwd` is one of the project's copies.
    pub in_copy: bool,
    pub title: Option<String>,
    pub title_source: Option<TitleSource>,
    who: Who,
    /// The whole message unless very long, not masked yet: the window masks
    /// it, then cuts (`conversationExcerpt.ts`), and keeps only that.
    pub excerpt: String,
    /// The message was too long to give whole, and was cut here.
    pub more_before: bool,
    pub more_after: bool,
    /// When it was said (unix ms), if the file says it.
    pub said_at: Option<i64>,
    /// When the conversation was last written.
    pub updated_at: i64,
    /// The Claude account it resumes on (`None`: Main, and Codex).
    pub account: Option<String>,
    pub live_pty_id: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DoneStatus {
    Completed,
    /// [`HITS_MAX`] were found; the rest wasn't looked at.
    Capped,
}

/// A search that ended by itself; one that was stopped says nothing.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Done {
    pub search_id: u64,
    pub status: DoneStatus,
    pub total: usize,
    /// Conversations that couldn't be read, or not to the end.
    pub unread: usize,
    /// A folder of conversations couldn't be opened at all.
    pub folder_unread: bool,
}

// ── What is searched ─────────────────────────────────────────────────────

struct Folder {
    workspace_id: String,
    path: PathBuf,
    in_copy: bool,
}

struct Candidate {
    at: i64,
    vendor: Vendor,
    path: PathBuf,
    /// Claude: the file's name. Codex: told by its first line.
    id: String,
    folder: usize,
}

/// Every file to look at, the most recently written first.
fn candidates(folders: &[Folder], claude: &[(Option<String>, PathBuf)], codex: Option<&Path>, stop: &AtomicBool) -> (Vec<Candidate>, bool) {
    let mut out = Vec::new();
    let mut folder_unread = false;
    // One file reached from two accounts is one conversation: by its real
    // path, as Resume… does (each folder resolved once).
    let mut seen: HashSet<PathBuf> = HashSet::new();
    for (_, home) in claude {
        for (i, folder) in folders.iter().enumerate() {
            if stop.load(Ordering::Relaxed) {
                return (Vec::new(), false);
            }
            for dir in sessions::claude_project_dirs(home, &folder.path) {
                let entries = match std::fs::read_dir(&dir) {
                    Ok(entries) => entries,
                    Err(e) => {
                        folder_unread |= e.kind() != std::io::ErrorKind::NotFound;
                        continue;
                    }
                };
                let real = crate::platform::canonicalize(&dir).unwrap_or_else(|_| dir.clone());
                for entry in entries.flatten() {
                    let path = entry.path();
                    let Some(id) = path.file_name().and_then(|n| n.to_str()).and_then(|n| n.strip_suffix(".jsonl")) else {
                        continue;
                    };
                    let Some(at) = sessions::mtime_ms(&path) else { continue };
                    if path.is_file() && seen.insert(real.join(entry.file_name())) {
                        out.push(Candidate { at, vendor: Vendor::Claude, id: id.to_string(), folder: i, path });
                    }
                }
            }
        }
    }
    if let Some(codex) = codex {
        let root = codex.join("sessions");
        folder_unread |= std::fs::read_dir(&root).is_err_and(|e| e.kind() != std::io::ErrorKind::NotFound);
        for path in crate::codex_sessions::rollout_paths(&root) {
            let Some(at) = sessions::mtime_ms(&path) else { continue };
            out.push(Candidate { at, vendor: Vendor::Codex, id: String::new(), folder: 0, path });
        }
    }
    out.sort_by(|a, b| b.at.cmp(&a.at));
    (out, folder_unread)
}

// ── The search ───────────────────────────────────────────────────────────

/// What a search needs, so tests can point it elsewhere.
struct Search {
    config_dir: PathBuf,
    homes: CliHomes,
    /// Every Claude folder with its account, Main first.
    claude: Vec<(Option<String>, PathBuf)>,
    /// (id, folder), the project in front first.
    projects: Vec<(String, PathBuf)>,
    query: Query,
    search_id: u64,
}

/// What a file gave: where it stands in the order, whose folder, what.
type Read = (usize, Option<(String, usize)>, Outcome);

fn read_one(c: &Candidate, query: &Query, stop: Stop, wants: &HashMap<PathBuf, usize>, rollouts: &RolloutFolders) -> (Option<(String, usize)>, Outcome) {
    match c.vendor {
        Vendor::Claude => {
            let place = |cwd: &str| wants.get(&normalized(Path::new(cwd))).copied();
            let outcome = scan::file(&c.path, c.vendor, query, stop, |cwd| place(cwd).is_some());
            let folder = match &outcome {
                Outcome::Found(found) => found.cwd.as_deref().and_then(place).unwrap_or(c.folder),
                _ => c.folder,
            };
            (Some((c.id.clone(), folder)), outcome)
        }
        Vendor::Codex => {
            // Its first line says whose it is: any other file stays unread.
            let Some((id, _, folder)) = rollouts.session_in(&c.path) else {
                return (None, Outcome::Nothing { unread: false });
            };
            let mut outcome = scan::file(&c.path, c.vendor, query, stop, |_| true);
            if matches!(outcome, Outcome::Found(_)) && crate::intake::rollout_is_intake(&c.path) {
                outcome = Outcome::Nothing { unread: false };
            }
            (Some((id, folder)), outcome)
        }
    }
}

/// `None` when it was stopped.
fn run(search: &Search, stop: &Arc<AtomicBool>, mut give: impl FnMut(Hit)) -> Option<Done> {
    let mut folders: Vec<Folder> = Vec::new();
    for (id, cwd) in &search.projects {
        folders.push(Folder { workspace_id: id.clone(), path: cwd.clone(), in_copy: false });
        for copy in sessions::copy_folders(&search.config_dir, id, cwd) {
            folders.push(Folder { workspace_id: id.clone(), path: copy, in_copy: true });
        }
    }
    let codex = search.homes.codex.as_deref();
    let (files, folder_unread) = candidates(&folders, &search.claude, codex, stop);
    let mut wants: HashMap<PathBuf, usize> = HashMap::new();
    for (i, folder) in folders.iter().enumerate() {
        wants.entry(normalized(&folder.path)).or_insert(i);
    }
    let paths: Vec<PathBuf> = folders.iter().map(|f| f.path.clone()).collect();
    let rollouts = RolloutFolders::new(&paths);
    let known = Known::read(search);

    let mut done = Done { search_id: search.search_id, status: DoneStatus::Completed, total: 0, unread: 0, folder_unread };
    let next = AtomicUsize::new(0);
    // The threads leave when the last result wanted was given too.
    let enough = Arc::new(AtomicBool::new(false));
    std::thread::scope(|scope| {
        let (send, receive) = mpsc::channel::<Read>();
        for _ in 0..THREADS {
            let send = send.clone();
            let (files, next, enough, wants, rollouts) = (&files, &next, &enough, &wants, &rollouts);
            scope.spawn(move || {
                stay_in_the_background();
                let halt = Stop(stop, enough);
                loop {
                    let i = next.fetch_add(1, Ordering::Relaxed);
                    let Some(file) = files.get(i) else { break };
                    if halt.now() {
                        break;
                    }
                    let (whose, outcome) = read_one(file, &search.query, halt, wants, rollouts);
                    if send.send((i, whose, outcome)).is_err() {
                        break;
                    }
                }
            });
        }
        drop(send);
        // Given in the files' order: a result never lands above one that is
        // already on screen, where the person may be about to press.
        let mut waiting: HashMap<usize, (Option<(String, usize)>, Outcome)> = HashMap::new();
        let mut turn = 0;
        let mut given = Given::default();
        'read: for (i, whose, outcome) in receive {
            waiting.insert(i, (whose, outcome));
            while let Some((whose, outcome)) = waiting.remove(&turn) {
                let file = &files[turn];
                turn += 1;
                match outcome {
                    Outcome::Stopped => break 'read,
                    Outcome::Nothing { unread } => done.unread += usize::from(unread),
                    Outcome::Found(found) => {
                        let Some((id, folder)) = whose else { continue };
                        let hit = known.hit(search, file, id, &folders[folder], *found, &mut given);
                        let Some(hit) = hit else { continue };
                        if stop.load(Ordering::Relaxed) {
                            break 'read;
                        }
                        give(hit);
                        done.total += 1;
                        if done.total >= HITS_MAX {
                            if turn < files.len() {
                                done.status = DoneStatus::Capped;
                            }
                            enough.store(true, Ordering::Relaxed);
                            break 'read;
                        }
                    }
                }
            }
        }
    });
    (!stop.load(Ordering::Relaxed)).then_some(done)
}

/// What Plyloft's own record says of the conversations, read once.
struct Known {
    /// Every workspace's rows: the account a conversation last ran on.
    rows: Vec<SessionRow>,
    by_workspace: HashMap<String, Vec<ListedSession>>,
    codex_names: Option<PathBuf>,
}

/// The results given so far, by conversation.
#[derive(Default)]
struct Given {
    ids: HashSet<(bool, String)>,
    /// Claude: a copy that goes on with an earlier conversation on another
    /// account: the earlier one's id, the folder and the title.
    copies: Vec<(String, String, Option<String>, String)>,
}

impl Known {
    fn read(search: &Search) -> Known {
        let index = search.homes.codex.as_deref().map(|c| c.join("session_index.jsonl"));
        Known {
            rows: sessions::every_record(&search.config_dir),
            by_workspace: search.projects.iter().map(|(id, _)| (id.clone(), sessions::list(&search.config_dir, id))).collect(),
            codex_names: index.filter(|p| p.is_file()),
        }
    }

    /// The result of a file, named as its tile was or as the CLI names it.
    /// `None` for a conversation already given.
    fn hit(&self, search: &Search, file: &Candidate, id: String, folder: &Folder, found: scan::Found, given: &mut Given) -> Option<Hit> {
        let claude = file.vendor == Vendor::Claude;
        if !given.ids.insert((claude, id.clone())) {
            return None;
        }
        let kind = if claude { SessionKind::Claude } else { SessionKind::Codex };
        let none = Vec::new();
        let record = self.by_workspace.get(&folder.workspace_id).unwrap_or(&none);
        let names = if claude {
            crate::session_titles::read_claude(&file.path)
        } else {
            crate::session_titles::read_codex(&file.path, self.codex_names.as_deref(), &id)
        };
        let title = sessions::recorded_title(record, kind, &id).or_else(|| sessions::listable(&names));
        let title_words = title.as_ref().map(|(t, _)| t.clone());
        if claude {
            // Continue on another account copies the conversation: the
            // earlier copy has the same words and is listed once, as in
            // Resume….
            let earlier = given.copies.iter().any(|(parent, cwd, name, child)| {
                parent == &id && *name == title_words && sessions::transferred_copy(record, cwd, child, parent, file.at)
            });
            if earlier {
                return None;
            }
            if let (Some(parent), Some(cwd)) = (names.fork_parent, names.cwd) {
                given.copies.push((parent, cwd, title_words, id.clone()));
            }
        }
        let account = if claude {
            sessions::resume_account_in(&self.rows, &search.homes, &search.claude, &folder.path, &id).account
        } else {
            None
        };
        let live_pty_id = self
            .by_workspace
            .values()
            .flatten()
            .filter(|s| s.live && s.row.kind == kind && s.row.cli_session_id.as_deref() == Some(id.as_str()))
            .max_by_key(|s| s.row.started_at)
            .and_then(|s| s.row.pty_id.clone());
        let (title, title_source) = title.unzip();
        Some(Hit {
            search_id: search.search_id,
            kind,
            cli_session_id: id,
            workspace_id: folder.workspace_id.clone(),
            cwd: folder.path.to_string_lossy().into_owned(),
            in_copy: folder.in_copy,
            title,
            title_source,
            who: found.who,
            excerpt: found.excerpt.text,
            more_before: found.excerpt.more_before,
            more_after: found.excerpt.more_after,
            said_at: found.at,
            updated_at: file.at,
            account,
            live_pty_id,
        })
    }
}

/// The search gives way to the window and to the person's own programs.
fn stay_in_the_background() {
    #[cfg(target_os = "macos")]
    // SAFETY: changes only the calling thread's class, with a value of the
    // enumeration.
    unsafe {
        libc::pthread_set_qos_class_self_np(libc::qos_class_t::QOS_CLASS_UTILITY, 0);
    }
    #[cfg(windows)]
    // SAFETY: the pseudo handle is always the calling thread's.
    unsafe {
        use windows_sys::Win32::System::Threading::{GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_BELOW_NORMAL};
        SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL);
    }
}

// ── Commands ─────────────────────────────────────────────────────────────

/// The search under way: one at a time, the one with the highest number the
/// window gave. A start or a cancel of an older one that comes late does
/// nothing.
#[derive(Default)]
pub struct ConversationSearch {
    now: Mutex<(u64, Option<Arc<AtomicBool>>)>,
}

impl ConversationSearch {
    /// Stops the one before and gives this one its own stop. `None`: a newer
    /// one started, or this one was cancelled already.
    fn begin(&self, id: u64) -> Option<Arc<AtomicBool>> {
        let mut now = self.now.lock();
        if id <= now.0 {
            return None;
        }
        let stop = Arc::new(AtomicBool::new(false));
        if let Some(before) = std::mem::replace(&mut *now, (id, Some(stop.clone()))).1 {
            before.store(true, Ordering::Relaxed);
        }
        Some(stop)
    }

    /// Stops search `id` and any older one.
    fn cancel(&self, id: u64) {
        let mut now = self.now.lock();
        if id < now.0 {
            return;
        }
        now.0 = id;
        if let Some(stop) = now.1.take() {
            stop.store(true, Ordering::Relaxed);
        }
    }
}

/// The projects searched, the one in front first, so a folder two projects
/// share reads as the one the person is in.
fn projects_of(all: Vec<(String, PathBuf)>, active: Option<&str>, scope: &HistoryScope) -> Vec<(String, PathBuf)> {
    let mut all = all;
    if let HistoryScope::Workspace(only) = scope {
        all.retain(|(id, _)| id == only);
    }
    all.sort_by_key(|(id, _)| Some(id.as_str()) != active);
    all
}

#[tauri::command]
pub fn conversation_search_start(
    app: AppHandle,
    searches: State<'_, ConversationSearch>,
    workspaces: State<'_, WorkspaceStore>,
    search_id: u64,
    query: String,
    scope: HistoryScope,
) -> Result<(), String> {
    let Some(stop) = searches.begin(search_id) else {
        return Err("a newer search was started".into());
    };
    let config_dir = app.path().app_config_dir().map_err(|e| format!("config dir: {e}"))?;
    let known = workspaces.snapshot();
    let all = known.workspaces.into_iter().map(|w| (w.id, PathBuf::from(w.cwd))).collect();
    let projects = projects_of(all, known.active_workspace_id.as_deref(), &scope);
    let Some(query) = Query::new(&query) else {
        return Err("query must be at least 2 characters".into());
    };
    std::thread::Builder::new()
        .name("conversation-search".into())
        .spawn(move || {
            stay_in_the_background();
            let homes = CliHomes::real();
            let search = Search { claude: homes.claude_all(), homes, config_dir, projects, query, search_id };
            let done = run(&search, &stop, |hit| {
                let _ = app.emit(HIT_EVENT, hit);
            });
            if let Some(done) = done {
                let _ = app.emit(DONE_EVENT, done);
            }
        })
        .map_err(|e| format!("search thread: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn conversation_search_cancel(searches: State<'_, ConversationSearch>, search_id: u64) {
    searches.cancel(search_id);
}

#[cfg(test)]
mod tests;
#[cfg(test)]
mod shown_tests;
