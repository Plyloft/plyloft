//! Tests for `safety_copies.rs` (1.180.0, card E2). Every test works in its
//! own temporary folders: a fake Main (with a space in its path, as on the
//! Mac mini's volume and a Windows user folder) and a fake app config.

use super::*;
use std::collections::BTreeMap;

const KEY: &str = "-Users-me-code-app";
const WIN_KEY: &str = "C--Users-me-code-app";

#[derive(Debug, Clone, PartialEq, Eq)]
enum Node {
    Dir,
    File(Vec<u8>),
    Link(PathBuf),
}

/// Everything under `root`, by `/`-separated path, never following a link.
fn snapshot(root: &Path) -> BTreeMap<String, Node> {
    fn walk(dir: &Path, rel: &str, out: &mut BTreeMap<String, Node>) {
        let Ok(entries) = fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let rel = if rel.is_empty() { name } else { format!("{rel}/{name}") };
            let path = entry.path();
            let kind = fs::symlink_metadata(&path).unwrap().file_type();
            if kind.is_symlink() {
                out.insert(rel, Node::Link(crate::platform::read_link(&path).unwrap()));
            } else if kind.is_dir() {
                out.insert(rel.clone(), Node::Dir);
                walk(&path, &rel, out);
            } else {
                out.insert(rel, Node::File(fs::read(&path).unwrap()));
            }
        }
    }
    let mut out = BTreeMap::new();
    walk(root, "", &mut out);
    out
}

