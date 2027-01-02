//! Plyloft's git in a copy runs only on the project's own repository.
//!
//! A copy (`<project>/.plyloft-worktrees/<id>`) is a linked worktree: small
//! files in it and in its git folder say where the repository is. Which one
//! it must be is known from the project the copy lies in, so that is what
//! [`apply`] gives git, through its environment, for every git and `gh`
//! Plyloft starts in a copy. When the copy no longer agrees with its project
//! git gets no repository at all, and its own error carries [`CHANGED`].
//!
//! Only files are read, no process is started. In any folder that isn't in a
//! copy, a person's own checkout first, git finds its repository as always.
//!
//! `platform::git_command` takes the folder, so a call can't leave this out;
//! `every_git_names_its_folder` finds the ones that go around it.
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

mod args;
mod config;
pub(crate) mod forget;
pub(crate) mod restore;
pub(crate) mod ship;
mod submodules;
pub(crate) use args::{add_all, belongs, copies_are_listed_in, moves_a_branch, own_branch, GitArgs};
pub(crate) use submodules::{links as submodule_links, may_go, only_here as submodules_with_work_only_here, uncommitted as uncommitted_in_submodules};

use crate::platform::canonicalize;
use crate::worktrees::{is_worktrees_dir_name, SHARED_TARGET_DIR, TRASH_DIR};

