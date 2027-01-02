//! Restore the link: a copy's link to its project, put back as git makes it.
use std::path::{Path, PathBuf};

use super::{at, config, copy_of, pointed, repository, At};
use crate::platform::canonicalize;

/// Where a worktree's git folder says the shared one is.
const COMMON: &str = "../..";

/// Writes back what git itself writes for `copy`: its `.git` file, and
/// `commondir` and `gitdir` in its git folder; settings of its own that aren't a
/// worktree's are set aside in that folder. Each only when it is wrong, and
/// nothing of the work is touched. `Err` says what is still in the way.
///
/// A project that was renamed or moved left the links of all its copies
/// naming the same folder, which isn't there: those are restored with it,
/// each as if it were pressed for. How many were.
pub(crate) fn restore(copy: &Path) -> Result<usize, String> {
    let gone = names_a_missing(copy);
    one(copy)?;
    let project = canonicalize(copy).ok().as_deref().and_then(copy_of).map(|(project, _)| project);
    let (Some(gone), Some(project)) = (gone, project) else { return Ok(1) };
    let copies = crate::worktrees::worktree_roots(&project).into_iter().filter_map(|root| std::fs::read_dir(root).ok()).flatten().flatten();
    let same = copies.map(|entry| entry.path()).filter(|other| names_a_missing(other).as_ref() == Some(&gone));
    Ok(1 + same.filter(|other| one(other).inspect_err(|why| log::warn!("git: {} stays as it is: {why}", other.display())).is_ok()).count())
}

/// The project's git folder that the copy's link names, when it isn't there.
fn names_a_missing(copy: &Path) -> Option<PathBuf> {
    let common = pointed(&copy.join(".git"))?.parent()?.parent()?.to_path_buf();
    common.symlink_metadata().is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound).then_some(common)
}

fn one(copy: &Path) -> Result<(), String> {
    match at(copy) {
        At::Copy(_) => return Ok(()),
        At::Elsewhere | At::Gone => return Err("This folder isn't a copy with a changed link, so there was nothing to restore.".into()),
        At::Changed | At::Forgotten(_) => {}
    }
    let real = canonicalize(copy).map_err(|e| format!("Plyloft couldn't open the copy: {e}"))?;
    let (project, top) = copy_of(&real).ok_or("This folder isn't one of the project's copies.")?;
    let common = repository(&project).ok_or("Plyloft couldn't read the project's own repository, so it changed nothing.")?;
    let link = top.join(".git");
    if link.symlink_metadata().is_ok_and(|m| !m.is_file()) {
        return Err("This copy has a whole repository, or a link, where its own small .git file was. Plyloft changed nothing. Move that .git out of the copy, then press Restore the link again.".into());
    }
    let git_dir = own_git_dir(&common, &top)
        .ok_or("The project no longer has the Git data of this copy, so its link can't be restored. The files in the copy are untouched.")?;
    if pointed(&link).and_then(|to| canonicalize(to).ok()).as_deref() != Some(&git_dir) {
        put(&link, &format!("gitdir: {}\n", crate::platform::display_path(&git_dir).replace('\\', "/")))?;
    }
    // Git forgets a copy recorded where nothing is.
    if !records(&git_dir, &top) {
        put(&git_dir.join("gitdir"), &format!("{}\n", crate::platform::display_path(&link).replace('\\', "/")))?;
    }
    if super::shared(&git_dir).as_ref() != Some(&common) {
        put(&git_dir.join("commondir"), &format!("{COMMON}\n"))?;
    }
    if !config::harmless(&git_dir, &common) {
        let aside = (1..).map(|n| git_dir.join(format!("config.worktree.set-aside-{n}"))).find(|p| p.symlink_metadata().is_err());
        crate::platform::rename(&git_dir.join("config.worktree"), &aside.expect("a free name"))
            .map_err(|e| format!("Plyloft couldn't set this copy's own Git settings aside: {e}"))?;
    }
    if at(&top) == At::Changed {
        return Err(format!(
            "Something else in this copy's Git data isn't as Git makes it (a link to another place), and Plyloft can't put that back by itself. The files in the copy are untouched. Look in {}.",
            crate::platform::display_path(&git_dir)
        ));
    }
    Ok(())
}

