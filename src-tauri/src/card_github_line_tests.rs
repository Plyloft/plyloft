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
fn a_quit_sends_no_more_and_waits_for_what_is_on_its_way() {
    let github = Github::new();
    for id in ["a", "b", "c"] {
        github.edit(id, "x");
    }
    let (first, second) = (github.next(), github.next());
    let line = github.line.clone();
    let quit = std::thread::spawn(move || line.finish(Duration::from_secs(20)));
    while !github.line.state.lock().closed {
        std::thread::sleep(Duration::from_millis(2));
    }
    first.3.send(()).unwrap();
    assert!(github.nothing(), "the third stays pending");
    assert!(!quit.is_finished());
    second.3.send(()).unwrap();
    assert_eq!(quit.join().unwrap(), 0);
    github.edit("d", "x");
    assert!(github.nothing());
    assert!(!github.line.settle(&key("d"), Duration::from_secs(20)), "and nobody waits for it");
}

#[test]
fn a_quit_does_not_wait_for_long() {
    let github = Github::new();
    github.edit("a", "x");
    let on_its_way = github.next();
    assert_eq!(github.line.finish(Duration::from_millis(50)), 1);
    on_its_way.3.send(()).unwrap();
}

#[test]
fn a_card_goes_one_way_at_a_time() {
    let github = Github::new();
    let sync = github.line.hold(key("a")).expect("nothing of it in the line");
    github.edit("a", "x");
    github.edit("b", "x");
    let b = github.next();
    assert_eq!(b.0, "b", "a's edit waits for the Sync");
    assert!(github.line.hold(key("b")).is_none(), "the line has it");
    b.3.send(()).unwrap();
    assert!(github.nothing());
    drop(sync);
    let a = github.next();
    assert_eq!(a.0, "a");
    a.3.send(()).unwrap();
}

#[test]
fn an_edit_goes_to_the_repository_it_was_made_for() {
    let owed = |repo: &str| Owed { repo: repo.into(), text: true, ..Default::default() };
    assert!(Owed { create: true, ..owed("o/r") }.and(owed("o/r")).create);
    let after = Owed { create: true, ..owed("o/r") }.and(owed("o/other"));
    assert_eq!((after.repo.as_str(), after.create), ("o/other", false));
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

    /// Keeps each issue's title, by its number; `seconds` go by before each
    /// answer, and again after a new title went in. With a file `dies`, it
    /// is killed once the issue is made; with `crowded`, a search of the
    /// newest issues doesn't reach these.
    const GH: &str = r#"#!/bin/sh
echo "start $1 $2 $3" >> calls
nap() { sleep "$(cat seconds)"; }
nap
by() { if [ -f author.$1 ]; then printf '{"login":"%s"}' "$(cat author.$1)"; else printf null; fi; }
issue() { printf '{"number":%s,"title":"%s","body":"","state":"OPEN","updatedAt":"2026-12-25T10:00:00Z","createdAt":"%s","author":%s}' "$1" "$(cat title.$1)" "$(cat made.$1)" "$(by $1)"; }
case "$1 $2" in
"api user") echo me ;;
"issue create")
  n=$((7 + $(ls made.* 2>/dev/null | wc -l)))
  echo "$6" > title.$n
  date -u +%Y-%m-%dT%H:%M:%SZ > made.$n
  [ -f dies ] && kill -9 $$
  [ -f hangs ] && nap && nap
  echo https://github.com/o/r/issues/$n ;;
