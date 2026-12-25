use super::*;
use std::sync::mpsc::{channel, Receiver, Sender};

fn key(card: &str) -> Key {
    ("w".into(), card.into())
}

fn card(id: &str, title: &str) -> KanbanCard {
    KanbanCard::new(id.into(), "w".into(), title.into(), None, crate::kanban::KanbanColumnId::Todo)
}

/// What a pretend GitHub was asked, and the word to go on.
struct Github {
    line: Arc<Line>,
    asked: Receiver<(String, Owed, Option<String>, Sender<()>)>,
    send: Send_,
}

impl Github {
    fn new() -> Self {
        let (tx, asked) = channel();
        let tx = Mutex::new(tx);
        let send: Send_ = Arc::new(move |key, owed: Owed, sent| {
            let (go, wait) = channel();
            let title = owed.before.as_ref().map_or(String::new(), |b| b.title.clone());
            tx.lock().send((key.1.clone(), owed, sent.map(|s| s.card.title), go)).unwrap();
            wait.recv_timeout(Duration::from_secs(20)).expect("told to go on");
            Some(Sent { card: card(&key.1, &format!("after {title}")), own_pending: true })
        });
        Self { line: Arc::default(), asked, send }
    }
    fn edit(&self, id: &str, before: &str) {
        let owed = Owed { before: Some(Box::new(card(id, before))), text: true, ..Default::default() };
        self.line.join(key(id), owed, self.send.clone());
    }
    fn next(&self) -> (String, Owed, Option<String>, Sender<()>) {
        self.asked.recv_timeout(Duration::from_secs(20)).expect("something is sent")
    }
    fn nothing(&self) -> bool {
        self.asked.recv_timeout(Duration::from_millis(100)).is_err()
    }
}

#[test]
fn a_cards_edits_go_in_order_and_those_made_meanwhile_together() {
    let github = Github::new();
    github.edit("a", "one");
    let (_, first, sent, go) = github.next();
    assert_eq!((first.before.unwrap().title.as_str(), sent), ("one", None));
    github.edit("a", "two");
    github.edit("a", "three");
    assert!(github.nothing(), "one at a time for a card");
    go.send(()).unwrap();
    let (_, second, sent, go) = github.next();
    assert_eq!(second.before.unwrap().title, "two", "the first of those that waited");
    assert_eq!(sent.as_deref(), Some("after one"), "and what GitHub was last given");
    go.send(()).unwrap();
    assert!(github.nothing(), "three went with two");
    github.line.settle(&key("a"), Duration::from_secs(20));
    github.edit("a", "four");
    let (_, _, sent, go) = github.next();
    assert_eq!(sent, None, "a later edit starts afresh");
    go.send(()).unwrap();
}

#[test]
fn a_slow_card_holds_up_no_other_and_only_a_few_go_at_once() {
    let github = Github::new();
    for id in ["a", "b", "c"] {
        github.edit(id, "x");
    }
    let (first, second) = (github.next(), github.next());
    assert!(github.nothing(), "{AT_ONCE} at once");
    second.3.send(()).unwrap();
    let third = github.next();
    let mut ids = [first.0.clone(), second.0.clone(), third.0.clone()];
    ids.sort();
    assert_eq!(ids, ["a", "b", "c"]);
    first.3.send(()).unwrap();
    third.3.send(()).unwrap();
}

#[test]
fn settling_waits_for_that_card_ahead_of_the_others() {
    let github = Github::new();
    for id in ["a", "b", "c", "d"] {
        github.edit(id, "x");
    }
    let running = [github.next(), github.next()];
    let line = github.line.clone();
    let settled = std::thread::spawn(move || line.settle(&key("d"), Duration::from_secs(20)));
    // It has moved ahead before a place opens.
    while github.line.state.lock().waiting.front().is_none_or(|w| w.key != key("d")) {
        std::thread::sleep(Duration::from_millis(2));
    }
    running[0].3.send(()).unwrap();
    let next = github.next();
    assert_eq!(next.0, "d");
    assert!(!settled.is_finished());
    next.3.send(()).unwrap();
    settled.join().unwrap();
    github.line.settle(&key("nobody"), Duration::from_secs(20));
    running[1].3.send(()).unwrap();
    github.next().3.send(()).unwrap();
}

