use super::*;

/// npm's own launcher, as it writes it.
pub(super) fn shim(target: &str, node: bool) -> String {
    let run = if node { format!(r#""%_prog%"  "%dp0%\{target}" %*"#) } else { format!(r#""%dp0%\{target}"   %*"#) };
    let prog = if node {
        "IF EXIST \"%dp0%\\node.exe\" (\r\n  SET \"_prog=%dp0%\\node.exe\"\r\n) ELSE (\r\n  SET \"_prog=node\"\r\n)\r\n"
    } else {
        ""
    };
    format!("@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n{prog}{run}\r\n")
}

/// Who asks a version once more.
pub(super) fn again() -> (Arc<FetchRegistry>, Cli) {
    (Arc::new(FetchRegistry::refusing_with("closed")), Cli::Claude)
}

pub(super) fn program(dir: &Path, name: &str) -> PathBuf {
    let at = dir.join(name);
    std::fs::copy(r"C:\Windows\System32\ping.exe", &at).unwrap();
    at
}

#[test]
fn the_program_npm_starts_counts_and_one_through_node_does_not() {
    let dir = tempfile::tempdir().unwrap();
    let real = program(dir.path(), "real.exe");
    program(dir.path(), "node.exe");
    std::fs::write(dir.path().join("cli.js"), "").unwrap();
    let write = |name: &str, text: String| {
        let at = dir.path().join(name);
        std::fs::write(&at, text).unwrap();
        at.to_str().unwrap().to_owned()
    };
    let native = Identity::read(&write("claude.cmd", shim("real.exe", false)), "").unwrap();
    assert_eq!(native.canonical, crate::platform::canonicalize(&real).unwrap());
    assert_eq!(Identity::read(real.to_str().unwrap(), "").unwrap().canonical, native.canonical);
    assert!(Identity::read(&write("codex.cmd", shim("cli.js", true)), "").is_none());
    assert!(Identity::read(&write("other.cmd", "@echo 2.1.358 (Claude Code)\r\n".into()), "").is_none());
    let another = |name: &str| through_another(dir.path().join(name).to_str().unwrap(), "");
    assert!(another("codex.cmd") && another("other.cmd"));
    assert!(!another("claude.cmd") && !another("real.exe") && !another("not there.exe") && !through_another("codex", ""));
    // Never a bare name, never a folder, never something that isn't there.
    for no in ["claude.exe", "claude", dir.path().to_str().unwrap(), r"C:\not there\claude.exe"] {
        assert!(Identity::read(no, "").is_none(), "{no}");
    }
    // A launcher that starts the program named beside it.
    write("real.shim", "path = \"C:\\other.exe\"".into());
    assert!(Identity::read(real.to_str().unwrap(), "").is_none());
}

#[test]
fn a_program_changed_after_the_check_is_no_longer_proved() {
    let dir = tempfile::tempdir().unwrap();
    let exe = program(dir.path(), "claude.exe");
    let cmd = dir.path().join("claude.cmd");
    std::fs::write(&cmd, shim("claude.exe", false)).unwrap();
    let cmd = cmd.to_str().unwrap();
    let proof = |program: &str| Proof {
        identity: Identity::read(program, "").unwrap(),
        path: r"C:\Windows".into(),
        folder: None,
        again: again(),
        version: "2.1.358".into(),
        measured: Instant::now(),
    };
    let was = proof(cmd);
    assert!(was.valid_for(cmd, r"C:\Windows"));
    assert!(!was.valid_for(cmd, r"C:\"));
    assert!(!was.valid_for(exe.to_str().unwrap(), r"C:\Windows"));
    // Another file under the same name, of the same size and date.
    let date = std::fs::metadata(&exe).unwrap().modified().unwrap();
    let other = program(dir.path(), "new.exe");
    std::fs::File::options().write(true).open(&other).unwrap().set_modified(date).unwrap();
    std::fs::rename(&exe, dir.path().join("old.exe")).unwrap();
    std::fs::rename(&other, &exe).unwrap();
    assert!(!was.valid_for(cmd, r"C:\Windows"));
    // And npm's launcher itself rewritten.
    let was = proof(cmd);
    std::fs::write(cmd, format!("{}\r\n", shim("claude.exe", false))).unwrap();
    assert!(!was.valid_for(cmd, r"C:\Windows"));
}

#[test]
fn the_terminal_s_own_process_must_be_that_program_and_have_a_group() {
    let dir = tempfile::tempdir().unwrap();
    let exe = program(dir.path(), "claude.exe");
    let proof = Proof {
        identity: Identity::read(exe.to_str().unwrap(), "").unwrap(),
        path: String::new(),
        folder: None,
        again: again(),
        version: "2.1.358".into(),
        measured: Instant::now(),
    };
    let run = |program: &Path| {
        let child = crate::platform::new_command(program).args(["-n", "60", "127.0.0.1"]).stdout(Stdio::null()).spawn().unwrap();
        let grouped = |group: bool| {
            if group {
                crate::platform::adopt_tile(child.id(), child.as_raw_handle());
            }
            proof.matches_process(child.id())
        };
        let seen = (grouped(false), grouped(true));
        crate::platform::kill_group(child.id() as _);
        let mut child = child;
        let _ = child.wait();
        assert!(!proof.matches_process(child.id()));
        seen
    };
    assert_eq!(run(&exe), (false, true));
    assert_eq!(run(&program(dir.path(), "other.exe")), (false, false));
}

fn says(script: &str, timeout: Duration) -> Option<(String, String)> {
    let children = FetchRegistry::refusing_with("test");
    let mut command = crate::platform::new_command("cmd.exe");
    std::os::windows::process::CommandExt::raw_arg(&mut command, format!("/d /s /c \"{script}\""));
    command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    crate::platform::own_group(&mut command);
    let text = |b: Vec<u8>| String::from_utf8(b).unwrap();
    output(&children, &mut command, timeout).map(|(out, err)| (text(out), text(err)))
}

#[test]
fn the_version_is_read_whole_and_within_the_time() {
    let limit = Duration::from_secs(20);
    let (out, err) = says("echo 2.1.358 (Claude Code)", limit).unwrap();
    assert_eq!(strict_version(Cli::Claude, out.as_bytes(), err.as_bytes()).as_deref(), Some("2.1.358"));
    let (out, err) = says("echo codex-cli 0.180.0& echo warning 1>&2", limit).unwrap();
    assert_eq!(strict_version(Cli::Codex, out.as_bytes(), err.as_bytes()), None);
    assert!(says("echo 2.1.358 (Claude Code)& exit 1", limit).is_none());
    // Too much, too long, or something left behind that still holds the pipe.
    assert!(says("for /L %i in (1,1,200) do @echo 2.1.358 (Claude Code)", limit).is_none());
    let began = Instant::now();
    assert!(says("ping -n 60 127.0.0.1", Duration::from_millis(400)).is_none());
    assert!(says("echo 2.1.358 (Claude Code)& start /b ping -n 60 127.0.0.1", limit).is_none());
    assert!(began.elapsed() < Duration::from_secs(15), "{:?}", began.elapsed());
}

#[test]
fn the_version_is_asked_in_the_project_and_counts_there_alone() {
    let dir = tempfile::tempdir().unwrap();
    let folder = dir.path().to_str().unwrap();
    let exe = program(dir.path(), "claude.exe");
    let exe = exe.to_str().unwrap();
    let proofs = Proofs::default();
    let pty = uuid::Uuid::new_v4().to_string();
    for (at, found) in [(Some(folder), true), (Some(r"C:\"), false), (None, false)] {
        let proof = Proof {
            identity: Identity::read(exe, "").unwrap(),
            path: "p".into(),
            folder: Some(folder.into()),
            again: again(),
            version: "2.1.358".into(),
            measured: Instant::now(),
        };
        let check = Check { attempt: uuid::Uuid::new_v4(), started: Instant::now(), proof: Some(proof) };
        proofs.latest.lock().insert(("w".into(), Cli::Claude, pty.clone()), check);
        assert_eq!(proofs.take("w", Cli::Claude, &pty, exe, "p", at).is_some(), found, "{at:?}");
    }
}

/// Only its date of change tells: size, place and dates are put back.
#[test]
fn a_file_written_in_place_with_its_dates_put_back_is_another() {
    let dir = tempfile::tempdir().unwrap();
    let exe = program(dir.path(), "claude.exe");
    let was = FileStamp::of(&exe).unwrap();
    assert_eq!(FileStamp::of(&exe).unwrap(), was);
    let date = std::fs::metadata(&exe).unwrap().modified().unwrap();
    let mut bytes = std::fs::read(&exe).unwrap();
    *bytes.last_mut().unwrap() ^= 1;
    std::thread::sleep(Duration::from_millis(30));
    let file = std::fs::File::options().write(true).open(&exe).unwrap();
    std::io::Write::write_all(&mut &file, &bytes).unwrap();
    file.set_modified(date).unwrap();
    drop(file);
    let now = FileStamp::of(&exe).unwrap();
    assert_eq!((now.index, now.size, now.modified), (was.index, was.size, was.modified));
    assert_ne!(now, was);
}

/// An attribute on and off, as a backup does: only the date of change moves.
pub(super) fn touch(path: &Path) {
    std::thread::sleep(Duration::from_millis(30));
    for on in [true, false] {
        let mut rights = std::fs::metadata(path).unwrap().permissions();
        rights.set_readonly(on);
        std::fs::set_permissions(path, rights).unwrap();
    }
}

pub(super) fn longer(path: &Path) {
    use std::io::Write;
    std::fs::File::options().append(true).open(path).unwrap().write_all(b"x").unwrap();
}

#[test]
fn a_program_only_touched_while_it_was_asked_is_asked_again() {
    let dir = tempfile::tempdir().unwrap();
    let exe = program(dir.path(), "claude.exe");
    let read = || Identity::read(exe.to_str().unwrap(), "");
    let run = |times: usize, change: fn(&Path)| {
        let mut asked = 0;
        let found = settled(read, || {
            asked += 1;
            if asked <= times {
                change(&exe);
            }
            Some(format!("2.1.{asked}"))
        });
        (found.map(|(identity, version)| (identity == read().unwrap(), version)), asked)
    };
    assert_eq!(run(0, touch), (Some((true, "2.1.1".into())), 1));
    assert_eq!(run(1, touch), (Some((true, "2.1.2".into())), 2), "the later answer");
    assert_eq!(run(9, touch), (None, 2));
    assert_eq!(run(1, longer), (None, 1), "another file");
}

#[test]
fn a_program_only_touched_after_the_check_goes_on_once_it_answers_the_same() {
    let dir = tempfile::tempdir().unwrap();
    let exe = program(dir.path(), "claude.exe");
    let name = exe.to_str().unwrap();
    let proof = Proof {
        identity: Identity::read(name, "").unwrap(),
        path: "p".into(),
        folder: None,
        again: again(),
        version: "2.1.358".into(),
        measured: Instant::now(),
    };
    let image = || proof.verify_image(|| Some(proof.program()), |_| false, |_| {});
    assert!(proof.valid_for(name, "p") && image() && !proof.touched());
    touch(&exe);
    assert!(proof.valid_for(name, "p") && image() && proof.touched());
    assert!(!proof.valid_for(name, "q"));
    // This program is no Claude: it doesn't say that version.
    assert!(!proof.still_holds());
    assert!(proof.says_the_same(|| Some("2.1.358".into())));
    assert!(!proof.says_the_same(|| Some("2.1.359".into())));
    longer(&exe);
    assert!(!proof.valid_for(name, "p") && !image() && !proof.says_the_same(|| Some("2.1.358".into())));
}

/// `shims` and `apps` as Scoop makes them; `runs`: what stands for both programs.
pub(in crate::connect) fn scoop(dir: &Path, runs: &Path) -> (PathBuf, PathBuf) {
    let (shims, app) = (dir.join("shims"), dir.join("apps").join("codex").join("current"));
    for (at, name) in [(&shims, "codex"), (&app, "codex-x64")] {
        std::fs::create_dir_all(at).unwrap();
        std::fs::copy(runs, at.join(name).with_extension("exe")).unwrap();
        // This test's own program, built from a Mac, needs these two beside it.
        let _ = std::fs::copy(runs.with_extension("exe.manifest"), at.join(format!("{name}.exe.manifest")));
        let _ = std::fs::copy(runs.with_file_name("WebView2Loader.dll"), at.join("WebView2Loader.dll"));
    }
    let program = app.join("codex-x64.exe");
    std::fs::write(shims.join("codex.shim"), format!("path = \"{}\"\r\n", program.display())).unwrap();
    (shims.join("codex.exe"), crate::platform::canonicalize(program).unwrap())
}

#[test]
fn a_program_behind_scoops_launcher_is_the_one_checked() {
    let ping = Path::new(r"C:\Windows\System32\ping.exe");
    type Change = fn(&Path, &Path);
    let changes: [Change; 3] = [
        |launcher, _| longer(launcher),
        |launcher, _| { let its = launcher.with_extension("shim"); let text = std::fs::read(&its).unwrap(); std::fs::write(its, text).unwrap() },
        |_, program| longer(program),
    ];
    for change in changes {
        let dir = tempfile::tempdir().unwrap();
        let (launcher, program) = scoop(dir.path(), ping);
        let name = launcher.to_str().unwrap();
        let proof = proved(&launcher, "", "0.180.0").unwrap();
        assert_eq!((proof.identity.canonical.clone(), proof.program()), (crate::platform::canonicalize(&launcher).unwrap(), program.clone()));
        assert!(proof.behind_node() && proof.holds() && proof.valid_for(name, ""));
        assert!(behind_its_launcher(name, "") && !through_another(name, ""));
        // `NODE_OPTIONS` is nothing to it.
        assert!(proof.runs_as_checked(Some("--import=x".as_ref())));
        change(&launcher, &program);
        assert!(!proof.holds() && !proof.valid_for(name, ""));
    }
    // One whose program isn't named can't be told.
    let dir = tempfile::tempdir().unwrap();
    let (launcher, _) = scoop(dir.path(), ping);
    std::fs::write(launcher.with_extension("shim"), "").unwrap();
    assert!(through_another(launcher.to_str().unwrap(), ""));
}