fn write(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

fn now() -> DateTime<Utc> {
    parse_time("2026-12-03T10:00:00Z").unwrap()
}

struct Setup {
    _tmp: tempfile::TempDir,
    config: PathBuf,
    main: PathBuf,
    outside: PathBuf,
}

/// A fake Main with one project's memory, two personal skills, the entries
/// that are not personal skills, and the two files never to be read.
fn setup(keys: &[&str]) -> Setup {
    fail_at::clear();
    let tmp = tempfile::tempdir().unwrap();
    let config = tmp.path().join("App Support").join("com.mbadv.ply");
    let main = tmp.path().join("Claude Main").join(".claude");
    let outside = tmp.path().join("outside");
    fs::create_dir_all(&config).unwrap();
    for key in keys {
        let project = main.join("projects").join(key);
        write(&project.join("memory").join("MEMORY.md"), "- [Rule](rule.md)\n");
        write(&project.join("memory").join("rule.md"), "Always test first.\n");
        write(&project.join("memory").join("notes").join("deep.md"), "deep\n");
        write(&project.join("abc.jsonl"), "{\"transcript\":true}\n");
    }
    write(&main.join("skills").join("alpha").join("SKILL.md"), "alpha v1\n");
    write(&main.join("skills").join("alpha").join("scripts").join("run.sh"), "echo alpha\n");
    write(&main.join("skills").join("beta").join("SKILL.md"), "beta v1\n");
    write(&main.join("skills").join("synced").join("team").join("SKILL.md"), "team\n");
    write(&main.join("skills").join(".trash").join("old").join("SKILL.md"), "old\n");
    write(&main.join("skills").join(".hidden").join("SKILL.md"), "hidden\n");
    write(&main.join(".claude.json"), "{\"secret\":1}");
    write(&main.join(".credentials.json"), "{\"token\":\"x\"}");
    write(&main.join("settings.json"), "{}");
    write(&outside.join("SKILL.md"), "outside\n");
    write(&outside.join("secret.txt"), "not to be copied\n");
    Setup { _tmp: tmp, config, main, outside }
}

fn keys(list: &[&str]) -> Vec<String> {
    list.iter().map(|k| k.to_string()).collect()
}

fn make(s: &Setup, list: &[&str], at: DateTime<Utc>) -> Result<String, Error> {
    let keys = keys(list);
    let of = CopyOf { workspace_id: "ws-1", project_name: "App", keys: &keys, account: Some("e5f6a7b8") };
    make_in(&s.config, &s.main, &of, at)
}

fn sub(map: &BTreeMap<String, Node>, prefix: &str) -> BTreeMap<String, Node> {
    let lead = format!("{prefix}/");
    map.iter()
        .filter_map(|(path, node)| path.strip_prefix(&lead).map(|rest| (rest.to_string(), node.clone())))
        .collect()
}

fn leftovers(main: &Path) -> Vec<String> {
    snapshot(main).into_keys().filter(|path| path.contains(PUT_BACK_PREFIX)).collect()
}

fn same_place(a: &Path, b: &Path) -> bool {
    fs::canonicalize(a).unwrap() == fs::canonicalize(b).unwrap()
}

// ── Making a copy ──────────────────────────────────────────────────────

#[test]
fn the_folder_is_outside_the_account_folders() {
    let config = Path::new("/cfg");
    assert_eq!(root_in(config), config.join("ai-accounts").join("safety-copies"));
    assert!(!root_in(config).starts_with(crate::ai_accounts::claude_accounts_root(config)));
}

#[test]
fn the_copy_matches_the_source() {
    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    let copy = root_in(&s.config).join(&stamp);
    let held = snapshot(&copy);
    let main = snapshot(&s.main);
    assert_eq!(sub(&held, &format!("memory/{KEY}")), sub(&main, &format!("projects/{KEY}/memory")));
    assert_eq!(sub(&held, "skills/alpha"), sub(&main, "skills/alpha"));
    assert_eq!(sub(&held, "skills/beta"), sub(&main, "skills/beta"));
    let tops: Vec<&String> = held.keys().filter(|path| !path.contains('/')).collect();
    assert_eq!(tops, vec!["manifest.json", "memory", "skills"], "nothing else of Main: no settings, no transcripts");
    let skills: Vec<&String> = held.keys().filter(|p| p.starts_with("skills/") && p.matches('/').count() == 1).collect();
    assert_eq!(skills, vec!["skills/alpha", "skills/beta"], "not synced, .trash or a dot name");

    let list = list_in(&s.config);
    assert_eq!(list.len(), 1);
    let m = &list[0].manifest;
    assert_eq!(list[0].stamp, stamp);
    assert_eq!(m.version, VERSION);
    assert_eq!((m.workspace_id.as_str(), m.project_name.as_str()), ("ws-1", "App"));
    assert_eq!(m.keys, keys(&[KEY]));
    assert_eq!(m.account.as_deref(), Some("e5f6a7b8"));
    assert_eq!(m.reason, REASON_CONTINUE_ON);
    assert_eq!(m.memory, keys(&[KEY]));
    assert_eq!(m.skills, keys(&["alpha", "beta"]));
    assert!(m.links.is_empty());
    assert_eq!(parse_time(&m.made_at), Some(now()));
    assert!(!root_in(&s.config).join(format!("{MAKING_PREFIX}{stamp}")).exists());
}

#[test]
fn the_manifest_uses_the_plans_names() {
    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    let text = fs::read_to_string(root_in(&s.config).join(&stamp).join(MANIFEST)).unwrap();
    let value: serde_json::Value = serde_json::from_str(&text).unwrap();
    for field in ["version", "workspaceId", "projectName", "keys", "account", "madeAt"] {
        assert!(value.get(field).is_some(), "{field} is in the manifest");
    }
}

#[test]
fn credentials_and_claude_json_are_never_copied() {
    let s = setup(&[KEY]);
    write(&s.main.join("skills").join("alpha").join(".credentials.json"), "x");
    write(&s.main.join("projects").join(KEY).join("memory").join(".claude.json"), "x");
    let stamp = make(&s, &[KEY], now()).unwrap();
    let held = snapshot(&root_in(&s.config).join(stamp));
    assert!(
        held.keys().all(|p| !p.ends_with(".credentials.json") && !p.ends_with(".claude.json")),
        "{held:?}"
    );
}

#[test]
fn only_the_keys_asked_for_and_a_missing_memory_is_skipped() {
    let s = setup(&[KEY, "-Users-me-other"]);
    write(&s.main.join("projects").join("-Users-me-bare").join("abc.jsonl"), "{}");
    let stamp = make(&s, &[KEY, "-Users-me-bare", "-Users-me-absent"], now()).unwrap();
    let list = list_in(&s.config);
    assert_eq!(list[0].manifest.memory, keys(&[KEY]), "the bare and absent projects have no memory");
    assert_eq!(list[0].manifest.keys, keys(&[KEY, "-Users-me-bare", "-Users-me-absent"]));
    let held = snapshot(&root_in(&s.config).join(stamp));
    assert!(held.keys().all(|p| !p.contains("-Users-me-other")), "another project is not copied");
}

#[test]
fn a_main_without_skills_or_projects_still_gets_a_copy() {
    let s = setup(&[]);
    fs::remove_dir_all(s.main.join("skills")).unwrap();
    let stamp = make(&s, &[KEY], now()).unwrap();
    let list = list_in(&s.config);
    let m = &list[0].manifest;
    assert_eq!(list_in(&s.config)[0].stamp, stamp);
    assert!(m.memory.is_empty() && m.skills.is_empty());
}

#[test]
fn a_skill_that_is_a_link_is_kept_as_a_link_and_not_followed() {
    let s = setup(&[KEY]);
    crate::platform::link(&s.outside, &s.main.join("skills").join("linked")).unwrap();
    let stamp = make(&s, &[KEY], now()).unwrap();
    let held = snapshot(&root_in(&s.config).join(&stamp));
    assert!(held.keys().all(|p| !p.starts_with("skills/linked")), "nothing behind the link is copied: {held:?}");
    assert!(held.values().all(|node| *node != Node::File(b"not to be copied\n".to_vec())));
    let list = list_in(&s.config);
    let m = &list[0].manifest;
    assert_eq!(m.skills, keys(&["alpha", "beta", "linked"]));
    assert_eq!(m.links.len(), 1);
    assert_eq!(m.links[0].path, "skills/linked");
    assert!(same_place(Path::new(&m.links[0].target), &s.outside));
}

#[cfg(unix)]
#[test]
fn a_link_inside_a_skill_or_memory_is_kept_as_a_link() {
    let s = setup(&[KEY]);
    std::os::unix::fs::symlink(s.outside.join("secret.txt"), s.main.join("skills/alpha/ref.txt")).unwrap();
    std::os::unix::fs::symlink("rule.md", s.main.join("projects").join(KEY).join("memory/alias.md")).unwrap();
    let stamp = make(&s, &[KEY], now()).unwrap();
    let held = snapshot(&root_in(&s.config).join(&stamp));
    assert!(!held.contains_key("skills/alpha/ref.txt"));
    let list = list_in(&s.config);
    let links = &list[0].manifest.links;
    assert!(links.contains(&LinkEntry {
        path: "skills/alpha/ref.txt".into(),
        target: s.outside.join("secret.txt").to_string_lossy().into_owned()
    }));
    assert!(links.contains(&LinkEntry { path: format!("memory/{KEY}/alias.md"), target: "rule.md".into() }), "as written");
}

#[test]
fn a_project_or_skills_folder_that_is_a_link_is_not_read_through() {
    let s = setup(&[]);
    write(&s.outside.join("memory").join("MEMORY.md"), "elsewhere\n");
    fs::create_dir_all(s.main.join("projects")).unwrap();
    crate::platform::link(&s.outside, &s.main.join("projects").join(KEY)).unwrap();
    let moved = s.main.join("skills-real");
    fs::rename(s.main.join("skills"), &moved).unwrap();
    crate::platform::link(&moved, &s.main.join("skills")).unwrap();
    let stamp = make(&s, &[KEY], now()).unwrap();
    let list = list_in(&s.config);
    let m = &list[0].manifest;
    assert!(m.memory.is_empty() && m.skills.is_empty() && m.links.is_empty());
    let held = snapshot(&root_in(&s.config).join(stamp));
    assert_eq!(held.keys().collect::<Vec<_>>(), vec!["manifest.json"]);
}

#[test]
fn a_failure_in_the_middle_leaves_no_half_made_copy() {
    for after in 0..5 {
        let s = setup(&[KEY]);
        fail_at::set("copy", after);
        let made = make(&s, &[KEY], now());
        fail_at::clear();
        assert!(matches!(made, Err(Error::Make(_))), "fails after {after} files: {made:?}");
        assert!(snapshot(&root_in(&s.config)).is_empty(), "nothing left after {after} files");
        assert!(list_in(&s.config).is_empty());
    }
}

#[test]
fn a_key_that_could_leave_projects_is_refused() {
    let s = setup(&[KEY]);
    for bad in ["..", ".", "", "../x", "a/b", ".hidden"] {
        assert!(matches!(make(&s, &[bad], now()), Err(Error::Make(_))), "{bad:?}");
    }
    assert!(list_in(&s.config).is_empty());
    assert!(snapshot(&root_in(&s.config)).is_empty());
}

#[test]
fn project_keys_of_both_systems() {
    assert!(valid_key(KEY), "a Mac key");
    assert!(valid_key(WIN_KEY), "a Windows key");
    assert!(valid_key("-Users-me-code-app--plyloft-worktrees-card-12"), "a card copy's key");
    assert!(!valid_key(".."));
    assert!(!valid_key("a/b"));
    #[cfg(windows)]
    {
        assert!(!valid_key(r"a\b"));
        assert!(!valid_key("C:x"));
        assert!(!valid_rel(r"skills/..\..\x"));
    }
    assert!(valid_rel("skills/alpha/scripts/run.sh"));
    assert!(!valid_rel("skills/../x"));
    assert!(!valid_rel("skills//x"));
}

#[test]
fn a_windows_key_is_copied_and_put_back() {
    let s = setup(&[WIN_KEY]);
    let stamp = make(&s, &[WIN_KEY], now()).unwrap();
    let before = snapshot(&s.main);
    write(&s.main.join("projects").join(WIN_KEY).join("memory").join("rule.md"), "changed\n");
    put_back_in(&s.config, &s.main, &stamp, now()).unwrap();
    assert_eq!(snapshot(&s.main), before);
}

#[test]
fn two_copies_in_the_same_millisecond_get_two_stamps() {
    let s = setup(&[KEY]);
    let a = make(&s, &[KEY], now()).unwrap();
    let b = make(&s, &[KEY], now()).unwrap();
    assert_ne!(a, b);
    assert_eq!(a, "20261203-100000000");
    assert_eq!(b, "20261203-100000000-2");
    assert_eq!(list_in(&s.config).len(), 2);
}

// ── Listing and old copies ─────────────────────────────────────────────

#[test]
fn the_list_is_newest_first() {
    let s = setup(&[KEY]);
    let old = make(&s, &[KEY], now() - chrono::Duration::days(2)).unwrap();
    let new = make(&s, &[KEY], now()).unwrap();
    let mid = make(&s, &[KEY], now() - chrono::Duration::days(1)).unwrap();
    let stamps: Vec<String> = list_in(&s.config).into_iter().map(|c| c.stamp).collect();
    assert_eq!(stamps, vec![new, mid, old]);
}

#[test]
fn copies_over_thirty_days_are_removed_and_newer_ones_kept() {
    let s = setup(&[KEY]);
    let old = make(&s, &[KEY], now() - chrono::Duration::days(31)).unwrap();
    let kept = make(&s, &[KEY], now() - chrono::Duration::days(29)).unwrap();
    assert_eq!(list_in(&s.config).len(), 2);
    assert_eq!(prune_in(&s.config, now()), 1);
    let stamps: Vec<String> = list_in(&s.config).into_iter().map(|c| c.stamp).collect();
    assert_eq!(stamps, vec![kept.clone()]);
    assert!(!root_in(&s.config).join(old).exists());
    // A make prunes too.
    let newest = make(&s, &[KEY], now() + chrono::Duration::days(2)).unwrap();
    let stamps: Vec<String> = list_in(&s.config).into_iter().map(|c| c.stamp).collect();
    assert_eq!(stamps, vec![newest], "the 29-day copy is now 31 days old");
}

#[test]
fn a_half_made_folder_left_by_a_crash_is_removed_a_day_later() {
    let s = setup(&[]);
    let leftover = root_in(&s.config).join(format!("{MAKING_PREFIX}20261101-000000000"));
    write(&leftover.join("skills").join("a").join("SKILL.md"), "half");
    assert!(list_in(&s.config).is_empty(), "never listed");
    assert_eq!(prune_in(&s.config, Utc::now()), 0);
    assert!(leftover.exists(), "it may be a copy being made right now");
    prune_in(&s.config, Utc::now() + chrono::Duration::days(2));
    assert!(!leftover.exists());
}

#[test]
fn a_manifest_with_unknown_keys_can_still_be_read() {
    let s = setup(&[]);
    let dir = root_in(&s.config).join("20261201-090000000");
    write(
        &dir.join(MANIFEST),
        r#"{"version":7,"workspaceId":"ws-9","projectName":"Site","keys":["-k"],"account":null,
            "madeAt":"2026-12-01T09:00:00.000Z","somethingNew":{"a":[1,2]},"skills":["alpha"]}"#,
    );
    let list = list_in(&s.config);
    assert_eq!(list.len(), 1);
    let m = &list[0].manifest;
    assert_eq!((m.version, m.project_name.as_str(), m.reason.as_str()), (7, "Site", REASON_CONTINUE_ON));
    assert_eq!(m.skills, keys(&["alpha"]));
    assert!(m.memory.is_empty() && m.links.is_empty());
}

