use super::*;
use crate::project_setup::{GitState, InspectOutcome, ScanLimits};
use std::fs;
use std::sync::Arc;

struct World {
    _tmp: tempfile::TempDir,
    root: PathBuf,
}

impl World {
    fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let root = canonical(tmp.path());
        fs::create_dir_all(root.join("home/Projects")).unwrap();
        fs::write(root.join("gitconfig"), "[user]\n\tname = Test Person\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n").unwrap();
        Self { _tmp: tmp, root }
    }
    fn home(&self) -> PathBuf {
        self.root.join("home")
    }
    fn projects(&self) -> PathBuf {
        self.home().join("Projects")
    }
    fn folder(&self, name: &str) -> PathBuf {
        let dir = self.projects().join(name);
        fs::create_dir_all(&dir).unwrap();
        dir
    }
    fn look(&self, path: &Path, open: &[WorkspaceRef]) -> FolderLook {
        look(path, Some(&self.home()), Some(&self.projects()), open).unwrap()
    }
    fn tools(&self) -> Tools {
        let (global, ceiling) = (self.root.join("gitconfig"), self.root.parent().unwrap().to_path_buf());
        Tools {
            git: Arc::new(move || {
                let mut c = crate::platform::git_without_folder();
                c.env("GIT_CONFIG_GLOBAL", &global).env("GIT_CONFIG_NOSYSTEM", "1").env("GIT_CEILING_DIRECTORIES", &ceiling);
                c.env_remove("GIT_DIR").env_remove("GIT_WORK_TREE").env_remove("GIT_INDEX_FILE");
                c
            }),
            gh: None,
            path: std::env::var("PATH").unwrap_or_default(),
        }
    }
    fn versions(&self, dir: &Path, git: bool) -> Versions {
        versions(dir, Some(&self.home()), Some(&self.projects()), || git.then(|| self.tools()))
    }
    fn ctx(&self, open: Vec<WorkspaceRef>) -> InspectCtx {
        InspectCtx { tools: self.tools(), home: Some(self.home()), projects_folder: Some(self.projects()), workspaces: open, limits: ScanLimits::REAL }
    }
}

fn open(id: &str, dir: &Path) -> WorkspaceRef {
    WorkspaceRef { id: id.into(), name: "Notes".into(), cwd: dir.to_string_lossy().into_owned() }
}

#[test]
fn a_plain_folder_opens_with_nothing_written_in_it() {
    let w = World::new();
    let dir = w.folder("notes");
    fs::write(dir.join("a.txt"), "a").unwrap();
    assert!(matches!(w.look(&dir, &[]), FolderLook::Open { name, git: false, .. } if name == "notes"));
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
}

#[test]
fn the_folders_refused_today_are_refused_with_the_same_words() {
    let w = World::new();
    assert_eq!(w.look(&w.home(), &[]), FolderLook::Refused { words: crate::project_setup::REFUSED_HOME.into() });
    assert_eq!(w.look(&w.projects(), &[]), FolderLook::Refused { words: REFUSED_PROJECTS.into() });
    #[cfg(unix)]
    assert_eq!(w.look(Path::new("/"), &[]), FolderLook::Refused { words: crate::project_setup::REFUSED_ROOT.into() });
    assert!(look(&w.home().join("gone"), None, None, &[]).is_err());
}

#[test]
fn a_folder_inside_a_project_names_the_whole_one_and_a_home_kept_in_git_does_not_count() {
    let w = World::new();
    let shop = w.folder("shop");
    let web = w.folder("shop/web");
    fs::create_dir(shop.join(".git")).unwrap();
    assert!(matches!(w.look(&web, &[]), FolderLook::Inside { top_name, name, .. } if top_name == "shop" && name == "web"));
    assert!(matches!(w.look(&shop, &[]), FolderLook::Open { git: true, .. }));
    fs::create_dir(w.home().join(".git")).unwrap();
    let notes = w.folder("notes");
    assert!(matches!(w.look(&notes, &[]), FolderLook::Open { git: false, .. }));
    assert_eq!(w.versions(&notes, true), Versions::None);
}

