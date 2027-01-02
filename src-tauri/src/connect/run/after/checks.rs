use super::super::super::tests::fixture;
use super::super::{Limits, Place, Run, Slot, Used};
use super::*;

const SCRIPT: &str = "check.sh";

/// A project as the checks see it, without the app.
struct Project {
    pipeline: Mutex<Vec<VerifyKind>>,
    allowed: AtomicBool,
    line: CheckQueue,
    free: Mutex<Option<u64>>,
}
impl Means for Project {
    fn pipeline(&self, _: &str) -> Vec<VerifyKind> {
        self.pipeline.lock().clone()
    }
    fn allowed(&self, _: &str, _: &[VerifyKind]) -> bool {
        self.allowed.load(Ordering::SeqCst)
    }
    fn line(&self) -> Option<CheckQueue> {
        Some(self.line.clone())
    }
    fn free(&self, _: &Path) -> Option<u64> {
        *self.free.lock()
    }
}

fn git(at: &Path, args: &[&str]) -> String {
    let done = crate::platform::git_command(at)
        .args(["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"])
        .args(args)
        .output()
        .unwrap();
    assert!(done.status.success(), "{args:?}: {}", String::from_utf8_lossy(&done.stderr));
    String::from_utf8_lossy(&done.stdout).trim().to_owned()
}

/// `a` leads, `d` works in a copy of its own, `f` reviews. `b` is outside.
struct Team {
    hub: Hub,
    project: Arc<Project>,
    folders: Vec<tempfile::TempDir>,
    _env: std::sync::MutexGuard<'static, ()>,
}
impl Team {
    fn new(check: &str) -> Self {
        let env = crate::shell_env::lock_for_test();
        crate::shell_env::init();
        let folders: Vec<_> = (0..4).map(|_| tempfile::tempdir().unwrap()).collect();
        for dir in &folders {
            let at = dir.path();
            git(at, &["init", "-q", "-b", "main"]);
            std::fs::write(at.join(SCRIPT), check).unwrap();
            std::fs::write(at.join("a.txt"), "one\n").unwrap();
            std::fs::write(at.join(".gitignore"), "ran\npid\n").unwrap();
            git(at, &["add", "."]);
            git(at, &["commit", "-qm", "first"]);
        }
        let mut room = fixture();
        for (peer, dir) in room.nodes.iter_mut().zip(&folders) {
            peer.cwd = dir.path().to_string_lossy().into_owned();
        }
        room.orchestrate("a", "Team", ["d", "f"].map(|id| Member { id: id.into(), tasks: true }).into()).unwrap();
        let slot = |provider: &str, part, chat: &str| {
            let mut slot = Slot::new(provider, part);
            (slot.state, slot.chat, slot.linked) = (SlotState::On, Some(chat.into()), true);
            slot
        };
        let mut run = Run {
            id: id(),
            goal: "Ship it".into(),
            started_at: now(),
            on: false,
            why: None,
            limits: Limits { extra: 0, wakes: 20, hours: 4, rounds: 2 },
            used: Used::default(),
            place: Place::Copies,
            checks: true,
            trials: HashMap::new(),
            slots: vec![slot("Claude", Part::Lead, "a"), slot("Codex", Part::Worker, "d"), slot("Codex", Part::Reviewer, "f")],
            after: vec![],
            checks_ok: vec![],
            codex_commits: false,
            finished: None,
            look: vec![],
            given: 0,
            moment: Default::default(),
        };
        run.begin();
        room.run = Some(run);
        let hub = Hub::default();
        hub.0.lock().insert("w".into(), room);
        let project = Arc::new(Project {
            pipeline: Mutex::new(vec![VerifyKind::Script { path: SCRIPT.into() }]),
            allowed: AtomicBool::new(true),
            line: CheckQueue::new(1),
            free: Mutex::new(None),
        });
        Self { hub, project, folders, _env: env }
    }
    fn with<T>(&self, f: impl FnOnce(&mut Room) -> T) -> T {
        f(self.hub.0.lock().get_mut("w").unwrap())
    }
    fn run<T>(&self, f: impl FnOnce(&mut Run) -> T) -> T {
        self.with(|room| f(room.run.as_mut().unwrap()))
    }
    /// The copy of the chat that works.
    fn copy(&self) -> &Path {
        self.folders[2].path()
    }
    fn write(&self, name: &str, text: &str) {
        std::fs::write(self.copy().join(name), text).unwrap();
    }
    fn commit(&self, name: &str, text: &str) -> String {
        self.write(name, text);
        git(self.copy(), &["add", "-A"]);
        git(self.copy(), &["commit", "-qm", "work"]);
        self.head()
    }
    fn head(&self) -> String {
        git(self.copy(), &["rev-parse", "HEAD"])
    }
    /// Handed over as the transport does, and accepted.
    fn take(&self, chat: &str, key: &str) {
        let start = self.hub.task_start("w", key);
        self.with(|room| {
            let item = room.items.iter_mut().find(|x| x.id == key).unwrap();
            item.start = start.clone();
            Room::task_received(item);
            room.run_handed(key, start.as_deref());
            room.report_task(chat, key, "accepted", "on it", None).unwrap();
        });
    }
    fn give(&self, text: &str) -> String {
        let key = self.with(|room| room.assign("a", vec!["d".into()], text)).unwrap()[0].0.clone();
        self.take("d", &key);
        key
    }
    fn report(&self, chat: &str, key: &str, stage: &str, text: &str, verdict: Option<&str>) {
        self.with(|room| room.report_task(chat, key, stage, text, verdict)).unwrap();
    }
    fn done(&self, key: &str) {
        self.report("d", key, "completed", "All done", None);
    }
    fn look(&self) {
        let means: Arc<dyn Means> = self.project.clone();
        step_with(&self.hub, "w", &means);
    }
    fn after(&self, task: &str) -> After {
        self.run(|run| run.after.iter().find(|a| a.task == task).unwrap().clone())
    }
    fn until(&self, what: &str, task: &str, f: impl Fn(&After) -> bool) -> After {
        let end = Instant::now() + Duration::from_secs(40);
        loop {
            let a = self.after(task);
            if f(&a) {
                return a;
            }
            assert!(Instant::now() < end, "{what}: {a:?}");
            // Not the waits meant for a real chat.
            MEMOS.lock().entry(task.into()).and_modify(|m| m.not_before = None);
            self.look();
            std::thread::sleep(Duration::from_millis(10));
        }
    }
    fn stage(&self, task: &str, stage: Stage) -> After {
        self.until(&format!("{stage:?}"), task, |a| a.stage == stage)
    }
    /// The next fix or review, taken by its chat.
    fn next(&self, task: &str, stage: Stage) -> (String, String) {
        let key = self.stage(task, stage).now.unwrap();
        self.take(if stage == Stage::Fixing { "d" } else { "f" }, &key);
        let text = self.with(|room| room.items.iter().find(|x| x.id == key).unwrap().text.clone());
        (key, text)
    }
    fn notes(&self) -> Vec<Item> {
        self.with(|room| room.items.iter().filter(|x| x.kind == "note").cloned().collect())
    }
    /// How often the check ran.
    fn ran(&self) -> usize {
        std::fs::read_to_string(self.copy().join("ran")).unwrap_or_default().lines().count()
    }
    fn wait_for(&self, name: &str) {
        let end = Instant::now() + Duration::from_secs(40);
        while !self.copy().join(name).exists() {
            assert!(Instant::now() < end, "no {name}");
            self.look();
            std::thread::sleep(Duration::from_millis(10));
        }
    }
    /// What the person is asked to look at, once the run is over.
    fn looks(&self) -> Vec<String> {
        self.with(|room| {
            room.expire(now());
            room.run_view.as_ref().unwrap().look.iter().map(|l| l.what.clone()).collect()
        })
    }
    fn at_prompt(&self) {
        self.with(|room| room.states.insert("d".into(), (ChatState::YourTurn, now())));
    }
}