#[test]
fn an_unreadable_manifest_or_stray_entry_is_not_listed() {
    let s = setup(&[]);
    write(&root_in(&s.config).join("20261201-090000000").join(MANIFEST), "{not json");
    write(&root_in(&s.config).join("notes.txt"), "x");
    write(&root_in(&s.config).join("not-a-stamp").join(MANIFEST), "{}");
    assert!(list_in(&s.config).is_empty());
}

// ── Putting a copy back ────────────────────────────────────────────────

#[test]
fn put_back_restores_and_keeps_what_it_replaced_in_a_new_copy() {
    let s = setup(&[KEY]);
    let first = make(&s, &[KEY], now()).unwrap();
    let before = snapshot(&s.main);
    let memory = s.main.join("projects").join(KEY).join("memory");
    write(&memory.join("rule.md"), "Never test.\n");
    write(&memory.join("new.md"), "new\n");
    fs::remove_dir_all(memory.join("notes")).unwrap();
    write(&s.main.join("skills").join("alpha").join("SKILL.md"), "alpha v2\n");
    fs::remove_dir_all(s.main.join("skills").join("beta")).unwrap();
    write(&s.main.join("skills").join("gamma").join("SKILL.md"), "gamma\n");
    let changed = snapshot(&s.main);

    let later = now() + chrono::Duration::hours(1);
    let kept = put_back_in(&s.config, &s.main, &first, later).unwrap();

    let mut expected = before.clone();
    expected.insert("skills/gamma".into(), Node::Dir);
    expected.insert("skills/gamma/SKILL.md".into(), Node::File(b"gamma\n".to_vec()));
    assert_eq!(snapshot(&s.main), expected, "memory and the copy's skills as they were; gamma left alone");
    assert!(leftovers(&s.main).is_empty());

    let held = snapshot(&root_in(&s.config).join(&kept));
    assert_eq!(sub(&held, &format!("memory/{KEY}")), sub(&changed, &format!("projects/{KEY}/memory")));
    assert_eq!(sub(&held, "skills/alpha"), sub(&changed, "skills/alpha"));
    assert_eq!(sub(&held, "skills/gamma"), sub(&changed, "skills/gamma"));
    let list = list_in(&s.config);
    assert_eq!(list.iter().map(|c| c.stamp.clone()).collect::<Vec<_>>(), vec![kept, first]);
    assert_eq!(list[0].manifest.reason, REASON_PUT_BACK);
    assert_eq!(list[0].manifest.account.as_deref(), Some("e5f6a7b8"));
    assert_eq!(list[0].manifest.project_name, "App");
}

