//! A terminal with Codex from npm in it, whose program is played by this very
//! test program and starts the real helper, the way a CLI does.
use super::*;
use crate::connect::compatibility::mac::checks::Installed;
use portable_pty::{CommandBuilder, PtySize};
use std::process::Stdio;

const LIMIT: Duration = Duration::from_secs(20);
const HELPER: &str = "PLY_CONNECT_TEST_SIDECAR";
const ROLE: [&str; 4] = ["--exact", "connect::transport::mac_tile::pretend_cli", "--ignored", "--nocapture"];

fn helper() -> PathBuf {
    std::env::var_os(HELPER).map(PathBuf::from).expect("set PLY_CONNECT_TEST_SIDECAR").canonicalize().unwrap()
}

#[test]
#[ignore = "plays the CLI for the tests below"]
fn pretend_cli() {
    let get = |k: &str| std::env::var(k).ok();
    let (Some(socket), Some(out)) = (get("PLY_PRETEND_PIPE"), get("PLY_PRETEND_OUT")) else { return };
    let mut command = match get("PLY_PRETEND_THROUGH").as_deref() {
        // Another program in this terminal starts the helper.
        Some("another") => {
            let mut node = crate::platform::new_command("node");
            node.args(["-e", "const c=require('child_process').spawn(process.argv[1],process.argv.slice(2),{stdio:'inherit'});c.on('exit',()=>process.exit())"]);
            node.arg(helper());
            node
        }
        // A second Codex, that this one's shell opened.
        Some("twice") => {
            let mut again = crate::platform::new_command(std::env::current_exe().unwrap());
            again.args(ROLE).env("PLY_PRETEND_THROUGH", "npm").status().unwrap();
            return;
        }
        _ => crate::platform::new_command(helper()),
    };
    command.args(["--connect", &socket]);
    let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().unwrap();
    let ask = json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"peers","arguments":{},"_meta":{"threadId":"11111111-2222-4333-8444-555555555555"}}});
    let _ = writeln!(child.stdin.as_mut().unwrap(), "{ask}");
    let mut said = String::new();
    let _ = BufReader::new(child.stdout.take().unwrap()).read_line(&mut said);
    std::fs::write(format!("{out}.part"), said).unwrap();
    std::fs::rename(format!("{out}.part"), out).unwrap();
    // It stays, as a CLI does, until its terminal is closed: with its end the
    // chat has no tools any more.
    std::thread::sleep(LIMIT);
    let _ = child.kill();
    let _ = child.wait();
}

/// What the helper was told, and whether the chat has its tools and is said to
/// come from another program.
fn told(through: &str, old_node: bool) -> (String, bool, bool) {
    let npm = Installed::here();
    let (listener, hub) = (Listener::bind().unwrap(), Hub::default());
    let mut room = crate::connect::tests::fixture();
    room.nodes.retain(|p| p.id == "d");
    (room.nodes[0].ready, room.nodes[0].thread) = (false, None);
    hub.0.lock().insert("test".into(), room);
    let out = npm.path().join("said");
    let pair = portable_pty::native_pty_system().openpty(PtySize { rows: 24, cols: 120, pixel_width: 0, pixel_height: 0 }).unwrap();
    let mut command = CommandBuilder::new(npm.cmd());
    command.args(ROLE);
    command.env(HELPER, helper());
    command.env("PLY_PRETEND_PIPE", listener.address());
    command.env("PLY_PRETEND_OUT", &out);
    command.env("PLY_PRETEND_THROUGH", through);
    if old_node {
        command.env("PLY_PRETEND_OLD_NODE", "1");
    }
    let proof = npm.proved().unwrap();
    let mut child = pair.slave.spawn_command(command).unwrap();
    drop(pair.slave);
    let pid = child.process_id().unwrap();
    assert!(proof.matches_process(pid) && proof.behind_node());
    if through == "changed" {
        let bytes = std::fs::read(npm.script()).unwrap();
        std::fs::write(npm.script(), bytes).unwrap();
    }
    Endpoint { listener, helper: Helper::at(helper()).unwrap() }.start(hub.clone(), "test".into(), "d".into(), pid, Some(Checked::by(proof)));
    // A terminal nobody reads stops what runs in it.
    let mut screen = pair.master.try_clone_reader().unwrap();
    std::thread::spawn(move || std::io::copy(&mut screen, &mut std::io::sink()));
    let began = Instant::now();
    while !out.is_file() {
        assert!(began.elapsed() < LIMIT, "{through}: the pretend CLI never heard back");
        std::thread::sleep(Duration::from_millis(20));
    }
    let said = std::fs::read_to_string(&out).unwrap();
    let (ready, launcher) = {
        let rooms = hub.0.lock();
        let chat = rooms["test"].peer("d").unwrap();
        (chat.ready, chat.launcher)
    };
    crate::platform::kill_group(pid as _);
    let _ = child.wait();
    hub.shutdown();
    (said, ready, launcher)
}

#[test]
#[ignore = "requires ply-mcp via PLY_CONNECT_TEST_SIDECAR, and node"]
fn the_helper_of_a_codex_from_npm_is_let_in() {
    for old_node in [false, true] {
        let (said, ready, launcher) = told("npm", old_node);
        assert!(said.contains(r#"\"self\":\"d\""#) && ready && !launcher, "{old_node}: {said}");
    }
}

#[test]
#[ignore = "requires ply-mcp via PLY_CONNECT_TEST_SIDECAR, and node"]
fn one_that_changed_or_isn_t_the_chat_s_own_gets_no_word() {
    for old_node in [false, true] {
        for through in ["changed", "twice", "another"] {
            let (said, ready, launcher) = told(through, old_node);
            assert!(!said.contains("self") && !ready, "{through} {old_node}: {said}");
            assert_eq!(launcher, through != "changed", "{through} {old_node}");
        }
    }
}
