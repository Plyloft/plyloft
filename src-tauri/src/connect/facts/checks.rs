use super::super::tests::fixture;
use super::*;
use crate::coordination::{SpawnIntent, SpawnProject};

const LONG: Duration = Duration::from_secs(30);
fn until() -> Instant {
    Instant::now() + LONG
}
fn run(repo: &Path, args: &[&str]) {
    let done = crate::platform::git_command()
        .args(["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"])
        .args(args)
        .current_dir(repo)
        .output()
        .unwrap();
    assert!(done.status.success(), "{args:?}: {}", String::from_utf8_lossy(&done.stderr));
}
fn repo() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    run(dir.path(), &["init", "-q", "-b", "main"]);
    std::fs::write(dir.path().join("a file.txt"), "one").unwrap();
    std::fs::write(dir.path().join("b.txt"), "one").unwrap();
    std::fs::write(dir.path().join(".gitignore"), "ignored\n").unwrap();
    run(dir.path(), &["add", "."]);
    run(dir.path(), &["commit", "-qm", "first"]);
    dir
}

#[test]
fn a_folder_is_compared_with_what_it_was_when_the_task_arrived() {
    let dir = repo();
    let at = dir.path();
    let write = |name: &str, text: &str| std::fs::write(at.join(name), text).unwrap();
    // Somebody's edits from before the task.
    write("b.txt", "edited before");
    let start = read(at, until());
    let since = || compare(&start, &read(at, until()), until());
    assert_eq!(since(), (Change::None, Some(0)));
    write("ignored", "x");
    assert_eq!(since(), (Change::None, Some(0)));
    // Staging it changes no file.
    run(at, &["add", "b.txt"]);
    assert_eq!(since(), (Change::None, Some(0)));
    // The same file edited again, at the same length.
    write("b.txt", "edited BEFORE");
    assert_eq!(since(), (Change::Seen, Some(1)));
    write("a file.txt", "two");
    std::fs::create_dir(at.join("new folder")).unwrap();
    write("new folder/è.txt", "x");
    write("new folder/c.txt", "x");
    assert_eq!(since(), (Change::Seen, Some(4)));
    // Committed work is still work, and counted once.
    run(at, &["add", "."]);
    run(at, &["commit", "-qm", "work"]);
    assert_eq!(since(), (Change::Seen, Some(4)));
    // From a folder inside, it is the same place.
    assert_eq!(compare(&start, &read(&at.join("new folder"), until()), until()).0, Change::Seen);
}

#[test]
fn an_empty_commit_is_seen_and_another_branch_is_not_counted() {
    let dir = repo();
    let at = dir.path();
    let start = read(at, until());
    run(at, &["checkout", "-q", "-b", "side"]);
    assert_eq!(compare(&start, &read(at, until()), until()), (Change::None, Some(0)));
    run(at, &["commit", "-q", "--allow-empty", "-m", "empty"]);
    assert_eq!(compare(&start, &read(at, until()), until()), (Change::Seen, Some(0)));
    run(at, &["checkout", "-q", "--orphan", "other"]);
    run(at, &["commit", "-qm", "unrelated"]);
    assert_eq!(compare(&start, &read(at, until()), until()), (Change::Seen, None));
}

#[test]
fn what_cannot_be_read_is_not_known() {
    let plain = tempfile::tempdir().unwrap();
    assert_eq!(read(plain.path(), until()), Reading::NoGit);
    assert_eq!(read(&plain.path().join("gone"), until()), Reading::Unknown);
    let dir = repo();
    let good = read(dir.path(), until());
    // No time left.
    assert_eq!(read(dir.path(), Instant::now()), Reading::Unknown);
    assert_eq!(compare(&good, &Reading::Unknown, until()), (Change::Unknown, None));
    assert_eq!(compare(&Reading::NoGit, &Reading::NoGit, until()), (Change::Unknown, None));
    // A repository git can't read is not "no git here".
    std::fs::write(dir.path().join(".git/HEAD"), "broken").unwrap();
    assert_eq!(read(dir.path(), until()), Reading::Unknown);
    // A line this doesn't know, and an answer with no head.
    assert!(parse("/r".into(), b"# branch.oid (initial)\0# branch.head main\0").unwrap().commit.is_none());
    assert!(parse("/r".into(), b"# branch.oid (initial)\0x what\0").is_none());
    assert!(parse("/r".into(), b"").is_none());
    let many: String = (0..=MAX_FILES).map(|n| format!("? f{n}\0")).collect();
    assert!(parse("/r".into(), format!("# branch.oid (initial)\0{many}").as_bytes()).is_none());
}