#[test]
fn put_back_brings_back_a_memory_folder_that_was_deleted() {
    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    let before = snapshot(&s.main);
    fs::remove_dir_all(s.main.join("projects")).unwrap();
    put_back_in(&s.config, &s.main, &stamp, now()).unwrap();
    let mut expected = before;
    expected.remove(&format!("projects/{KEY}/abc.jsonl"));
    assert_eq!(snapshot(&s.main), expected, "the memory only, never the transcript");
}

#[test]
fn put_back_puts_a_linked_skill_back_as_a_link() {
    let s = setup(&[KEY]);
    let at = s.main.join("skills").join("linked");
    crate::platform::link(&s.outside, &at).unwrap();
    let stamp = make(&s, &[KEY], now()).unwrap();
    crate::platform::remove_link(&at).unwrap();
    write(&at.join("SKILL.md"), "a real folder now\n");
    put_back_in(&s.config, &s.main, &stamp, now()).unwrap();
    assert!(is_link(&at), "a link again");
    assert!(same_place(&at, &s.outside));
    assert_eq!(fs::read_to_string(s.outside.join("secret.txt")).unwrap(), "not to be copied\n", "its target untouched");
    assert!(leftovers(&s.main).is_empty());
}

#[cfg(unix)]
#[test]
fn put_back_puts_links_inside_back_as_links() {
    let s = setup(&[KEY]);
    let alias = s.main.join("projects").join(KEY).join("memory/alias.md");
    std::os::unix::fs::symlink("rule.md", &alias).unwrap();
    let stamp = make(&s, &[KEY], now()).unwrap();
    let before = snapshot(&s.main);
    fs::remove_file(&alias).unwrap();
    put_back_in(&s.config, &s.main, &stamp, now()).unwrap();
    assert_eq!(snapshot(&s.main), before);
    assert_eq!(fs::read_link(&alias).unwrap(), Path::new("rule.md"));
}

