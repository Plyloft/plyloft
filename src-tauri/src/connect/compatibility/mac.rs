//! What a Mac starts when a CLI's command is a script.
use super::*;

#[path = "windows/npm.rs"]
pub(super) mod npm;
pub(super) use npm::{runs_more, Behind};
/// Only its reading of files, which is the same everywhere.
#[cfg(test)]
#[path = "windows/scoop.rs"]
mod scoop;

/// It hands over to another program, whose version isn't the one that was read.
pub(super) fn is_script(path: &Path) -> bool {
    let mut start = [0u8; 2];
    std::fs::File::open(path).is_ok_and(|mut file| file.read_exact(&mut start).is_ok()) && start == *b"#!"
}

/// A program whose own file is the one that runs, or Codex as npm installs it.
pub(in crate::connect) fn told(program: &str, path: &str) -> bool {
    Identity::read(program, path).is_some()
}

/// It can be started, but through a script that isn't Codex's own: a chat of
/// it works by hand, and opening another doesn't change that.
pub(in crate::connect) fn through_another(program: &str, path: &str) -> bool {
    let at = Path::new(program);
    at.is_absolute() && crate::shell_env::is_executable_file(at) && is_script(at) && !told(program, path)
}

/// Another name of the same file is the same program: npm puts Claude in place
/// with a link, and macOS may name either.
pub(in crate::connect) fn same_file(a: &Path, b: &Path) -> bool {
    a == b || FileStamp::of(a).is_some_and(|a| Some(a) == FileStamp::of(b))
}

#[cfg(test)]
pub(in crate::connect) mod checks;