const GOOD: &str = "echo x >> ran\n";
/// Fails until the work is good.
const PICKY: &str = "echo x >> ran\ngrep -q good a.txt || { echo 'a.txt is not good'; exit 1; }\n";

#[test]
fn a_task_is_checked_and_reviewed_until_it_is_right() {
    let team = Team::new(PICKY);
    let base = team.head();
    let task = team.give("Make a.txt good");
    team.commit("a.txt", "bad\n");
    team.done(&task);
    assert!(team.notes().is_empty(), "nobody hears of it yet");
    // The check fails: it goes back with what the check printed.
    let (fix, text) = team.next(&task, Stage::Fixing);
    assert!(text.starts_with(CHECKS_FAILED) && text.contains("a.txt is not good"), "{text}");
    assert_eq!(team.after(&task).checks, Some(Checks::Failed));
    let second = team.commit("a.txt", "good\n");
    team.done(&fix);
    // Now it passes, and the other chat reads exactly that.
    let (review, text) = team.next(&task, Stage::Reviewing);
    assert!(text.contains(&format!("git diff {base}..{second}")) && text.ends_with("Make a.txt good"), "{text}");
    assert_eq!((team.after(&task).checks, team.after(&task).commit), (Some(Checks::Passed), Some(second)));
    team.report("f", &review, "completed", "b.txt is missing", Some("changes"));
    let (fix, text) = team.next(&task, Stage::Fixing);
    assert!(text.starts_with(FINDINGS) && text.ends_with("b.txt is missing"), "{text}");
    let last = team.commit("b.txt", "here\n");
    team.done(&fix);
    let (review, _) = team.next(&task, Stage::Reviewing);
    team.report("f", &review, "completed", "Good", Some("approve"));
    let a = team.stage(&task, Stage::Done);
    assert_eq!((a.checks, a.review, a.round), (Some(Checks::Passed), Some(Verdict::Approve), 2));
    assert_eq!((a.base, a.commit), (Some(base), Some(last.clone())), "the base is never replaced");
    assert_eq!(team.ran(), 3);
    let notes = team.notes();
    assert_eq!(notes.len(), 1);
    let report = notes[0].report.as_ref().unwrap();
    assert_eq!((&report.task, report.state), (&task, "completed"));
    let facts = report.facts.as_ref().unwrap();
    assert_eq!((&facts.commit, facts.uncommitted), (&Some(last), Some(0)));
    // The task, two fixes and two reviews.
    assert_eq!(team.run(|run| run.used.wakes), 5);
}

#[test]
fn once_the_rounds_are_used_the_orchestrator_hears_what_still_fails() {
    let team = Team::new(PICKY);
    let task = team.give("Make a.txt good");
    team.commit("a.txt", "bad\n");
    team.done(&task);
    for n in 0..2 {
        let (fix, _) = team.next(&task, Stage::Fixing);
        team.commit("a.txt", &format!("bad {n}\n"));
        team.done(&fix);
    }
    let a = team.stage(&task, Stage::Done);
    assert_eq!((a.checks, a.review, a.round), (Some(Checks::Failed), Some(Verdict::NotDone), 2));
    let note = &team.notes()[0];
    assert!(note.text.contains("All done") && note.text.contains("a.txt is not good"), "{}", note.text);
}

#[test]
fn findings_left_after_the_rounds_reach_the_orchestrator() {
    let team = Team::new(GOOD);
    team.run(|run| run.limits.rounds = 1);
    let task = team.give("Work");
    team.commit("a.txt", "1\n");
    team.done(&task);
    let (review, _) = team.next(&task, Stage::Reviewing);
    team.report("f", &review, "completed", "Wrong one", Some("changes"));
    let (fix, _) = team.next(&task, Stage::Fixing);
    team.commit("a.txt", "2\n");
    team.done(&fix);
    let (review, _) = team.next(&task, Stage::Reviewing);
    team.report("f", &review, "completed", "Still wrong", Some("changes"));
    let a = team.stage(&task, Stage::Done);
    assert_eq!((a.checks, a.review), (Some(Checks::Passed), Some(Verdict::Changes)));
    assert!(team.notes()[0].text.contains("Still wrong"));
}

#[test]
fn a_fix_that_changes_nothing_is_not_reviewed_again() {
    let team = Team::new(GOOD);
    let task = team.give("Work");
    team.commit("a.txt", "1\n");
    team.done(&task);
    let (review, _) = team.next(&task, Stage::Reviewing);
    team.report("f", &review, "completed", "Rename it", Some("changes"));
    let (fix, _) = team.next(&task, Stage::Fixing);
    team.report("d", &fix, "completed", "The name is the project's rule", None);
    let a = team.stage(&task, Stage::Done);
    assert_eq!((a.review, a.round), (Some(Verdict::Changes), 1));
    let text = &team.notes()[0].text;
    assert!(text.contains("the project's rule") && text.contains("Rename it"), "{text}");
}

#[test]
fn work_that_is_in_no_commit_goes_back_once_for_it() {
    let team = Team::new(GOOD);
    // From the setup of the copy, before the task.
    team.write("setup.txt", "x");
    let task = team.give("Work");
    team.write("a.txt", "two\n");
    team.write("new.txt", "x");
    team.done(&task);
    let (fix, text) = team.next(&task, Stage::Fixing);
    assert_eq!((text.as_str(), team.after(&task).round, team.ran()), (COMMIT, 1, 0));
    git(team.copy(), &["add", "a.txt", "new.txt"]);
    git(team.copy(), &["commit", "-qm", "work"]);
    team.done(&fix);
    let a = team.stage(&task, Stage::Reviewing);
    assert_eq!((a.checks, a.round), (Some(Checks::Passed), 1));
}

#[test]
fn only_a_folder_that_surely_didnt_change_skips_the_rest() {
    let team = Team::new(GOOD);
    let task = team.give("Look at it");
    team.done(&task);
    let a = team.stage(&task, Stage::Done);
    assert_eq!((a.checks, a.review, team.ran()), (None, None, 0));
    assert_eq!(team.looks(), ["noChange"], "said, not judged");
    assert_eq!(team.notes().len(), 1);
    // Taken up again after a restart, with its commit already there.
    let base = team.head();
    let task = team.give("Work");
    let head = team.commit("a.txt", "two\n");
    team.run(|run| run.after.iter_mut().find(|a| a.task == task).unwrap().resumed = true);
    team.done(&task);
    let (review, _) = team.next(&task, Stage::Reviewing);
    let a = team.after(&task);
    assert_eq!((a.checks, a.base, a.commit), (Some(Checks::Passed), Some(base), Some(head)));
    team.report("f", &review, "completed", "ok", Some("approve"));
    team.stage(&task, Stage::Done);
    // The same where the start is from after the work.
    let task = team.give("More");
    team.run(|run| run.after.iter_mut().find(|a| a.task == task).unwrap().resumed = true);
    team.done(&task);
    let a = team.stage(&task, Stage::Done);
    assert_eq!((a.checks, a.review), (Some(Checks::Passed), Some(Verdict::NotDone)), "checked, and nothing to read");
}

