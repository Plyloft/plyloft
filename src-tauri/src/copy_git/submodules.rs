//! The submodules somebody checked out in a copy, read without going by
//! their own settings.
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

use sha2::{Digest, Sha256};

use super::{at, args, At};
use crate::worktrees::run_bounded_output;

const LIMIT: Duration = Duration::from_secs(30);

/// A git in `dir`, its words or Plyloft's own when it was refused.
pub(super) fn read(dir: &Path, index: Option<&Path>, args: &[&str], limit: Duration) -> Result<String, String> {
    let mut command = crate::platform::git_command(dir);
    super::GitArgs::git_args(&mut command, args);
    if let Some(index) = index {
        command.env("GIT_INDEX_FILE", index);
    }
    crate::git::answer(dir, args, run_bounded_output(&mut command, limit), limit)
}

/// The paths `ls-files --stage -z` gives as another repository's commit, and
/// the commit.
pub(crate) fn links(listed: &str) -> Vec<(String, String)> {
    let link = |line: &str| {
        let (meta, path) = line.strip_prefix("160000 ")?.split_once('\t')?;
        Some((path.to_string(), meta.split(' ').next()?.to_string()))
    };
    listed.split('\0').filter_map(link).collect()
}

/// What a submodule holds beyond its own last commit.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Holds {
    Nothing,
    /// Changes in no commit.
    Changes,
    Unsure,
}

/// One submodule, at any depth: its path in the copy and its last commit,
/// empty when it can't be read.
pub(super) struct Submodule {
    pub(super) path: String,
    pub(super) commit: String,
    pub(super) holds: Holds,
    /// Its last commit is on none of its remotes, as far as this computer knows.
    pub(super) only_here: bool,
    /// Another of its branches, or its stash, is on none of them.
    pub(super) more_here: bool,
    /// Of one nobody can tell about: what is there now, to know it again.
    pub(super) state: String,
}

/// Each submodule checked out in this copy. Empty anywhere else.
pub(super) fn look(dir: &Path) -> Result<Vec<Submodule>, String> {
    look_within(dir, Duration::from_secs(60))
}

/// The ones left when `limit` is over read as nobody can tell.
fn look_within(dir: &Path, limit: Duration) -> Result<Vec<Submodule>, String> {
    let At::Copy(own) = at(dir) else { return Ok(Vec::new()) };
    let listed = links(&read(&own.top, None, &["ls-files", "--stage", "-z"], LIMIT)?);
    let (mut found, until) = (Vec::new(), Instant::now() + limit);
    for (path, _) in listed.iter().filter(|(path, _)| checked_out(&own.top.join(path))) {
        one(&own.top.join(path), path, 0, until, &mut found);
    }
    Ok(found)
}

fn checked_out(folder: &Path) -> bool {
    folder.join(".git").symlink_metadata().is_ok()
}

fn one(folder: &Path, path: &str, depth: usize, until: Instant, found: &mut Vec<Submodule>) {
    let at = found.len();
    found.push(Submodule { path: path.to_string(), commit: String::new(), holds: Holds::Unsure, only_here: true, more_here: true, state: String::new() });
    let read = if depth > 4 { None } else { inside(folder, path, depth, until, found) };
    let one = &mut found[at];
    let mut state = Sha256::new();
    match read {
        Some(Inside { holds, commit, only_here, more_here, unsure }) => {
            state.update(&commit);
            unsure.iter().for_each(|file| stamp(&mut state, folder, Path::new(file)));
            (one.holds, one.commit, one.only_here, one.more_here) = (holds, commit, only_here, more_here);
        }
        None => walk(&mut state, folder, Path::new("")),
    }
    one.state = format!("{:x}", state.finalize());
}

/// A file as it is now, without opening it.
fn stamp(state: &mut Sha256, folder: &Path, file: &Path) {
    state.update(file.to_string_lossy().as_bytes());
    let Ok(meta) = folder.join(file).symlink_metadata() else { return state.update("\0gone\0") };
    state.update(format!("\0{}\0{:?}\0{:?}\0", meta.len(), meta.modified().ok(), changed(&meta)));
}