/// The folder in the project's `worktrees` that is this copy's: the one git
/// recorded it in, else the one of the same name. A real folder, not a link.
fn own_git_dir(common: &Path, top: &Path) -> Option<PathBuf> {
    let all = common.join("worktrees");
    let real = |dir: PathBuf| canonicalize(&dir).ok().filter(|r| *r == dir && r.is_dir());
    let named = top.file_name().map(|name| all.join(name)).and_then(real);
    if let Some(named) = named.as_ref().filter(|dir| records(dir, top) && !taken(dir, top)) {
        return Some(named.clone());
    }
    let mut found = std::fs::read_dir(&all).ok()?.flatten().filter_map(|e| real(e.path())).filter(|dir| records(dir, top));
    match (found.next(), found.next()) {
        // Never one that another copy uses, whatever its record says.
        (Some(one), None) => Some(one).filter(|dir| !taken(dir, top)),
        (Some(_), Some(_)) => None,
        // Its own record changed too: the name is what is left, unless
        // another copy uses that folder.
        (None, _) => named.filter(|dir| !taken(dir, top)),
    }
}

/// Whether `git_dir` is recorded as this copy's.
fn records(git_dir: &Path, top: &Path) -> bool {
    super::text(&git_dir.join("gitdir")).is_ok_and(|text| {
        let to = git_dir.join(text.trim());
        to.file_name() == Some(".git".as_ref()) && to.parent().and_then(|p| canonicalize(p).ok()).as_deref() == Some(top)
    })
}

/// Whether another copy that is still there points at `git_dir`.
fn taken(git_dir: &Path, top: &Path) -> bool {
    let Some(siblings) = top.parent().and_then(|root| std::fs::read_dir(root).ok()) else { return true };
    siblings.flatten().map(|e| e.path()).any(|copy| {
        copy != top && pointed(&copy.join(".git")).and_then(|to| canonicalize(to).ok()).as_deref() == Some(git_dir)
    })
}

/// Hard rule 3: a file beside it, then a rename; a link there is replaced.
fn put(file: &Path, text: &str) -> Result<(), String> {
    use std::io::Write;
    let dir = file.parent().ok_or("no folder")?;
    let write = || -> std::io::Result<()> {
        let mut new = tempfile::NamedTempFile::new_in(dir)?;
        new.write_all(text.as_bytes())?;
        #[cfg(unix)]
        std::fs::set_permissions(new.path(), std::os::unix::fs::PermissionsExt::from_mode(0o644))?;
        new.persist(file).map(drop).map_err(|e| e.error)
    };
    write().map_err(|e| format!("Plyloft couldn't write the copy's link: {e}"))
}

/// *Restore the link*, on the person's press (`copyLink.ts`).
#[tauri::command]
pub async fn copy_link_restore(app: tauri::AppHandle, copy: String) -> Result<usize, String> {
    use tauri::Manager;
    let projects = app.state::<crate::workspace::WorkspaceStore>().snapshot().workspaces;
    let known = move |copy: &Path| projects.iter().any(|w| canonicalize(&w.cwd).is_ok_and(|project| copy.starts_with(project)));
    tauri::async_runtime::spawn_blocking(move || {
        let copy = PathBuf::from(copy);
        if !canonicalize(&copy).is_ok_and(|real| known(&real)) {
            return Err("This copy isn't in a project open in Plyloft.".to_string());
        }
        restore(&copy)
    })
    .await
    .map_err(|e| format!("Plyloft couldn't finish restoring the link: {e}"))?
}
