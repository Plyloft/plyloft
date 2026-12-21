//! 1.179.0 (C1): Claude accounts — ids, folders, names, rows and the
//! signed-in read, on a temporary app config folder. Nothing here calls
//! [`init`]: the folder is passed to the `_in` functions, so no test leaves a
//! global behind for another.

use super::*;
use crate::settings::{AiAccountEntry, ClaudeAccountsSettings};

fn entry(id: &str, name: &str) -> AiAccountEntry {
    AiAccountEntry {
        id: id.into(),
        name: name.into(),
        added_at: "2026-11-27T10:00:00.000Z".into(),
        uses_main: None,
        continue_on_explained: false,
        extra: serde_json::Map::new(),
    }
}

fn accounts(list: &[(&str, &str)]) -> ClaudeAccountsSettings {
    ClaudeAccountsSettings {
        accounts: list.iter().map(|(id, name)| entry(id, name)).collect(),
        ..ClaudeAccountsSettings::default()
    }
}

#[test]
fn ids_are_short_url_safe_and_never_one_in_use() {
    for _ in 0..50 {
        let id = new_id(|_| false);
        assert_eq!(id.len(), 8);
        assert!(valid_id(&id), "{id}");
        assert!(id.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()), "{id}");
    }
    // An id in use is never given again: the first three draws are taken.
    let draws = std::cell::Cell::new(0);
    let id = new_id(|_| {
        draws.set(draws.get() + 1);
        draws.get() <= 3
    });
    assert_eq!(draws.get(), 4);
    assert!(valid_id(&id));
    for bad in ["", "A1B2C3D4", "a1b2c3d4 ", "../x", "a/b", "a\\b", "a.b", "é"] {
        assert!(!valid_id(bad), "{bad:?}");
    }
    assert!(!valid_id(&"a".repeat(33)));
    assert!(valid_id(&"a".repeat(32)));
}

#[test]
fn main_is_todays_folder_and_an_account_is_its_own() {
    let config = tempfile::tempdir().unwrap();
    assert_eq!(claude_dir_in(config.path(), None), crate::claude_session::claude_config_dir());
    assert_eq!(
        claude_dir_in(config.path(), Some("a1b2c3d4")),
        Some(config.path().join("ai-accounts").join("claude").join("a1b2c3d4"))
    );
    for bad in ["", "..", "../x", "A1B2C3D4", "/tmp/x"] {
        assert_eq!(claude_dir_in(config.path(), Some(bad)), None, "{bad:?}");
    }
}

/// Main's sessions get nothing new; another account's get its folder in
/// `CLAUDE_CONFIG_DIR`, spelled exactly as its folder is (the text the CLI
/// hashes for its keychain item).
#[test]
fn only_an_account_session_gets_claude_config_dir() {
    let config = tempfile::tempdir().unwrap();
    assert_eq!(spawn_env(None), Some(Vec::new()));
    assert_eq!(spawn_env_in(config.path(), None), Some(Vec::new()));
    let dir = claude_dir_in(config.path(), Some("a1b2c3d4")).unwrap();
    assert_eq!(
        spawn_env_in(config.path(), Some("a1b2c3d4")),
        Some(vec![("CLAUDE_CONFIG_DIR".to_string(), dir.to_string_lossy().into_owned())])
    );
    assert_eq!(spawn_env_in(config.path(), Some("../x")), None, "never Main in its place");
}

#[test]
fn a_folder_is_made_once_and_only_for_an_id() {
    let config = tempfile::tempdir().unwrap();
    let dir = create_folder_in(config.path(), "a1b2c3d4").unwrap();
    assert_eq!(dir, claude_accounts_root(config.path()).join("a1b2c3d4"));
    assert!(dir.is_dir());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777, 0o700);
    }
    assert_eq!(
        create_folder_in(config.path(), "a1b2c3d4").unwrap_err().kind(),
        std::io::ErrorKind::AlreadyExists,
        "an existing folder is never taken over"
    );
    assert!(create_folder_in(config.path(), "../escape").is_err());
    assert!(!config.path().join("escape").exists());
}

/// Removal follows no link: a link inside the folder goes as a link, the
/// folder it points to stays; a folder that is itself a link goes as a link.
#[cfg(unix)]
#[test]
fn removing_a_folder_never_follows_a_link() {
    let config = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    std::fs::write(outside.path().join("keep.txt"), b"keep").unwrap();

    let dir = create_folder_in(config.path(), "a1b2c3d4").unwrap();
    std::fs::create_dir_all(dir.join("projects").join("p")).unwrap();
    std::fs::write(dir.join("projects").join("p").join("s.jsonl"), b"{}").unwrap();
    std::fs::write(dir.join("settings.json"), b"{}").unwrap();
    std::os::unix::fs::symlink(outside.path(), dir.join("skills")).unwrap();
    std::os::unix::fs::symlink(outside.path(), dir.join("projects").join("linked")).unwrap();
    remove_folder_in(config.path(), "a1b2c3d4").unwrap();
    assert!(!dir.exists());
    assert!(outside.path().join("keep.txt").exists(), "what a link pointed to stays");
    // Already gone is fine.
    remove_folder_in(config.path(), "a1b2c3d4").unwrap();

    let root = claude_accounts_root(config.path());
    std::os::unix::fs::symlink(outside.path(), root.join("b1b2c3d4")).unwrap();
    remove_folder_in(config.path(), "b1b2c3d4").unwrap();
    assert!(std::fs::symlink_metadata(root.join("b1b2c3d4")).is_err());
    assert!(outside.path().join("keep.txt").exists());

    assert!(remove_folder_in(config.path(), "../x").is_err());
}

/// An accounts folder that is a link is refused for making and removing:
/// what is made or deleted through it would be somewhere else.
#[cfg(unix)]
#[test]
fn an_accounts_folder_that_is_a_link_is_refused() {
    let config = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(outside.path().join("claude").join("a1b2c3d4")).unwrap();
    std::os::unix::fs::symlink(outside.path(), config.path().join("ai-accounts")).unwrap();
    assert!(create_folder_in(config.path(), "c1b2c3d4").is_err());
    assert!(remove_folder_in(config.path(), "a1b2c3d4").is_err());
    assert!(outside.path().join("claude").join("a1b2c3d4").is_dir());
}

#[test]
fn repair_protects_the_accounts_folders_and_each_account() {
    let config = tempfile::tempdir().unwrap();
    create_folder_in(config.path(), "a1b2c3d4").unwrap();
    create_folder_in(config.path(), "b1b2c3d4").unwrap();
    let mut dirs = protected_dirs_in(config.path());
    dirs.sort();
    let root = claude_accounts_root(config.path());
    let mut want = vec![
        config.path().join("ai-accounts"),
        root.clone(),
        root.join("a1b2c3d4"),
        root.join("b1b2c3d4"),
    ];
    want.sort();
    assert_eq!(dirs, want);
    // No accounts yet: the two folders are still protected.
    let empty = tempfile::tempdir().unwrap();
    assert_eq!(protected_dirs_in(empty.path()).len(), 2);
}

#[test]
fn signed_in_says_yes_no_or_cant_tell() {
    use CredentialSeen::*;
    for main in [true, false] {
        assert_eq!(seen(Present, Absent, main), SignedIn::Yes);
        assert_eq!(seen(Absent, Present, main), SignedIn::Yes);
        assert_eq!(seen(Unreadable, Present, main), SignedIn::Yes);
        assert_eq!(seen(Unreadable, Absent, main), SignedIn::Unknown);
        assert_eq!(seen(Absent, Unreadable, main), SignedIn::Unknown);
    }
    // Nothing seen: an account folder Plyloft made is not signed in; Main
    // may be signed in another way (an API key), so Plyloft can't tell.
    assert_eq!(seen(Absent, Absent, false), SignedIn::No);
    assert_eq!(seen(Absent, Absent, true), SignedIn::Unknown);
    assert_eq!(serde_json::to_value(SignedIn::Unknown).unwrap(), "unknown");
}