"issue view") issue "$3" ;;
"issue list")
  printf '['
  first=1
  case "$*" in *closed*) ;; *) for f in title.*; do
    [ -f "$f" ] || continue
    case "$*" in *"--author @me"*)
      [ -f crowded ] && continue
      [ -f "author.${f#title.}" ] && [ "$(cat "author.${f#title.}")" != me ] && continue ;;
    esac
    [ $first = 1 ] || printf ','
    first=0
    issue "${f#title.}"
  done ;; esac
  printf ']' ;;
"issue edit")
  echo "$3 $*" >> edits
  if [ "$6" = --title ]; then echo "$7" > title.$3; echo "$7" >> titles; nap; fi ;;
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
            self.with("c", 7)
        }
        fn with(self, id: &str, number: u64) -> Self {
            let mut card = KanbanCard::new(id.into(), self.ws.clone(), "One".into(), None, KanbanColumnId::Todo);
            card.gh_issue_number = Some(number);
            self.store().create_card(&self.ws, card).unwrap();
            self.write(&format!("title.{number}"), "One");
            self.write(&format!("made.{number}"), "2026-12-01T10:00:00Z");
            self
        }
        fn write(&self, file: &str, text: &str) {
            std::fs::write(self.dir.path().join(file), text).unwrap();
        }
        fn make(&self) -> KanbanCard {
            crate::commands::kanban_card_create(
                self.app.handle().clone(),
                self.app.state(),
                self.app.state(),
                self.app.state(),
                self.app.state(),
                self.ws.clone(),
                "c".into(),
                "One".into(),
                None,
                KanbanColumnId::Todo,
                None,
            )
            .unwrap()
        }
        fn sync(&self, store: &KanbanStore) {
            on_gh(self.dir.path(), || crate::github_sync::reconcile(store, &self.ws, "o/r", None, &Default::default())).unwrap();
        }
        fn refresh(&self, store: &KanbanStore) {
            on_gh(self.dir.path(), || crate::github_sync::refresh(store, &self.ws, "o/r", &Default::default())).unwrap();
        }
        /// The boards as the next launch reads them.
        fn relaunched(&self) -> KanbanStore {
            KanbanStore::new(self.dir.path().join("config")).unwrap()
        }
        fn creates(&self) -> usize {
            self.lines("calls").iter().filter(|c| c.starts_with("start issue create")).count()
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

    /// This thread's `gh` is the pretend one, for `what`.
    fn on_gh<T>(dir: &Path, what: impl FnOnce() -> T) -> T {
        let gh = dir.join("gh").to_string_lossy().into_owned();
        crate::github::set_test_gh_stub(Some((gh, dir.to_path_buf(), Duration::from_secs(60))));
        let out = what();
        crate::github::set_test_gh_stub(None);
        out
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
        let made = board.make();
        assert!(start.elapsed() < Duration::from_millis(500), "the window waited {:?}", start.elapsed());
        assert_eq!((made.gh_issue_number, made.sync_pending), (None, true));
        board.until(|b| !b.lines("calls").is_empty());
        board.retitle("Two");
        board.settled();
        let card = board.card();
        assert_eq!((card.gh_issue_number, card.title.as_str(), card.sync_pending), (Some(7), "Two", false));
        assert_eq!(board.lines("title.7"), ["Two"]);
        assert_eq!(board.creates(), 1);
        assert!(card.edit_conflicts.is_empty());
    }

    #[test]
    fn an_edit_does_not_follow_the_board_to_another_repository() {
        let board = Board::new("0.3").with_issue();
        board.retitle("Two");
        board.until(|b| !b.lines("calls").is_empty());
        board.retitle("Three");
        let workspaces: tauri::State<'_, WorkspaceStore> = board.app.state();
        workspaces.set_kanban_sync(&board.ws, KanbanSyncMode::GitHubIssues, Some("o/other".into())).unwrap();
        board.settled();
        board.patch(serde_json::json!({ "knowledge": "Learned here" }));
        board.settled();
        // Nor its column, or what a move does to the claim marker.
        let calls = board.lines("calls").len();
        board.patch(serde_json::json!({ "columnId": "complete" }));
        board.settled();
        assert_eq!(board.lines("calls").len(), calls, "{:?}", board.lines("calls"));
        assert!(board.card().gh_labels_pending);
        // A move that sends it without the line (Move back) owes it too.
        let store = board.store();
        store.set_gh_labels_pending(&board.ws, "c", false).unwrap();
        on_gh(board.dir.path(), || crate::issue_edit::gh_sync_card_edit(&store, "o/other", &board.ws, None, &board.card(), false, true));
        assert_eq!(board.lines("calls").len(), calls, "{:?}", board.lines("calls"));
        assert!(board.card().gh_labels_pending);
        // Issue 7 of the other repository is somebody else's.
        on_gh(board.dir.path(), || crate::github_sync::reconcile(&board.store(), &board.ws, "o/other", None, &Default::default())).unwrap();
        assert_eq!(board.lines("titles"), ["Two"]);
        assert!(!board.lines("edits").iter().any(|e| e.contains("--body")), "{:?}", board.lines("edits"));
        assert_eq!(board.lines("calls").iter().filter(|c| c.starts_with("start issue edit")).count(), 1, "nor its Knowledge");
        let card = board.card();
        assert_eq!((card.title.as_str(), card.knowledge.as_deref(), card.sync_pending), ("Three", Some("Learned here"), true));
        // Back where they were made, they go.
        board.sync(&board.store());
        assert_eq!(board.lines("title.7"), ["Three"]);
        assert!(!board.card().sync_pending && !board.card().gh_labels_pending);
        assert!(board.lines("edits").iter().any(|e| e.contains("--add-label status:done")), "{:?}", board.lines("edits"));
    }

    /// GitHub's title changed there meanwhile: still a question, never an
    /// overwrite.
    #[test]
    fn a_teammates_change_is_still_asked_about() {
        let board = Board::new("0").with_issue();
        board.write("title.7", "Theirs");
        board.retitle("Mine");
        board.settled();
        assert!(board.lines("titles").is_empty(), "nothing written over it");
        assert_eq!(board.card().edit_conflicts.len(), 1);
    }

    /// Offline: the edit stays, owed, with what a Sync judges it by.
    #[test]
    fn an_edit_that_does_not_land_stays_owed() {
        let board = Board::new("0").with_issue();
        board.write("gh", "#!/bin/sh\nexit 1\n");
        board.retitle("Two");
        board.settled();
        let card = board.card();
        assert_eq!((card.title.as_str(), card.sync_pending), ("Two", true));
        assert_eq!(card.gh_last_read.unwrap().title.as_deref(), Some("One"));
    }

    /// Proposed cards, as the press on Create makes them.
    fn press(board: &Board, titles: &[&str], patience: Duration) -> impl Fn() -> (usize, usize) {
        use crate::connect::proposals::{issues_left, maker};
        let on = serde_json::from_value(serde_json::json!({ "mode": "githubIssues", "repo": "o/r" })).unwrap();
        let mut make = maker(board.app.handle(), &board.ws, &on, patience);
        for title in titles {
            let pick = serde_json::json!({ "id": format!("p-{title}"), "title": title, "text": "How", "area": null });
            make(&serde_json::from_value(pick).unwrap()).unwrap();
        }
        drop(make);
        let ids: Vec<String> = titles.iter().map(|t| format!("p-{t}")).collect();
        let (app, ws) = (board.app.handle().clone(), board.ws.clone());
        move || issues_left(&app, &ws, &on, &ids)
    }

    #[test]
    fn proposed_cards_get_one_issue_each_in_their_order() {
        let board = Board::new("0.1");
        let left = press(&board, &["One", "Two", "Three", "Four"], Duration::from_secs(90));
        assert_eq!(left(), (0, 0), "nothing left to say");
        assert_eq!(board.creates(), 4);
        for (n, title) in (7..).zip(["One", "Two", "Three", "Four"]) {
            let card = board.store().get_card(&board.ws, &format!("p-{title}")).unwrap();
            assert_eq!((card.gh_issue_number, card.sync_pending), (Some(n), false), "{title}");
            assert_eq!(board.lines(&format!("title.{n}")), [title]);
        }
    }

    #[test]
    fn a_proposed_cards_slow_issue_follows_and_one_that_failed_waits_for_a_sync() {
        let slow = Board::new("1");
        let left = press(&slow, &["One"], Duration::from_millis(50));
        assert_eq!(left(), (1, 0), "on its way");
        LINE.settle(&(slow.ws.clone(), "p-One".into()), Duration::from_secs(90));
        assert_eq!((left(), slow.creates()), ((0, 0), 1));
        drop(slow);
        let cut = Board::new("0");
        cut.write("dies", "");
        assert_eq!(press(&cut, &["One"], Duration::from_secs(90))(), (0, 1));
    }

    /// Plyloft ended (a quit, a crash) once GitHub had made the issue and
    /// before its number was on the card.
    fn ended_while_making_it() -> Board {
        let board = Board::new("0");
        board.write("dies", "");
        board.make();
        board.settled();
        std::fs::remove_file(board.dir.path().join("dies")).unwrap();
        assert_eq!((board.creates(), board.card().gh_issue_number), (1, None));
        board
    }

    #[test]
    fn an_issue_made_as_plyloft_ended_is_found_not_made_again() {
        let board = ended_while_making_it();
        let store = board.relaunched();
        board.sync(&store);
        let cards = store.load(&board.ws).unwrap();
        assert_eq!(cards.iter().map(|c| (c.id.as_str(), c.gh_issue_number, c.sync_pending)).collect::<Vec<_>>(), [("c", Some(7), false)]);
        assert_eq!(board.creates(), 1, "one card, one issue");
    }

    /// The Board's own read comes first at a launch, and the card was edited
    /// in between: still that card's issue, and the edit goes to it.
    #[test]
    fn it_is_found_by_a_read_too_and_after_an_edit() {
        let board = ended_while_making_it();
        let store = board.relaunched();
        store
            .with_card(&board.ws, "c", |c| {
                c.title = "Two".into();
                Ok(())
            })
            .unwrap();
        board.refresh(&store);
        let cards = store.load(&board.ws).unwrap();
        assert_eq!(cards.iter().map(|c| (c.id.as_str(), c.gh_issue_number, c.title.as_str())).collect::<Vec<_>>(), [("c", Some(7), "Two")]);
        board.sync(&store);
        let card = store.get_card(&board.ws, "c").unwrap();
        assert!(!card.sync_pending && card.edit_conflicts.is_empty(), "{:?}", card.edit_conflicts);
        assert_eq!((board.creates(), board.lines("title.7")), (1, vec!["Two".to_string()]));
    }

    #[test]
    fn an_issue_of_somebody_else_is_never_taken_for_it() {
        let _serial = crate::github::test_serial_lock();
        crate::github::invalidate_login_cache();
        let board = ended_while_making_it();
        let now = std::fs::read_to_string(board.dir.path().join("made.7")).unwrap();
        board.write("author.7", "teammate");
        let store = board.relaunched();
        board.refresh(&store);
        assert_eq!(store.get_card(&board.ws, "c").unwrap().gh_issue_number, None);
        // Ours is there too, and theirs is newer.
        let board = ended_while_making_it();
        for (file, text) in [("author.7", "me"), ("title.8", "One"), ("made.8", now.as_str()), ("author.8", "teammate")] {
            board.write(file, text);
        }
        let store = board.relaunched();
        board.refresh(&store);
        assert_eq!(store.get_card(&board.ws, "c").unwrap().gh_issue_number, Some(7));
        crate::github::invalidate_login_cache();
    }

    #[test]
    fn a_sync_reads_the_board_before_it_makes_an_issue_again() {
        let board = ended_while_making_it();
        board.write("crowded", "");
        let store = board.relaunched();
        board.sync(&store);
        assert_eq!((board.creates(), store.get_card(&board.ws, "c").unwrap().gh_issue_number), (1, Some(7)));
        assert_eq!(store.load(&board.ws).unwrap().len(), 1);
    }

    #[test]
    fn a_sync_between_two_edits_asks_nothing_and_loses_nothing() {
        let board = Board::new("0.3").with_issue();
        board.retitle("Two");
        board.until(|b| b.lines("titles") == ["Two"]);
        board.retitle("Three");
        board.sync(&board.store());
        board.settled();
        let card = board.card();
        assert!(card.edit_conflicts.is_empty(), "a question about its own title: {:?}", card.edit_conflicts);
        assert_eq!((card.title.as_str(), card.sync_pending), ("Three", false));
        assert_eq!(board.lines("title.7"), ["Three"]);
    }

    /// The Sync read the board, and sent another card first: by the time it
    /// comes to this one, its next edit is on GitHub.
    #[test]
    fn a_sync_sends_a_card_as_it_is_then_not_as_it_was_listed() {
        let board = Board::new("0.3").with("a", 6).with_issue();
        for id in ["a", "c"] {
            let store = board.store();
            store
                .with_card(&board.ws, id, |c| {
                    c.title = "Two".into();
                    c.sync_pending = true;
                    c.gh_last_read = Some(crate::issue_edit::GhLastRead { title: Some("One".into()), ..Default::default() });
                    Ok(())
                })
                .unwrap();
        }
        let first = board.store().load(&board.ws).unwrap()[0].id.clone();
        let other = if first == "a" { "c" } else { "a" };
        let (store, dir, ws) = (board.store(), board.dir.path(), board.ws.as_str());
        let store: &KanbanStore = &store;
        std::thread::scope(|threads| {
            let sync = threads.spawn(move || on_gh(dir, || crate::github_sync::reconcile(store, ws, "o/r", None, &Default::default())).unwrap());
            board.until(|b| !b.lines("calls").is_empty());
            let edited = crate::commands::kanban_card_patch(
                board.app.handle().clone(),
                board.app.state(),
                board.app.state(),
                board.app.state(),
                board.app.state(),
                board.ws.clone(),
                other.into(),
                serde_json::from_value(serde_json::json!({ "title": "Three" })).unwrap(),
            );
            edited.unwrap();
            // The other card's first write is slow enough for this one.
            LINE.settle(&(board.ws.clone(), other.into()), Duration::from_secs(90));
            sync.join().unwrap();
        });
        let card = board.store().get_card(&board.ws, other).unwrap();
        assert!(card.edit_conflicts.is_empty(), "{:?}", card.edit_conflicts);
        assert_eq!(card.title, "Three");
        let number = card.gh_issue_number.unwrap();
        assert_eq!(board.lines(&format!("title.{number}")), ["Three"], "nothing older written over it");
    }
}
