//! 1.180.0 (E1): the sharing engine, on throwaway folders only.

use super::*;
use tempfile::TempDir;

struct Fx {
    tmp: TempDir,
    config: PathBuf,
    main: PathBuf,
    account: PathBuf,
    journal: PathBuf,
}

impl Fx {
    fn new() -> Fx {
        let tmp = tempfile::tempdir().unwrap();
        let main = tmp.path().join("main");
        let config = tmp.path().join("config");
        let account = crate::ai_accounts::claude_accounts_root(&config).join("a1b2c3d4");
        fs::create_dir_all(main.join(PROJECTS)).unwrap();
        fs::create_dir_all(&account).unwrap();
        let journal = journal_path(&config);
        Fx { tmp, config, main, account, journal }
    }

    fn pair(&self) -> SharePair {
        SharePair::new(&self.main, &self.account, &self.journal)
    }

    fn base(&self) -> &Path {
        self.tmp.path()
    }

    /// Everything in the fixture, links as links.
    fn all(&self) -> Vec<String> {
        snapshot(self.base(), self.base())
    }

    /// Everything but the journal and what a set-aside journal leaves.
    fn all_but_journal(&self) -> Vec<String> {
        self.all().into_iter().filter(|l| !l.contains("moves.json")).collect()
    }

    fn main_view(&self) -> Vec<String> {
        snapshot(&self.main, self.base())
    }

    fn main_hash(&self) -> String {
        sha_bytes(self.main_view().join("\n").as_bytes())
    }

    fn account_view(&self) -> Vec<String> {
        snapshot(&self.account, self.base())
    }

    fn mine(&self, rel: &str) -> PathBuf {
        self.account.join(rel_path(rel))
    }

    fn primary(&self, rel: &str) -> PathBuf {
        self.main.join(rel_path(rel))
    }

    fn recover(&self) -> Result<Vec<Recovered>, ShareError> {
        recover(&self.journal, &self.main, &[self.account.clone()])
    }

    /// The texts of the edited copies set aside.
    fn edited(&self) -> Vec<String> {
        self.texts_in(".plyloft-own/edited")
    }

    /// The texts of the account's own items moved out of the way.
    fn in_the_way(&self) -> Vec<String> {
        self.texts_in(".plyloft-own/in-the-way")
    }

    fn texts_in(&self, rel: &str) -> Vec<String> {
        snapshot(&self.mine(rel), self.base())
            .into_iter()
            .filter_map(|l| l.split_once(" = ").map(|(_, text)| text.to_string()))
            .collect()
    }
}