#[test]
fn in_a_shared_folder_nothing_is_asked_checked_or_reviewed() {
    let team = Team::new(GOOD);
    team.run(|run| run.place = Place::Project);
    let task = team.give("Work");
    team.write("a.txt", "whose?\n");
    team.done(&task);
    let a = team.stage(&task, Stage::Done);
    assert_eq!((a.checks, a.review, a.round, team.ran()), (Some(Checks::SharedFolder), Some(Verdict::NotDone), 0, 0));
    // A copy another chat was opened in too.
    team.run(|run| run.place = Place::Copies);
    team.with(|room| room.nodes[1].cwd = room.nodes[2].cwd.clone());
    let task = team.give("More");
    team.write("a.txt", "whose now?\n");
    team.done(&task);
    let a = team.stage(&task, Stage::Done);
    assert_eq!((a.checks, a.round), (Some(Checks::SharedFolder), 0));
    assert_eq!(team.run(|run| run.used.wakes), 2);
}

#[test]
fn passed_is_said_only_of_checks_that_ran() {
    let team = Team::new(GOOD);
    let claude = VerifyKind::SlashCommand { name: "ppvp".into(), args: vec![] };
    let script = VerifyKind::Script { path: SCRIPT.into() };
    team.run(|run| run.limits.wakes = 40);
    let mut n = 0;
    let mut look = |pipeline: Vec<VerifyKind>| {
        *team.project.pipeline.lock() = pipeline;
        n += 1;
        let task = team.give(&format!("Work {n}"));
        team.commit("a.txt", &format!("{n}\n"));
        team.done(&task);
        let (review, _) = team.next(&task, Stage::Reviewing);
        team.report("f", &review, "completed", "ok", Some("approve"));
        let a = team.stage(&task, Stage::Done);
        (a.checks.unwrap(), a.not_run)
    };
    assert_eq!(look(vec![]), (Checks::NoneSet, vec![]));
    assert_eq!(look(vec![claude.clone()]), (Checks::NotRun, vec!["/ppvp".to_string()]));
    *team.project.free.lock() = Some(DISK - 1);
    assert_eq!(look(vec![script.clone()]).0, Checks::NoDisk);
    *team.project.free.lock() = Some(DISK);
    team.project.allowed.store(false, Ordering::SeqCst);
    assert_eq!(look(vec![script.clone()]).0, Checks::NotAllowed);
    team.project.allowed.store(true, Ordering::SeqCst);
    team.run(|run| run.checks = false);
    assert_eq!(look(vec![script.clone()]).0, Checks::NotRun);
    assert_eq!(team.ran(), 0);
    team.run(|run| run.checks = true);
    assert_eq!(look(vec![claude, script]), (Checks::Passed, vec!["/ppvp".to_string()]));
    assert_eq!(team.ran(), 1);
}

#[test]
fn checks_the_task_changed_wait_for_the_person_each_time() {
    let team = Team::new(GOOD);
    team.run(|run| run.limits.rounds = 3);
    let task = team.give("Work");
    team.commit(SCRIPT, "echo mine >> ran\n");
    team.done(&task);
    team.stage(&task, Stage::AsksChecks);
    for _ in 0..5 {
        team.look();
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!((team.after(&task).stage, team.ran()), (Stage::AsksChecks, 0));
    team.with(|room| room.set_checks_ok(&task, true)).unwrap();
    let (review, _) = team.next(&task, Stage::Reviewing);
    assert_eq!((team.after(&task).checks, team.ran()), (Some(Checks::Passed), 1));
    team.report("f", &review, "completed", "More", Some("changes"));
    let (fix, _) = team.next(&task, Stage::Fixing);
    // The same files: the answer holds. Then others: it doesn't.
    team.commit("a.txt", "two\n");
    team.done(&fix);
    let (review, _) = team.next(&task, Stage::Reviewing);
    assert_eq!(team.ran(), 2);
    team.report("f", &review, "completed", "More", Some("changes"));
    let (fix, _) = team.next(&task, Stage::Fixing);
    team.commit(SCRIPT, "echo other >> ran\n");
    team.done(&fix);
    team.stage(&task, Stage::AsksChecks);
    team.with(|room| room.set_checks_ok(&task, false)).unwrap();
    let a = team.stage(&task, Stage::Reviewing);
    assert_eq!((a.checks, team.ran()), (Some(Checks::NotRun), 2));
}

#[test]
fn a_pause_kills_the_check_and_a_resume_starts_it_again() {
    let team = Team::new("echo x >> ran\n[ -f quick.txt ] && exit 0\n(while true; do echo x >> pid; sleep 0.05; done) &\nsleep 60\n");
    let task = team.give("Work");
    team.commit("a.txt", "two\n");
    team.done(&task);
    team.wait_for("pid");
    assert!(runs(&task) && !in_line(&task), "it runs");
    let at = Instant::now();
    team.with(|room| room.pause_run("person"));
    while team.project.line.status() != Default::default() {
        assert!(at.elapsed() < Duration::from_secs(15), "the check goes on");
        std::thread::sleep(Duration::from_millis(10));
    }
    let size = || std::fs::metadata(team.copy().join("pid")).unwrap().len();
    let before = size();
    std::thread::sleep(Duration::from_millis(400));
    assert_eq!(size(), before, "what the check started died with it");
    team.look();
    let a = team.after(&task);
    assert_eq!((a.stage, a.checks, a.round), (Stage::Checking, None, 0));
    assert!(team.notes().is_empty());
    std::fs::write(team.copy().join(".git/info/exclude"), "quick.txt\n").unwrap();
    team.write("quick.txt", "");
    team.with(|room| room.resume_run(None, HashMap::new(), HashMap::new())).unwrap();
    let a = team.stage(&task, Stage::Reviewing);
    assert_eq!((a.checks, team.ran()), (Some(Checks::Passed), 2));
}

#[test]
fn a_pause_takes_a_waiting_check_out_of_the_line() {
    let team = Team::new(GOOD);
    let (tx, rx) = std::sync::mpsc::channel();
    let other = Check { workspace_id: "other".into(), checkouts: vec![] };
    team.project.line.join(other, move |turn| drop(tx.send(turn)));
    let task = team.give("Work");
    team.commit("a.txt", "two\n");
    team.done(&task);
    team.stage(&task, Stage::Checking);
    let waiting = || serde_json::to_value(team.project.line.status()).unwrap()["waiting"].clone();
    let end = Instant::now() + Duration::from_secs(15);
    while waiting() != 1 {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(5));
    }
    assert!(in_line(&task) && !runs(&task), "it waits for its turn");
    team.with(|room| room.pause_run("person"));
    while waiting() != 0 {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(5));
    }
    drop(rx);
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(team.ran(), 0);
}

const MOVES: &str = "git -c user.name=T -c user.email=t@e -c commit.gpgsign=false commit -q --allow-empty -m moved\n";

