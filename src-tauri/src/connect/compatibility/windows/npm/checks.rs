//! A package laid out as npm does it. What stands for `codex.exe` is this
//! very test program, so the tests of `transport` can run it.
use super::super::checks::{longer, program, shim, touch};
use super::*;

pub(in crate::connect) const VERSION: &str = "0.180.0";

/// npm's own folder: `codex.cmd` and `node_modules`.
pub(in crate::connect) struct Installed {
    dir: PathBuf,
    pub(in crate::connect) cmd: PathBuf,
    /// Where `node` is.
    pub(in crate::connect) path: String,
}

/// What matters of the real one: it starts the program beside it.
const LAUNCHER: &str = r#"import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "path";
const names = { arm64: ["arm64", "aarch64"], x64: ["x64", "x86_64"] }[process.arch];
const its = createRequire(import.meta.url).resolve(`@openai/codex-win32-${names[0]}/package.json`);
const exe = path.join(path.dirname(its), "vendor", `${names[1]}-pc-windows-msvc`, "bin", "codex.exe");
spawn(exe, process.argv.slice(2), { stdio: "inherit" }).on("exit", (code) => process.exit(code ?? 1));
"#;

fn node() -> PathBuf {
    Path::new(&std::env::var_os("ProgramFiles").unwrap()).join("nodejs").join("node.exe")
}

/// The architecture `node` says it has.
fn arch() -> &'static str {
    static ARCH: std::sync::OnceLock<&str> = std::sync::OnceLock::new();
    ARCH.get_or_init(|| {
        let said = crate::platform::new_command(node()).args(["-e", "console.log(process.arch)"]).output();
        if said.is_ok_and(|said| said.stdout.starts_with(b"arm64")) { "arm64" } else { "x64" }
    })
}

impl Installed {
    pub(in crate::connect) fn here(dir: &Path) -> Self {
        let dir = dir.join("npm");
        let it = Self { cmd: dir.join("codex.cmd"), path: node().parent().unwrap().to_str().unwrap().into(), dir };
        std::fs::create_dir_all(it.root().join("bin")).unwrap();
        std::fs::write(&it.cmd, shim(r"node_modules\@openai\codex\bin\codex.js", true)).unwrap();
        std::fs::write(it.script(), LAUNCHER).unwrap();
        it.says("@openai/codex", VERSION);
        it.native(&it.root().join("node_modules"), arch());
        it
    }
    pub(in crate::connect) fn root(&self) -> PathBuf {
        self.dir.join("node_modules").join("@openai").join("codex")
    }
    pub(in crate::connect) fn script(&self) -> PathBuf {
        self.root().join("bin").join("codex.js")
    }
    fn says(&self, name: &str, version: &str) {
        let package = serde_json::json!({"name":name,"version":version,"type":"module","bin":{"codex":"bin/codex.js"}});
        std::fs::write(self.root().join("package.json"), package.to_string()).unwrap();
    }
    /// The program's own package, inside `modules`.
    fn native(&self, modules: &Path, arch: &str) -> PathBuf {
        let dir = modules.join("@openai").join(format!("codex-win32-{arch}"));
        let triple = NATIVE.iter().find(|(a, _)| *a == arch).unwrap().1;
        let bin = dir.join("vendor").join(triple).join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        let package = serde_json::json!({"name":"@openai/codex","version":format!("{VERSION}-win32-{arch}")});
        std::fs::write(dir.join("package.json"), package.to_string()).unwrap();
        let me = std::env::current_exe().unwrap();
        std::fs::copy(&me, bin.join("codex.exe")).unwrap();
        // Built from a Mac, it needs these two beside it to start.
        let _ = std::fs::copy(me.with_extension("exe.manifest"), bin.join("codex.exe.manifest"));
        let _ = std::fs::copy(me.with_file_name("WebView2Loader.dll"), bin.join("WebView2Loader.dll"));
        bin.join("codex.exe")
    }
    fn read(&self) -> Option<Identity> {
        Identity::read(self.cmd.to_str().unwrap(), &self.path)
    }
}

