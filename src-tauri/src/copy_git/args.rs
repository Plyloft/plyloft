//! What Plyloft's git is asked in a copy.
//!
//! A repository inside a copy (a submodule checked out there, or one a chat
//! made) has settings of its own. `status`, `diff` and `add` look into it
//! and go by them, so in a copy git is told to stay out: only whether it
//! moved to another commit is read, from its files. And a command that moves
//! the copy's branch runs only on that branch. People's own checkouts get
//! neither.
use std::ffi::OsStr;
use std::path::Path;
use std::process::Command;
use std::time::Duration;

use super::{at, refuse, submodules, At};

pub(super) const NOT_ITS_BRANCH: &str = "This copy isn’t on its own branch";
/// Git for Windows' own words for it: about 220 characters of `GIT_DIR`, and
/// 260 of a path of its own. One of the person's files says nothing of the
/// project's folder.
pub(super) fn too_long(stderr: &str) -> bool {
    let own = |line: &str| line.contains("unable to open loose object") || line.contains("/.git/objects/");
    stderr.contains("'$GIT_DIR' too big") || stderr.lines().any(|line| line.trim_end().ends_with(": Filename too long") && own(line))
}
pub(super) const TOO_LONG: &str = "This project's folder path is too long for Git on Windows. Move the project to a shorter path, then try again.";

/// What git is given then: short, for Git for Windows. [`super::said`] asks
/// again for the whole sentence.
pub(super) const WRONG_BRANCH: &str = "This copy isn’t on its own branch, so Plyloft changed nothing in it.";
pub(super) const NOT_ITS_BRANCH_END: &str = "then try again.";

/// Read by any git in a copy, over the person's settings and the
/// repository's: nothing looks into, or goes on to, a repository inside it.
pub(super) const SETTINGS: &[(&str, &str)] = &[
    ("diff.ignoreSubmodules", "dirty"),
    ("diff.submodule", "short"),
    ("status.submoduleSummary", "false"),
    ("submodule.recurse", "false"),
    ("fetch.recurseSubmodules", "false"),
    ("push.recurseSubmodules", "no"),
];

/// Read by any git that has a folder. After a commit or a fetch git may clean
/// up by itself (`gc`), and then forgets every worktree it can't find for
/// three months: the copies of a renamed project (`forget.rs`). Given to
/// that git alone, never written in anybody's settings.
pub(super) const EVERYWHERE: &[(&str, &str)] = &[("gc.worktreePruneExpire", "never")];

/// `settings`, after the ones the command or Plyloft's own environment has.
pub(super) fn set<K: AsRef<str>, V: AsRef<str>>(command: &mut Command, settings: &[(K, V)]) {
    let set = command.get_envs().find(|(k, _)| *k == "GIT_CONFIG_COUNT").map(|(_, v)| v.map(|v| v.to_string_lossy().into_owned()));
    let count = set.unwrap_or_else(|| std::env::var("GIT_CONFIG_COUNT").ok()).unwrap_or_default();
    // A count git itself refuses is left for git to say so.
    let Ok(from) = (if count.trim().is_empty() { Ok(0) } else { count.trim().parse::<usize>() }) else { return };
    command.env("GIT_CONFIG_COUNT", (from + settings.len()).to_string());
    for (i, (key, value)) in settings.iter().enumerate() {
        command.env(format!("GIT_CONFIG_KEY_{}", from + i), key.as_ref()).env(format!("GIT_CONFIG_VALUE_{}", from + i), value.as_ref());
    }
}

pub(crate) trait GitArgs {
    /// `args`, the subcommand first (after its `-c key=value`, if any), as a
    /// git from `platform::git_command` may run them where it is.
    fn git_args<S: AsRef<OsStr>>(&mut self, args: impl IntoIterator<Item = S>) -> &mut Self;
}

