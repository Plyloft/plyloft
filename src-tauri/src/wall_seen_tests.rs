use super::*;
use serde_json::json;

const DAY: i64 = 24 * 60 * 60 * 1000;
const NOW: i64 = 1_800_000_000_000;

fn dir() -> tempfile::TempDir {
    tempfile::tempdir().unwrap()
}

fn marks(of: &[(&str, i64)]) -> Marks {
    of.iter().map(|(k, t)| (k.to_string(), *t)).collect()
}

fn write(dir: &Path, text: &str) {
    std::fs::write(dir.join(FILE), text).unwrap();
}

fn text(dir: &Path) -> String {
    std::fs::read_to_string(dir.join(FILE)).unwrap()
}

fn on_disk(dir: &Path) -> Value {
    serde_json::from_str(&text(dir)).unwrap()
}

fn set_aside(dir: &Path) -> Vec<String> {
    let all = std::fs::read_dir(dir).unwrap().flatten();
    all.filter(|e| e.file_name().to_string_lossy().contains(".unreadable-")).map(|e| std::fs::read_to_string(e.path()).unwrap()).collect()
}

/// Tier 2 schema test: no file, an empty object and missing fields open with
/// nothing seen; what a later build added comes back as it was.
#[test]
fn tier2_wall_seen_opens_without_its_file_or_fields_and_keeps_what_it_does_not_know() {
    let d = dir();
    assert!(read(d.path(), NOW).is_empty());
    assert!(!d.path().join(FILE).exists(), "reading makes nothing");
    for old in ["{}", r#"{"schemaVersion":1}"#, r#"{"seen":{}}"#, r#"{"seen":{"card:w:a":{}}}"#] {
        write(d.path(), old);
        assert!(read(d.path(), NOW).is_empty(), "{old}");
        assert_eq!(text(d.path()), old, "reading writes nothing");
        mark(d.path(), "w", &marks(&[("card:w:a", NOW)]), NOW).unwrap();
        assert_eq!(read(d.path(), NOW), marks(&[("card:w:a", NOW)]), "{old}");
    }
    write(d.path(), &json!({"later": [1], "seen": {"card:w:a": {"at": NOW - 5, "how": "opened"}, "card:w:b": "odd", "card:w:d": {"at": "x"}}}).to_string());
    mark(d.path(), "w", &marks(&[("card:w:a", NOW), ("run:w:r", NOW)]), NOW).unwrap();
    assert_eq!(
        on_disk(d.path()),
        json!({"schemaVersion": 1, "later": [1], "seen": {"card:w:a": {"at": NOW, "how": "opened"}, "run:w:r": {"at": NOW}}})
    );
}

#[test]
fn what_was_seen_is_there_after_a_restart_as_keys_and_times_alone() {
    let d = dir();
    let all = [("run:w:r", NOW), ("card:w:c", NOW - 1), ("copy:w:copy-1", NOW - 2), ("chat:w:claude:id", NOW - 3)];
    mark(d.path(), "w", &marks(&all), NOW).unwrap();
    mark(d.path(), "w", &marks(&[("tile:w:t", NOW), ("Fix the sign-in page", NOW), ("chat:w:", NOW), ("card:v:c", NOW), ("card:c", NOW), ("card:ww:c", NOW), ("card:w:a\nb", NOW)]), NOW).unwrap();
    assert_eq!(read(d.path(), NOW), marks(&all));
    assert_eq!(on_disk(d.path())["seen"].as_object().unwrap().len(), 4);
}

#[test]
fn twenty_eight_days_later_it_is_gone() {
    let d = dir();
    mark(d.path(), "w", &marks(&[("card:w:old", NOW), ("card:w:new", NOW)]), NOW).unwrap();
    let later = NOW + 28 * DAY;
    assert_eq!(read(d.path(), later).len(), 2);
    assert!(read(d.path(), later + 1).is_empty());
    mark(d.path(), "w", &marks(&[("card:w:new", later + 1), ("card:w:older", NOW)]), later + 1).unwrap();
    assert_eq!(on_disk(d.path())["seen"], json!({"card:w:new": {"at": later + 1}}));
}

/// Else the news that comes before the clock is there again would be hidden.
#[test]
fn with_the_clock_set_back_a_time_to_come_is_not_believed() {
    let d = dir();
    mark(d.path(), "w", &marks(&[("card:w:a", NOW), ("card:w:b", NOW)]), NOW).unwrap();
    let back = NOW - 60 * 60 * 1000;
    assert!(read(d.path(), back).is_empty());
    mark(d.path(), "w", &marks(&[("card:w:a", back)]), back).unwrap();
    assert_eq!(read(d.path(), NOW), marks(&[("card:w:a", back)]), "neither comes back when the clock gets there");
    // Put right by a second: still seen.
    assert_eq!(read(d.path(), back - 1000), marks(&[("card:w:a", back)]));
    // The window's own clock never writes one either.
    mark(d.path(), "w", &marks(&[("card:w:c", NOW)]), back).unwrap();
    assert_eq!(read(d.path(), back)["card:w:c"], back);
}