#[test]
fn a_result_about_a_folder_that_moved_counts_for_nothing() {
    // The first run commits something, as a chat still at work would.
    let team = Team::new(&format!("echo x >> ran\n[ $(wc -l < ran) -gt 1 ] || {MOVES}"));
    let task = team.give("Work");
    team.commit("a.txt", "two\n");
    team.done(&task);
    let a = team.stage(&task, Stage::Reviewing);
    assert_eq!((a.checks, a.round, team.ran()), (Some(Checks::Passed), 0, 2));
    assert_eq!(a.commit, Some(team.head()));
}

#[test]
fn a_folder_that_never_holds_still_ends_as_not_checked() {
    let team = Team::new(&format!("echo x >> ran\n{MOVES}"));
    let task = team.give("Work");
    team.commit("a.txt", "two\n");
    team.done(&task);
    let a = team.stage(&task, Stage::Reviewing);
    assert_eq!((a.checks, a.round, team.ran()), (Some(Checks::NotRun), 0, 3));
}

#[test]
fn files_the_checks_write_are_not_the_chats() {
    let team = Team::new("echo x >> ran\necho $$ $RANDOM > report.txt\n");
    team.at_prompt();
    let task = team.give("Work");
    team.commit("a.txt", "two\n");
    team.done(&task);
    let a = team.stage(&task, Stage::Reviewing);
    assert_eq!((a.checks, a.round, team.ran()), (Some(Checks::Passed), 0, 2));
}

#[test]
fn an_approval_of_what_is_no_longer_there_is_asked_again() {
    let team = Team::new(GOOD);
    let task = team.give("Work");
    team.commit("a.txt", "two\n");
    team.done(&task);
    let (review, _) = team.next(&task, Stage::Reviewing);
    let head = team.commit("a.txt", "three\n");
    team.report("f", &review, "completed", "Good", Some("approve"));
    let a = team.until("another review", &task, |a| a.stage == Stage::Reviewing && a.now.as_ref() != Some(&review));
    assert_eq!((a.commit, a.round, a.checks, team.ran()), (Some(head), 0, Some(Checks::Passed), 2));
}

#[test]
fn a_report_that_comes_while_paused_waits_for_the_resume() {
    let team = Team::new(GOOD);
    let task = team.give("Work");
    team.commit("a.txt", "two\n");
    team.done(&task);
    let (review, _) = team.next(&task, Stage::Reviewing);
    team.with(|room| room.pause_run("person"));
    team.report("f", &review, "completed", "Not this way", Some("changes"));
    team.look();
    assert_eq!((team.after(&task).stage, team.notes().len()), (Stage::Reported, 0));
    team.with(|room| room.resume_run(None, HashMap::new(), HashMap::new())).unwrap();
    let (_, text) = team.next(&task, Stage::Fixing);
    assert!(text.ends_with("Not this way"));
    assert_eq!(team.after(&task).round, 1);
}

/// After a restart the links come back at the orchestrator's first call. Until
/// then nothing can be sent to anybody, and that isn't a refusal.
#[test]
fn nothing_is_given_up_while_the_orchestrator_is_still_coming_back() {
    // A check that fails, work in no commit, and a review: whose link waits.
    for (name, only) in [("a.txt", None), ("open.txt", None), ("a.txt", Some("f"))] {
        let team = Team::new(PICKY);
        let task = team.give("Make a.txt good");
        match (name, only) {
            ("a.txt", None) => drop(team.commit(name, "bad\n")),
            ("a.txt", _) => drop(team.commit(name, "good\n")),
            _ => team.write(name, "left out\n"),
        }
        team.done(&task);
        team.with(|room| {
            room.nodes.iter_mut().find(|p| p.id == "a").unwrap().pending_resume = true;
            let far = |id: &str| only.is_none_or(|x| x == id);
            room.edges.retain(|e| !far(&e.from) && !far(&e.to));
            let run = room.run.as_mut().unwrap();
            run.slots.iter_mut().filter(|s| s.chat.as_deref().is_some_and(far)).for_each(|s| s.linked = false);
        });
        let end = Instant::now() + Duration::from_millis(1500);
        while Instant::now() < end {
            MEMOS.lock().entry(task.clone()).and_modify(|m| m.not_before = None);
            team.look();
            std::thread::sleep(Duration::from_millis(10));
        }
        let a = team.after(&task);
        assert!(a.stage != Stage::Done && a.round == 0, "{name} {only:?}: {a:?}");
        // Its first call: the time is looked at right after it.
        team.with(|room| {
            room.nodes.iter_mut().find(|p| p.id == "a").unwrap().pending_resume = false;
            room.expire(now());
        });
        let next = if only.is_some() { Stage::Reviewing } else { Stage::Fixing };
        assert!(team.stage(&task, next).now.is_some());
    }
}

#[test]
fn a_review_nobody_does_is_said_and_one_that_can_come_is_waited_for() {
    let team = Team::new(GOOD);
    let work = |text: &str| {
        let task = team.give(text);
        team.commit("a.txt", text);
        team.done(&task);
        task
    };
    let task = work("one");
    let (review, _) = team.next(&task, Stage::Reviewing);
    team.report("f", &review, "blocked", "I can't read that commit", None);
    let a = team.after(&task);
    assert_eq!((a.stage, a.checks, a.review), (Stage::Done, Some(Checks::Passed), Some(Verdict::NotDone)));
    assert!(team.notes()[0].text.contains("I can't read that commit"));
    // Its chat waits for the person.
    team.run(|run| run.slots[2].state = SlotState::Held);
    let task = work("two");
    team.until("checked", &task, |a| a.checks == Some(Checks::Passed));
    for _ in 0..5 {
        MEMOS.lock().entry(task.clone()).and_modify(|m| m.not_before = None);
        team.look();
        std::thread::sleep(Duration::from_millis(50));
    }
    assert_eq!((team.after(&task).stage, team.ran()), (Stage::Reported, 2), "checked once, and it waits");
    team.run(|run| run.slots[2].state = SlotState::On);
    let (review, _) = team.next(&task, Stage::Reviewing);
    team.report("f", &review, "completed", "ok", Some("approve"));
    team.stage(&task, Stage::Done);
    // Nobody reviews in this team.
    team.run(|run| run.slots.retain(|s| s.part != Part::Reviewer));
    let a = team.stage(&work("three"), Stage::Done);
    assert_eq!((a.checks, a.review), (Some(Checks::Passed), Some(Verdict::NotDone)));
}

#[test]
fn a_fix_refused_or_out_of_wakes_goes_to_the_orchestrator() {
    let team = Team::new(PICKY);
    let task = team.give("Work");
    team.commit("a.txt", "bad\n");
    team.done(&task);
    let (fix, _) = team.next(&task, Stage::Fixing);
    team.report("d", &fix, "blocked", "The rule is wrong", None);
    let a = team.after(&task);
    assert_eq!((a.stage, a.checks, a.review), (Stage::Done, Some(Checks::Failed), Some(Verdict::NotDone)));
    assert!(team.notes()[0].text.contains("The rule is wrong"));
    let task = team.give("Again");
    team.commit("a.txt", "worse\n");
    team.run(|run| run.limits.wakes = run.used.wakes);
    team.done(&task);
    let a = team.stage(&task, Stage::Done);
    assert_eq!((a.checks, a.round), (Some(Checks::Failed), 0));
}

