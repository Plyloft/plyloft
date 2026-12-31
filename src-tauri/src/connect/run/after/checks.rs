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
    let done = crate::platform::git_command()
        .args(["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"])
        .args(args)
        .current_dir(at)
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
