//! "Open a folder and write" (the Wall's first screen): a folder is looked at
//! and opened with no Git run and no file counted, so a huge one opens at once
//! and a computer without Git can open one too. What Git is needed for is
//! asked later, when a card, a copy or a team needs it, or from "Keep
//! versions…": the same look, the same sheet and the same first commit as
//! Setup's (`project_setup::{inspect, init}`), for a folder already open.

use crate::project_setup::{
    blocking, canonical, clean_project_name, display_path, find_workspace, folder_name, folder_state, head_commit, init,
    inspect, inspect_ctx, parent_folder, place_refusal, projects_folder, refused_folder, require_git, slugify,
    targets_projects_folder, FolderState, InitChoices, InitDone, InspectCtx, ProjectInspection, Tools, WorkspaceRef,
    REFUSED_PROJECTS,
};
use crate::workspace::WorkspaceStore;
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

/// What a chosen folder is, from the file system alone.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum FolderLook {
    /// The whole home folder, a disk, a system folder, the projects folder.
    Refused { words: String },
    #[serde(rename_all = "camelCase")]
    AlreadyOpen { workspace: WorkspaceRef },
    /// Inside a larger Git project, which is the one to open.
    #[serde(rename_all = "camelCase")]
    Inside { path: String, name: String, top: String, top_name: String },
    /// `git`: it has a `.git` of its own.
    Open { path: String, name: String, git: bool },
}

fn refused(dir: &Path, home: Option<&Path>, projects: Option<&Path>) -> Option<&'static str> {
    let text = |p: &Path| canonical(p).to_string_lossy().into_owned();
    refused_folder(&text(dir), home.map(text).as_deref(), projects.map(text).as_deref(), cfg!(windows)).map(|r| r.words())
}

/// The Git project `dir` is in, itself included. One at a folder that can't be
/// a project (a home folder kept in Git) doesn't count, as in `inspect`.
fn git_top(dir: &Path, home: Option<&Path>, projects: Option<&Path>) -> Option<PathBuf> {
    let top = dir.ancestors().find(|a| std::fs::symlink_metadata(a.join(".git")).is_ok())?;
    (top == dir || refused(top, home, projects).is_none()).then(|| top.to_path_buf())
}

pub fn look(path: &Path, home: Option<&Path>, projects: Option<&Path>, workspaces: &[WorkspaceRef]) -> Result<FolderLook, String> {
    if !path.is_dir() {
        return Err("That folder isn't there any more.".into());
    }
    let dir = canonical(path);
    if let Some(words) = refused(&dir, home, projects) {
        return Ok(FolderLook::Refused { words: words.into() });
    }
    if let Some(workspace) = find_workspace(workspaces, &dir) {
        return Ok(FolderLook::AlreadyOpen { workspace });
    }
    let path = dir.to_string_lossy().into_owned();
    let name = folder_name(&dir);
    Ok(match git_top(&dir, home, projects) {
        Some(top) if top != dir => FolderLook::Inside { path, name, top: top.to_string_lossy().into_owned(), top_name: folder_name(&top) },
        top => FolderLook::Open { path, name, git: top.is_some() },
    })
}

/// Where an empty project called `name` goes, `name` cleaned, or why it can't.
/// Nothing is written.
pub fn plan_new(name: &str, parent: &Path, home: Option<&Path>, projects: &Path) -> Result<(PathBuf, String), String> {
    let name = clean_project_name(name)?;
    let slug = slugify(&name)?;
    if targets_projects_folder(&name, parent, projects) {
        return Err(REFUSED_PROJECTS.into());
    }
    let dest = parent.join(&slug);
    if let Some(words) = place_refusal(parent, &dest, home) {
        return Err(words.into());
    }
    if let Some(top) = git_top(&canonical(parent), home, Some(projects)) {
        return Err(format!("That folder is inside another Git project, “{}”. Choose another place.", folder_name(&top)));
    }
    match folder_state(&dest) {
        FolderState::Empty | FolderState::Missing => Ok((dest, name)),
        FolderState::HasFiles => Err(format!("There's already a folder called “{slug}” with files in it. Choose another name, or open that folder.")),
        FolderState::NotAFolder => Err(format!("There's already a file called “{slug}” there. Choose another name.")),
    }
}

/// An empty folder for a new project, `name` as it was typed. One that is
/// there already is used only when nothing is in it.
pub fn make_new(name: &str, parent: &Path, home: Option<&Path>, projects: &Path, workspaces: &[WorkspaceRef]) -> Result<FolderLook, String> {
    let (dest, name) = plan_new(name, parent, home, projects)?;
    // Made before and nothing written in it: that project, not a second one.
    if let Some(workspace) = find_workspace(workspaces, &canonical(&dest)) {
        return Ok(FolderLook::AlreadyOpen { workspace });
    }
    if let Err(e) = std::fs::create_dir(&dest) {
        // Somebody made it meanwhile: only an empty one is used.
        if folder_state(&dest) != FolderState::Empty {
            return Err(format!("Plyloft couldn't make the folder ({e})."));
        }
    }
    Ok(FolderLook::Open { path: canonical(&dest).to_string_lossy().into_owned(), name, git: false })
}