/// The folder's own `.credentials.json`, by its presence alone (Windows, and
/// the macOS fallback). Main's login is never looked at for an account.
#[test]
fn an_accounts_login_file_is_found_in_its_own_folder() {
    let config = tempfile::tempdir().unwrap();
    let dir = create_folder_in(config.path(), "a1b2c3d4").unwrap();
    std::fs::write(dir.join(".credentials.json"), b"").unwrap();
    assert_eq!(signed_in_at(&dir), SignedIn::Yes);
    #[cfg(not(target_os = "macos"))]
    {
        std::fs::remove_file(dir.join(".credentials.json")).unwrap();
        assert_eq!(signed_in_at(&dir), SignedIn::No);
    }
}

#[test]
fn names_are_trimmed_capped_unique_and_main_is_reserved() {
    let list = accounts(&[("a1b2c3d4", "Work")]);
    assert_eq!(clean_name("  Second \t Max\n"), "Second Max");
    assert_eq!(clean_name("Wo\u{7}rk"), "Wo rk");
    assert_eq!(check_name(&list, Target::New, "  Second   Max "), Ok("Second Max".into()));
    for empty in ["", "   ", "\n\t"] {
        assert_eq!(check_name(&list, Target::New, empty), Err(NAME_EMPTY.into()), "{empty:?}");
    }
    assert_eq!(check_name(&list, Target::New, &"x".repeat(41)), Err(NAME_TOO_LONG.into()));
    assert!(check_name(&list, Target::New, &"é".repeat(40)).is_ok(), "characters, not bytes");
    assert_eq!(
        check_name(&list, Target::New, "work"),
        Err("You already have an account named work.".into())
    );
    for main in ["Main", "main", " MAIN "] {
        assert_eq!(
            check_name(&list, Target::New, main),
            Err(name_taken(&clean_name(main))),
            "{main:?}"
        );
        assert!(check_name(&list, Target::Main, main).is_ok(), "Main keeps its own name");
    }
    // Renaming an account to its own name, another case: fine.
    assert_eq!(check_name(&list, Target::Account("a1b2c3d4"), "WORK"), Ok("WORK".into()));
    // Main can't take another account's name, nor an account Main's.
    assert!(check_name(&list, Target::Main, "Work").is_err());
    let renamed = ClaudeAccountsSettings { main_name: Some("Personal".into()), ..list.clone() };
    assert_eq!(main_name(&renamed), "Personal");
    assert!(check_name(&renamed, Target::New, "personal").is_err());
    assert!(check_name(&renamed, Target::Account("a1b2c3d4"), "Personal").is_err());
    assert!(check_name(&renamed, Target::New, "Main").is_err(), "Main stays reserved");
    assert_eq!(main_name(&ClaudeAccountsSettings::default()), "Main");
}

#[test]
fn rows_put_main_first_and_mark_where_new_sessions_start() {
    let config = tempfile::tempdir().unwrap();
    let mut list = accounts(&[("a1b2c3d4", "Work"), ("b1b2c3d4", "Second Max")]);
    let dir = |account: Option<&str>| match account {
        None => Some(std::path::PathBuf::from("/Users/someone/.claude")),
        Some(_) => claude_dir_in(config.path(), account),
    };
    let state = |account: Option<&str>| match account {
        None => SignedIn::Unknown,
        Some("a1b2c3d4") => SignedIn::Yes,
        Some(_) => SignedIn::No,
    };
    let rows = rows_with(&list, dir, state);
    assert_eq!(rows.len(), 3);
    assert_eq!(rows[0].id, None);
    assert_eq!(rows[0].name, "Main");
    assert!(rows[0].is_current, "no current: Main");
    assert_eq!(rows[0].folder.as_deref(), Some("/Users/someone/.claude"));
    assert_eq!(rows[1].id.as_deref(), Some("a1b2c3d4"));
    assert_eq!(rows[1].signed_in, SignedIn::Yes);
    assert_eq!(rows[2].signed_in, SignedIn::No);
    assert_eq!(
        rows[1].folder.as_deref().map(std::path::PathBuf::from),
        claude_dir_in(config.path(), Some("a1b2c3d4"))
    );

    list.current = Some("b1b2c3d4".into());
    let rows = rows_with(&list, dir, state);
    assert_eq!(rows.iter().filter(|r| r.is_current).count(), 1);
    assert!(rows[2].is_current);

    // A current account that isn't listed reads as Main.
    list.current = Some("ffffffff".into());
    let rows = rows_with(&list, dir, state);
    assert!(rows[0].is_current && !rows[1].is_current && !rows[2].is_current);

    let json = serde_json::to_value(&rows[1]).unwrap();
    assert_eq!(
        json,
        serde_json::json!({
            "id": "a1b2c3d4",
            "name": "Work",
            "signedIn": "yes",
            "isCurrent": false,
            "folder": json["folder"].clone(),
            "primary": false,
            // A 1.179.0 account nobody chose for yet: absent, not `false`.
            "usesMain": null,
            "sharedProjects": 0,
            // 1.180.1: the first-time sheet wasn't confirmed for it yet.
            "continueOnExplained": false,
        })
    );
    assert_eq!(serde_json::to_value(&rows[0]).unwrap()["id"], serde_json::Value::Null);
}

#[test]
fn the_approved_words_are_word_for_word() {
    assert_eq!(name_taken("Work"), "You already have an account named Work.");
    assert_eq!(sessions_running(2, "Work"), "Close 2 sessions running on Work first.");
    assert_eq!(sessions_running(1, "Work"), "Close 1 session running on Work first.");
}

/// Plyloft never reads a credential here and runs nothing: the signed-in
/// read is `claude_auth`'s attribute look.
#[test]
fn nothing_here_reads_a_secret_or_runs_a_program() {
    let source = include_str!("ai_accounts.rs");
    let code: String = source
        .lines()
        .take_while(|line| !line.starts_with("#[cfg(test)]"))
        .filter(|line| !line.trim_start().starts_with("//"))
        .collect::<Vec<_>>()
        .join("\n");
    for forbidden in ["Command", "process::", "read_to_string", "fs::read(", "load_data", "reqwest"] {
        assert!(!code.contains(forbidden), "ai_accounts.rs must not use `{forbidden}`");
    }
}

// ── C2: every session's reader follows its account ─────────────────────

/// What reads Claude's one folder without asking which account: Main's
/// folder (`claude_session::claude_config_dir`) or the variable that moves
/// it. Each such read outside the files below would read Main's files for a
/// session on another account (a transcript not found, the wrong answer
/// pasted by Compare, the wrong trust or settings).
const SINGLE_FOLDER_READS: [&str; 3] = ["claude_config_dir()", "var(\"CLAUDE_CONFIG_DIR\")", "var_os(\"CLAUDE_CONFIG_DIR\")"];

/// The files allowed to read it, how many times, and why.
const SINGLE_FOLDER_ALLOWED: &[(&str, usize, &str)] = &[
    ("ai_accounts.rs", 2, "the accessor: Main's folder is `claude_dir(None)`"),
    ("claude_session.rs", 3, "defines Main's folder and Main's `.claude.json`; an account's go through `ai_accounts`"),
    ("claude_theme.rs", 1, "Main's own theme (`main_config_dir`); an account's is read from its folder"),
    ("cli_health.rs", 1, "Diagnostics and Repair inputs, Main's row (rows per account are card C7)"),
    ("doctor_reads.rs", 1, "Diagnostics' update channel, read from Main only"),
    ("claude_auth.rs", 1, "Main's signed-in check; an account's is `read_for_dir` on its folder"),
];

