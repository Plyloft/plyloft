use super::*;
use std::cell::Cell;

fn store(dir: &std::path::Path) -> WorkspaceStore {
    WorkspaceStore::new(dir.to_path_buf()).unwrap()
}
fn ids(store: &WorkspaceStore) -> Vec<String> {
    store.snapshot().workspaces.into_iter().map(|w| w.id).collect()
}
/// Two projects, the second one open.
fn two(dir: &std::path::Path) -> (WorkspaceStore, String, String) {
    let store = store(dir);
    let [a, b] = ["a", "b"].map(|name| {
        let cwd = dir.join(name);
        std::fs::create_dir_all(&cwd).unwrap();
        store.create(name.into(), cwd.to_string_lossy().into()).unwrap().id
    });
    store.set_active(&b).unwrap();
    (store, a, b)
}

#[test]
fn an_archived_project_is_in_no_list_and_comes_back_as_it_was() {
    let tmp = tempfile::tempdir().unwrap();
    let (store, a, b) = two(tmp.path());
    store.set_dont_work_here(&b, true).unwrap();
    let before = serde_json::to_value(&store.snapshot().workspaces[1]).unwrap();
    let stopped = Cell::new(false);
    archive_with(&store, &b, 7, || None, || stopped.set(true)).unwrap();
    assert!(stopped.get() && is_archived(&b) && !is_archived(&a));
    assert_eq!(ids(&store), [a.as_str()]);
    assert_eq!(store.snapshot().active_workspace_id, Some(a.clone()), "the open one was archived");
    assert_eq!(store.archived()[0].id, b);
    assert_eq!(store.everything().workspaces.len(), 2);
    assert!(store.set_active(&b).is_err());

    // After a restart too.
    rest(&b, false);
    let store = super::tests::store(tmp.path());
    assert!(is_archived(&b) && ids(&store) == [a]);
    bring_back(&store, &b).unwrap();
    assert!(!is_archived(&b));
    assert_eq!(serde_json::to_value(&store.snapshot().workspaces[1]).unwrap(), before);
}

#[test]
fn the_last_one_leaves_an_empty_list() {
    let tmp = tempfile::tempdir().unwrap();
    let (store, a, b) = two(tmp.path());
    for id in [&a, &b] {
        archive_with(&store, id, 1, || None, || ()).unwrap();
    }
    let now = store.snapshot();
    assert!(now.workspaces.is_empty() && now.active_workspace_id.is_none());
    assert!(store.set_aside().is_none() && store.archived().len() == 2);
}

#[test]
fn what_cannot_be_paused_or_saved_stops_nothing() {
    let tmp = tempfile::tempdir().unwrap();
    let (store, a, _) = two(tmp.path());
    let stop = || panic!("nothing is stopped");
    assert_eq!(archive_with(&store, &a, 1, || Some(CHECKS.into()), stop).unwrap_err(), CHECKS);
    assert!(!is_archived(&a) && store.archived().is_empty());
    // The list can't be written: a folder is in its place.
    let file = tmp.path().join("workspaces.json");
    std::fs::remove_file(&file).unwrap();
    std::fs::create_dir(&file).unwrap();
    assert!(archive_with(&store, &a, 1, || None, stop).is_err());
    assert!(!is_archived(&a) && store.archived().is_empty() && ids(&store).len() == 2);
    assert!(archive_with(&store, "gone", 1, || None, stop).is_err());
    assert!(!is_archived("gone"));
}

#[test]
fn plyloft_opened_on_its_folder_brings_it_back() {
    let tmp = tempfile::tempdir().unwrap();
    let (store, a, _) = two(tmp.path());
    archive_with(&store, &a, 1, || None, || ()).unwrap();
    let cwd = tmp.path().join("a");
    assert_eq!(store.open_or_create_at_path(&cwd.to_string_lossy()).unwrap().id, a);
    assert!(!is_archived(&a) && ids(&store).len() == 2);
    assert_eq!(store.snapshot().active_workspace_id, Some(a));
}

#[test]
fn added_again_from_the_team_it_is_back_not_a_second_one() {
    let tmp = tempfile::tempdir().unwrap();
    let store = store(&tmp.path().join("config"));
    let entry: crate::team::TeamWorkspace = serde_json::from_value(serde_json::json!({ "repo": "someone/tools", "name": "Tools" })).unwrap();
    let clones = tmp.path().join("clones");
    crate::team::add_workspace_with(&clones, &entry, &store, |_, dest| {
        std::fs::create_dir_all(dest).unwrap();
        for args in [&["init", "-q"][..], &["remote", "add", "origin", "https://github.com/someone/tools.git"]] {
            assert!(crate::platform::git_command(dest).args(args).status().unwrap().success());
        }
        Ok(())
    })
    .unwrap();
    let id = ids(&store).remove(0);
    archive_with(&store, &id, 1, || None, || ()).unwrap();
    let added = crate::team::add_workspace_with(&clones, &entry, &store, |_, _| panic!("it is here")).unwrap();
    assert!(!added.registered && !is_archived(&id));
    assert_eq!(ids(&store), [id]);
}

