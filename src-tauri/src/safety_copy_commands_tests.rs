//! 1.180.0 (E4): the Safety copies sheet's commands, on temporary folders.

use super::*;

fn key_of(cwd: &str) -> String {
    crate::terminal_sessions::claude_project_key(cwd)
}

/// A pid that has ended: a child that already exited and was waited on.
fn ended_pid() -> u32 {
    let mut child = crate::platform::new_command(if cfg!(windows) { "cmd" } else { "true" })
        .args(if cfg!(windows) { vec!["/C", "exit"] } else { vec![] })
        .spawn()
        .unwrap();
    let pid = child.id();
    child.wait().unwrap();
    pid
}

fn session(claude: &Path, pid: u32, cwd: &str) {
    let dir = claude.join("sessions");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join(format!("{pid}.json")),
        serde_json::json!({ "pid": pid, "sessionId": "s1", "cwd": cwd }).to_string(),
    )
    .unwrap();
}

#[test]
fn the_words_are_the_approved_ones() {
    assert_eq!(NOT_MADE, "Plyloft couldn't make the safety copy, so nothing was moved.");
    assert_eq!(NOT_PUT_BACK, "Plyloft couldn't put this safety copy back. Nothing was changed.");
    let date = |_: &str| "3 Dec, 10:42".to_string();
    assert_eq!(put_back_words(&Error::NotFound, date), NOT_PUT_BACK);
    assert_eq!(put_back_words(&Error::PutBack("x".into()), date), NOT_PUT_BACK);
    // S50: a half-done Put back is never told as "Nothing was changed".
    assert_eq!(
        put_back_words(&Error::PutBackPartial { kept: "s".into() }, date),
        "Plyloft put only part of this safety copy back. What was there before is kept in the safety copy of 3 Dec, 10:42."
    );
    assert_eq!(sessions_in_project("Main"), "Close the sessions running on Main in this project first.");
}

#[test]
fn a_copy_s_date_reads_as_the_sheet_shows_it() {
    use chrono::TimeZone;
    let now = chrono::Local.with_ymd_and_hms(2026, 12, 3, 18, 0, 0).unwrap();
    let at = |y, mo, d, h, mi| chrono::Local.with_ymd_and_hms(y, mo, d, h, mi, 0).unwrap().to_rfc3339();
    assert_eq!(copy_date(&at(2026, 12, 3, 10, 42), now), "3 Dec, 10:42");
    assert_eq!(copy_date(&at(2026, 1, 9, 7, 5), now), "9 Jan, 07:05");
    assert_eq!(copy_date(&at(2025, 12, 31, 23, 59), now), "31 Dec 2025, 23:59");
    assert_eq!(copy_date("not a date", now), "not a date");
}

#[test]
fn a_card_copy_counts_under_its_project_and_a_longer_name_does_not() {
    let keys = vec!["-tmp-proj".to_string()];
    assert!(in_project("-tmp-proj", &keys));
    assert!(in_project("-tmp-proj--plyloft-worktrees-card-1", &keys));
    assert!(!in_project("-tmp-project", &keys));
    assert!(!in_project("-tmp", &keys));
}

#[test]
fn only_live_sessions_in_the_project_count_on_any_account() {
    let main = tempfile::tempdir().unwrap();
    let work = tempfile::tempdir().unwrap();
    let me = std::process::id();
    session(main.path(), me, "/tmp/proj");
    session(work.path(), me, "/tmp/other");
    session(work.path(), ended_pid(), "/tmp/proj");
    let keys = vec![key_of("/tmp/proj")];
    let claudes = vec![main.path().to_path_buf(), work.path().to_path_buf()];
    assert_eq!(live_sessions_in_project(&claudes, &keys), 1, "the live one in the project only");
    // The same folder twice is read once.
    let twice = vec![main.path().to_path_buf(), main.path().to_path_buf()];
    assert_eq!(live_sessions_in_project(&twice, &keys), 1);
    assert_eq!(live_sessions_in_project(&claudes, &[key_of("/tmp/none")]), 0);
}

#[test]
fn put_back_is_refused_while_a_session_runs_in_the_project_then_works() {
    let config = tempfile::tempdir().unwrap();
    let main = tempfile::tempdir().unwrap();
    let key = key_of("/tmp/proj-put-back");
    let memory = main.path().join("projects").join(&key).join("memory");
    std::fs::create_dir_all(&memory).unwrap();
    std::fs::write(memory.join("MEMORY.md"), b"before").unwrap();
    let keys = vec![key.clone()];
    let of = CopyOf { workspace_id: "ws", project_name: "proj", keys: &keys, account: Some("a1b2c3d4") };
    let stamp = safety_copies::make_in(config.path(), main.path(), &of, chrono::Utc::now()).unwrap();
    std::fs::write(memory.join("MEMORY.md"), b"edited").unwrap();

    session(main.path(), std::process::id(), "/tmp/proj-put-back");
    let refused = put_back_checked(config.path(), main.path(), "Main", &stamp, &[], chrono::Utc::now());
    assert_eq!(refused, Err("Close the sessions running on Main in this project first.".to_string()));
    assert_eq!(std::fs::read(memory.join("MEMORY.md")).unwrap(), b"edited", "nothing changed");

    std::fs::remove_dir_all(main.path().join("sessions")).unwrap();
    // A session Plyloft started there that Claude hasn't written a file for
    // yet refuses it too; one in another folder doesn't.
    let live = vec![PathBuf::from("/tmp/proj-put-back")];
    let refused = put_back_checked(config.path(), main.path(), "Main", &stamp, &live, chrono::Utc::now());
    assert_eq!(refused, Err("Close the sessions running on Main in this project first.".to_string()));
    assert_eq!(std::fs::read(memory.join("MEMORY.md")).unwrap(), b"edited", "nothing changed");
    let elsewhere = vec![PathBuf::from("/tmp/somewhere-else")];
    let done = put_back_checked(config.path(), main.path(), "Main", &stamp, &elsewhere, chrono::Utc::now()).unwrap();
    assert_eq!(std::fs::read(memory.join("MEMORY.md")).unwrap(), b"before");
    assert!(safety_copies::list_in(config.path()).iter().any(|c| c.stamp == done.kept), "the new copy is listed");
}

#[test]
fn an_unknown_copy_is_not_put_back() {
    let config = tempfile::tempdir().unwrap();
    let main = tempfile::tempdir().unwrap();
    assert_eq!(
        put_back_checked(config.path(), main.path(), "Main", "20261203-104200000", &[], chrono::Utc::now()),
        Err(NOT_PUT_BACK.to_string())
    );
}