/// A file's code: its tests and comment lines left out.
fn code_of(source: &str) -> String {
    let end = ["\n#[cfg(test)]\nmod tests", "\n#[cfg(test)]\n#[path"]
        .iter()
        .filter_map(|marker| source.find(marker))
        .min()
        .unwrap_or(source.len());
    source[..end]
        .lines()
        .filter(|line| !line.trim_start().starts_with("//"))
        .collect::<Vec<_>>()
        .join("\n")
}

fn rust_files(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(dir).unwrap().flatten() {
        let path = entry.path();
        if path.is_dir() {
            rust_files(&path, out);
        } else if path.extension().is_some_and(|e| e == "rs")
            && !path.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.ends_with("_tests.rs"))
        {
            out.push(path);
        }
    }
}

/// 1.179.0 (C2): no new read of Claude's single folder appears outside
/// `ai_accounts` and the reasoned list above; a reader of a session's files
/// asks for the folder of the session's account
/// (`ai_accounts::claude_dir`, `recorded_claude_dir`, `CliHomes::claude_for`).
#[test]
fn no_reader_takes_claudes_single_folder_outside_the_allowed_list() {
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut files = Vec::new();
    rust_files(&src, &mut files);
    assert!(files.len() > 100, "the crate's sources were found");
    for file in files {
        let code = code_of(&std::fs::read_to_string(&file).unwrap());
        let found: usize = SINGLE_FOLDER_READS.iter().map(|read| code.matches(read).count()).sum();
        let name = file.strip_prefix(&src).unwrap().to_string_lossy().replace('\\', "/");
        let allowed = SINGLE_FOLDER_ALLOWED.iter().find(|(allowed, _, _)| *allowed == name);
        match allowed {
            Some((_, most, why)) => assert!(
                found <= *most,
                "{name} reads Claude's single folder {found} times, past its {most} ({why}): ask for the session's account's folder"
            ),
            None => assert_eq!(found, 0, "{name} reads Claude's single folder: ask for the session's account's folder (`ai_accounts`)"),
        }
    }
}

// ── C2: which account a session runs on ────────────────────────────────

#[test]
fn a_new_session_takes_the_current_account_and_a_resume_its_recorded_one() {
    let mut list = accounts(&[("a1b2c3d4", "Work"), ("e5f6a7b8", "Second")]);
    assert_eq!(current_in(&list), None, "Main until one is chosen");
    list.current = Some("a1b2c3d4".into());
    assert_eq!(current_in(&list).as_deref(), Some("a1b2c3d4"));
    assert_eq!(chosen_in(&list, None).unwrap().as_deref(), Some("a1b2c3d4"), "absent: the current one");
    assert_eq!(chosen_in(&list, Some("e5f6a7b8")).unwrap().as_deref(), Some("e5f6a7b8"));
    assert_eq!(chosen_in(&list, Some("00000000")), Err(UNKNOWN_ACCOUNT.to_string()), "never Main in its place");
    // Started on Work; new sessions then switched to Main: Resume stays on Work.
    list.current = None;
    assert_eq!(for_resume_in(&list, Some("a1b2c3d4")).unwrap().as_deref(), Some("a1b2c3d4"));
    assert_eq!(for_resume_in(&list, None).unwrap(), None, "Main stays Main");
    // Work removed: its sessions are not resumed anywhere else.
    list.accounts.retain(|a| a.id != "a1b2c3d4");
    assert_eq!(for_resume_in(&list, Some("a1b2c3d4")), Err(ACCOUNT_REMOVED.to_string()));
    assert_eq!(ACCOUNT_REMOVED, "Its account was removed from Plyloft.");
    // A `current` naming no listed account reads as Main.
    list.current = Some("a1b2c3d4".into());
    assert_eq!(current_in(&list), None);
}

#[test]
fn a_recorded_accounts_folder_is_read_only_while_it_is_there() {
    let config = tempfile::tempdir().unwrap();
    test_root::set(Some(config.path().to_path_buf()));
    let dir = create_folder_in(config.path(), "a1b2c3d4").unwrap();
    assert_eq!(recorded_claude_dir(Some("a1b2c3d4")), Some(dir.clone()));
    assert!(!recorded_account_removed(Some("a1b2c3d4")));
    assert_eq!(recorded_claude_dir(None), crate::claude_session::claude_config_dir(), "Main");
    assert!(!recorded_account_removed(None), "Main is never removed");
    assert_eq!(account_dirs(), vec![(Some("a1b2c3d4".to_string()), dir)]);
    remove_folder_in(config.path(), "a1b2c3d4").unwrap();
    assert_eq!(recorded_claude_dir(Some("a1b2c3d4")), None, "never another folder in its place");
    assert!(recorded_account_removed(Some("a1b2c3d4")));
    assert!(account_dirs().is_empty());
    test_root::set(None);
}

/// Remove counts the sessions running on the account (`PtyRegistry`); an
/// empty registry has none.
#[test]
fn an_account_with_no_session_has_none_running() {
    let registry = crate::pty::PtyRegistry::default();
    assert_eq!(registry.sessions_on_account("a1b2c3d4"), 0);
}

/// The sheet's read before Remove and the removal's refusal are one
/// sentence: one running session gives it, none gives nothing.
#[test]
fn removal_is_blocked_with_the_refusal_only_while_sessions_run() {
    let registry = crate::pty::PtyRegistry::default();
    assert_eq!(removal_blocked(registry.sessions_on_account("a1b2c3d4"), "Work"), None);
    assert_eq!(removal_blocked(0, "Work"), None);
    assert_eq!(removal_blocked(1, "Work").as_deref(), Some("Close 1 session running on Work first."));
    assert_eq!(removal_blocked(2, "Work"), Some(sessions_running(2, "Work")));
}

// ── C3: Main by its id, and Start fresh on another account ─────────────

/// The new-session menu's `Claude on Main` while another account is current
/// asks for [`MAIN_ID`] and runs on Main as today (no `CLAUDE_CONFIG_DIR`);
/// absent is still the current one. Asking changes nothing about it.
#[test]
fn main_is_asked_for_by_its_id_while_another_account_is_current() {
    let config = tempfile::tempdir().unwrap();
    let mut list = accounts(&[("a1b2c3d4", "Work")]);
    list.current = Some("a1b2c3d4".into());
    let main = chosen_in(&list, Some(MAIN_ID));
    assert_eq!(main, Ok(None), "Main, not the current account");
    assert_eq!(spawn_env_in(config.path(), main.unwrap().as_deref()), Some(Vec::new()), "no variable for Main");
    assert_eq!(chosen_in(&list, None).unwrap().as_deref(), Some("a1b2c3d4"), "absent: the current one");
    // A resumed tile that names Main by that id stays on Main.
    assert_eq!(for_resume_in(&list, Some(MAIN_ID)), Ok(None));
    // No id Plyloft makes (8 hex characters) is Main's.
    assert!(!MAIN_ID.bytes().all(|b| b.is_ascii_hexdigit()));
    assert_eq!(list.current.as_deref(), Some("a1b2c3d4"), "the current account is left as it was");
}

