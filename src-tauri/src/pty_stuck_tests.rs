//! One terminal never stops the others or the app: its program in raw mode
//! never reads (a frozen TUI), and more is written to it than the system
//! takes (some 1 KB on a Mac). The walk of 2026-12-25: 64 KB pasted there
//! froze the whole app for 226 s.

use super::*;

type Child = Box<dyn portable_pty::Child + Send + Sync>;

/// `script` under /bin/sh in a terminal of its own, registered as `id`, once
/// it printed "ready". What it prints after that goes to the receiver.
fn started(registry: &PtyRegistry, id: &str, script: &str) -> (Child, std::sync::mpsc::Receiver<Vec<u8>>) {
    let pair = native_pty_system().openpty(PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 }).unwrap();
    let mut command = CommandBuilder::new("/bin/sh");
    command.args(["-c", script]);
    let child = pair.slave.spawn_command(command).unwrap();
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().unwrap();
    let writer = PtyWriter::from(crate::pty_writer::writer(pair.master.as_ref()).unwrap());
    let input = writer.input();
    let (tx, rx) = std::sync::mpsc::channel();
    thread::spawn(move || {
        let mut buf = [0u8; 4096];
        while let Ok(n @ 1..) = reader.read(&mut buf) {
            input.drawn();
            let _ = tx.send(buf[..n].to_vec());
        }
    });
    let session = PtySession {
        killer: child.clone_killer(),
        writer,
        master: pair.master.into(),
        activity: None,
        process_id: child.process_id(),
        reaped: Default::default(),
    };
    registry.register(id.into(), session).unwrap();
    until_printed(&rx, "ready");
    (child, rx)
}

fn until_printed(rx: &std::sync::mpsc::Receiver<Vec<u8>>, word: &str) -> String {
    let (mut seen, until) = (String::new(), Instant::now() + Duration::from_secs(10));
    while !seen.contains(word) {
        let left = until.saturating_duration_since(Instant::now());
        let bytes = rx.recv_timeout(left).unwrap_or_else(|_| panic!("never printed {word}: {} bytes", seen.len()));
        seen.push_str(&String::from_utf8_lossy(&bytes));
    }
    seen
}

const NEVER_READS: &str = "stty raw -echo; echo ready; exec sleep 25";
const ECHOES: &str = "stty raw -echo; echo ready; exec cat";

/// The same, but stopped before its first read, until `SIGCONT`. Stopped from
/// here it could still take the next key: macOS lets a read already waiting in
/// the system end (141 times in 400), and the key then counts as read.
const STOPS_THEN_ECHOES: &str = "stty raw -echo; echo ready; kill -STOP $$; exec cat";

/// Comes back once the program has stopped itself.
fn has_stopped(pid: libc::pid_t) {
    let mut status = 0;
    let told = unsafe { libc::waitpid(pid, &mut status, libc::WUNTRACED) };
    assert!(told == pid && libc::WIFSTOPPED(status), "the program didn't stop");
}

/// Runs `act` and says whether it was done within `secs`.
fn within<T: Send + 'static>(secs: u64, act: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    let (tx, rx) = std::sync::mpsc::channel();
    thread::spawn(move || tx.send(act()));
    rx.recv_timeout(Duration::from_secs(secs)).ok()
}

/// A registry with "stuck", 64 KB on their way into it, and "other".
fn with_a_stuck_one() -> (Arc<PtyRegistry>, Child, Child, std::sync::mpsc::Receiver<Vec<u8>>) {
    let registry = Arc::new(PtyRegistry::default());
    let (stuck, _) = started(&registry, "stuck", NEVER_READS);
    let (other, printed) = started(&registry, "other", ECHOES);
    let writes = Arc::clone(&registry);
    thread::spawn(move || writes.write("stuck", &[b'x'; 65536]));
    thread::sleep(Duration::from_millis(300));
    (registry, stuck, other, printed)
}

#[test]
fn the_other_terminals_write_resize_and_close() {
    let (registry, mut stuck, mut other, printed) = with_a_stuck_one();
    let r = Arc::clone(&registry);
    assert_eq!(within(3, move || r.write("other", b"hello")), Some(Ok(())), "write");
    until_printed(&printed, "hello");
    let r = Arc::clone(&registry);
    assert_eq!(within(3, move || r.resize("other", 100, 30)), Some(Ok(())), "resize");
    assert_eq!(registry.screen_size("other"), Some((30, 100)));
    let r = Arc::clone(&registry);
    assert_eq!(within(3, move || r.kill("other")), Some(Ok(())), "close");
    let _ = other.wait();
    registry.kill_all();
    let _ = stuck.wait();
}

