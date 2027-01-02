use super::*;
use serde_json::json;

/// A profile with one Claude home and one project folder.
struct T {
    config: tempfile::TempDir,
    claude: tempfile::TempDir,
    folder: tempfile::TempDir,
    _serial: parking_lot::MutexGuard<'static, ()>,
}

impl T {
    fn new() -> T {
        let _serial = serial_for_tests();
        reset_for_tests();
        let dir = || tempfile::tempdir().unwrap();
        T { config: dir(), claude: dir(), folder: dir(), _serial }
    }
    fn cfg(&self) -> &Path {
        self.config.path()
    }
    fn cwd(&self) -> String {
        crate::platform::canonicalize(self.folder.path()).unwrap().to_string_lossy().to_string()
    }
    fn transcript(&self, talk: &str) -> PathBuf {
        self.claude.path().join("projects").join(claude_project_key(&self.cwd())).join(format!("{talk}.jsonl"))
    }
    /// A chat somebody wrote in, running in a tile of the same name.
    fn open(&self, ws: &str, pty: &str, talk: &str) -> String {
        // A row's place among the others is its start: never the same one.
        std::thread::sleep(std::time::Duration::from_millis(2));
        let file = self.transcript(talk);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        let line = json!({ "type": "user", "cwd": self.cwd(), "message": { "role": "user", "content": "fix the footer" } });
        std::fs::write(file, format!("{line}\n")).unwrap();
        record_start(self.cfg(), ws, pty, SessionKind::Claude, &self.cwd(), Some(talk.into())).unwrap()
    }
    fn three(&self) -> Vec<String> {
        ["one", "two", "three"].map(|t| self.open("a", t, t)).to_vec()
    }
    fn quit(&self) {
        std::thread::sleep(std::time::Duration::from_millis(2));
        mark_quit(self.cfg());
        reset_for_tests();
    }
    /// Nothing is written: the next launch only finds the files.
    fn crash(&self) {
        std::thread::sleep(std::time::Duration::from_millis(2));
        reset_for_tests();
    }
    fn listed(&self, ws: &str) -> Vec<ListedSession> {
        let homes = CliHomes { claude: Some(self.claude.path().into()), codex: None };
        paused(self.cfg(), &[ws.to_string()], &homes).remove(ws).unwrap_or_default().into_iter().map(|s| s.session).collect()
    }
    fn paused(&self, ws: &str) -> Vec<String> {
        self.listed(ws).into_iter().map(|s| s.row.cli_session_id.unwrap_or(s.row.id)).collect()
    }
    fn edit(&self, ws: &str, change: impl FnOnce(&mut Vec<SessionRow>)) {
        let path = path_for(self.cfg(), ws);
        let mut file = load(&path).file;
        change(&mut file.sessions);
        crate::atomic::write_atomic_json(&path, &file).unwrap();
    }
}

#[test]
fn one_of_three_opened_leaves_the_other_two_also_after_more_quits() {
    let t = T::new();
    t.three();
    t.quit();
    assert_eq!(t.paused("a"), ["one", "two", "three"]);
    let since = t.listed("a")[0].row.ended_at;
    assert!(since.is_some());

    t.open("a", "again", "two");
    // What the window does then: the offer goes, the chats stay.
    reopen_dismiss(t.cfg(), "a").unwrap();
    assert!(reopen_offer(t.cfg(), "a").is_empty());
    assert_eq!(t.paused("a"), ["one", "three"]);
    record_end("again");
    assert_eq!(t.paused("a"), ["one", "three"], "closed by the person, it doesn't come back");

    t.quit();
    t.quit();
    assert_eq!(t.paused("a"), ["one", "three"]);
    assert_eq!(t.listed("a")[0].row.ended_at, since, "since it stopped, not since the last quit");
}

#[test]
fn a_project_put_down_has_its_chats_paused_and_leaves_the_others_running() {
    let t = T::new();
    t.three();
    t.open("b", "other", "four");
    let homes = || CliHomes { claude: Some(t.claude.path().into()), codex: None };
    assert_eq!(put_down(t.cfg(), "a", HashMap::new(), homes()).unwrap(), 3);
    // Its terminals end after it: they write nothing.
    ["one", "two", "three"].into_iter().for_each(record_end);
    assert_eq!(t.paused("a"), ["one", "two", "three"]);
    assert!(t.paused("b").is_empty());
    assert_eq!(live_ptys(), ["other"]);
    assert_eq!(put_down(t.cfg(), "a", HashMap::new(), homes()).unwrap(), 0);
    // Still paused after Plyloft itself has stopped twice.
    t.quit();
    t.quit();
    assert_eq!(t.paused("a"), ["one", "two", "three"]);
}