/// Every file of a submodule that can't be read, but git's own.
fn walk(state: &mut Sha256, folder: &Path, inside: &Path) {
    let mut entries: Vec<_> = std::fs::read_dir(folder.join(inside)).into_iter().flatten().flatten().collect();
    entries.sort_by_key(|entry| entry.file_name());
    for entry in entries.iter().filter(|entry| entry.file_name() != ".git") {
        let path = inside.join(entry.file_name());
        if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            walk(state, folder, &path);
        } else {
            stamp(state, folder, &path);
        }
    }
}

/// When the system last noted a change to the file, which nothing sets back.
#[cfg(unix)]
fn changed(meta: &std::fs::Metadata) -> Option<(i64, i64)> {
    use std::os::unix::fs::MetadataExt;
    Some((meta.ctime(), meta.ctime_nsec()))
}
#[cfg(not(unix))]
fn changed(_: &std::fs::Metadata) -> Option<(i64, i64)> {
    None
}

struct Inside {
    holds: Holds,
    commit: String,
    only_here: bool,
    more_here: bool,
    /// The files nobody can tell about.
    unsure: Vec<String>,
}

/// A git about a submodule: the person's settings, no hooks, and nothing
/// fetched for it.
fn about(own: &Path, repository: &Path, folder: &Path) -> std::process::Command {
    let mut command = crate::platform::git_command(own);
    #[cfg(test)]
    PERSON.with_borrow(|person| person.as_ref().map(|file| command.env("GIT_CONFIG_GLOBAL", file)).is_some());
    let nowhere = own.join("none").to_string_lossy().into_owned();
    args::set(&mut command, &[("core.fsmonitor", "false"), ("core.hooksPath", &nowhere), ("core.untrackedCache", "false"), ("core.trustctime", "true"), ("core.checkStat", "default")]);
    command.env("GIT_DIR", repository).env("GIT_WORK_TREE", folder).env("GIT_LITERAL_PATHSPECS", "1");
    // The second for a git from before the first.
    command.env("GIT_NO_LAZY_FETCH", "1").env("GIT_ALLOW_PROTOCOL", "none");
    command
}