fn write(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

fn read(path: &Path) -> String {
    fs::read_to_string(path).unwrap()
}

/// `root`'s tree, sorted, without following a link: a link reads as its
/// target, relative to `base` when inside it.
fn snapshot(root: &Path, base: &Path) -> Vec<String> {
    let mut out = Vec::new();
    walk(root, root, base, &mut out);
    out
}

fn walk(dir: &Path, root: &Path, base: &Path, out: &mut Vec<String>) {
    let Ok(read) = fs::read_dir(dir) else { return };
    let mut names: Vec<OsString> = read.flatten().map(|e| e.file_name()).collect();
    names.sort();
    for name in names {
        let path = dir.join(&name);
        let rel = path.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
        let meta = fs::symlink_metadata(&path).unwrap();
        if meta.file_type().is_symlink() {
            let target = platform::read_link(&path).unwrap();
            let shown = target
                .strip_prefix(base)
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .unwrap_or_else(|_| target.to_string_lossy().into_owned());
            out.push(format!("{rel} -> {shown}"));
        } else if meta.is_dir() {
            out.push(format!("{rel}/"));
            walk(&path, root, base, out);
        } else {
            out.push(format!("{rel} = {}", String::from_utf8_lossy(&fs::read(&path).unwrap())));
        }
    }
}

fn keys(list: &[&str]) -> Vec<String> {
    list.iter().map(|k| k.to_string()).collect()
}

/// Every line `before` had is still in `after`: nothing left the primary.
fn nothing_left(before: &[String], after: &[String], what: &str) {
    for line in before {
        assert!(after.contains(line), "{what}: left the primary: {line}");
    }
}

// ── Projects ───────────────────────────────────────────────────────────

/// K1: both have it. K2: only the secondary. K3: neither.
fn conversations(fx: &Fx) {
    write(&fx.primary("projects/-k1/a.jsonl"), "main a");
    write(&fx.primary("projects/-k1/memory/MEMORY.md"), "main memory");
    write(&fx.mine("projects/-k1/b.jsonl"), "mine b");
    write(&fx.mine("projects/-k1/b/subagents/x.jsonl"), "mine x");
    write(&fx.mine("projects/-k1/memory/MEMORY.md"), "my memory");
    write(&fx.mine("projects/-k2/c.jsonl"), "mine c");
    write(&fx.mine("projects/-k2/memory/M.md"), "my k2 memory");
}

const ALL_KEYS: [&str; 3] = ["-k1", "-k2", "-k3"];

/// One key as both folders see it, without the fixture's own path. An
/// empty folder made in the primary reads as nothing.
fn key_view(fx: &Fx, key: &str) -> Vec<String> {
    let mut view = Vec::new();
    let main = fx.primary(&format!("projects/{key}"));
    view.extend(snapshot(&main, fx.base()).into_iter().map(|l| format!("main: {l}")));
    let at = fx.mine(&format!("projects/{key}"));
    if is_link(&at) {
        view.push(format!("account: link {}", points_to(&at, &main)));
    } else {
        view.push(format!("account there: {}", at.exists()));
        view.extend(snapshot(&at, fx.base()).into_iter().map(|l| format!("account: {l}")));
    }
    let own = fx.mine(&format!(".plyloft-own/projects/{key}"));
    view.extend(snapshot(&own, fx.base()).into_iter().map(|l| format!("own: {l}")));
    view
}

/// Each key as it was before any share, and as it is once shared.
fn untouched_and_shared() -> (Vec<Vec<String>>, Vec<Vec<String>>) {
    let fx = Fx::new();
    conversations(&fx);
    let untouched = ALL_KEYS.iter().map(|k| key_view(&fx, k)).collect();
    fx.pair().link_projects(&keys(&ALL_KEYS)).unwrap();
    let shared = ALL_KEYS.iter().map(|k| key_view(&fx, k)).collect();
    (untouched, shared)
}

#[test]
fn a_secondarys_own_conversations_move_into_the_primary_and_the_key_becomes_a_link() {
    let fx = Fx::new();
    conversations(&fx);
    let pair = fx.pair();
    assert_eq!(pair.project_state("-k1"), KeyState::Own);
    pair.link_projects(&keys(&ALL_KEYS)).unwrap();
    for key in ALL_KEYS {
        let at = fx.mine(&format!("projects/{key}"));
        assert!(points_to(&at, &fx.primary(&format!("projects/{key}"))), "{key} is a link");
        assert_eq!(pair.project_state(key), KeyState::Linked);
    }
    assert_eq!(read(&fx.primary("projects/-k1/a.jsonl")), "main a");
    assert_eq!(read(&fx.primary("projects/-k1/b.jsonl")), "mine b");
    assert_eq!(read(&fx.primary("projects/-k1/b/subagents/x.jsonl")), "mine x");
    assert_eq!(read(&fx.primary("projects/-k1/memory/MEMORY.md")), "main memory", "the primary's memory is untouched");
    assert_eq!(read(&fx.mine(".plyloft-own/projects/-k1/memory/MEMORY.md")), "my memory", "the secondary's is set aside");
    assert_eq!(read(&fx.primary("projects/-k2/c.jsonl")), "mine c", "moved child by child");
    assert!(!fx.primary("projects/-k2/memory").exists(), "a memory is never moved into the primary");
    assert_eq!(read(&fx.mine(".plyloft-own/projects/-k2/memory/M.md")), "my k2 memory");
    assert!(fx.primary("projects/-k3").is_dir(), "made for the link to point at");
    assert_eq!(read(&fx.mine("projects/-k1/b.jsonl")), "mine b", "read through the link");
    assert!(!fx.journal.exists(), "the journal goes when the change is done");
    assert_eq!(pair.shared_projects(), 3);
}

#[test]
fn a_name_clash_moves_nothing() {
    let fx = Fx::new();
    conversations(&fx);
    write(&fx.primary("projects/-k2/c.jsonl"), "main c");
    let before = fx.all();
    let result = fx.pair().link_projects(&keys(&["-k1", "-k2"]));
    assert_eq!(result, Err(ShareError::Clash(fx.primary("projects/-k2/c.jsonl"))));
    assert_eq!(fx.all(), before, "nothing moved, in either folder");
}

#[test]
fn a_link_to_somewhere_else_is_refused() {
    let fx = Fx::new();
    let elsewhere = fx.base().join("elsewhere");
    write(&elsewhere.join("z.jsonl"), "z");
    fs::create_dir_all(fx.mine("projects")).unwrap();
    platform::link(&elsewhere, &fx.mine("projects/-k1")).unwrap();
    let before = fx.all();
    assert_eq!(fx.pair().project_state("-k1"), KeyState::Elsewhere);
    assert_eq!(
        fx.pair().link_projects(&keys(&["-k1"])),
        Err(ShareError::LinkedElsewhere(fx.mine("projects/-k1")))
    );
    assert_eq!(fx.all(), before);
}

#[test]
fn bad_keys_are_refused_before_anything() {
    let fx = Fx::new();
    for bad in ["", ".", "..", "a/b", "a\\b"] {
        assert_eq!(fx.pair().link_projects(&keys(&[bad])), Err(ShareError::BadName(bad.into())));
    }
}

#[test]
fn sharing_again_leaves_the_primary_unchanged() {
    let fx = Fx::new();
    conversations(&fx);
    write(&fx.mine("plans/p.md"), "plan");
    let pair = fx.pair();
    pair.link_projects(&keys(&["-k1", "-k2"])).unwrap();
    pair.link_conversation_side().unwrap();
    let main_hash = fx.main_hash();
    let account = fx.account_view();
    pair.link_projects(&keys(&["-k1", "-k2"])).unwrap();
    pair.link_conversation_side().unwrap();
    assert_eq!(fx.main_hash(), main_hash, "a second link changes nothing in the primary");
    assert_eq!(fx.account_view(), account);
}

#[test]
fn link_when_asks_first_under_the_lock_and_a_no_changes_nothing() {
    let fx = Fx::new();
    conversations(&fx);
    write(&fx.mine("plans/p.md"), "plan");
    let before = fx.all();
    assert_eq!(fx.pair().link_when(&keys(&["-k1"]), || false), Ok(false));
    assert_eq!(fx.all(), before, "a no moves nothing");
    assert!(!fx.pair().conversation_side_linked());
    assert_eq!(fx.pair().link_when(&keys(&["-k1"]), || true), Ok(true));
    assert_eq!(fx.pair().project_state("-k1"), KeyState::Linked);
    assert!(fx.pair().conversation_side_linked(), "plans/ and file-history/ link with the project");
}

#[test]
fn link_when_says_the_side_stopped_after_the_project_was_linked() {
    let fx = Fx::new();
    conversations(&fx);
    // `plans` is a file here, not a folder: that half can't be linked.
    write(&fx.mine("plans"), "not a folder");
    let result = fx.pair().link_when(&keys(&["-k1"]), || true);
    assert!(matches!(result, Err((LinkPart::ConversationSide, ShareError::NotAFolder(_)))), "{result:?}");
    assert_eq!(fx.pair().project_state("-k1"), KeyState::Linked, "the project folder is linked already");
}

#[test]
fn a_set_aside_memory_never_replaces_an_earlier_one() {
    let fx = Fx::new();
    write(&fx.primary("projects/-k1/a.jsonl"), "a");
    write(&fx.mine("projects/-k1/memory/MEMORY.md"), "second");
    write(&fx.mine(".plyloft-own/projects/-k1/memory/MEMORY.md"), "first");
    fx.pair().link_projects(&keys(&["-k1"])).unwrap();
    assert_eq!(read(&fx.mine(".plyloft-own/projects/-k1/memory/MEMORY.md")), "first");
    assert_eq!(read(&fx.mine(".plyloft-own/projects/-k1/memory-2/MEMORY.md")), "second");
}

/// A failure at any step: each key ends either untouched or shared, never
/// in between, and nothing leaves the primary.
#[test]
fn a_failure_at_any_step_leaves_each_key_whole_and_the_primary_whole() {
    let (untouched, shared) = untouched_and_shared();
    let mut n = 0;
    loop {
        let fx = Fx::new();
        conversations(&fx);
        let main_before = fx.main_view();
        test_hooks::arm(n, false);
        let result = fx.pair().link_projects(&keys(&ALL_KEYS));
        let fired = test_hooks::fired();
        test_hooks::disarm();
        if !fired {
            assert_eq!(result, Ok(()));
            assert!(n > 5, "every step was tried ({n})");
            break;
        }
        assert!(!fx.journal.exists(), "step {n}: {result:?}");
        for (i, key) in ALL_KEYS.iter().enumerate() {
            let view = key_view(&fx, key);
            assert!(view == untouched[i] || view == shared[i], "step {n}, {key}: {view:?}");
        }
        nothing_left(&main_before, &fx.main_view(), &format!("step {n}"));
        n += 1;
    }
}

/// Steps counted for sharing `-k1` and `-k2`, so a failure can be put on the
/// first step of the third key.
fn steps_for_two_keys() -> usize {
    let fx = Fx::new();
    conversations(&fx);
    test_hooks::arm(usize::MAX, false);
    fx.pair().link_projects(&keys(&["-k1", "-k2"])).unwrap();
    let n = test_hooks::steps_done();
    test_hooks::disarm();
    n
}

#[test]
fn a_failure_on_the_third_key_keeps_the_first_two_shared() {
    let (untouched, _) = untouched_and_shared();
    let n = steps_for_two_keys();
    let fx = Fx::new();
    conversations(&fx);
    test_hooks::arm(n, false);
    let result = fx.pair().link_projects(&keys(&ALL_KEYS));
    assert!(test_hooks::fired());
    test_hooks::disarm();
    assert!(matches!(result, Err(ShareError::Failed(_))), "{result:?}");
    assert_eq!(fx.pair().project_state("-k1"), KeyState::Linked);
    assert_eq!(fx.pair().project_state("-k2"), KeyState::Linked);
    assert_eq!(key_view(&fx, "-k3"), untouched[2], "the failed key is as it was");
    assert!(!fx.journal.exists(), "nothing left to put right");
}

#[test]
fn a_quit_at_any_step_is_put_right_at_launch_without_taking_anything_from_the_primary() {
    let (untouched, shared) = untouched_and_shared();
    let mut n = 0;
    loop {
        let fx = Fx::new();
        conversations(&fx);
        test_hooks::arm(n, true);
        let result = fx.pair().link_projects(&keys(&ALL_KEYS));
        let fired = test_hooks::fired();
        test_hooks::disarm();
        if !fired {
            assert_eq!(result, Ok(()));
            assert!(n > 5, "every step was tried ({n})");
            break;
        }
        assert!(fx.journal.exists(), "step {n}: a quit leaves the journal");
        assert!(has_pending(&fx.journal, &fx.account));
        assert_eq!(fx.pair().link_projects(&keys(&ALL_KEYS)), Err(ShareError::Pending), "nothing new until it is put right");
        let main_before = fx.main_view();
        let recovered = fx.recover().unwrap();
        assert!(!recovered.is_empty(), "step {n}");
        assert!(!fx.journal.exists(), "step {n}: put right, the journal goes");
        for (i, key) in ALL_KEYS.iter().enumerate() {
            let view = key_view(&fx, key);
            assert!(view == untouched[i] || view == shared[i], "step {n}, {key}: {view:?}");
        }
        nothing_left(&main_before, &fx.main_view(), &format!("step {n}"));
        n += 1;
    }
}

/// `-k1`'s steps: set its memory aside (0), move `b/` (1), move `b.jsonl`
/// (2). A quit at 2 leaves `b/` in the primary and `b.jsonl` in the
/// secondary.
const AFTER_FIRST_MOVE_IN: usize = 2;

#[test]
fn what_the_primary_writes_between_a_quit_and_the_launch_stays() {
    let fx = Fx::new();
    conversations(&fx);
    test_hooks::arm(AFTER_FIRST_MOVE_IN, true);
    assert!(fx.pair().link_projects(&keys(&ALL_KEYS)).is_err());
    test_hooks::disarm();
    assert!(fx.primary("projects/-k1/b/subagents/x.jsonl").exists(), "one child already in the primary");
    // Claude on the primary resumes and writes meanwhile.
    write(&fx.primary("projects/-k1/b/subagents/y.jsonl"), "written by the primary");
    write(&fx.primary("projects/-k1/new.jsonl"), "new on the primary");
    let main_before = fx.main_view();
    let recovered = fx.recover().unwrap();
    assert_eq!(recovered[0], Recovered::Finished { at: fx.mine("projects/-k1") }, "it goes forward");
    nothing_left(&main_before, &fx.main_view(), "after the launch");
    assert_eq!(read(&fx.primary("projects/-k1/b.jsonl")), "mine b", "the rest followed");
    assert_eq!(read(&fx.primary("projects/-k1/new.jsonl")), "new on the primary");
    assert_eq!(fx.pair().project_state("-k1"), KeyState::Linked);
}

#[test]
fn a_removed_account_with_a_pending_journal_is_skipped_and_never_made_again() {
    let fx = Fx::new();
    conversations(&fx);
    test_hooks::arm(AFTER_FIRST_MOVE_IN, true);
    assert!(fx.pair().link_projects(&keys(&ALL_KEYS)).is_err());
    test_hooks::disarm();
    assert!(has_pending(&fx.journal, &fx.account), "E4 refuses Remove now");
    assert!(!has_pending(&fx.journal, &fx.base().join("another")));
    // Removed anyway (by hand, or a Plyloft before this check).
    crate::ai_accounts::remove_folder_in(&fx.config, "a1b2c3d4").unwrap();
    let main_before = fx.main_view();
    let recovered = fx.recover().unwrap();
    assert!(recovered.iter().all(|r| matches!(r, Recovered::AccountGone { .. })), "{recovered:?}");
    assert!(!fx.account.exists(), "never made again");
    assert!(!fx.journal.exists());
    nothing_left(&main_before, &fx.main_view(), "after the launch");
}

#[test]
fn a_journal_that_cant_be_read_is_set_aside_and_the_launch_goes_on() {
    let fx = Fx::new();
    write(&fx.journal, "{ not json");
    let recovered = fx.recover().unwrap();
    assert!(matches!(recovered.as_slice(), [Recovered::JournalSetAside { .. }]), "{recovered:?}");
    assert!(!fx.journal.exists());
    let aside = fs::read_dir(fx.journal.parent().unwrap())
        .unwrap()
        .flatten()
        .any(|e| e.file_name().to_string_lossy().starts_with("moves.json.unreadable-"));
    assert!(aside, "kept beside it, never deleted");
    assert_eq!(fx.recover(), Ok(Vec::new()), "no journal: nothing to do");
}

#[test]
fn a_journal_from_a_newer_plyloft_that_parses_is_left_as_it_is() {
    let fx = Fx::new();
    // 1.180.1 reads versions 1 and 2; 3 is a newer Plyloft's.
    let text = r#"{"version":3,"steps":[],"later":true}"#;
    write(&fx.journal, text);
    assert_eq!(fx.recover(), Ok(vec![Recovered::JournalNewer { version: 3 }]));
    assert_eq!(read(&fx.journal), text, "untouched");
    assert!(has_pending(&fx.journal, &fx.account), "E4 refuses Remove while it is there");
    assert_eq!(fx.pair().link_projects(&keys(&["-k1"])), Err(ShareError::Pending));
}

#[test]
fn after_a_damaged_journal_an_account_left_half_on_is_turned_off_from_the_disk() {
    let fx = Fx::new();
    primary_things(&fx);
    own_things(&fx);
    let before = fx.account_view();
    // A quit after the first set-aside, before the record says on.
    test_hooks::arm(1, true);
    assert!(fx.pair().use_main(true).is_err());
    test_hooks::disarm();
    write(&fx.journal, "{ damaged");
    let recovered = fx.recover().unwrap();
    assert!(
        matches!(recovered.as_slice(), [Recovered::JournalSetAside { .. }, Recovered::Repaired { .. }]),
        "{recovered:?}"
    );
    assert_eq!(fx.account_view(), before, "fully off again");
}

#[test]
fn the_journal_keeps_its_shape_and_reads_unknown_keys() {
    let step = Step::Share {
        account: "/b".into(),
        at: "/b/projects/k".into(),
        target: "/m/projects/k".into(),
        moves: vec![Move { from: "/b/projects/k/x".into(), to: "/m/projects/k/x".into(), aside: false }],
        was_folder: true,
        linked_before: false,
        memory_aside: false,
        aside_dir: None,
    };
    let json = serde_json::to_value(Journal { version: 1, steps: vec![step.clone()] }).unwrap();
    assert_eq!(json["steps"][0]["op"], "share");
    assert_eq!(json["steps"][0]["wasFolder"], true);
    assert_eq!(json["steps"][0]["moves"][0]["aside"], false);
    let use_main = serde_json::to_value(Step::UseMain { main: "/m".into(), account: "/b".into(), on: true }).unwrap();
    assert_eq!(use_main["op"], "useMain");
    let read: Journal = serde_json::from_str(
        r#"{"version":1,"later":true,"steps":[{"op":"share","account":"/b","at":"/b/projects/k","target":"/m/projects/k","moves":[{"from":"/b/projects/k/x","to":"/m/projects/k/x","why":"x"}],"wasFolder":true}]}"#,
    )
    .unwrap();
    assert_eq!(read.steps, vec![step]);
}

// ── The conversation side ──────────────────────────────────────────────

#[test]
fn plans_and_file_history_follow_conversations() {
    let fx = Fx::new();
    write(&fx.primary("plans/main-plan.md"), "main plan");
    write(&fx.mine("plans/my-plan.md"), "my plan");
    write(&fx.mine("file-history/s1/f@v1"), "v1");
    fx.pair().link_conversation_side().unwrap();
    assert!(points_to(&fx.mine("plans"), &fx.primary("plans")));
    assert!(points_to(&fx.mine("file-history"), &fx.primary("file-history")));
    assert_eq!(read(&fx.primary("plans/my-plan.md")), "my plan");
    assert_eq!(read(&fx.primary("plans/main-plan.md")), "main plan");
    assert_eq!(read(&fx.primary("file-history/s1/f@v1")), "v1");
    assert!(!fx.mine("todos").exists(), "todos/ isn't linked (E0, T7)");
}

#[test]
fn a_plan_name_clash_moves_nothing() {
    let fx = Fx::new();
    write(&fx.primary("plans/same.md"), "main");
    write(&fx.mine("plans/same.md"), "mine");
    write(&fx.mine("file-history/s1/f@v1"), "v1");
    let before = fx.all();
    assert_eq!(fx.pair().link_conversation_side(), Err(ShareError::Clash(fx.primary("plans/same.md"))));
    assert_eq!(fx.all(), before);
}

// ── Skills and settings ────────────────────────────────────────────────

fn primary_things(fx: &Fx) {
    write(&fx.primary("skills/s1/SKILL.md"), "s1");
    write(&fx.primary("skills/synced/x/SKILL.md"), "main's claude.ai skill");
    write(&fx.primary("skills/.trash/old/SKILL.md"), "trash");
    write(&fx.primary("skills/.hidden"), "hidden");
    write(&fx.primary("agents/a.md"), "agent a");
    write(&fx.primary("agents/sub/b.md"), "agent b");
    write(&fx.primary("commands/c.md"), "command c");
    write(&fx.primary("rules/r.md"), "rule r");
    write(&fx.primary("output-styles/o.md"), "style o");
    write(&fx.primary("settings.json"), r#"{"cleanupPeriodDays":45}"#);
    write(&fx.primary("CLAUDE.md"), "main instructions");
    write(&fx.primary(".claude.json"), "main's own");
    write(&fx.primary(".credentials.json"), "never read");
}

fn own_things(fx: &Fx) {
    write(&fx.mine("skills/mine/SKILL.md"), "my skill");
    write(&fx.mine("skills/synced/y/SKILL.md"), "my claude.ai skill");
    write(&fx.mine("agents/mine.md"), "my agent");
    write(&fx.mine("settings.json"), r#"{"mine":true}"#);
    write(&fx.mine(".claude.json"), "my own");
    write(&fx.mine("sessions/1.json"), "{}");
}

#[test]
fn using_the_primarys_things_sets_aside_links_folders_and_copies_files() {
    let fx = Fx::new();
    primary_things(&fx);
    own_things(&fx);
    let main_hash = fx.main_hash();
    let pair = fx.pair();
    pair.use_main(true).unwrap();
    assert!(pair.is_using_main());
    assert!(points_to(&fx.mine("skills/s1"), &fx.primary("skills/s1")), "a child folder is linked");
    assert!(is_real_dir(&fx.mine("skills")), "the folder itself is the account's own");
    assert_eq!(read(&fx.mine("skills/synced/y/SKILL.md")), "my claude.ai skill", "synced stays the account's");
    assert!(!fx.mine("skills/synced/x").exists());
    assert!(!fx.mine("skills/.trash").exists() && !fx.mine("skills/.hidden").exists(), "dot names are skipped");
    assert_eq!(read(&fx.mine(".plyloft-own/skills/mine/SKILL.md")), "my skill");
    assert_eq!(read(&fx.mine(".plyloft-own/agents/mine.md")), "my agent");
    assert_eq!(read(&fx.mine(".plyloft-own/settings.json")), r#"{"mine":true}"#);
    for (file, text) in [
        ("agents/a.md", "agent a"),
        ("commands/c.md", "command c"),
        ("rules/r.md", "rule r"),
        ("output-styles/o.md", "style o"),
        ("settings.json", r#"{"cleanupPeriodDays":45}"#),
        ("CLAUDE.md", "main instructions"),
    ] {
        assert!(is_real_file(&fx.mine(file)), "{file} is a copy, not a link");
        assert_eq!(read(&fx.mine(file)), text);
    }
    assert!(points_to(&fx.mine("agents/sub"), &fx.primary("agents/sub")));
    assert_eq!(read(&fx.mine(".claude.json")), "my own", "never touched");
    assert_eq!(read(&fx.mine("sessions/1.json")), "{}", "never touched");
    assert_eq!(fx.main_hash(), main_hash, "nothing in the primary changed");
}

#[test]
fn turning_it_off_brings_back_exactly_what_was_set_aside() {
    let fx = Fx::new();
    primary_things(&fx);
    own_things(&fx);
    let before = fx.account_view();
    let main_hash = fx.main_hash();
    let pair = fx.pair();
    pair.use_main(true).unwrap();
    assert!(pair.before_session().is_empty());
    pair.use_main(false).unwrap();
    assert!(!pair.is_using_main());
    assert_eq!(fx.account_view(), before);
    assert_eq!(fx.main_hash(), main_hash, "links removed as links: the primary's skills are all there");
    assert!(!fx.journal.exists());
}

#[test]
fn turning_it_off_keeps_what_the_secondary_made_meanwhile() {
    let fx = Fx::new();
    primary_things(&fx);
    let pair = fx.pair();
    pair.use_main(true).unwrap();
    write(&fx.mine("agents/new.md"), "made on the secondary");
    write(&fx.mine("skills/new/SKILL.md"), "made on the secondary");
    // A link the person made themselves, into the primary's skills.
    platform::link(&fx.primary("skills/s1"), &fx.mine("skills/my-link")).unwrap();
    pair.use_main(false).unwrap();
    assert!(!fx.mine("settings.json").exists(), "it had no settings: the copy goes");
    assert!(!fx.mine("CLAUDE.md").exists());
    assert!(!fx.mine("agents/a.md").exists());
    assert!(!exists_here(&fx.mine("skills/s1")), "the link Plyloft made goes");
    assert!(is_link(&fx.mine("skills/my-link")), "the person's own link stays");
    assert_eq!(read(&fx.mine("agents/new.md")), "made on the secondary");
    assert_eq!(read(&fx.mine("skills/new/SKILL.md")), "made on the secondary");
    assert!(!fx.mine("rules").exists(), "a folder only Plyloft made, left empty, goes");
}

#[test]
fn a_clash_when_turning_off_changes_nothing() {
    let fx = Fx::new();
    primary_things(&fx);
    own_things(&fx);
    let pair = fx.pair();
    pair.use_main(true).unwrap();
    write(&fx.mine("skills/mine/SKILL.md"), "a second one, made meanwhile");
    let before = fx.all();
    assert_eq!(pair.use_main(false), Err(ShareError::Clash(fx.mine("skills/mine"))));
    assert_eq!(fx.all(), before);
    assert!(pair.is_using_main());
}

#[test]
fn a_whole_folder_that_is_a_link_is_set_aside_and_comes_back() {
    let fx = Fx::new();
    primary_things(&fx);
    let elsewhere = fx.base().join("my-commands");
    write(&elsewhere.join("mine.md"), "mine");
    platform::link(&elsewhere, &fx.mine("commands")).unwrap();
    let before = fx.account_view();
    let pair = fx.pair();
    pair.use_main(true).unwrap();
    assert!(is_link(&fx.mine(".plyloft-own/commands")));
    assert!(is_real_dir(&fx.mine("commands")));
    assert_eq!(read(&fx.mine("commands/c.md")), "command c");
    assert_eq!(read(&elsewhere.join("mine.md")), "mine", "never written through");
    pair.use_main(false).unwrap();
    assert_eq!(fx.account_view(), before);
}

#[test]
fn a_primary_skill_that_is_itself_a_link_is_linked_and_left_whole() {
    let fx = Fx::new();
    let repo = fx.base().join("repo-skill");
    write(&repo.join("SKILL.md"), "from a repository");
    fs::create_dir_all(fx.primary("skills")).unwrap();
    platform::link(&repo, &fx.primary("skills/from-repo")).unwrap();
    let main_hash = fx.main_hash();
    let pair = fx.pair();
    pair.use_main(true).unwrap();
    assert!(points_to(&fx.mine("skills/from-repo"), &fx.primary("skills/from-repo")), "linked to the primary's link");
    assert_eq!(read(&fx.mine("skills/from-repo/SKILL.md")), "from a repository");
    pair.use_main(false).unwrap();
    assert!(!exists_here(&fx.mine("skills/from-repo")));
    assert_eq!(fx.main_hash(), main_hash, "the primary's link is still there");
    assert_eq!(read(&repo.join("SKILL.md")), "from a repository");
}

#[test]
fn a_failure_part_way_through_turning_it_on_changes_nothing() {
    let mut n = 0;
    loop {
        let fx = Fx::new();
        primary_things(&fx);
        own_things(&fx);
        let before = fx.all();
        test_hooks::arm(n, false);
        let result = fx.pair().use_main(true);
        let fired = test_hooks::fired();
        test_hooks::disarm();
        if !fired {
            assert_eq!(result, Ok(()));
            assert!(n > 10, "every step was tried ({n})");
            break;
        }
        assert!(matches!(result, Err(ShareError::Failed(_))), "step {n}: {result:?}");
        assert_eq!(fx.all(), before, "step {n}");
        n += 1;
    }
}

#[test]
fn a_quit_part_way_through_turning_it_on_ends_off_at_launch() {
    let mut n = 0;
    loop {
        let fx = Fx::new();
        primary_things(&fx);
        own_things(&fx);
        let before = fx.all();
        test_hooks::arm(n, true);
        let result = fx.pair().use_main(true);
        let fired = test_hooks::fired();
        test_hooks::disarm();
        if !fired {
            assert_eq!(result, Ok(()));
            break;
        }
        assert!(fx.journal.exists(), "step {n}");
        assert_eq!(fx.recover(), Ok(vec![Recovered::Detached { account: fx.account.clone() }]));
        assert_eq!(fx.all(), before, "step {n}: fully off again");
        n += 1;
    }
}

#[test]
fn a_quit_part_way_through_turning_it_off_ends_off_at_launch() {
    let mut n = 0;
    loop {
        let fx = Fx::new();
        primary_things(&fx);
        own_things(&fx);
        let before = fx.account_view();
        let main_hash = fx.main_hash();
        fx.pair().use_main(true).unwrap();
        test_hooks::arm(n, true);
        let result = fx.pair().use_main(false);
        let fired = test_hooks::fired();
        test_hooks::disarm();
        if !fired {
            assert_eq!(result, Ok(()));
            assert!(n > 5, "every step was tried ({n})");
            break;
        }
        assert!(matches!(result, Err(ShareError::LeftForLaunch(_))), "step {n}: {result:?}");
        assert!(fx.journal.exists(), "step {n}");
        assert_eq!(fx.recover(), Ok(vec![Recovered::Detached { account: fx.account.clone() }]));
        assert_eq!(fx.account_view(), before, "step {n}: fully off");
        assert_eq!(fx.main_hash(), main_hash, "step {n}");
        n += 1;
    }
}

#[test]
fn the_refresh_adds_new_skills_and_removes_broken_links_but_never_a_real_folder() {
    let fx = Fx::new();
    primary_things(&fx);
    let pair = fx.pair();
    pair.use_main(true).unwrap();
    write(&fx.primary("skills/s2/SKILL.md"), "s2");
    fs::remove_dir_all(fx.primary("skills/s1")).unwrap();
    write(&fx.mine("skills/real/SKILL.md"), "the account's own");
    // The account's own link to a folder outside the primary, later gone.
    let outside = fx.base().join("outside");
    fs::create_dir_all(&outside).unwrap();
    platform::link(&outside, &fx.mine("skills/outside")).unwrap();
    fs::remove_dir(&outside).unwrap();
    assert!(pair.refresh().is_empty());
    assert!(points_to(&fx.mine("skills/s2"), &fx.primary("skills/s2")));
    assert!(!exists_here(&fx.mine("skills/s1")), "the broken link Plyloft made is gone");
    assert_eq!(read(&fx.mine("skills/real/SKILL.md")), "the account's own");
    assert!(is_link(&fx.mine("skills/outside")), "a broken link Plyloft didn't make stays");
}

#[test]
fn copies_follow_the_primary_and_never_touch_the_secondarys_own_files() {
    let fx = Fx::new();
    primary_things(&fx);
    let pair = fx.pair();
    pair.use_main(true).unwrap();
    write(&fx.primary("agents/a.md"), "agent a, changed");
    write(&fx.primary("settings.json"), r#"{"changed":true}"#);
    assert!(pair.refresh().is_empty());
    assert_eq!(read(&fx.mine("agents/a.md")), "agent a, changed", "a child file is refreshed");
    assert_eq!(read(&fx.mine("settings.json")), r#"{"cleanupPeriodDays":45}"#, "settings only at a session start");
    assert!(pair.before_session().is_empty());
    assert_eq!(read(&fx.mine("settings.json")), r#"{"changed":true}"#);
    // A file the secondary made itself, then one of that name in the primary.
    write(&fx.mine("agents/own.md"), "my own");
    write(&fx.primary("agents/own.md"), "main's");
    fs::remove_file(fx.primary("agents/a.md")).unwrap();
    fs::remove_file(fx.primary("CLAUDE.md")).unwrap();
    assert!(pair.before_session().is_empty());
    assert_eq!(read(&fx.mine("agents/own.md")), "my own", "never overwritten");
    assert!(!fx.mine("agents/a.md").exists(), "deleted in the primary, not edited: the copy goes");
    assert!(!fx.mine("CLAUDE.md").exists());
    assert!(fx.edited().is_empty(), "nothing was edited");
}

#[test]
fn an_edited_copy_is_set_aside_never_lost() {
    let fx = Fx::new();
    primary_things(&fx);
    let pair = fx.pair();
    pair.use_main(true).unwrap();
    // Edited, then a session start: set aside, then the primary's version.
    write(&fx.mine("agents/a.md"), "edited on the secondary");
    assert!(pair.before_session().is_empty());
    assert_eq!(read(&fx.mine("agents/a.md")), "agent a", "the primary rules");
    assert_eq!(fx.edited(), vec!["edited on the secondary".to_string()]);
    // Edited, then the primary drops the file: set aside, not deleted.
    write(&fx.mine("commands/c.md"), "edited command");
    fs::remove_file(fx.primary("commands/c.md")).unwrap();
    assert!(pair.refresh().is_empty());
    assert!(!fx.mine("commands/c.md").exists());
    assert!(fx.edited().contains(&"edited command".to_string()));
    // Edited, then turned off: set aside, not deleted.
    write(&fx.mine("settings.json"), r#"{"edited":true}"#);
    pair.use_main(false).unwrap();
    assert!(!fx.mine("settings.json").exists());
    assert!(fx.edited().contains(&r#"{"edited":true}"#.to_string()));
    assert_eq!(fx.edited().len(), 3);
}

#[test]
fn a_record_naming_places_outside_the_account_is_never_followed() {
    let fx = Fx::new();
    let outside = fx.base().join("outside.txt");
    write(&outside, "not the account's");
    write(&fx.base().join("x/SKILL.md"), "not the account's");
    write(
        &fx.mine(STATE_FILE),
        r#"{"version":1,"on":true,
            "copies":[{"path":"../../../outside.txt","sha256":"x"},{"path":"agents/../../../../outside.txt","sha256":"x"}],
            "links":["skills/../../../../x"],"madeDirs":["../.."]}"#,
    );
    let pair = fx.pair();
    assert!(pair.before_session().is_empty());
    pair.use_main(false).unwrap();
    assert_eq!(read(&outside), "not the account's");
    assert_eq!(read(&fx.base().join("x/SKILL.md")), "not the account's");
    assert!(fx.config.exists() && fx.account.exists());
}

#[test]
fn a_record_from_a_newer_plyloft_is_left_as_it_is() {
    let fx = Fx::new();
    primary_things(&fx);
    let text = r#"{"version":99,"on":true,"later":[]}"#;
    write(&fx.mine(STATE_FILE), text);
    let before = fx.all();
    assert_eq!(fx.pair().use_main(false), Err(ShareError::Newer(fx.mine(STATE_FILE))));
    assert_eq!(fx.pair().use_main(true), Err(ShareError::Newer(fx.mine(STATE_FILE))));
    assert!(!fx.pair().before_session().is_empty(), "said in the log");
    assert_eq!(fx.all(), before);
}

#[test]
fn nothing_is_refreshed_on_an_account_that_uses_its_own() {
    let fx = Fx::new();
    primary_things(&fx);
    own_things(&fx);
    let before = fx.all();
    assert!(fx.pair().before_session().is_empty());
    assert!(fx.pair().refresh().is_empty());
    assert_eq!(fx.all(), before);
}

#[test]
fn the_engine_writes_into_the_primary_only_under_its_conversation_folders() {
    let fx = Fx::new();
    primary_things(&fx);
    own_things(&fx);
    conversations(&fx);
    write(&fx.mine("plans/p.md"), "p");
    let before = fx.main_view();
    let pair = fx.pair();
    pair.use_main(true).unwrap();
    pair.before_session();
    pair.link_projects(&keys(&ALL_KEYS)).unwrap();
    pair.link_conversation_side().unwrap();
    pair.use_main(false).unwrap();
    let after = fx.main_view();
    nothing_left(&before, &after, "the whole run");
    for line in after.iter().filter(|l| !before.contains(l)) {
        assert!(
            ["projects/", "plans/", "file-history/"].iter().any(|p| line.starts_with(p)),
            "written in the primary outside its conversation folders: {line}"
        );
    }
}

// ── Counting and reading ───────────────────────────────────────────────

#[test]
fn shared_projects_count_card_copies_under_their_project() {
    let fx = Fx::new();
    write(&fx.mine("projects/-t/own.jsonl"), "kept apart");
    fx.pair().link_projects(&keys(&["-r", "-r--plyloft-worktrees-c1", "-r--plyloft-worktrees-c2", "-s"])).unwrap();
    assert_eq!(fx.pair().shared_projects(), 2);
}

#[test]
fn the_cleanup_period_is_read_from_the_primarys_settings() {
    let fx = Fx::new();
    assert_eq!(main_cleanup_period_days(&fx.main), None);
    write(&fx.primary("settings.json"), r#"{"cleanupPeriodDays":45,"x":1}"#);
    assert_eq!(main_cleanup_period_days(&fx.main), Some(45));
}

#[test]
fn shared_children_skip_synced_trash_and_dot_names() {
    assert!(shared_child("my-skill"));
    for name in ["synced", ".trash", ".DS_Store", ".x"] {
        assert!(!shared_child(name), "{name}");
    }
}

#[test]
fn a_copy_never_opens_through_a_link_left_where_its_temporary_file_goes() {
    let fx = Fx::new();
    let victim = fx.base().join("victim.txt");
    write(&victim, "untouched");
    let dst = fx.mine("settings.json");
    let tmp = fx.account.join(format!("settings.json.{}-0{}", std::process::id(), crate::atomic::TEMP_SUFFIX));
    if !file_link(&victim, &tmp) {
        return; // Windows without Developer Mode can't make a file link.
    }
    write_new_then_rename(&dst, b"{}").unwrap();
    assert_eq!(read(&dst), "{}");
    assert_eq!(read(&victim), "untouched", "the link was never written through");
}

fn file_link(target: &Path, at: &Path) -> bool {
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(target, at).is_ok()
    }
    #[cfg(windows)]
    {
        std::os::windows::fs::symlink_file(target, at).is_ok()
    }
}

#[cfg(unix)]
#[test]
fn a_move_across_disks_reads_as_another_disk() {
    assert_eq!(failed(io::Error::from_raw_os_error(libc::EXDEV)), ShareError::OtherDisk);
}

// ── Windows ────────────────────────────────────────────────────────────

/// PLAN-1180 T5: a folder link made by `platform::link` (a junction when
/// Developer Mode is off) reads as a link, everywhere this module and
/// `ai_accounts::remove_folder_in` look, and `remove_link` removes only the
/// link.
#[cfg(windows)]
#[test]
fn t5_a_folder_link_made_by_platform_link_reads_as_a_link_and_is_removed_as_one() {
    use std::os::windows::fs::FileTypeExt;
    let tmp = tempfile::tempdir().unwrap();
    let target = tmp.path().join("target");
    write(&target.join("SKILL.md"), "kept");
    let at = tmp.path().join("at");
    platform::link(&target, &at).unwrap();
    let kind = fs::symlink_metadata(&at).unwrap().file_type();
    assert!(kind.is_symlink(), "a junction reads as a link");
    assert!(kind.is_symlink_dir(), "remove_link takes the remove_dir path");
    let entry = fs::read_dir(tmp.path()).unwrap().flatten().find(|e| e.file_name() == "at").unwrap();
    assert!(entry.file_type().unwrap().is_symlink(), "a folder walk sees a link, not a folder");
    assert!(points_to(&at, &target));
    assert_eq!(read(&at.join("SKILL.md")), "kept", "read through it");
    platform::remove_link(&at).unwrap();
    assert!(!exists_here(&at));
    assert_eq!(read(&target.join("SKILL.md")), "kept", "never removed through the link");
}

#[cfg(windows)]
#[test]
fn keys_match_without_case_on_windows() {
    let fx = Fx::new();
    write(&fx.primary("projects/C--Users-x/a.jsonl"), "a");
    write(&fx.mine("projects/c--users-x/b.jsonl"), "b");
    assert_eq!(fx.pair().project_state("C--USERS-X"), KeyState::Own);
    fx.pair().link_projects(&keys(&["C--USERS-X"])).unwrap();
    assert!(points_to(&fx.mine("projects/c--users-x"), &fx.primary("projects/C--Users-x")));
    assert_eq!(read(&fx.primary("projects/C--Users-x/b.jsonl")), "b");
    assert_eq!(fx.pair().project_state("c--USERS-x"), KeyState::Linked);
    assert_eq!(fx.pair().shared_projects(), 1);
}

#[cfg(windows)]
#[test]
fn skills_are_junctions_and_turning_off_leaves_the_primary_whole_on_windows() {
    let fx = Fx::new();
    primary_things(&fx);
    let main_hash = fx.main_hash();
    let pair = fx.pair();
    pair.use_main(true).unwrap();
    assert!(fs::symlink_metadata(fx.mine("skills/s1")).unwrap().file_type().is_symlink());
    assert!(is_real_file(&fx.mine("CLAUDE.md")), "a file is copied: Windows can't link one");
    pair.use_main(false).unwrap();
    assert_eq!(fx.main_hash(), main_hash);
}

// ── Second review: never stuck, per account, never through the primary ──

/// A second account folder next to the fixture's own.
fn second_account(fx: &Fx) -> SharePair {
    let account = crate::ai_accounts::claude_accounts_root(&fx.config).join("b2c3d4e5");
    fs::create_dir_all(&account).unwrap();
    SharePair::new(&fx.main, &account, &fx.journal)
}

#[test]
fn a_file_written_into_the_folder_mid_share_goes_too() {
    let fx = Fx::new();
    conversations(&fx);
    test_hooks::arm(AFTER_FIRST_MOVE_IN, true);
    assert!(fx.pair().link_projects(&keys(&ALL_KEYS)).is_err());
    test_hooks::disarm();
    // Claude on the secondary wrote one more file before the quit.
    write(&fx.mine("projects/-k1/late.jsonl"), "written late");
    let recovered = fx.recover().unwrap();
    assert_eq!(recovered[0], Recovered::Finished { at: fx.mine("projects/-k1") });
    assert_eq!(read(&fx.primary("projects/-k1/late.jsonl")), "written late", "listed again and moved");
    assert_eq!(fx.pair().project_state("-k1"), KeyState::Linked, "never stuck");
}

#[test]
fn a_name_the_primary_gets_while_a_share_waits_is_set_aside_not_shared() {
    let fx = Fx::new();
    conversations(&fx);
    test_hooks::arm(AFTER_FIRST_MOVE_IN, true);
    assert!(fx.pair().link_projects(&keys(&ALL_KEYS)).is_err());
    test_hooks::disarm();
    write(&fx.primary("projects/-k1/b.jsonl"), "the primary's");
    let recovered = fx.recover().unwrap();
    let aside = fx.mine(".plyloft-own/projects/-k1/not-shared/b.jsonl");
    assert_eq!(recovered[0], Recovered::FinishedWith { at: fx.mine("projects/-k1"), set_aside: vec![aside.clone()] });
    assert_eq!(read(&fx.primary("projects/-k1/b.jsonl")), "the primary's", "the primary's file is never touched");
    assert_eq!(read(&aside), "mine b", "the secondary's is kept apart");
    assert_eq!(fx.pair().project_state("-k1"), KeyState::Linked, "the link is made anyway");
    assert!(!fx.journal.exists());
}

#[test]
fn one_accounts_pending_step_never_blocks_another_account() {
    let fx = Fx::new();
    conversations(&fx);
    test_hooks::arm(AFTER_FIRST_MOVE_IN, true);
    assert!(fx.pair().link_projects(&keys(&ALL_KEYS)).is_err());
    test_hooks::disarm();
    let other = second_account(&fx);
    write(&other.account.join("projects/-k9/z.jsonl"), "z");
    assert!(!has_pending(&fx.journal, &other.account));
    assert!(other.refresh().is_empty() && other.before_session().is_empty(), "not blocked");
    other.link_projects(&keys(&["-k9"])).unwrap();
    assert_eq!(other.project_state("-k9"), KeyState::Linked);
    assert!(has_pending(&fx.journal, &fx.account), "the first account's step is still there");
    assert!(!has_pending(&fx.journal, &other.account));
    let recovered = fx.recover().unwrap();
    assert_eq!(recovered[0], Recovered::Finished { at: fx.mine("projects/-k1") });
    assert!(!fx.journal.exists());
}

#[test]
fn a_projects_folder_that_is_a_link_into_the_primary_is_refused() {
    let fx = Fx::new();
    write(&fx.primary("projects/-k1/memory/MEMORY.md"), "the primary's memory");
    platform::link(&fx.primary("projects"), &fx.mine("projects")).unwrap();
    let before = fx.all();
    assert_eq!(fx.pair().link_projects(&keys(&["-k1"])), Err(ShareError::LinkedElsewhere(fx.mine("projects"))));
    assert_eq!(fx.all(), before, "the primary's memory is untouched");
    assert_eq!(read(&fx.primary("projects/-k1/memory/MEMORY.md")), "the primary's memory");
}

#[test]
fn a_whole_skills_link_into_the_primary_is_set_aside_as_a_link() {
    let fx = Fx::new();
    primary_things(&fx);
    platform::link(&fx.primary("skills"), &fx.mine("skills")).unwrap();
    let main_hash = fx.main_hash();
    let pair = fx.pair();
    pair.use_main(true).unwrap();
    assert!(points_to(&fx.mine(".plyloft-own/skills"), &fx.primary("skills")), "the link itself is set aside");
    assert!(is_real_dir(&fx.mine("skills")), "a real folder of the account's own");
    assert!(points_to(&fx.mine("skills/s1"), &fx.primary("skills/s1")), "with one link per skill");
    assert_eq!(fx.main_hash(), main_hash, "the primary is untouched");
    pair.use_main(false).unwrap();
    assert!(points_to(&fx.mine("skills"), &fx.primary("skills")), "the person's link comes back");
    assert_eq!(fx.main_hash(), main_hash);
}

#[test]
fn a_real_skills_folder_inside_the_primary_is_refused() {
    let fx = Fx::new();
    primary_things(&fx);
    // An account folder whose real `skills/` lies inside the primary.
    let inner = fx.primary("projects/inner-account");
    fs::create_dir_all(inner.join("skills")).unwrap();
    let other = SharePair::new(&fx.main, &inner, &fx.journal);
    let before = fx.all();
    assert!(matches!(other.use_main(true), Err(ShareError::LinkedElsewhere(_))));
    assert_eq!(fx.all(), before);
}

#[test]
fn an_own_item_moved_out_of_the_way_survives_a_later_edited_copy() {
    let fx = Fx::new();
    write(&fx.mine("agents/x.md"), "my own x");
    let pair = fx.pair();
    pair.use_main(true).unwrap();
    // Made while on, where the account's own x.md comes back.
    write(&fx.mine("agents/x.md"), "made meanwhile");
    pair.off_inner(true).unwrap();
    assert_eq!(read(&fx.mine("agents/x.md")), "my own x");
    assert_eq!(fx.in_the_way(), vec!["made meanwhile".to_string()]);
    // Later the primary has an x.md; its copy is edited and set aside.
    write(&fx.primary("agents/x.md"), "main's x");
    pair.use_main(true).unwrap();
    write(&fx.mine("agents/x.md"), "edited copy");
    assert!(pair.before_session().is_empty());
    assert_eq!(fx.edited(), vec!["edited copy".to_string()]);
    assert_eq!(fx.in_the_way(), vec!["made meanwhile".to_string()], "never pruned");
}

#[test]
fn turning_off_at_launch_sets_aside_what_is_in_the_way() {
    let mut tested = false;
    let mut n = 0;
    loop {
        let fx = Fx::new();
        primary_things(&fx);
        own_things(&fx);
        fx.pair().use_main(true).unwrap();
        test_hooks::arm(n, true);
        let _ = fx.pair().use_main(false);
        let fired = test_hooks::fired();
        test_hooks::disarm();
        if !fired {
            break;
        }
        n += 1;
        // Only a quit that left `mine` set aside can clash on its way back.
        if !exists_here(&fx.mine(".plyloft-own/skills/mine")) || exists_here(&fx.mine("skills/mine")) {
            continue;
        }
        write(&fx.mine("skills/mine/SKILL.md"), "made meanwhile");
        assert_eq!(fx.recover(), Ok(vec![Recovered::Detached { account: fx.account.clone() }]), "never stuck");
        assert_eq!(read(&fx.mine("skills/mine/SKILL.md")), "my skill", "the set-aside one is back");
        assert!(fx.in_the_way().contains(&"made meanwhile".to_string()), "the one in the way is kept");
        tested = true;
    }
    assert!(tested, "a quit before the skills came back was tried");
}

#[test]
fn after_a_damaged_journal_names_both_folders_hold_are_reported_and_left() {
    let fx = Fx::new();
    write(&fx.primary("projects/-k5/x.jsonl"), "the primary's x");
    write(&fx.primary("projects/-k5/memory/MEMORY.md"), "m");
    write(&fx.mine("projects/-k5/x.jsonl"), "my x");
    write(&fx.mine("projects/-k5/memory/MEMORY.md"), "my m");
    write(&fx.journal, "{ damaged");
    let before = fx.all_but_journal();
    let recovered = fx.recover().unwrap();
    assert!(
        recovered.contains(&Recovered::Overlap { at: fx.mine("projects/-k5"), names: vec!["x.jsonl".to_string()] }),
        "{recovered:?}"
    );
    assert_eq!(fx.all_but_journal(), before, "nothing changed there");
}

#[test]
fn settings_are_written_over_at_each_start_without_a_set_aside() {
    let fx = Fx::new();
    primary_things(&fx);
    let pair = fx.pair();
    pair.use_main(true).unwrap();
    write(&fx.mine("settings.json"), r#"{"changedOnTheSecondary":true}"#);
    assert!(pair.before_session().is_empty());
    assert_eq!(read(&fx.mine("settings.json")), r#"{"cleanupPeriodDays":45}"#, "lasts until the next start (S34)");
    assert!(fx.edited().is_empty());
}

#[test]
fn only_the_newest_set_aside_of_a_file_is_kept() {
    let fx = Fx::new();
    primary_things(&fx);
    let pair = fx.pair();
    pair.use_main(true).unwrap();
    write(&fx.mine("agents/a.md"), "first edit");
    assert!(pair.before_session().is_empty());
    write(&fx.mine("agents/a.md"), "second edit");
    assert!(pair.before_session().is_empty());
    assert_eq!(fx.edited(), vec!["second edit".to_string()]);
}

#[test]
fn a_repair_removes_only_what_plyloft_recorded() {
    let fx = Fx::new();
    primary_things(&fx);
    own_things(&fx);
    // A quit after the first set-aside, before the record says on.
    test_hooks::arm(1, true);
    assert!(fx.pair().use_main(true).is_err());
    test_hooks::disarm();
    // Things the person made that look like Plyloft's.
    platform::link(&fx.primary("skills/s1"), &fx.mine("skills/manual")).unwrap();
    write(&fx.mine("agents/a.md"), "agent a");
    write(&fx.journal, "{ damaged");
    let recovered = fx.recover().unwrap();
    assert!(recovered.contains(&Recovered::Repaired { account: fx.account.clone() }), "{recovered:?}");
    assert!(
        recovered.contains(&Recovered::Unrecorded {
            account: fx.account.clone(),
            paths: vec![fx.mine("skills/manual"), fx.mine("agents/a.md")],
        }),
        "{recovered:?}"
    );
    assert!(is_link(&fx.mine("skills/manual")), "left where it is");
    assert_eq!(read(&fx.mine("agents/a.md")), "agent a", "left where it is");
    assert_eq!(read(&fx.mine("skills/mine/SKILL.md")), "my skill", "the set-aside one is back");
}

// ── 1.180.1: one conversation alone ───────────────────────────────────

const ID: &str = "conv-a1";
const PLAN: &str = "plans/brave-fox-of-conv-a1.md";

/// The conversation `ID` in the primary's folder: its transcript, its own
/// folder, its file history and its plan; and a plan of another one.
fn conversation_in_main(fx: &Fx) {
    write(&fx.primary("projects/-k1/conv-a1.jsonl"), "line 1\n");
    write(&fx.primary("projects/-k1/conv-a1/subagents/s.jsonl"), "sub");
    write(&fx.primary("file-history/conv-a1/f@v1"), "v1");
    write(&fx.primary(PLAN), "the plan");
    write(&fx.primary("plans/other-plan.md"), "not this one");
}

/// A secondary busy in the project: its own conversation, memory and plan.
fn busy_secondary(fx: &Fx) {
    write(&fx.mine("projects/-k1/own.jsonl"), "its own");
    write(&fx.mine("projects/-k1/memory/MEMORY.md"), "its own memory");
    write(&fx.mine("plans/its-plan.md"), "its own plan");
}

fn alone_names(fx: &Fx) -> usize {
    fx.pair().read_state().unwrap().alone_entries().count()
}

fn record_version(fx: &Fx) -> u64 {
    let v: serde_json::Value = serde_json::from_slice(&fs::read(fx.mine(STATE_FILE)).unwrap()).unwrap();
    v["version"].as_u64().unwrap()
}

#[test]
fn d1_a_busy_secondary_reaches_one_conversation_by_names_of_its_own() {
    let fx = Fx::new();
    conversation_in_main(&fx);
    busy_secondary(&fx);
    let main_before = fx.main_view();
    fx.pair().link_alone(&keys(&["-k1"]), ID).unwrap();
    // Claude on the secondary finds it, and everything that goes with it.
    let found = crate::claude_session::find_transcript(&fx.account, ID).expect("reached from the secondary");
    assert_eq!(read(&found), "line 1\n");
    assert!(reaches(&fx.mine("projects/-k1/conv-a1.jsonl"), &fx.primary("projects/-k1/conv-a1.jsonl")));
    assert!(points_to(&fx.mine("projects/-k1/conv-a1"), &fx.primary("projects/-k1/conv-a1")));
    assert!(points_to(&fx.mine("file-history/conv-a1"), &fx.primary("file-history/conv-a1")));
    assert!(reaches(&fx.mine(PLAN), &fx.primary(PLAN)));
    assert_eq!(read(&fx.mine("projects/-k1/conv-a1/subagents/s.jsonl")), "sub");
    assert!(!exists_here(&fx.mine("plans/other-plan.md")), "another conversation's plan isn't reached");
    // Its own stays its own: its folder for the project isn't moved.
    assert_eq!(fx.pair().project_state("-k1"), KeyState::Own);
    assert_eq!(read(&fx.mine("projects/-k1/memory/MEMORY.md")), "its own memory");
    assert_eq!(read(&fx.mine("projects/-k1/own.jsonl")), "its own");
    assert_eq!(read(&fx.mine("plans/its-plan.md")), "its own plan");
    assert!(!fx.pair().conversation_side_linked());
    // The primary: not a thing changed (its folders were there already).
    assert_eq!(fx.main_view(), main_before);
    // Claude appending through the secondary's name writes the primary's file.
    fs::OpenOptions::new()
        .append(true)
        .open(fx.mine("projects/-k1/conv-a1.jsonl"))
        .unwrap()
        .write_all(b"line 2\n")
        .unwrap();
    assert_eq!(read(&fx.primary("projects/-k1/conv-a1.jsonl")), "line 1\nline 2\n");
    // Recorded, as a version-2 record (1.180.0 leaves it as a newer one's).
    assert_eq!(alone_names(&fx), 4);
    assert_eq!(record_version(&fx), 2);
    assert!(!fx.journal.exists(), "no journal: the record is written before the names");
}

#[test]
fn d1_makes_the_primarys_empty_folders_only_when_absent() {
    let fx = Fx::new();
    write(&fx.primary("projects/-k1/conv-a1.jsonl"), "line 1\n");
    fx.pair().link_alone(&keys(&["-k1"]), ID).unwrap();
    assert!(fx.primary("projects/-k1/conv-a1").is_dir());
    assert!(fx.primary("file-history/conv-a1").is_dir());
    assert!(points_to(&fx.mine("file-history/conv-a1"), &fx.primary("file-history/conv-a1")));
}

#[test]
fn d1_the_names_are_recorded_before_they_are_made() {
    let fx = Fx::new();
    conversation_in_main(&fx);
    busy_secondary(&fx);
    // A quit at the first step after the record (0 is the record's write).
    test_hooks::arm(1, true);
    assert!(fx.pair().link_alone(&keys(&["-k1"]), ID).is_err());
    test_hooks::disarm();
    assert_eq!(alone_names(&fx), 4, "recorded");
    assert!(!exists_here(&fx.mine("projects/-k1/conv-a1")), "none made yet");
    assert!(!exists_here(&fx.mine("projects/-k1/conv-a1.jsonl")));
    // The launch pass lets go of the names that aren't there.
    let main_before = fx.main_view();
    let recovered = fx.recover().unwrap();
    assert_eq!(recovered, vec![Recovered::NamesDropped { account: fx.account.clone(), count: 4 }]);
    assert_eq!(alone_names(&fx), 0);
    assert_eq!(fx.main_view(), main_before);
}

#[test]
fn d1_a_failure_part_way_removes_the_names_made_and_their_record() {
    let mut n = 1;
    loop {
        let fx = Fx::new();
        conversation_in_main(&fx);
        busy_secondary(&fx);
        let main_before = fx.main_view();
        let account_before = fx.account_view();
        test_hooks::arm(n, false);
        let result = fx.pair().link_alone(&keys(&["-k1"]), ID);
        let fired = test_hooks::fired();
        test_hooks::disarm();
        if !fired {
            assert_eq!(result, Ok(()));
            break;
        }
        assert!(matches!(result, Err(ShareError::Failed(_))), "step {n}: {result:?}");
        assert_eq!(alone_names(&fx), 0, "step {n}");
        let account_now: Vec<String> = fx.account_view().into_iter().filter(|l| !l.contains(STATE_FILE)).collect();
        let account_then: Vec<String> = account_before.into_iter().filter(|l| !l.contains(STATE_FILE)).collect();
        // Folders made for the names (`file-history/`) may stay, empty.
        let made_folders = |l: &String| l.ends_with("file-history/");
        assert_eq!(
            account_now.iter().filter(|l| !made_folders(l)).collect::<Vec<_>>(),
            account_then.iter().filter(|l| !made_folders(l)).collect::<Vec<_>>(),
            "step {n}"
        );
        assert_eq!(fx.main_view(), main_before, "step {n}");
        n += 1;
    }
    assert!(n > 3, "every step was tried ({n})");
}

#[test]
fn d1_a_name_already_taken_refuses_it_all_and_leaves_nothing() {
    let fx = Fx::new();
    conversation_in_main(&fx);
    busy_secondary(&fx);
    // The secondary has a file history of its own for this conversation.
    write(&fx.mine("file-history/conv-a1/f@v0"), "its own");
    let before = fx.all();
    assert_eq!(
        fx.pair().link_alone(&keys(&["-k1"]), ID),
        Err(ShareError::Clash(fx.mine("file-history/conv-a1")))
    );
    assert_eq!(fx.all(), before, "nothing made, nothing recorded");
}

#[test]
fn d1_a_press_again_is_harmless() {
    let fx = Fx::new();
    conversation_in_main(&fx);
    busy_secondary(&fx);
    fx.pair().link_alone(&keys(&["-k1"]), ID).unwrap();
    let all = fx.all();
    fx.pair().link_alone(&keys(&["-k1"]), ID).unwrap();
    assert_eq!(fx.all(), all);
    assert_eq!(alone_names(&fx), 4);
}

/// 1.180.1 review: a name recorded toward a target since gone (another key
/// of the primary's) is replaced by the new one, not kept beside it, so the
/// record says what the name reaches and a later whole-folder share goes
/// through.
#[test]
fn d1_a_name_recorded_toward_another_target_is_replaced_in_the_record() {
    let fx = Fx::new();
    conversation_in_main(&fx);
    busy_secondary(&fx);
    let rel = "projects/-k1/conv-a1.jsonl";
    let old = AloneEntry { rel: rel.into(), target: "projects/-old/conv-a1.jsonl".into(), kind: EntryKind::File };
    let state = State {
        conversations: vec![Alone { key: "-old".into(), id: ID.into(), entries: vec![old] }],
        ..State::default()
    };
    fx.pair().write_state(&state).unwrap();
    fx.pair().link_alone(&keys(&["-k1"]), ID).unwrap();
    let state = fx.pair().read_state().unwrap();
    let at_rel: Vec<&AloneEntry> = state.alone_entries().filter(|e| e.rel == rel).collect();
    assert_eq!(at_rel.len(), 1, "one record for one name");
    assert_eq!(at_rel[0].target, rel);
    assert!(state.conversations.iter().all(|c| c.key != "-old"), "the old conversation's record went with its only name");
    assert_eq!(alone_names(&fx), 4);
    // The whole-folder share takes the names back and doesn't clash.
    assert_eq!(fx.pair().link_when(&keys(&["-k1"]), || true), Ok(true));
    assert_eq!(fx.pair().project_state("-k1"), KeyState::Linked);
    assert_eq!(alone_names(&fx), 0);
}

#[test]
fn d1_only_the_side_that_isnt_linked_gets_names() {
    let fx = Fx::new();
    conversation_in_main(&fx);
    // The project's folder is linked already; plans and file history aren't.
    fx.pair().link_projects(&keys(&["-k1"])).unwrap();
    write(&fx.mine("plans/its-plan.md"), "its own plan");
    fx.pair().link_alone(&keys(&["-k1"]), ID).unwrap();
    assert_eq!(alone_names(&fx), 2, "file history and the plan only");
    assert!(crate::claude_session::find_transcript(&fx.account, ID).is_some());
}

#[test]
fn the_launch_pass_drops_a_name_that_is_no_longer_plyloft_s_and_never_touches_it() {
    let fx = Fx::new();
    conversation_in_main(&fx);
    busy_secondary(&fx);
    fx.pair().link_alone(&keys(&["-k1"]), ID).unwrap();
    // Something else at the plan's name now (Claude wrote it anew).
    remove_name(&fx.mine(PLAN)).unwrap();
    write(&fx.mine(PLAN), "written on the secondary");
    let main_before = fx.main_view();
    let recovered = fx.recover().unwrap();
    assert_eq!(recovered, vec![Recovered::NamesDropped { account: fx.account.clone(), count: 1 }]);
    assert_eq!(read(&fx.mine(PLAN)), "written on the secondary", "never touched");
    assert_eq!(read(&fx.primary(PLAN)), "the plan");
    assert_eq!(alone_names(&fx), 3, "the others are still Plyloft's");
    assert_eq!(fx.main_view(), main_before);
    // Nothing more the next time.
    assert_eq!(fx.recover(), Ok(Vec::new()));
}

#[test]
fn d2_a_busy_secondary_brings_one_conversation_home_and_leaves_the_rest() {
    let fx = Fx::new();
    write(&fx.mine("projects/-k1/conv-a1.jsonl"), "mine 1\n");
    write(&fx.mine("projects/-k1/conv-a1/subagents/s.jsonl"), "sub");
    write(&fx.mine("file-history/conv-a1/f@v1"), "v1");
    write(&fx.mine(PLAN), "the plan");
    write(&fx.mine("projects/-k1/other.jsonl"), "another session's");
    write(&fx.mine("projects/-k1/memory/MEMORY.md"), "its own memory");
    write(&fx.mine("plans/other-plan.md"), "another plan");
    write(&fx.mine("file-history/other/f@v1"), "another history");
    write(&fx.primary("projects/-k1/main.jsonl"), "main's");
    let main_before = fx.main_view();
    fx.pair().bring_home(&keys(&["-k1"]), ID).unwrap();
    assert_eq!(read(&fx.primary("projects/-k1/conv-a1.jsonl")), "mine 1\n");
    assert_eq!(read(&fx.primary("projects/-k1/conv-a1/subagents/s.jsonl")), "sub");
    assert_eq!(read(&fx.primary("file-history/conv-a1/f@v1")), "v1");
    assert_eq!(read(&fx.primary(PLAN)), "the plan");
    for gone in ["projects/-k1/conv-a1.jsonl", "projects/-k1/conv-a1", "file-history/conv-a1", PLAN] {
        assert!(!exists_here(&fx.mine(gone)), "{gone} moved");
    }
    // The rest of the secondary is as it was.
    assert_eq!(read(&fx.mine("projects/-k1/other.jsonl")), "another session's");
    assert_eq!(read(&fx.mine("projects/-k1/memory/MEMORY.md")), "its own memory");
    assert_eq!(read(&fx.mine("plans/other-plan.md")), "another plan");
    assert_eq!(read(&fx.mine("file-history/other/f@v1")), "another history");
    assert_eq!(fx.pair().project_state("-k1"), KeyState::Own);
    nothing_left(&main_before, &fx.main_view(), "D2");
    assert!(!fx.journal.exists());
    // The primary reaches it now.
    assert!(crate::claude_session::find_transcript(&fx.main, ID).is_some());
    assert!(crate::claude_session::find_transcript(&fx.account, ID).is_none());
}

#[test]
fn d2_a_name_the_primary_also_has_refuses_it_all_and_changes_nothing() {
    let fx = Fx::new();
    write(&fx.mine("projects/-k1/conv-a1.jsonl"), "mine 1\n");
    write(&fx.mine("file-history/conv-a1/f@v1"), "v1");
    write(&fx.mine(PLAN), "my plan");
    write(&fx.primary(PLAN), "main's plan");
    let before = fx.all();
    assert_eq!(fx.pair().bring_home(&keys(&["-k1"]), ID), Err(ShareError::Clash(fx.primary(PLAN))));
    assert_eq!(fx.all(), before);
}

fn conversation_in_secondary(fx: &Fx) {
    write(&fx.mine("projects/-k1/conv-a1.jsonl"), "mine 1\n");
    write(&fx.mine("projects/-k1/conv-a1/subagents/s.jsonl"), "sub");
    write(&fx.mine("file-history/conv-a1/f@v1"), "v1");
    write(&fx.mine(PLAN), "the plan");
}

#[test]
fn d2_a_failure_before_anything_reached_the_primary_changes_nothing() {
    let fx = Fx::new();
    conversation_in_secondary(&fx);
    let before = fx.all();
    test_hooks::arm(0, false);
    let result = fx.pair().bring_home(&keys(&["-k1"]), ID);
    test_hooks::disarm();
    assert!(matches!(result, Err(ShareError::Failed(_))), "{result:?}");
    assert_eq!(fx.all(), before);
}

#[test]
fn d2_a_quit_after_the_first_rename_is_finished_at_launch() {
    let fx = Fx::new();
    conversation_in_secondary(&fx);
    // 0: the conversation's own folder is renamed; 1: a quit.
    test_hooks::arm(1, true);
    assert!(fx.pair().bring_home(&keys(&["-k1"]), ID).is_err());
    test_hooks::disarm();
    assert!(fx.primary("projects/-k1/conv-a1").is_dir(), "one item in the primary");
    assert!(exists_here(&fx.mine("projects/-k1/conv-a1.jsonl")), "the transcript last: still here");
    assert!(has_pending(&fx.journal, &fx.account), "Remove waits");
    let journal: serde_json::Value = serde_json::from_slice(&fs::read(&fx.journal).unwrap()).unwrap();
    assert_eq!(journal["version"], 2, "1.180.0 leaves it as a newer Plyloft's");
    assert_eq!(journal["steps"][0]["op"], "bringHome");
    assert_eq!(fx.pair().bring_home(&keys(&["-k1"]), ID), Err(ShareError::Pending));
    let main_before = fx.main_view();
    let recovered = fx.recover().unwrap();
    assert_eq!(recovered, vec![Recovered::BroughtHome { account: fx.account.clone(), finished: true }]);
    nothing_left(&main_before, &fx.main_view(), "after the launch");
    assert_eq!(read(&fx.primary("projects/-k1/conv-a1.jsonl")), "mine 1\n");
    assert_eq!(read(&fx.primary(PLAN)), "the plan");
    assert!(!exists_here(&fx.mine("projects/-k1/conv-a1.jsonl")));
    assert!(!fx.journal.exists());
}

/// 1.180.1 review: a journaled bring-home whose secondary folder became a
/// link into the primary before the launch pass: its moves would reach the
/// primary's own items through that link. Nothing of the primary's is
/// touched, and the step stays for a later launch.
#[test]
fn d2_a_recovery_never_moves_through_a_folder_that_became_a_link_into_the_primary() {
    let fx = Fx::new();
    // Part of it had reached the primary (its file history)…
    write(&fx.primary("file-history/conv-a1/f@v1"), "v1");
    fs::create_dir_all(fx.mine("file-history")).unwrap();
    // …and the transcript at the primary's name is the primary's.
    write(&fx.primary("projects/-k1/conv-a1.jsonl"), "main's line\n");
    fs::create_dir_all(fx.mine(PROJECTS)).unwrap();
    platform::link(&fx.primary("projects/-k1"), &fx.mine("projects/-k1")).unwrap();
    let step = Step::BringHome {
        account: fx.account.clone(),
        key: Some("-k1".into()),
        id: ID.into(),
        moves: vec![
            Move { from: fx.mine("file-history/conv-a1"), to: fx.primary("file-history/conv-a1"), aside: false },
            Move { from: fx.mine("projects/-k1/conv-a1.jsonl"), to: fx.primary("projects/-k1/conv-a1.jsonl"), aside: false },
        ],
        unlinks: Vec::new(),
    };
    fs::create_dir_all(fx.journal.parent().unwrap()).unwrap();
    write_journal(&fx.journal, &[step]).unwrap();
    let main_before = fx.main_view();
    let result = fx.recover();
    assert!(matches!(result, Err(ShareError::LeftForLaunch(_))), "{result:?}");
    assert_eq!(fx.main_view(), main_before, "the primary is as it was");
    assert_eq!(read(&fx.primary("projects/-k1/conv-a1.jsonl")), "main's line\n");
    assert!(!exists_here(&fx.mine(".plyloft-own")), "nothing set aside out of the primary");
    assert!(has_pending(&fx.journal, &fx.account), "kept for a later launch");
    // The same at the next launch.
    assert!(fx.recover().is_err());
    assert_eq!(fx.main_view(), main_before);
    // A move whose two ends are one place is never run either.
    let same = Move { from: fx.primary("plans/x.md"), to: fx.primary("plans/x.md"), aside: false };
    assert!(!own_move(&fx.main, &same));
}

#[test]
fn d2_a_quit_before_the_first_rename_is_dropped_at_launch() {
    let fx = Fx::new();
    conversation_in_secondary(&fx);
    let before = fx.all_but_journal();
    test_hooks::arm(0, true);
    assert!(fx.pair().bring_home(&keys(&["-k1"]), ID).is_err());
    test_hooks::disarm();
    let recovered = fx.recover().unwrap();
    assert_eq!(recovered, vec![Recovered::BroughtHome { account: fx.account.clone(), finished: false }]);
    assert_eq!(fx.all_but_journal(), before, "nothing had moved");
    assert!(!fx.journal.exists());
}

#[test]
fn d2_over_d1_removes_the_names_and_renames_nothing() {
    let fx = Fx::new();
    conversation_in_main(&fx);
    busy_secondary(&fx);
    fx.pair().link_alone(&keys(&["-k1"]), ID).unwrap();
    let main_before = fx.main_view();
    fx.pair().bring_home(&keys(&["-k1"]), ID).unwrap();
    assert_eq!(fx.main_view(), main_before, "the primary is as it was");
    for gone in ["projects/-k1/conv-a1.jsonl", "projects/-k1/conv-a1", "file-history/conv-a1", PLAN] {
        assert!(!exists_here(&fx.mine(gone)), "{gone}: the name went");
    }
    assert_eq!(read(&fx.mine("projects/-k1/own.jsonl")), "its own");
    assert_eq!(alone_names(&fx), 0, "the record let go of them");
    assert!(!fx.journal.exists());
}

#[test]
fn convergence_takes_the_names_back_and_the_whole_folder_share_goes_through() {
    let fx = Fx::new();
    conversation_in_main(&fx);
    busy_secondary(&fx);
    fx.pair().link_alone(&keys(&["-k1"]), ID).unwrap();
    // The other sessions closed: the whole folders, at a press or ahead of a
    // session.
    assert_eq!(fx.pair().link_when(&keys(&["-k1"]), || true), Ok(true));
    assert_eq!(fx.pair().project_state("-k1"), KeyState::Linked);
    assert!(fx.pair().conversation_side_linked());
    assert_eq!(read(&fx.primary("projects/-k1/conv-a1.jsonl")), "line 1\n", "the primary's own, untouched");
    assert_eq!(read(&fx.primary("projects/-k1/own.jsonl")), "its own", "its own conversations moved in");
    assert_eq!(read(&fx.primary("plans/its-plan.md")), "its own plan");
    assert_eq!(read(&fx.primary(PLAN)), "the plan");
    assert_eq!(alone_names(&fx), 0);
    assert!(crate::claude_session::find_transcript(&fx.account, ID).is_some());
}

#[test]
fn a_projects_folder_holding_only_plyloft_s_names_and_memory_needs_no_safety_copy() {
    let fx = Fx::new();
    conversation_in_main(&fx);
    write(&fx.mine("projects/-k1/memory/MEMORY.md"), "its own memory");
    fx.pair().link_alone(&keys(&["-k1"]), ID).unwrap();
    assert!(!fx.pair().project_holds_own(&keys(&["-k1"])));
    write(&fx.mine("projects/-k1/own.jsonl"), "its own");
    assert!(fx.pair().project_holds_own(&keys(&["-k1"])));
}

#[test]
fn a_changed_name_is_never_removed_and_the_whole_folder_share_refuses_on_it() {
    let fx = Fx::new();
    conversation_in_main(&fx);
    busy_secondary(&fx);
    fx.pair().link_alone(&keys(&["-k1"]), ID).unwrap();
    remove_name(&fx.mine(PLAN)).unwrap();
    write(&fx.mine(PLAN), "written on the secondary");
    let main_before = fx.main_view();
    assert_eq!(fx.pair().link_conversation_side(), Err(ShareError::Clash(fx.primary(PLAN))));
    assert_eq!(read(&fx.mine(PLAN)), "written on the secondary", "never removed");
    assert!(points_to(&fx.mine("file-history/conv-a1"), &fx.primary("file-history/conv-a1")), "the others stay too");
    assert_eq!(fx.main_view(), main_before);
}

#[test]
fn a_whole_folder_share_that_fails_makes_the_names_again() {
    let fx = Fx::new();
    conversation_in_main(&fx);
    busy_secondary(&fx);
    fx.pair().link_alone(&keys(&["-k1"]), ID).unwrap();
    let account_before = fx.account_view();
    // 0: the conversation's folder link removed; 1: its transcript's name;
    // 2: the share's first step, which fails.
    test_hooks::arm(2, false);
    let result = fx.pair().link_projects(&keys(&["-k1"]));
    assert!(test_hooks::fired());
    test_hooks::disarm();
    assert!(matches!(result, Err(ShareError::Failed(_))), "{result:?}");
    assert_eq!(fx.account_view(), account_before, "the names are back");
    assert_eq!(alone_names(&fx), 4);
}

#[test]
fn a_record_from_before_1_180_1_still_reads_and_keeps_what_it_had() {
    let fx = Fx::new();
    conversation_in_main(&fx);
    write(&fx.primary("settings.json"), "{}");
    let old = r#"{"version":1,"on":true,"copies":[{"path":"settings.json","sha256":"44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a"}],"links":[],"madeDirs":[]}"#;
    write(&fx.mine(STATE_FILE), old);
    let state = fx.pair().read_state().unwrap();
    assert!(state.on);
    assert!(state.conversations.is_empty(), "no names: none");
    assert_eq!(state.copies.len(), 1);
    fx.pair().link_alone(&keys(&["-k1"]), ID).unwrap();
    let state = fx.pair().read_state().unwrap();
    assert!(state.on && state.copies.len() == 1, "what it had stays");
    assert_eq!(record_version(&fx), 2);
    // A record with no names is still written as 1.
    let fx = Fx::new();
    fx.pair().write_state(&State { on: true, ..State::default() }).unwrap();
    assert_eq!(record_version(&fx), 1);
}

#[test]
fn a_record_entry_naming_another_conversation_or_place_is_never_followed() {
    let state: State = serde_json::from_str(
        r#"{"version":2,"conversations":[{"key":"-k1","id":"conv-a1","entries":[
            {"rel":"projects/-k1/conv-a1.jsonl","target":"projects/-k1/conv-a1.jsonl","kind":"file"},
            {"rel":"projects/-k1/other.jsonl","target":"projects/-k1/other.jsonl","kind":"file"},
            {"rel":"settings.json","target":"settings.json","kind":"file"},
            {"rel":"plans/../../x-of-conv-a1.md","target":"plans/x-of-conv-a1.md","kind":"file"},
            {"rel":"file-history/conv-a1","target":"plans/conv-a1","kind":"folder"}
        ]}]}"#,
    )
    .unwrap();
    let state = state.sanitized();
    let rels: Vec<&str> = state.alone_entries().map(|e| e.rel.as_str()).collect();
    assert_eq!(rels, ["projects/-k1/conv-a1.jsonl"]);
}

#[test]
fn turning_the_primarys_things_off_keeps_the_names_recorded() {
    let fx = Fx::new();
    conversation_in_main(&fx);
    primary_things(&fx);
    fx.pair().link_alone(&keys(&["-k1"]), ID).unwrap();
    fx.pair().use_main(true).unwrap();
    fx.pair().use_main(false).unwrap();
    assert_eq!(alone_names(&fx), 4, "the record stays for them");
    assert!(!fx.pair().read_state().unwrap().on);
}

#[test]
fn an_older_journal_still_recovers() {
    let fx = Fx::new();
    conversations(&fx);
    test_hooks::arm(AFTER_FIRST_MOVE_IN, true);
    assert!(fx.pair().link_projects(&keys(&ALL_KEYS)).is_err());
    test_hooks::disarm();
    let journal: serde_json::Value = serde_json::from_slice(&fs::read(&fx.journal).unwrap()).unwrap();
    assert_eq!(journal["version"], 1, "a journal without a bring-home is still written as 1.180.0 reads it");
    // As 1.180.0 wrote it.
    let text = fs::read_to_string(&fx.journal).unwrap();
    assert!(!text.contains("bringHome"));
    let recovered = fx.recover().unwrap();
    assert_eq!(recovered[0], Recovered::Finished { at: fx.mine("projects/-k1") });
    assert!(!fx.journal.exists());
}

#[test]
fn removing_an_account_with_per_conversation_names_leaves_the_primary_whole() {
    let fx = Fx::new();
    conversation_in_main(&fx);
    busy_secondary(&fx);
    fx.pair().link_alone(&keys(&["-k1"]), ID).unwrap();
    let main_before = fx.main_view();
    crate::ai_accounts::remove_folder_in(&fx.config, "a1b2c3d4").unwrap();
    assert!(!fx.account.exists());
    assert_eq!(fx.main_view(), main_before, "nothing of the primary's went with it");
    assert_eq!(read(&fx.primary("projects/-k1/conv-a1.jsonl")), "line 1\n");
}

#[cfg(target_os = "macos")]
#[test]
fn a_rename_never_replaces_what_is_there() {
    let tmp = tempfile::tempdir().unwrap();
    let (a, b) = (tmp.path().join("a"), tmp.path().join("b"));
    write(&a, "a");
    write(&b, "b");
    let error = platform::rename_no_replace(&a, &b).unwrap_err();
    assert_eq!(error.kind(), io::ErrorKind::AlreadyExists);
    assert_eq!(read(&b), "b");
    platform::rename_no_replace(&a, &tmp.path().join("c")).unwrap();
    assert_eq!(read(&tmp.path().join("c")), "a");
}