#[test]
fn a_crash_loses_nothing_and_what_an_older_one_left_stays_away() {
    let t = T::new();
    t.three();
    t.quit();
    t.open("a", "again", "two");
    t.open("a", "new", "four");
    t.open("a", "shut", "five");
    record_end("shut");
    t.crash();
    assert_eq!(t.paused("a"), ["one", "three", "two", "four"]);
    // Once more, then a quit with none of them opened.
    t.crash();
    t.quit();
    assert_eq!(t.paused("a"), ["one", "three", "two", "four"]);

    // Left by a crash of a Plyloft that said nothing, with a quit since.
    t.edit("a", |rows| {
        let old = rows.iter_mut().find(|r| r.cli_session_id.as_deref() == Some("four")).unwrap();
        assert_eq!((old.ended_at, old.paused), (None, Some(true)));
        old.paused = None;
    });
    assert_eq!(t.paused("a"), ["one", "three", "two"]);
}

#[test]
fn resumed_from_anywhere_it_is_not_paused_too() {
    let t = T::new();
    t.three();
    t.quit();
    // In another project on the same folder: this project's row says nothing.
    t.open("b", "elsewhere", "one");
    assert_eq!(t.paused("a"), ["two", "three"]);
    // It stops there: it is paused there, once.
    t.quit();
    assert_eq!((t.paused("a"), t.paused("b")), (vec!["two".to_string(), "three".into()], vec!["one".to_string()]));

    // On another account.
    record_start_on(t.cfg(), "a", "work", SessionKind::Claude, &t.cwd(), Some("two".into()), Some("acc".into())).unwrap();
    assert_eq!(t.paused("a"), ["three"]);
    // Resumed by an older Plyloft, which leaves the mark as it is.
    t.edit("a", |rows| {
        let mut next = rows.iter().find(|r| r.cli_session_id.as_deref() == Some("three")).unwrap().clone();
        (next.id, next.started_at, next.ended_at) = ("later".into(), now_ms(), Some(now_ms()));
        (next.open_at_quit, next.paused) = (None, None);
        rows.push(next);
    });
    assert!(t.paused("a").is_empty());
}

#[test]
fn closed_it_is_gone_for_good_and_stays_in_the_record() {
    let t = T::new();
    let ids = t.three();
    t.quit();
    close(t.cfg(), "a", &ids[..1]).unwrap();
    assert_eq!(t.paused("a"), ["two", "three"]);
    assert_eq!(reopen_offer(t.cfg(), "a").len(), 3, "the offer keeps its own rules");
    reopen_dismiss(t.cfg(), "a").unwrap();
    t.quit();
    assert_eq!(t.paused("a"), ["two", "three"]);
    assert_eq!(list(t.cfg(), "a").len(), 3);

    // One that crashed has no end: closing it holds all the same.
    let four = t.open("a", "p", "four");
    t.crash();
    close(t.cfg(), "a", &[four]).unwrap();
    t.quit();
    assert_eq!(t.paused("a"), ["two", "three"]);
    // Opened again and left open, it is.
    t.open("a", "p", "one");
    t.quit();
    assert_eq!(t.paused("a"), ["two", "three", "one"]);
}

#[test]
fn only_what_can_go_on_is_listed_and_listing_writes_nothing() {
    let t = T::new();
    t.three();
    // Used but never matched: the person picks its conversation.
    let hint = record_start(t.cfg(), "a", "cx", SessionKind::Codex, &t.cwd(), None).unwrap();
    rename("cx", "The Codex one").unwrap();
    record_start(t.cfg(), "a", "blank", SessionKind::Codex, &t.cwd(), None).unwrap();
    t.crash();
    std::fs::remove_file(t.transcript("two")).unwrap();
    let before = std::fs::read(path_for(t.cfg(), "a")).unwrap();
    assert_eq!(t.paused("a"), ["one", "three", hint.as_str()]);
    assert!(t.paused("nobody").is_empty());
    assert_eq!(std::fs::read(path_for(t.cfg(), "a")).unwrap(), before);
    t.edit("a", |rows| rows.iter_mut().for_each(|r| r.cwd = "/not/there".into()));
    assert!(t.paused("a").is_empty());
}