#[test]
fn codex_from_npm_is_told_by_its_package_and_its_only_program() {
    let dir = tempfile::tempdir().unwrap();
    let it = Installed::here(dir.path());
    let found = it.read().unwrap();
    assert_eq!(found.canonical, crate::platform::canonicalize(node()).unwrap());
    let behind = found.behind.as_ref().unwrap();
    let inside = it.root().join("node_modules").join("@openai");
    assert!(behind.native.starts_with(crate::platform::canonicalize(&inside).unwrap()) && behind.native.ends_with("codex.exe"));
    assert_eq!((behind.version.as_deref().unwrap(), behind.read.len()), (VERSION, 3));
    let name = it.cmd.to_str().unwrap();
    assert!(behind_its_launcher(name, &it.path) && !through_another(name, &it.path));
    // No `node` where Windows looks for it.
    assert!(it.path.is_empty() || Identity::read(name, "").is_none());
    // The program beside the package, as npm may also put it.
    std::fs::remove_dir_all(it.root().join("node_modules")).unwrap();
    assert!(it.read().is_none());
    it.native(&it.dir.join("node_modules"), arch());
    assert!(it.read().is_some());
    // Two that could run: `node` would choose.
    it.native(&it.root().join("node_modules"), arch());
    assert!(it.read().is_none());
}

