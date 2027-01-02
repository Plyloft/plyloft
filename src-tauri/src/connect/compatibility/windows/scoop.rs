//! Scoop's launcher: `shims\codex.exe` starts the program named in
//! `codex.shim` beside it, which Scoop keeps in `apps`. That one is the
//! program a chat's helper has to come from.
use std::path::{Path, PathBuf};

/// What `launcher` reads and the program it starts, both with links followed.
/// Only as Scoop lays them out: with anything else in there, which program
/// runs, and how, isn't known.
pub(super) fn behind(launcher: &Path) -> Option<(PathBuf, PathBuf)> {
    use std::io::Read;
    let shims = launcher.parent().filter(|dir| dir.ends_with("shims"))?;
    let its = launcher.with_extension("shim");
    let mut text = String::new();
    std::fs::File::open(&its).ok()?.take(8 * 1024).read_to_string(&mut text).ok()?;
    let named = Path::new(named(&text)?);
    if !named.is_absolute() || !named.extension().is_some_and(|e| e.eq_ignore_ascii_case("exe")) {
        return None;
    }
    let program = crate::platform::canonicalize(named).ok()?;
    let apps = crate::platform::canonicalize(shims.parent()?.join("apps")).ok()?;
    (program.starts_with(apps) && program.is_file() && !program.with_extension("shim").exists()).then_some((its, program))
}

/// One `path`, and nothing it would be started with.
fn named(text: &str) -> Option<&str> {
    let mut path = None;
    for line in text.trim_start_matches('\u{feff}').lines().map(str::trim).filter(|line| !line.is_empty()) {
        let (name, value) = line.split_once('=')?;
        let value = value.trim();
        let value = value.strip_prefix('"').and_then(|v| v.strip_suffix('"')).unwrap_or(value);
        match name.trim() {
            "path" if path.is_none() && !value.is_empty() && !value.contains('"') => path = Some(value),
            "args" if value.is_empty() => {}
            _ => return None,
        }
    }
    path
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_launcher_of_scoop_names_one_program_kept_in_its_apps() {
        let dir = tempfile::tempdir().unwrap();
        let root = crate::platform::canonicalize(dir.path()).unwrap();
        let (shims, app) = (root.join("shims"), root.join("apps").join("codex").join("0.180.0"));
        std::fs::create_dir_all(&shims).unwrap();
        std::fs::create_dir_all(&app).unwrap();
        let (launcher, program, elsewhere) = (shims.join("codex.exe"), app.join("codex-x64.exe"), root.join("other.exe"));
        for file in [&launcher, &program, &elsewhere, &app.join("codex.cmd")] {
            std::fs::write(file, "x").unwrap();
        }
        let says = |text: String| {
            std::fs::write(shims.join("codex.shim"), text).unwrap();
            behind(&launcher)
        };
        let at = program.to_str().unwrap();
        let found = Some((shims.join("codex.shim"), program.clone()));
        for text in [format!("path = \"{at}\"\r\n"), format!("path = {at}"), format!("\u{feff}path = \"{at}\"\nargs = \n")] {
            assert_eq!(says(text.clone()), found, "{text}");
        }
        for text in [
            String::new(),
            format!("path = \"{at}\"\nargs = --config x"),
            format!("path = \"{at}\"\nother = 1"),
            format!("path = \"{at}\"\npath = \"{at}\""),
            format!("path = \"{at}\" \"more\""),
            format!("path = \"{}\"", elsewhere.display()),
            format!("path = \"{}\"", app.join("codex.cmd").display()),
            format!("path = \"{}\"", app.join("gone.exe").display()),
            "path = \"codex.exe\"".into(),
        ] {
            assert_eq!(says(text.clone()), None, "{text}");
        }
        // One launcher that starts another.
        std::fs::write(program.with_extension("shim"), "").unwrap();
        assert_eq!(says(format!("path = \"{at}\"")), None);
        std::fs::remove_file(program.with_extension("shim")).unwrap();
        // The same file where Scoop doesn't keep its launchers.
        std::fs::copy(&launcher, root.join("codex.exe")).unwrap();
        std::fs::copy(shims.join("codex.shim"), root.join("codex.shim")).unwrap();
        assert_eq!(behind(&root.join("codex.exe")), None);
    }
}
