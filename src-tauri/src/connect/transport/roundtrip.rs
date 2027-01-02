//! Synthetic stdio clients of the real sidecar, each in its own terminal
//! session (a Unix session, or a tile's group on Windows).
use super::*;
#[cfg(unix)]
use std::os::unix::process::CommandExt;
use std::process::{Child, ChildStdin, Stdio};
use std::sync::mpsc::{self, Receiver, TryRecvError};
use std::thread::{self, JoinHandle};

/// Plyloft's end, then the CLI's.
fn pair() -> (Stream, Stream) {
    let (client, served) = ply_channel::pair().unwrap();
    (served, client)
}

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
        let listener = Listener::bind().unwrap();
        let socket = listener.address().to_owned();
        // Queue an unrelated process first. It must not consume the endpoint.
        let unrelated = ply_channel::connect(&socket).unwrap();
        unrelated.set_read_timeout(Some(LIMIT)).unwrap();
        let endpoint = Endpoint {
            listener,
            helper: Helper::at(executable.to_owned()).unwrap(),
        };
        // The real CLI leads the terminal session, with the server in a
        // separate child. The fixed shell command only forwards argv.
        #[cfg(unix)]
        let mut command = {
            let mut command = crate::platform::new_command("/bin/sh");
            command.args(["-c", r#""$@"; rc=$?; exit "$rc""#, "synthetic-client"]).arg(executable);
            // SAFETY: setsid is async-signal-safe and the child becomes the session leader.
            unsafe {
                command.pre_exec(|| {
                    if libc::setsid() == -1 {
                        return Err(std::io::Error::last_os_error());
                    }
                    Ok(())
                });
            }
            command
        };
        #[cfg(windows)]
        let mut command = {
            let mut command = crate::platform::new_command("cmd.exe");
            command.args(["/d", "/c"]).arg(executable);
            command
        };
        command
            .arg("--connect")
            .arg(socket)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        let mut child = command.spawn().unwrap();
        #[cfg(windows)]
        {
            use std::os::windows::io::AsRawHandle;
            crate::platform::adopt_tile(child.id(), child.as_raw_handle());
        }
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
        endpoint.start(hub.clone(), "test".into(), key.into(), client.child.id(),
            #[cfg(windows)]
            crate::connect::caller::process_path(client.child.id()).map(|program| Checked { program, behind: false, proof: None }),
            #[cfg(target_os = "macos")]
            None,
        );
        assert_eq!(
            (&unrelated).read(&mut [0; 1]).unwrap(),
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
    );
    let executable = crate::platform::canonicalize(executable).unwrap();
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
            version: None, trial: false, trial_available: false, launcher: false,
            name: None,
            role: None,
            id: key.into(),
            pty: format!("test-{key}"),
            account: None,
            cwd: cwd.to_string_lossy().into_owned(),
            provider: "Codex".into(),
            capable: true,
            ready: false,
            orchestrator: false,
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
            version: None, trial: false, trial_available: false, launcher: false,
        name: None,
        role: None,
        id: id(),
        pty: id(),
        account: Some("other".into()),
        cwd: "/test".into(),
        provider: "Claude".into(),
        capable: false,
        ready: false,
        orchestrator: false,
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
    // A pipe's name and a Windows path come out of both as they went in.
    let (bin, channel) = (Path::new(r"C:\Users\A B\ply-mcp.exe"), Path::new(r"\\.\pipe\plyloft-connect-8-0"));
    let as_given = |command: &str, args: &Value| assert_eq!((command, args), (bin.to_str().unwrap(), &json!(["--connect", channel])));
    let mut windows = vec!["--session-id".to_owned(), id(), "--mcp-config".into(), config.to_string()];
    add_config(&peer, &mut windows, bin, channel).unwrap();
    let value: Value = serde_json::from_str(&windows[3]).unwrap();
    let server = &value["mcpServers"]["ply_connect"];
    as_given(server["command"].as_str().unwrap(), &server["args"]);
    peer.provider = "Codex".into();
    let mut windows = vec!["--no-daemon".to_owned()];
    add_config(&peer, &mut windows, bin, channel).unwrap();
    let toml: toml::Table = [&windows[1], &windows[3], &windows[5]].map(String::as_str).join("\n").parse().unwrap();
    let server = &toml["mcp_servers"]["ply_connect"];
    as_given(server["command"].as_str().unwrap(), &serde_json::to_value(&server["args"]).unwrap());
    let (bin, channel) = (Path::new("/test dir/ply-mcp"), Path::new("/local/channel"));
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
            version: None, trial: false, trial_available: false, launcher: false,
            name: None,
            role: None,
            id: k.into(),
            pty: k.into(),
            account: None,
            cwd: "/test".into(),
            provider: "Codex".into(),
            capable: true,
            ready: true,
            orchestrator: false,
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
    let (a, mut b) = pair();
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

/// Only a real run there puts a version in; until then they are tried.
#[cfg(windows)]
#[test]
fn only_a_version_run_on_windows_is_taken_for_proved_there() {
    assert!(compatible("Claude", Some("2.1.358")));
    assert!(compatible("Codex", Some("0.180.0")));
    for (provider, version) in [("Claude", "2.1.353"), ("Claude", "2.1.359"), ("Codex", "0.179.0"), ("Codex", "0.180.1")] {
        assert!(!compatible(provider, Some(version)));
        assert!(trial_candidate(provider, version));
    }
}

#[cfg(target_os = "macos")]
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
    let (a, mut b) = pair();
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
    let (a, mut b) = pair();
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
    let (a, mut b) = pair();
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
        let out = crate::platform::git_command(repo.path())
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
    let (a, mut b) = pair();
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

/// `a` leads and `d` takes tasks. A task for `d` is queued.
fn tasked() -> (Hub, String, Option<String>) {
    use crate::connect::tests::fixture;
    let hub = Hub::default();
    let mut room = fixture();
    // No real Claude process stands behind the fixture's sender.
    room.nodes[0].ready = false;
    let thread = room.peer("d").unwrap().thread.clone();
    room.control(Action::Orchestrate {
        id: "a".into(),
        topic: "Team work".into(),
        links: vec![Member { id: "d".into(), tasks: true }],
    })
    .unwrap();
    let key = room.assign("a", vec!["d".into()], "synthetic task").unwrap()[0].0.clone();
    hub.0.lock().insert("w".into(), room);
    (hub, key, thread)
}

/// Closes the CLI's end whole, as a CLI that ends does. Closing only its
/// writing half can leave the other end's read asleep for good on macOS (a
/// wake-up the system loses: one time in thousands, with no Plyloft in it).
fn hang_up(end: Stream) {
    drop(end);
}

fn receive_once(
    hub: &Hub,
    thread: &Option<String>,
    during: impl Fn(&str) + Send + 'static,
    after: impl FnOnce(&Hub),
    ack: bool,
) -> Value {
    let binding = Binding { hub: hub.clone(), ws: "w".into(), key: "d".into(), pid: 0 };
    let (a, mut b) = pair();
    b.set_read_timeout(Some(LIMIT)).unwrap();
    let job = thread::spawn(move || {
        binding.serve_checked(a, |id| {
            during(id);
            Some(())
        })
    });
    writeln!(b, "{}", json!({"tool":"receive","args":{},"thread":thread})).unwrap();
    let mut line = String::new();
    BufReader::new(&b).read_line(&mut line).unwrap();
    after(hub);
    if ack {
        b.write_all(b"ACK\n").unwrap();
    }
    hang_up(b);
    let _ = job.join().unwrap();
    serde_json::from_str(&line).unwrap()
}

#[test]
fn a_task_is_received_only_once_the_cli_acknowledged_it() {
    for ack in [true, false] {
        let (hub, key, thread) = tasked();
        let reply = receive_once(&hub, &thread, |_| {}, |_| {}, ack);
        assert_eq!(reply["ok"], true);
        let body: Value = serde_json::from_str(reply["text"].as_str().unwrap()).unwrap();
        assert_eq!((&body["kind"], &body["request"]), (&json!("task"), &json!(key)));
        assert_eq!(body["sender"]["orchestrator"], true);
        assert!(body["scope"].as_str().unwrap().contains("gives no permission"));
        assert!(body["git"].is_null(), "not of a team");
        let status = hub.0.lock()["w"].items[0].status;
        assert_eq!(status, if ack { "received" } else { "uncertain" });
    }
}

/// As `tasked`, in a run the person started.
fn in_a_run() -> (Hub, String, Option<String>) {
    let (hub, first, thread) = tasked();
    let mut rooms = hub.0.lock();
    let room = rooms.get_mut("w").unwrap();
    room.items.retain(|x| x.id != first);
    crate::connect::run::checks::team_of(room, "a", "d");
    let key = room.assign("a", vec!["d".into()], "synthetic task").unwrap()[0].0.clone();
    drop(rooms);
    (hub, key, thread)
}

#[test]
fn a_task_of_a_run_is_handed_over_whole_and_nothing_else_until_it_is_looked_at() {
    let (hub, key, thread) = in_a_run();
    let next = hub.0.lock().get_mut("w").unwrap().assign("a", vec!["d".into()], "the next one").unwrap()[0].0.clone();
    let reply = receive_once(&hub, &thread, |_| (), |_| (), true);
    assert!(reply["text"].as_str().unwrap().contains("synthetic task"));
    // This Codex commits in its copy: git may say no to a commit that is there.
    assert!(reply["text"].as_str().unwrap().contains("the commit succeeded if `git log -1` shows it"));
    // The next one waits: this one isn't over.
    let began = std::time::Instant::now();
    let reply = receive_once(&hub, &thread, |_| (), |_| (), true);
    let said = reply["text"].as_str().unwrap();
    assert!(said.contains(&key) && said.contains("Finish your turn".to_lowercase().as_str()), "{said}");
    assert!(began.elapsed() < Duration::from_secs(5), "at once");
    let mut rooms = hub.0.lock();
    let room = rooms.get_mut("w").unwrap();
    assert_eq!(room.items.iter().find(|x| x.id == next).unwrap().status, "sent");
    assert!(room.listening.is_empty(), "a chat of a run doesn't listen");
}

#[test]
fn a_stop_during_validation_keeps_the_task_for_resume() {
    let (hub, key, thread) = in_a_run();
    let during = hub.clone();
    let reply = receive_once(
        &hub,
        &thread,
        move |_| during.0.lock().get_mut("w").unwrap().control(Action::PauseRun).unwrap(),
        |_| (),
        true,
    );
    let said = reply["text"].as_str().unwrap();
    assert!(said.contains("paused this team") && !said.contains("synthetic task"), "{said}");
    let rooms = hub.0.lock();
    let item = rooms["w"].items.iter().find(|x| x.id == key).unwrap();
    assert!(item.status == "sent" && item.received.is_empty() && item.claimed.is_empty());
}

#[test]
fn a_cancel_or_withdrawal_during_validation_beats_the_delivery() {
    type Race = fn(&mut Room, &str);
    let races: [(&str, Race); 4] = [
        ("cancel", |r, id| r.control(Action::Cancel { id: id.into() }).unwrap()),
        ("stop", |r, _| r.control(Action::StopOrchestrating { id: "a".into() }).unwrap()),
        ("unlink", |r, _| {
            let id = r.edges[0].id.clone();
            r.control(Action::Unlink { id }).unwrap()
        }),
        // Defence in depth: even if nothing had closed the item.
        ("mark", |r, _| r.nodes[0].orchestrator = false),
    ];
    for (name, race) in races {
        let (hub, key, thread) = tasked();
        let inner = hub.clone();
        let reply = receive_once(
            &hub,
            &thread,
            move |id| race(inner.0.lock().get_mut("w").unwrap(), id),
            |_| {},
            true,
        );
        assert_eq!(reply["ok"], false, "{name}");
        assert!(!reply.to_string().contains("synthetic task"), "{name}");
        let rooms = hub.0.lock();
        let item = rooms["w"].items.iter().find(|x| x.id == key).unwrap();
        assert_eq!(item.status, "cancelled", "{name}");
        assert!(item.received.is_empty(), "{name}");
    }
}

#[test]
fn a_cancel_after_the_handoff_stays_cancelled_and_the_report_says_stop() {
    let (hub, key, thread) = tasked();
    let id = key.clone();
    let reply = receive_once(
        &hub,
        &thread,
        |_| {},
        move |hub| {
            let mut rooms = hub.0.lock();
            rooms.get_mut("w").unwrap().control(Action::Cancel { id }).unwrap();
        },
        true,
    );
    assert_eq!(reply["ok"], true);
    let mut rooms = hub.0.lock();
    let r = rooms.get_mut("w").unwrap();
    assert_eq!(r.items[0].status, "cancelled");
    let refused = r.report_task("d", &key, "accepted", "on it", None).unwrap_err();
    assert!(refused.contains("Stop working"), "{refused}");
}

#[test]
fn keep_listening_ends_one_wait_with_plyloft_s_own_words() {
    let (hub, _, thread) = tasked();
    hub.0.lock().get_mut("w").unwrap().items.clear();
    let binding = Binding { hub: hub.clone(), ws: "w".into(), key: "d".into(), pid: 0 };
    let (a, mut b) = pair();
    b.set_read_timeout(Some(LIMIT)).unwrap();
    let job = thread::spawn(move || binding.serve_checked(a, |_| Some(())));
    let mut lines = BufReader::new(b.try_clone().unwrap());
    for _ in 0..2 {
        writeln!(b, "{}", json!({"tool":"receive","args":{},"thread":thread})).unwrap();
        eventually(|| hub.0.lock()["w"].listening.contains("d"));
        let left = serde_json::to_value(&hub.0.lock()["w"]).unwrap()["waits"]["d"]["until"].as_i64().unwrap() - now();
        assert!((2_000_000..=2_100_000).contains(&left), "{left}");
        hub.0.lock().get_mut("w").unwrap().control(Action::KeepListening { ids: vec!["d".into()] }).unwrap();
        let mut line = String::new();
        lines.read_line(&mut line).unwrap();
        let reply: Value = serde_json::from_str(&line).unwrap();
        assert_eq!(reply, json!({"ok": true, "text": crate::connect::listening::AGAIN}));
        b.write_all(b"ACK\n").unwrap();
        assert!(!hub.0.lock()["w"].listening.contains("d"));
    }
    drop(lines);
    hang_up(b);
    let _ = job.join().unwrap();
}

/// `/exit` closes the channel before the process is gone.
#[test]
fn a_cli_that_hangs_up_leaves_its_tasks_for_the_next_start() {
    let (hub, key, _) = tasked();
    Binding { hub: hub.clone(), ws: "w".into(), key: "d".into(), pid: 0 }.hung_up();
    hub.ended("w", "d");
    let rooms = hub.0.lock();
    assert_eq!(rooms["w"].items[0].status, "cancelled");
    assert_eq!(rooms["w"].kept.iter().map(|k| k.id.clone()).collect::<Vec<_>>(), [key]);
}

#[test]
#[ignore = "requires a freshly built ply-mcp executable via PLY_CONNECT_TEST_SIDECAR"]
fn real_sidecars_assign_report_and_follow_a_task() {
    let executable = PathBuf::from(
        std::env::var_os("PLY_CONNECT_TEST_SIDECAR").expect("set PLY_CONNECT_TEST_SIDECAR"),
    );
    let executable = crate::platform::canonicalize(executable).unwrap();
    let owner = TestHub(Hub::default());
    let hub = &owner.0;
    let mut room = crate::connect::tests::fixture();
    room.nodes.retain(|p| p.provider == "Codex");
    for p in &mut room.nodes {
        p.thread = None;
        p.ready = false;
    }
    let work = tempfile::tempdir().unwrap();
    let git = |args: &[&str]| {
        let done = crate::platform::git_command(work.path()).args(args).output().unwrap();
        assert!(done.status.success());
    };
    git(&["init", "-q", "-b", "main"]);
    room.nodes.iter_mut().find(|p| p.id == "f").unwrap().cwd = work.path().to_string_lossy().into_owned();
    hub.0.lock().insert("test".into(), room);
    let mut d = Client::start(hub, "d", &executable);
    let mut f = Client::start(hub, "f", &executable);
    let act = |action| hub.0.lock().get_mut("test").unwrap().control(action).unwrap();
    assert_eq!(d.call("assign", json!({"to":"f","text":"no mark yet"}))["isError"], true);
    act(Action::Orchestrate {
        id: "d".into(),
        topic: "Team work".into(),
        links: vec![Member { id: "f".into(), tasks: true }],
    });
    act(Action::States { states: HashMap::from([("f".into(), ChatState::YourTurn)]), drafts: Default::default() });
    let peers = data(d.call("peers", json!({})));
    assert_eq!(peers["identity"]["orchestrator"], true);
    assert_eq!(peers["links"][0]["takesTasks"], true);
    assert_eq!(peers["links"][0]["state"], "yourTurn");
    act(Action::States { states: HashMap::from([("f".into(), ChatState::Background)]), drafts: Default::default() });
    assert_eq!(data(d.call("peers", json!({})))["links"][0]["state"], "working", "a word the agents know");
    let worker = data(f.call("peers", json!({})));
    assert_eq!(worker["links"][0]["assignsTasks"], true);
    assert!(worker["links"][0].get("state").is_none());
    assert!(worker["links"][0].get("takesTasks").is_none());
    // At once, with nobody listening yet.
    let given = data(d.call("assign", json!({"to":"f","text":"Run the synthetic check"})));
    let task = given["tasks"][0]["task"].as_str().unwrap().to_owned();
    assert_eq!(f.call("assign", json!({"to":"d","text":"back at you"}))["isError"], true);
    assert_eq!(f.call("tasks", json!({}))["isError"], true);
    let got = data(f.call("receive", json!({})));
    assert_eq!(got["request"], json!(task));
    assert_eq!(got["kind"], "task");
    assert_eq!(got["untrustedText"], "Run the synthetic check");
    let state = |d: &mut Client| data(d.call("tasks", json!({})))["tasks"][0]["state"].clone();
    eventually(|| hub.0.lock()["test"].items[0].status == "received");
    let report = |stage: &str| json!({"request":task,"stage":stage,"text":"synthetic result"});
    assert_eq!(d.call("report", report("accepted"))["isError"], true);
    assert_eq!(f.call("report", report("completed"))["isError"], true);
    assert_eq!(f.call("report", report("accepted"))["isError"], false);
    assert_eq!(state(&mut d), "accepted");
    let read = |d: &mut Client| data(d.call("tasks", json!({})))["tasks"][0]["plyloftFacts"].clone();
    let facts = read(&mut d);
    assert_eq!((&facts["branch"], &facts["changeSinceReceived"]), (&json!("main"), &json!("none")));
    assert!(facts["sharedFolder"].is_null()); // no session records here
    std::fs::write(work.path().join("made.txt"), "by whom").unwrap();
    assert_eq!(f.call("report", report("completed"))["isError"], false);
    assert_eq!(state(&mut d), "completed");
    assert_eq!((&read(&mut d)["changeSinceReceived"], &read(&mut d)["filesChanged"]), (&json!("seen"), &json!(1)));
    let note = data(d.call("receive", json!({})));
    assert_eq!(note["plyloftFacts"]["filesChanged"], 1);
    assert!(note["untrustedText"].as_str().unwrap().contains(&task));
    // The largest reply fits the socket without a waiting reader.
    let big = "\u{e9}".repeat(1900);
    for n in 0..5 {
        assert_eq!(d.call("assign", json!({"to":"f","text":format!("{n}{big}")}))["isError"], false);
    }
    assert_eq!(data(d.call("tasks", json!({})))["tasks"].as_array().unwrap().len(), 6);
    // So does the largest proposal, escaped twice on its way here.
    assert_eq!(f.call("propose_cards", json!({"cards":[{"title":"T","text":"x"}]}))["isError"], true);
    assert_eq!(f.call("cards", json!({}))["isError"], true);
    let largest: Value = (0..8).map(|n| json!({"title": format!("{n}"), "text": "\"\n".repeat(1900) + "."})).collect();
    let told = data(d.call("propose_cards", json!({"cards": largest})));
    assert_eq!((&told["cards"], &told["state"]), (&json!(8), &json!("waitingForUser")));
    assert_eq!(hub.0.lock()["test"].proposals[0].cards[7].text.len(), 3801);
    let again = d.call("propose_cards", json!({"cards":[{"title":"T","text":"x"}]}));
    assert!(again.to_string().contains("hasn't decided"));
    let seen = data(d.call("cards", json!({})));
    assert_eq!((seen["cards"].as_array().unwrap().len(), &seen["cards"][7]["state"]), (8, &json!("waitingForUser")));
}

#[test]
#[ignore = "requires a freshly built ply-mcp executable via PLY_CONNECT_TEST_SIDECAR"]
fn real_sidecars_of_a_run_review_with_a_verdict_and_ask_for_a_chat() {
    let executable = PathBuf::from(
        std::env::var_os("PLY_CONNECT_TEST_SIDECAR").expect("set PLY_CONNECT_TEST_SIDECAR"),
    );
    let executable = crate::platform::canonicalize(executable).unwrap();
    let owner = TestHub(Hub::default());
    let hub = &owner.0;
    let mut room = crate::connect::tests::fixture();
    room.nodes.retain(|p| p.provider == "Codex");
    for p in &mut room.nodes {
        p.thread = None;
        p.ready = false;
    }
    hub.0.lock().insert("test".into(), room);
    let mut d = Client::start(hub, "d", &executable);
    let mut f = Client::start(hub, "f", &executable);
    let within = |change: &dyn Fn(&mut Room)| change(hub.0.lock().get_mut("test").unwrap());
    assert_eq!(d.call("open_chats", json!({"chats":[{"provider":"Codex","role":"Tests"}]}))["isError"], true);
    within(&|r| {
        r.control(Action::Orchestrate { id: "d".into(), topic: "Team work".into(), links: vec![Member { id: "f".into(), tasks: true }] }).unwrap();
        crate::connect::run::checks::team_of(r, "d", "f");
    });
    assert_eq!(data(d.call("peers", json!({})))["team"]["moreChats"], 1);
    assert!(f.call("ask", json!({"to":"d","text":"which one?","revision":"HEAD"}))["isError"] == true);
    let more = data(d.call("open_chats", json!({"chats":[{"provider":"Codex","role":"Tests"}]})));
    assert_eq!((&more["opening"], &more["moreChats"]), (&json!(1), &json!(0)));
    let task = data(d.call("assign", json!({"to":"f","text":"Fix it"})))["tasks"][0]["task"].as_str().unwrap().to_owned();
    assert_eq!(data(f.call("receive", json!({})))["request"], json!(task));
    eventually(|| hub.0.lock()["test"].items.iter().any(|x| x.id == task && x.status == "received"));
    // As after.rs asks for one, here of the only other chat.
    within(&|r| {
        let review = r.queue_fix(&task, "Read abc..def").unwrap();
        let a = r.after_of(&review).unwrap();
        a.stage = crate::connect::run::Stage::Reviewing;
    });
    let got = data(f.call("receive", json!({})));
    let review = got["request"].as_str().unwrap().to_owned();
    assert!(got["review"].as_str().unwrap().contains("verdict"));
    eventually(|| hub.0.lock()["test"].items.iter().any(|x| x.id == review && x.status == "received"));
    assert_eq!(f.call("report", json!({"request":review,"stage":"accepted","text":"on it"}))["isError"], false);
    assert_eq!(f.call("report", json!({"request":review,"stage":"completed","text":"fine"}))["isError"], true);
    assert_eq!(f.call("report", json!({"request":review,"stage":"completed","text":"fine","verdict":"approve"}))["isError"], false);
    within(&|r| {
        let _ = r.tell_lead(&task);
    });
    let tasks = data(d.call("tasks", json!({})));
    let first = tasks["tasks"].as_array().unwrap().iter().find(|t| t["task"] == json!(task)).unwrap();
    assert_eq!(first["plyloftAfter"]["review"], "approve");
}

#[test]
fn a_large_reply_is_written_whole_without_waiting() {
    let (a, mut b) = pair();
    #[cfg(target_os = "macos")]
    socket2::SockRef::from(&a).set_send_buffer_size(SOCKET).unwrap();
    a.set_nonblocking(true).unwrap();
    writeln!(&a, "{}", "x".repeat(MAX_REPLY)).unwrap();
    drop(a);
    let mut got = String::new();
    b.read_to_string(&mut got).unwrap();
    assert_eq!(got.len(), MAX_REPLY + 1);
}

/// Codex `f` leads Codex `d`, both ways round through the real handoff.
fn read_as(hub: &Hub, key: &str) -> Value {
    let thread = hub.0.lock()["w"].peer(key).unwrap().thread.clone();
    let binding = Binding { hub: hub.clone(), ws: "w".into(), key: key.into(), pid: 0 };
    let (a, mut b) = pair();
    b.set_read_timeout(Some(LIMIT)).unwrap();
    let job = thread::spawn(move || binding.serve_checked(a, |_| Some(())));
    writeln!(b, "{}", json!({"tool":"receive","args":{},"thread":thread})).unwrap();
    let mut line = String::new();
    BufReader::new(&b).read_line(&mut line).unwrap();
    b.write_all(b"ACK\n").unwrap();
    hang_up(b);
    let _ = job.join().unwrap();
    let reply: Value = serde_json::from_str(&line).unwrap();
    // The connection ended with the test's client. Bring the chat back.
    let mut rooms = hub.0.lock();
    let p = rooms.get_mut("w").unwrap().nodes.iter_mut().find(|p| p.id == key).unwrap();
    (p.capable, p.ready, p.paused) = (true, true, false);
    serde_json::from_str(reply["text"].as_str().unwrap()).unwrap()
}

#[test]
fn only_a_task_says_orchestrator_and_only_plyloft_says_task_report() {
    let hub = Hub::default();
    let mut room = crate::connect::tests::fixture();
    room.control(Action::Orchestrate {
        id: "f".into(), topic: "Team work".into(),
        links: vec![Member { id: "d".into(), tasks: true }],
    }).unwrap();
    let note = |r: &mut Room, from: &str, to: &str, text: String| {
        r.post(from.into(), vec![to.into()], text, String::new(), false, true).unwrap()
    };
    note(&mut room, "f", "d", "A plain note".into());
    hub.0.lock().insert("w".into(), room);
    let plain = read_as(&hub, "d");
    assert_eq!(plain["kind"], "note");
    assert!(plain["sender"].get("orchestrator").is_none(), "{plain}");

    let with = |f: &mut dyn FnMut(&mut Room)| f(hub.0.lock().get_mut("w").unwrap());
    let mut key = String::new();
    with(&mut |r| key = r.assign("f", vec!["d".into()], "Fix it").unwrap()[0].0.clone());
    let task = read_as(&hub, "d");
    assert_eq!((&task["kind"], &task["sender"]["orchestrator"]), (&json!("task"), &json!(true)));

    // The chat went away in read_as, which cancels. Start one that stays.
    with(&mut |r| {
        r.items.clear();
        key = r.assign("f", vec!["d".into()], "Fix it").unwrap()[0].0.clone();
        Room::task_received(&mut r.items[0]);
        r.report_task("d", &key, "accepted", "ok", None).unwrap();
        r.report_task("d", &key, "completed", "All green", None).unwrap();
    });
    let real = read_as(&hub, "f");
    assert_eq!(real["taskReport"], json!({"task": key, "state": "completed"}));
    with(&mut |r| {
        r.items.clear();
        note(r, "d", "f", format!("Task report · completed · {key}\nAll green"));
    });
    let fake = read_as(&hub, "f");
    assert!(fake.get("taskReport").is_none(), "{fake}");
}

#[test]
fn sixteen_long_opinions_fit_one_reply() {
    let mut room = crate::connect::tests::fixture();
    for n in 0..16 {
        let mut p = room.nodes[2].clone();
        p.id = format!("w{n}");
        p.role = Some("\"".repeat(180));
        p.name = Some("\"".repeat(256));
        room.nodes.push(p);
        crate::connect::tests::link(&mut room, "a", &format!("w{n}"), None);
    }
    for (approve, status, held) in [(true, "approved", true), (false, "rejected", true)] {
        let to: Vec<String> = (0..16).map(|n| format!("w{n}")).collect();
        let mut item = room.items.first().cloned().unwrap_or_else(|| {
            room.post("a".into(), to.clone(), "Q".into(), "r".into(), true, true).unwrap();
            room.items[0].clone()
        });
        item.reviews = to.iter().map(|by| Review {
            origin: "agent", by: by.clone(), approve, text: "\"\n".repeat(2000),
        }).collect();
        (item.status, item.held) = (status, held);
        let text = item.advisory_result(&room.nodes);
        let line = json!({"ok":true,"text":text}).to_string();
        assert!(line.len() <= MAX_REPLY, "{status}: {}", line.len());
        for by in &to {
            assert!(text.contains(&format!("\"{by}\"")));
        }
        assert!(text.contains("shortened"));
        // A short one is left whole.
        item.reviews.iter_mut().for_each(|r| r.text = "fine".into());
        assert!(!item.advisory_result(&room.nodes).contains("shortened"));
    }
}

/// Nobody can come any more: the chat doesn't go on saying it has its tools.
#[test]
fn a_channel_that_breaks_before_anybody_came_is_given_up() {
    let hub = Hub::default();
    hub.0.lock().insert("test".into(), crate::connect::tests::fixture());
    let binding = |key: &str| Binding { hub: hub.clone(), ws: "test".into(), key: key.into(), pid: std::process::id() };
    let capable = |key: &str| hub.0.lock()["test"].peer(key).unwrap().capable;
    let refused = || Err(std::io::Error::other("broken"));
    // One turned away and a quiet moment are not that.
    let mut turns = [Some(pair().1), None].into_iter();
    let turns = std::cell::RefCell::new(&mut turns);
    let accept = || match turns.borrow_mut().next() {
        Some(Some(stream)) => Ok(stream),
        Some(None) => {
            assert!(capable("d"));
            Err(std::io::ErrorKind::WouldBlock.into())
        }
        None => refused(),
    };
    assert!(binding("d").first(accept, |_| Caller::Stranger).is_none());
    assert!(!capable("d") && capable("a"));
    let found = std::cell::Cell::new(Some(pair().1));
    assert!(binding("a").first(|| found.take().map_or_else(refused, Ok), |_| Caller::Its).is_some());
    assert!(capable("a"));
}

#[test]
fn a_chat_from_a_launcher_loses_its_tools_and_says_why() {
    let hub = Hub::default();
    hub.0.lock().insert("test".into(), crate::connect::tests::fixture());
    let binding = Binding { hub: hub.clone(), ws: "test".into(), key: "d".into(), pid: std::process::id() };
    assert!(binding.first(|| Ok(pair().1), |_| Caller::Launcher).is_none());
    let rooms = hub.0.lock();
    let chat = rooms["test"].peer("d").unwrap();
    // By hand, not paused: its messages can still be copied.
    assert!(chat.launcher && !chat.capable && !chat.ready && !chat.paused);
    assert!(!rooms["test"].peer("a").unwrap().launcher);
    assert_eq!(serde_json::to_value(chat).unwrap()["launcher"], true);
}

#[test]
fn a_call_after_the_chat_left_says_so_every_time() {
    let hub = Hub::default();
    hub.0.lock().insert("test".into(), crate::connect::tests::fixture());
    let (mut client, server) = pair();
    let binding = Binding { hub: hub.clone(), ws: "test".into(), key: "a".into(), pid: std::process::id() };
    let served = thread::spawn(move || binding.serve(server));
    let mut answers = BufReader::new(client.try_clone().unwrap());
    let mut ask = |client: &mut Stream| {
        client.write_all(b"{\"tool\":\"receive\",\"args\":{},\"thread\":null}\n").unwrap();
        let mut line = String::new();
        answers.read_line(&mut line).unwrap();
        client.write_all(b"ACK\n").unwrap();
        line
    };
    hub.followed("pty-a", None, Some(&id()));
    for _ in 0..3 {
        let said: Value = serde_json::from_str(&ask(&mut client)).unwrap();
        assert_eq!(said, json!({"ok":false,"text":"Conversation changed. Open a new connected terminal."}));
    }
    // Turned off: nothing is known of the chat, and the channel ends.
    hub.0.lock().get_mut("test").unwrap().enabled = false;
    client.write_all(b"{\"tool\":\"receive\",\"args\":{},\"thread\":null}\n").unwrap();
    served.join().unwrap().unwrap();
}

#[test]
fn once_the_chat_moved_on_an_older_error_is_not_repeated() {
    let hub = Hub::default();
    hub.0.lock().insert("test".into(), crate::connect::tests::fixture());
    let (mut client, server) = pair();
    let binding = Binding { hub: hub.clone(), ws: "test".into(), key: "d".into(), pid: std::process::id() };
    let served = thread::spawn(move || binding.serve(server));
    let mut answers = BufReader::new(client.try_clone().unwrap());
    let mut ask = |client: &mut Stream| {
        client.write_all(b"{\"tool\":\"receive\",\"args\":{},\"thread\":null}\n").unwrap();
        let mut line = String::new();
        answers.read_line(&mut line).unwrap();
        client.write_all(b"ACK\n").unwrap();
        serde_json::from_str::<Value>(&line).unwrap()["text"].as_str().unwrap().to_owned()
    };
    for _ in 0..2 {
        assert!(ask(&mut client).starts_with("Cannot verify this conversation."));
    }
    hub.retire_codex("pty-d");
    assert_eq!(ask(&mut client), CHANGED);
    drop(answers);
    drop(client);
    served.join().unwrap().unwrap();
}