/// The submodule in `folder`, as its own last checkout left it: git runs on
/// a repository made here for the question, with a copy of the index, the
/// person's settings and no hooks. Of the submodule's settings only plain
/// yes-or-no ones are taken, so nothing of its own runs. `None` for what
/// can't be read.
fn inside(folder: &Path, path: &str, depth: usize, until: Instant, found: &mut Vec<Submodule>) -> Option<Inside> {
    let link = folder.join(".git");
    let git_dir = if link.symlink_metadata().ok()?.is_dir() { link } else { super::pointed(&link)? };
    let git_dir = crate::platform::canonicalize(git_dir).ok()?;
    let own = tempfile::Builder::new().prefix("ply-submodule-").tempdir().ok()?;
    let (made, index, first) = (own.path().join("git"), own.path().join("index"), own.path().join("first"));
    let objects = git_dir.join("objects");
    let run = |repository: &Path, index: &Path, args: &[&str], plain: &[(String, String)]| {
        let mut command = about(own.path(), repository, folder);
        args::set(&mut command, plain);
        command.env("GIT_INDEX_FILE", index).env("GIT_ALTERNATE_OBJECT_DIRECTORIES", &objects).args(args);
        let left = until.saturating_duration_since(Instant::now()).min(LIMIT);
        let out = (!left.is_zero()).then(|| run_bounded_output(&mut command, left).ok())??;
        out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
    };
    // These three only read references and commits.
    let commit = run(&git_dir, &first, &["rev-parse", "--verify", "HEAD^{commit}"], &[])?.trim().to_string();
    let only_here = run(&git_dir, &first, &["for-each-ref", "--count=1", "--contains", &commit, "refs/remotes"], &[])?.is_empty();
    // A pattern: `--glob` takes a plain name for a folder of them.
    let more_here = !run(&git_dir, &first, &["rev-list", "--max-count=1", "--branches", "--glob=refs/stas[h]", "--not", "--remotes"], &[])?.is_empty();
    run(&made, &first, &["init", "-q", "--template="], &[])?;
    // Kept with its time: that is what git holds the files' times against.
    let written = super::open(&git_dir.join("index")).ok()?.metadata().ok()?.modified().ok()?;
    for copy in [&index, &first] {
        taken(&git_dir.join("index"), copy)?;
        crate::platform::set_modified(copy, written).ok()?;
    }
    std::fs::create_dir_all(made.join("info")).ok()?;
    let config = own.path().join("config");
    for (from, to) in [("info/exclude", made.join("info/exclude")), ("info/attributes", made.join("info/attributes")), ("config", config.clone())] {
        if git_dir.join(from).symlink_metadata().is_ok() {
            taken(&git_dir.join(from), &to)?;
        }
    }
    let plain = plain_settings(&config, |args| run(&made, &first, args, &[]));
    let git = |args: &[&str]| run(&made, &index, args, &plain);
    let is = |holds: Holds, unsure: Vec<String>| Some(Inside { holds, commit: commit.clone(), only_here, more_here, unsure });

    for (deeper, recorded) in links(&git(&["ls-files", "--stage", "-z"])?) {
        let (folder, path) = (folder.join(&deeper), format!("{path}/{deeper}"));
        if !checked_out(&folder) {
            continue;
        }
        let at = found.len();
        one(&folder, &path, depth + 1, until, found);
        // Its commit is recorded by this one's next.
        if !found[at].commit.is_empty() && found[at].commit != recorded {
            return is(Holds::Changes, Vec::new());
        }
    }
    if !git(&["diff-index", "--cached", "--name-only", "-z", "--ignore-submodules=all", &commit])?.is_empty()
        || !git(&["ls-files", "--others", "--exclude-standard", "-z"])?.is_empty()
    {
        return is(Holds::Changes, Vec::new());
    }
    let differ = git(&["diff", "--raw", "-z", "--no-renames", "--no-ext-diff", "--ignore-submodules=all"])?;
    let differ: Vec<&str> = differ.split('\0').filter(|part| !part.is_empty()).collect();
    let mut files = Vec::new();
    for entry in differ.chunks(2) {
        let &[modes, file] = entry else { return None };
        let mut modes = modes.trim_start_matches(':').split(' ');
        if modes.next() != modes.next() {
            return is(Holds::Changes, Vec::new());
        }
        files.push(file);
    }
    // What no filter made is a change.
    for some in batches(&files) {
        let told = git(&[&["check-attr", "-z", "filter", "--"], some].concat())?;
        let filters: Vec<&str> = told.split('\0').skip(2).step_by(3).collect();
        if filters.len() != some.len() || filters.iter().any(|filter| matches!(*filter, "unspecified" | "unset" | "set")) {
            return is(Holds::Changes, Vec::new());
        }
    }
    // Untouched since git wrote it: what a filter made of it, which isn't
    // what is stored.
    let mut unsure = Vec::new();
    for some in batches(&files) {
        let told = run(&made, &first, &[&["ls-files", "--debug", "-z", "--"], some].concat(), &plain)?;
        let noted = noted(&told);
        let kept = |file: &str| noted.get(file).and_then(|kept| untouched(&folder.join(file), kept, written)).unwrap_or(false);
        unsure.extend(some.iter().filter(|file| !kept(file)).map(|file| file.to_string()));
    }
    is(if unsure.is_empty() { Holds::Nothing } else { Holds::Unsure }, unsure)
}

/// `from`, a plain file, copied; `None` for anything else.
fn taken(from: &Path, to: &Path) -> Option<u64> {
    std::io::copy(&mut super::open(from).ok()?, &mut std::fs::File::create(to).ok()?).ok()
}

/// `files` in parts a command line holds, on Windows too.
fn batches<'a, 'b>(files: &'a [&'b str]) -> Vec<&'a [&'b str]> {
    let (mut parts, mut from, mut long) = (Vec::new(), 0, 0);
    for (i, file) in files.iter().enumerate() {
        if i > from && long + file.len() > 16_000 {
            parts.push(&files[from..i]);
            (from, long) = (i, 0);
        }
        long += file.len() + 3;
    }
    parts.push(&files[from..]);
    parts.retain(|part| !part.is_empty());
    parts
}

/// What `ls-files --debug -z` says of each file: its path, then five lines.
fn noted(told: &str) -> HashMap<&str, &str> {
    let mut parts = told.split('\0');
    let mut path = parts.next().unwrap_or_default();
    let mut found = HashMap::new();
    for part in parts {
        let end = part.match_indices('\n').nth(4).map_or(part.len(), |(at, _)| at + 1);
        found.insert(path, &part[..end]);
        path = &part[end..];
    }
    found
}

