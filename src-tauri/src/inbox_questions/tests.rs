use super::*;
use crate::coordination::{Attendance, Enforcement, ExecutionKind, Provider, RetentionClass, SpawnIntent, SpawnProject, WriteIntent};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

fn asked() -> Value {
    json!({
        "hook_event_name": "PreToolUse", "tool_name": "AskUserQuestion", "session_id": "s", "tool_use_id": "t",
        "tool_input": {"questions": [
            {"question": "Which fruits?", "header": "Fruits", "multiSelect": true,
             "options": [{"label": "Apple, red", "description": "sweet"}, {"label": "Pear", "description": ""}, {"label": "Fig"}]},
            {"question": "Which size?", "header": "Size", "multiSelect": false,
             "options": [{"label": "Small", "description": "s"}, {"label": "Large", "description": "l"}]},
        ]}
    })
}

fn answer(choices: &[usize], other: Option<&str>) -> Answer {
    Answer { choices: choices.to_vec(), other: other.map(str::to_owned) }
}

/// A hub that is on, with its switch and how often it said "changed".
fn hub() -> (Hub, Arc<AtomicBool>, Arc<AtomicUsize>) {
    let (hub, on, told) = (Hub::default(), Arc::new(AtomicBool::new(true)), Arc::new(AtomicUsize::new(0)));
    let (a, b) = (on.clone(), told.clone());
    hub.wire(move || a.load(Ordering::SeqCst), move || {
        b.fetch_add(1, Ordering::SeqCst);
    });
    (hub, on, told)
}

#[derive(Clone, Default)]
struct Fake {
    gone: Arc<AtomicBool>,
    refuses: bool,
    given: Arc<Mutex<Vec<String>>>,
}
impl Line for Fake {
    fn gone(&self) -> bool {
        self.gone.load(Ordering::SeqCst)
    }
    fn give(&mut self, reply: &str) -> bool {
        self.given.lock().push(reply.to_owned());
        !self.refuses
    }
}

const LONG: Duration = Duration::from_secs(20);

fn ask(hub: &Hub, pty: &str, line: &Fake, wait: Duration, to_show: Duration) -> std::thread::JoinHandle<()> {
    let (hub, pty, mut line) = (hub.clone(), pty.to_owned(), line.clone());
    std::thread::spawn(move || hub.hold(&pty, &asked(), &mut line, wait, to_show))
}

fn waiting(hub: &Hub) -> Waiting {
    let until = Instant::now() + LONG;
    loop {
        if let Some(w) = hub.list().pop() {
            return w;
        }
        assert!(Instant::now() < until, "no question came");
        std::thread::sleep(Duration::from_millis(5));
    }
}

#[test]
fn the_persons_choice_reaches_the_question_that_asked_once() {
    let (hub, _, told) = hub();
    let line = Fake::default();
    let held = ask(&hub, "p1", &line, LONG, LONG);
    let w = waiting(&hub);
    assert_eq!((w.pty_id.as_str(), w.questions.len(), w.questions[0].options.len()), ("p1", 2, 3));
    let good = [answer(&[2, 0], Some(" and a kiwi ")), answer(&[1], None)];
    // Another session, another id: nothing.
    assert_eq!(hub.answer(&w.id, "p2", &good).unwrap_err(), GONE);
    assert_eq!(hub.answer("other", "p1", &good).unwrap_err(), GONE);
    assert!(line.given.lock().is_empty());
    assert_eq!(hub.answer(&w.id, "p1", &good).unwrap(), ["Apple, red, Fig, and a kiwi", "Large"]);
    held.join().unwrap();
    assert_eq!(hub.answer(&w.id, "p1", &good).unwrap_err(), GONE, "once");
    let given = line.given.lock();
    assert_eq!(given.len(), 1);
    let sent: Value = serde_json::from_str(&given[0]).unwrap();
    let out = &sent["hookSpecificOutput"];
    assert_eq!((&out["hookEventName"], &out["permissionDecision"]), (&json!("PreToolUse"), &json!("allow")));
    assert_eq!(out["updatedInput"]["questions"], asked()["tool_input"]["questions"], "as Claude asked them");
    assert_eq!(out["updatedInput"]["answers"], json!({"Which fruits?": "Apple, red, Fig, and a kiwi", "Which size?": "Large"}));
    assert!(told.load(Ordering::SeqCst) >= 2);
}