/// Start fresh on {name} (`builder_start`'s `account`, decided by
/// [`chosen_in`] in `builder::start`): the new Builder runs on the account
/// named, with its folder in `CLAUDE_CONFIG_DIR`; an id no account has is
/// refused; absent is today's Start fresh, on the current one. The spawn
/// itself needs an `AppHandle`, which no Builder start test has: this pins
/// the decision and the variable it gives.
#[test]
fn start_fresh_on_an_account_runs_there_and_an_unknown_one_is_refused() {
    let config = tempfile::tempdir().unwrap();
    let mut list = accounts(&[("a1b2c3d4", "Work"), ("e5f6a7b8", "Second")]);
    // The Builder stopped on Main, new sessions start on Main: on Work.
    let chosen = chosen_in(&list, Some("a1b2c3d4")).unwrap();
    assert_eq!(chosen.as_deref(), Some("a1b2c3d4"));
    let dir = claude_dir_in(config.path(), chosen.as_deref()).unwrap();
    assert_eq!(
        spawn_env_in(config.path(), chosen.as_deref()),
        Some(vec![(CONFIG_DIR_VAR.to_string(), dir.to_string_lossy().into_owned())])
    );
    assert_eq!(list.current, None, "nothing switches by itself");
    // The Builder stopped on Work, the current one: Main, by its id.
    list.current = Some("a1b2c3d4".into());
    assert_eq!(chosen_in(&list, Some(MAIN_ID)), Ok(None));
    // Unknown, or removed since the window read the list: refused.
    assert_eq!(chosen_in(&list, Some("00000000")), Err(UNKNOWN_ACCOUNT.to_string()));
    list.accounts.retain(|a| a.id != "e5f6a7b8");
    assert_eq!(chosen_in(&list, Some("e5f6a7b8")), Err(UNKNOWN_ACCOUNT.to_string()));
    // Absent: the current one, as Start fresh always started.
    assert_eq!(chosen_in(&list, None).unwrap().as_deref(), Some("a1b2c3d4"));
}

// ── 1.180.0 (E4): primary and secondary ────────────────────────────────

/// What a folder holds, without following a link: each path with its bytes,
/// or the target a link names.
fn snapshot(root: &Path) -> Vec<(String, String)> {
    fn walk(root: &Path, dir: &Path, out: &mut Vec<(String, String)>) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let path = entry.path();
            let rel = path.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
            let kind = entry.file_type().unwrap();
            if kind.is_symlink() {
                out.push((rel, format!("link {}", std::fs::read_link(&path).unwrap().display())));
            } else if kind.is_dir() {
                out.push((rel.clone(), "dir".into()));
                walk(root, &path, out);
            } else {
                out.push((rel, String::from_utf8_lossy(&std::fs::read(&path).unwrap()).into_owned()));
            }
        }
    }
    let mut out = Vec::new();
    walk(root, root, &mut out);
    out.sort();
    out
}

/// A primary with one skill, settings, a project with a transcript and its
/// memory.
fn fake_main() -> tempfile::TempDir {
    let main = tempfile::tempdir().unwrap();
    let skill = main.path().join("skills").join("tidy");
    std::fs::create_dir_all(&skill).unwrap();
    std::fs::write(skill.join("SKILL.md"), b"tidy").unwrap();
    std::fs::write(main.path().join("settings.json"), br#"{"cleanupPeriodDays":45}"#).unwrap();
    let project = main.path().join("projects").join("-tmp-proj");
    std::fs::create_dir_all(project.join("memory")).unwrap();
    std::fs::write(project.join("s1.jsonl"), b"{}").unwrap();
    std::fs::write(project.join("memory").join("MEMORY.md"), b"remember").unwrap();
    main
}

fn is_link(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink())
}

#[test]
fn the_new_words_are_word_for_word() {
    assert_eq!(not_linked("Work", "Main"), "Plyloft couldn't link Work to Main's skills and settings. Nothing was changed.");
    assert_eq!(not_given_back("Work"), "Plyloft couldn't give Work back its own skills and settings. Nothing was changed.");
    assert_eq!(use_main_refusal(true, "Work", "Main"), not_linked("Work", "Main"));
    assert_eq!(use_main_refusal(false, "Work", "Main"), not_given_back("Work"));
    assert_eq!(change_waits("Work"), "Plyloft is finishing a change for Work. Restart Plyloft, then remove it.");
    // S53: a switch or an Add that stopped half way, finished at the launch.
    assert_eq!(finishing_change("Work"), "Plyloft is finishing this change for Work. Restart Plyloft to complete it.");
    let half = crate::claude_share::ShareError::LeftForLaunch("x".into());
    assert_eq!(share_refusal(true, &half, "Work", "Main"), finishing_change("Work"));
    assert_eq!(share_refusal(false, &half, "Work", "Main"), finishing_change("Work"));
    let clash = crate::claude_share::ShareError::Clash("/x".into());
    assert_eq!(share_refusal(true, &clash, "Work", "Main"), not_linked("Work", "Main"));
    assert_eq!(share_refusal(false, &clash, "Work", "Main"), not_given_back("Work"));
    // S33 for the switch while sessions run: the approved Remove sentence.
    assert_eq!(sessions_running(2, "Work"), "Close 2 sessions running on Work first.");
}

/// The primary's row is the one with no id; a secondary carries its
/// `usesMain`; the shared projects are counted for secondaries only.
#[test]
fn rows_mark_the_primary_and_carry_each_secondary_s_sharing() {
    let mut list = accounts(&[("a1b2c3d4", "Work"), ("b1b2c3d4", "Old")]);
    list.accounts[0].uses_main = Some(true);
    list.accounts.push(AiAccountEntry { uses_main: Some(false), ..entry("c1b2c3d4", "Own") });
    let dir = |_: Option<&str>| None::<std::path::PathBuf>;
    let rows = with_shares(rows_with(&list, dir, |_| SignedIn::Yes), |id| if id == "a1b2c3d4" { 3 } else { 0 });
    assert!(rows[0].primary && rows[0].uses_main.is_none() && rows[0].shared_projects == 0);
    assert!(!rows[1].primary && rows[1].uses_main == Some(true));
    assert_eq!(rows[1].shared_projects, 3);
    assert_eq!(rows[2].uses_main, None, "a 1.179.0 account: nobody chose yet, so its row asks");
    assert_eq!(rows[3].uses_main, Some(false), "chosen its own: not asked again");
    let json = serde_json::to_value(&rows[1]).unwrap();
    assert_eq!(json["usesMain"], true);
    assert_eq!(json["sharedProjects"], 3);
    assert_eq!(serde_json::to_value(&rows[2]).unwrap()["usesMain"], serde_json::Value::Null);
    assert_eq!(serde_json::to_value(&rows[3]).unwrap()["usesMain"], false);
}