#[test]
fn a_new_terminal_opens_and_works() {
    let (registry, mut stuck, mut other, _printed) = with_a_stuck_one();
    let r = Arc::clone(&registry);
    let new = within(5, move || {
        let (child, printed) = started(&r, "new", ECHOES);
        r.write("new", b"hello").unwrap();
        until_printed(&printed, "hello");
        child
    });
    assert!(new.is_some(), "a terminal opened while another is stuck");
    registry.kill_all();
    for child in [&mut stuck, &mut other, &mut new.unwrap()] {
        let _ = child.wait();
    }
}

#[test]
fn the_stuck_one_itself_resizes_and_closes() {
    let (registry, mut stuck, mut other, _printed) = with_a_stuck_one();
    let r = Arc::clone(&registry);
    assert_eq!(within(3, move || r.resize("stuck", 100, 30)), Some(Ok(())), "resize");
    let r = Arc::clone(&registry);
    assert_eq!(within(3, move || r.kill("stuck")), Some(Ok(())), "close");
    assert!(within(8, move || stuck.wait()).is_some(), "its program ended");
    registry.kill_all();
    let _ = other.wait();
}

#[test]
fn the_quit_ends_every_program() {
    let (registry, mut stuck, mut other, _printed) = with_a_stuck_one();
    let r = Arc::clone(&registry);
    assert!(within(6, move || r.kill_all()).is_some(), "kill_all returned");
    assert!(within(3, move || (stuck.wait(), other.wait())).is_some(), "both programs ended");
}