#[test]
fn an_answer_that_is_not_whole_goes_nowhere_and_the_question_stays() {
    let (hub, _, _) = hub();
    let line = Fake::default();
    let held = ask(&hub, "p1", &line, LONG, LONG);
    let w = waiting(&hub);
    let long = "x".repeat(MAX_OTHER + 1);
    for bad in [
        vec![],
        vec![answer(&[0], None)],
        vec![answer(&[0], None), answer(&[], None)],
        vec![answer(&[0], None), answer(&[], Some("  "))],
        vec![answer(&[0], None), answer(&[0, 1], None)],
        vec![answer(&[0], None), answer(&[0], Some("x"))],
        vec![answer(&[3], None), answer(&[0], None)],
        vec![answer(&[0, 0], None), answer(&[0], None)],
        vec![answer(&[0], None), answer(&[], Some("a\u{202e}b"))],
        vec![answer(&[0], None), answer(&[], Some("a\u{1b}[2J"))],
        vec![answer(&[0], None), answer(&[], Some(&long))],
    ] {
        assert!(hub.answer(&w.id, "p1", &bad).is_err(), "{bad:?}");
    }
    assert_eq!(hub.list().len(), 1);
    assert!(line.given.lock().is_empty());
    hub.release(&w.id);
    held.join().unwrap();
    assert!(line.given.lock().is_empty(), "given back with nothing said");
    assert!(hub.list().is_empty());
}

#[test]
fn in_doubt_the_question_goes_back_to_the_chat() {
    let short = Duration::from_millis(150);
    // Time over; nobody shows it; Esc or the session closed; turned off;
    // the session's end; Plyloft quits.
    for case in ["time", "unseen", "gone", "off", "end", "quit"] {
        let (hub, on, _) = hub();
        let line = Fake::default();
        let held = ask(&hub, "p1", &line, if case == "time" { short } else { LONG }, if case == "unseen" { short } else { LONG });
        let until = Instant::now() + LONG;
        while hub.0.state.lock().held.is_empty() && !held.is_finished() {
            assert!(Instant::now() < until);
            std::thread::yield_now();
        }
        match case {
            "gone" => line.gone.store(true, Ordering::SeqCst),
            "off" => on.store(false, Ordering::SeqCst),
            "end" => hub.end("p1"),
            "quit" => hub.shutdown(),
            _ => {}
        }
        held.join().unwrap();
        assert!(line.given.lock().is_empty(), "{case}");
        assert!(hub.list().is_empty(), "{case}");
    }
}

#[test]
fn an_answer_claude_may_not_have_is_not_called_sent() {
    let (hub, _, _) = hub();
    let line = Fake { refuses: true, ..Fake::default() };
    let held = ask(&hub, "p1", &line, LONG, LONG);
    let w = waiting(&hub);
    let said = hub.answer(&w.id, "p1", &[answer(&[0], None), answer(&[0], None)]);
    assert_eq!(said.unwrap_err(), NOT_CONFIRMED);
    held.join().unwrap();
}

#[test]
fn only_a_question_the_inbox_can_show_whole_is_taken() {
    assert!(read(&asked()).is_some());
    let change = |at: &str, to: Value| {
        let mut v = asked();
        *v.pointer_mut(at).unwrap() = to;
        v
    };
    let q = "/tool_input/questions/0";
    let mut with_preview = asked();
    with_preview["tool_input"]["questions"][0]["options"][0]["preview"] = json!("a drawing");
    let mut answered = asked();
    answered["tool_input"]["answers"] = json!({});
    let mut same = asked();
    same["tool_input"]["questions"][1]["question"] = json!("Which fruits?");
    for (what, v) in [
        ("another tool", change("/tool_name", json!("ExitPlanMode"))),
        ("a permission", change("/hook_event_name", json!("PermissionRequest"))),
        ("a preview", with_preview),
        ("answered already", answered),
        ("the same question twice", same),
        ("no questions", change("/tool_input/questions", json!([]))),
        ("no options", change(&format!("{q}/options"), json!([]))),
        ("the same label twice", change(&format!("{q}/options"), json!([{"label": "A"}, {"label": "A"}]))),
        ("hidden characters", change(&format!("{q}/question"), json!("a\u{202e}b"))),
        ("an odd multiSelect", change(&format!("{q}/multiSelect"), json!("yes"))),
        ("nothing", json!({})),
    ] {
        assert!(read(&v).is_none(), "{what}");
    }
}

fn intent(provider: Provider, kind: ExecutionKind) -> SpawnIntent {
    SpawnIntent {
        provider,
        execution_kind: kind,
        attendance: Attendance::HumanAttended,
        write_intent: WriteIntent::Unknown,
        enforcement: Enforcement::Advisory,
        project: SpawnProject::NonProject { reason: "test".into() },
        capability: None,
        card_id: None,
        swarm_id: None,
        role_id: None,
        run_id: None,
        retention_class: RetentionClass::Interactive,
        objective: None,
        account: None,
    }
}

