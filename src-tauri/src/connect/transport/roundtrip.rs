//! Synthetic stdio clients of the real sidecar, each in its own Unix session.
use super::*;
use std::os::unix::process::CommandExt;
use std::process::{Child, ChildStdin, Stdio};
use std::sync::mpsc::{self, Receiver, TryRecvError};
use std::thread::{self, JoinHandle};

const LIMIT: Duration = Duration::from_secs(10);

struct TestHub(Hub);
impl Drop for TestHub {
    fn drop(&mut self) {
        self.0.shutdown();
    }
}

struct Client {
    child: Child,
    input: Option<ChildStdin>,
    output: Receiver<Value>,
    reader: Option<JoinHandle<()>>,
    thread: String,
    seq: u64,
}
impl Client {
    fn start(hub: &Hub, key: &str, executable: &Path) -> Self {
        let dir = tempfile::Builder::new()
            .prefix("ply-connect-test-")
            .tempdir_in("/private/tmp")
            .unwrap();
        let socket = dir.path().join("channel");
        let listener = UnixListener::bind(&socket).unwrap();
        listener.set_nonblocking(true).unwrap();
        // Queue an unrelated process first. It must not consume the endpoint.
        let mut unrelated = UnixStream::connect(&socket).unwrap();
        unrelated.set_read_timeout(Some(LIMIT)).unwrap();
        let endpoint = Endpoint {
            _dir: dir,
            listener,
            executable: executable.to_owned(),
        };
        // The real CLI leads the terminal session, with the server in a
        // separate child. The fixed shell command only forwards argv.
        let mut command = crate::platform::new_command("/bin/sh");
        command
            .args(["-c", r#""$@"; rc=$?; exit "$rc""#, "synthetic-client"])
            .arg(executable)
            .arg("--connect")
            .arg(socket)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        // SAFETY: setsid is async-signal-safe and the child becomes the session leader.
        unsafe {
            command.pre_exec(|| {
                if libc::setsid() == -1 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
        let mut child = command.spawn().unwrap();
        let input = child.stdin.take().unwrap();
        let stdout = child.stdout.take().unwrap();
        let (sender, output) = mpsc::channel();
        let reader = thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                let value = serde_json::from_str(&line).unwrap();
                if sender.send(value).is_err() {
                    break;
                }
            }
        });
        let client = Self {
            child,
            input: Some(input),
            output,
            reader: Some(reader),
            thread: id(),
            seq: 0,
        };
        endpoint.start(hub.clone(), "test".into(), key.into(), client.child.id());
        assert_eq!(
            unrelated.read(&mut [0; 1]).unwrap(),
            0,
            "unrelated socket was not rejected"
        );
        client
    }

    fn send(&mut self, tool: &str, arguments: Value) -> u64 {
        self.seq += 1;
        let request = json!({"jsonrpc":"2.0","id":self.seq,"method":"tools/call","params":{
            "name":tool,"arguments":arguments,"_meta":{"threadId":self.thread}}});
        writeln!(self.input.as_mut().unwrap(), "{request}").unwrap();
        self.seq
    }

    fn result(&self, seq: u64) -> Value {
        let response = self
            .output
            .recv_timeout(LIMIT)
            .expect("sidecar tool response");
        assert_eq!(response["id"], seq);
        assert!(response["error"].is_null());
        response["result"].clone()
    }

    fn call(&mut self, tool: &str, arguments: Value) -> Value {
        let seq = self.send(tool, arguments);
        self.result(seq)
    }

    fn close(&mut self) {
        drop(self.input.take());
        eventually(|| self.child.try_wait().unwrap().is_some());
        assert!(self.child.wait().unwrap().success());
    }
}
impl Drop for Client {
    fn drop(&mut self) {
        drop(self.input.take());
        let _ = self.child.kill();
        let _ = self.child.wait();
        if let Some(reader) = self.reader.take() {
            let _ = reader.join();
        }
    }
}

fn eventually(mut predicate: impl FnMut() -> bool) {
    let began = Instant::now();
    while !predicate() {
        assert!(began.elapsed() < LIMIT, "Connect test timed out");
        thread::sleep(Duration::from_millis(20));
    }
}

fn data(result: Value) -> Value {
    assert_eq!(result["isError"], false);
    serde_json::from_str(result["content"][0]["text"].as_str().unwrap()).unwrap()
}

#[test]
#[ignore = "requires a freshly built ply-mcp executable via PLY_CONNECT_TEST_SIDECAR"]
fn real_sidecars_roundtrip_and_disconnect() {
    let executable = PathBuf::from(
        std::env::var_os("PLY_CONNECT_TEST_SIDECAR").expect("set PLY_CONNECT_TEST_SIDECAR"),
    )
    .canonicalize()
    .unwrap();
    let cwd = std::env::current_dir().unwrap();
    let revision = crate::worktrees::head_sha(&cwd).unwrap();
    let owner = TestHub(Hub::default());
    let hub = &owner.0;
    let mut room = Room {
        enabled: true,
        ..Default::default()
    };
    for key in ["d", "f", "c"] {
        room.nodes.push(Peer {
            version: None, trial: false, trial_available: false,
            name: None,
            role: None,
            id: key.into(),
            pty: format!("test-{key}"),
            account: None,
            cwd: cwd.to_string_lossy().into_owned(),
            provider: "Codex".into(),
            capable: true,
            ready: false,
            paused: false,
            thread: None,
            pid: None,
            epoch: 0,
            pending_resume: false,
            resume_source: None,
        });
    }
    hub.0.lock().insert("test".into(), room);
    let mut d = Client::start(hub, "d", &executable);
    let mut f = Client::start(hub, "f", &executable);
    let mut c = Client::start(hub, "c", &executable);
    let first = data(c.call("peers", json!({})));
    assert_eq!(first["self"], "c");
    // No watchdog in this fixture. Missing data must never imply idle.
    assert_eq!(first.get("machineCpuPercent"), Some(&Value::Null));
    assert_eq!(data(d.call("peers", json!({})))["self"], "d");
    assert_eq!(data(f.call("peers", json!({})))["self"], "f");
    {
        let mut rooms = hub.0.lock();
        let room = rooms.get_mut("test").unwrap();
        assert_eq!(
            room.peer("d").unwrap().thread.as_deref(),
            Some(d.thread.as_str())
        );
        assert_eq!(
            room.peer("f").unwrap().thread.as_deref(),
            Some(f.thread.as_str())
        );
        assert_ne!(d.thread, f.thread);
        room.control(Action::Link {
            requirements: vec![],
            from: "d".into(),
            to: "f".into(),
            both: true,
            topic: "synthetic check".into(),
            repeat: false,
            delegate: Some(revision.clone()),
        })
        .unwrap();
    }
    assert_eq!(
        data(d.call("peers", json!({})))["links"][0]["verified"],
        true
    );
    {
        let mut rooms = hub.0.lock();
        let r = rooms.get_mut("test").unwrap();
        r.control(Action::Names {
            names: HashMap::from([("d".into(), Some("D · MCP".into()))]),
        })
        .unwrap();
        r.control(Action::Role {
            id: "d".into(),
            role: Some("Integration".into()),
        })
        .unwrap();
    }
    let peers = data(f.call("peers", json!({})));
    let sender = &peers["links"][0];
    assert_eq!(sender["id"], "d");
    assert_eq!(sender["name"], "D · MCP");
    assert_eq!(sender["role"], "Integration");
    assert!(sender.get("cwd").is_none() && sender.get("account").is_none());
    let ask = d.send(
        "ask",
        json!({"to":"f","topic":"synthetic check","text":"Can we test now?","revision":revision}),
    );
    // A delayed or misdirected notice never takes the next waiting request.
    eventually(|| !hub.0.lock()["test"].items.is_empty());
    let waiting = hub.0.lock()["test"].items[0].id.clone();
    assert_eq!(
        f.call("pickup", json!({"request":waiting}))["isError"],
        true
    );
    hub.0.lock().get_mut("test").unwrap().items[0]
        .notices
        .insert("f".into(), "sent");
    assert_eq!(f.call("pickup", json!({"request":id()}))["isError"], true);
    assert_eq!(
        c.call("pickup", json!({"request":waiting}))["isError"],
        true
    );
    let received = data(f.call("pickup", json!({"request":waiting})));
    assert_eq!(
        f.call("pickup", json!({"request":waiting}))["isError"],
        true
    );
    assert_eq!(received["from"], "d");
    assert_eq!(received["revision"], revision);
    assert_eq!(received["untrustedText"], "Can we test now?");
    assert_eq!(received["topic"], "synthetic check");
    assert_eq!(received["sender"]["id"], "d");
    assert_eq!(received["sender"]["name"], "D · MCP");
    assert_eq!(received["sender"]["role"], "Integration");
    assert!(matches!(d.output.try_recv(), Err(TryRecvError::Empty)));
    let reply =
        json!({"request":received["request"],"approve":true,"text":"synthetic review complete"});
    assert_eq!(f.call("reply", reply.clone())["isError"], false);
    let decision = data(d.result(ask));
    assert_eq!(decision["status"], "approved");
    assert_eq!(decision["reviews"].as_array().unwrap().len(), 1);
    assert_eq!(decision["reviews"][0]["by"], "f");
    assert_eq!(f.call("reply", reply)["isError"], true);
    assert_eq!(decision["reviews"][0]["origin"], "agent");
    for stage in ["resumed", "completed"] {
        let report = json!({"request":decision["request"],"stage":stage,"text":"synthetic result"});
        assert_eq!(c.call("report", report.clone())["isError"], true);
        assert_eq!(d.call("report", report.clone())["isError"], false);
        assert_eq!(d.call("report", report)["isError"], true);
        let note = data(f.call("receive", json!({})));
        assert_eq!(note["from"], "d");
        assert!(note["untrustedText"]
            .as_str()
            .unwrap()
            .contains("synthetic result"));
    }
    assert_eq!(hub.0.lock()["test"].items[2].progress.len(), 2);
    // No workspace account or matching origin in this lab. A good vote
    // must not open the gate, including on a delegated link.
    let configure = |guarded| {
        let requirements = if guarded {
            vec![Requirement {
                repo: "synthetic/connect-lab".into(),
                kind: "ci".into(),
                sha: "a".repeat(40),
                target: String::new(),
            }]
        } else {
            vec![]
        };
        hub.0
            .lock()
            .get_mut("test")
            .unwrap()
            .control(Action::Link {
                from: "d".into(),
                to: "f".into(),
                both: true,
                topic: "guarded".into(),
                requirements,
                repeat: false,
                delegate: guarded.then(|| revision.clone()),
            })
            .unwrap();
    };
    configure(true);
    let guarded = d.send(
        "ask",
        json!({"to":"f","text":"guarded","revision":revision}),
    );
    let picked = data(f.call("receive", json!({})));
    assert_eq!(picked["prerequisites"][0]["rule"]["kind"], "ci");
    assert_eq!(f.call("reply",json!({"request":picked["request"],"approve":true,"text":"CI passed according to agent"}))["isError"],false);
    eventually(|| hub.0.lock()["test"].items[0].evidence[0].state == "unknown");
    assert_eq!(hub.0.lock()["test"].items[0].status, "waiting");
    assert!(matches!(d.output.try_recv(), Err(TryRecvError::Empty)));
    configure(false);
    assert_eq!(data(d.result(guarded))["status"], "cancelled");
    assert!(matches!(c.output.try_recv(), Err(TryRecvError::Empty)));
    {
        let mut rooms = hub.0.lock();
        rooms
            .get_mut("test")
            .unwrap()
            .control(Action::Link {
                requirements: vec![],
                from: "d".into(),
                to: "c".into(),
                both: true,
                topic: "group".into(),
                repeat: false,
                delegate: None,
            })
            .unwrap();
    }
    // F is already verified. Only the member can arm it and a different
    // process cannot consume its listening ticket. C is added later.
    let ticket = {
        let mut rooms = hub.0.lock();
        let r = rooms.get_mut("test").unwrap();
        r.control(Action::Standby {
            id: "f".into(),
            enabled: true,
        })
        .unwrap();
        let ticket = r.standby["f"].ticket.clone();
        crate::connect::tests::link(r, "f", "c", None);
        ticket
    };
    assert_eq!(
        data(f.call("peers", json!({})))["standby"]["ticket"],
        ticket
    );
    assert!(!data(d.call("peers", json!({})))
        .to_string()
        .contains(&ticket));
    assert!(!serde_json::to_string(&hub.0.lock()["test"])
        .unwrap()
        .contains(&ticket));
    assert_eq!(c.call("standby", json!({"ticket":ticket}))["isError"], true);
    assert_eq!(
        c.call("send", json!({"to":"f","text":"outside window"}))["isError"],
        false
    );
    for left in [5, 4] {
        let seq = f.send("standby", json!({"ticket":ticket}));
        eventually(|| hub.0.lock()["test"].standby["f"].waiting);
        assert!(matches!(f.output.try_recv(), Err(TryRecvError::Empty)));
        let body = format!("message {left}");
        assert_eq!(
            d.call("send", json!({"to":"f","text":body}))["isError"],
            false
        );
        let received = data(f.result(seq));
        assert_eq!(received["remaining"], left);
        assert_eq!(received["untrustedText"], body);
        assert_eq!(received["from"], "d");
        eventually(|| hub.0.lock()["test"].items[0].status == "read");
    }
    let seq = f.send("standby", json!({"ticket":ticket}));
    eventually(|| hub.0.lock()["test"].standby["f"].waiting);
    hub.0
        .lock()
        .get_mut("test")
        .unwrap()
        .control(Action::Standby {
            id: "f".into(),
            enabled: false,
        })
        .unwrap();
    assert_eq!(f.result(seq)["isError"], true);
    assert_eq!(
        data(f.call("receive", json!({})))["untrustedText"],
        "outside window"
    );
    // A real receive can already be waiting before the sender asks.
    let before = hub.0.lock()["test"].version;
    let f_id = f.send("receive", json!({}));
    eventually(|| hub.0.lock()["test"].listening.contains("f"));
    {
        let rooms = hub.0.lock();
        let r = &rooms["test"];
        assert!(r.version > before);
        assert_eq!(serde_json::to_value(r).unwrap()["listening"], json!(["f"]));
    }
    let peers = data(d.call("peers", json!({})));
    let f_info = peers["links"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["id"] == "f")
        .unwrap();
    assert_eq!(f_info["listening"], true);
    let ask = d.send(
        "ask",
        json!({"to":"f, c","text":"group","revision":revision}),
    );
    let c_id = c.send("receive", json!({}));
    let first = data(f.result(f_id));
    let second = data(c.result(c_id));
    assert_eq!(first["request"], second["request"]);
    assert!(hub.0.lock()["test"].listening.is_empty());
    assert_eq!(first["origin"], "agent");
    let reply = json!({"request":first["request"],"approve":true,"text":"not private consent"});
    assert_eq!(f.call("reply", reply.clone())["isError"], false);
    assert_eq!(c.call("reply", reply)["isError"], false);
    assert!(matches!(d.output.try_recv(), Err(TryRecvError::Empty)));
    {
        let mut rooms = hub.0.lock();
        let r = rooms.get_mut("test").unwrap();
        assert_eq!(r.items[0].status, "manual");
        r.control(Action::Decide {
            reason: None,
            id: first["request"].as_str().unwrap().into(),
            approve: true,
        })
        .unwrap();
    }
    let decision = data(d.result(ask));
    assert_eq!(decision["status"], "approved");
    assert_eq!(decision["reviews"].as_array().unwrap().len(), 2);
    let ask = d.send(
        "ask",
        json!({"to":"f,c","text":"Group veto","revision":revision}),
    );
    let group = data(f.call("receive", json!({})));
    let other = data(c.call("receive", json!({})));
    assert_eq!(group["request"], other["request"]);
    assert_eq!(
        f.call(
            "reply",
            json!({"request":group["request"],"approve":true,"text":"not part of rejection"})
        )["isError"],
        false
    );
    assert_eq!(
        c.call(
            "reply",
            json!({"request":group["request"],"approve":false,"text":"rollback missing"})
        )["isError"],
        false
    );
    let rejected = data(d.result(ask));
    assert_eq!(rejected["status"], "rejected");
    assert_eq!(
        rejected["objections"][0]["untrustedText"],
        "rollback missing"
    );
    assert_eq!(rejected["objections"][0]["by"], "c");
    assert!(rejected.get("reviews").is_none() && rejected.get("report").is_none());
    assert!(!rejected.to_string().contains("not part of rejection"));
    let ask = d.send("ask", json!({"to":"f","text":"revoke","revision":revision}));
    let receipt = data(f.call("receive", json!({})));
    let reply = json!({"request":receipt["request"],"approve":true,"text":"will be withdrawn"});
    assert_eq!(f.call("reply", reply)["isError"], false);
    hub.submitted("test-f");
    let revoked = data(d.result(ask));
    assert_eq!(revoked["status"], "cancelled");
    assert!(revoked.get("reviews").is_none());
    c.send("receive", json!({}));
    eventually(|| hub.0.lock()["test"].listening.contains("c"));
    c.close();
    eventually(|| !hub.0.lock()["test"].listening.contains("c"));
    d.send(
        "ask",
        json!({"to":"f","text":"second synthetic check","revision":revision}),
    );
    let next = data(f.call("receive", json!({})));
    assert_ne!(next["request"], received["request"]);
    d.close();
    eventually(|| {
        let rooms = hub.0.lock();
        let room = &rooms["test"];
        !room.peer("d").unwrap().capable
            && room.items.iter().any(|item| {
                next["request"] == item.id
                    && !item.held
                    && matches!(item.status, "cancelled" | "uncertain")
            })
    });
    assert_eq!(
        f.call(
            "reply",
            json!({"request":next["request"],"approve":true,"text":"late"})
        )["isError"],
        true
    );
    f.close();
    eventually(|| !hub.0.lock()["test"].peer("f").unwrap().capable);
}

#[test]
fn launch_injection_preserves_accounts_knowledge_and_codex_resume() {
    let mut peer = Peer {
            version: None, trial: false, trial_available: false,
        name: None,
        role: None,
        id: id(),
        pty: id(),
        account: Some("other".into()),
        cwd: "/test".into(),
        provider: "Claude".into(),
        capable: false,
        ready: false,
        paused: false,
        pid: None,
        epoch: 0,
        pending_resume: false,
        resume_source: None,
        thread: None,
    };
    let config = json!({"mcpServers":{"ply":{"command":"existing","args":["a b"]},"native":{"command":"preserve"}}});
    let mut args = vec![
        "--session-id".to_owned(),
        id(),
        "--mcp-config".into(),
        config.to_string(),
    ];
    let bin = Path::new("/test dir/ply-mcp");
    let channel = Path::new("/local/channel");
    add_config(&peer, &mut args, bin, channel).unwrap();
    let value: Value = serde_json::from_str(&args[3]).unwrap();
    assert_eq!(value["mcpServers"]["ply"], config["mcpServers"]["ply"]);
    assert_eq!(
        value["mcpServers"]["native"],
        config["mcpServers"]["native"]
    );
    assert_eq!(
        value["mcpServers"]["ply_connect"]["command"],
        "/test dir/ply-mcp"
    );
    assert_eq!(peer.account.as_deref(), Some("other"));
    assert!(add_config(&peer, &mut args, bin, channel).is_none());
    peer.provider = "Codex".into();
    let mut args = vec!["resume".to_owned(), id()];
    assert!(add_config(&peer, &mut args, bin, channel).is_none());
    args.insert(0, "--no-daemon".into());
    let original = args.clone();
    add_config(&peer, &mut args, bin, channel).unwrap();
    assert!(args.ends_with(&original));
}

#[test]
fn a_missing_cli_flush_ack_is_uncertain_and_never_replayed() {
    let hub = Hub::default();
    let mut r = Room {
        enabled: true,
        ..Default::default()
    };
    for k in ["a", "b"] {
        r.nodes.push(Peer {
            version: None, trial: false, trial_available: false,
            name: None,
            role: None,
            id: k.into(),
            pty: k.into(),
            account: None,
            cwd: "/test".into(),
            provider: "Codex".into(),
            capable: true,
            ready: true,
            paused: false,
            thread: Some(id()),
            pid: None,
            epoch: 0,
            pending_resume: false,
            resume_source: None,
        });
    }
    let thread = r.nodes[1].thread.clone();
    r.control(Action::Link {
        requirements: vec![],
        from: "a".into(),
        to: "b".into(),
        both: true,
        topic: "Reviews".into(),
        repeat: false,
        delegate: None,
    })
    .unwrap();
    r.post(
        "a".into(),
        vec!["b".into()],
        "synthetic".into(),
        String::new(),
        false,
        true,
    )
    .unwrap();
    hub.0.lock().insert("w".into(), r);
    let binding = Binding {
        hub: hub.clone(),
        ws: "w".into(),
        key: "b".into(),
        pid: 0,
    };
    let (a, mut b) = UnixStream::pair().unwrap();
    b.set_read_timeout(Some(LIMIT)).unwrap();
    let job = thread::spawn(move || binding.serve(a));
    writeln!(b, "{}", json!({"tool":"receive","args":{},"thread":thread})).unwrap();
    let mut line = String::new();
    BufReader::new(&b).read_line(&mut line).unwrap();
    assert!(line.contains("synthetic"));
    {
        let rooms = hub.0.lock();
        let item = &rooms["w"].items[0];
        assert!(item.claimed.contains("b"));
        assert!(item.received.is_empty());
        assert!(serde_json::to_value(item).unwrap().get("claimed").is_none());
    }
    drop(b);
    assert!(job.join().unwrap().is_err());
    let rooms = hub.0.lock();
    assert_eq!(rooms["w"].items[0].status, "uncertain");
    assert!(rooms["w"].items[0].received.is_empty());
}

#[test]
fn unmeasured_cli_builds_keep_manual_relay() {
    assert!(compatible("Codex", Some("0.178.0")));
    assert!(compatible("Claude", Some("2.1.353")));
    assert!(compatible("Codex", Some("0.179.0")));
    assert!(!compatible("Codex", Some("0.179.0-beta")));
    assert!(compatible("Codex", Some("0.180.0")));
    assert!(compatible("Claude", Some("2.1.358")));
    assert!(!compatible("Codex", Some("0.180.1")));
    assert!(!compatible("Codex", Some("0.181.0")));
    assert!(!compatible("Claude", Some("2.1.357")));
    assert!(!compatible("Codex", None));
    assert!(!compatible("Claude", None));
    assert!(!compatible("Claude", Some("2.1.353-beta")));
}

#[test]
fn takeover_during_validation_keeps_the_same_ask_waiting_for_a_human() {
    use crate::connect::tests::{fixture, link};
    let hub = Hub::default();
    let mut room = fixture();
    let tid = room.peer("d").unwrap().thread.clone();
    link(&mut room, "d", "f", None);
    hub.0.lock().insert("w".into(), room);
    let binding = Binding {
        hub: hub.clone(),
        ws: "w".into(),
        key: "d".into(),
        pid: 0,
    };
    let (a, mut b) = UnixStream::pair().unwrap();
    let (tx, rx) = mpsc::channel();
    let job = thread::spawn(move || {
        binding.serve_checked(a, |id| {
            let mut rooms = binding.hub.0.lock();
            let r = rooms.get_mut("w").unwrap();
            if r.items[0].status == "approved" {
                r.control(Action::Takeover { id: id.into() }).unwrap();
                tx.send(()).unwrap();
            }
            Some(())
        })
    });
    writeln!(
        b,
        "{}",
        json!({"tool":"ask","args":{"to":"f","text":"Review?","revision":"r1"},"thread":tid})
    )
    .unwrap();
    eventually(|| !hub.0.lock()["w"].items.is_empty());
    let id = {
        let mut rooms = hub.0.lock();
        let r = rooms.get_mut("w").unwrap();
        let id = r.items[0].id.clone();
        r.review(&id, "f".into(), true, "OK".into(), false).unwrap();
        r.control(Action::Decide {
            reason: None,
            id: id.clone(),
            approve: true,
        })
        .unwrap();
        id
    };
    rx.recv_timeout(LIMIT).unwrap();
    b.set_read_timeout(Some(Duration::from_millis(450)))
        .unwrap();
    let err = b
        .read(&mut [0])
        .expect_err("no result before manual decision");
    assert!(matches!(
        err.kind(),
        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
    ));
    {
        let mut rooms = hub.0.lock();
        let r = rooms.get_mut("w").unwrap();
        assert_eq!(r.items.len(), 1);
        assert!(r.items[0].held);
        assert_eq!(r.items[0].status, "manual");
        r.control(Action::Decide {
            reason: Some("Missing evidence".into()),
            id,
            approve: false,
        })
        .unwrap();
    }
    b.set_read_timeout(Some(LIMIT)).unwrap();
    let mut line = String::new();
    BufReader::new(&b).read_line(&mut line).unwrap();
    assert!(
        line.contains("rejected")
            && line.contains("Missing evidence")
            && !line.contains("approved")
    );
    // End the protocol with an empty frame, keeping the peer open until
    // the server has processed the ACK and cleared its socket timeout.
    b.write_all(b"ACK\n\n").unwrap();
    job.join().unwrap().unwrap();
}

#[test]
fn stop_during_standby_validation_leaves_note_for_explicit_pickup() {
    use crate::connect::tests::{fixture, link};
    let hub = Hub::default();
    let mut room = fixture();
    let tid = room.peer("d").unwrap().thread.clone();
    link(&mut room, "d", "f", None);
    room.set_standby("d", true).unwrap();
    let ticket = room.standby["d"].ticket.clone();
    room.post(
        "f".into(),
        vec!["d".into()],
        "held note".into(),
        String::new(),
        false,
        true,
    )
    .unwrap();
    hub.0.lock().insert("test".into(), room);
    let binding = Binding {
        hub: hub.clone(),
        ws: "test".into(),
        key: "d".into(),
        pid: 0,
    };
    let (a, mut b) = UnixStream::pair().unwrap();
    b.set_read_timeout(Some(LIMIT)).unwrap();
    let job = thread::spawn(move || {
        binding.serve_checked(a, |_| {
            let mut rooms = binding.hub.0.lock();
            let r = rooms.get_mut("test").unwrap();
            r.control(Action::Standby {
                id: "d".into(),
                enabled: false,
            })
            .unwrap();
            r.control(Action::Standby {
                id: "d".into(),
                enabled: true,
            })
            .unwrap();
            Some(())
        })
    });
    writeln!(
        b,
        "{}",
        json!({"tool":"standby","args":{"ticket":ticket},"thread":tid})
    )
    .unwrap();
    let mut line = String::new();
    BufReader::new(&b).read_line(&mut line).unwrap();
    assert_eq!(serde_json::from_str::<Value>(&line).unwrap()["ok"], false);
    assert!(!line.contains("held note"));
    // Allow the coordinator to clear the timeout before closing on macOS.
    b.write_all(b"ACK\n\n").unwrap();
    job.join().unwrap().unwrap();
    let rooms = hub.0.lock();
    let r = &rooms["test"];
    assert_eq!(r.items[0].status, "sent");
    assert!(r.items[0].received.is_empty() && r.items[0].claimed.is_empty());
    assert_eq!(r.standby["d"].remaining, 6);
    assert_ne!(r.standby["d"].ticket, ticket);
}

#[test]
fn manual_opinion_during_pickup_does_not_cancel_the_group() {
    use crate::connect::tests::{fixture, link};
    let hub = Hub::default();
    let mut room = fixture();
    let tid = room.peer("f").unwrap().thread.clone();
    link(&mut room, "d", "f", None);
    link(&mut room, "d", "a", None);
    let id = room
        .post(
            "d".into(),
            vec!["a".into(), "f".into()],
            "group review".into(),
            "task".into(),
            true,
            true,
        )
        .unwrap();
    hub.0.lock().insert("w".into(), room);
    let binding = Binding {
        hub: hub.clone(),
        ws: "w".into(),
        key: "f".into(),
        pid: 0,
    };
    let (a, mut b) = UnixStream::pair().unwrap();
    b.set_read_timeout(Some(LIMIT)).unwrap();
    let job = thread::spawn(move || {
        binding.serve_checked(a, |id| {
            let mut rooms = binding.hub.0.lock();
            let room = rooms.get_mut("w").unwrap();
            room.review(id, "f".into(), true, "Recorded".into(), false)
                .unwrap();
            Some(())
        })
    });
    writeln!(b, "{}", json!({"tool":"receive","args":{},"thread":tid})).unwrap();
    let mut line = String::new();
    BufReader::new(&b).read_line(&mut line).unwrap();
    assert_eq!(serde_json::from_str::<Value>(&line).unwrap()["ok"], false);
    assert!(!line.contains("group review"));
    b.write_all(b"ACK\n\n").unwrap();
    job.join().unwrap().unwrap();
    let mut rooms = hub.0.lock();
    let room = rooms.get_mut("w").unwrap();
    assert_eq!(room.items[0].status, "waiting");
    assert!(room.items[0].received.is_empty());
    assert!(!room.items[0].claimed.contains("f"));
    room.review(&id, "a".into(), true, "Second".into(), false)
        .unwrap();
    assert_eq!(room.items[0].status, "manual");
}

#[test]
fn disappearing_worktree_stops_the_approved_handoff() {
    use crate::connect::tests::{fixture, link};
    // A real detached worktree, entirely inside this test's temporary directory.
    let repo = tempfile::tempdir().unwrap();
    let copy = repo.path().join("copy");
    let git = move |args: &[&str]| {
        let out = crate::platform::git_command()
            .current_dir(repo.path())
            .args([
                "-c",
                "core.hooksPath=/dev/null",
                "-c",
                "commit.gpgSign=false",
            ])
            .args(args)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
    };
    git(&["init", "-q"]);
    git(&[
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "commit",
        "--allow-empty",
        "-m",
        "Synthetic",
    ]);
    git(&["worktree", "add", "--detach", "copy", "HEAD"]);
    let sha = crate::worktrees::head_sha(&copy).unwrap();
    let hub = Hub::default();
    let mut room = fixture();
    let tid = room.peer("d").unwrap().thread.clone();
    room.nodes.iter_mut().find(|p| p.id == "d").unwrap().cwd = copy.to_str().unwrap().into();
    link(&mut room, "d", "f", None);
    hub.0.lock().insert("w".into(), room);
    let binding = Binding {
        hub: hub.clone(),
        ws: "w".into(),
        key: "d".into(),
        pid: 0,
    };
    let (a, mut b) = UnixStream::pair().unwrap();
    b.set_read_timeout(Some(LIMIT)).unwrap();
    let job = thread::spawn(move || {
        binding.serve_checked(a, |id| {
            assert_eq!(binding.hub.0.lock()["w"].items[0].status, "approved");
            assert!(binding.validate(id).is_some());
            git(&["worktree", "remove", "copy"]);
            assert!(!copy.exists());
            binding.validate(id)
        })
    });
    writeln!(
        b,
        "{}",
        json!({"tool":"ask","args":{"to":"f","text":"Review?","revision":sha},"thread":tid})
    )
    .unwrap();
    eventually(|| !hub.0.lock()["w"].items.is_empty());
    {
        let mut rooms = hub.0.lock();
        let r = rooms.get_mut("w").unwrap();
        let id = r.items[0].id.clone();
        r.review(&id, "f".into(), true, "OK".into(), false).unwrap();
        r.control(Action::Decide {
            reason: None,
            id,
            approve: true,
        })
        .unwrap();
    }
    let mut line = String::new();
    BufReader::new(&b).read_line(&mut line).unwrap();
    assert_eq!(serde_json::from_str::<Value>(&line).unwrap()["ok"], false);
    assert!(!line.contains("approved"));
    b.write_all(b"ACK\n\n").unwrap();
    job.join().unwrap().unwrap();
    let rooms = hub.0.lock();
    let item = &rooms["w"].items[0];
    assert_eq!(item.status, "cancelled");
    assert!(!item.held && !item.reportable);
}
