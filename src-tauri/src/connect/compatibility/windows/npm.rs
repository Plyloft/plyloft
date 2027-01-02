//! Codex from npm: `codex.cmd` starts `node.exe` with the package's launcher,
//! which starts the package's own `codex.exe`. That last one is the program a
//! chat's helper has to come from, so it must be the only one the launcher
//! could start, and the launcher the one its version was asked through.
//! On a Mac (`compatibility/mac.rs`) the launcher is the script itself, and a
//! newer `node` becomes the program instead of starting it.
use super::*;

/// What a launcher reads, and the program behind it: Codex from npm, or
/// either from Scoop (`scoop`).
#[derive(Debug, PartialEq, Eq)]
pub(in crate::connect) struct Behind {
    /// What `node` reads. Unlike a program, a script can be written while it
    /// runs: any difference in these is another package.
    read: Vec<(PathBuf, FileStamp)>,
    pub(in crate::connect) native: PathBuf,
    pub(in crate::connect::compatibility) native_stamp: FileStamp,
    /// What npm's package says it is.
    pub(in crate::connect) version: Option<String>,
}

#[cfg(windows)]
const NATIVE: [(&str, &str); 2] = [("arm64", "aarch64-pc-windows-msvc"), ("x64", "x86_64-pc-windows-msvc")];
#[cfg(target_os = "macos")]
const NATIVE: [(&str, &str); 2] = [("arm64", "aarch64-apple-darwin"), ("x64", "x86_64-apple-darwin")];
/// What npm calls this system.
const SYSTEM: &str = if cfg!(windows) { "win32" } else { "darwin" };
const PROGRAM: &str = if cfg!(windows) { "codex.exe" } else { "codex" };

impl Behind {
    /// `script`: what `node` is started with, and nothing else.
    pub(in crate::connect::compatibility) fn read(script: &Path) -> Option<Self> {
        // What the version is asked with. The tile's own is checked at its spawn
        // (`Launch::validate_before_spawn`): it has the registry's of that moment.
        if std::env::var_os("NODE_OPTIONS").is_some_and(|with| with.to_str().is_none_or(runs_more)) {
            return None;
        }
        // As `node` finds it: links followed.
        let script = crate::platform::canonicalize(script).ok()?;
        let root = script.parent()?.parent()?;
        let home = root.parent()?.parent()?;
        if script != root.join("bin").join("codex.js") || root != home.join("@openai").join("codex") || !home.ends_with("node_modules") {
            return None;
        }
        let its = root.join("package.json");
        let package = package(&its)?;
        let version = package["version"].as_str()?.to_owned();
        if package["bin"]["codex"] != "bin/codex.js" {
            return None;
        }
        let mut found = vec![];
        for (arch, triple) in NATIVE {
            let name = Path::new("node_modules").join("@openai").join(format!("codex-{SYSTEM}-{arch}"));
            // Where `node` looks, from the launcher's folder up.
            for dir in script.ancestors().skip(1).map(|dir| dir.join(&name)).filter(|dir| dir.exists()) {
                found.push((dir, triple, Some(format!("{version}-{SYSTEM}-{arch}"))));
            }
            // An older package has its programs inside.
            if root.join("vendor").join(triple).exists() {
                found.push((root.to_owned(), triple, None));
            }
        }
        // With two, which one runs is for `node` to say.
        let [(dir, triple, named)] = found.as_slice() else { return None };
        let dir = crate::platform::canonicalize(dir).ok()?;
        let mut read = vec![script.clone(), its];
        if let Some(named) = named {
            let its = dir.join("package.json");
            if self::package(&its)?["version"] != **named {
                return None;
            }
            read.push(its);
        }
        let native = dir.join("vendor").join(triple).join("bin").join(PROGRAM);
        // The file itself, not a link to one elsewhere.
        if crate::platform::canonicalize(&native).ok()? != native || native.with_extension("shim").exists() {
            return None;
        }
        let native_stamp = FileStamp::of(&native).filter(|stamp| !stamp.directory)?;
        let read = read.into_iter().map(|path| FileStamp::of(&path).map(|stamp| (path, stamp))).collect::<Option<_>>()?;
        Some(Self { read, native, native_stamp, version: Some(version) })
    }

    /// `launcher`: Scoop's.
    #[cfg(windows)]
    pub(in crate::connect::compatibility) fn scoop(launcher: &Path) -> Option<Self> {
        let (its, native) = super::scoop::behind(launcher)?;
        Some(Self {
            read: vec![(its.clone(), FileStamp::of(&its)?)],
            native_stamp: FileStamp::of(&native).filter(|stamp| !stamp.directory)?,
            native,
            version: None,
        })
    }

    /// Only the program's date of change moved.
    #[cfg(windows)]
    pub(in crate::connect::compatibility) fn same_but_touched(&self, since: &Self) -> bool {
        (&self.read, &self.native, &self.version) == (&since.read, &since.native, &since.version)
            && (self.native_stamp == since.native_stamp || self.native_stamp.only_touched(&since.native_stamp))
    }
}

/// A package of Codex's, by its own words.
fn package(path: &Path) -> Option<serde_json::Value> {
    let mut text = String::new();
    std::fs::File::open(path).ok()?.take(64 * 1024).read_to_string(&mut text).ok()?;
    let package: serde_json::Value = serde_json::from_str(&text).ok()?;
    (package["name"] == "@openai/codex").then_some(package)
}

/// `NODE_OPTIONS` that may have `node` run something before the launcher, or
/// another launcher. Only what is known to do neither goes.
pub(in crate::connect) fn runs_more(options: &str) -> bool {
    const HARMLESS: [&str; 9] = ["--max-old-space-size", "--max-semi-space-size", "--stack-trace-limit", "--no-warnings", "--no-deprecation",
        "--trace-warnings", "--use-system-ca", "--dns-result-order", "--max-http-header-size"];
    options.split_whitespace().any(|word| {
        // `node` takes `_` for `-` in a name.
        let name = word.split('=').next().unwrap_or(word).replace('_', "-");
        // A word on its own is the value of the one before.
        !HARMLESS.contains(&name.as_str()) && (word.starts_with('-') || !word.bytes().all(|b| b.is_ascii_alphanumeric()))
    })
}

#[cfg(all(test, windows))]
pub(in crate::connect) mod checks;