/// What git is given in the place of a repository, so its error carries it;
/// [`said`] takes it out again.
pub(crate) const CHANGED: &str = "This copy’s link to its project has changed, so Plyloft ran no Git in it.";
/// The same, before a chat, a Builder, the checks or Try it.
pub(crate) const NOT_STARTED: &str = "This copy’s link to its project has changed, so Plyloft started nothing in it.";
/// The window's mark (`backendMarks.ts`): which copy Restore the link is for.
pub(crate) const LINK_PREFIX: &str = "PLY_COPY_LINK_V1:";

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Own {
    /// The copy itself, its own git folder and the project's, resolved.
    pub(crate) top: PathBuf,
    pub(crate) git_dir: PathBuf,
    pub(crate) common: PathBuf,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum At {
    /// Not in a copy.
    Elsewhere,
    /// The copy's folder isn't there.
    Gone,
    Copy(Own),
    /// Git no longer has this copy's folder (the project forgot it). It is
    /// still told that one and no other, and says so itself.
    Forgotten(Own),
    Changed,
}

/// Points `command`, a git or a `gh` that runs in `dir`, at the repository of
/// the project when `dir` is in a copy. Anywhere, its own cleanup leaves the
/// records of the project's copies alone.
pub(crate) fn apply(command: &mut Command, dir: &Path) {
    args::set(command, args::EVERYWHERE);
    match at(dir) {
        At::Elsewhere => {}
        At::Copy(own) | At::Forgotten(own) => {
            // Git for Windows doesn't take `\\?\` in all of these.
            let plain = |p: &Path| crate::platform::display_path(p);
            command.env("GIT_DIR", plain(&own.git_dir)).env("GIT_COMMON_DIR", plain(&own.common)).env("GIT_WORK_TREE", plain(&own.top));
            args::set(command, args::SETTINGS);
        }
        // It can't start there; if the folder comes back meanwhile, git is refused.
        At::Gone => refuse(command, CHANGED),
        At::Changed => {
            log::warn!("git: the copy {} no longer agrees with its project", dir.display());
            refuse(command, CHANGED);
        }
    }
}

/// Git then finds no repository, and its error is `why`: under what is no
/// folder, or with a letter no name can have, so nobody can make one there.
/// Git for Windows takes about 215 bytes; the folders' own paths don't count.
fn refuse(command: &mut Command, why: &str) {
    let nowhere = if cfg!(windows) { format!("<{why}>") } else { format!("/dev/null/{why}") };
    command.env("GIT_DIR", nowhere).env_remove("GIT_COMMON_DIR").env_remove("GIT_WORK_TREE");
}

/// Plyloft's own sentence in what a git run in `dir` printed, when it was
/// refused here: never inside git's "not a git repository", which reads as a
/// folder that is no repository.
pub(crate) fn said(dir: &Path, stderr: &str) -> Option<String> {
    if stderr.contains(CHANGED) {
        return Some(marked(dir, CHANGED));
    }
    if args::too_long(stderr) {
        return Some(args::TOO_LONG.to_string());
    }
    // Git had the short one; the person gets which branch, and what to do.
    stderr.contains(args::WRONG_BRANCH).then(|| own_branch(dir).err().unwrap_or_else(|| args::WRONG_BRANCH.to_string()))
}

fn marked(dir: &Path, sentence: &str) -> String {
    let given = std::path::absolute(dir).unwrap_or_else(|_| dir.to_path_buf());
    let Some((_, top)) = copy_of(&given).or_else(|| canonicalize(&given).ok().as_deref().and_then(copy_of)) else {
        return sentence.to_string();
    };
    format!("{LINK_PREFIX}{}\n{sentence}", serde_json::json!({ "copy": crate::platform::display_path(&top) }))
}

/// Before a chat, a Builder, the checks or Try it starts in `dir`.
pub(crate) fn may_start(dir: &Path) -> Result<(), String> {
    if at(dir) == At::Changed { Err(marked(dir, NOT_STARTED)) } else { Ok(()) }
}

/// After a write in a copy: that its folder is still its own.
pub(crate) fn still_its_own(dir: &Path) -> Result<(), String> {
    if at(dir) != At::Changed {
        return Ok(());
    }
    log::error!("git: the copy {} changed its link while Plyloft worked in it", dir.display());
    Err(marked(dir, CHANGED))
}

pub(crate) fn at(dir: &Path) -> At {
    let given = std::path::absolute(dir).unwrap_or_else(|_| dir.to_path_buf());
    let climbs = given.components().any(|c| c == Component::ParentDir);
    let real = canonicalize(&given).ok();
    // As it is written, and resolved: a copy is a copy by either name.
    let Some((project, top)) = (!climbs).then(|| copy_of(&given)).flatten().or_else(|| real.as_deref().and_then(copy_of)) else {
        return At::Elsewhere;
    };
    if top.symlink_metadata().is_err_and(|e| e.kind() == ErrorKind::NotFound) {
        return At::Gone;
    }
    // Resolved, as all git is given.
    let Some(top) = top.parent().and_then(|root| canonicalize(root).ok()).and_then(|root| Some(root.join(top.file_name()?))) else {
        return At::Changed;
    };
    let link = top.join(".git");
    if !link.symlink_metadata().is_ok_and(|meta| meta.is_file()) {
        return At::Changed;
    }
    let Some(git_dir) = pointed(&link) else { return At::Changed };
    if git_dir.symlink_metadata().is_err_and(|e| e.kind() == ErrorKind::NotFound) {
        return match forgotten(&project, &git_dir) {
            Some(common) => At::Forgotten(Own { top, git_dir: common.join("worktrees").join(git_dir.file_name().unwrap_or_default()), common }),
            None => At::Changed,
        };
    }
    match own(&project, &git_dir) {
        Some((git_dir, common)) => At::Copy(Own { top, git_dir, common }),
        None => At::Changed,
    }
}

/// The project's repository, when a `git_dir` that isn't there would be one
/// of its worktrees. Git removes the folder of them all with the last one.
fn forgotten(project: &Path, git_dir: &Path) -> Option<PathBuf> {
    let all = git_dir.parent().filter(|all| git_dir.file_name().is_some() && all.file_name() == Some("worktrees".as_ref()))?;
    let common = canonicalize(all.parent()?).ok()?;
    let real = common.join("worktrees").symlink_metadata().map_or(true, |meta| meta.is_dir()) && common == repository(project)?;
    real.then_some(common)
}

/// The project a copy lies in, and the copy: the innermost one. By name
/// alone, in either case of letters (`is_worktrees_dir_name`).
fn copy_of(path: &Path) -> Option<(PathBuf, PathBuf)> {
    let parts: Vec<Component> = path.components().collect();
    let root = parts.iter().rposition(|c| c.as_os_str().to_str().is_some_and(is_worktrees_dir_name))?;
    let mut last = root + 1;
    if parts.get(last)?.as_os_str() == TRASH_DIR {
        last += 1;
    }
    if parts.get(last)?.as_os_str() == SHARED_TARGET_DIR {
        return None;
    }
    Some((parts[..root].iter().collect(), parts[..=last].iter().collect()))
}

/// `file`, only when it is a plain one: no read here ever waits on it.
fn open(file: &Path) -> std::io::Result<std::fs::File> {
    let mut plain = std::fs::OpenOptions::new();
    plain.read(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::custom_flags(&mut plain, libc::O_NONBLOCK);
    let opened = plain.open(file)?;
    if opened.metadata()?.is_file() { Ok(opened) } else { Err(ErrorKind::InvalidInput.into()) }
}

fn text(file: &Path) -> std::io::Result<String> {
    std::io::read_to_string(open(file)?)
}

/// Where a `.git` file points.
fn pointed(link: &Path) -> Option<PathBuf> {
    let said = text(link).ok()?;
    let to = said.strip_prefix("gitdir:")?.trim();
    (!to.is_empty()).then(|| link.parent().unwrap_or(link).join(to))
}

/// The folder a linked worktree's git folder shares with the others.
fn shared(git_dir: &Path) -> Option<PathBuf> {
    let file = git_dir.join("commondir");
    if !file.symlink_metadata().ok()?.is_file() {
        return None;
    }
    canonicalize(git_dir.join(text(&file).ok()?.trim())).ok()
}

/// The repository of a project, resolved: a plain checkout, a linked
/// worktree, a submodule, a folder inside one of them, or itself in a copy.
fn repository(project: &Path) -> Option<PathBuf> {
    match at(project) {
        At::Copy(own) => return Some(own.common),
        At::Changed | At::Forgotten(_) | At::Gone => return None,
        At::Elsewhere => {}
    }
    let link = project.ancestors().map(|d| d.join(".git")).find(|l| l.exists())?;
    if link.is_dir() {
        return canonicalize(link).ok();
    }
    let git_dir = pointed(&link)?;
    if git_dir.join("commondir").exists() { shared(&git_dir) } else { canonicalize(git_dir).ok() }
}

/// `git_dir` and the project's repository, both resolved, when the one is a
/// worktree of the other and nothing in it leads elsewhere.
fn own(project: &Path, git_dir: &Path) -> Option<(PathBuf, PathBuf)> {
    let expected = repository(project)?;
    let real = canonicalize(git_dir).ok()?;
    if real.parent()? != expected.join("worktrees") || shared(&real)? != expected || !plain(&real) || !config::harmless(&real, &expected) {
        return None;
    }
    // Git writes a commit's line and the branch through these.
    if let Some(branch) = text(&real.join("HEAD")).ok()?.trim().strip_prefix("ref:") {
        for side in [expected.clone(), expected.join("logs")] {
            let mut path = side;
            for part in Path::new(branch.trim()).components() {
                let Component::Normal(part) = part else { return None };
                path.push(part);
                match path.symlink_metadata() {
                    Ok(meta) if meta.is_symlink() => return None,
                    Ok(_) => {}
                    Err(e) if e.kind() == ErrorKind::NotFound => break,
                    Err(_) => return None,
                }
            }
        }
    }
    Some((real, expected))
}

/// No link, and nothing a read would wait on, in a worktree's git folder.
/// Submodules' own repositories are left out: they aren't this one.
fn plain(dir: &Path) -> bool {
    plain_until(dir, Instant::now() + SETTLES)
}

fn plain_until(dir: &Path, until: Instant) -> bool {
    let look = || {
        for entry in std::fs::read_dir(dir)? {
            let (entry, kind) = match entry.and_then(|e| e.file_type().map(|k| (e, k))) {
                Ok(found) => found,
                // Git removed it meanwhile.
                Err(e) if e.kind() == ErrorKind::NotFound => continue,
                Err(e) => return Err(e),
            };
            if kind.is_symlink() || waits(kind) || kind.is_dir() && entry.file_name() != "modules" && !plain_until(&entry.path(), until) {
                return Ok(false);
            }
        }
        Ok(true)
    };
    settled(until, look).unwrap_or_else(|e| e.kind() == ErrorKind::NotFound)
}

/// How long what git is removing may be denied.
const SETTLES: Duration = Duration::from_millis(20);

/// `look`, again while it is denied: Windows says so of a file that is being
/// deleted, until it is gone. One still denied stays so. The window's own
/// thread doesn't wait.
fn settled<T>(until: Instant, look: impl Fn() -> std::io::Result<T>) -> std::io::Result<T> {
    let waits = std::thread::current().name() != Some("main");
    loop {
        match look() {
            Err(e) if e.kind() == ErrorKind::PermissionDenied && waits && Instant::now() < until => std::thread::sleep(Duration::from_millis(1)),
            told => return told,
        }
    }
}

#[cfg(unix)]
fn waits(kind: std::fs::FileType) -> bool {
    std::os::unix::fs::FileTypeExt::is_fifo(&kind)
}
#[cfg(not(unix))]
fn waits(_: std::fs::FileType) -> bool {
    false
}

#[cfg(test)]
#[path = "copy_git_tests.rs"]
mod tests;
#[cfg(test)]
#[path = "copy_git_ship_tests.rs"]
mod ship_tests;
#[cfg(test)]
#[path = "copy_git_stay_tests.rs"]
pub(crate) mod stay_tests;