#[test]
fn another_script_or_package_is_not_codex() {
    type Case = (&'static str, fn(&Installed));
    let cases: [Case; 9] = [
        ("another name", |it| it.says("codex-helper", VERSION)),
        ("another version than its program's", |it| it.says("@openai/codex", "0.179.0")),
        ("another launcher", |it| {
            let package = r#"{"name":"@openai/codex","version":"0.180.0","bin":{"codex":"other.js"}}"#;
            std::fs::write(it.root().join("package.json"), package).unwrap();
        }),
        ("no package", |it| std::fs::remove_file(it.root().join("package.json")).unwrap()),
        ("not JSON", |it| std::fs::write(it.root().join("package.json"), "{").unwrap()),
        ("another script", |it| {
            std::fs::write(it.root().join("bin").join("more.js"), "").unwrap();
            std::fs::write(&it.cmd, shim(r"node_modules\@openai\codex\bin\more.js", true)).unwrap();
        }),
        ("a script elsewhere", |it| {
            std::fs::write(it.dir.join("codex.js"), LAUNCHER).unwrap();
            std::fs::write(&it.cmd, shim("codex.js", true)).unwrap();
        }),
        ("more for node", |it| {
            let text = shim(r"node_modules\@openai\codex\bin\codex.js", true);
            std::fs::write(&it.cmd, text.replace(r#""%_prog%"  "#, r#""%_prog%" --import x.js "#)).unwrap();
        }),
        ("both architectures", |it| {
            for arch in ["arm64", "x64"] {
                it.native(&it.root().join("node_modules"), arch);
            }
        }),
    ];
    for (what, change) in cases {
        let dir = tempfile::tempdir().unwrap();
        let it = Installed::here(dir.path());
        assert!(it.read().is_some(), "{what}");
        change(&it);
        assert!(it.read().is_none(), "{what}");
        assert!(through_another(it.cmd.to_str().unwrap(), &it.path), "{what}");
    }
}

#[test]
fn only_node_options_known_to_run_nothing_go() {
    for with in ["--max-old-space-size=4096 --require ./x.js", "-r x", "\"--import=x\"", "--experimental_loader=x", "--experimental_loader x",
        "--im\"port=x", "--inspect", "--preserve-symlinks-main", "--conditions=x", "--unknown", "./x.js"] {
        assert!(runs_more(with), "{with}");
    }
    for with in ["", "--max-old-space-size=4096 --no-warnings", "--max_old_space_size=4096", "--max-old-space-size 4096"] {
        assert!(!runs_more(with), "{with}");
    }
}

/// `portable-pty` gives the tile the registry's variables of that moment, which
/// may not be Plyloft's own.
#[test]
fn the_terminal_s_own_node_options_count() {
    let dir = tempfile::tempdir().unwrap();
    let it = Installed::here(dir.path());
    let npm = proved(&it.cmd, &it.path, VERSION).unwrap();
    let mut command = portable_pty::CommandBuilder::new("node");
    assert!(npm.runs_as_checked(None));
    command.env("node_options", "--no-warnings");
    assert!(npm.runs_as_checked(command.get_env("NODE_OPTIONS")));
    command.env("node_options", "--experimental_loader=x");
    assert!(!npm.runs_as_checked(command.get_env("NODE_OPTIONS")));
    // Another program doesn't read them.
    let own = proved(&std::env::current_exe().unwrap(), "", VERSION).unwrap();
    assert!(own.runs_as_checked(command.get_env("NODE_OPTIONS")));
}

/// Even written with the same words: `node` reads them after the check.
#[test]
fn what_node_reads_may_not_even_be_touched() {
    type Case = (&'static str, bool, fn(&Installed));
    let cases: [Case; 6] = [
        ("the program touched", true, |it| touch(&it.read().unwrap().behind.unwrap().native)),
        ("the program longer", false, |it| longer(&it.read().unwrap().behind.unwrap().native)),
        ("the script touched", false, |it| touch(&it.script())),
        ("the script moved away and back", false, |it| {
            let away = it.root().join("away.js");
            std::thread::sleep(Duration::from_millis(30));
            std::fs::rename(it.script(), &away).unwrap();
            std::fs::rename(&away, it.script()).unwrap();
        }),
        ("the package written again", false, |it| it.says("@openai/codex", VERSION)),
        ("npm's launcher touched", false, |it| touch(&it.cmd)),
    ];
    for (what, goes_on, change) in cases {
        let dir = tempfile::tempdir().unwrap();
        let it = Installed::here(dir.path());
        let proof = proved(&it.cmd, &it.path, VERSION).unwrap();
        let name = it.cmd.to_str().unwrap();
        assert!(proof.valid_for(name, &it.path) && proof.holds() && proof.behind_node(), "{what}");
        std::thread::sleep(Duration::from_millis(30));
        change(&it);
        assert!(proof.touched(), "{what}");
        assert_eq!(proof.valid_for(name, &it.path), goes_on, "{what}");
        assert_eq!(proof.says_the_same(|| Some(VERSION.into())), goes_on, "{what}");
        assert!(!proof.says_the_same(|| Some("0.180.1".into())), "{what}");
    }
}

/// The version its program says has to be the package's.
#[test]
fn the_version_is_asked_through_the_launcher_and_must_be_the_package_s() {
    let dir = tempfile::tempdir().unwrap();
    let it = Installed::here(dir.path());
    let proofs = Proofs::default();
    // This program is no Codex: it says something else.
    assert!(proofs.probe(Cli::Codex, it.cmd.to_str().unwrap(), &it.path, None).is_none());
    // The real one of this computer, where there is one.
    let Some(real) = std::env::var_os("PLY_CONNECT_TEST_CODEX") else { return };
    let proof = proofs.probe(Cli::Codex, real.to_str().unwrap(), &it.path, None).expect("a real Codex from npm");
    assert!(proof.behind_node() && proof.holds());
    println!("codex from npm: {} {}", proof.version(), proof.program().display());
}

#[test]
fn a_program_linked_from_elsewhere_is_not_the_package_s() {
    let dir = tempfile::tempdir().unwrap();
    let it = Installed::here(dir.path());
    let native = it.read().unwrap().behind.unwrap().native;
    program(dir.path(), "codex.exe");
    std::fs::remove_file(&native).unwrap();
    if std::os::windows::fs::symlink_file(dir.path().join("codex.exe"), &native).is_ok() {
        assert!(it.read().is_none());
    }
}
