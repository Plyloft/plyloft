//! The Wall (3.5): the files that changed in a chat's folder since it began,
//! and the change of one of them. Git answers and nothing is written.
//!
//! A file is there when it was saved after the chat began, or is in a commit
//! made here since. What a pull, a Sync or another branch brought is nobody's
//! work of now. One that is gone and in no commit can't be dated, and is said
//! apart. Who changed a file can't be known, and isn't said.

use crate::copy_git::GitArgs;
use crate::git::{DiffChangeKind, DiffHunk, FileDiff};
use crate::project_config::ProjectConfigStore;
use crate::terminal_sessions::SessionRow;
use serde::Serialize;
use std::collections::{BTreeSet, HashMap};
use std::path::{Component, Path};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::State;

const BUDGET: Duration = Duration::from_secs(10);
const MAX_LIST: usize = 8 * 1024 * 1024;
const MAX_FILES: usize = 500;
/// As the panel beside the chat: a longer file isn't for reading here.
const MAX_FILE: u64 = 1024 * 1024;
const MAX_LINES: usize = 5_000;
/// Of one question to Git, for a command line has an end.
const COMMITS: usize = 200;

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Changed {
    /// From the chat's folder, with `/`.
    path: String,
    kind: DiffChangeKind,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Changes {
    /// The commit its folder was at when the chat began.
    base: String,
    count: usize,
    /// The first [`MAX_FILES`].
    files: Vec<Changed>,
    /// Gone, and in no commit: Git can't say since when.
    undated: Vec<String>,
    /// Changed before the chat began, in no commit, and not since.
    before: Vec<String>,
    /// When it began, in seconds.
    since: i64,
    /// Nothing was left out of the lists.
    whole: bool,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FileChange {
    Lines { file: FileDiff },
    /// It looks like it holds keys (`is_likely_secret`): only its name is said.
    Secret,
    NotText,
    TooLarge,
    Empty,
    Same,
}

/// Only commands that read, as `wall_read::git`.
fn git(at: &Path, args: &[&str], until: Instant) -> Option<String> {
    let left = until.checked_duration_since(Instant::now()).filter(|d| !d.is_zero())?;
    let mut command = crate::platform::git_command_from_afar(at);
    command
        .args(["-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false", "-c", "core.quotePath=false"])
        // The person's own, which would change what is read here.
        .args(["-c", "diff.relative=false", "-c", "log.showSignature=false"])
        .git_args(args)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_TERMINAL_PROMPT", "0");
    let out = crate::worktrees::run_bounded_output_capped(&mut command, left, MAX_LIST).ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// When the conversation of this terminal began: opened again, it is the same
/// one. `since`: when this terminal was opened.
fn began(rows: &[SessionRow], pty_id: &str, since: i64) -> i64 {
    let Some(id) = rows.iter().find(|r| r.pty_id.as_deref() == Some(pty_id)).and_then(|r| r.cli_session_id.as_deref()) else {
        return since;
    };
    let its = rows.iter().filter(|r| r.cli_session_id.as_deref() == Some(id));
    its.map(|r| r.started_at).min().map_or(since, |first| first.min(since))
}

/// One step of the folder's own history (`git reflog`), the latest first.
struct Step<'a> {
    commit: &'a str,
    at: i64,
    did: &'a str,
}

fn steps(text: &str) -> Vec<Step<'_>> {
    let step = |line: &'_ str| -> Option<(usize, usize, i64)> {
        let (commit, rest) = line.split_once('\t')?;
        let (when, _) = rest.split_once('\t')?;
        let at = when.rsplit_once("@{")?.1.strip_suffix('}')?.parse().ok()?;
        Some((commit.len(), when.len(), at))
    };
    text.lines()
        .filter_map(|line| step(line).map(|(c, w, at)| Step { commit: &line[..c], at, did: &line[c + w + 2..] }))
        .collect()
}

fn made_here(did: &str) -> bool {
    ["commit", "cherry-pick", "revert"].iter().any(|start| did.starts_with(start))
}

