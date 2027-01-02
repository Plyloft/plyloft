//! A terminal of Windows' own (ConPTY) with a pretend CLI in it, which starts
//! the real helper the way a CLI does. This test's own program plays the CLI.
use super::*;
use crate::connect::compatibility::windows::{checks::scoop, npm::{self, checks::Installed}, proved};
use portable_pty::{CommandBuilder, PtySize};
use std::process::{Command, Stdio};
use std::sync::mpsc;

const LIMIT: Duration = Duration::from_secs(20);
const HELPER: &str = "PLY_CONNECT_TEST_SIDECAR";

fn helper() -> PathBuf {
    crate::platform::canonicalize(std::env::var_os(HELPER).expect("set PLY_CONNECT_TEST_SIDECAR")).unwrap()
}

fn eventually(what: &str, mut done: impl FnMut() -> bool) {
    let began = Instant::now();
    while !done() {
        assert!(began.elapsed() < LIMIT, "{what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// Asks `peers`, writes what came back beside `out`, then waits in `receive`.
fn talk(mut command: Command, out: &Path) {
    let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().unwrap();
    let mut input = child.stdin.take().unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let mut call = |id: u8, tool: &str| {
        let ask = json!({"jsonrpc":"2.0","id":id,"method":"tools/call","params":{"name":tool,"arguments":{},"_meta":{"threadId":THREAD}}});
        writeln!(input, "{ask}").ok()?;
        lines.next()?.ok()
    };
    let said = call(1, "peers").unwrap_or_default();
    std::fs::write(out.with_extension("part"), format!("{} {said}", child.id())).unwrap();
    std::fs::rename(out.with_extension("part"), out).unwrap();
    call(2, "receive");
}
const ROLE: [&str; 4] = ["--exact", "connect::transport::tile::pretend_cli", "--ignored", "--nocapture"];
const THREAD: &str = "11111111-2222-4333-8444-555555555555";

#[test]
#[ignore = "plays the CLI for the tests below"]
fn pretend_cli() {
    let get = |k: &str| std::env::var(k).ok();
    // Scoop's launcher: it starts the program its file names, and waits.
    let me = std::env::current_exe().unwrap();
    if let Ok(named) = std::fs::read_to_string(me.with_extension("shim")) {
        let program = named.trim().strip_prefix("path = \"").unwrap().strip_suffix('"').unwrap();
        crate::platform::new_command(program).args(ROLE).status().unwrap();
        return;
    }
    let (Some(pipe), Some(out)) = (get("PLY_PRETEND_PIPE"), get("PLY_PRETEND_OUT")) else { return };
    // The tile joins its group right after it starts. A CLI takes longer than
    // this before it starts its tools.
    std::thread::sleep(Duration::from_millis(300));
    let mut command = match get("PLY_PRETEND_THROUGH").as_deref() {
        Some("node") => {
            let mut node = crate::platform::new_command("node.exe");
            node.args(["-e", "const c=require('child_process').spawn(process.argv[1],process.argv.slice(2),{stdio:'inherit',windowsHide:true});c.on('exit',()=>process.exit())"]);
            node.arg(helper());
            node
        }
        _ => crate::platform::new_command(helper()),
    };
    command.args(["--connect", &pipe]);
    if get("PLY_PRETEND_THROUGH").as_deref() == Some("npm twice") {
        // A second Codex, that this one's shell opened.
        let mut again = crate::platform::new_command(std::env::current_exe().unwrap());
        again.args(ROLE).env("PLY_PRETEND_THROUGH", "npm");
        again.status().unwrap();
        return;
    }
    talk(command, Path::new(&out));
}

struct Tile {
    hub: Hub,
    pid: u32,
    pipe: PathBuf,
    out: PathBuf,
    ended: mpsc::Receiver<()>,
    _master: Box<dyn portable_pty::MasterPty + Send>,
}
impl Drop for Tile {
    fn drop(&mut self) {
        crate::platform::kill_group(self.pid as _);
        self.hub.shutdown();
    }
}

fn open(dir: &Path, through: &str) -> Tile {
    open_from(dir, through, None)
}

/// `other`: the program the version was asked of, when it isn't the one that runs.
fn open_from(dir: &Path, through: &str, other: Option<PathBuf>) -> Tile {
    let listener = Listener::bind().unwrap();
    let pipe = listener.address().to_owned();
    let hub = Hub::default();
    let mut room = crate::connect::tests::fixture();
    room.nodes.retain(|p| p.id == "d");
    room.nodes[0].ready = false;
    room.nodes[0].thread = None;
    hub.0.lock().insert("test".into(), room);
    let out = dir.join(format!("{through}.txt"));
    let pair = portable_pty::native_pty_system()
        .openpty(PtySize { rows: 24, cols: 120, pixel_width: 0, pixel_height: 0 })
        .unwrap();
    // As `pty::builder_for`: npm's launcher is `node` and its script.
    let npm = through.starts_with("npm").then(|| Installed::here(dir));
    let scoop = through.starts_with("scoop").then(|| scoop(dir, &std::env::current_exe().unwrap()).0);
    let mut command = match &npm {
        None if scoop.is_some() => CommandBuilder::new(scoop.as_ref().unwrap()),
        Some(npm) => CommandBuilder::from_argv(crate::platform::launch_argv(npm.cmd.to_str().unwrap(), &npm.path)),
        None => CommandBuilder::new(std::env::current_exe().unwrap()),
    };
    command.args(ROLE);
    command.env(HELPER, helper());
    command.env("PLY_PRETEND_PIPE", &pipe);
    command.env("PLY_PRETEND_OUT", &out);
    command.env("PLY_PRETEND_THROUGH", through);
    let mut child = pair.slave.spawn_command(command).unwrap();
    drop(pair.slave);
    let pid = child.process_id().unwrap();
    crate::platform::adopt_tile(pid, child.as_raw_handle().unwrap());
    assert!(super::super::caller::has_group(pid));
    let mut proof = npm.as_ref().and_then(|npm| proved(&npm.cmd, &npm.path, npm::checks::VERSION));
    if let Some(launcher) = &scoop {
        proof = proved(launcher, "", npm::checks::VERSION);
    }
    assert_eq!(proof.is_some(), npm.is_some() || scoop.is_some());
    if through == "npm changed" {
        let script = npm.as_ref().unwrap().script();
        std::fs::write(&script, std::fs::read(&script).unwrap()).unwrap();
    }
    let behind = npm.is_some() || scoop.is_some();
    let cli = if other.is_some() {
        other
    } else if let Some(proof) = &proof {
        assert!(proof.matches_process(pid) && proof.behind_node());
        Some(proof.program())
    } else if through == "node" {
        let node = Path::new(&std::env::var_os("ProgramFiles").unwrap()).join(r"nodejs\node.exe");
        crate::platform::canonicalize(node).ok()
    } else {
        super::super::caller::process_path(pid)
    };
    Endpoint { listener, helper: Helper::at(helper()).unwrap() }.start(hub.clone(), "test".into(), "d".into(), pid, cli.map(|program| Checked { program, behind, proof: proof.take() }));
    // A terminal nobody reads stops what runs in it.
    let mut screen = pair.master.try_clone_reader().unwrap();
    std::thread::spawn(move || std::io::copy(&mut screen, &mut std::io::sink()));
    let (over, ended) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = child.wait();
        let _ = over.send(());
    });
    Tile { hub, pid, pipe, out, ended, _master: pair.master }
}

fn answered(tile: &Tile) -> (u32, Value) {
    eventually("the pretend CLI got no answer", || tile.out.is_file());
    let text = std::fs::read_to_string(&tile.out).unwrap();
    let (pid, said) = text.split_once(' ').unwrap();
    (pid.parse().unwrap(), serde_json::from_str(said).unwrap())
}

fn works_and_leaves_nothing(through: &str) {
    let dir = tempfile::tempdir().unwrap();
    let tile = open(dir.path(), through);
    let (_, said) = answered(&tile);
    assert_eq!(said["result"]["isError"], false, "{said}");
    let peers: Value = serde_json::from_str(said["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(peers["self"], "d");
    assert!(tile.hub.0.lock()["test"].peer("d").unwrap().ready);
    let all = crate::pty::tile_pids_of(tile.pid);
    let helpers = |pids: &[u32]| {
        pids.iter().copied().filter(|p| super::super::caller::process_path(*p).as_deref() == Some(helper().as_path())).collect::<Vec<_>>()
    };
    assert_eq!(helpers(&all).len(), 1, "the helper is in the tile's own group");
    eventually("it never listened", || tile.hub.0.lock()["test"].listening.contains("d"));
    // Closed while the helper waits: it goes, and so do the pipe and the
    // thread that served it, which alone still held the name.
    let watched = crate::platform::process_tests::Watched::open(&all);
    crate::platform::kill_group(tile.pid as _);
    watched.assert_all_exit(LIMIT, "closing the tile");
    tile.ended.recv_timeout(LIMIT).unwrap();
    eventually("the chat still has its tools", || !tile.hub.0.lock()["test"].peer("d").unwrap().capable);
    eventually("the pipe is still there", || {
        ply_channel::connect(&tile.pipe).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
    });
}

#[test]
#[ignore = "requires a freshly built ply-mcp executable via PLY_CONNECT_TEST_SIDECAR"]
fn a_tile_s_own_helper_is_let_in_and_closing_the_tile_leaves_nothing() {
    works_and_leaves_nothing("directly");
}

/// Node puts what it starts in a group of its own, inside the tile's.
#[test]
#[ignore = "requires ply-mcp via PLY_CONNECT_TEST_SIDECAR, and node"]
fn so_is_one_started_through_node() {
    works_and_leaves_nothing("node");
}

/// `node` with a launcher as npm has it, and this program as `codex.exe`.
#[test]
#[ignore = "requires ply-mcp via PLY_CONNECT_TEST_SIDECAR, and node"]
fn so_is_the_one_of_a_codex_from_npm() {
    works_and_leaves_nothing("npm");
}

/// Scoop's launcher and the program its file names, both this one.
#[test]
#[ignore = "requires a freshly built ply-mcp executable via PLY_CONNECT_TEST_SIDECAR"]
fn so_is_the_one_of_a_codex_from_scoop() {
    works_and_leaves_nothing("scoop");
}

#[test]
#[ignore = "requires ply-mcp via PLY_CONNECT_TEST_SIDECAR, and node"]
fn a_codex_from_npm_that_changed_or_isn_t_the_chat_s_own_gets_no_word() {
    for through in ["npm changed", "npm twice"] {
        let dir = tempfile::tempdir().unwrap();
        let tile = open(dir.path(), through);
        eventually("the pretend CLI never heard back", || tile.out.is_file());
        let said = std::fs::read_to_string(&tile.out).unwrap();
        assert!(!said.contains(r#""self""#), "{through}: {said}");
        assert!(!tile.hub.0.lock()["test"].peer("d").unwrap().capable, "{through}");
    }
}

/// The real helper, given the right name, from outside the tile.
#[test]
#[ignore = "requires a freshly built ply-mcp executable via PLY_CONNECT_TEST_SIDECAR"]
fn the_real_helper_from_elsewhere_gets_no_word() {
    let dir = tempfile::tempdir().unwrap();
    let tile = open(dir.path(), "directly");
    // Before the tile's own, which starts a moment later.
    let mut early = crate::platform::new_command(helper());
    let early = early.arg("--connect").arg(&tile.pipe).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    let mut child = early.spawn().unwrap();
    let ask = json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"peers","arguments":{},"_meta":{"threadId":THREAD}}});
    let mut input = child.stdin.take().unwrap();
    let _ = writeln!(input, "{ask}");
    let mut said = String::new();
    let _ = BufReader::new(child.stdout.take().unwrap()).read_line(&mut said);
    assert!(!said.contains(r#""self""#), "{said}");
    drop(input);
    let _ = child.wait();
    // Turning it away cost the tile nothing.
    assert_eq!(answered(&tile).1["result"]["isError"], false);
    // Nor does one that comes while the tile's own is served.
    let late = ply_channel::connect(&tile.pipe);
    assert!(late.is_err());
    assert!(tile.hub.0.lock()["test"].peer("d").unwrap().capable);
}

/// A launcher answered for one version and another program runs: the helper
/// is the real one, in the right terminal, and still gets no word.
#[test]
#[ignore = "requires ply-mcp via PLY_CONNECT_TEST_SIDECAR, and node"]
fn a_helper_started_by_another_program_than_the_one_checked_gets_no_word() {
    let dir = tempfile::tempdir().unwrap();
    let ping = crate::platform::canonicalize(r"C:\Windows\System32\ping.exe").unwrap();
    let tile = open_from(dir.path(), "node", Some(ping));
    eventually("the pretend CLI never heard back", || tile.out.is_file());
    let said = std::fs::read_to_string(&tile.out).unwrap();
    assert!(!said.contains(r#""self""#), "{said}");
    let rooms = tile.hub.0.lock();
    let chat = rooms["test"].peer("d").unwrap();
    let left = (chat.launcher, chat.ready, chat.capable);
    drop(rooms);
    assert_eq!(left, (true, false, false));
}

/// Connect turned off, or Plyloft quitting, before the CLI ever called.
#[test]
fn a_channel_nobody_used_goes_with_the_chat() {
    let listener = Listener::bind().unwrap();
    let pipe = listener.address().to_owned();
    let hub = Hub::default();
    let mut room = crate::connect::tests::fixture();
    room.nodes.retain(|p| p.id == "d");
    hub.0.lock().insert("test".into(), room);
    Endpoint { listener, helper: Helper::at(r"C:\Windows\System32\ping.exe".into()).unwrap() }.start(hub.clone(), "test".into(), "d".into(), std::process::id(), None);
    std::thread::sleep(Duration::from_millis(300));
    hub.shutdown();
    eventually("the pipe is still there", || {
        ply_channel::connect(&pipe).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
    });
}