#[test]
fn a_send_that_panics_gives_its_place_back() {
    let line: Arc<Line> = Arc::default();
    for id in ["a", "b", "c"] {
        line.join(key(id), Owed::default(), Arc::new(|_, _, _| panic!("exercise a panic")));
    }
    for id in ["a", "b", "c"] {
        line.settle(&key(id), Duration::from_secs(20));
        assert!(!line.state.lock().has(&key(id)));
    }
}

/// The commands with a `gh` that takes its time, on this thread as on the
/// window's.
#[cfg(unix)]
mod with_a_slow_gh {
    use super::*;
    use crate::kanban::KanbanColumnId;
    use crate::workspace::KanbanSyncMode;
    use std::path::{Path, PathBuf};
    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};

    /// Keeps one issue's title; `seconds` goes by before each answer.
    const GH: &str = r#"#!/bin/sh
echo "start $1 $2 $3" >> calls
sleep "$(cat seconds)"
case "$1 $2" in
"issue create")
  echo "$6" > title
  echo https://github.com/o/r/issues/7 ;;
"issue view")
  printf '{"number":7,"title":"%s","body":"","state":"OPEN","updatedAt":"2026-12-25T10:00:00Z"}' "$(cat title)" ;;
"issue edit")
  if [ "$6" = --title ]; then echo "$7" > title; echo "$7" >> titles; fi ;;
