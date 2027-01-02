use super::*;
use serde_json::json;

fn dir() -> tempfile::TempDir {
    tempfile::tempdir().unwrap()
}

fn put(dir: &Path, text: &str) {
    std::fs::write(dir.join(FILE), text).unwrap();
}

fn text(dir: &Path) -> String {
    std::fs::read_to_string(dir.join(FILE)).unwrap()
}

fn full() -> Kept {
    let files = vec![Attached { path: "/tmp/a b.png".into(), name: "a b.png".into() }];
    Kept {
        pick: Some(Pick { provider: "claude".into(), account: Some("work".into()), model: Some("opus".into()) }),
        text: "Make it faster".into(),
        files: files.clone(),
        unsent: vec![Message { text: "And this".into(), files }],
        drafts: vec![],
    }
}

/// Tier 2 schema test: no file, an empty object and missing fields open an
/// empty box; what a later build added comes back as it was.
#[test]
fn tier2_wall_box_opens_without_its_file_or_fields_and_keeps_what_it_does_not_know() {
    let d = dir();
    assert_eq!(read(d.path()), Kept::default());
    write(d.path(), &Kept::default()).unwrap();
    assert!(!d.path().join(FILE).exists(), "nothing written makes nothing");
    for old in ["{}", r#"{"schemaVersion":1}"#, r#"{"unsent":[{}],"text":""}"#, r#"{"pick":{}}"#] {
        put(d.path(), old);
        read(d.path());
        assert_eq!(text(d.path()), old, "reading writes nothing");
        write(d.path(), &full()).unwrap();
        assert_eq!(read(d.path()), full(), "{old}");
    }
    put(d.path(), &json!({"later": [1], "text": "Old"}).to_string());
    assert_eq!(read(d.path()).text, "Old");
    write(d.path(), &full()).unwrap();
    let on_disk: Value = serde_json::from_str(&text(d.path())).unwrap();
    assert_eq!(
        on_disk,
        json!({
            "schemaVersion": 1, "later": [1], "text": "Make it faster",
            "pick": {"provider": "claude", "account": "work", "model": "opus"},
            "files": [{"path": "/tmp/a b.png", "name": "a b.png"}],
            "unsent": [{"text": "And this", "files": [{"path": "/tmp/a b.png", "name": "a b.png"}]}],
        })
    );
    write(d.path(), &Kept::default()).unwrap();
    assert_eq!(read(d.path()), Kept::default(), "the choice can go back to none");
}

/// Tier 2 schema test: what 1.192.0 wrote has no texts of chats, and they go
/// when the last one is sent.
#[test]
fn tier2_wall_box_of_a_plyloft_without_the_chats_texts_reads_as_before() {
    let d = dir();
    put(d.path(), r#"{"schemaVersion":1,"text":"Mine","files":[],"unsent":[{"text":"And this","files":[]}]}"#);
    let old = read(d.path());
    assert_eq!((old.text.as_str(), old.unsent.len(), old.drafts.len()), ("Mine", 1, 0));
    let draft = Draft { kind: "claude".into(), conversation: "c1".into(), text: "Not sent".into(), files: 1, pressed: false };
    write(d.path(), &Kept { drafts: vec![draft.clone()], ..old.clone() }).unwrap();
    assert_eq!(read(d.path()).drafts, [draft]);
    write(d.path(), &old).unwrap();
    assert_eq!(read(d.path()), old);
    assert!(!text(d.path()).contains("Not sent"));
    put(d.path(), r#"{"drafts":[{"conversation":"c1","text":"Short"}]}"#);
    assert_eq!(read(d.path()).drafts[0].text, "Short");
}

#[test]
fn a_newer_plylofts_is_read_and_left_as_it_is() {
    let d = dir();
    for newer in [json!({"schemaVersion": 2, "text": "Mine"}), json!({"schemaVersion": 2, "text": ["Mine"]})] {
        put(d.path(), &newer.to_string());
        assert!(write(d.path(), &full()).unwrap_err().contains("newer Plyloft"));
        assert_eq!(text(d.path()), newer.to_string());
    }
    put(d.path(), r#"{"schemaVersion":2,"text":"Mine"}"#);
    assert_eq!(read(d.path()).text, "Mine");
}

#[test]
fn one_that_cant_be_read_is_set_aside_at_the_next_write_and_not_before() {
    let d = dir();
    for bad in ["not json".to_string(), r#"{"text":5}"#.into(), json!({"text": "x".repeat(MAX_BYTES)}).to_string()] {
        put(d.path(), &bad);
        assert_eq!(read(d.path()), Kept::default());
        assert_eq!(text(d.path()), bad);
        write(d.path(), &full()).unwrap();
        assert_eq!(read(d.path()), full());
        let aside = std::fs::read_dir(d.path()).unwrap().flatten().find(|e| e.file_name() != FILE).expect("set aside");
        assert_eq!(std::fs::read_to_string(aside.path()).unwrap(), bad);
        std::fs::remove_file(aside.path()).unwrap();
    }
}

#[test]
fn a_text_too_long_to_read_back_is_refused_and_the_one_before_stays() {
    let d = dir();
    write(d.path(), &full()).unwrap();
    let long = Kept { text: "x".repeat(MAX_BYTES), ..full() };
    assert!(write(d.path(), &long).is_err());
    assert_eq!(read(d.path()), full());
}

#[test]
fn a_deleted_projects_goes_and_isnt_made_again() {
    let d = dir();
    write(d.path(), &full()).unwrap();
    put(d.path(), "bad");
    write(d.path(), &full()).unwrap();
    std::fs::write(d.path().join("other.json"), "{}").unwrap();
    forget_workspace(d.path()).unwrap();
    save_for(d.path(), || false, &full()).unwrap();
    let left: Vec<_> = std::fs::read_dir(d.path()).unwrap().flatten().map(|e| e.file_name()).collect();
    assert_eq!(left, ["other.json"]);
    save_for(d.path(), || true, &full()).unwrap();
    assert_eq!(read(d.path()), full());
}

#[cfg(unix)]
#[test]
fn only_its_owner_reads_what_is_written_there() {
    use std::os::unix::fs::PermissionsExt;
    let d = dir();
    write(d.path(), &full()).unwrap();
    assert_eq!(std::fs::metadata(d.path().join(FILE)).unwrap().permissions().mode() & 0o777, 0o600);
}

#[test]
fn a_file_that_went_is_named_and_one_that_is_there_is_not() {
    let d = dir();
    let here = d.path().join("a b.png");
    std::fs::write(&here, "x").unwrap();
    let (here, gone) = (here.to_string_lossy().into_owned(), d.path().join("c.png").to_string_lossy().into_owned());
    assert_eq!(wall_box_gone(vec![here, gone.clone()]), [gone]);
}