#[test]
fn a_record_from_before_the_field_loads_and_its_open_chats_are_paused() {
    let t = T::new();
    t.three();
    t.quit();
    let path = path_for(t.cfg(), "a");
    let mut v: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    for row in v["sessions"].as_array_mut().unwrap() {
        assert_eq!(row.as_object_mut().unwrap().remove("paused"), Some(json!(true)));
    }
    v["sessions"][2]["paused"] = json!({ "later": 1 });
    std::fs::write(&path, serde_json::to_vec(&v).unwrap()).unwrap();
    let old = load(&path).file;
    assert!(old.sessions.iter().all(|r| r.paused.is_none()), "absent, or in a shape of a later Plyloft");
    assert!(serde_json::to_value(&old.sessions[0]).unwrap().get("paused").is_none(), "absent when unset");
    assert_eq!(t.paused("a"), ["one", "two", "three"]);
    // Its offer put away in this first launch, and a quit.
    reopen_dismiss(t.cfg(), "a").unwrap();
    assert_eq!(t.paused("a"), ["one", "two", "three"]);
    t.quit();
    assert_eq!(t.paused("a"), ["one", "two", "three"]);
}

#[test]
fn a_quit_with_the_offer_unanswered_keeps_an_older_record_s_chats() {
    let t = T::new();
    t.three();
    t.quit();
    // More than a week ago: the offer isn't carried over, the chats are.
    let ago = now_ms() - (CARRY_DAYS + 1) * DAY_MS;
    t.edit("a", |rows| rows.iter_mut().for_each(|r| (r.paused, r.ended_at) = (None, Some(ago))));
    t.quit();
    assert!(reopen_offer(t.cfg(), "a").is_empty());
    assert_eq!(t.paused("a"), ["one", "two", "three"]);
}

/// Its own chats are there as the record has them, the next project's as
/// ever, and nobody looks at the same disk twice at once.
#[test]
fn a_disk_that_is_gone_holds_no_project_and_hides_no_chat() {
    let t = T::new();
    t.open("a", "one", "one");
    t.open("b", "two", "two");
    let far = "/nowhere/on/a/disk";
    t.quit();
    t.edit("a", |rows| rows[0].cwd = far.into());
    let homes = CliHomes { claude: Some(t.claude.path().into()), codex: None };
    let (free, held) = std::sync::mpsc::channel::<()>();
    let held = parking_lot::Mutex::new(held);
    let both = ["a".to_string(), "b".to_string()];
    let from = Instant::now();
    let is_there = move |p: &Path| if p == Path::new(far) { let _ = held.lock().recv(); false } else { p.is_dir() };
    let found = paused_where(t.cfg(), &both, &homes, is_there);
    assert!(from.elapsed() < LOOK + Duration::from_secs(1));
    assert_eq!((found["a"].len(), found["a"][0].not_checked), (1, true));
    assert_eq!((found["b"].len(), found["b"][0].not_checked), (1, false));
    let again = Instant::now();
    let found = paused_where(t.cfg(), &both, &homes, move |p| p != Path::new(far) && p.is_dir());
    assert!(again.elapsed() < LOOK / 2);
    assert_eq!((found["a"].len(), found["b"].len()), (1, 1));
    // The disk answers: that folder isn't there.
    free.send(()).unwrap();
    let until = Instant::now() + Duration::from_secs(5);
    while !t.paused("a").is_empty() {
        assert!(Instant::now() < until, "the project is never looked at again");
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// An orchestrator's that was turned off while it was paused is only read, in
/// History: not a chat to resume, also where the disk doesn't answer.
#[test]
fn an_orchestrator_turned_off_while_paused_is_no_chat_to_resume() {
    let t = T::new();
    t.three();
    crate::orchestrator::note(t.cfg(), "two").unwrap();
    t.quit();
    assert_eq!(t.paused("a"), ["one", "three"]);
    let homes = CliHomes { claude: Some(t.claude.path().into()), codex: None };
    let slow = |p: &Path| { std::thread::sleep(LOOK + Duration::from_millis(300)); p.is_dir() };
    let found = paused_where(t.cfg(), &["a".to_string()], &homes, slow);
    let its: Vec<_> = found["a"].iter().map(|s| (s.session.row.cli_session_id.as_deref(), s.not_checked)).collect();
    assert_eq!(its, [(Some("one"), true), (Some("three"), true)]);
}

/// The window asks again while the first answer is on its way (a project was
/// opened): the second one looks too, once the first is done.
#[test]
fn two_readings_at_once_both_look() {
    let t = T::new();
    t.open("a", "one", "one");
    t.quit();
    let homes = CliHomes { claude: Some(t.claude.path().into()), codex: None };
    let ask = || {
        let slow = |p: &Path| {
            std::thread::sleep(Duration::from_millis(150));
            p.is_dir()
        };
        paused_where(t.cfg(), &["a".to_string()], &homes, slow)["a"][0].not_checked
    };
    let both = std::thread::scope(|s| {
        let first = s.spawn(ask);
        std::thread::sleep(Duration::from_millis(50));
        [ask(), first.join().unwrap()]
    });
    assert_eq!(both, [false, false]);
}