/// Through the window's own calls, on this thread as on the app's main one:
/// each returns at once, what is typed keeps its order, a message of
/// Plyloft's is refused behind it, and the other terminal answers.
#[test]
fn the_window_s_calls_never_wait_and_keep_their_order() {
    use serde_json::{json, Value};
    use tauri::test::{mock_builder, mock_context, noop_assets, INVOKE_KEY};
    let app = mock_builder()
        .manage(PtyRegistry::default())
        .invoke_handler(crate::pty_commands::in_order(|_| false))
        .build(mock_context(noop_assets()))
        .unwrap();
    let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
    let registry = tauri::Manager::state::<PtyRegistry>(&app);
    let (mut stuck, _) = started(&registry, "stuck", NEVER_READS);
    let (mut other, printed) = started(&registry, "other", ECHOES);
    let (tx, answers) = std::sync::mpsc::channel::<(&'static str, Result<(), Value>)>();
    let call = |name: &'static str, cmd: &str, args: Value| {
        let tx = tx.clone();
        let request = tauri::webview::InvokeRequest {
            cmd: cmd.into(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: if cfg!(windows) { "http://tauri.localhost" } else { "tauri://localhost" }.parse().unwrap(),
            body: tauri::ipc::InvokeBody::Json(args),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        };
        AsRef::<tauri::Webview<_>>::as_ref(&webview).clone().on_message(
            request,
            Box::new(move |_, _, response, _, _| {
                let _ = tx.send((name, match response {
                    tauri::ipc::InvokeResponse::Ok(_) => Ok(()),
                    tauri::ipc::InvokeResponse::Err(e) => Err(e.0),
                }));
            }),
        );
    };
    let wait = |of: &str| loop {
        let (name, answer) = answers.recv_timeout(Duration::from_secs(5)).unwrap_or_else(|_| panic!("no answer to {of}"));
        if name == of {
            return answer;
        }
        assert_ne!(name, "paste", "the paste is still being written");
    };
    let started_at = Instant::now();
    call("paste", "pty_write", json!({ "id": "stuck", "data": vec![b'x'; 65536] }));
    call("key", "pty_write", json!({ "id": "stuck", "data": b"y" }));
    assert_eq!(wait("key"), Ok(()));
    call("own", "pty_write", json!({ "id": "stuck", "data": b"message\r", "own": true, "drawn": 0 }));
    assert_eq!(wait("own"), Err(json!(crate::pty_io::PTY_BUSY)));
    call("blind", "pty_write", json!({ "id": "other", "data": b"message\r", "own": true }));
    assert_eq!(wait("blind"), Err(json!(crate::pty_io::PTY_MOVED)), "on a screen nobody looked at");
    call("name", "pty_write", json!({ "id": "stuck", "data": b"/rename x", "automaticRename": true, "drawn": 0 }));
    assert_eq!(wait("name"), Err(json!("connect-rename-deferred")));
    call("size", "pty_resize", json!({ "id": "stuck", "cols": 90, "rows": 20 }));
    assert_eq!(wait("size"), Ok(()));
    assert_eq!(registry.screen_size("stuck"), Some((20, 90)));
    let words: Vec<String> = (0..300).map(|n| format!("{n:03} ")).collect();
    for word in &words {
        call("word", "pty_write", json!({ "id": "other", "data": word.as_bytes() }));
    }
    assert!(until_printed(&printed, "299").contains(words.concat().trim_end()), "out of order");
    call("gone", "pty_write", json!({ "id": "nope", "data": b"x" }));
    assert_eq!(wait("gone"), Err(json!("pty not found")));
    assert!(started_at.elapsed() < Duration::from_secs(4), "{:?}", started_at.elapsed());
    registry.kill("stuck").unwrap();
    // Closed: the paste is heard as gone, not as written.
    let paste = answers.iter().find(|(name, _)| *name == "paste").unwrap();
    assert_eq!(paste.1, Err(json!("pty not found")));
    registry.kill_all();
    let _ = (stuck.wait(), other.wait());
}

/// Key to echo in one terminal while 20 others print 60 times a second:
/// written straight into the terminal, as before, and through the queue.
#[test]
#[ignore = "a measure: run it alone, with nothing compiling"]
fn measure_key_to_echo_among_busy_terminals() {
    let registry = PtyRegistry::default();
    let mut children: Vec<Child> = (0..20)
        .map(|n| started(&registry, &format!("busy{n}"), "echo ready; while :; do printf '%080d\\r\\n' 1; sleep 0.016; done").0)
        .collect();
    let pair = native_pty_system().openpty(PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 }).unwrap();
    let mut command = CommandBuilder::new("/bin/sh");
    command.args(["-c", ECHOES]);
    children.push(pair.slave.spawn_command(command).unwrap());
    let mut reader = pair.master.try_clone_reader().unwrap();
    let mut straight = crate::pty_writer::writer(pair.master.as_ref()).unwrap();
    let (mut child, printed) = started(&registry, "queued", ECHOES);
    let (tx, direct_echo) = std::sync::mpsc::channel();
    thread::spawn(move || {
        let mut buf = [0u8; 64];
        while let Ok(n @ 1..) = reader.read(&mut buf) {
            let _ = tx.send(buf[..n].to_vec());
        }
    });
    until_printed(&direct_echo, "ready");
    let _ = (direct_echo.recv_timeout(Duration::from_millis(200)), printed.recv_timeout(Duration::from_millis(200)));
    let (mut before, mut now, mut call) = (vec![], vec![], vec![]);
    for _ in 0..400 {
        let at = Instant::now();
        straight.write_all(b"k").and_then(|()| straight.flush()).unwrap();
        direct_echo.recv_timeout(Duration::from_secs(5)).unwrap();
        before.push(at.elapsed());
        let at = Instant::now();
        registry.queue_input("queued", b"k".to_vec(), InputKind::Typed, false, None, Box::new(|_| {})).unwrap();
        call.push(at.elapsed());
        printed.recv_timeout(Duration::from_secs(5)).unwrap();
        now.push(at.elapsed());
        thread::sleep(Duration::from_millis(10));
    }
    for (name, mut all) in [("straight", before), ("queued", now), ("queued: the call alone", call)] {
        all.sort();
        println!("MEASURE {name}: median {:?}, 95% {:?}, worst {:?}", all[200], all[380], all[399]);
    }
    registry.kill_all();
    let _ = child.wait();
    let _ = children.last_mut().unwrap().kill();
    for child in &mut children {
        let _ = child.wait();
    }
}

fn types(registry: &PtyRegistry, id: &str, data: &[u8]) {
    let (tx, rx) = std::sync::mpsc::channel();
    let done = Box::new(move |result| tx.send(result).unwrap());
    registry.queue_input(id, data.to_vec(), crate::pty_io::InputKind::Typed, false, None, done).unwrap();
    assert_eq!(rx.recv_timeout(Duration::from_secs(5)).unwrap(), Ok(()));
}

