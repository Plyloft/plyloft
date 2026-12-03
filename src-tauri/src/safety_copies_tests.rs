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

fn days(n: i64) -> chrono::Duration {
    chrono::Duration::days(n)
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

fn journal_there(s: &Setup) -> bool {
    root_in(&s.config).join(JOURNAL).exists()
}

fn stamps(s: &Setup) -> Vec<String> {
    list_in(&s.config).into_iter().map(|copy| copy.stamp).collect()
}

fn same_place(a: &Path, b: &Path) -> bool {
    fs::canonicalize(a).unwrap() == fs::canonicalize(b).unwrap()
}

/// Changes Main's memory and both skills, so a Put back has three items to
/// replace, each of which is there now.
fn change_all(s: &Setup) {
    write(&s.main.join("projects").join(KEY).join("memory").join("rule.md"), "changed\n");
    write(&s.main.join("skills").join("alpha").join("SKILL.md"), "alpha v2\n");
    write(&s.main.join("skills").join("beta").join("SKILL.md"), "beta v2\n");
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
    assert!(m.links.is_empty() && m.replaced.is_empty());
    assert_eq!(parse_time(&m.made_at), Some(now()));
    assert!(!root_in(&s.config).join(format!("{MAKING_PREFIX}{stamp}")).exists());
}

#[test]
fn the_manifest_counts_the_bytes_and_uses_the_plans_names() {
    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    let copy = root_in(&s.config).join(&stamp);
    let files: u64 = snapshot(&copy)
        .into_iter()
        .filter(|(path, _)| path != MANIFEST)
        .map(|(_, node)| match node {
            Node::File(bytes) => bytes.len() as u64,
            _ => 0,
        })
        .sum();
    assert!(files > 0);
    assert_eq!(list_in(&s.config)[0].manifest.bytes, files);
    let value: serde_json::Value = serde_json::from_str(&fs::read_to_string(copy.join(MANIFEST)).unwrap()).unwrap();
    for field in ["version", "workspaceId", "projectName", "keys", "account", "madeAt", "bytes"] {
        assert!(value.get(field).is_some(), "{field} is in the manifest");
    }
}

#[test]
fn a_copy_keeps_each_files_modified_time() {
    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    let source = s.main.join("skills").join("alpha").join("SKILL.md");
    let copied = root_in(&s.config).join(stamp).join("skills").join("alpha").join("SKILL.md");
    assert_eq!(fs::metadata(copied).unwrap().modified().unwrap(), fs::metadata(source).unwrap().modified().unwrap());
}

#[cfg(unix)]
#[test]
fn an_unchanged_file_is_hard_linked_to_the_newest_copy() {
    use std::os::unix::fs::MetadataExt;
    let s = setup(&[KEY]);
    let first = make(&s, &[KEY], now()).unwrap();
    write(&s.main.join("skills").join("alpha").join("SKILL.md"), "alpha v2, longer\n");
    let second = make(&s, &[KEY], now() + chrono::Duration::hours(1)).unwrap();
    let inode = |stamp: &str, rel: &str| fs::metadata(root_in(&s.config).join(stamp).join(rel)).unwrap().ino();
    assert_eq!(inode(&first, "skills/beta/SKILL.md"), inode(&second, "skills/beta/SKILL.md"), "unchanged: one file");
    assert_ne!(inode(&first, "skills/alpha/SKILL.md"), inode(&second, "skills/alpha/SKILL.md"), "changed: copied");
    assert_eq!(
        fs::read_to_string(root_in(&s.config).join(&second).join("skills/alpha/SKILL.md")).unwrap(),
        "alpha v2, longer\n"
    );
    // Main never shares a file with a copy.
    let main_beta = s.main.join("skills/beta/SKILL.md");
    assert_ne!(fs::metadata(main_beta).unwrap().ino(), inode(&second, "skills/beta/SKILL.md"));
}

/// Same size and modified time but other bytes: copied, never linked.
#[cfg(unix)]
#[test]
fn a_file_with_other_bytes_is_copied_even_with_the_same_size_and_time() {
    use std::os::unix::fs::MetadataExt;
    let s = setup(&[KEY]);
    let beta = s.main.join("skills/beta/SKILL.md");
    let first = make(&s, &[KEY], now()).unwrap();
    let modified = fs::metadata(&beta).unwrap().modified().unwrap();
    fs::write(&beta, "beta v9\n").unwrap();
    fs::OpenOptions::new().write(true).open(&beta).unwrap().set_modified(modified).unwrap();
    let second = make(&s, &[KEY], now() + chrono::Duration::hours(1)).unwrap();
    let at = |stamp: &str| root_in(&s.config).join(stamp).join("skills/beta/SKILL.md");
    assert_ne!(fs::metadata(at(&first)).unwrap().ino(), fs::metadata(at(&second)).unwrap().ino());
    assert_eq!(fs::read_to_string(at(&second)).unwrap(), "beta v9\n");
    assert_eq!(fs::read_to_string(at(&first)).unwrap(), "beta v1\n", "the older copy is untouched");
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
    assert_eq!(list[0].stamp, stamp);
    assert!(list[0].manifest.memory.is_empty() && list[0].manifest.skills.is_empty());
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

/// A folder inside a skill that can't be read makes the whole copy fail,
/// rather than a copy that quietly lacks it.
#[cfg(unix)]
#[test]
fn a_folder_that_cant_be_read_fails_the_copy() {
    use std::os::unix::fs::PermissionsExt;
    let s = setup(&[KEY]);
    let locked = s.main.join("skills").join("alpha").join("scripts");
    fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
    if fs::read_dir(&locked).is_ok() {
        // Running as root: every folder can be read, so there is nothing to test.
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
        return;
    }
    let made = make(&s, &[KEY], now());
    fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
    assert!(matches!(made, Err(Error::Make(_))), "{made:?}");
    assert!(snapshot(&root_in(&s.config)).is_empty());
}

/// Linux only: macOS (APFS) and Windows refuse a file name that is not UTF-8.
#[cfg(target_os = "linux")]
#[test]
fn a_name_that_is_not_utf8_fails_the_copy() {
    use std::os::unix::ffi::OsStrExt;
    let s = setup(&[KEY]);
    let odd = std::ffi::OsStr::from_bytes(b"bad-\xff-name");
    fs::write(s.main.join("skills").join("alpha").join(odd), "x").unwrap();
    let made = make(&s, &[KEY], now());
    assert!(matches!(made, Err(Error::Make(_))), "{made:?}");
    assert!(snapshot(&root_in(&s.config)).is_empty());

    let s = setup(&[KEY]);
    fs::create_dir_all(s.main.join("skills").join(odd)).unwrap();
    assert!(matches!(make(&s, &[KEY], now()), Err(Error::Make(_))), "a skill's own name too");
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
    assert_eq!(a, "20261203-100000000");
    assert_eq!(b, "20261203-100000000-2");
    assert_eq!(list_in(&s.config).len(), 2);
}

#[test]
fn two_threads_making_copies_at_once_both_finish_whole() {
    let s = setup(&[KEY]);
    let threads: Vec<_> = (0..2)
        .map(|_| {
            let (config, main) = (s.config.clone(), s.main.clone());
            std::thread::spawn(move || {
                let keys = keys(&[KEY]);
                let of = CopyOf { workspace_id: "ws-1", project_name: "App", keys: &keys, account: None };
                make_in(&config, &main, &of, now())
            })
        })
        .collect();
    let mut made: Vec<String> = threads.into_iter().map(|t| t.join().unwrap().unwrap()).collect();
    made.sort();
    assert_eq!(made, vec!["20261203-100000000", "20261203-100000000-2"], "the lock gives each its own stamp");
    for copy in list_in(&s.config) {
        assert_eq!(copy.manifest.skills, keys(&["alpha", "beta"]));
        assert_eq!(copy.manifest.memory, keys(&[KEY]));
    }
}

#[test]
fn a_put_back_and_a_copy_at_once_do_not_mix() {
    let s = setup(&[KEY]);
    let first = make(&s, &[KEY], now()).unwrap();
    change_all(&s);
    let (config, main) = (s.config.clone(), s.main.clone());
    let back = std::thread::spawn(move || put_back_in(&config, &main, &first, now() + days(1)));
    let other = make(&s, &[KEY], now() + days(2));
    back.join().unwrap().unwrap();
    other.unwrap();
    assert!(!journal_there(&s));
    assert!(leftovers(&s.main).is_empty());
    assert_eq!(fs::read_to_string(s.main.join("skills/alpha/SKILL.md")).unwrap(), "alpha v1\n");
}

// ── Listing and old copies ─────────────────────────────────────────────

#[test]
fn the_list_is_newest_first() {
    let s = setup(&[KEY]);
    let old = make(&s, &[KEY], now() - days(2)).unwrap();
    let new = make(&s, &[KEY], now()).unwrap();
    let mid = make(&s, &[KEY], now() - days(1)).unwrap();
    assert_eq!(stamps(&s), vec![new, mid, old]);
}

#[test]
fn copies_over_thirty_days_are_removed_but_the_newest_three_stay() {
    let s = setup(&[KEY]);
    let a = make(&s, &[KEY], now() - days(60)).unwrap();
    let b = make(&s, &[KEY], now() - days(50)).unwrap();
    let c = make(&s, &[KEY], now() - days(40)).unwrap();
    let d = make(&s, &[KEY], now() - days(35)).unwrap();
    let e = make(&s, &[KEY], now() - days(29)).unwrap();
    assert_eq!(stamps(&s), vec![e.clone(), d.clone(), c.clone(), b.clone()], "the 60-day copy went at the fifth make");
    assert!(!root_in(&s.config).join(&a).exists());
    assert_eq!(prune_in(&s.config, now()), 1);
    assert_eq!(stamps(&s), vec![e.clone(), d.clone(), c.clone()], "older than 30 days but among the newest three");
    // Much later, still the newest three.
    assert_eq!(prune_in(&s.config, now() + days(365)), 0);
    assert_eq!(stamps(&s), vec![e.clone(), d, c]);
    // A new copy pushes the oldest out.
    let f = make(&s, &[KEY], now() + days(365)).unwrap();
    assert_eq!(stamps(&s).len(), 3);
    assert_eq!(stamps(&s)[0], f);
    assert!(stamps(&s).contains(&e));
}

#[test]
fn a_copy_dated_in_the_future_is_never_old() {
    let s = setup(&[KEY]);
    let future = make(&s, &[KEY], now() + days(400)).unwrap();
    for n in 0..4 {
        make(&s, &[KEY], now() - days(60 + n)).unwrap();
    }
    prune_in(&s.config, now());
    let left = stamps(&s);
    assert_eq!(left[0], future, "kept, and listed first");
    assert_eq!(left.len(), KEEP_NEWEST);
}

#[test]
fn a_half_made_folder_left_by_a_crash_is_removed_a_day_later() {
    let s = setup(&[]);
    let leftover = root_in(&s.config).join(format!("{MAKING_PREFIX}20261101-000000000"));
    write(&leftover.join("skills").join("a").join("SKILL.md"), "half");
    assert!(list_in(&s.config).is_empty(), "never listed");
    assert_eq!(prune_in(&s.config, Utc::now()), 0);
    assert!(leftover.exists(), "it may be a copy being made right now");
    prune_in(&s.config, Utc::now() + days(2));
    assert!(!leftover.exists());
}

#[test]
fn a_manifest_with_unknown_keys_can_still_be_read() {
    let s = setup(&[]);
    let dir = root_in(&s.config).join("20261201-090000000");
    write(
        &dir.join(MANIFEST),
        r#"{"version":1,"workspaceId":"ws-9","projectName":"Site","keys":["-k"],"account":null,
            "madeAt":"2026-12-01T09:00:00.000Z","somethingNew":{"a":[1,2]},"skills":["alpha"]}"#,
    );
    let list = list_in(&s.config);
    assert_eq!(list.len(), 1);
    let m = &list[0].manifest;
    assert_eq!((m.version, m.project_name.as_str(), m.reason.as_str()), (1, "Site", REASON_CONTINUE_ON));
    assert_eq!(m.skills, keys(&["alpha"]));
    assert!(m.memory.is_empty() && m.links.is_empty() && m.replaced.is_empty());
    assert_eq!(m.bytes, 0);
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

    let kept = put_back_in(&s.config, &s.main, &first, now() + chrono::Duration::hours(1)).unwrap();

    let mut expected = before.clone();
    expected.insert("skills/gamma".into(), Node::Dir);
    expected.insert("skills/gamma/SKILL.md".into(), Node::File(b"gamma\n".to_vec()));
    assert_eq!(snapshot(&s.main), expected, "memory and the copy's skills as they were; gamma left alone");
    assert!(leftovers(&s.main).is_empty());
    assert!(!journal_there(&s));

    let held = snapshot(&root_in(&s.config).join(&kept));
    assert_eq!(sub(&held, &format!("memory/{KEY}")), sub(&changed, &format!("projects/{KEY}/memory")));
    assert_eq!(sub(&held, "skills/alpha"), sub(&changed, "skills/alpha"));
    assert_eq!(sub(&held, "skills/gamma"), sub(&changed, "skills/gamma"));
    // What Put back took out of Main is kept too, not deleted.
    assert_eq!(sub(&held, &format!("replaced/memory/{KEY}")), sub(&changed, &format!("projects/{KEY}/memory")));
    assert_eq!(sub(&held, "replaced/skills/alpha"), sub(&changed, "skills/alpha"));
    assert!(!held.contains_key("replaced/skills/beta"), "beta wasn't there to replace");

    let list = list_in(&s.config);
    assert_eq!(list.iter().map(|c| c.stamp.clone()).collect::<Vec<_>>(), vec![kept, first]);
    let m = &list[0].manifest;
    assert_eq!(m.reason, REASON_PUT_BACK);
    assert_eq!(m.account.as_deref(), Some("e5f6a7b8"));
    assert_eq!(m.project_name, "App");
    let mut replaced = m.replaced.clone();
    replaced.sort();
    assert_eq!(replaced, vec![format!("memory/{KEY}"), "skills/alpha".to_string()]);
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
    let kept = put_back_in(&s.config, &s.main, &stamp, now()).unwrap();
    assert!(is_link(&at), "a link again");
    assert!(same_place(&at, &s.outside));
    assert_eq!(fs::read_to_string(s.outside.join("secret.txt")).unwrap(), "not to be copied\n", "its target untouched");
    assert!(leftovers(&s.main).is_empty());
    let replaced = root_in(&s.config).join(kept).join("replaced/skills/linked/SKILL.md");
    assert_eq!(fs::read_to_string(replaced).unwrap(), "a real folder now\n");
}

/// A junction made by `mklink /J` (what Windows makes without Developer
/// Mode) is copied as a link and put back as one.
#[cfg(windows)]
#[test]
fn a_junction_skill_is_put_back_as_a_junction() {
    let s = setup(&[KEY]);
    let at = s.main.join("skills").join("junction");
    let made = crate::platform::new_command("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(&at)
        .arg(&s.outside)
        .output()
        .unwrap();
    assert!(made.status.success(), "{made:?}");
    let stamp = make(&s, &[KEY], now()).unwrap();
    let list = list_in(&s.config);
    assert!(list[0].manifest.links.iter().any(|l| l.path == "skills/junction"));
    crate::platform::remove_link(&at).unwrap();
    put_back_in(&s.config, &s.main, &stamp, now()).unwrap();
    assert!(is_link(&at), "a link again");
    assert!(same_place(&at, &s.outside));
    assert!(s.outside.join("secret.txt").exists(), "its target untouched");
    assert!(leftovers(&s.main).is_empty());
}

/// A read-only file inside a skill (as Windows marks some): the copy keeps
/// it read-only, Put back keeps what it replaced, and old copies still go.
#[test]
fn a_read_only_file_inside_a_skill() {
    let s = setup(&[KEY]);
    let file = s.main.join("skills").join("alpha").join("locked.txt");
    write(&file, "read only\n");
    let mut permissions = fs::metadata(&file).unwrap().permissions();
    permissions.set_readonly(true);
    fs::set_permissions(&file, permissions).unwrap();

    let old = make(&s, &[KEY], now() - days(60)).unwrap();
    let copied = root_in(&s.config).join(&old).join("skills/alpha/locked.txt");
    assert!(fs::metadata(&copied).unwrap().permissions().readonly());

    write(&s.main.join("skills").join("alpha").join("SKILL.md"), "alpha v2\n");
    let kept = put_back_in(&s.config, &s.main, &old, now() - days(59)).unwrap();
    assert!(leftovers(&s.main).is_empty(), "the replaced skill moved out of Main");
    assert!(root_in(&s.config).join(&kept).join("replaced/skills/alpha/locked.txt").exists());
    assert_eq!(fs::read_to_string(&file).unwrap(), "read only\n");

    for n in 0..KEEP_NEWEST as i64 {
        make(&s, &[KEY], now() + days(n)).unwrap();
    }
    assert!(!root_in(&s.config).join(&old).exists(), "the old copy was removed");
    assert!(!root_in(&s.config).join(&kept).exists(), "and the one Put back made");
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
        change_all(&s);
        let before = snapshot(&s.main);
        fail_at::set("place", after);
        let result = put_back_in(&s.config, &s.main, &stamp, now() + chrono::Duration::hours(1));
        fail_at::clear();
        assert!(matches!(result, Err(Error::PutBack(_))), "after {after} renames: {result:?}");
        assert_eq!(snapshot(&s.main), before, "nothing changed after {after} renames");
        assert_eq!(list_in(&s.config).len(), 1, "no extra copy after {after} renames");
        assert!(!journal_there(&s));
    }
}

#[test]
fn a_failed_undo_is_not_reported_as_nothing_changed() {
    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    change_all(&s);
    let before = snapshot(&s.main);
    // The fourth rename fails (alpha's place); then the first undo step
    // (putting alpha back from aside) fails too.
    fail_at::set("place", 3);
    fail_at::set("undo", 0);
    let result = put_back_in(&s.config, &s.main, &stamp, now() + chrono::Duration::hours(1));
    fail_at::clear();
    let Err(Error::PutBackPartial { kept }) = result else { panic!("{result:?}") };
    assert!(stamps(&s).contains(&kept), "the copy of the state before is kept");
    assert!(journal_there(&s), "the journal stays for the next try");
    assert_ne!(snapshot(&s.main), before, "Main really is half put back");

    // Recovery at launch puts Main back as it was before.
    assert_eq!(recover_in(&s.config, &s.main), Ok(true));
    assert_eq!(snapshot(&s.main), before);
    assert!(leftovers(&s.main).is_empty());
    assert!(!journal_there(&s));
}

#[test]
fn a_crash_after_the_first_place_is_undone_at_launch() {
    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    change_all(&s);
    let before = snapshot(&s.main);
    fail_at::set("crash-place", 0);
    let result = put_back_in(&s.config, &s.main, &stamp, now() + chrono::Duration::hours(1));
    fail_at::clear();
    assert!(result.is_err());
    assert!(journal_there(&s), "stopped in the middle: the journal is there");
    assert!(!leftovers(&s.main).is_empty(), "and the half-done work in Main");

    assert_eq!(recover_in(&s.config, &s.main), Ok(true));
    assert_eq!(snapshot(&s.main), before, "Main as it was before the Put back");
    assert!(leftovers(&s.main).is_empty());
    assert!(!journal_there(&s));
    assert_eq!(recover_in(&s.config, &s.main), Ok(false), "nothing left to do");
}

#[test]
fn a_crash_before_the_replaced_items_move_is_finished_at_launch() {
    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    let restored = snapshot(&s.main);
    change_all(&s);
    fail_at::set("crash-finish", 0);
    let result = put_back_in(&s.config, &s.main, &stamp, now() + chrono::Duration::hours(1));
    fail_at::clear();
    assert!(result.is_err());
    assert!(journal_there(&s));

    assert_eq!(recover_in(&s.config, &s.main), Ok(true));
    assert_eq!(snapshot(&s.main), restored, "every item was in place: the Put back is finished");
    assert!(leftovers(&s.main).is_empty());
    assert!(!journal_there(&s));
    let list = list_in(&s.config);
    assert_eq!(list[0].manifest.reason, REASON_PUT_BACK);
    assert_eq!(list[0].manifest.replaced.len(), 3, "memory, alpha and beta kept in the new copy");
    let kept = root_in(&s.config).join(&list[0].stamp);
    assert_eq!(fs::read_to_string(kept.join("replaced/skills/alpha/SKILL.md")).unwrap(), "alpha v2\n");
}

#[test]
fn an_unfinished_put_back_is_recovered_before_the_next_one() {
    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    change_all(&s);
    fail_at::set("crash-place", 1);
    let _ = put_back_in(&s.config, &s.main, &stamp, now() + chrono::Duration::hours(1));
    fail_at::clear();
    assert!(journal_there(&s));
    put_back_in(&s.config, &s.main, &stamp, now() + chrono::Duration::hours(2)).unwrap();
    assert!(!journal_there(&s));
    assert!(leftovers(&s.main).is_empty());
    assert_eq!(fs::read_to_string(s.main.join("skills/alpha/SKILL.md")).unwrap(), "alpha v1\n");
}

fn set_aside_count(s: &Setup) -> usize {
    fs::read_dir(root_in(&s.config))
        .unwrap()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with(REJECTED_PREFIX))
        .count()
}