#[test]
fn one_already_open_is_found() {
    let w = World::new();
    let dir = w.folder("notes");
    assert!(matches!(w.look(&dir, &[open("a", &dir)]), FolderLook::AlreadyOpen { workspace } if workspace.id == "a"));
}

#[test]
fn an_empty_one_is_made_and_one_with_files_is_left_alone() {
    let w = World::new();
    let make = |name: &str| make_new(name, &w.projects(), Some(&w.home()), &w.projects(), &[]);
    assert!(matches!(make("Café Menu"), Ok(FolderLook::Open { name, git: false, path }) if name == "Café Menu" && path.ends_with("cafe-menu")));
    assert!(plan_new("later", &w.projects(), Some(&w.home()), &w.projects()).is_ok());
    assert!(!w.projects().join("later").exists(), "a look makes nothing");
    // Still empty: it is the same one.
    assert!(make("Café Menu").is_ok());
    let there = [open("a", &w.projects().join("cafe-menu"))];
    let again = make_new("Café Menu", &w.projects(), Some(&w.home()), &w.projects(), &there);
    assert!(matches!(again, Ok(FolderLook::AlreadyOpen { workspace }) if workspace.id == "a"), "never a second project there");
    let full = w.folder("full");
    fs::write(full.join("a"), "a").unwrap();
    assert!(make("full").unwrap_err().contains("already a folder called “full”"));
    fs::write(w.projects().join("file"), "a").unwrap();
    assert!(make("file").is_err());
    assert!(make("…").is_err());
    fs::create_dir(full.join(".git")).unwrap();
    assert!(make_new("in", &full, Some(&w.home()), &w.projects(), &[]).unwrap_err().contains("inside another Git project, “full”"));
    assert!(!full.join("in").exists());
}

#[test]
fn versions_are_kept_only_once_something_is_saved() {
    let w = World::new();
    let dir = w.folder("notes");
    fs::write(dir.join("a.txt"), "a").unwrap();
    // Without Git on the computer, a plain folder is still told from a project.
    assert_eq!(w.versions(&dir, false), Versions::None);
    assert!((w.tools().git)().current_dir(&dir).args(["init", "-q", "-b", "main"]).status().unwrap().success());
    assert_eq!(w.versions(&dir, false), Versions::NoGit);
    assert_eq!(w.versions(&dir, true), Versions::None);
    init(&dir, &InitChoices::default(), &w.ctx(vec![])).unwrap();
    assert_eq!(w.versions(&dir, true), Versions::Kept);
    assert_eq!(w.versions(&dir.join("gone"), true), Versions::Unknown);
}

#[test]
fn an_open_project_gets_its_first_version_and_another_ones_folder_does_not() {
    let w = World::new();
    let dir = w.folder("notes");
    fs::write(dir.join("a.txt"), "a").unwrap();
    fs::write(dir.join(".env"), "SECRET=1").unwrap();
    let its = ctx_for(w.ctx(vec![open("a", &dir)]), "a");
    let found = inspect(&dir, &its).unwrap();
    assert_eq!((found.outcome, &found.git), (InspectOutcome::NotARepo, &GitState::NotRepo));
    assert_eq!(found.secrets.len(), 1);
    // Setup's own rule stands for a folder that is somebody else's.
    assert!(init(&dir, &InitChoices::default(), &ctx_for(w.ctx(vec![open("a", &dir)]), "b")).unwrap_err().contains("already in Plyloft"));
    let done = init(&dir, &InitChoices { leave_out: vec![".env".into()], ..Default::default() }, &its).unwrap();
    assert!(done.initialised);
    assert_eq!(w.versions(&dir, true), Versions::Kept);
}