fn args(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

#[test]
fn a_session_started_with_the_setting_off_is_unchanged() {
    let before = args(&["--settings", r#"{"theme":"auto"}"#, "--continue"]);
    let (on, switch, _) = hub();
    let mut same = before.clone();
    let tile = intent(Provider::Claude, ExecutionKind::ProviderTile);
    // Never wired, then wired and off: not one byte.
    assert!(Launch::prepare(&Hub::default(), "p", "claude", &tile, Some("2.1.358"), &mut same).is_none());
    switch.store(false, Ordering::SeqCst);
    assert!(Launch::prepare(&on, "p", "claude", &tile, Some("2.1.358"), &mut same).is_none());
    switch.store(true, Ordering::SeqCst);
    // On, but not a session the Inbox has a row for, or a Claude not tried.
    for (provider, kind, cmd, version) in [
        (Provider::Codex, ExecutionKind::ProviderTile, "codex", Some("2.1.358")),
        (Provider::Claude, ExecutionKind::Intake, "claude", Some("2.1.358")),
        (Provider::Claude, ExecutionKind::Reviewer, "claude", Some("2.1.358")),
        (Provider::Claude, ExecutionKind::Setup, "claude", Some("2.1.358")),
        (Provider::Claude, ExecutionKind::ProviderTile, "/bin/zsh", Some("2.1.358")),
        (Provider::Claude, ExecutionKind::ProviderTile, "claude", Some("2.1.357")),
        (Provider::Claude, ExecutionKind::ProviderTile, "claude", None),
    ] {
        assert!(Launch::prepare(&on, "p", cmd, &intent(provider, kind), version, &mut same).is_none());
    }
    assert_eq!(same, before);
    assert!(on.0.state.lock().dirs.is_empty());
}

#[test]
fn the_hook_joins_the_settings_plyloft_already_passes() {
    let out = with_hook(&args(&["--settings", r#"{"theme":"auto"}"#, "do it"]), "/a b/ply-mcp", "/s").unwrap();
    assert_eq!((out.len(), out[2].as_str()), (3, "do it"));
    let settings: Value = serde_json::from_str(&out[1]).unwrap();
    assert_eq!(settings["theme"], "auto");
    let entry = &settings["hooks"]["PreToolUse"][0];
    // That tool alone: a permission or a plan never matches.
    assert_eq!(entry["matcher"], "AskUserQuestion");
    assert_eq!(settings["hooks"].as_object().unwrap().len(), 1);
    assert_eq!((&entry["hooks"][0]["command"], &entry["hooks"][0]["args"]), (&json!("/a b/ply-mcp"), &json!(["--ask", "/s"])));
    assert!(u64::from(WAIT.as_secs() as u32) < HOOK_TIMEOUT_S);
    assert!(entry["hooks"][0].get("onFailure").is_none(), "a hook that fails never stops the question");
    let alone = with_hook(&args(&["--continue"]), "/h", "/s").unwrap();
    assert_eq!((alone[0].as_str(), alone[2].as_str()), ("--settings", "--continue"));
    for left in [
        args(&["--settings", "/tmp/mine.json"]),
        args(&["--settings={}"]),
        args(&["--settings", r#"{"hooks":{}}"#]),
        args(&["-p", "x"]),
        args(&["--disallowedTools", "AskUserQuestion"]),
    ] {
        assert!(with_hook(&left, "/h", "/s").is_none(), "{left:?}");
    }
}

#[test]
fn past_the_time_shown_it_goes_back_even_if_the_computer_slept() {
    let (hub, _, _) = hub();
    let line = Fake::default();
    let held = ask(&hub, "p1", &line, LONG, LONG);
    let w = waiting(&hub);
    // A sleep: the clock on the wall went on, the process's own did not.
    hub.0.state.lock().held[0].waiting.expires_at = chrono::Utc::now().timestamp_millis() - 1;
    assert_eq!(hub.answer(&w.id, "p1", &[answer(&[0], None), answer(&[0], None)]).unwrap_err(), GONE);
    let until = Instant::now() + Duration::from_secs(3);
    while !held.is_finished() {
        assert!(Instant::now() < until, "still waiting past the time shown");
        std::thread::sleep(Duration::from_millis(10));
    }
    held.join().unwrap();
    assert!(line.given.lock().is_empty());
}

#[test]
fn what_keeps_the_setting_from_working_is_said() {
    let (hub, on, _) = hub();
    let said = |v: Option<&str>| serde_json::to_value(hub.without_effect(v)).unwrap();
    assert_eq!(said(Some("2.1.358")), json!({"claude": null, "version": "2.1.358", "needs": "2.1.358", "chats": []}));
    assert_eq!(said(Some("2.1.300"))["claude"], "old");
    assert_eq!(said(None)["claude"], "unknown");
    // A chat with its own settings file: it runs as the person asked, and is told of.
    #[cfg(target_os = "macos")]
    {
        let own = args(&["--settings", "/tmp/mine.json"]);
        let kept = Launch::noted(&hub, "p", with_hook(&own, "/h", "/s").is_none() && own_settings(&own));
        assert_eq!(said(Some("2.1.358"))["chats"], json!(["ownSettings"]));
        drop(kept);
        assert_eq!(said(Some("2.1.358"))["chats"], json!([]), "gone with the session");
    }
    // Not a chat somebody sits at: nothing to say.
    assert!(!own_settings(&args(&["-p", "x", "--settings", "/tmp/mine.json"])));
    assert!(!own_settings(&args(&["--continue"])));
    // Off: nothing is expected of it.
    on.store(false, Ordering::SeqCst);
    assert_eq!(said(Some("2.1.300")), json!({"claude": null, "version": "2.1.300", "needs": "2.1.358", "chats": []}));
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::os::unix::net::UnixStream;

    fn open(hub: &Hub, allowed: bool) -> std::path::PathBuf {
        let (endpoint, dir) = channel::Endpoint::open("/helper".into()).unwrap();
        let socket = std::path::PathBuf::from(endpoint.socket().unwrap());
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(dir.path()).unwrap().permissions().mode() & 0o777, 0o700);
        hub.0.state.lock().dirs.insert("p1".into(), dir);
        endpoint.serve(hub.clone(), "p1".into(), move |_| allowed);
        socket
    }

    fn put(socket: &std::path::Path) -> UnixStream {
        let mut s = UnixStream::connect(socket).unwrap();
        // A caller refused already finds its socket closed: both may fail.
        let _ = s.set_read_timeout(Some(LONG));
        let _ = s.write_all(format!("{}\n", asked()).as_bytes());
        s
    }

    #[test]
    fn a_whole_round_over_the_socket_and_an_escape() {
        let (hub, _, _) = hub();
        let socket = open(&hub, true);
        let far = put(&socket);
        let w = waiting(&hub);
        let reader = std::thread::spawn(move || {
            let mut far = far;
            let mut line = String::new();
            BufReader::new(far.try_clone().unwrap()).read_line(&mut line).unwrap();
            far.write_all(b"1").unwrap();
            line
        });
        hub.answer(&w.id, "p1", &[answer(&[1], None), answer(&[], Some("medium"))]).unwrap();
        let sent: Value = serde_json::from_str(&reader.join().unwrap()).unwrap();
        assert_eq!(sent["hookSpecificOutput"]["updatedInput"]["answers"]["Which size?"], "medium");
        // Esc in the chat ends the helper: the row goes, a late press says so.
        let far = put(&socket);
        let w = waiting(&hub);
        drop(far);
        let until = Instant::now() + LONG;
        while !hub.list().is_empty() {
            assert!(Instant::now() < until);
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(hub.answer(&w.id, "p1", &[answer(&[1], None), answer(&[0], None)]).unwrap_err(), GONE);
        // The session's end closes the channel.
        hub.end("p1");
        assert!(!socket.exists());
    }

    #[test]
    fn a_caller_that_is_not_this_claudes_hook_is_not_heard() {
        let (hub, _, told) = hub();
        let socket = open(&hub, false);
        let mut far = put(&socket);
        let mut got = Vec::new();
        far.read_to_end(&mut got).ok();
        assert!(got.is_empty() && hub.list().is_empty());
        assert_eq!(told.load(Ordering::SeqCst), 0);
        hub.end("p1");
        // The real check: this test process is not a child of itself.
        let (endpoint, dir) = channel::Endpoint::open(std::env::current_exe().unwrap().canonicalize().unwrap()).unwrap();
        let socket = std::path::PathBuf::from(endpoint.socket().unwrap());
        hub.0.state.lock().dirs.insert("p1".into(), dir);
        endpoint.start(hub.clone(), "p1".into(), std::process::id());
        let mut far = put(&socket);
        far.read_to_end(&mut got).ok();
        assert!(got.is_empty() && hub.list().is_empty());
        assert_eq!(channel::parent_of(std::process::id()), Some(std::os::unix::process::parent_id()));
        // Plyloft's own helper, but Claude was started through another
        // program: refused as any caller, and the setting can say why.
        assert_eq!(serde_json::to_value(hub.without_effect(Some("2.1.358"))).unwrap()["chats"], json!(["launcher"]));
        hub.end("p1");
    }
}