/// A journal for `items`, as a Put back of `stamp` would write it.
fn journal_of(stamp: &str, items: Vec<Item>) -> Journal {
    Journal {
        version: VERSION,
        source: stamp.into(),
        kept: "20261203-100000001".into(),
        phase: PHASE_SWAPPING.into(),
        items,
        created: Vec::new(),
    }
}

fn item_at(rel: &str, live: PathBuf) -> Item {
    let parent = live.parent().unwrap().to_path_buf();
    Item {
        rel: rel.into(),
        staged: parent.join(format!("{PUT_BACK_PREFIX}x-0")),
        aside: parent.join(format!("{PUT_BACK_PREFIX}old-x-0")),
        live,
        had_live: false,
    }
}

#[test]
fn a_journal_that_does_not_fit_is_set_aside_and_main_is_not_touched() {
    let s = setup(&[KEY]);
    fs::create_dir_all(root_in(&s.config)).unwrap();
    let stamp = make(&s, &[KEY], now()).unwrap();
    let before = snapshot(&s.main);
    let outside_before = snapshot(&s.outside);
    let skills = s.main.join("skills");
    let cases: Vec<(&str, Journal)> = vec![
        ("a place outside Main", journal_of(&stamp, vec![item_at("skills/alpha", s.outside.join("SKILL.md"))])),
        ("Main's whole projects folder", journal_of(&stamp, vec![item_at(&format!("memory/{KEY}"), s.main.join("projects"))])),
        ("a place its rel doesn't name", journal_of(&stamp, vec![item_at("skills/alpha", skills.join("beta"))])),
        ("a `..` in the place", journal_of(&stamp, vec![item_at("skills/alpha", skills.join("..").join("skills").join("alpha"))])),
        ("a rel that steps out", journal_of(&stamp, vec![item_at("skills/..", skills.join(".."))])),
        ("an aside without Put back's prefix", {
            let mut item = item_at("skills/alpha", skills.join("alpha"));
            item.aside = skills.join("beta");
            journal_of(&stamp, vec![item])
        }),
        ("an aside somewhere else", {
            let mut item = item_at("skills/alpha", skills.join("alpha"));
            item.aside = s.main.join(format!("{PUT_BACK_PREFIX}old-x-0"));
            journal_of(&stamp, vec![item])
        }),
        ("a created folder that is not above a place", {
            let mut journal = journal_of(&stamp, vec![item_at("skills/alpha", skills.join("alpha"))]);
            journal.created = vec![s.main.join("plans")];
            journal
        }),
    ];
    for (n, (what, journal)) in cases.into_iter().enumerate() {
        write_journal(&root_in(&s.config), &journal).unwrap();
        assert_eq!(recover_report_in(&s.config, &s.main), Ok(Recovered::Rejected), "{what}");
        assert!(!journal_there(&s), "{what}: set aside");
        assert_eq!(set_aside_count(&s), n + 1, "{what}: kept under a new name");
        assert_eq!(snapshot(&s.main), before, "{what}: Main untouched");
        assert_eq!(snapshot(&s.outside), outside_before, "{what}");
    }
    // And Put back is not blocked.
    change_all(&s);
    put_back_in(&s.config, &s.main, &stamp, now()).unwrap();
    assert_eq!(fs::read_to_string(skills.join("alpha/SKILL.md")).unwrap(), "alpha v1\n");
}