#[test]
fn work_nobody_commits_is_never_called_checked() {
    let team = Team::new(GOOD);
    let task = team.give("Work");
    team.write("a.txt", "two\n");
    team.done(&task);
    let (fix, _) = team.next(&task, Stage::Fixing);
    team.report("d", &fix, "blocked", "I may not commit", None);
    let a = team.after(&task);
    assert_eq!((a.stage, a.checks, a.review, team.ran()), (Stage::Done, Some(Checks::NotRun), Some(Verdict::NotDone), 0));
    // Still open after every round.
    let task = team.give("More");
    team.write("a.txt", "three\n");
    team.done(&task);
    for _ in 0..2 {
        let (fix, _) = team.next(&task, Stage::Fixing);
        team.done(&fix);
    }
    let a = team.stage(&task, Stage::Done);
    assert_eq!((a.checks, a.review, a.round, team.ran()), (Some(Checks::NotRun), Some(Verdict::NotDone), 2, 0));
    let facts = team.notes()[0].report.as_ref().unwrap().facts.clone().unwrap();
    assert_eq!(facts.for_agent()["uncommitted"], 1);
}

#[test]
fn a_chat_whose_work_is_looked_at_gets_only_its_fix() {
    let team = Team::new(PICKY);
    let task = team.give("Work");
    let other = team.with(|room| room.assign("a", vec!["d".into()], "Later")).unwrap()[0].0.clone();
    let may = |key: &str| team.with(|room| room.run_hands(room.items.iter().find(|x| x.id == key).unwrap(), "d"));
    team.commit("a.txt", "bad\n");
    team.done(&task);
    assert!(!may(&other));
    let fix = team.stage(&task, Stage::Fixing).now.unwrap();
    assert!(may(&fix) && !may(&other));
    team.take("d", &fix);
    team.report("d", &fix, "blocked", "no", None);
    assert!(may(&other));
}

#[test]
fn what_others_wrote_always_fits_and_holds_no_control_characters() {
    let long = "è\u{1b}[31m\r\n".repeat(4000);
    for text in [
        format!("{CHECKS_FAILED}\n\n{}\n{}", quoted(&long, 200), quoted_end(&long, QUOTED)),
        format!("{FINDINGS}\n\n{}", quoted(&long, QUOTED)),
        review_text(Some(&"a".repeat(64)), &"b".repeat(64), Some(&long)),
        review_text(None, &"b".repeat(64), None),
        COMMIT.into(),
    ] {
        assert_eq!(clean(&text, 4000).as_deref(), Ok(text.as_str()));
    }
    assert!(quoted_end(&format!("{}the end", "x".repeat(9000)), 100).ends_with("the end"));
    assert_eq!(quoted("1\r\n2\r3\r\n", 100), "1\n2\n3");
}

#[test]
fn a_no_to_changed_checks_holds_for_the_next_task_and_a_yes_too() {
    for yes in [false, true] {
        let team = Team::new(GOOD);
        let task = team.give("One");
        team.commit(SCRIPT, "echo mine >> ran\n");
        team.done(&task);
        team.stage(&task, Stage::AsksChecks);
        team.with(|room| room.set_checks_ok(&task, yes)).unwrap();
        let (review, _) = team.next(&task, Stage::Reviewing);
        team.report("f", &review, "completed", "ok", Some("approve"));
        team.stage(&task, Stage::Done);
        assert_eq!(team.ran(), usize::from(yes));
        let task = team.give("Two");
        team.commit("a.txt", "two\n");
        team.done(&task);
        let a = team.until("asked or run", &task, |a| matches!(a.stage, Stage::AsksChecks | Stage::Reviewing | Stage::Done));
        assert_eq!((a.stage, team.ran()), if yes { (Stage::Reviewing, 2) } else { (Stage::AsksChecks, 0) });
    }
}

/// Card 6.4: `npm test` of a team. Never by itself, never as a failure, and
/// the OK is for that work alone.
#[test]
fn a_command_waits_for_the_person_for_each_task_and_each_change() {
    let team = Team::new(GOOD);
    *team.project.pipeline.lock() = vec![VerifyKind::Script { path: "echo x >> ran".into() }];
    let task = team.give("One");
    team.commit("a.txt", "one more\n");
    team.done(&task);
    let a = team.stage(&task, Stage::AsksChecks);
    assert_eq!((a.commands, a.checks, team.ran()), (vec!["echo x >> ran".to_owned()], None, 0));
    team.with(|room| room.set_checks_ok(&task, true)).unwrap();
    let (review, _) = team.next(&task, Stage::Reviewing);
    assert_eq!((team.after(&task).checks, team.ran()), (Some(Checks::Passed), 1));
    team.report("f", &review, "completed", "More", Some("changes"));
    let (fix, _) = team.next(&task, Stage::Fixing);
    team.commit("a.txt", "two\n");
    team.done(&fix);
    team.stage(&task, Stage::AsksChecks);
    assert_eq!(team.ran(), 1);
    team.with(|room| room.set_checks_ok(&task, true)).unwrap();
    let (review, _) = team.next(&task, Stage::Reviewing);
    assert_eq!(team.ran(), 2);
    team.report("f", &review, "completed", "ok", Some("approve"));
    team.stage(&task, Stage::Done);
    // The next task asks for itself. A no is "not run", not "failed".
    let task = team.give("Two");
    team.commit("a.txt", "three\n");
    team.done(&task);
    team.stage(&task, Stage::AsksChecks);
    team.with(|room| room.set_checks_ok(&task, false)).unwrap();
    let a = team.stage(&task, Stage::Reviewing);
    assert_eq!((a.checks, team.ran()), (Some(Checks::NotRun), 2));
}

#[test]
fn a_step_that_wasnt_run_is_among_the_things_to_look_at() {
    let team = Team::new(GOOD);
    *team.project.pipeline.lock() = vec![VerifyKind::SlashCommand { name: "ppvp".into(), args: vec![] }, VerifyKind::Script { path: SCRIPT.into() }];
    let task = team.give("One");
    team.commit("a.txt", "x\n");
    team.done(&task);
    let (review, _) = team.next(&task, Stage::Reviewing);
    team.report("f", &review, "completed", "ok", Some("approve"));
    let a = team.stage(&task, Stage::Done);
    assert_eq!((a.checks, a.not_run), (Some(Checks::Passed), vec!["/ppvp".to_owned()]));
    assert_eq!(team.looks(), ["checksNotRun"]);
}

#[test]
fn checks_the_person_left_out_are_nothing_to_look_at() {
    let team = Team::new(GOOD);
    team.run(|run| (run.checks, run.limits.wakes) = (false, 40));
    let mut n = 0;
    let mut one = |pipeline: Vec<VerifyKind>| {
        *team.project.pipeline.lock() = pipeline;
        n += 1;
        let task = team.give(&format!("Work {n}"));
        team.commit("a.txt", &format!("{n}\n"));
        team.done(&task);
        let (review, _) = team.next(&task, Stage::Reviewing);
        team.report("f", &review, "completed", "ok", Some("approve"));
        let a = team.stage(&task, Stage::Done);
        (a.checks.unwrap(), a.not_run)
    };
    let script = VerifyKind::Script { path: SCRIPT.into() };
    assert_eq!(one(vec![script.clone()]), (Checks::NotRun, vec![]));
    assert_eq!(team.looks(), Vec::<String>::new());
    // The sheet had nothing to untick: it is said as it is.
    assert_eq!(one(vec![]).0, Checks::NoneSet);
    assert_eq!(team.looks(), Vec::<String>::new());
    let claude = VerifyKind::SlashCommand { name: "ppvp".into(), args: vec![] };
    assert_eq!(one(vec![claude]), (Checks::NotRun, vec!["/ppvp".to_owned()]));
    assert_eq!(team.looks(), ["checksNotRun"]);
    assert_eq!(team.ran(), 0);
}