#[test]
fn a_failure_while_swapping_changes_nothing() {
    // Three items (memory, alpha, beta), each moved aside then placed.
    for after in 0..6 {
        let s = setup(&[KEY]);
        let stamp = make(&s, &[KEY], now()).unwrap();
        write(&s.main.join("projects").join(KEY).join("memory").join("rule.md"), "changed\n");
        write(&s.main.join("skills").join("alpha").join("SKILL.md"), "alpha v2\n");
        write(&s.main.join("skills").join("beta").join("SKILL.md"), "beta v2\n");
        let before = snapshot(&s.main);
        fail_at::set("place", after);
        let result = put_back_in(&s.config, &s.main, &stamp, now() + chrono::Duration::hours(1));
        fail_at::clear();
        assert!(matches!(result, Err(Error::PutBack(_))), "after {after} renames: {result:?}");
        assert_eq!(snapshot(&s.main), before, "nothing changed after {after} renames");
        assert_eq!(list_in(&s.config).len(), 1, "no extra copy after {after} renames");
    }
}

#[test]
fn a_failure_while_building_changes_nothing() {
    for after in 0..4 {
        let s = setup(&[KEY]);
        let stamp = make(&s, &[KEY], now()).unwrap();
        fs::remove_dir_all(s.main.join("projects")).unwrap();
        write(&s.main.join("skills").join("alpha").join("SKILL.md"), "alpha v2\n");
        let before = snapshot(&s.main);
        fail_at::set("stage", after);
        let result = put_back_in(&s.config, &s.main, &stamp, now());
        fail_at::clear();
        assert!(matches!(result, Err(Error::PutBack(_))), "after {after} files: {result:?}");
        assert_eq!(snapshot(&s.main), before, "nothing changed after {after} files, no folder made");
        assert_eq!(list_in(&s.config).len(), 1);
    }
}

