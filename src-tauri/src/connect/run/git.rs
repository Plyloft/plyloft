//! What lets a Codex chat of a team commit in its own copy without asking:
//! the folders of git a card's Codex gets (`builder::codex_git_grants`), and
//! no others. Never `main`, the hooks, the config or another copy's index.
//!
//! They go as Codex's own setting for its workspace-write sandbox, not as
//! `--add-dir`: with that one Codex 0.180.0 ends at once when the person has
//! it read-only, or before the folder is trusted. The setting is only read
//! where the sandbox is workspace-write already. It chooses no sandbox and
//! changes no approval, so elsewhere the chat asks as before.
use super::{Part, Room, Run, Slot};
use std::path::Path;

const KEY: &str = "writable_roots";

impl Run {
    /// Whether that place is a Codex that commits in the team's copy.
    pub(super) fn commits(&self, slot: &Slot) -> bool {
        self.codex_commits && !slot.closed && slot.part == Part::Worker && slot.provider == "Codex"
    }
}

impl Room {
    /// The same for the chat `id`: git's `packed-refs` stays closed to it, so
    /// it hears with each task that git may say so of a commit that is there.
    pub(in crate::connect) fn run_commits(&self, id: &str) -> bool {
        self.run.as_ref().is_some_and(|run| run.holding(id).is_some_and(|s| run.commits(s)))
    }
}

/// Empty, and why in the log, where the folders can't be given: the chat then
/// asks before it commits. `home`: the person's Codex folder.
pub(super) fn flags(dir: &Path, home: &Path) -> Vec<String> {
    match roots(dir, home) {
        Ok(roots) if roots.is_empty() => vec![],
        Ok(roots) => vec!["-c".into(), setting(&roots)],
        Err(why) => {
            log::info!("connect: Codex in {} asks before it commits ({why})", dir.display());
            vec![]
        }
    }
}

/// JSON's strings are TOML's too, a Windows path's `\` included.
fn setting(roots: &[String]) -> String {
    format!("sandbox_workspace_write.{KEY}={}", serde_json::json!(roots))
}

fn roots(dir: &Path, home: &Path) -> Result<Vec<String>, String> {
    let own = dir.ancestors().map(|d| d.join(".codex")).chain([home.to_path_buf()]);
    for file in own.map(|d| d.join("config.toml")) {
        match std::fs::read_to_string(&file) {
            // The setting takes the place of theirs, which stays.
            Ok(text) if text.contains(KEY) => return Err("the person has folders of their own there".into()),
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(format!("Codex's settings can't be read: {e}")),
            _ => {}
        }
    }
    // Resolved there, and compared with the project's: taken as they are.
    crate::builder::codex_git_grants(dir)
}

#[cfg(test)]
mod checks {
    use super::*;

    fn project() -> (tempfile::TempDir, std::path::PathBuf) {
        let top = tempfile::tempdir().unwrap();
        let repo = top.path().join("p");
        std::fs::create_dir(&repo).unwrap();
        let git = |args: &[&str]| crate::git::run(&repo, args).unwrap();
        git(&["init", "-q", "-b", "main"]);
        git(&["-c", "user.email=t@example.com", "-c", "user.name=T", "commit", "--allow-empty", "-q", "-m", "first"]);
        git(&["worktree", "add", "-q", "-b", "plyloft/copy-a-team-codex", ".plyloft-worktrees/a"]);
        git(&["worktree", "add", "-q", "-b", "mine", "../mine"]);
        (top, repo)
    }
    fn given(flags: &[String]) -> Vec<String> {
        let table: toml::Table = toml::from_str(&flags[1]).unwrap();
        table["sandbox_workspace_write"][KEY].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_owned()).collect()
    }

    #[test]
    fn it_gets_the_folders_of_a_card_and_no_others() {
        let (top, repo) = project();
        let home = top.path().join("home");
        let copy = repo.join(".plyloft-worktrees/a");
        let got = flags(&copy, &home);
        assert_eq!((got.len(), got[0].as_str()), (2, "-c"));
        let git = crate::platform::canonicalize(repo.join(".git")).unwrap();
        let want = ["worktrees/a", "objects", "refs/heads/plyloft", "logs/refs/heads/plyloft"]
            .map(|d| crate::platform::canonicalize(git.join(d)).unwrap().to_string_lossy().into_owned());
        assert_eq!(given(&got), want);
        assert!(!got.iter().any(|a| a.starts_with("--") || a.contains("sandbox_mode") || a.contains("approval")));
        // The project itself, a branch of the person's own, not a repository.
        for dir in [&repo, &top.path().join("mine"), &top.path().to_path_buf()] {
            assert!(flags(dir, &home).is_empty(), "{}", dir.display());
        }
    }

    #[test]
    fn folders_the_person_set_are_never_replaced() {
        let (top, repo) = project();
        let (home, copy) = (top.path().join("home"), repo.join(".plyloft-worktrees/a"));
        for at in [home.clone(), copy.join(".codex")] {
            std::fs::create_dir_all(&at).unwrap();
            let file = at.join("config.toml");
            std::fs::write(&file, "[sandbox_workspace_write]\nwritable_roots = [\"/w\"]\n").unwrap();
            assert!(flags(&copy, &home).is_empty());
            // Any other setting of theirs stays beside it.
            std::fs::write(&file, "[sandbox_workspace_write]\nnetwork_access = true\n").unwrap();
            assert_eq!(flags(&copy, &home).len(), 2);
        }
    }

    #[test]
    fn a_windows_path_and_a_quote_stay_whole() {
        let roots = [r"C:\Users\me\new proj\.git\objects".to_owned(), r"\\server\share\.git".into(), "/p/it's \"x\"/.git".into()];
        assert_eq!(given(&["-c".into(), setting(&roots)]), roots);
    }
}