#[test]
fn work_left_open_is_still_looked_at_where_the_checks_were_left_out() {
    for (pipeline, checks) in [(vec![VerifyKind::Script { path: SCRIPT.into() }], Checks::NotRun), (vec![], Checks::NoneSet)] {
        let team = Team::new(GOOD);
        team.run(|run| run.checks = false);
        *team.project.pipeline.lock() = pipeline;
        let task = team.give("Work");
        team.write("a.txt", "three\n");
        team.done(&task);
        for _ in 0..2 {
            let (fix, _) = team.next(&task, Stage::Fixing);
            team.done(&fix);
        }
        assert_eq!(team.stage(&task, Stage::Done).checks, Some(checks));
        assert_eq!(team.looks(), ["noChange"]);
    }
}

#[test]
fn a_shared_folder_and_checks_asked_for_are_looked_at_as_before() {
    for (place, checks) in [(Place::Project, false), (Place::Copies, true)] {
        let team = Team::new(GOOD);
        team.run(|run| (run.place, run.checks) = (place, checks));
        *team.project.free.lock() = Some(DISK - 1);
        let task = team.give("Work");
        team.commit("a.txt", "two\n");
        team.done(&task);
        if checks {
            let (review, _) = team.next(&task, Stage::Reviewing);
            team.report("f", &review, "completed", "ok", Some("approve"));
        }
        team.stage(&task, Stage::Done);
        assert!(team.looks().contains(&"checksNotRun".to_owned()));
    }
}

#[test]
fn work_that_isnt_in_the_copy_is_never_done_in_silence() {
    // On another branch.
    let team = Team::new(PICKY);
    let task = team.give("One");
    git(team.copy(), &["checkout", "-qb", "side"]);
    team.commit("a.txt", "bad\n");
    git(team.copy(), &["checkout", "-q", "main"]);
    team.done(&task);
    team.stage(&task, Stage::Done);
    assert_eq!(team.looks(), ["noChange"]);
    // In a file git was told to ignore.
    let task = team.give("Two");
    std::fs::write(team.copy().join(".git/info/exclude"), "secret.txt\n").unwrap();
    team.write("secret.txt", "left out");
    team.done(&task);
    team.stage(&task, Stage::Done);
    assert_eq!(team.looks(), ["noChange", "noChange"]);
}

#[test]
fn failed_checks_dont_vanish_when_the_work_is_taken_back() {
    let team = Team::new(PICKY);
    let base = team.head();
    let task = team.give("One");
    team.commit("a.txt", "bad\n");
    team.done(&task);
    let (fix, _) = team.next(&task, Stage::Fixing);
    git(team.copy(), &["reset", "-q", "--hard", &base]);
    team.done(&fix);
    // The checks run on what is there now, and fail there too.
    let (fix, _) = team.next(&task, Stage::Fixing);
    team.done(&fix);
    let a = team.stage(&task, Stage::Done);
    assert_eq!((a.checks, a.round), (Some(Checks::Failed), 2));
    assert_eq!(team.looks(), ["noChange", "checksFailed"]);
}

// The person's two answers to a task that stopped (`block.rs`).
use super::super::block::{Block, Way, CHANGED, GONE};

impl Team {
    fn blocks(&self) -> Vec<Block> {
        self.with(|room| room.blocks(room.run.as_ref().unwrap()))
    }
    fn block(&self) -> Block {
        let mut all = self.blocks();
        assert_eq!(all.len(), 1, "{all:?}");
        all.remove(0)
    }
    /// A task the reviewer still has findings on, with no round left.
    fn stopped(&self, text: &str) -> String {
        self.run(|run| run.limits.rounds = 1);
        let task = self.give(text);
        self.commit("a.txt", "1\n");
        self.done(&task);
        let (review, _) = self.next(&task, Stage::Reviewing);
        self.report("f", &review, "completed", "Wrong one", Some("changes"));
        let (fix, _) = self.next(&task, Stage::Fixing);
        self.commit("a.txt", "2\n");
        self.done(&fix);
        let (review, _) = self.next(&task, Stage::Reviewing);
        self.report("f", &review, "completed", "b.txt is missing", Some("changes"));
        self.stage(&task, Stage::Done);
        task
    }
    fn settle(&self, task: &str, way: Way) {
        let block = self.block();
        assert_eq!((block.task.as_str(), block.can.contains(&way)), (task, true));
        self.hub.unblock("w", task, &block.mark, way).unwrap();
    }
}

#[test]
fn one_more_try_is_one_more_fix_of_that_task_looked_at_like_any_other() {
    let team = Team::new(GOOD);
    let task = team.stopped("Work");
    let block = team.block();
    assert_eq!((block.what, block.round, block.rounds, block.found.as_deref()), ("findings", 1, 1, Some("b.txt is missing")));
    assert_eq!(block.can, [Way::Again, Way::Take]);
    let used = team.run(|run| run.used.wakes);
    team.settle(&task, Way::Again);
    assert_eq!(team.run(|run| run.used.wakes), used + 1, "it uses the plan");
    assert!(team.blocks().is_empty());
    let (fix, text) = team.next(&task, Stage::Fixing);
    assert!(text.starts_with(FINDINGS) && text.ends_with("b.txt is missing"), "{text}");
    // Not good yet: the person is asked again, and nothing goes on by itself.
    team.commit("b.txt", "half\n");
    team.done(&fix);
    let (review, _) = team.next(&task, Stage::Reviewing);
    team.report("f", &review, "completed", "b.txt is half done", Some("changes"));
    let a = team.stage(&task, Stage::Done);
    assert_eq!((a.round, a.review, a.taken), (2, Some(Verdict::Changes), false));
    let second = team.block();
    assert_eq!((second.round, second.rounds, second.found.as_deref()), (2, 2, Some("b.txt is half done")));
    assert_ne!(second.mark, block.mark);
    team.settle(&task, Way::Again);
    let (fix, _) = team.next(&task, Stage::Fixing);
    team.commit("b.txt", "whole\n");
    team.done(&fix);
    let (review, _) = team.next(&task, Stage::Reviewing);
    team.report("f", &review, "completed", "Good", Some("approve"));
    let a = team.stage(&task, Stage::Done);
    assert_eq!((a.checks, a.review), (Some(Checks::Passed), Some(Verdict::Approve)));
    assert!(team.blocks().is_empty() && team.looks().is_empty());
    // Only that task got more.
    let other = team.give("Other");
    assert_eq!(team.after(&other).more, 0);
}