#[test]
fn a_failed_new_copy_stops_put_back_before_anything_changes() {
    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    write(&s.main.join("skills").join("alpha").join("SKILL.md"), "alpha v2\n");
    let before = snapshot(&s.main);
    fail_at::set("copy", 1);
    let result = put_back_in(&s.config, &s.main, &stamp, now());
    fail_at::clear();
    assert!(matches!(result, Err(Error::PutBack(_))), "{result:?}");
    assert_eq!(snapshot(&s.main), before);
    assert_eq!(list_in(&s.config).len(), 1);
}

#[test]
fn an_unknown_or_unsafe_stamp_is_not_found() {
    let s = setup(&[KEY]);
    make(&s, &[KEY], now()).unwrap();
    for stamp in ["20991231-000000000", "../x", "", ".making-1", "a/b"] {
        assert_eq!(put_back_in(&s.config, &s.main, stamp, now()), Err(Error::NotFound), "{stamp:?}");
    }
}

#[test]
fn a_tampered_manifest_writes_nothing() {
    let cases: [(&str, serde_json::Value); 4] = [
        ("a link out of its item", serde_json::json!([{"path": "skills/../../x", "target": "/tmp"}])),
        ("a link that belongs to nothing", serde_json::json!([{"path": "skills/zeta", "target": "/tmp"}])),
        ("a skill name that steps out", serde_json::json!(null)),
        ("a memory key that steps out", serde_json::json!(null)),
    ];
    for (i, (what, links)) in cases.into_iter().enumerate() {
        let s = setup(&[KEY]);
        let stamp = make(&s, &[KEY], now()).unwrap();
        let path = root_in(&s.config).join(&stamp).join(MANIFEST);
        let mut value: serde_json::Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        match i {
            0 | 1 => value["links"] = links,
            2 => value["skills"] = serde_json::json!(["alpha", ".."]),
            _ => value["memory"] = serde_json::json!(["../../escape"]),
        }
        fs::write(&path, serde_json::to_vec(&value).unwrap()).unwrap();
        write(&s.main.join("skills").join("alpha").join("SKILL.md"), "alpha v2\n");
        let before = snapshot(&s.main);
        let result = put_back_in(&s.config, &s.main, &stamp, now());
        assert!(matches!(result, Err(Error::PutBack(_))), "{what}: {result:?}");
        assert_eq!(snapshot(&s.main), before, "{what}");
        assert_eq!(list_in(&s.config).len(), 1, "{what}: no new copy");
    }
}

