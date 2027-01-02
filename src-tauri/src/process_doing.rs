//! 1.193.0: what a session's programs do, in the few kinds a person knows
//! ("building", "running tests"), and only where it is certain. From a
//! program's short name; where that is only its language's (`node`,
//! `python3`), from which known tool it runs: `process_table.rs` hands the
//! arguments here and wipes them, and only the kind leaves [`run_by`]. No
//! argument is kept, told or logged.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Doing {
    Building,
    Testing,
    Browser,
    Database,
    /// A virtual machine, an Android emulator among them.
    Virtual,
}

/// A program of this name; `None` when it says nothing.
pub fn by_name(name: &str) -> Option<Doing> {
    let name = name.to_ascii_lowercase();
    if is_cargo_test(&name) {
        return Some(Doing::Testing);
    }
    Some(match name.as_str() {
        "cargo" | "rustc" | "rustdoc" | "clippy-driver" | "build-script-build" | "cc" | "cc1" | "cc1plus" | "clang" | "clang++"
        | "gcc" | "g++" | "ld" | "lld" | "ld64.lld" | "rust-lld" | "collect2" | "ninja" | "swiftc" | "swift-build" | "swift-driver"
        | "swift-frontend" | "xcodebuild" | "xcbbuildservice" | "swbbuildservice" | "actool" | "ibtoold" | "esbuild" | "tsc"
        | "msbuild" => Doing::Building,
        "xctest" | "pytest" => Doing::Testing,
        "postgres" | "mysqld" | "mongod" | "redis-server" => Doing::Database,
        _ if name.starts_with("qemu-system") => Doing::Virtual,
        _ if name.starts_with("google chrome") || name.starts_with("chromium") || name.starts_with("chrome-headless") => Doing::Browser,
        _ => return None,
    })
}

/// `atelier_lib-4b85e0160afa2518`: what `cargo test` runs.
fn is_cargo_test(name: &str) -> bool {
    name.rsplit_once('-').is_some_and(|(of, hash)| {
        !of.is_empty() && hash.len() == 16 && hash.bytes().all(|b| b.is_ascii_hexdigit())
    })
}

/// Programs that run other people's: their own name says only the language.
pub fn is_a_language(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    name == "node" || name == "bun" || name.starts_with("python")
}

/// What a language's program runs, from its arguments: only a known tool, and
/// only where a tool is named (a package's folder, `-m`, the script itself, or
/// the title the tool gives itself). A folder of the person's called `jest`
/// says nothing.
pub fn run_by<'a>(arguments: impl Iterator<Item = &'a [u8]>) -> Option<Doing> {
    let mut module = false;
    // Past the first few they are the tool's own.
    let mut arguments = arguments.take(6).enumerate();
    while let Some((i, argument)) = arguments.next() {
        let Ok(text) = std::str::from_utf8(argument) else { continue };
        if i == 0 {
            // `node (vitest 3)`
            if let Some(kind) = text.split_once('(').and_then(|(_, title)| tool(title.split([' ', ')']).next()?)) {
                return Some(kind);
            }
            continue;
        }
        if module {
            return tool(text);
        }
        if text.starts_with('-') {
            module = text == "-m";
            continue;
        }
        // The first that isn't an option is the script.
        if is_playwright(text) {
            // It also drives a browser for an AI, or installs one.
            return arguments.next().filter(|(_, command)| *command == b"test").map(|_| Doing::Testing);
        }
        let mut parts = text.split(['/', '\\']);
        while let Some(part) = parts.next() {
            if part == "node_modules" {
                let mut package = parts.clone();
                let first = package.next();
                if first == Some("@playwright") && package.next() == Some("test") {
                    return Some(Doing::Testing);
                }
                if let Some(kind) = first.and_then(tool) {
                    return Some(kind);
                }
            }
        }
        return tool(text.rsplit(['/', '\\']).next()?);
    }
    None
}

/// `node_modules/.bin/playwright`, `node_modules/playwright/cli.js`.
fn is_playwright(script: &str) -> bool {
    let mut from_last = script.rsplit(['/', '\\']);
    match from_last.next() {
        Some("playwright") => true,
        Some("cli.js") => from_last.next() == Some("playwright"),
        _ => false,
    }
}

fn tool(name: &str) -> Option<Doing> {
    Some(match name.split('.').next()? {
        "vitest" | "jest" | "jest-worker" | "mocha" | "pytest" | "unittest" => Doing::Testing,
        "tsc" | "webpack" | "webpack-cli" | "rollup" | "esbuild" => Doing::Building,
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_programs_say_what_they_do_and_others_nothing() {
        for (name, kind) in [
            ("rustc", Some(Doing::Building)),
            ("swift-frontend", Some(Doing::Building)),
            ("atelier_lib-4b85e0160afa2518", Some(Doing::Testing)),
            ("Google Chrome Helper", Some(Doing::Browser)),
            ("qemu-system-aarch64", Some(Doing::Virtual)),
            ("claude", None),
            ("node", None),
            ("my-tool-12", None),
            ("-4b85e0160afa2518", None),
        ] {
            assert_eq!(by_name(name), kind, "{name}");
        }
        assert!(is_a_language("node") && is_a_language("Python") && is_a_language("python3.12") && !is_a_language("nodemon"));
    }

    #[test]
    fn a_language_says_the_known_tool_it_runs_and_nothing_else() {
        let of = |all: &[&str]| run_by(all.iter().map(|a| a.as_bytes()));
        assert_eq!(of(&["node", "/w/shop/node_modules/.bin/vitest", "run"]), Some(Doing::Testing));
        assert_eq!(of(&["node", "--max-old-space-size=4096", "/w/node_modules/vitest/dist/workers/forks.js"]), Some(Doing::Testing));
        assert_eq!(of(&["node (vitest 3)"]), Some(Doing::Testing));
        assert_eq!(of(&["node", "/w/node_modules/typescript/lib/tsc.js"]), Some(Doing::Building));
        for tests in [
            &["node", "/w/node_modules/@playwright/test/cli.js", "test"][..],
            &["node", "/w/node_modules/.bin/playwright", "test", "--headed"],
            &["node", "/w/node_modules/playwright/cli.js", "test"],
        ] {
            assert_eq!(of(tests), Some(Doing::Testing), "{tests:?}");
        }
        for not in [
            &["node", "/w/node_modules/@playwright/mcp/cli.js"][..],
            &["node", "/w/node_modules/.bin/playwright", "install"],
            &["node", "/w/node_modules/playwright/cli.js", "run-server"],
            &["node", "/w/node_modules/playwright-core/cli.js", "open"],
            &["python3", "-m", "playwright", "install"],
        ] {
            assert_eq!(of(not), None, "{not:?}");
        }
        assert_eq!(of(&["python3", "-m", "pytest", "-q"]), Some(Doing::Testing));
        assert_eq!(of(&["node", "server.js", "vitest"]), None, "the script's own argument");
        assert_eq!(of(&["node", "/w/jest/server.js"]), None, "a folder of the person's");
        assert_eq!(of(&["node", "/w/node_modules/typescript/lib/tsserver.js"]), None, "an editor's help");
        assert_eq!(of(&["node", "--token=vitest"]), None);
        assert_eq!(of(&[]), None);
    }
}