#[test]
fn of_two_writes_close_together_both_stay_and_the_later_look_wins() {
    let d = dir();
    std::thread::scope(|s| {
        for n in 0..16 {
            let dir = d.path();
            s.spawn(move || mark_for(dir, "w", || true, &marks(&[(&format!("card:w:{n}"), NOW), ("card:w:same", NOW - n)]), NOW).unwrap());
        }
    });
    let all = read(d.path(), NOW);
    assert_eq!((all.len(), all["card:w:same"]), (17, NOW));
    let before = text(d.path());
    mark(d.path(), "w", &marks(&[("card:w:same", NOW - 9)]), NOW).unwrap();
    assert_eq!(text(d.path()), before);
}

#[test]
fn a_damaged_file_stops_nothing_and_is_not_written_over() {
    for broken in ["", "{\"seen\": {\"card:w:a\"", "[]", r#"{"seen":[]}"#, r#"{"schemaVersion":"x"}"#] {
        let d = dir();
        write(d.path(), broken);
        assert!(read(d.path(), NOW).is_empty(), "{broken}");
        assert_eq!(text(d.path()), broken, "reading leaves it there");
        mark(d.path(), "w", &marks(&[("card:w:b", NOW)]), NOW).unwrap();
        assert_eq!(set_aside(d.path()), [broken]);
        assert_eq!(read(d.path(), NOW), marks(&[("card:w:b", NOW)]));
    }
}

/// Plyloft stopped half way through a write: the file is the one before.
#[test]
fn a_write_left_half_way_loses_nothing() {
    let d = dir();
    mark(d.path(), "w", &marks(&[("card:w:a", NOW)]), NOW).unwrap();
    std::fs::write(d.path().join(format!("{FILE}{}", crate::atomic::TEMP_SUFFIX)), "{\"seen\"").unwrap();
    assert_eq!(read(d.path(), NOW), marks(&[("card:w:a", NOW)]));
    mark(d.path(), "w", &marks(&[("card:w:b", NOW)]), NOW).unwrap();
    assert_eq!(read(d.path(), NOW).len(), 2);
    assert!(set_aside(d.path()).is_empty());
}

#[test]
fn a_newer_plyloft_s_file_is_read_and_left_as_it_is() {
    for newer in [
        json!({"schemaVersion": 2, "seen": {"card:w:a": {"at": NOW}}, "more": 1}).to_string(),
        json!({"schemaVersion": 2, "seen": [["card:w:a", NOW]]}).to_string(),
    ] {
        let d = dir();
        write(d.path(), &newer);
        read(d.path(), NOW);
        assert!(mark(d.path(), "w", &marks(&[("card:w:b", NOW)]), NOW).unwrap_err().contains("newer Plyloft"));
        assert_eq!(text(d.path()), newer);
        assert!(set_aside(d.path()).is_empty());
    }
    let d = dir();
    write(d.path(), &json!({"schemaVersion": 2, "seen": {"card:w:a": {"at": NOW}}}).to_string());
    assert_eq!(read(d.path(), NOW), marks(&[("card:w:a", NOW)]));
}

#[test]
fn a_deleted_project_takes_its_own_with_it_and_a_late_look_makes_none() {
    let d = dir();
    let project = d.path().join("w");
    std::fs::create_dir_all(&project).unwrap();
    write(&project, "damaged");
    std::fs::write(project.join("copies.json"), "{}").unwrap();
    mark(&project, "w", &marks(&[("card:w:a", NOW)]), NOW).unwrap();
    forget_workspace(&project).unwrap();
    mark_for(&project, "w", || false, &marks(&[("card:w:a", NOW)]), NOW).unwrap();
    let left: Vec<_> = std::fs::read_dir(&project).unwrap().flatten().map(|e| e.file_name()).collect();
    assert_eq!(left, ["copies.json"]);
    forget_workspace(&d.path().join("never opened")).unwrap();

    let commands = include_str!("commands.rs");
    let delete = &commands[commands.find("pub fn workspace_delete(").unwrap()..];
    let delete = &delete[..delete.find("#[tauri::command]").unwrap()];
    // After the list: the look that comes in between finds no project.
    assert!(delete.find("store.delete(").unwrap() < delete.find("wall_seen::forget_workspace(").unwrap());
}