#[test]
fn a_journal_that_cant_be_read_is_set_aside() {
    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    fs::write(root_in(&s.config).join(JOURNAL), "{half a jour").unwrap();
    change_all(&s);
    put_back_in(&s.config, &s.main, &stamp, now()).unwrap();
    assert_eq!(set_aside_count(&s), 1);
    assert!(!journal_there(&s));
    assert_eq!(fs::read_to_string(s.main.join("skills/alpha/SKILL.md")).unwrap(), "alpha v1\n");
}

#[test]
fn a_journal_whose_skills_folder_became_a_link_is_set_aside() {
    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    let skills = s.main.join("skills");
    let journal = journal_of(&stamp, vec![item_at("skills/alpha", skills.join("alpha"))]);
    fs::rename(&skills, s.main.join("skills-real")).unwrap();
    crate::platform::link(&s.main.join("skills-real"), &skills).unwrap();
    write_journal(&root_in(&s.config), &journal).unwrap();
    let before = snapshot(&s.main);
    assert_eq!(recover_report_in(&s.config, &s.main), Ok(Recovered::Rejected));
    assert_eq!(snapshot(&s.main), before);
}

#[test]
fn recovery_never_deletes_memory_written_after_a_stuck_put_back() {
    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    change_all(&s);
    let before = snapshot(&s.main);
    // Renames: memory aside, memory placed, alpha aside, then alpha's place
    // fails. Undo: alpha back (ok), then taking memory's placed copy out
    // fails, so memory's own stays aside and the copy's stays in place.
    fail_at::set("place", 3);
    fail_at::set("undo", 1);
    let result = put_back_in(&s.config, &s.main, &stamp, now() + chrono::Duration::hours(1));
    fail_at::clear();
    let Err(Error::PutBackPartial { kept }) = result else { panic!("{result:?}") };

    // Claude goes on writing memory into the folder at the place.
    let memory = s.main.join("projects").join(KEY).join("memory");
    write(&memory.join("fresh.md"), "written after\n");

    assert_eq!(recover_report_in(&s.config, &s.main), Ok(Recovered::Undone));
    assert_eq!(snapshot(&s.main), before, "Main as it was before the Put back");
    assert!(leftovers(&s.main).is_empty());
    assert!(!journal_there(&s));
    let kept_dir = root_in(&s.config).join(&kept);
    let rolled = kept_dir.join("rolled-back").join("memory").join(KEY);
    assert_eq!(fs::read_to_string(rolled.join("fresh.md")).unwrap(), "written after\n", "nothing lost");
    assert_eq!(fs::read_to_string(rolled.join("rule.md")).unwrap(), "Always test first.\n");
    let list = list_in(&s.config);
    let manifest = &list.iter().find(|c| c.stamp == kept).unwrap().manifest;
    assert_eq!(manifest.rolled_back, vec![format!("memory/{KEY}")]);
}

