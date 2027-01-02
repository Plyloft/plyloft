//! A package laid out as npm does it on a Mac. What stands for Codex's program
//! is this very test program, so the tests of `transport` can run it.
use super::*;
use std::os::unix::fs::{symlink, PermissionsExt};

pub(in crate::connect) const VERSION: &str = "0.180.0";
/// npm's own folder: `bin/codex`, a link, and `lib/node_modules`.
pub(in crate::connect) struct Installed {
    dir: tempfile::TempDir,
}

/// What matters of the real one: with a newer `node` it becomes the program,
/// with an older one it starts it.
const LAUNCHER: &str = r#"#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "path";
const triple = { arm64: "aarch64", x64: "x86_64" }[process.arch] + "-apple-darwin";
const its = createRequire(import.meta.url).resolve(`@openai/codex-darwin-${process.arch}/package.json`);
const exe = path.join(path.dirname(its), "vendor", triple, "bin", "codex");
if (!process.env.PLY_PRETEND_OLD_NODE && typeof process.execve === "function") process.execve(exe, [exe, ...process.argv.slice(2)], process.env);
spawn(exe, process.argv.slice(2), { stdio: "inherit" }).on("exit", (code) => process.exit(code ?? 1));
"#;

fn arch() -> &'static str {
    if cfg!(target_arch = "aarch64") { "arm64" } else { "x64" }
}

fn executable(path: &Path, bytes: &[u8]) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, bytes).unwrap();
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

impl Installed {
    pub(in crate::connect) fn here() -> Self {
        // Beside this program, where a copy of it takes no room.
        let it = Self { dir: tempfile::tempdir_in(std::env::current_exe().unwrap().parent().unwrap()).unwrap() };
        executable(&it.script(), LAUNCHER.as_bytes());
        it.says("@openai/codex", VERSION);
        it.native(&it.root().join("node_modules"), arch());
        std::fs::create_dir_all(it.dir.path().join("bin")).unwrap();
        symlink("../lib/node_modules/@openai/codex/bin/codex.js", it.cmd()).unwrap();
        it
    }
    pub(in crate::connect) fn path(&self) -> &Path {
        self.dir.path()
    }
    pub(in crate::connect) fn cmd(&self) -> PathBuf {
        self.dir.path().join("bin/codex")
    }
    fn root(&self) -> PathBuf {
        self.dir.path().join("lib/node_modules/@openai/codex")
    }
    pub(in crate::connect) fn script(&self) -> PathBuf {
        self.root().join("bin/codex.js")
    }
    fn says(&self, name: &str, version: &str) {
        let package = serde_json::json!({"name":name,"version":version,"type":"module","bin":{"codex":"bin/codex.js"}});
        std::fs::write(self.root().join("package.json"), package.to_string()).unwrap();
    }
    fn native(&self, modules: &Path, arch: &str) -> PathBuf {
        let triple = if arch == "arm64" { "aarch64-apple-darwin" } else { "x86_64-apple-darwin" };
        let dir = modules.join("@openai").join(format!("codex-darwin-{arch}"));
        let bin = dir.join("vendor").join(triple).join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        let package = serde_json::json!({"name":"@openai/codex","version":format!("{VERSION}-darwin-{arch}")});
        std::fs::write(dir.join("package.json"), package.to_string()).unwrap();
        std::fs::copy(std::env::current_exe().unwrap(), bin.join("codex")).unwrap();
        bin.join("codex")
    }
    fn read(&self) -> Option<Identity> {
        Identity::read(self.cmd().to_str().unwrap(), "")
    }
    /// As if it had answered its version.
    pub(in crate::connect) fn proved(&self) -> Option<Proof> {
        Some(Proof { identity: self.read()?, path: String::new(), version: VERSION.into(), measured: Instant::now() })
    }
}

#[test]
fn codex_from_npm_is_told_by_its_package_and_its_only_program() {
    let it = Installed::here();
    let found = it.read().unwrap();
    assert_eq!(found.canonical, it.script().canonicalize().unwrap());
    let behind = found.behind.as_ref().unwrap();
    assert!(behind.native.starts_with(it.root().canonicalize().unwrap()) && behind.native.ends_with("bin/codex"));
    assert_eq!(behind.version.as_deref(), Some(VERSION));
    let name = it.cmd();
    assert!(told(name.to_str().unwrap(), "") && !through_another(name.to_str().unwrap(), ""));
    // The program beside the package, as npm may also put it.
    std::fs::remove_dir_all(it.root().join("node_modules")).unwrap();
    assert!(it.read().is_none());
    it.native(&it.dir.path().join("lib/node_modules"), arch());
    assert!(it.read().is_some());
}

