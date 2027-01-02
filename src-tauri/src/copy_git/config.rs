//! A worktree's own settings (`config.worktree`), which git reads once
//! `extensions.worktreeConfig` is on, whenever that happens.
use std::io::ErrorKind;
use std::path::Path;
use std::time::Instant;

/// What `git sparse-checkout` writes there.
const SPARSE: &[(&str, &str)] = &[("[core]", "sparsecheckout"), ("[core]", "sparsecheckoutcone"), ("[index]", "sparse")];

/// Values that start nothing and lead nowhere.
const PLAIN: &[(&str, &str)] = &[
    ("[user]", "name"),
    ("[user]", "email"),
    ("[user]", "useconfigonly"),
    ("[core]", "autocrlf"),
    ("[core]", "eol"),
];

/// No settings of its own, a sparse checkout's, plain ones, or ones the project itself
/// has (git copies them into a new worktree). Anything else, or written in a
/// way git itself wouldn't write it, isn't the copy's.
pub(super) fn harmless(git_dir: &Path, common: &Path) -> bool {
    let file = git_dir.join("config.worktree");
    let look = || if file.symlink_metadata()?.is_file() { super::text(&file) } else { Err(ErrorKind::InvalidInput.into()) };
    let own = match super::settled(Instant::now() + super::SETTLES, look) {
        Err(e) if e.kind() == ErrorKind::NotFound => return true,
        told => told,
    };
    let read = |text: std::io::Result<String>| text.ok().as_deref().and_then(entries);
    let Some(own) = read(own) else { return false };
    if own.iter().all(fine) {
        return true;
    }
    let project = read(super::text(&common.join("config.worktree"))).unwrap_or_default();
    own.iter().all(|entry| fine(entry) || project.contains(entry))
}

type Entry = (String, String, String);

fn fine((section, key, value): &Entry) -> bool {
    let named = (section.as_str(), key.as_str());
    PLAIN.contains(&named) || SPARSE.contains(&named) && matches!(value.as_str(), "true" | "false")
}

/// Section, key and value of each line; `None` for anything beyond the plain
/// form git writes. Section names and keys in lower case, a subsection as it is.
fn entries(text: &str) -> Option<Vec<Entry>> {
    let (mut section, mut found) = (String::new(), Vec::new());
    for line in text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with(['#', ';'])) {
        if line.starts_with('[') {
            let inside = line.strip_prefix('[')?.strip_suffix(']')?;
            section = match inside.split_once(' ') {
                Some((name, sub)) => format!("[{} {sub}]", name.to_ascii_lowercase()),
                None => format!("[{}]", inside.to_ascii_lowercase()),
            };
            continue;
        }
        let (key, value) = line.split_once('=')?;
        // A value that goes on in the next line.
        if section.is_empty() || value.ends_with('\\') {
            return None;
        }
        found.push((section.clone(), key.trim().to_ascii_lowercase(), value.trim().to_string()));
    }
    Some(found)
}