/// The walk of 6717957: the letters were taken by the system, not by the
/// stopped program, so nothing waited here and the screen showed an empty box:
/// Plyloft's message went out joined to them.
#[test]
fn what_the_person_typed_and_nobody_has_drawn_holds_plyloft_s_words() {
    let registry = PtyRegistry::default();
    let (mut child, printed) = started(&registry, "tile", STOPS_THEN_ECHOES);
    let pid = child.process_id().unwrap() as libc::pid_t;
    has_stopped(pid);
    types(&registry, "tile", b"abc");
    assert_eq!(registry.write("tile", b"Review feedback\r"), Err(crate::pty_io::PTY_BUSY.into()));
    assert!(registry.typed_unseen("tile"));
    // Stopping a turn is no text: it isn't held.
    assert_eq!(registry.write("tile", b"\x1b"), Ok(()));
    unsafe { libc::kill(pid, libc::SIGCONT) };
    until_printed(&printed, "abc");
    // Something was drawn, and nobody says it was the letters: Compare and
    // `/rename` write without a look at the box.
    thread::sleep(Duration::from_millis(400));
    assert_eq!(registry.write("tile", b"/rename x"), Err(crate::pty_io::PTY_BUSY.into()));
    types(&registry, "tile", b"\x7f\x7f\x7f");
    let until = Instant::now() + Duration::from_secs(5);
    while registry.write("tile", b"later").is_err() {
        assert!(Instant::now() < until, "held for ever");
        thread::sleep(Duration::from_millis(20));
    }
    until_printed(&printed, "later");
    registry.kill_all();
    let _ = child.wait();
}

/// Whatever the key, what the program hasn't read may change its box.
#[test]
fn any_key_not_read_yet_holds_plyloft_s_words() {
    let registry = PtyRegistry::default();
    let (mut child, printed) = started(&registry, "tile", STOPS_THEN_ECHOES);
    let pid = child.process_id().unwrap() as libc::pid_t;
    has_stopped(pid);
    // Ctrl-E: no text, no line of its own.
    types(&registry, "tile", b"\x05");
    assert_eq!(registry.write("tile", b"later"), Err(crate::pty_io::PTY_BUSY.into()));
    assert_eq!(registry.write("tile", b"\x1b"), Ok(()));
    unsafe { libc::kill(pid, libc::SIGCONT) };
    let until = Instant::now() + Duration::from_secs(5);
    while registry.write("tile", b"later").is_err() {
        assert!(Instant::now() < until, "held for ever");
        thread::sleep(Duration::from_millis(20));
    }
    until_printed(&printed, "later");
    registry.kill_all();
    let _ = child.wait();
}

/// With no word on what was read (the terminal is being resized), what is
/// printed proves nothing.
#[test]
fn a_drawing_counts_only_where_the_system_says_it_was_read() {
    let writer = PtyWriter::from(Box::new(std::io::sink()) as Box<dyn Write + Send>);
    let input = writer.input();
    let (tx, rx) = std::sync::mpsc::channel();
    let done = Box::new(move |result| tx.send(result).unwrap());
    input.push(b"abc".to_vec(), crate::pty_io::InputKind::Typed, Box::new(|_| {}), done).unwrap();
    rx.recv_timeout(Duration::from_secs(5)).unwrap().unwrap();
    input.drawn();
    thread::sleep(Duration::from_millis(200));
    assert!(input.typed_unseen());
}

/// The key and what the window saw go the whole way to Connect: an Enter on
/// Codex's permission leaves its conversation known, any other doesn't, and
/// neither does one after something Plyloft or the person typed.
#[test]
fn an_answered_permission_is_told_from_a_message_sent() {
    let registry = PtyRegistry::default();
    registry.connect.codex_for_tests();
    let (mut child, _printed) = started(&registry, "pty-d", ECHOES);
    let press = |marked: Option<u8>| {
        thread::sleep(Duration::from_millis(200));
        let drawn = registry.printed_so_far()["pty-d"];
        let seen = marked.map(|marked| crate::pty_answers::KeySeen { drawn, marked, starts: false });
        registry.queue_key("pty-d", b"\r".to_vec(), crate::pty_io::InputKind::Typed, false, None, seen, Box::new(|_| {})).unwrap();
    };
    // Whether the conversation is still known after Enter with this in view.
    let enter = |typed: &[u8], marked: Option<u8>| {
        press(Some(0));
        registry.connect.call_for_tests();
        assert!(registry.connect.known_for_tests(), "the control");
        if !typed.is_empty() {
            types(&registry, "pty-d", typed);
        }
        press(marked);
        let known = registry.connect.known_for_tests();
        registry.connect.codex_for_tests();
        known
    };
    assert!(enter(b"", Some(1)));
    assert!(!enter(b"", None) && !enter(b"", Some(0)));
    assert!(!enter(b"/new", Some(1)));
    assert!(enter(b"", Some(1)), "what was typed went with that Enter at the box");
    registry.kill_all();
    let _ = child.wait();
}