#[test]
fn a_journal_left_after_recovery_blocks_the_next_put_back() {
    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    change_all(&s);
    fail_at::set("crash-finish", 0);
    let _ = put_back_in(&s.config, &s.main, &stamp, now() + chrono::Duration::hours(1));
    // At the next try, moving the first replaced item fails, so the
    // journal stays.
    fail_at::set("keep", 0);
    let result = put_back_in(&s.config, &s.main, &stamp, now() + chrono::Duration::hours(2));
    fail_at::clear();
    let kept = read_journal(&root_in(&s.config)).unwrap().kept;
    assert_eq!(result, Err(Error::PutBackPartial { kept }), "no new journal over the old one");
    assert!(journal_there(&s));
    assert_eq!(list_in(&s.config).len(), 2, "no new copy: the source and the one the first try made");
    // The launch after that finishes it.
    assert_eq!(recover_report_in(&s.config, &s.main), Ok(Recovered::Finished));
    assert!(!journal_there(&s));
    assert!(leftovers(&s.main).is_empty());
}

#[test]
fn a_missing_copy_is_replaced_by_a_fresh_one_so_put_back_finishes() {
    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    let restored = snapshot(&s.main);
    change_all(&s);
    fail_at::set("crash-finish", 0);
    let _ = put_back_in(&s.config, &s.main, &stamp, now() + chrono::Duration::hours(1));
    fail_at::clear();
    let lost = read_journal(&root_in(&s.config)).unwrap().kept;
    fs::remove_dir_all(root_in(&s.config).join(&lost)).unwrap();

    assert_eq!(recover_report_in(&s.config, &s.main), Ok(Recovered::Finished));
    assert!(!journal_there(&s));
    assert_eq!(snapshot(&s.main), restored);
    assert!(leftovers(&s.main).is_empty());
    let list = list_in(&s.config);
    let fresh = list.iter().find(|c| c.stamp != stamp).expect("a fresh copy");
    assert_ne!(fresh.stamp, lost);
    assert_eq!(fresh.manifest.reason, REASON_PUT_BACK);
    assert_eq!(fresh.manifest.project_name, "App", "described like the copy it put back");
    let mut replaced = fresh.manifest.replaced.clone();
    replaced.sort();
    assert_eq!(replaced, vec![format!("memory/{KEY}"), "skills/alpha".to_string(), "skills/beta".to_string()]);
    let alpha = root_in(&s.config).join(&fresh.stamp).join("replaced/skills/alpha/SKILL.md");
    assert_eq!(fs::read_to_string(alpha).unwrap(), "alpha v2\n", "nothing lost");
}