/// Add: the new folder uses the primary's skills (a link per skill) and a
/// copy of its settings; the primary is untouched. With no primary folder it
/// is refused (the command then removes the folder: S32).
#[cfg(unix)]
#[test]
fn a_new_account_uses_the_primary_s_skills_and_settings() {
    let config = tempfile::tempdir().unwrap();
    let main = fake_main();
    let before = snapshot(main.path());
    let dir = create_folder_in(config.path(), "a1b2c3d4").unwrap();
    use_main_for_new(config.path(), Some(main.path()), "a1b2c3d4").unwrap();
    assert!(is_link(&dir.join("skills").join("tidy")), "one link per skill");
    assert!(dir.join("skills").join("tidy").join("SKILL.md").is_file());
    assert_eq!(std::fs::read(dir.join("settings.json")).unwrap(), br#"{"cleanupPeriodDays":45}"#);
    assert!(!is_link(&dir.join("settings.json")), "settings are a copy, never a link");
    assert_eq!(snapshot(main.path()), before, "the primary is unchanged");

    create_folder_in(config.path(), "b1b2c3d4").unwrap();
    assert!(use_main_for_new(config.path(), None, "b1b2c3d4").is_err());
}

/// Before each session on a secondary that uses the primary's things: a
/// skill added to the primary is linked, a deleted one's broken link goes,
/// the settings copy is fresh. One that doesn't use them is left alone.
#[cfg(unix)]
#[test]
fn before_a_session_the_links_and_the_settings_copy_are_brought_up_to_date() {
    crate::claude_share::test_lock::own_for_this_thread();
    let config = tempfile::tempdir().unwrap();
    let main = fake_main();
    let on = create_folder_in(config.path(), "a1b2c3d4").unwrap();
    let off = create_folder_in(config.path(), "b1b2c3d4").unwrap();
    use_main_for_new(config.path(), Some(main.path()), "a1b2c3d4").unwrap();

    let fresh = main.path().join("skills").join("fresh");
    std::fs::create_dir_all(&fresh).unwrap();
    std::fs::write(fresh.join("SKILL.md"), b"new").unwrap();
    std::fs::remove_dir_all(main.path().join("skills").join("tidy")).unwrap();
    std::fs::write(main.path().join("settings.json"), br#"{"cleanupPeriodDays":10}"#).unwrap();

    before_session_in(config.path(), main.path(), "a1b2c3d4");
    assert!(is_link(&on.join("skills").join("fresh")));
    assert!(std::fs::symlink_metadata(on.join("skills").join("tidy")).is_err(), "the broken link went");
    assert_eq!(std::fs::read(on.join("settings.json")).unwrap(), br#"{"cleanupPeriodDays":10}"#);

    // While a sharing change stays in the journal past the short wait,
    // nothing is refreshed this time.
    let late = main.path().join("skills").join("late");
    std::fs::create_dir_all(&late).unwrap();
    let journal = crate::claude_share::journal_path(config.path());
    let pending = serde_json::json!({ "version": 1, "steps": [{ "op": "useMain", "main": main.path(), "account": &on, "on": true }] });
    std::fs::write(&journal, pending.to_string()).unwrap();
    before_session_in(config.path(), main.path(), "a1b2c3d4");
    assert!(std::fs::symlink_metadata(on.join("skills").join("late")).is_err());
    std::fs::remove_file(&journal).unwrap();

    before_session_in(config.path(), main.path(), "b1b2c3d4");
    assert!(!off.join("skills").exists(), "an account on its own things is left alone");
    assert!(!off.join("settings.json").exists());
    // An id Plyloft doesn't make, or a folder that is gone: nothing, and no panic.
    before_session_in(config.path(), main.path(), "../x");
    before_session_in(config.path(), main.path(), "c1b2c3d4");
}

/// The hook sits in `spawn_env`, the one place every session on an account
/// passes through; the environment is the same as before. The links are the
/// engine's own (`platform::link`: a symbolic link, or a junction on a
/// Windows that refuses one).
fn spawn_hook_case() {
    crate::claude_share::test_lock::own_for_this_thread();
    let config = tempfile::tempdir().unwrap();
    let main = fake_main();
    let dir = create_folder_in(config.path(), "a1b2c3d4").unwrap();
    use_main_for_new(config.path(), Some(main.path()), "a1b2c3d4").unwrap();
    let fresh = main.path().join("skills").join("fresh");
    std::fs::create_dir_all(&fresh).unwrap();

    test_root::set(Some(config.path().to_path_buf()));
    test_root::set_main(Some(main.path().to_path_buf()));
    let env = spawn_env(Some("a1b2c3d4"));
    test_root::set_main(None);
    test_root::set(None);
    assert_eq!(env, spawn_env_in(config.path(), Some("a1b2c3d4")));
    assert!(is_link(&dir.join("skills").join("fresh")), "linked before the session");
}

#[cfg(unix)]
#[test]
fn spawn_env_makes_a_secondary_ready_for_its_session() {
    spawn_hook_case();
}

#[cfg(windows)]
#[test]
fn spawn_env_makes_a_secondary_ready_for_its_session_on_windows() {
    spawn_hook_case();
}

/// Every secondary gets the primary's `cleanupPeriodDays` (E0, T4; one on the
/// primary's settings has the same value in its copy); Main nothing.
#[cfg(unix)]
#[test]
fn every_secondary_is_given_the_primary_s_cleanup_period() {
    let config = tempfile::tempdir().unwrap();
    let main = fake_main();
    create_folder_in(config.path(), "a1b2c3d4").unwrap();
    create_folder_in(config.path(), "b1b2c3d4").unwrap();
    use_main_for_new(config.path(), Some(main.path()), "a1b2c3d4").unwrap();
    test_root::set(Some(config.path().to_path_buf()));
    test_root::set_main(Some(main.path().to_path_buf()));
    let (on, own, primary) = (cleanup_days_for(Some("a1b2c3d4")), cleanup_days_for(Some("b1b2c3d4")), cleanup_days_for(None));
    test_root::set_main(None);
    test_root::set(None);
    assert_eq!(on, Some(45));
    assert_eq!(own, Some(45));
    assert_eq!(primary, None);
}

/// Remove of a secondary that shares a project and the primary's skills:
/// the links go as links, and the primary's transcript, memory and skills
/// are exactly as they were (F9, W1.7).
#[cfg(unix)]
#[test]
fn removing_a_secondary_that_shares_leaves_the_primary_as_it_was() {
    let config = tempfile::tempdir().unwrap();
    let main = fake_main();
    let dir = create_folder_in(config.path(), "a1b2c3d4").unwrap();
    use_main_for_new(config.path(), Some(main.path()), "a1b2c3d4").unwrap();
    let pair = share_pair_in(config.path(), main.path(), "a1b2c3d4");
    pair.link_projects(&["-tmp-proj".to_string()]).unwrap();
    pair.link_conversation_side().unwrap();
    assert!(is_link(&dir.join("projects").join("-tmp-proj")));
    assert_eq!(pair.shared_projects(), 1);
    let before = snapshot(main.path());

    assert!(!removal_waits_for_launch(config.path(), "a1b2c3d4"));
    remove_folder_in(config.path(), "a1b2c3d4").unwrap();
    assert!(!dir.exists());
    assert_eq!(snapshot(main.path()), before, "nothing of the primary's went");
}

/// Remove waits while the journal holds a step of that account (an
/// unreadable journal counts as one); another account's step doesn't stop it.
#[test]
fn remove_waits_while_a_change_of_its_folders_is_left_for_the_launch() {
    let config = tempfile::tempdir().unwrap();
    create_folder_in(config.path(), "a1b2c3d4").unwrap();
    let journal = crate::claude_share::journal_path(config.path());
    let account = claude_accounts_root(config.path()).join("a1b2c3d4");
    let step = serde_json::json!({ "version": 1, "steps": [{ "op": "useMain", "main": "/nowhere", "account": account, "on": true }] });
    std::fs::write(&journal, step.to_string()).unwrap();
    assert!(removal_waits_for_launch(config.path(), "a1b2c3d4"));
    assert!(!removal_waits_for_launch(config.path(), "b1b2c3d4"));
    std::fs::write(&journal, b"not json").unwrap();
    assert!(removal_waits_for_launch(config.path(), "a1b2c3d4"));
    std::fs::remove_file(&journal).unwrap();
    assert!(!removal_waits_for_launch(config.path(), "a1b2c3d4"));
}

/// The launch pass: an unreadable `moves.json` is set aside and the pass
/// ends normally (the app starts); a half-done switch is turned off and its
/// account named, so `usesMain` is saved false.
#[test]
fn the_launch_pass_sets_an_unreadable_journal_aside_and_names_what_it_turned_off() {
    let config = tempfile::tempdir().unwrap();
    let main = fake_main();
    create_folder_in(config.path(), "a1b2c3d4").unwrap();
    let journal = crate::claude_share::journal_path(config.path());
    std::fs::write(&journal, b"{ broken").unwrap();
    let pass = launch_pass_in(config.path(), main.path(), chrono::Utc::now());
    assert!(pass.detached.is_empty());
    assert_eq!(pass.folders, vec![("a1b2c3d4".to_string(), Some(false))]);
    assert!(!journal.exists(), "set aside, so the next change can run");
    let set_aside = std::fs::read_dir(journal.parent().unwrap())
        .unwrap()
        .flatten()
        .any(|e| e.file_name().to_string_lossy().starts_with("moves.json."));
    assert!(set_aside, "kept beside it, not deleted");

    let account = claude_accounts_root(config.path()).join("a1b2c3d4");
    let step = serde_json::json!({ "version": 1, "steps": [{ "op": "useMain", "main": main.path(), "account": account, "on": true }] });
    std::fs::write(&journal, step.to_string()).unwrap();
    let pass = launch_pass_in(config.path(), main.path(), chrono::Utc::now());
    assert_eq!(pass.detached, vec!["a1b2c3d4".to_string()]);
    assert_eq!(pass.folders, vec![("a1b2c3d4".to_string(), Some(false))]);
    assert!(!journal.exists());
    // Nothing left: the next launch turns nothing off.
    assert!(launch_pass_in(config.path(), main.path(), chrono::Utc::now()).detached.is_empty());
}

/// 1.180.1 review: at launch (off the window's thread), each listed
/// secondary whose plans and file history aren't linked yet gets them
/// linked, items moved into the primary's, unless a session runs on it (also
/// one counted only under the engine's lock); unlisted folders are left.
#[test]
fn the_launch_links_the_plans_and_file_history_of_secondaries_with_no_session() {
    let own = crate::claude_share::test_lock::own_for_this_thread();
    let config = tempfile::tempdir().unwrap();
    let main = fake_main();
    let ids: Vec<String> = ["a1b2c3d4", "b1b2c3d4", "c1b2c3d4"].iter().map(|s| s.to_string()).collect();
    for id in ["a1b2c3d4", "b1b2c3d4", "c1b2c3d4", "d1b2c3d4"] {
        let account = create_folder_in(config.path(), id).unwrap();
        std::fs::create_dir_all(account.join("plans")).unwrap();
        std::fs::write(account.join("plans").join(format!("plan-{id}.md")), id.as_bytes()).unwrap();
        std::fs::create_dir_all(account.join("file-history").join(format!("conv-{id}"))).unwrap();
    }
    let linked = |id: &str| share_pair_in(config.path(), main.path(), id).conversation_side_linked();
    // b has a session; c gets one between the first count and the lock's.
    let looks_c = std::cell::Cell::new(0);
    let sessions = |id: &str| match id {
        "b1b2c3d4" => 1,
        "c1b2c3d4" => {
            looks_c.set(looks_c.get() + 1);
            usize::from(looks_c.get() > 1)
        }
        _ => 0,
    };
    let only_listed = &ids[..];
    assert_eq!(link_sides_in(config.path(), main.path(), only_listed, sessions), 1);
    assert!(linked("a1b2c3d4"));
    assert_eq!(std::fs::read_to_string(main.path().join("plans").join("plan-a1b2c3d4.md")).unwrap(), "a1b2c3d4");
    assert!(main.path().join("file-history").join("conv-a1b2c3d4").is_dir());
    assert!(!linked("b1b2c3d4"), "a session runs on it");
    assert!(!linked("c1b2c3d4"), "counted again under the lock");
    assert!(!linked("d1b2c3d4"), "not listed");
    let b = claude_accounts_root(config.path()).join("b1b2c3d4");
    assert!(b.join("plans").join("plan-b1b2c3d4.md").is_file(), "nothing of b moved");
    // A busy engine is never waited for: nothing done.
    {
        let _busy = own.lock().unwrap();
        assert_eq!(link_sides_in(config.path(), main.path(), only_listed, |_| 0), 0);
    }
    // The next launch, with no session: the rest; one already linked is left.
    assert_eq!(link_sides_in(config.path(), main.path(), only_listed, |_| 0), 2);
    assert!(linked("b1b2c3d4") && linked("c1b2c3d4"));
    assert_eq!(link_sides_in(config.path(), main.path(), only_listed, |_| 0), 0);
}

// ── 1.180.0 (E4), review round 4 ───────────────────────────────────────

/// A settings store in `dir` listing `accounts`.
fn store_with(dir: &Path, accounts: Vec<AiAccountEntry>) -> SettingsStore {
    let store = SettingsStore::new(dir.to_path_buf()).unwrap();
    store.update(|s| s.ai_accounts.claude.accounts = accounts).unwrap();
    store
}

fn uses_main_of(store: &SettingsStore, id: &str) -> Option<bool> {
    find(&store.snapshot().ai_accounts.claude, id).and_then(|a| a.uses_main)
}

/// The engine busy (its lock held): the session isn't held up and nothing
/// is refreshed; free again, the next session is brought up to date. The
/// app's own path: `try_before_session` on this thread's lock.
#[cfg(unix)]
#[test]
fn a_busy_engine_never_holds_a_session_up() {
    let own = crate::claude_share::test_lock::own_for_this_thread();
    let config = tempfile::tempdir().unwrap();
    let main = fake_main();
    let on = create_folder_in(config.path(), "a1b2c3d4").unwrap();
    use_main_for_new(config.path(), Some(main.path()), "a1b2c3d4").unwrap();
    std::fs::create_dir_all(main.path().join("skills").join("fresh")).unwrap();
    {
        let _busy = own.lock().unwrap();
        let started = Instant::now();
        before_session_in(config.path(), main.path(), "a1b2c3d4");
        assert!(started.elapsed() < Duration::from_millis(500), "never waits for the engine");
        assert!(std::fs::symlink_metadata(on.join("skills").join("fresh")).is_err(), "busy: as it was");
    }
    before_session_in(config.path(), main.path(), "a1b2c3d4");
    assert!(is_link(&on.join("skills").join("fresh")), "free: brought up to date");
}

/// Nothing the refresh reads changed size or time since the last one: no
/// file is opened. A copy edited to the same size and given its old time
/// back is left (proof nothing read it); a change of size is seen.
#[cfg(unix)]
#[test]
fn nothing_is_read_again_while_nothing_changed() {
    crate::claude_share::test_lock::own_for_this_thread();
    let config = tempfile::tempdir().unwrap();
    let main = fake_main();
    let on = create_folder_in(config.path(), "a1b2c3d4").unwrap();
    use_main_for_new(config.path(), Some(main.path()), "a1b2c3d4").unwrap();
    before_session_in(config.path(), main.path(), "a1b2c3d4");

    let copy = on.join("settings.json");
    let when = std::fs::metadata(&copy).unwrap().modified().unwrap();
    std::fs::write(&copy, br#"{"cleanupPeriodDays":99}"#).unwrap();
    std::fs::File::options().write(true).open(&copy).unwrap().set_modified(when).unwrap();
    before_session_in(config.path(), main.path(), "a1b2c3d4");
    assert_eq!(std::fs::read(&copy).unwrap(), br#"{"cleanupPeriodDays":99}"#, "same size and time: not opened");

    std::fs::write(&copy, br#"{"cleanupPeriodDays":100}"#).unwrap();
    before_session_in(config.path(), main.path(), "a1b2c3d4");
    assert_eq!(std::fs::read(&copy).unwrap(), br#"{"cleanupPeriodDays":45}"#, "changed: the primary's again");
}

/// Off the window's thread, a session waits a moment for a change of its
/// account's folders while that change really runs (it holds the engine),
/// then starts brought up to date. A step left in the journal with the
/// engine free waits for the launch: no wait at all.
#[cfg(unix)]
#[test]
fn off_the_window_s_thread_a_session_waits_a_moment_for_a_change_to_finish() {
    session_during_change(Duration::ZERO);
}

// Removing the journal and dropping the engine lock are distinct operations.
// Give the waiting session several polls in the gap between them.
#[cfg(unix)]
#[test]
fn a_session_waits_for_the_engine_after_the_journal_disappears() {
    session_during_change(CHANGE_POLL * 6);
}

#[cfg(unix)]
fn session_during_change(after_removal: Duration) {
    let own = crate::claude_share::test_lock::own_for_this_thread();
    let config = tempfile::tempdir().unwrap();
    let main = fake_main();
    let on = create_folder_in(config.path(), "a1b2c3d4").unwrap();
    use_main_for_new(config.path(), Some(main.path()), "a1b2c3d4").unwrap();
    std::fs::create_dir_all(main.path().join("skills").join("late")).unwrap();
    let journal = crate::claude_share::journal_path(config.path());
    let pending = serde_json::json!({ "version": 1, "steps": [{ "op": "useMain", "main": main.path(), "account": &on, "on": true }] });
    std::fs::write(&journal, pending.to_string()).unwrap();

    // Left for the launch, engine free: skipped at once.
    let started = Instant::now();
    before_session_in(config.path(), main.path(), "a1b2c3d4");
    assert!(started.elapsed() < Duration::from_millis(500), "no wait for a step left for the launch");
    assert!(std::fs::symlink_metadata(on.join("skills").join("late")).is_err());

    // A change that runs (holding the engine), then finishes.
    let (held_tx, held_rx) = std::sync::mpsc::channel();
    let finishing = journal.clone();
    let change = std::thread::spawn(move || {
        let _running = own.lock().unwrap();
        held_tx.send(()).unwrap();
        std::thread::sleep(Duration::from_millis(200));
        std::fs::remove_file(&finishing).unwrap();
        if !after_removal.is_zero() {
            std::thread::sleep(after_removal);
        }
    });
    held_rx.recv().unwrap();
    let started = Instant::now();
    before_session_in(config.path(), main.path(), "a1b2c3d4");
    change.join().unwrap();
    assert!(started.elapsed() < CHANGE_WAIT + Duration::from_millis(500), "waited only a moment");
    assert!(is_link(&on.join("skills").join("late")), "then brought up to date");
}

/// The primary's `settings.json` is a link into a dotfiles repository:
/// editing the target is seen, and the secondary gets the new copy.
#[cfg(unix)]
#[test]
fn an_edit_behind_a_linked_primary_file_is_seen() {
    crate::claude_share::test_lock::own_for_this_thread();
    let config = tempfile::tempdir().unwrap();
    let dotfiles = tempfile::tempdir().unwrap();
    let main = fake_main();
    let target = dotfiles.path().join("settings.json");
    std::fs::write(&target, br#"{"cleanupPeriodDays":45}"#).unwrap();
    std::fs::remove_file(main.path().join("settings.json")).unwrap();
    std::os::unix::fs::symlink(&target, main.path().join("settings.json")).unwrap();
    let on = create_folder_in(config.path(), "a1b2c3d4").unwrap();
    use_main_for_new(config.path(), Some(main.path()), "a1b2c3d4").unwrap();
    before_session_in(config.path(), main.path(), "a1b2c3d4");

    std::fs::write(&target, br#"{"cleanupPeriodDays":60}"#).unwrap();
    before_session_in(config.path(), main.path(), "a1b2c3d4");
    assert_eq!(std::fs::read(on.join("settings.json")).unwrap(), br#"{"cleanupPeriodDays":60}"#);
}

/// A folder whose sharing record can't be read (a newer Plyloft's): its
/// state is unknown and `usesMain` is kept as it was.
#[test]
fn a_folder_whose_record_can_t_be_read_keeps_uses_main() {
    let config = tempfile::tempdir().unwrap();
    let main = fake_main();
    let dir = create_folder_in(config.path(), "a1b2c3d4").unwrap();
    std::fs::write(dir.join(crate::claude_share::STATE_FILE), br#"{"version":99,"on":false}"#).unwrap();
    let pass = launch_pass_in(config.path(), main.path(), chrono::Utc::now());
    assert_eq!(pass.folders, vec![("a1b2c3d4".to_string(), None)]);
    let mut list = accounts(&[("a1b2c3d4", "Work")]);
    list.accounts[0].uses_main = Some(true);
    assert!(!settle_uses_main(&mut list, &pass), "nothing changed");
    assert_eq!(list.accounts[0].uses_main, Some(true));
}

/// S33 under the engine's lock: none at the first count, one started before
/// the lock was taken. The switch is refused and nothing changes.
#[cfg(unix)]
#[test]
fn the_switch_counts_the_sessions_again_under_the_engine_lock() {
    crate::claude_share::test_lock::own_for_this_thread();
    let config = tempfile::tempdir().unwrap();
    let settings = tempfile::tempdir().unwrap();
    let main = fake_main();
    let dir = create_folder_in(config.path(), "a1b2c3d4").unwrap();
    let store = store_with(settings.path(), vec![entry("a1b2c3d4", "Work")]);
    let pair = share_pair_in(config.path(), main.path(), "a1b2c3d4");
    let before = snapshot(&dir);

    let counts = std::cell::Cell::new(0);
    let refused = use_main_in(&store, Some(&pair), "a1b2c3d4", true, || {
        counts.set(counts.get() + 1);
        if counts.get() == 1 { 0 } else { 1 }
    });
    assert_eq!(refused.unwrap_err(), "Close 1 session running on Work first.");
    assert_eq!(counts.get(), 2, "counted again under the lock");
    assert_eq!(snapshot(&dir), before, "nothing changed");
    assert_eq!(uses_main_of(&store, "a1b2c3d4"), None);

    let saved = use_main_in(&store, Some(&pair), "a1b2c3d4", true, || 0).unwrap();
    assert_eq!(find(&saved.ai_accounts.claude, "a1b2c3d4").unwrap().uses_main, Some(true));
    assert!(pair.is_using_main());
}

/// The folders change first; when `usesMain` can't be saved, they go back
/// and the switch says S32.
#[cfg(unix)]
#[test]
fn a_switch_whose_setting_can_t_be_saved_puts_the_folders_back() {
    use std::os::unix::fs::PermissionsExt;
    crate::claude_share::test_lock::own_for_this_thread();
    let config = tempfile::tempdir().unwrap();
    let settings = tempfile::tempdir().unwrap();
    let main = fake_main();
    let dir = create_folder_in(config.path(), "a1b2c3d4").unwrap();
    let mine = dir.join("skills").join("mine");
    std::fs::create_dir_all(&mine).unwrap();
    std::fs::write(mine.join("SKILL.md"), b"mine").unwrap();
    let store = store_with(settings.path(), vec![entry("a1b2c3d4", "Work")]);
    let pair = share_pair_in(config.path(), main.path(), "a1b2c3d4");

    std::fs::set_permissions(settings.path(), std::fs::Permissions::from_mode(0o500)).unwrap();
    let refused = use_main_in(&store, Some(&pair), "a1b2c3d4", true, || 0);
    std::fs::set_permissions(settings.path(), std::fs::Permissions::from_mode(0o700)).unwrap();

    assert_eq!(refused.unwrap_err(), not_linked("Work", "Main"));
    assert!(!pair.is_using_main(), "turned off again");
    assert_eq!(std::fs::read(mine.join("SKILL.md")).unwrap(), b"mine", "its own skill is back");
    assert!(!is_link(&mine));
    assert!(std::fs::symlink_metadata(dir.join("skills").join("tidy")).is_err(), "the primary's link went");
    assert!(!dir.join("settings.json").exists(), "the settings copy went");
    assert_eq!(uses_main_of(&store, "a1b2c3d4"), None, "nothing saved");
}

/// Add with no primary to link to: S32, and the new folder is gone again.
#[test]
fn an_add_that_can_t_link_leaves_no_folder_and_no_account() {
    let config = tempfile::tempdir().unwrap();
    let settings = tempfile::tempdir().unwrap();
    let store = store_with(settings.path(), Vec::new());
    let refused = add_in(&store, config.path(), None, "Work");
    assert_eq!(refused.unwrap_err(), not_linked("Work", "Main"));
    assert!(account_dirs_in(config.path()).is_empty(), "the folder was removed");
    assert!(store.snapshot().ai_accounts.claude.accounts.is_empty(), "nothing listed");
}

/// 1.180.1: a new account's `plans/` and `file-history/` link to the
/// primary's when it is added, so a first Continue on has nothing of them to
/// move (and no session elsewhere on it can refuse it).
#[test]
fn an_added_account_shares_plans_and_file_history_at_once() {
    crate::claude_share::test_lock::own_for_this_thread();
    let config = tempfile::tempdir().unwrap();
    let settings = tempfile::tempdir().unwrap();
    let main = fake_main();
    let store = store_with(settings.path(), Vec::new());
    let added = add_in(&store, config.path(), Some(main.path()), "Work").unwrap();
    assert!(!added.half_done);
    let pair = share_pair_in(config.path(), main.path(), &added.id);
    assert!(pair.conversation_side_linked(), "plans/ and file-history/ link to the primary's");
    assert!(main.path().join("plans").is_dir() && main.path().join("file-history").is_dir());
    assert_eq!(pair.project_state("-tmp-proj"), crate::claude_share::KeyState::Absent, "no project is linked by an add");
}

/// The side's link failing never fails the add: logged, left for the share
/// ahead of its first session.
#[test]
fn an_add_whose_plans_can_t_be_linked_still_adds_the_account() {
    crate::claude_share::test_lock::own_for_this_thread();
    let config = tempfile::tempdir().unwrap();
    let settings = tempfile::tempdir().unwrap();
    let main = fake_main();
    // The primary's `plans` is a file: that half can't be linked.
    std::fs::write(main.path().join("plans"), b"not a folder").unwrap();
    let store = store_with(settings.path(), Vec::new());
    let added = add_in(&store, config.path(), Some(main.path()), "Work").unwrap();
    assert!(find(&store.snapshot().ai_accounts.claude, &added.id).is_some(), "listed");
    assert!(!share_pair_in(config.path(), main.path(), &added.id).conversation_side_linked());
    assert!(!crate::claude_share::has_pending(
        &crate::claude_share::journal_path(config.path()),
        &claude_accounts_root(config.path()).join(&added.id)
    ));
}

/// The launch pass saves `usesMain`: false for the account it turned off
/// (written to the file), the folder's state where the two disagree, and
/// an absent one on its own things stays absent. A second launch saves
/// nothing.
#[cfg(unix)]
#[test]
fn the_launch_pass_saves_uses_main_from_the_folders() {
    crate::claude_share::test_lock::own_for_this_thread();
    let config = tempfile::tempdir().unwrap();
    let settings = tempfile::tempdir().unwrap();
    let main = fake_main();
    let half = create_folder_in(config.path(), "a1b2c3d4").unwrap();
    create_folder_in(config.path(), "b1b2c3d4").unwrap();
    create_folder_in(config.path(), "c1b2c3d4").unwrap();
    use_main_for_new(config.path(), Some(main.path()), "b1b2c3d4").unwrap();
    let store = store_with(
        settings.path(),
        vec![
            AiAccountEntry { uses_main: Some(true), ..entry("a1b2c3d4", "Half") },
            AiAccountEntry { uses_main: Some(false), ..entry("b1b2c3d4", "On") },
            entry("c1b2c3d4", "Old"),
        ],
    );
    let journal = crate::claude_share::journal_path(config.path());
    let step = serde_json::json!({ "version": 1, "steps": [{ "op": "useMain", "main": main.path(), "account": &half, "on": true }] });
    std::fs::write(&journal, step.to_string()).unwrap();

    let saved = launch_pass_with(&store, config.path(), main.path(), chrono::Utc::now()).unwrap();
    assert!(saved.is_some(), "saved and told to the window");
    assert_eq!(uses_main_of(&store, "a1b2c3d4"), Some(false), "turned off at the launch");
    assert_eq!(uses_main_of(&store, "b1b2c3d4"), Some(true), "the folder's state wins");
    assert_eq!(uses_main_of(&store, "c1b2c3d4"), None, "absent and on its own things: still asked");
    let on_disk: serde_json::Value =
        serde_json::from_slice(&std::fs::read(settings.path().join("settings.json")).unwrap()).unwrap();
    let accounts = &on_disk["aiAccounts"]["claude"]["accounts"];
    assert_eq!(accounts[0]["usesMain"], false, "really written");
    assert_eq!(accounts[1]["usesMain"], true);
    assert!(accounts[2].get("usesMain").is_none());

    assert!(launch_pass_with(&store, config.path(), main.path(), chrono::Utc::now()).unwrap().is_none());
}

/// Windows: Remove of a secondary whose links into the primary are
/// junctions (`platform::link`), with its own things set aside in
/// `.plyloft-own/`: the junctions go as links, the folder goes, and the
/// primary is exactly as it was.
#[cfg(windows)]
#[test]
fn removing_a_secondary_with_junctions_leaves_the_primary_as_it_was_on_windows() {
    let config = tempfile::tempdir().unwrap();
    let main = fake_main();
    let dir = create_folder_in(config.path(), "a1b2c3d4").unwrap();
    std::fs::create_dir_all(dir.join("skills")).unwrap();
    std::fs::create_dir_all(dir.join("projects")).unwrap();
    crate::platform::link(&main.path().join("skills").join("tidy"), &dir.join("skills").join("tidy")).unwrap();
    crate::platform::link(&main.path().join("projects").join("-tmp-proj"), &dir.join("projects").join("-tmp-proj")).unwrap();
    let own = dir.join(crate::claude_share::OWN_DIR).join("skills").join("mine");
    std::fs::create_dir_all(&own).unwrap();
    std::fs::write(own.join("SKILL.md"), b"mine").unwrap();
    assert!(is_link(&dir.join("skills").join("tidy")));
    let before = snapshot(main.path());

    remove_folder_in(config.path(), "a1b2c3d4").unwrap();
    assert!(!dir.exists());
    assert_eq!(snapshot(main.path()), before, "nothing of the primary's went");
}

/// 1.180.1: Continue on's first-time sheet confirmed marks only the listed
/// accounts that exist; `main` and unknown ids are ignored, and a second
/// mark changes nothing.
#[test]
fn mark_explained_sets_only_listed_existing_accounts() {
    let mut list = accounts(&[("a1b2c3d4", "Work"), ("b1b2c3d4", "Home")]);
    let ids = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    assert!(!mark_explained(&mut list, &ids(&["main", "ffffffff"])), "nothing to mark");
    assert!(list.accounts.iter().all(|a| !a.continue_on_explained));

    assert!(mark_explained(&mut list, &ids(&["main", "a1b2c3d4", "ffffffff"])));
    assert!(list.accounts[0].continue_on_explained);
    assert!(!list.accounts[1].continue_on_explained, "an account not listed is left");
    assert!(!mark_explained(&mut list, &ids(&["a1b2c3d4"])), "already marked: no change");

    let rows = rows_with(&list, |_: Option<&str>| None::<std::path::PathBuf>, |_: Option<&str>| SignedIn::No);
    let flags: Vec<bool> = rows.iter().map(|r| r.continue_on_explained).collect();
    assert_eq!(flags, vec![false, true, false], "the primary's row is never marked");
}