/// The four chats of the fixture and a registry that knows their folders.
fn hub(folders: [&Path; 4]) -> (Hub, CoordinationRegistry, tempfile::TempDir) {
    let config = tempfile::tempdir().unwrap();
    let registry = CoordinationRegistry::new(config.path().to_owned()).unwrap();
    let mut room = fixture();
    for (peer, cwd) in room.nodes.iter_mut().zip(folders) {
        peer.cwd = cwd.to_string_lossy().into_owned();
        open(&registry, &peer.pty, cwd);
    }
    room.control(Action::Orchestrate {
        id: "a".into(),
        topic: "Team work".into(),
        links: vec![Member { id: "d".into(), tasks: true }, Member { id: "f".into(), tasks: true }],
    })
    .unwrap();
    let hub = Hub::default();
    hub.0.lock().insert("w".into(), room);
    hub.follow_folders(registry.clone());
    (hub, registry, config)
}
fn open(registry: &CoordinationRegistry, pty: &str, cwd: &Path) {
    use ply_collab::*;
    let session = registry
        .begin(SpawnIntent {
            provider: Provider::Codex,
            execution_kind: ExecutionKind::ProviderTile,
            attendance: Attendance::HumanAttended,
            write_intent: WriteIntent::Unknown,
            enforcement: Enforcement::Advisory,
            project: SpawnProject::Project { workspace_id: "w".into(), cwd: cwd.to_owned() },
            capability: None,
            card_id: None,
            swarm_id: None,
            role_id: None,
            run_id: None,
            retention_class: RetentionClass::Interactive,
            objective: None,
            account: None,
        })
        .unwrap();
    registry.mark_spawned(&session, pty.into(), None).unwrap();
}
/// Hands a task to `to` as the transport does.
fn task(hub: &Hub, to: &str) -> String {
    let key = hub.0.lock().get_mut("w").unwrap().assign("a", vec![to.into()], "Fix it").unwrap()[0].0.clone();
    let start = hub.task_start("w", &key);
    let mut rooms = hub.0.lock();
    let room = rooms.get_mut("w").unwrap();
    let item = room.items.iter_mut().find(|x| x.id == key).unwrap();
    item.start = start;
    Room::task_received(item);
    room.report_task(to, &key, "accepted", "on it", None).unwrap();
    drop(rooms);
    key
}
fn report(hub: &Hub, by: &str, key: &str) -> serde_json::Value {
    let facts = hub.task_end("w", by, key, "completed").unwrap();
    let mut rooms = hub.0.lock();
    let room = rooms.get_mut("w").unwrap();
    room.report_task(by, key, "completed", "All done, tests pass", None).unwrap();
    room.keep_facts(key, facts);
    room.tasks_view("a", &HashMap::new()).unwrap()["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["task"] == *key)
        .unwrap()
        .clone()
}

#[test]
fn a_report_stands_beside_what_was_seen_and_never_becomes_it() {
    let (one, two, three) = (repo(), repo(), repo());
    let (hub, _registry, _config) = hub([one.path(), one.path(), two.path(), three.path()]);
    // Says done, nothing changed.
    let key = task(&hub, "d");
    let live = hub.facts("w", Some("a"));
    assert!(live.chats.is_empty());
    assert_eq!(live.tasks[&key].change, Change::None);
    let told = report(&hub, "d", &key);
    assert_eq!(told["state"], "completed");
    assert_eq!(told["untrustedReport"], "All done, tests pass");
    assert_eq!(told["plyloftFacts"]["changeSinceReceived"], "none");
    assert_eq!(told["plyloftFacts"]["sharedFolder"], false);
    assert_eq!(told["plyloftFacts"]["branch"], "main");
    // The folder's name, never its path.
    let all = hub.0.lock().get_mut("w").unwrap().tasks_view("a", &HashMap::new()).unwrap();
    assert!(all["factsScope"].as_str().unwrap().contains("only AI sessions opened in Plyloft. Never credit"));
    assert!(!told.to_string().contains(&two.path().to_string_lossy().into_owned()));
    // The note the orchestrator receives has them too, apart from the text.
    let rooms = hub.0.lock();
    let note = &rooms["w"].items[0];
    assert_eq!(note.report.as_ref().unwrap().facts.as_ref().unwrap().change, Change::None);
    assert!(!note.text.contains("main"));
    let window = serde_json::to_value(&rooms["w"]).unwrap();
    assert!(window["items"].as_array().unwrap().iter().all(|i| i.get("start").is_none()));
    drop(rooms);
    // Really changed.
    let key = task(&hub, "d");
    std::fs::write(two.path().join("b.txt"), "two").unwrap();
    let told = report(&hub, "d", &key);
    assert_eq!((&told["plyloftFacts"]["changeSinceReceived"], &told["plyloftFacts"]["filesChanged"]), (&"seen".into(), &1.into()));
}

#[test]
fn a_shared_folder_is_said_even_when_the_other_chat_has_gone() {
    let (one, two) = (repo(), repo());
    let (hub, registry, _config) = hub([one.path(), one.path(), two.path(), two.path()]);
    let all = hub.facts("w", None);
    assert_eq!(all.chats["d"].shared.same_as, ["f"]);
    assert_eq!(all.chats["a"].shared.same_as, ["b"]);
    // The team only: `b` is linked to nobody.
    assert!(!all.chats.contains_key("b"));
    let key = task(&hub, "d");
    std::fs::write(two.path().join("b.txt"), "by whom?").unwrap();
    registry.finish_by_pty("pty-f", Some(0)).unwrap();
    hub.0.lock().get_mut("w").unwrap().remove("f");
    // `f` was there while the task ran.
    let told = report(&hub, "d", &key);
    assert_eq!(told["plyloftFacts"]["sharedFolder"], true);
    assert_eq!(told["plyloftFacts"]["changeSinceReceived"], "seen");
    // A session of a card, or of another workspace.
    let copy = repo();
    open(&registry, "elsewhere", copy.path());
    hub.0.lock().get_mut("w").unwrap().nodes[2].cwd = copy.path().to_string_lossy().into_owned();
    open(&registry, "pty-d", copy.path());
    assert_eq!(hub.facts("w", None).chats["d"].shared.others, 1);
}

#[test]
fn sharing_is_not_known_without_a_record_and_only_the_worker_ends_its_task() {
    let one = repo();
    let (hub, _registry, _config) = hub([one.path(); 4]);
    let key = task(&hub, "d");
    assert!(hub.task_end("w", "f", &key, "completed").is_none());
    assert!(hub.task_end("w", "d", &key, "accepted").is_none());
    assert!(hub.task_start("w", &key).is_none()); // already handed over
    hub.0.lock().get_mut("w").unwrap().nodes[2].pty = "unknown".into();
    let facts = hub.task_end("w", "d", &key, "blocked").unwrap();
    assert!(!facts.shared.sharing_known);
    assert!(facts.for_agent()["sharedFolder"].is_null());
    // An idle room answers nothing.
    assert!(hub.facts("elsewhere", None).chats.is_empty());
}

/// Edits from before the task, seen by a reading the window made just then,
/// are not the task's.
#[test]
fn a_reading_from_before_the_task_is_never_compared_with_it() {
    let one = repo();
    let (hub, _registry, _config) = hub([one.path(); 4]);
    assert_eq!(hub.facts("w", None).chats["d"].changed, Some(0));
    std::fs::write(one.path().join("b.txt"), "edited before").unwrap();
    let key = task(&hub, "d");
    assert_eq!(hub.facts("w", Some("a")).tasks[&key].change, Change::None);
}

#[test]
fn a_reading_that_failed_is_tried_again_at_once() {
    let one = repo();
    let head = one.path().join(".git/HEAD");
    let good = std::fs::read(&head).unwrap();
    let (hub, _registry, _config) = hub([one.path(); 4]);
    std::fs::write(&head, "broken").unwrap();
    assert_eq!(hub.facts("w", None).chats["d"].git, None);
    std::fs::write(&head, good).unwrap();
    assert_eq!(hub.facts("w", None).chats["d"].git, Some(true));
}

/// git says only that another repository inside changed, not what in it.
#[test]
fn a_repository_inside_that_already_differed_is_not_called_unchanged() {
    let (dir, other) = (repo(), repo());
    let at = dir.path();
    let from = other.path().to_string_lossy().into_owned();
    run(at, &["-c", "protocol.file.allow=always", "submodule", "add", "-q", &from, "sub"]);
    run(at, &["commit", "-qm", "sub"]);
    let since = |start: &Reading| compare(start, &read(at, until()), until());
    let clean = read(at, until());
    assert_eq!(since(&clean), (Change::None, Some(0)));
    std::fs::write(at.join("sub/b.txt"), "before").unwrap();
    // Seen, but there may be more than one file in it.
    assert_eq!(since(&clean), (Change::Seen, None));
    let start = read(at, until());
    std::fs::write(at.join("sub/b.txt"), "after!").unwrap();
    assert_eq!(since(&start), (Change::Unknown, None));
    run(&at.join("sub"), &["checkout", "-q", "."]);
    let nested = at.join("nested");
    std::fs::create_dir(&nested).unwrap();
    run(&nested, &["init", "-q"]);
    std::fs::write(nested.join("x"), "1").unwrap();
    let start = read(at, until());
    std::fs::write(nested.join("x"), "2").unwrap();
    assert_eq!(since(&start), (Change::Unknown, None));
}

#[test]
fn reading_runs_no_program_the_repository_names() {
    let dir = repo();
    let (ran, hook) = (dir.path().join(".git/ran"), dir.path().join(".git/monitor"));
    std::fs::write(&hook, format!("#!/bin/sh\ntouch '{}'\n", ran.display())).unwrap();
    crate::platform::set_mode(&hook, 0o755).unwrap();
    run(dir.path(), &["config", "core.fsmonitor", &hook.to_string_lossy()]);
    assert!(matches!(read(dir.path(), until()), Reading::Git(_)));
    assert!(!ran.exists());
}

#[test]
fn the_home_folder_gives_no_name_of_the_user() {
    let home = crate::platform::home_dir().unwrap();
    assert_eq!(last_part(&home), "home folder");
    assert_eq!(last_part(&home.join("shop")), "shop");
}

#[test]
fn a_report_says_whether_the_commit_holds_all_of_it() {
    let dir = repo();
    let at = dir.path();
    let end = || task_facts(at, None, &read(at, until()), Shared::default(), until()).uncommitted;
    assert_eq!(end(), Some(0));
    std::fs::write(at.join("b.txt"), "two").unwrap();
    std::fs::write(at.join("new.txt"), "x").unwrap();
    assert_eq!(end(), Some(2));
    let none = tempfile::tempdir().unwrap();
    assert_eq!(task_facts(none.path(), None, &Reading::Unknown, Shared::default(), until()).uncommitted, None);
}

/// What a task left out of its commit, apart from what was there before it
/// and from what the checks write.
#[test]
fn only_what_the_task_left_is_asked_for() {
    let dir = repo();
    let at = dir.path();
    let write = |name: &str, text: &str| std::fs::write(at.join(name), text).unwrap();
    write("setup.env", "from the setup");
    let start = Start { reading: read(at, until()), at: 0, read: Instant::now() };
    let none = Files::new();
    let now = || tree_now(at).unwrap();
    assert_eq!((now().left_open(Some(&start), &none), now().left_open(None, &none)), (0, 1));
    assert!(now().is_sure());
    write("b.txt", "work");
    let before = now();
    assert_eq!(before.left_open(Some(&start), &none), 1);
    // The checks write a file of their own.
    write("report.xml", "ran");
    let own = now().moved_since(&before).unwrap();
    assert_eq!(own.keys().collect::<Vec<_>>(), ["report.xml"]);
    assert_eq!(now().left_open(Some(&start), &own), 1);
    write("report.xml", "ran, then edited");
    assert_eq!(now().left_open(Some(&start), &own), 2);
    // One put back differs from before too.
    run(at, &["checkout", "-q", "b.txt"]);
    assert!(now().moved_since(&before).unwrap().contains_key("b.txt"));
    // Another commit isn't the same work, even with the same files.
    run(at, &["commit", "-q", "--allow-empty", "-m", "x"]);
    assert_eq!(now().moved_since(&before), None);
    assert!(tree_now(tempfile::tempdir().unwrap().path()).is_none());
}

#[test]
fn another_chat_in_the_same_checkout_is_beside_it() {
    let (one, two) = (repo(), repo());
    let inside = one.path().join("inside");
    std::fs::create_dir(&inside).unwrap();
    let (hub, registry, _config) = hub([one.path(), &inside, two.path(), two.path()]);
    assert_eq!(hub.beside_chat("w", "a", now()), Some(true));
    registry.finish_by_pty("pty-f", Some(0)).unwrap();
    hub.0.lock().get_mut("w").unwrap().remove("f");
    assert_eq!(hub.beside_chat("w", "d", now() + 60_000), Some(false));
    // It was there while the task ran.
    assert_eq!(hub.beside_chat("w", "d", 0), Some(true));
    assert_eq!(hub.beside_chat("w", "gone", 0), None);
}
