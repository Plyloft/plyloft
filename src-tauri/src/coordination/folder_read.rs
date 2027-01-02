//! What git says of the folder a session starts in: its project, its
//! worktree and its commit. A tile starts on the window's own thread, so git
//! has [`LIMIT`] in all; past it the git is killed, the log says so, and the
//! session starts with what is known, as in a folder git says nothing of.
//!
//! A Claude or Codex tile has it read ahead ([`Ahead`]) in its own check,
//! which the window doesn't wait on. A shell tile has no check: only the limit.

use crate::copy_git::GitArgs as _;
use super::{folder_project, git_answer, git_project, project_folder, ProjectContext, SpawnProject};
use crate::worktrees::{run_bounded_output_under, BoundedFailure, FetchRegistry};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::time::{Duration, Instant};

/// For all it asks git, one after the other.
pub(super) const LIMIT: Duration = Duration::from_secs(2);
/// A check whose tile never started is forgotten.
const KEPT: Duration = Duration::from_secs(30);
const MAX_KEPT: usize = 128;

/// Every git started here; the exit cleanup kills them with the fetches
/// (`worktrees::kill_active_fetches`).
pub(crate) static GITS: FetchRegistry = FetchRegistry::refusing_with("Plyloft is quitting; git was not asked about a folder");

#[derive(Debug, Clone)]
pub(crate) struct FolderRead {
    pub(super) project: Result<ProjectContext, String>,
    pub(super) head: Option<String>,
}

enum Said {
    Folder(PathBuf),
    Project(Result<ProjectContext, String>),
    Head(Option<String>),
}

pub(super) fn read(workspace_id: &str, cwd: &Path, limit: Option<Duration>) -> FolderRead {
    let git = crate::shell_env::try_get().and_then(|env| env.working_git());
    read_with(workspace_id, cwd, git, limit, &GITS)
}

/// Read on a thread of its own: a program stuck in the system can't always be
/// killed at once, and the folder itself can be the one that doesn't answer.
/// What comes past the limit reaches nobody.
fn read_with(workspace_id: &str, cwd: &Path, git: Option<String>, limit: Option<Duration>, gits: &'static FetchRegistry) -> FolderRead {
    let until = limit.map(|limit| Instant::now() + limit);
    let left = move || until.map_or(Duration::MAX, |until| until.saturating_duration_since(Instant::now()));
    let (tell, said) = channel();
    let (ws, folder) = (workspace_id.to_owned(), cwd.to_owned());
    std::thread::spawn(move || {
        let folder = match project_folder(&ws, &folder) {
            Ok(folder) => folder,
            Err(error) => return drop(tell.send(Said::Project(Err(error)))),
        };
        let _ = tell.send(Said::Folder(folder.clone()));
        let late = std::cell::Cell::new(false);
        let ask = |args: &[&str]| {
            let mut command = crate::platform::git_command_by(git.as_deref()?, &folder);
            command.git_args(args);
            // Out of time already: not started only to be killed.
            if late.get() || left().is_zero() {
                late.set(true);
                return None;
            }
            match run_bounded_output_under(&mut command, left(), gits) {
                Ok(output) => git_answer(output),
                Err(why) => {
                    late.set(matches!(why, BoundedFailure::TimedOut));
                    None
                }
            }
        };
        let project = git_project(&ws, &folder, ask);
        if late.get() {
            return;
        }
        let _ = tell.send(Said::Project(Ok(project.unwrap_or_else(|| folder_project(&ws, &folder)))));
        let head = ask(&["rev-parse", "HEAD"]);
        if !late.get() {
            let _ = tell.send(Said::Head(head));
        }
    });

    let mut folder = cwd.to_owned();
    let mut project = None;
    let over = loop {
        let next = match until {
            Some(_) => said.recv_timeout(left()),
            None => said.recv().map_err(|_| RecvTimeoutError::Disconnected),
        };
        match next {
            Ok(Said::Folder(at)) => folder = at,
            Ok(Said::Project(Err(error))) => return FolderRead { project: Err(error), head: None },
            Ok(Said::Project(Ok(read))) => project = Some(read),
            Ok(Said::Head(head)) => {
                let project = project.unwrap_or_else(|| folder_project(workspace_id, &folder));
                return FolderRead { project: Ok(project), head };
            }
            Err(over) => break over,
        }
    };
    let what = if project.is_some() { "the commit of its folder" } else { "the project of its folder" };
    log::warn!("a session starts without {what}: git didn't answer within {} ms ({over:?})", limit.unwrap_or_default().as_millis());
    FolderRead { project: Ok(project.unwrap_or_else(|| folder_project(workspace_id, &folder))), head: None }
}

/// Read by a tile's check for the tile of that id alone, once.
#[derive(Default)]
pub(crate) struct Ahead(parking_lot::Mutex<HashMap<String, Kept>>);

struct Kept {
    workspace_id: String,
    cwd: PathBuf,
    at: Instant,
    read: FolderRead,
}

impl Ahead {
    pub(crate) fn read(&self, pty: &str, workspace_id: &str, cwd: &Path) {
        if crate::pty_tile_id::valid_tile_id(pty).is_ok() {
            self.keep(pty, workspace_id, cwd, read(workspace_id, cwd, Some(LIMIT)));
        }
    }

    /// Never a failure: the start reads again.
    fn keep(&self, pty: &str, workspace_id: &str, cwd: &Path, read: FolderRead) {
        if read.project.is_err() {
            return;
        }
        let mut kept = self.0.lock();
        kept.retain(|_, k| k.at.elapsed() < KEPT);
        if kept.len() < MAX_KEPT {
            kept.insert(pty.to_owned(), Kept { workspace_id: workspace_id.to_owned(), cwd: cwd.to_owned(), at: Instant::now(), read });
        }
    }

    /// Only for the same tile in the same folder of the same project.
    pub(crate) fn take(&self, pty: &str, project: &SpawnProject) -> Option<FolderRead> {
        let kept = self.0.lock().remove(pty)?;
        let SpawnProject::Project { workspace_id, cwd } = project else { return None };
        (kept.workspace_id == *workspace_id && kept.cwd == *cwd && kept.at.elapsed() < KEPT).then_some(kept.read)
    }
}

#[cfg(test)]
pub(super) mod checks;
