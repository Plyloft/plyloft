//! Git keeps a record of every worktree, with its index and its HEAD. The
//! one of a folder Plyloft took away goes by name, here: git's own `prune`
//! would take every record whose folder isn't where it was, and those of a
//! renamed project's copies are what Restore the link needs.
use std::ffi::OsString;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use super::{pointed, repository, text};
use crate::platform::canonicalize;
use crate::worktrees::TRASH_DIR;

/// Forgets the worktree Plyloft had at `folder`, once it isn't there: the
/// checkout itself, or a plain reading with its link beside it.
pub(crate) fn folder(project: &Path, folder: &Path) {
    each(project, is_at(folder));
}

/// [`folder`] for one Plyloft finds gone: a copy halfway to the trash is too,
/// and git needs its record until it is there, or back.
pub(crate) fn folder_not_trashed(project: &Path, folder: &Path) {
    let at = is_at(folder);
    each(project, |record, place| at(record, place) && !trashed(project, record));
}

/// Whether git keeps repositories of the copy at `folder` with its record.
pub(super) fn keeps_repositories(project: &Path, folder: &Path) -> bool {
    kept_with(project, folder).any(|modules| std::fs::read_dir(modules).is_ok_and(|mut inside| inside.next().is_some()))
}

fn kept_with(project: &Path, folder: &Path) -> impl Iterator<Item = PathBuf> {
    let records = repository(project).and_then(|common| std::fs::read_dir(common.join("worktrees")).ok());
    let link = real(&folder.join(".git"));
    let its = move |record: &PathBuf| text(&record.join("gitdir")).is_ok_and(|place| real(&record.join(place.trim())) == link);
    records.into_iter().flatten().flatten().map(|e| e.path()).filter(its).map(|record| record.join("modules"))
}

/// Where every branch of those repositories is, wherever the copy itself is
/// now: the same twice means no commit came to them in between.
pub(crate) fn repositories_at(project: &Path, folder: &Path) -> std::io::Result<Vec<(PathBuf, Vec<u8>)>> {
    let mut found = Vec::new();
    for modules in kept_with(project, folder) {
        repositories_in(&modules, &mut found)?;
    }
    found.sort();
    Ok(found)
}

fn repositories_in(dir: &Path, found: &mut Vec<(PathBuf, Vec<u8>)>) -> std::io::Result<()> {
    if dir.join("HEAD").is_file() {
        for name in ["HEAD", "packed-refs", "refs", "reftable"] {
            contents(&dir.join(name), found)?;
        }
        return repositories_in(&dir.join("modules"), found);
    }
    for entry in there(std::fs::read_dir(dir))?.into_iter().flatten() {
        let entry = entry?;
        if entry.file_type()?.is_dir() {
            repositories_in(&entry.path(), found)?;
        }
    }
    Ok(())
}

fn contents(path: &Path, found: &mut Vec<(PathBuf, Vec<u8>)>) -> std::io::Result<()> {
    let Some(meta) = there(path.symlink_metadata())? else { return Ok(()) };
    if meta.is_dir() {
        for entry in std::fs::read_dir(path)? {
            contents(&entry?.path(), found)?;
        }
    } else {
        let mut text = Vec::new();
        std::io::Read::read_to_end(&mut super::open(path)?, &mut text)?;
        found.push((path.to_path_buf(), text));
    }
    Ok(())
}

fn there<T>(got: std::io::Result<T>) -> std::io::Result<Option<T>> {
    match got {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        got => got.map(Some),
    }
}

fn is_at(folder: &Path) -> impl Fn(&Path, &PathBuf) -> bool {
    let mut beside = folder.file_name().unwrap_or_default().to_os_string();
    beside.push("-git");
    let own = [real(&folder.join(".git")), real(&folder.with_file_name(beside))];
    move |_, place| own.contains(place)
}

/// Forgets the worktree that holds `branch`, when its folder is gone: git
/// gives a branch to one worktree at a time.
pub(crate) fn branch(project: &Path, branch: &str) {
    each(project, |record, _| on(record).as_deref() == Some(branch));
}

/// [`branch`], but for a copy halfway to the trash.
pub(crate) fn branch_not_trashed(project: &Path, branch: &str) {
    each(project, |record, _| on(record).as_deref() == Some(branch) && !trashed(project, record));
}