#[test]
fn another_script_or_package_is_not_codex() {
    type Case = (&'static str, fn(&Installed));
    let cases: [Case; 7] = [
        ("another name", |it| it.says("codex-helper", VERSION)),
        ("another version than its program's", |it| it.says("@openai/codex", "0.179.0")),
        ("another launcher", |it| {
            let package = r#"{"name":"@openai/codex","version":"0.180.0","bin":{"codex":"other.js"}}"#;
            std::fs::write(it.root().join("package.json"), package).unwrap();
        }),
        ("no package", |it| std::fs::remove_file(it.root().join("package.json")).unwrap()),
        ("a script of somebody's", |it| {
            std::fs::remove_file(it.cmd()).unwrap();
            executable(&it.cmd(), b"#!/bin/bash\nexec codex \"$@\"\n");
        }),
        ("both architectures", |it| {
            for arch in ["arm64", "x64"] {
                it.native(&it.root().join("node_modules"), arch);
            }
        }),
        ("a program linked from elsewhere", |it| {
            let native = it.read().unwrap().behind.unwrap().native;
            std::fs::remove_file(&native).unwrap();
            symlink(std::env::current_exe().unwrap(), &native).unwrap();
        }),
    ];
    for (what, change) in cases {
        let it = Installed::here();
        assert!(it.read().is_some(), "{what}");
        change(&it);
        assert!(it.read().is_none(), "{what}");
        assert!(through_another(it.cmd().to_str().unwrap(), ""), "{what}");
    }
}

#[test]
fn a_changed_file_of_the_package_ends_the_proof() {
    let cases: [fn(&Installed) -> PathBuf; 3] =
        [|it| it.script(), |it| it.root().join("package.json"), |it| it.read().unwrap().behind.unwrap().native];
    for which in cases {
        let it = Installed::here();
        let proof = it.proved().unwrap();
        let name = it.cmd();
        assert!(proof.valid_for(name.to_str().unwrap(), "") && proof.holds() && proof.behind_node());
        let file = which(&it);
        let bytes = std::fs::read(&file).unwrap();
        std::fs::write(&file, bytes).unwrap();
        assert!(!proof.holds() && !proof.valid_for(name.to_str().unwrap(), ""), "{file:?}");
    }
}

#[test]
fn a_program_is_the_same_under_another_name_and_a_copy_is_not() {
    let dir = tempfile::tempdir().unwrap();
    let at = |name: &str| dir.path().join(name);
    executable(&at("claude"), b"program");
    std::fs::hard_link(at("claude"), at("claude.exe")).unwrap();
    std::fs::copy(at("claude"), at("copy")).unwrap();
    assert!(same_file(&at("claude"), &at("claude.exe")));
    assert!(!same_file(&at("claude"), &at("copy")) && !same_file(&at("claude"), &at("gone")));
    assert!(told(at("claude.exe").to_str().unwrap(), "") && !through_another(at("claude.exe").to_str().unwrap(), ""));
}

/// The version its program says has to be the package's. `PLY_CONNECT_TEST_CODEX`
/// and `_CLAUDE`: the real ones, as npm installed them.
#[test]
fn the_version_is_asked_through_the_launcher_and_must_be_the_package_s() {
    let path = std::env::var("PATH").unwrap();
    let proofs = Proofs::default();
    // This program is no Codex: it says something else.
    let it = Installed::here();
    assert!(proofs.version(Cli::Codex, it.cmd().to_str().unwrap(), &path).is_none());
    for (key, cli, behind) in [("PLY_CONNECT_TEST_CODEX", Cli::Codex, true), ("PLY_CONNECT_TEST_CLAUDE", Cli::Claude, false)] {
        let Ok(real) = std::env::var(key) else { continue };
        let proof = proofs.probe(cli, &real, &path, None).expect("a real one from npm");
        assert!(proof.behind_node() == behind && proof.holds());
        println!("from npm: {} {}", proof.version(), proof.program().display());
    }
}