/// Whether Plyloft can bring the files of an open project back.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Versions {
    /// Git has at least one saved version.
    Kept,
    /// No Git here, or Git with nothing saved yet.
    None,
    /// The folder is a Git project, and Git doesn't work on this computer.
    NoGit,
    /// The folder isn't there, or Git didn't answer: nothing is claimed.
    Unknown,
}

pub fn versions(dir: &Path, home: Option<&Path>, projects: Option<&Path>, git: impl FnOnce() -> Option<Tools>) -> Versions {
    if !dir.is_dir() {
        return Versions::Unknown;
    }
    let dir = canonical(dir);
    if git_top(&dir, home, projects).is_none() {
        return Versions::None;
    }
    let Some(tools) = git() else { return Versions::NoGit };
    if head_commit(&tools, &dir).is_some() {
        return Versions::Kept;
    }
    // No commit at HEAD, or Git wouldn't answer: an unborn branch has a name.
    match crate::project_setup::head_branch(&tools, &dir) {
        Some(_) if crate::project_setup::local_branches(&tools, &dir).is_empty() => Versions::None,
        _ => Versions::Unknown,
    }
}

/// The open project itself isn't a reason to refuse its first version.
fn ctx_for(mut ctx: InspectCtx, workspace_id: &str) -> InspectCtx {
    ctx.workspaces.retain(|w| w.id != workspace_id);
    ctx
}

fn folder_of(app: &AppHandle, workspace_id: &str) -> Result<PathBuf, String> {
    let all = app.state::<WorkspaceStore>().everything().workspaces;
    all.into_iter().find(|w| w.id == workspace_id).map(|w| PathBuf::from(w.cwd)).ok_or_else(|| "That project isn't in Plyloft any more.".into())
}

#[tauri::command]
pub async fn folder_open_look(app: AppHandle, path: String) -> Result<FolderLook, String> {
    blocking(move || {
        let ctx = inspect_ctx(&app);
        look(Path::new(&path), ctx.home.as_deref(), ctx.projects_folder.as_deref(), &ctx.workspaces)
    })
    .await
}

/// "Start an empty one", while the name is typed: where it goes, as shown.
#[tauri::command]
pub async fn folder_open_new_look(app: AppHandle, name: String, parent: Option<String>) -> Result<String, String> {
    blocking(move || {
        let projects = projects_folder(&app);
        let home = inspect_ctx(&app).home;
        let parent = parent.map(PathBuf::from).unwrap_or_else(|| projects.clone());
        plan_new(&name, &parent, home.as_deref(), &projects).map(|(dest, _)| display_path(&dest, home.as_deref()))
    })
    .await
}

/// "Start an empty one": the folder, and nothing in it.
#[tauri::command]
pub async fn folder_open_new(app: AppHandle, name: String, parent: Option<String>) -> Result<FolderLook, String> {
    blocking(move || {
        // A name that can't be used makes no projects folder either.
        slugify(&clean_project_name(&name)?)?;
        let parent = parent_folder(&app, parent)?;
        let ctx = inspect_ctx(&app);
        make_new(&name, &parent, ctx.home.as_deref(), &projects_folder(&app), &ctx.workspaces)
    })
    .await
}

#[tauri::command]
pub async fn folder_versions(app: AppHandle, workspace_id: String) -> Result<Versions, String> {
    blocking(move || {
        let ctx = inspect_ctx(&app);
        let git = || crate::shell_env::get().git_works().then(Tools::production);
        Ok(versions(&folder_of(&app, &workspace_id)?, ctx.home.as_deref(), ctx.projects_folder.as_deref(), git))
    })
    .await
}

/// What a first version would save: Setup's own look.
#[tauri::command]
pub async fn folder_versions_look(app: AppHandle, workspace_id: String) -> Result<ProjectInspection, String> {
    blocking(move || {
        require_git()?;
        inspect(&folder_of(&app, &workspace_id)?, &ctx_for(inspect_ctx(&app), &workspace_id))
    })
    .await
}

/// The first version, after the person's yes in the same sheet as Setup's.
#[tauri::command]
pub async fn folder_versions_start(app: AppHandle, workspace_id: String, choices: InitChoices) -> Result<InitDone, String> {
    blocking(move || {
        require_git()?;
        init(&folder_of(&app, &workspace_id)?, &choices, &ctx_for(inspect_ctx(&app), &workspace_id))
    })
    .await
}

#[cfg(test)]
#[path = "folder_open_tests.rs"]
mod tests;