/// Before a copy is made at `folder` on `branch`: git forgets what was there
/// and is gone. `Err` when the work is in a copy under another name; a second
/// copy would leave it behind.
pub(crate) fn make_room(project: &Path, folder: &Path, branch_name: &str) -> Result<(), String> {
    let all = repository(project).map(|common| common.join("worktrees")).unwrap_or_default();
    let name = |path: &Path| path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    for (copy, id) in links(project, false) {
        let record = all.join(id);
        // Its folder was renamed since git recorded it (and maybe the project).
        let renamed = name(&copy) != name(folder) && missing(&record).is_some_and(|place| place.parent().map(name) == Some(name(folder)));
        let held = on(&record);
        if !renamed && held.as_deref() != Some(branch_name) {
            continue;
        }
        if name(&copy) == name(folder) {
            super::may_start(&copy)?;
        }
        let root = crate::platform::display_path(copy.parent().unwrap_or(&copy));
        let held = held.unwrap_or_else(|| branch_name.to_string());
        return Err(if renamed {
            format!("This card’s copy, with its branch {held}, is in a folder now named “{}”. In {root}, rename that folder back to “{}”, then start the card again.", name(&copy), name(folder))
        } else {
            format!("This card’s branch, {held}, is in use by the copy in the folder “{}”, in {root}. Switch that copy to another branch, then start the card again.", name(&copy))
        });
    }
    self::folder(project, folder);
    branch(project, branch_name);
    Ok(())
}

/// The branch a worktree is on.
fn on(record: &Path) -> Option<String> {
    Some(text(&record.join("HEAD")).ok()?.trim().strip_prefix("ref: refs/heads/")?.to_string())
}

/// Forgets `record`, the git folder that `link` named, once `link` is gone;
/// only when the record says that link too.
pub(crate) fn record(record: &Path, link: &Path) {
    let listed = record.parent().and_then(Path::file_name) == Some("worktrees".as_ref());
    if listed && missing(record).is_some_and(|place| place == real(link)) {
        remove(record);
    }
}

fn each(project: &Path, which: impl Fn(&Path, &PathBuf) -> bool) {
    let Some(all) = repository(project).map(|common| common.join("worktrees")) else { return };
    if !all.symlink_metadata().is_ok_and(|meta| meta.is_dir()) {
        return;
    }
    let Ok(records) = std::fs::read_dir(&all) else { return };
    for record in records.flatten().filter(|e| e.file_type().is_ok_and(|kind| kind.is_dir())).map(|e| e.path()) {
        if missing(&record).is_some_and(|place| which(&record, &place)) && !used(project, &record) {
            remove(&record);
        }
    }
}

/// Where the worktree of `record` was, when nothing is there. One git holds
/// (`locked`: being made, or on a disk that is away) is never missing.
fn missing(record: &Path) -> Option<PathBuf> {
    let place = record.join(text(&record.join("gitdir")).ok()?.trim());
    let nothing = |path: &Path| path.symlink_metadata().is_err_and(|e| e.kind() == ErrorKind::NotFound);
    (nothing(&place) && nothing(&record.join("locked"))).then(|| real(&place))
}

/// Whether one of the project's copies names this record, wherever the
/// record says that copy is.
fn used(project: &Path, record: &Path) -> bool {
    links(project, false).iter().any(|(_, id)| Some(id.as_os_str()) == record.file_name())
}

fn trashed(project: &Path, record: &Path) -> bool {
    links(project, true).iter().any(|(_, id)| Some(id.as_os_str()) == record.file_name())
}

/// The project's copies, or the ones in its trash, each with the name of the
/// record its link has.
fn links(project: &Path, trash: bool) -> Vec<(PathBuf, OsString)> {
    let roots = crate::worktrees::worktree_roots(project).into_iter().map(|root| if trash { root.join(TRASH_DIR) } else { root });
    let copies = roots.filter_map(|root| std::fs::read_dir(root).ok()).flatten().flatten().map(|copy| copy.path());
    copies.filter_map(|copy| Some((pointed(&copy.join(".git"))?.file_name()?.to_os_string(), copy))).map(|(id, copy)| (copy, id)).collect()
}

/// `path` resolved as far as it exists.
fn real(path: &Path) -> PathBuf {
    let found = path.ancestors().find_map(|dir| Some((dir, canonicalize(dir).ok()?)));
    found.and_then(|(dir, real)| Some(real.join(path.strip_prefix(dir).ok()?))).unwrap_or_else(|| path.to_path_buf())
}

/// With the folder of them all when it was the last, as git does.
fn remove(record: &Path) {
    match std::fs::remove_dir_all(record) {
        Ok(()) => drop(record.parent().map(std::fs::remove_dir)),
        Err(e) => log::warn!("git: couldn't forget the worktree {}: {e}", record.display()),
    }
}