impl GitArgs for Command {
    fn git_args<S: AsRef<OsStr>>(&mut self, args: impl IntoIterator<Item = S>) -> &mut Self {
        let args: Vec<_> = args.into_iter().map(|a| a.as_ref().to_os_string()).collect();
        // Only `apply` sets it, and only in a copy.
        if !self.get_envs().any(|(k, v)| k == "GIT_COMMON_DIR" && v.is_some()) {
            return self.args(args);
        }
        let words: Vec<_> = args.iter().map(|a| a.to_string_lossy()).collect();
        let sub = subcommand(&words);
        let Some(name) = words.get(sub) else { return self.args(args) };
        let rest = &words[sub + 1..];
        let extra = match name.as_ref() {
            "status" | "diff" | "diff-index" | "diff-files" if !rest.iter().any(|a| a.starts_with("--ignore-submodules")) => {
                Some("--ignore-submodules=dirty")
            }
            "fetch" | "pull" => Some("--no-recurse-submodules"),
            _ => None,
        };
        if moves_a_branch(&words[sub..]) {
            let dir = self.get_current_dir().map(Path::to_path_buf);
            if dir.is_some_and(|dir| own_branch(&dir).is_err()) {
                refuse(self, WRONG_BRANCH);
            }
        }
        self.args(&args[..=sub]).args(extra).args(&args[sub + 1..])
    }
}

/// Where the subcommand is, past git's own options.
fn subcommand<S: AsRef<str>>(words: &[S]) -> usize {
    let mut at = 0;
    while let Some(word) = words.get(at).map(AsRef::as_ref).filter(|w| w.starts_with('-')) {
        at += if matches!(word, "-c" | "-C" | "--git-dir" | "--work-tree") { 2 } else { 1 };
    }
    at
}

/// Whether the command moves whatever `HEAD` says.
pub(crate) fn moves_a_branch<S: AsRef<str>>(args: &[S]) -> bool {
    let has = |words: &[&str]| args.iter().any(|a| words.contains(&a.as_ref()));
    match args.get(subcommand(args)).map_or("", AsRef::as_ref) {
        "commit" | "cherry-pick" | "revert" | "rebase" | "am" | "pull" | "merge" => !has(&["--abort", "--quit"]),
        "reset" => has(&["--keep", "--hard", "--soft", "--merge", "--mixed"]),
        "update-ref" => has(&["HEAD"]),
        _ => false,
    }
}

/// `Err` with the words when `dir` is in a copy whose `HEAD` isn't the branch
/// Plyloft made for it. Git follows `HEAD` to its end, and is asked here too.
pub(crate) fn own_branch(dir: &Path) -> Result<(), String> {
    let own = match at(dir) {
        At::Elsewhere | At::Gone => return Ok(()),
        At::Changed => return super::still_its_own(dir),
        // Git's own words: it has no such copy.
        At::Forgotten(_) => return submodules::read(dir, None, &["rev-parse", "--git-dir"], Duration::from_secs(30)).map(drop),
        At::Copy(own) => own,
    };
    let ask = |args: &[&str]| {
        let told = crate::platform::git_command(dir).git_args(args).output().ok().filter(|o| o.status.success())?;
        Some(String::from_utf8_lossy(&told.stdout).trim().to_string())
    };
    let head = ask(&["symbolic-ref", "--quiet", "HEAD"]);
    let branch = head.as_deref().and_then(|h| h.strip_prefix("refs/heads/"));
    let folder = own.top.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let its = |branch: &str| made_for(&folder, branch, given_to_card);
    if branch.is_some_and(its) {
        return Ok(());
    }
    log::warn!("git: {} is on {head:?}, not on a branch made for it", dir.display());
    if branch.is_none() && ["rebase-merge", "rebase-apply"].iter().any(|name| own.git_dir.join(name).is_dir()) {
        return Err(format!("{NOT_ITS_BRANCH}: a rebase is under way in it, so Plyloft changed nothing. Finish or stop the rebase, {NOT_ITS_BRANCH_END}"));
    }
    let all = ask(&["for-each-ref", "--format=%(refname)", "refs/heads"]).unwrap_or_default();
    let mut made = all.lines().filter_map(|b| b.strip_prefix("refs/heads/")).filter(|b| its(b));
    let back = match (made.next(), made.next()) {
        (Some(one), None) => one.to_string(),
        _ => "its own branch".to_string(),
    };
    let (on, stays) = match branch {
        Some(b) => (format!("it is on {b}"), format!(" What was committed on {b} stays there: bring it over if this work needs it.")),
        None => ("it is on no branch".to_string(), " If you committed there, make a branch of it first.".to_string()),
    };
    Err(format!("{NOT_ITS_BRANCH}: {on}, so Plyloft changed nothing in it.{stays} Switch it back to {back}, {NOT_ITS_BRANCH_END}"))
}