fn millis(at: SystemTime) -> i64 {
    at.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

/// When it was last written, or put there. `None`: it is gone.
fn touched(file: &Path) -> Option<i64> {
    let meta = std::fs::symlink_metadata(file).ok()?;
    let written = meta.modified().map_or(0, millis);
    #[cfg(unix)]
    let put = std::os::unix::fs::MetadataExt::ctime(&meta).saturating_mul(1000) + 999;
    #[cfg(not(unix))]
    let put = meta.created().map_or(0, millis);
    Some(written.max(put))
}

/// A copy inside the project's folder is another place.
fn elsewhere(path: &str) -> bool {
    let first = path.split('/').next().unwrap_or(path);
    path.ends_with('/') || first == crate::worktrees::WORKTREES_DIR || crate::worktrees::LEGACY_WORKTREES_DIRS.contains(&first)
}

/// `None`: no Git, or it couldn't say.
fn read(at: &Path, since: i64) -> Option<Changes> {
    let until = Instant::now() + BUDGET;
    let since = since.div_euclid(1000);
    let prefix = git(at, &["rev-parse", "--show-prefix"], until)?.trim_end_matches(['\r', '\n']).to_string();
    let head = git(at, &["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], until);
    let log = if head.is_some() { git(at, &["log", "-g", "--date=unix", "--format=%H%x09%gd%x09%gs", "HEAD", "--"], until)? } else { String::new() };
    let steps = steps(&log);
    let then = steps.iter().position(|s| s.at <= since);
    let nothing = || git(at, &["hash-object", "-t", "tree", "--stdin"], until).map(|t| t.trim().to_string());
    let base = match (&head, then, steps.last()) {
        (None, ..) => nothing()?,
        (_, Some(i), _) => steps[i].commit.to_string(),
        (_, None, Some(first)) if first.did.starts_with("commit (initial)") => nothing()?,
        (_, None, Some(first)) => first.commit.to_string(),
        (Some(head), None, None) => head.trim().to_string(),
    };

    let mut paths = BTreeSet::new();
    let mut new = BTreeSet::new();
    let (mut undated, mut before) = (Vec::new(), Vec::new());
    let status = ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames", "--ignore-submodules=all", "--", "."];
    for entry in git(at, &status, until)?.split('\0') {
        let Some((what, path)) = entry.split_at_checked(3) else { continue };
        let Some(path) = path.strip_prefix(&prefix) else { continue };
        if elsewhere(path) {
            continue;
        }
        if what.starts_with("??") {
            new.insert(path.to_string());
        }
        match touched(&at.join(path)) {
            // Made and gone, never in a commit.
            None if what.starts_with('A') => {}
            None => undated.push(path.to_string()),
            Some(when) if when < since * 1000 => before.push(path.to_string()),
            Some(_) => {
                paths.insert(path.to_string());
            }
        }
    }
    let commits: Vec<&str> = steps[..then.unwrap_or(steps.len())].iter().filter(|s| made_here(s.did)).map(|s| s.commit).collect();
    for some in commits.chunks(COMMITS) {
        let mut show = vec!["show", "--format=", "--name-only", "--no-renames", "--ignore-submodules=all", "-z"];
        show.extend(some);
        show.push("--");
        let names = git(at, &show, until)?;
        let its = names.split('\0').map(|p| p.trim_start_matches('\n')).filter(|p| !p.is_empty());
        paths.extend(its.filter_map(|p| p.strip_prefix(&prefix)).filter(|p| !elsewhere(p)).map(str::to_string));
    }
    // One in a commit made since is known.
    undated.retain(|p| !paths.contains(p));
    let whole = undated.len().max(before.len()) <= MAX_FILES;
    undated.truncate(MAX_FILES);
    before.truncate(MAX_FILES);
    if paths.is_empty() {
        return Some(Changes { base, count: 0, files: Vec::new(), undated, before, since, whole });
    }

    // Changed and put back is no change.
    let diff = git(at, &["diff", "--raw", "--numstat", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", "--ignore-submodules=all", &base, "--", "."], until)?;
    let mut kinds: HashMap<&str, DiffChangeKind> = HashMap::new();
    let mut differ = HashMap::new();
    let mut parts = diff.split('\0');
    while let Some(part) = parts.next() {
        if part.starts_with(':') {
            let kind = match part.chars().last() {
                Some('A') => DiffChangeKind::Added,
                Some('D') => DiffChangeKind::Removed,
                _ => DiffChangeKind::Modified,
            };
            kinds.insert(parts.next().unwrap_or(""), kind);
        } else if let [plus, minus, path] = part.splitn(3, '\t').collect::<Vec<_>>()[..] {
            differ.insert(path, (plus, minus) != ("0", "0"));
        }
    }
    let mut files = Vec::new();
    for path in paths {
        let whole = format!("{prefix}{path}");
        let kind = match kinds.get(whole.as_str()) {
            // Git no longer follows it, and it is still there.
            Some(DiffChangeKind::Removed) if new.contains(&path) => DiffChangeKind::Modified,
            Some(DiffChangeKind::Modified) if differ.get(whole.as_str()) != Some(&true) => continue,
            Some(kind) => *kind,
            None if new.contains(&path) => DiffChangeKind::Added,
            None => continue,
        };
        files.push(Changed { path, kind });
    }
    let count = files.len();
    files.truncate(MAX_FILES);
    Some(Changes { base, count, files, undated, before, since, whole: whole && count <= MAX_FILES })
}

/// All of `text` as lines that are new.
fn all_new(path: &str, text: &str) -> FileDiff {
    let count = text.lines().count() as u32;
    let mut body: String = text.lines().map(|l| format!("+{l}\n")).collect();
    if !text.ends_with('\n') {
        body.push_str("\\ No newline at end of file\n");
    }
    let hunk = DiffHunk { header: format!("@@ -0,0 +1,{count} @@"), old_start: 0, old_lines: 0, new_start: 1, new_lines: count, body };
    FileDiff { path: path.into(), old_path: None, kind: DiffChangeKind::Added, hunks: vec![hunk] }
}

fn read_file(at: &Path, base: &str, path: &str) -> Option<FileChange> {
    let inside = !path.is_empty() && Path::new(path).components().all(|c| matches!(c, Component::Normal(_)));
    if !inside || !matches!(base.len(), 40 | 64) || !base.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    if crate::project_setup::is_likely_secret(path) {
        return Some(FileChange::Secret);
    }
    let until = Instant::now() + BUDGET;
    let file = at.join(path);
    let now = std::fs::symlink_metadata(&file).ok();
    let before = git(at, &["cat-file", "-s", &format!("{base}:./{path}")], until).and_then(|s| s.trim().parse::<u64>().ok());
    if now.as_ref().map_or(0, |m| m.len()).max(before.unwrap_or(0)) > MAX_FILE {
        return Some(FileChange::TooLarge);
    }
    let only = format!(":(literal){path}");
    let text = git(at, &["diff", "--no-color", "--no-renames", "--no-ext-diff", "--no-textconv", "--relative", base, "--", &only], until)?;
    let followed = git(at, &["ls-files", "-z", "--", &only], until)?;
    // One Git doesn't follow isn't in what it compares.
    if followed.is_empty() && now.as_ref().is_some_and(|m| m.is_file()) && before.is_none() {
        let bytes = std::fs::read(&file).ok()?;
        return Some(match String::from_utf8(bytes) {
            Ok(text) if text.is_empty() => FileChange::Empty,
            Ok(text) if text.lines().count() > MAX_LINES => FileChange::TooLarge,
            Ok(text) if !text.contains('\0') => FileChange::Lines { file: all_new(path, &text) },
            _ => FileChange::NotText,
        });
    }
    let Some(mut its) = crate::git::parse_unified_diff(&text).into_iter().next() else {
        return Some(if now.as_ref().is_some_and(|m| !m.is_file()) { FileChange::NotText } else { FileChange::Same });
    };
    its.path = path.to_string();
    its.old_path = None;
    if its.hunks.is_empty() {
        let binary = text.lines().any(|l| l.starts_with("Binary files "));
        return Some(match (binary, its.kind) {
            (true, _) => FileChange::NotText,
            (_, DiffChangeKind::Added | DiffChangeKind::Removed) => FileChange::Empty,
            _ => FileChange::Same,
        });
    }
    if its.hunks.iter().map(|h| h.body.lines().count()).sum::<usize>() > MAX_LINES {
        return Some(FileChange::TooLarge);
    }
    Some(FileChange::Lines { file: its })
}

#[tauri::command(async)]
pub fn chat_changes(configs: State<'_, ProjectConfigStore>, workspace_id: String, pty_id: String, cwd: String, since: i64) -> Option<Changes> {
    let record = configs.workspace_dir(&workspace_id).join(crate::terminal_sessions::FILE_NAME);
    let rows = crate::terminal_sessions::load(&record).file.sessions;
    read(Path::new(&cwd), began(&rows, &pty_id, since))
}

#[tauri::command(async)]
pub fn chat_change_file(cwd: String, base: String, path: String) -> Option<FileChange> {
    read_file(Path::new(&cwd), &base, &path)
}

#[cfg(test)]
#[path = "chat_changes_tests.rs"]
mod tests;