/// How this checkout writes its files, from its settings: words git takes as
/// yes or no, never a program or a path.
fn plain_settings(config: &Path, git: impl Fn(&[&str]) -> Option<String>) -> Vec<(String, String)> {
    const KEYS: &[&str] = &["core.autocrlf", "core.eol", "core.filemode", "core.symlinks", "core.ignorecase", "core.precomposeunicode"];
    let listed = git(&["config", "--file", &config.to_string_lossy(), "-z", "--get-regexp", r"^core\."]).unwrap_or_default();
    let plain = |entry: &str| {
        let (key, value) = entry.split_once('\n').unwrap_or((entry, "true"));
        let value = value.trim().to_ascii_lowercase();
        (KEYS.contains(&key) && matches!(value.as_str(), "true" | "false" | "input" | "lf" | "crlf" | "native")).then(|| (key.to_string(), value))
    };
    listed.split('\0').filter_map(plain).collect()
}

/// Whether `file` is as git noted it (`ls-files --debug`), noted before the
/// index was `written`.
fn untouched(file: &Path, noted: &str, written: SystemTime) -> Option<bool> {
    let word = |name: &str| noted.split_whitespace().skip_while(|w| *w != name).nth(1);
    let time = |name: &str| word(name)?.split_once(':');
    let (seconds, nanos) = time("mtime:")?;
    let then = SystemTime::UNIX_EPOCH + Duration::new(seconds.parse().ok()?, nanos.parse().ok()?);
    let now = file.symlink_metadata().ok()?;
    let modified = now.modified().ok()?;
    let same = match (changed(&now), time("ctime:")) {
        (Some((s, n)), Some((seconds, nanos))) => (seconds.parse(), nanos.parse()) == (Ok(s), Ok(n)),
        (now, _) => now.is_none(),
    };
    Some(same && modified == then && modified < written && word("size:")?.parse() == Ok(now.len()))
}

#[cfg(test)]
pub(super) fn looked_at_for_test(dir: &Path, limit: Duration) -> usize {
    look_within(dir, limit).unwrap().iter().filter(|s| s.holds == Holds::Unsure).count()
}

#[cfg(test)]
pub(super) fn about_for_test(own: &Path, repository: &Path) -> std::process::Command {
    about(own, repository, own)
}

#[cfg(test)]
thread_local! {
    static PERSON: std::cell::RefCell<Option<PathBuf>> = const { std::cell::RefCell::new(None) };
}

/// The person's own settings, for the tests on this thread.
#[cfg(test)]
pub(super) fn person_settings_for_test(file: &Path) {
    PERSON.set(Some(file.to_path_buf()));
}

/// Why this copy holds work that Plyloft can't commit: a submodule with
/// changes in no commit. `None` when none surely has.
pub(crate) fn uncommitted(dir: &Path) -> Result<Option<String>, String> {
    Ok(left_out(&look(dir)?))
}

pub(super) fn left_out(found: &[Submodule]) -> Option<String> {
    found.iter().find(|s| s.holds == Holds::Changes).map(|s| {
        format!(
            "The submodule in {} has changes that aren't committed, so Plyloft stopped here: they would be left out. Open that folder in this copy and commit them there, or move them out of the copy. Then try again.",
            s.path
        )
    })
}

/// The submodules nobody can tell about, each with what is there.
pub(super) fn unsure(found: Vec<Submodule>) -> Vec<(String, String)> {
    found.into_iter().filter(|s| s.holds == Holds::Unsure).map(|s| (s.path, s.state)).collect()
}

/// The submodules that may hold work that is only in this copy: changes, or
/// commits, a branch or a stash on none of their remotes. `Err` when nobody
/// can tell.
pub(crate) fn only_here(dir: &Path) -> Result<Vec<String>, String> {
    let At::Copy(own) = at(dir) else {
        let kept = super::copy_of(dir).is_some_and(|(project, top)| super::forget::keeps_repositories(&project, &top));
        return if kept { Err(super::CHANGED.into()) } else { Ok(Vec::new()) };
    };
    let mut found = look(dir)?;
    let until = Instant::now() + Duration::from_secs(60);
    for (folder, path) in unlisted(&own, &found) {
        one(&folder, &path, 0, until, &mut found);
    }
    Ok(found.into_iter().filter(|s| s.holds != Holds::Nothing || s.only_here || s.more_here).map(|s| s.path).collect())
}