/// Schema migration: a `workspaces.json` of 1.192 has no `archivedAt`, and is
/// written without it. Going back to 1.192, which drops what it doesn't know,
/// an archived project is an open one: nothing is lost.
#[test]
fn a_list_from_before_loads_the_same_and_going_back_loses_nothing() {
    let tmp = tempfile::tempdir().unwrap();
    let file = tmp.path().join("workspaces.json");
    let old = r#"{"version":1,"workspaces":[{"id":"old-a","name":"A","cwd":"/a","createdAt":1,"lastOpenedAt":2},{"id":"old-b","name":"B","cwd":"/b","createdAt":1,"lastOpenedAt":3}],"activeWorkspaceId":"old-a"}"#;
    std::fs::write(&file, old).unwrap();
    let now = store(tmp.path());
    assert!(now.archived().is_empty() && ids(&now) == ["old-a", "old-b"]);
    now.set_active("old-a").unwrap();
    assert!(!std::fs::read_to_string(&file).unwrap().contains("archivedAt"));

    archive_with(&now, "old-a", 5, || None, || ()).unwrap();
    let mut json: serde_json::Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    let list = json["workspaces"].as_array_mut().unwrap();
    assert_eq!((list.len(), &list[0]["archivedAt"]), (2, &serde_json::json!(5)), "in the list an older Plyloft reads");
    list.iter_mut().for_each(|w| drop(w.as_object_mut().unwrap().remove("archivedAt")));
    std::fs::write(&file, json.to_string()).unwrap();
    rest("old-a", false);
    assert_eq!(ids(&store(tmp.path())), ["old-a", "old-b"]);
}

/// Every session starts through `coordination`.
#[test]
fn no_session_starts_in_an_archived_project() {
    use crate::coordination::*;
    let tmp = tempfile::tempdir().unwrap();
    let registry = CoordinationRegistry::new(tmp.path().to_path_buf()).unwrap();
    let start = |ws: &str| {
        registry.begin(SpawnIntent {
            provider: Provider::Claude,
            execution_kind: ExecutionKind::ProviderTile,
            attendance: Attendance::HumanAttended,
            write_intent: WriteIntent::Unknown,
            enforcement: Enforcement::Advisory,
            project: SpawnProject::Project { workspace_id: ws.into(), cwd: tmp.path().into() },
            capability: None,
            card_id: None,
            swarm_id: None,
            role_id: None,
            run_id: None,
            retention_class: RetentionClass::Interactive,
            objective: None,
            account: None,
        })
    };
    rest("asleep", true);
    assert_eq!(start("asleep").unwrap_err(), ARCHIVED);
    start("awake").unwrap();
    assert_eq!(running(&registry, "awake"), [(ExecutionKind::ProviderTile, None)]);
    assert!(running(&registry, "asleep").is_empty());
    rest("asleep", false);
    start("asleep").unwrap();
}

/// Who would take a project that isn't listed for a deleted one, or misses its
/// release, reads the archived ones too.
#[test]
fn what_an_archived_project_keeps_is_not_swept() {
    let inventory = include_str!("launch_inventory.rs");
    assert!(inventory.contains("workspaces.everything().workspaces"));
    // Read once in a run: where its tiles stand, and which chats were read.
    for wall in [include_str!("wall_order.rs"), include_str!("wall_seen.rs")] {
        assert!(!wall.contains("workspaces.snapshot()"));
    }
    let ship = include_str!("ship.rs");
    let blocking = &ship[ship.find("fn blocking_record(").unwrap()..];
    assert!(blocking[..2_000].contains("workspaces.everything()"));
}

#[test]
fn no_ship_or_push_starts_in_an_archived_project() {
    let ships = crate::ship::ShipRegistry::default();
    let id = "archived-ship";
    let going = ships.hold(id).unwrap();
    // One on its way holds the archive back, so it is never cut.
    rest(id, true);
    assert!(ships.is_held_for(id));
    drop(going);
    assert_eq!(ships.hold(id).err().as_deref(), Some(ARCHIVED));
    assert!(ships.try_acquire(id).is_none() && !ships.is_held_for(id));
    assert!(ships.hold("another").is_ok());
    rest(id, false);
    let _again = ships.hold(id).unwrap();
    assert_eq!(ships.hold(id).err().as_deref(), Some(crate::ship::SHIP_BUSY));
}

/// The commands need the app: read, not run.
#[test]
fn the_fixes_of_a_pull_request_ask_first() {
    let source = include_str!("card_pr_commands.rs");
    for name in ["card_pr_auto_fix_begin", "card_pr_auto_fix_stop"] {
        let body = &source[source.find(&format!("pub fn {name}(")).unwrap()..];
        let body = &body[..body.find("update_card_pr").unwrap()];
        assert!(body.contains("workspace_archive::must_be_open(&workspace_id)?"), "{name}");
    }
}