#[test]
fn a_manifest_learns_what_its_folders_really_hold() {
    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    let dir = root_in(&s.config).join(&stamp);
    write(&dir.join("replaced/skills/alpha/SKILL.md"), "x");
    write(&dir.join("rolled-back/memory").join(KEY).join("fresh.md"), "y");
    record(&dir, |_| {});
    let manifest = read_manifest(&dir).unwrap();
    assert_eq!(manifest.replaced, vec!["skills/alpha".to_string()]);
    assert_eq!(manifest.rolled_back, vec![format!("memory/{KEY}")]);
}

#[test]
fn a_journal_that_cant_be_read_right_now_is_left_for_the_next_launch() {
    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    // A folder where the file should be: reading it fails, but not as
    // "not there" and not as text that can't be parsed.
    fs::create_dir_all(root_in(&s.config).join(JOURNAL)).unwrap();
    assert!(matches!(recover_report_in(&s.config, &s.main), Err(Error::PutBack(_))));
    assert!(root_in(&s.config).join(JOURNAL).exists(), "left where it is");
    assert_eq!(set_aside_count(&s), 0);
    assert!(put_back_in(&s.config, &s.main, &stamp, now()).is_err(), "and Put back waits");
}

#[test]
fn a_set_aside_journal_keeps_its_copies_until_it_is_deleted() {
    let s = setup(&[KEY]);
    let named = make(&s, &[KEY], now() - days(60)).unwrap();
    for n in 0..KEEP_NEWEST as i64 {
        make(&s, &[KEY], now() - days(n)).unwrap();
    }
    assert!(!stamps(&s).contains(&named), "old and not among the newest: pruned");

    let s = setup(&[KEY]);
    let named = make(&s, &[KEY], now() - days(60)).unwrap();
    let mut journal = journal_of(&named, Vec::new());
    journal.kept = named.clone();
    // A journal with a path outside Main, so it is set aside.
    journal.items = vec![item_at("skills/alpha", s.outside.join("SKILL.md"))];
    write_journal(&root_in(&s.config), &journal).unwrap();
    assert_eq!(recover_report_in(&s.config, &s.main), Ok(Recovered::Rejected));
    assert_eq!(rejected_kept_in(&s.config), Some(named.clone()), "named for the warning");
    for n in 0..KEEP_NEWEST as i64 {
        make(&s, &[KEY], now() - days(n)).unwrap();
    }
    assert!(stamps(&s).contains(&named), "kept while the set-aside journal names it");
    // Once the set-aside journal is older than a copy may be, it goes, and
    // so does the copy.
    // (The set-aside file has this computer's real time; the copies the
    // test's fixed one.)
    prune_in(&s.config, Utc::now().max(now()) + days(KEEP_DAYS + 1));
    assert_eq!(set_aside_count(&s), 0);
    assert!(!stamps(&s).contains(&named));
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
        assert!(!journal_there(&s));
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
fn a_copy_from_a_newer_plyloft_is_listed_but_not_put_back() {
    let s = setup(&[KEY]);
    let stamp = make(&s, &[KEY], now()).unwrap();
    let path = root_in(&s.config).join(&stamp).join(MANIFEST);
    let mut value: serde_json::Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
    value["version"] = serde_json::json!(VERSION + 1);
    fs::write(&path, serde_json::to_vec(&value).unwrap()).unwrap();
    assert_eq!(stamps(&s), vec![stamp.clone()], "still listed");
    change_all(&s);
    let before = snapshot(&s.main);
    assert!(matches!(put_back_in(&s.config, &s.main, &stamp, now()), Err(Error::PutBack(_))));
    assert_eq!(snapshot(&s.main), before);
    assert_eq!(list_in(&s.config).len(), 1, "no new copy");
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
    for case in 0..4 {
        let s = setup(&[KEY]);
        let stamp = make(&s, &[KEY], now()).unwrap();
        let path = root_in(&s.config).join(&stamp).join(MANIFEST);
        let mut value: serde_json::Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        let what = match case {
            0 => {
                value["links"] = serde_json::json!([{"path": "skills/../../x", "target": "/tmp"}]);
                "a link out of its item"
            }
            1 => {
                value["links"] = serde_json::json!([{"path": "skills/zeta", "target": "/tmp"}]);
                "a link that belongs to nothing"
            }
            2 => {
                value["skills"] = serde_json::json!(["alpha", ".."]);
                "a skill name that steps out"
            }
            _ => {
                value["memory"] = serde_json::json!(["../../escape"]);
                "a memory key that steps out"
            }
        };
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
    fs::rename(&project, s.outside.join("project")).unwrap();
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