/// The ones checked out here that the copy's branch doesn't list, as after a
/// switch: git still has them with the copy.
fn unlisted(own: &super::Own, listed: &[Submodule]) -> Vec<(PathBuf, String)> {
    let (mut dirs, mut found) = (vec![own.git_dir.join("modules")], Vec::new());
    while let Some(dir) = dirs.pop() {
        if !dir.join("HEAD").is_file() {
            let inside = std::fs::read_dir(&dir).into_iter().flatten().flatten();
            dirs.extend(inside.filter(|e| e.file_type().is_ok_and(|kind| kind.is_dir())).map(|e| e.path()));
            continue;
        }
        let config = std::fs::read_to_string(dir.join("config")).unwrap_or_default();
        let Some(place) = config.lines().find_map(|line| line.trim().strip_prefix("worktree")?.trim().strip_prefix('=')) else { continue };
        let Ok(folder) = crate::platform::canonicalize(dir.join(place.trim().trim_matches('"'))) else { continue };
        let Ok(path) = folder.strip_prefix(&own.top) else { continue };
        let path = path.to_string_lossy().replace('\\', "/");
        if checked_out(&folder) && !listed.iter().any(|s| s.path == path) {
            found.push((folder, path));
        }
    }
    found
}

/// Whether a copy may go to the trash: git keeps its submodules' commits
/// outside its folder, and forgets them with it.
pub(crate) fn may_go(dir: &Path) -> Result<(), String> {
    let with = only_here(dir).map_err(|e| format!("Plyloft couldn't read the submodules of this copy, so it {LEFT}. {e}"))?;
    let what = match with.as_slice() {
        [] => return Ok(()),
        [one] => format!("The submodule in {one}"),
        more => format!("The submodules in {}", more.join(", ")),
    };
    Err(format!("{what} may have work that is only in this copy, so Plyloft {LEFT}. Push that work from there, or delete the folder if you don't need it."))
}

/// `KeptCopyLine.tsx` knows such a refusal by these words.
pub(super) const LEFT: &str = "left the copy where it is";

/// The ones on a commit none of their remotes is known to have, which this
/// card brought: not at the commit `base` records.
pub(super) fn brought(dir: &Path, base: Option<&str>, found: &[Submodule]) -> Vec<String> {
    let recorded = |rev: &str, path: &str| read(dir, None, &["ls-tree", "-z", rev, "--", path], LIMIT).unwrap_or_default();
    let mut tops: HashMap<&str, bool> = HashMap::new();
    let (mut top, mut said) = ("", Vec::new());
    for s in found {
        // A deeper one comes after the one it is in.
        if top.is_empty() || !s.path.strip_prefix(top).is_some_and(|rest| rest.starts_with('/')) {
            top = &s.path;
        }
        if s.only_here && !s.commit.is_empty() && *tops.entry(top).or_insert_with(|| base.is_none_or(|base| recorded(base, top) != recorded("HEAD", top))) {
            said.push(s.path.clone());
        }
    }
    said
}

/// A repository the copy commits that no `.gitmodules` names and that wasn't
/// in `base`: others would get an empty folder.
pub(super) fn unnamed(dir: &Path, base: &str) -> Result<Option<String>, String> {
    let git = |args: &[&str]| read(dir, None, args, LIMIT);
    let now = links(&git(&["ls-files", "--stage", "-z"])?);
    if now.is_empty() {
        return Ok(None);
    }
    let named = git(&["config", "--blob", "HEAD:.gitmodules", "-z", "--get-regexp", r"^submodule\..*\.path$"]).unwrap_or_default();
    let named: HashSet<&str> = named.split('\0').filter_map(|entry| entry.split_once('\n')).map(|(_, path)| path.trim_end_matches('/')).collect();
    for (path, _) in now.iter().filter(|(path, _)| !named.contains(path.as_str())) {
        let before = git(&["ls-tree", "-z", base, "--", path]).unwrap_or_default();
        if !before.starts_with("160000 ") {
            return Ok(Some(path.clone()));
        }
    }
    Ok(None)
}