/// Whether `branch` is one Plyloft made for the copy at `top`.
pub(crate) fn belongs(top: &Path, branch: &str) -> bool {
    top.file_name().is_some_and(|folder| made_for(&folder.to_string_lossy(), branch, given_to_card))
}

/// Where the projects' own folders are, each with its list of copies.
static LISTED_IN: std::sync::OnceLock<std::path::PathBuf> = std::sync::OnceLock::new();

pub(crate) fn copies_are_listed_in(root: &Path) {
    let _ = LISTED_IN.set(root.to_path_buf());
}

/// The branches of the copies *Make it a card* gave to the card `id`. Read
/// only for a card on a copy's branch, which few are.
fn given_to_card(id: &str) -> Vec<String> {
    let Some(projects) = LISTED_IN.get().and_then(|root| std::fs::read_dir(root).ok()) else { return Vec::new() };
    projects
        .flatten()
        .filter(|project| crate::copies::registry_path(&project.path()).is_file())
        .flat_map(|project| crate::copies::load(&project.path()).copies)
        .filter(|copy| copy.card_id.as_deref() == Some(id))
        .map(|copy| copy.branch)
        .collect()
}

/// Whether Plyloft made `branch` for the copy in `folder`: the names carry
/// the same short id, whatever the title was. A card may also have the branch
/// of the copy it was made from (`given`).
pub(super) fn made_for(folder: &str, branch: &str, given: impl Fn(&str) -> Vec<String>) -> bool {
    use crate::worktrees::{branch_short_ids, is_card_branch, is_card_owned_branch};
    if !is_card_owned_branch(branch) {
        return false;
    }
    let name = branch.rsplit('/').next().unwrap_or_default();
    let is = |start: &str| name.strip_prefix(start).is_some_and(|rest| rest.is_empty() || rest.starts_with('-'));
    if crate::copies::is_copy_id(folder) {
        return is(folder);
    }
    let card = folder.strip_suffix(crate::build_both::VARIANT_SUFFIX).unwrap_or(folder);
    if !is_card_branch(branch) {
        return given(card).iter().any(|b| b == branch);
    }
    [folder, card].iter().flat_map(|id| branch_short_ids(id)).any(|id| is(&format!("card-{id}")))
}

/// `Err` for a repository inside the copy that git doesn't track: added, it
/// would be a commit nobody else can get.
fn nothing_inside(dir: &Path, limit: Duration) -> Result<(), String> {
    let others = submodules::read(dir, None, &["ls-files", "--others", "--exclude-standard", "-z"], limit)?;
    let Some(inside) = others.split('\0').find(|path| path.ends_with('/')) else { return Ok(()) };
    Err(format!(
        "{} is a Git repository of its own inside this copy, so Plyloft committed nothing. Move it out of the copy, delete it or have Git ignore it, then try again.",
        inside.trim_end_matches('/')
    ))
}

/// `git add -A` in `dir`, into `index` when it isn't the checkout's own. In a
/// copy the repositories inside it are left out, then each one git tracks is
/// recorded at the commit it is on; one git doesn't track yet is refused.
pub(crate) fn add_all(dir: &Path, index: Option<&Path>, limit: Duration) -> Result<(), String> {
    let run = |args: &[&str]| submodules::read(dir, index, args, limit);
    if !matches!(at(dir), At::Copy(_)) {
        return run(&["add", "-A"]).map(drop);
    }
    nothing_inside(dir, limit)?;
    let tracked = submodules::links(&run(&["ls-files", "--stage", "-z"])?);
    let out: Vec<String> = tracked.iter().map(|(path, _)| format!(":(exclude,literal){path}")).collect();
    let mut args = vec!["add", "-A", "--", "."];
    args.extend(out.iter().map(String::as_str));
    run(&args)?;
    if !tracked.is_empty() {
        let mut args = vec!["update-index", "--remove", "--"];
        args.extend(tracked.iter().map(|(path, _)| path.as_str()));
        run(&args)?;
    }
    Ok(())
}