esac
echo "end $1 $2" >> calls
"#;

    struct Board {
        app: tauri::App<MockRuntime>,
        dir: tempfile::TempDir,
        ws: String,
    }

    impl Drop for Board {
        fn drop(&mut self) {
            ON_WORKERS.with(|slot| slot.borrow_mut().take());
        }
    }

    impl Board {
        fn new(seconds: &str) -> Self {
            use std::os::unix::fs::PermissionsExt;
            let dir = tempfile::tempdir().unwrap();
            let gh = dir.path().join("gh");
            std::fs::write(&gh, GH).unwrap();
            std::fs::set_permissions(&gh, std::fs::Permissions::from_mode(0o755)).unwrap();
            std::fs::write(dir.path().join("seconds"), seconds).unwrap();
            std::fs::write(dir.path().join("title"), "One").unwrap();
            let config = dir.path().join("config");
            let workspaces = WorkspaceStore::new(config.clone()).unwrap();
            let ws = workspaces.create("W".into(), dir.path().to_string_lossy().into_owned()).unwrap().id;
            workspaces.set_kanban_sync(&ws, KanbanSyncMode::GitHubIssues, Some("o/r".into())).unwrap();
            let app = mock_builder()
                .manage(workspaces)
                .manage(KanbanStore::new(config.clone()).unwrap())
                .manage(crate::settings::SettingsStore::new(config.clone()).unwrap())
                .manage(crate::project_config::ProjectConfigStore::new(config.clone()).unwrap())
                .manage(crate::license::LicenseStore::new_team_allowed_for_test(config))
                .build(mock_context(noop_assets()))
                .unwrap();
            let (program, cwd): (String, PathBuf) = (gh.to_string_lossy().into_owned(), dir.path().to_path_buf());
            ON_WORKERS.with(|slot| {
                *slot.borrow_mut() = Some(Arc::new(move || {
                    crate::github::set_test_gh_stub(Some((program.clone(), cwd.clone(), Duration::from_secs(60))));
                }));
            });
            Self { app, dir, ws }
        }
        fn with_issue(self) -> Self {
            let mut card = KanbanCard::new("c".into(), self.ws.clone(), "One".into(), None, KanbanColumnId::Todo);
            card.gh_issue_number = Some(7);
            self.store().create_card(&self.ws, card).unwrap();
            self
        }
        fn store(&self) -> tauri::State<'_, KanbanStore> {
            self.app.state()
        }
        fn card(&self) -> KanbanCard {
            self.store().get_card(&self.ws, "c").unwrap()
        }
        fn patch(&self, patch: serde_json::Value) -> KanbanCard {
            crate::commands::kanban_card_patch(
                self.app.handle().clone(),
                self.app.state(),
                self.app.state(),
                self.app.state(),
                self.app.state(),
                self.ws.clone(),
                "c".into(),
                serde_json::from_value(patch).unwrap(),
            )
            .unwrap()
        }
        fn retitle(&self, title: &str) -> KanbanCard {
            self.patch(serde_json::json!({ "title": title }))
        }
        fn lines(&self, file: &str) -> Vec<String> {
            let path: &Path = &self.dir.path().join(file);
            std::fs::read_to_string(path).unwrap_or_default().lines().map(str::to_string).collect()
        }
        fn until(&self, what: impl Fn(&Self) -> bool) {
            let end = Instant::now() + Duration::from_secs(90);
            while !what(self) {
                assert!(Instant::now() < end, "{:?}", self.lines("calls"));
                std::thread::sleep(Duration::from_millis(20));
            }
        }
        fn settled(&self) {
            LINE.settle(&(self.ws.clone(), "c".into()), Duration::from_secs(90));
        }
    }

    fn seconds() -> String {
        std::env::var("PLYLOFT_TEST_SLOW_GH").unwrap_or_else(|_| "1".into())
    }

    #[test]
    fn edits_answer_at_once_and_reach_the_issue_in_order() {
        let board = Board::new(&seconds()).with_issue();
        let start = Instant::now();
        assert_eq!(board.retitle("Two").title, "Two");
        board.until(|b| !b.lines("calls").is_empty());
        let before = Instant::now();
        board.retitle("Three");
        let card = board.retitle("Four");
        let took = before.elapsed();
        assert!(took < Duration::from_millis(500), "the window waited {took:?}");
        assert_eq!((card.title.as_str(), card.sync_pending), ("Four", true), "saved here, and said to be owed");
        assert_eq!(board.card().title, "Four");
        board.settled();
        println!("two edits answered in {took:?}, all sent after {:?}", start.elapsed());
        assert_eq!(board.lines("titles"), ["Two", "Four"], "in order, the last one last");
        let card = board.card();
        assert_eq!(card.title, "Four");
        assert!(!card.sync_pending, "nothing is owed");
        assert_eq!(card.gh_last_read, None);
        assert!(card.edit_conflicts.is_empty(), "its own earlier title is no question: {:?}", card.edit_conflicts);
    }

    #[test]
    fn a_new_card_answers_at_once_and_an_edit_before_its_issue_is_in_order() {
        let board = Board::new(&seconds());
        let start = Instant::now();
        let made = crate::commands::kanban_card_create(
            board.app.handle().clone(),
            board.app.state(),
            board.app.state(),
            board.app.state(),
            board.app.state(),
            board.ws.clone(),
            "c".into(),
            "One".into(),
            None,
            KanbanColumnId::Todo,
            None,
        )
        .unwrap();
        assert!(start.elapsed() < Duration::from_millis(500), "the window waited {:?}", start.elapsed());
        assert_eq!((made.gh_issue_number, made.sync_pending), (None, true));
        board.until(|b| !b.lines("calls").is_empty());
        board.retitle("Two");
        board.settled();
        let card = board.card();
        assert_eq!((card.gh_issue_number, card.title.as_str(), card.sync_pending), (Some(7), "Two", false));
        assert_eq!(board.lines("title"), ["Two"]);
        let creates = board.lines("calls").iter().filter(|c| c.starts_with("start issue create")).count();
        assert_eq!(creates, 1);
        assert!(card.edit_conflicts.is_empty());
    }

    /// GitHub's title changed there meanwhile: still a question, never an
    /// overwrite.
    #[test]
    fn a_teammates_change_is_still_asked_about() {
        let board = Board::new("0").with_issue();
        std::fs::write(board.dir.path().join("title"), "Theirs").unwrap();
        board.retitle("Mine");
        board.settled();
        assert!(board.lines("titles").is_empty(), "nothing written over it");
        assert_eq!(board.card().edit_conflicts.len(), 1);
    }

    /// Offline: the edit stays, owed, with what a Sync judges it by.
    #[test]
    fn an_edit_that_does_not_land_stays_owed() {
        let board = Board::new("0").with_issue();
        std::fs::write(board.dir.path().join("gh"), "#!/bin/sh\nexit 1\n").unwrap();
        board.retitle("Two");
        board.settled();
        let card = board.card();
        assert_eq!((card.title.as_str(), card.sync_pending), ("Two", true));
        assert_eq!(card.gh_last_read.unwrap().title.as_deref(), Some("One"));
    }
}
