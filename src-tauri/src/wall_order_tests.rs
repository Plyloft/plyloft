use super::*;
use serde_json::json;

const NOW: i64 = 1_800_000_000_000;

fn dir() -> tempfile::TempDir {
    tempfile::tempdir().unwrap()
}

fn places(of: &[(&str, u32)]) -> Places {
    of.iter().map(|(k, place)| (k.to_string(), Place { place: *place, at: NOW })).collect()
}

fn set(of: &[(&str, u32)]) -> Change {
    Change { set: places(of), ..Change::default() }
}

fn there(of: &[&str]) -> Change {
    Change { there: of.iter().map(|k| k.to_string()).collect(), ..Change::default() }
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
/// every tile in order; what a later build added comes back as it was.
#[test]
fn tier2_wall_order_opens_without_its_file_or_fields_and_keeps_what_it_does_not_know() {
    let d = dir();
    assert!(read(d.path()).is_empty());
    change(d.path(), &there(&["card:a"]), NOW).unwrap();
    assert!(!d.path().join(FILE).exists(), "nothing moved makes nothing");
    for old in ["{}", r#"{"schemaVersion":1}"#, r#"{"places":{}}"#, r#"{"places":{"card:a":{}}}"#, r#"{"places":{"card:a":{"place":-1}}}"#] {
        write(d.path(), old);
        assert!(read(d.path()).is_empty(), "{old}");
        assert_eq!(text(d.path()), old, "reading writes nothing");
        change(d.path(), &set(&[("card:a", 2)]), NOW).unwrap();
        assert_eq!(read(d.path()), places(&[("card:a", 2)]), "{old}");
    }
    write(d.path(), r#"{"places":{"card:a":{"place":3}}}"#);
    assert_eq!(read(d.path())["card:a"], Place { place: 3, at: 0 }, "no time: still there");
    write(d.path(), &json!({"later": [1], "places": {"card:a": {"place": 1, "at": NOW - 5, "wide": true}, "card:b": "odd"}}).to_string());
    change(d.path(), &set(&[("card:a", 4), ("run:r", 0)]), NOW).unwrap();
    assert_eq!(
        on_disk(d.path()),
        json!({"schemaVersion": 1, "later": [1], "places": {
            "card:a": {"place": 4, "at": NOW, "seen": NOW, "wide": true}, "card:b": "odd", "run:r": {"place": 0, "at": NOW, "seen": NOW},
        }})
    );
}

#[test]
fn a_moved_tile_is_there_after_a_restart_as_a_key_and_numbers_alone_until_it_is_put_back() {
    let d = dir();
    let all = [("run:w:r", 0), ("card:w:c", 5), ("copy:w:copy-1", 2), ("chat:w:claude:id", 7)];
    change(d.path(), &set(&all), NOW).unwrap();
    change(d.path(), &set(&[("tile:w:t", 1), ("Fix the sign-in page", 1), ("chat:", 1), ("card:a\nb", 1)]), NOW).unwrap();
    assert_eq!(read(d.path()), places(&all));
    assert_eq!(on_disk(d.path())["places"].as_object().unwrap().len(), 4);
    change(d.path(), &Change { free: vec!["card:w:c".into(), "card:w:never".into()], ..Change::default() }, NOW).unwrap();
    assert!(!read(d.path()).contains_key("card:w:c"));
    assert_eq!(read(d.path()).len(), 3);
}

#[test]
fn one_that_is_gone_is_forgotten_after_twenty_eight_days_and_one_that_is_there_never() {
    let d = dir();
    change(d.path(), &set(&[("card:gone", 1), ("card:there", 2)]), NOW).unwrap();
    // The same day it is on the Wall again: nothing to write.
    let before = text(d.path());
    change(d.path(), &there(&["card:there"]), NOW + DAY_MS - 1).unwrap();
    assert_eq!(text(d.path()), before);
    for week in 1..=8 {
        change(d.path(), &there(&["card:there"]), NOW + week * 7 * DAY_MS).unwrap();
        assert_eq!(read(d.path()).contains_key("card:gone"), week <= 4, "week {week}");
        assert_eq!(read(d.path())["card:there"], Place { place: 2, at: NOW });
    }
    // Reading alone forgets nothing: after a long holiday it is still there.
    change(d.path(), &there(&["card:there"]), NOW + 200 * DAY_MS).unwrap();
    assert!(read(d.path()).contains_key("card:there"));
}

/// Else a tile seen with a wrong clock would be kept for years.
#[test]
fn with_the_clock_set_back_a_time_to_come_is_put_right() {
    let d = dir();
    change(d.path(), &set(&[("card:a", 1)]), NOW + 900 * DAY_MS).unwrap();
    change(d.path(), &there(&["card:a"]), NOW).unwrap();
    assert_eq!(on_disk(d.path())["places"]["card:a"]["seen"], NOW);
}

#[test]
fn of_two_changes_close_together_both_stay_and_of_one_tile_the_last_wins() {
    let d = dir();
    std::thread::scope(|s| {
        for n in 0..16 {
            let dir = d.path();
            s.spawn(move || change_for(dir, || true, &set(&[(&format!("card:{n}"), n)]), NOW).unwrap());
        }
    });
    assert_eq!(read(d.path()).len(), 16);
    change(d.path(), &set(&[("card:1", 9)]), NOW).unwrap();
    // Also with a clock that went back meanwhile.
    change(d.path(), &Change { set: [("card:1".to_string(), Place { place: 4, at: NOW - 9 })].into(), ..Change::default() }, NOW).unwrap();
    assert_eq!(read(d.path())["card:1"].place, 4);
}

#[test]
fn a_damaged_file_stops_nothing_and_is_not_written_over() {
    for broken in ["", "{\"places\": {\"card:a\"", "[]", r#"{"places":[]}"#, r#"{"schemaVersion":"x"}"#] {
        let d = dir();
        write(d.path(), broken);
        assert!(read(d.path()).is_empty(), "{broken}");
        assert_eq!(text(d.path()), broken, "reading leaves it there");
        change(d.path(), &set(&[("card:b", 1)]), NOW).unwrap();
        assert_eq!(set_aside(d.path()), [broken]);
        assert_eq!(read(d.path()), places(&[("card:b", 1)]));
    }
}

/// Plyloft stopped half way through a write: the file is the one before.
#[test]
fn a_write_left_half_way_loses_nothing() {
    let d = dir();
    change(d.path(), &set(&[("card:a", 1)]), NOW).unwrap();
    std::fs::write(d.path().join(format!("{FILE}{}", crate::atomic::TEMP_SUFFIX)), "{\"places\"").unwrap();
    assert_eq!(read(d.path()), places(&[("card:a", 1)]));
    change(d.path(), &set(&[("card:b", 2)]), NOW).unwrap();
    assert_eq!(read(d.path()).len(), 2);
    assert!(set_aside(d.path()).is_empty());
}

#[test]
fn a_newer_plyloft_s_file_is_read_and_left_as_it_is() {
    for (newer, known) in [
        (json!({"schemaVersion": 2, "places": {"card:a": {"place": 3, "at": NOW}}, "more": 1}), 1),
        (json!({"schemaVersion": 2, "places": [["card:a", 3]]}), 0),
    ] {
        let d = dir();
        write(d.path(), &newer.to_string());
        assert_eq!(read(d.path()).len(), known);
        for its in [set(&[("card:b", 1)]), there(&["card:a"]), Change { free: vec!["card:a".into()], ..Change::default() }] {
            assert!(change(d.path(), &its, NOW + 100 * DAY_MS).unwrap_err().contains("newer Plyloft"));
        }
        assert_eq!(text(d.path()), newer.to_string());
        assert!(set_aside(d.path()).is_empty());
    }
}

#[test]
fn a_deleted_project_takes_its_own_with_it_and_a_late_move_makes_none() {
    let d = dir();
    let project = d.path().join("w");
    std::fs::create_dir_all(&project).unwrap();
    write(&project, "damaged");
    std::fs::write(project.join("copies.json"), "{}").unwrap();
    change(&project, &set(&[("card:a", 1)]), NOW).unwrap();
    forget_workspace(&project).unwrap();
    change_for(&project, || false, &set(&[("card:a", 1)]), NOW).unwrap();
    let left: Vec<_> = std::fs::read_dir(&project).unwrap().flatten().map(|e| e.file_name()).collect();
    assert_eq!(left, ["copies.json"]);
    forget_workspace(&d.path().join("never opened")).unwrap();

    let commands = include_str!("commands.rs");
    let delete = &commands[commands.find("pub fn workspace_delete(").unwrap()..];
    let delete = &delete[..delete.find("#[tauri::command]").unwrap()];
    // After the list: the move that comes in between finds no project.
    assert!(delete.find("store.delete(").unwrap() < delete.find("wall_order::forget_workspace(").unwrap());
}

/// What the window sends, as it sends it (`store/wallPlaces.ts`).
#[test]
fn a_change_says_only_what_it_changes() {
    let its: Change = serde_json::from_value(json!({"set": {"card:a": {"place": 2, "at": 5}}})).unwrap();
    assert_eq!((its.set["card:a"], its.free.len(), its.there.len()), (Place { place: 2, at: 5 }, 0, 0));
}

#[test]
fn a_file_larger_than_any_wall_is_not_read_and_is_set_aside_at_the_next_move() {
    let d = dir();
    let text = json!({"places": {"card:a": {"place": 1, "at": NOW}}, "x": " ".repeat(MAX_BYTES)}).to_string();
    write(d.path(), &text);
    assert!(read(d.path()).is_empty());
    change(d.path(), &set(&[("card:b", 2)]), NOW).unwrap();
    assert_eq!(read(d.path()), places(&[("card:b", 2)]));
    assert_eq!(set_aside(d.path()), [text]);
}
