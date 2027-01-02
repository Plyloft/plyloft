use super::*;
use serde_json::json;

fn dir() -> tempfile::TempDir {
    tempfile::tempdir().unwrap()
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
/// What the window sends (`store/lastTeam.ts`), with two fields it must not.
fn sent() -> Value {
    json!({
        "lead": {"provider": "Claude"},
        "workers": [{"provider": "Claude", "model": "claude-opus-5-6", "effort": "high", "account": "a1"}, {"provider": "Codex"}],
        "reviewer": null,
        "limits": {"extra": 2, "wakes": 20, "hours": 4, "rounds": 2},
        "checks": false,
        "goal": "Add a calendar", "place": "project"
    })
}
fn kept() -> Value {
    let mut all = sent();
    for key in ["goal", "place"] {
        all.as_object_mut().unwrap().remove(key);
    }
    all["schemaVersion"] = 1.into();
    all
}
fn team() -> Team {
    serde_json::from_value(sent()).unwrap()
}

/// Tier 2 schema test: no file, an older one with fields missing and one with
/// fields of a later build all open, and what isn't known here comes back.
#[test]
fn tier2_last_team_opens_without_its_file_or_fields_and_keeps_what_it_does_not_know() {
    let d = dir();
    assert!(read(d.path()).is_none());
    for old in ["{}", r#"{"schemaVersion":1}"#, r#"{"lead":{"provider":"Gemini"},"workers":7}"#] {
        write(d.path(), old);
        assert_eq!(Value::Object(read(d.path()).unwrap()), serde_json::from_str::<Value>(old).unwrap());
        assert_eq!(text(d.path()), old, "reading writes nothing");
        save(d.path(), &team()).unwrap();
        assert_eq!(on_disk(d.path()), kept(), "{old}");
    }
    write(d.path(), r#"{"schemaVersion":1,"later":[1],"checks":true}"#);
    save(d.path(), &team()).unwrap();
    let mut all = kept();
    all["later"] = json!([1]);
    assert_eq!(on_disk(d.path()), all);
}

#[test]
fn what_was_asked_and_the_project_folder_are_never_kept() {
    let d = dir();
    save(d.path(), &team()).unwrap();
    assert_eq!(Value::Object(read(d.path()).unwrap()), kept());
    assert!(!text(d.path()).contains("calendar") && !text(d.path()).contains("place"));
}

#[test]
fn a_newer_file_is_read_and_left_and_a_broken_one_is_set_aside() {
    let d = dir();
    let newer = r#"{"schemaVersion":2,"lead":{"provider":"Codex"}}"#;
    write(d.path(), newer);
    assert!(read(d.path()).is_some());
    assert!(save(d.path(), &team()).is_err());
    assert_eq!(text(d.path()), newer);
    for broken in ["{", "[]", r#"{"schemaVersion":"one"}"#] {
        write(d.path(), broken);
        assert!(read(d.path()).is_none(), "{broken}");
        assert_eq!(text(d.path()), broken, "reading moves nothing");
        save(d.path(), &team()).unwrap();
        assert_eq!(on_disk(d.path()), kept());
    }
    assert!(std::fs::read_dir(d.path()).unwrap().count() > 1, "the broken ones are beside it");
    forget_workspace(d.path()).unwrap();
    assert_eq!(std::fs::read_dir(d.path()).unwrap().count(), 0);
    save_for(d.path(), || false, &team()).unwrap();
    assert_eq!(std::fs::read_dir(d.path()).unwrap().count(), 0, "a deleted project's");
}