#[test]
fn a_copy_missing_one_of_its_items_writes_nothing() {
    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    fs::remove_dir_all(root_in(&s.config).join(&stamp).join("skills").join("beta")).unwrap();
    let before = snapshot(&s.main);
    assert!(matches!(put_back_in(&s.config, &s.main, &stamp, now()), Err(Error::PutBack(_))));
    assert_eq!(snapshot(&s.main), before);
}

#[test]
fn put_back_never_writes_through_a_linked_skills_or_project_folder() {
    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    let moved = s.main.join("skills-real");
    fs::rename(s.main.join("skills"), &moved).unwrap();
    crate::platform::link(&moved, &s.main.join("skills")).unwrap();
    let before = snapshot(&s.main);
    assert!(matches!(put_back_in(&s.config, &s.main, &stamp, now()), Err(Error::PutBack(_))));
    assert_eq!(snapshot(&s.main), before);

    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    let project = s.main.join("projects").join(KEY);
    fs::rename(&project, &s.outside.join("project")).unwrap();
    crate::platform::link(&s.outside.join("project"), &project).unwrap();
    let before = snapshot(&s.main);
    let outside_before = snapshot(&s.outside);
    assert!(matches!(put_back_in(&s.config, &s.main, &stamp, now()), Err(Error::PutBack(_))));
    assert_eq!(snapshot(&s.main), before);
    assert_eq!(snapshot(&s.outside), outside_before);
}

#[test]
fn put_back_never_touches_settings_credentials_or_transcripts() {
    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    write(&s.main.join("settings.json"), "{\"changed\":true}");
    write(&s.main.join(".claude.json"), "{\"changed\":true}");
    write(&s.main.join("projects").join(KEY).join("abc.jsonl"), "{\"changed\":true}\n");
    put_back_in(&s.config, &s.main, &stamp, now()).unwrap();
    for path in ["settings.json", ".claude.json"] {
        assert_eq!(fs::read_to_string(s.main.join(path)).unwrap(), "{\"changed\":true}");
    }
    assert_eq!(fs::read_to_string(s.main.join("projects").join(KEY).join("abc.jsonl")).unwrap(), "{\"changed\":true}\n");
}

#[test]
fn personal_skills_filter() {
    assert!(is_personal_skill("alpha"));
    assert!(is_personal_skill("my.skill"));
    assert!(!is_personal_skill("synced"));
    assert!(!is_personal_skill(".trash"));
    assert!(!is_personal_skill(".DS_Store"));
    assert!(!is_personal_skill(""));
}