#[test]
fn checks_that_still_fail_go_back_once_more_with_what_they_printed() {
    let team = Team::new(PICKY);
    team.run(|run| run.limits.rounds = 1);
    let task = team.give("Make a.txt good");
    team.commit("a.txt", "bad\n");
    team.done(&task);
    let (fix, _) = team.next(&task, Stage::Fixing);
    team.commit("a.txt", "worse\n");
    team.done(&fix);
    team.stage(&task, Stage::Done);
    let block = team.block();
    assert!(block.what == "checksFailed" && block.found.unwrap().contains("a.txt is not good"));
    team.settle(&task, Way::Again);
    let (fix, text) = team.next(&task, Stage::Fixing);
    assert!(text.starts_with(CHECKS_FAILED) && text.contains("a.txt is not good"), "{text}");
    team.commit("a.txt", "good\n");
    team.done(&fix);
    let (review, _) = team.next(&task, Stage::Reviewing);
    team.report("f", &review, "completed", "Good", Some("approve"));
    assert_eq!(team.stage(&task, Stage::Done).checks, Some(Checks::Passed));
}

#[test]
fn work_taken_as_it_is_closes_without_an_approval_and_the_orchestrator_hears_that() {
    let team = Team::new(GOOD);
    let task = team.stopped("Work");
    let used = team.run(|run| run.used.wakes);
    team.settle(&task, Way::Take);
    let a = team.after(&task);
    assert_eq!((a.stage, a.taken, a.review, a.round), (Stage::Done, true, Some(Verdict::Changes), 1), "never an approval");
    assert_eq!(team.run(|run| run.used.wakes), used);
    assert!(team.blocks().is_empty() && team.looks().is_empty());
    let said = team.with(|room| room.after_for_agent(&task)).unwrap();
    assert_eq!((&said["takenAsIs"], &said["review"]), (&serde_json::json!(true), &serde_json::json!("changes")));
    let notes = team.notes();
    assert!(notes.iter().any(|n| n.text.contains("not approved") && n.text.contains(&task)), "the orchestrator wasn't told");
    // Nobody works on it again by itself.
    for _ in 0..3 {
        team.look();
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(team.after(&task).stage, Stage::Done);
}

#[test]
fn an_answer_is_about_one_block_and_is_turned_down_once_it_moved() {
    let team = Team::new(GOOD);
    let task = team.stopped("Work");
    let block = team.block();
    let answer = |way| team.hub.unblock("w", &task, &block.mark, way);
    let refused = |why: &str, what: &str| {
        for way in [Way::Again, Way::Take] {
            let before = team.after(&task);
            assert_eq!(answer(way).unwrap_err(), why, "{what} {way:?}");
            assert_eq!(team.after(&task), before, "{what}");
        }
    };
    assert_eq!(team.hub.unblock("w", &task, "another", Way::Take).unwrap_err(), CHANGED);
    // A commit made since.
    let commit = team.head();
    let since = team.commit("c.txt", "by hand\n");
    assert_eq!(answer(Way::Take).unwrap_err(), CHANGED);
    let after = team.after(&task);
    assert_eq!((after.commit.as_deref(), after.at.as_deref()), (Some(commit.as_str()), Some(since.as_str())));
    assert!(team.block().moved && team.block().mark != block.mark);
    refused(CHANGED, "another commit");
    // Back where it was: that is shown first too.
    git(team.copy(), &["reset", "-q", "--hard", &commit]);
    assert_eq!(team.hub.unblock("w", &task, &team.block().mark, Way::Take).unwrap_err(), CHANGED);
    assert!(!team.block().moved);
    let block = team.block();
    let answer = |way| team.hub.unblock("w", &task, &block.mark, way);
    let refused = |why: &str, what: &str| {
        for way in [Way::Again, Way::Take] {
            let before = team.after(&task);
            assert_eq!(answer(way).unwrap_err(), why, "{what} {way:?}");
            assert_eq!(team.after(&task), before, "{what}");
        }
    };
    // Paused, and never turned on by an answer.
    team.with(|room| room.pause_run("person"));
    assert!(team.blocks().is_empty());
    refused(CHANGED, "paused");
    assert!(team.run(|run| !run.on));
    team.with(|room| room.resume_run(None, HashMap::new(), HashMap::new())).unwrap();
    team.run(|run| run.slots.iter_mut().for_each(|s| s.linked = true));
    assert_eq!(team.block().mark, block.mark, "the same block after Resume");
    // The same chat has other work now.
    let next = team.give("Next");
    refused(CHANGED, "another task");
    assert_eq!(team.block().can, [Way::Take]);
    assert_eq!(team.hub.unblock("w", &task, &team.block().mark, Way::Again).unwrap_err(), "This task can’t have another try now.");
    // That one is still the person's to take, and once.
    let mark = team.block().mark;
    team.hub.unblock("w", &task, &mark, Way::Take).unwrap();
    assert_eq!(team.hub.unblock("w", &task, &mark, Way::Take).unwrap_err(), GONE);
    refused(GONE, "taken");
    assert_eq!(team.after(&next).stage, Stage::Working);
    team.with(Room::end_run);
    assert_eq!(answer(Way::Take).unwrap_err(), GONE);
}

/// Turned down once, and taken at the second reading.
fn taken_at_the_second_reading(team: &Team, task: &str) {
    let first = team.block();
    assert!(!first.moved);
    assert_eq!(team.hub.unblock("w", task, &first.mark, Way::Take).unwrap_err(), CHANGED);
    let second = team.block();
    assert!(second.moved && second.mark != first.mark);
    team.settle(task, Way::Take);
    assert!(team.after(task).taken && team.blocks().is_empty());
}

#[test]
fn a_fix_that_committed_and_then_reported_blocked_can_still_be_taken() {
    let team = Team::new(GOOD);
    let task = team.give("Work");
    team.commit("a.txt", "1\n");
    team.done(&task);
    let (review, _) = team.next(&task, Stage::Reviewing);
    team.report("f", &review, "completed", "b.txt is missing", Some("changes"));
    let (fix, _) = team.next(&task, Stage::Fixing);
    team.commit("a.txt", "2\n");
    team.report("d", &fix, "blocked", "I can't go on", None);
    assert_eq!(team.stage(&task, Stage::Done).review, Some(Verdict::Changes));
    taken_at_the_second_reading(&team, &task);
}

#[test]
fn a_task_whose_chat_committed_other_work_can_still_be_taken() {
    let team = Team::new(GOOD);
    let task = team.stopped("Work");
    let next = team.give("Next");
    team.commit("next.txt", "1\n");
    taken_at_the_second_reading(&team, &task);
    assert_eq!(team.after(&next).stage, Stage::Working);
}

#[test]
fn one_more_try_is_one_fix_also_when_the_usual_ones_were_not_all_used() {
    let team = Team::new(GOOD);
    let task = team.stopped("Work");
    team.run(|run| run.limits.rounds = 3);
    team.settle(&task, Way::Again);
    assert_eq!((team.after(&task).more, team.after(&task).round), (0, 2));
    let (fix, _) = team.next(&task, Stage::Fixing);
    team.report("d", &fix, "blocked", "no", None);
    team.stage(&task, Stage::Done);
    // At the last of the usual ones the task gets one of its own.
    team.run(|run| run.limits.rounds = 2);
    team.settle(&task, Way::Again);
    assert_eq!((team.after(&task).more, team.after(&task).round), (1, 3));
}

#[test]
fn the_longest_report_is_shown_whole_and_goes_back_whole() {
    let team = Team::new(GOOD);
    let task = team.stopped("Work");
    team.settle(&task, Way::Again);
    let (fix, _) = team.next(&task, Stage::Fixing);
    team.commit("b.txt", "half\n");
    team.done(&fix);
    let (review, _) = team.next(&task, Stage::Reviewing);
    let long = "x".repeat(SAID);
    let report = |text: &str| team.with(|room| room.report_task("f", &review, "completed", text, Some("changes")));
    assert!(report(&format!("{long}x")).is_err(), "no report is longer");
    report(&long).unwrap();
    team.stage(&task, Stage::Done);
    let block = team.block();
    assert_eq!((block.found.as_deref(), block.too_long), (Some(long.as_str()), false));
    team.settle(&task, Way::Again);
    let (_, text) = team.next(&task, Stage::Fixing);
    assert!(text.ends_with(&format!("\n\n{long}")) && !text.contains(CUT));
}

#[test]
fn a_text_longer_than_a_message_is_not_shown_in_part_and_says_it_is_cut() {
    let team = Team::new(GOOD);
    let task = team.stopped("Work");
    team.run(|run| run.after[0].found = Some("b.txt is missing. ".repeat(600)));
    let block = team.block();
    assert_eq!((block.found, block.too_long), (None, true));
    team.settle(&task, Way::Again);
    let (_, text) = team.next(&task, Stage::Fixing);
    assert!(text.contains("b.txt is missing. ") && text.ends_with(&format!("…{CUT}")), "{text}");
    assert!([true, false].iter().all(|by| fix_text(*by, &"è".repeat(9000)).len() <= 4000));
}

#[test]
fn the_orchestrators_note_says_when_plyloft_cut_what_was_found() {
    let team = Team::new(GOOD);
    team.run(|run| (run.limits.rounds, run.limits.wakes) = (0, 40));
    let head = "The findings the review still has:\n";
    let fits = SAID / 2 - head.len();
    let mut n = 0;
    let mut note = |said: &str, found: &str| {
        n += 1;
        let task = team.give(&format!("Work {n}"));
        team.commit("a.txt", &format!("{n}\n"));
        team.report("d", &task, "completed", said, None);
        let (review, _) = team.next(&task, Stage::Reviewing);
        team.report("f", &review, "completed", found, Some("changes"));
        team.stage(&task, Stage::Done);
        let text = team.notes()[0].text.clone();
        let (first, rest) = text.split_once('\n').unwrap();
        assert!(first.contains(&task) && rest.len() <= SAID);
        rest.to_owned()
    };
    for whole in ["x".repeat(fits), "è".repeat(fits / 2)] {
        assert_eq!(note("All done", &whole), format!("All done\n\n{head}{whole}"));
    }
    // The last two start one byte apart: in one of them the cut falls inside an è.
    for long in ["x".repeat(fits + 1), "è".repeat(fits / 2 + 1), format!("x{}", "è".repeat(fits / 2 + 1))] {
        let note = note("All done", &long);
        let kept = note.strip_prefix(&format!("All done\n\n{head}")).and_then(|t| t.strip_suffix(&format!("…{SHORTENED}"))).unwrap();
        assert!(long.starts_with(kept));
        assert!((SAID / 2 - 1..=SAID / 2).contains(&(note.len() - "All done\n\n".len())));
    }
    // What the chat said itself is cut in the same way.
    let note = note(&"è".repeat(SAID / 2), "More");
    assert!(note.ends_with(&format!("…{SHORTENED}\n\n{head}More")));
}

#[test]
fn the_orchestrators_note_keeps_the_end_of_a_failed_check() {
    let head = "The last check that failed:\ncheck.sh\n";
    let fits = SAID / 2 - head.len();
    let whole = "x".repeat(fits);
    assert_eq!(failed_words(&format!("check.sh\n{whole}")), format!("{head}{whole}"));
    // One byte apart: in one of the two the cut falls inside an è.
    for last in ["a.txt is wrong", "a.txt is wrong!"] {
        for long in ["è".repeat(fits / 2), "è".repeat(QUOTED / 2)] {
            let words = failed_words(&format!("check.sh\n{long}\n{last}"));
            let kept = words.strip_prefix(&format!("{head}{ONLY_END}\n…")).unwrap();
            assert!(format!("{long}\n{last}").ends_with(kept) && kept.ends_with(&format!("è\n{last}")));
            assert!((SAID / 2 - 1..=SAID / 2).contains(&words.len()));
            assert_eq!(shortened(&words, SAID / 2), words, "it isn't cut again");
        }
    }
    let team = Team::new("echo x >> ran\ncat a.txt\necho 'a.txt is wrong'\nexit 1\n");
    team.run(|run| run.limits.rounds = 0);
    let task = team.give("Work");
    team.commit("a.txt", &"è".repeat(SAID));
    team.done(&task);
    assert_eq!(team.stage(&task, Stage::Done).checks, Some(Checks::Failed));
    let text = team.notes()[0].text.clone();
    assert!(text.contains(ONLY_END) && text.contains("a.txt is wrong") && !text.contains(SHORTENED), "{text}");
}

#[test]
fn findings_stay_open_when_they_cannot_be_looked_for_again() {
    let team = Team::new(GOOD);
    let task = team.stopped("Work");
    team.run(|run| run.after[0].found = None);
    team.settle(&task, Way::Again);
    let (review, _) = team.next(&task, Stage::Reviewing);
    team.report("f", &review, "blocked", "I can't read that commit", None);
    assert_eq!(team.stage(&task, Stage::Done).review, Some(Verdict::Changes));
    assert_eq!(team.block().what, "findings");
    assert_eq!(team.looks(), ["findings"]);
}

#[test]
fn two_presses_together_are_one_more_try() {
    let team = Team::new(GOOD);
    let task = team.stopped("Work");
    let mark = team.block().mark;
    let done = std::thread::scope(|s| {
        let press = || s.spawn(|| team.hub.unblock("w", &task, &mark, Way::Again).is_ok());
        [press(), press()].map(|t| t.join().unwrap())
    });
    assert_eq!(done.iter().filter(|ok| **ok).count(), 1);
    assert_eq!((team.after(&task).more, team.after(&task).round), (1, 2));
}

#[test]
fn without_turns_or_with_its_chat_gone_there_is_no_other_try() {
    let team = Team::new(GOOD);
    let task = team.stopped("Work");
    let wakes = team.run(|run| std::mem::replace(&mut run.limits.wakes, run.used.wakes));
    assert_eq!(team.block().can, [Way::Take]);
    team.run(|run| run.limits.wakes = wakes);
    assert_eq!(team.block().can.len(), 2);
    team.run(|run| (run.slots[1].state, run.slots[1].chat) = (SlotState::Gone, None));
    assert_eq!(team.block().can, [Way::Take]);
    team.settle(&task, Way::Take);
    assert!(team.after(&task).taken);
}

#[test]
fn what_was_found_is_looked_for_again_once_a_restart_lost_it() {
    let team = Team::new(GOOD);
    let task = team.stopped("Work");
    team.run(|run| run.after[0].found = None);
    assert_eq!(team.block().found, None);
    team.settle(&task, Way::Again);
    // The same commit is read again, then it goes back.
    let (review, _) = team.next(&task, Stage::Reviewing);
    team.report("f", &review, "completed", "b.txt is missing", Some("changes"));
    let (_, text) = team.next(&task, Stage::Fixing);
    assert!(text.ends_with("b.txt is missing"), "{text}");
    assert_eq!(team.after(&task).round, 2);
}
