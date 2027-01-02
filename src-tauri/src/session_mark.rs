//! 1.188.0: a mark in the environment of what Plyloft runs in a terminal (a
//! tile, a Builder, a check), so that a server whose starter is gone can be
//! told whose it is: `process_load.rs` asks, for the figures of what the
//! sessions use.
//!
//! The mark is a number that means nothing outside this run: no name, path or
//! id is in it, and nobody can get one from it. Of a process's environment
//! only the mark is read, never kept, logged or written with anything else
//! ([`read_in`]); the bytes it was found in are wiped at once
//! (`process_table.rs`).
//!
//! macOS only. On Windows the Job Object of a session holds all it started.

use sha2::{Digest, Sha256};
use std::sync::OnceLock;

/// Neither KEY, SECRET nor TOKEN is in it: Codex takes those away from the
/// commands it runs.
pub(crate) const NAME: &str = "PLYLOFT_SESSION_MARK";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Mark(u128);

/// What a process's environment says.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Told {
    Mark(Mark),
    /// It can be read, and there is none.
    Unmarked,
    /// macOS shows no environment for its own programs (`sh`, `perl`).
    Hidden,
}

/// The mark of session `id`: the same for the whole run, another in the next.
pub(crate) fn of(id: &str) -> Mark {
    static RUN: OnceLock<[u8; 16]> = OnceLock::new();
    let run = RUN.get_or_init(|| *uuid::Uuid::new_v4().as_bytes());
    let digest = Sha256::new().chain_update(run).chain_update(id).finalize();
    let mut mark = [0; 16];
    mark.copy_from_slice(&digest[..16]);
    Mark(u128::from_be_bytes(mark))
}

/// Before session `id` is started, over any mark that is there already.
pub(crate) fn put(command: &mut portable_pty::CommandBuilder, id: &str) {
    if cfg!(target_os = "macos") {
        command.env(NAME, format!("{:032x}", of(id).0));
    }
}

/// A Plyloft opened from a terminal of another one has that terminal's mark:
/// nothing it starts may carry it on. Once, before any thread.
pub fn forget_inherited() {
    std::env::remove_var(NAME);
}

/// In what `KERN_PROCARGS2` answers: how many arguments, the program, zeros,
/// the arguments, the environment, and after an empty one what the system
/// adds. A mark among the arguments is no mark.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn read_in(answer: &[u8]) -> Told {
    let Some((count, rest)) = answer.split_first_chunk::<4>() else { return Told::Hidden };
    let program = rest.iter().position(|b| *b == 0).unwrap_or(rest.len());
    let rest = &rest[program..];
    let start = rest.iter().position(|b| *b != 0).unwrap_or(rest.len());
    let count = i32::from_ne_bytes(*count).max(0) as usize;
    let mut told = Told::Hidden;
    for entry in rest[start..].split(|b| *b == 0).skip(count).take_while(|entry| !entry.is_empty()) {
        told = Told::Unmarked;
        let value = entry.strip_prefix(NAME.as_bytes()).and_then(|rest| rest.strip_prefix(b"="));
        if let Some(mark) = value.and_then(parse) {
            return Told::Mark(mark);
        }
    }
    told
}

/// The arguments in the same answer, the program's own name first.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn arguments_in(answer: &[u8]) -> impl Iterator<Item = &[u8]> {
    let (count, rest) = answer.split_first_chunk::<4>().map_or((0, &[][..]), |(count, rest)| (i32::from_ne_bytes(*count).max(0) as usize, rest));
    let program = rest.iter().position(|b| *b == 0).unwrap_or(rest.len());
    let rest = &rest[program..];
    let start = rest.iter().position(|b| *b != 0).unwrap_or(rest.len());
    rest[start..].split(|b| *b == 0).take(count)
}

fn parse(value: &[u8]) -> Option<Mark> {
    if value.len() != 32 || !value.iter().all(u8::is_ascii_hexdigit) {
        return None;
    }
    u128::from_str_radix(std::str::from_utf8(value).ok()?, 16).ok().map(Mark)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answer(args: &[&str], env: &[&str]) -> Vec<u8> {
        let mut all = (args.len() as i32).to_ne_bytes().to_vec();
        all.extend(b"/usr/local/bin/node\0\0\0\0\0");
        for text in args.iter().chain(env).chain(&["", "ptr_munge=", "executable_path=/x"]) {
            all.extend(text.as_bytes());
            all.push(0);
        }
        all
    }

    #[test]
    fn a_mark_is_random_and_says_nothing_of_its_session() {
        let id = "0b1c2d3e-0000-4000-8000-000000000001";
        assert_eq!(of(id), of(id));
        assert_ne!(of(id), of("0b1c2d3e-0000-4000-8000-000000000002"));
        let plain = Sha256::digest(id);
        assert_ne!(of(id).0.to_be_bytes(), plain[..16], "nobody can get it from the id");
    }

    #[test]
    fn only_the_environment_says_a_mark() {
        let text = format!("{NAME}={:032x}", of("a").0);
        let other = "SOMETHING=private";
        assert_eq!(read_in(&answer(&["node", "x"], &[other, &text])), Told::Mark(of("a")));
        assert_eq!(read_in(&answer(&["node", &text], &[other])), Told::Unmarked);
        assert_eq!(read_in(&answer(&["node", &text], &[])), Told::Hidden);
        for odd in [format!("{NAME}=12"), format!("{NAME}=+{:031x}", 1), format!("{text}0"), format!("X{text}")] {
            assert_eq!(read_in(&answer(&["node"], &[&odd])), Told::Unmarked, "{odd}");
        }
        // Whatever comes back, cut anywhere.
        let whole = answer(&["node", ""], &[other, &text]);
        for end in 0..whole.len() {
            let _ = read_in(&whole[..end]);
        }
        assert_eq!(read_in(&[255; 9]), Told::Hidden);
    }

    #[test]
    fn the_arguments_end_where_the_environment_starts() {
        let all = answer(&["node", "x"], &["SECRET=y"]);
        assert_eq!(arguments_in(&all).collect::<Vec<_>>(), [&b"node"[..], b"x"]);
        for end in 0..all.len() {
            assert!(arguments_in(&all[..end]).all(|a| !a.starts_with(b"SECRET")));
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_session_gets_its_own_mark_over_another_plylofts() {
        let mut command = portable_pty::CommandBuilder::new("/bin/sh");
        command.env(NAME, "f".repeat(32));
        put(&mut command, "a");
        let has = command.get_env(NAME).and_then(std::ffi::OsStr::to_str).unwrap();
        assert_eq!(parse(has.as_bytes()), Some(of("a")));
    }

    /// Every PTY gets it last, once its id is known, and Plyloft drops the one
    /// it came with before it starts anything.
    #[test]
    fn every_terminal_has_one_and_plyloft_none() {
        let pty = include_str!("pty.rs");
        let code = pty.split("\nmod tests {").next().unwrap();
        assert_eq!(code.matches("session_mark::put(&mut command, &id)").count(), 5);
        assert_eq!(code.matches("pty_folder::start(pair.slave.as_ref(), command)").count(), 5);
        assert_eq!(code.matches(".spawn_command(").count(), 0, "each start asks for its folder first");
        let run = include_str!("lib.rs").split("pub fn run() {").nth(1).unwrap();
        assert!(run.trim_start().starts_with("session_mark::forget_inherited();"));
        std::env::set_var(NAME, "f".repeat(32));
        forget_inherited();
        assert!(std::env::var_os(NAME).is_none());
    }
}
