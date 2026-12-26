//! `ping.exe`, copied under the helper's name, stands for the helper.
use super::*;
use crate::platform::process_tests::image_name;
use std::cell::Cell;
use std::os::windows::process::CommandExt;
use std::process::{Child, Stdio};
use std::time::{Duration, Instant};

struct Tile {
    child: Child,
    helper: u32,
}
impl Drop for Tile {
    fn drop(&mut self) {
        crate::platform::kill_group(self.child.id() as _);
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn is(path: &Path) -> Helper {
    Helper::at(path.to_owned()).unwrap()
}

fn copied(dir: &Path, name: &str) -> PathBuf {
    let at = dir.join(name);
    std::fs::copy(r"C:\Windows\System32\ping.exe", &at).unwrap();
    crate::platform::canonicalize(at).unwrap()
}

/// `cmd` stands for the CLI, and starts the helper a moment after it joined
/// its group.
fn tile(helper: &Path) -> Tile {
    tile_running(helper, |run| run)
}

fn tile_running(helper: &Path, how: impl Fn(String) -> String) -> Tile {
    tile_of(Path::new("cmd.exe"), helper, how)
}

fn tile_of(cli: &Path, helper: &Path, how: impl Fn(String) -> String) -> Tile {
    let run = how(format!(r#""{}" -n 60 127.0.0.1 >nul"#, helper.display()));
    let mut command = crate::platform::new_command(cli);
    command
        .raw_arg(format!(r#"/d /s /c "ping -n 2 127.0.0.1 >nul & {run}""#))
        .stdin(Stdio::null());
    let child = command.spawn().unwrap();
    crate::platform::adopt_tile(child.id(), child.as_raw_handle());
    let name = helper.file_name().unwrap().to_str().unwrap().to_owned();
    let until = Instant::now() + Duration::from_secs(20);
    loop {
        let all = crate::pty::tile_pids_of(child.id());
        if let Some(helper) = all.into_iter().find(|p| image_name(*p).as_deref() == Some(&name)) {
            return Tile { child, helper };
        }
        assert!(Instant::now() < until, "the helper never started");
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[test]
fn only_the_helper_of_this_very_tile_is_let_in() {
    let dir = tempfile::tempdir().unwrap();
    let helper = copied(dir.path(), "helper.exe");
    let other = copied(dir.path(), "other.exe");
    let mine = tile(&helper);
    let next = tile(&helper);
    let stranger = tile(&other);
    let root = |t: &Tile| t.child.id();
    let asks = |pid: u32, root: u32| proven(|| Some(pid), root, &is(&helper), By::Anybody);
    assert!(asks(mine.helper, root(&mine)));
    assert!(asks(next.helper, root(&next)));
    // The helper of another tile, and another program in this one.
    assert!(!asks(next.helper, root(&mine)));
    assert!(!asks(stranger.helper, root(&stranger)));
    assert!(proven(|| Some(stranger.helper), root(&stranger), &is(&other), By::Anybody));
    // The CLI, Plyloft, nobody, Windows itself, a number nobody has.
    for pid in [root(&mine), std::process::id(), 0, 4, u32::MAX - 3] {
        assert!(!asks(pid, root(&mine)), "{pid}");
    }
    assert!(!proven(|| None, root(&mine), &is(&helper), By::Anybody));
    // The same file under another name isn't the helper's own path.
    assert!(!proven(|| Some(mine.helper), root(&mine), &is(&copied(dir.path(), "copy.exe")), By::Anybody));
}

/// Claude starts its hook itself; what its shell runs has the shell between.
#[test]
fn a_hook_is_one_the_terminals_own_process_started() {
    let dir = tempfile::tempdir().unwrap();
    let helper = copied(dir.path(), "helper.exe");
    let mine = tile(&helper);
    let next = tile(&helper);
    let root = mine.child.id();
    let hook = |pid: u32, by: u32| proven(|| Some(pid), root, &is(&helper), By::Process(by));
    assert!(hook(mine.helper, root));
    assert!(!hook(next.helper, root));
    assert!(!hook(mine.helper, std::process::id()));
    // Another `cmd` between the two, as when a shell runs it.
    let deep = tile_running(&helper, |run| format!(r#"cmd /d /s /c "{run}""#));
    assert!(proven(|| Some(deep.helper), deep.child.id(), &is(&helper), By::Anybody));
    assert!(!proven(|| Some(deep.helper), deep.child.id(), &is(&helper), By::Process(deep.child.id())));
}

#[test]
fn a_tile_with_no_group_lets_nobody_in() {
    let dir = tempfile::tempdir().unwrap();
    let helper = copied(dir.path(), "helper.exe");
    let run = || crate::platform::new_command(&helper).args(["-n", "60", "127.0.0.1"]).stdout(Stdio::null()).spawn().unwrap();
    let mut alone = run();
    assert!(!proven(|| Some(alone.id()), std::process::id(), &is(&helper), By::Anybody));
    assert!(!has_group(alone.id()));
    // Nor a group that isn't a tile's.
    let mut other = run();
    crate::platform::adopt(&other);
    assert!(!has_group(other.id()));
    crate::platform::adopt_tile(alone.id(), alone.as_raw_handle());
    assert!(has_group(alone.id()));
    for child in [&mut alone, &mut other] {
        crate::platform::kill_group(child.id() as _);
        let _ = child.wait();
        assert!(!has_group(child.id()));
    }
}

#[test]
fn a_caller_that_changes_during_the_checks_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let helper = copied(dir.path(), "helper.exe");
    let mine = tile(&helper);
    let next = tile(&helper);
    let root = mine.child.id();
    // The pipe names another process, or nobody, the second time.
    for then in [Some(next.helper), None] {
        let asked = Cell::new(0);
        let peer = || {
            asked.set(asked.get() + 1);
            if asked.get() == 1 { Some(mine.helper) } else { then }
        };
        assert!(!proven(peer, root, &is(&helper), By::Anybody));
        assert_eq!(asked.get(), 2);
    }
    // The tile is closed meanwhile.
    let asked = Cell::new(0);
    let peer = || {
        asked.set(asked.get() + 1);
        if asked.get() == 2 {
            crate::platform::kill_group(root as _);
        }
        Some(mine.helper)
    };
    assert!(!proven(peer, root, &is(&helper), By::Anybody));
    assert!(!proven(|| Some(mine.helper), root, &is(&helper), By::Anybody));
}

/// The file was put in place of the helper after the CLI was told of it.
#[test]
fn a_helper_replaced_after_the_start_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let helper = copied(dir.path(), "helper.exe");
    let told = is(&helper);
    let mine = tile(&helper);
    let root = mine.child.id();
    assert!(proven(|| Some(mine.helper), root, &told, By::Anybody));
    drop(mine);
    std::fs::rename(&helper, dir.path().join("old.exe")).unwrap();
    copied(dir.path(), "helper.exe");
    let mine = tile(&helper);
    let root = mine.child.id();
    assert!(!proven(|| Some(mine.helper), root, &told, By::Anybody));
    assert!(proven(|| Some(mine.helper), root, &is(&helper), By::Anybody));
}

/// The program checked, and not one that merely stands in the same terminal.
#[test]
fn the_helper_must_come_from_the_program_that_was_checked() {
    let dir = tempfile::tempdir().unwrap();
    let helper = copied(dir.path(), "helper.exe");
    let cmd = crate::platform::canonicalize(r"C:\Windows\System32\cmd.exe").unwrap();
    let launcher = copied(dir.path(), "claude.exe");
    let from = |t: &Tile, cli: &Path| proven(|| Some(t.helper), t.child.id(), &is(&helper), By::Program(cli));
    // The terminal's own process was that program as it started, whatever its
    // file is called by now.
    let mine = tile(&helper);
    assert!(from(&mine, &cmd) && from(&mine, &launcher));
    // One it started has to be that program.
    let deep = tile_running(&helper, |run| format!(r#"cmd /d /s /c "{run}""#));
    assert!(from(&deep, &cmd));
    assert!(!from(&deep, &launcher));
}

/// Claude updates itself by renaming the file that runs.
#[test]
fn a_program_renamed_while_it_runs_is_still_the_one_that_was_checked() {
    let dir = tempfile::tempdir().unwrap();
    let helper = copied(dir.path(), "helper.exe");
    let cli = dir.path().join("claude.exe");
    std::fs::copy(r"C:\Windows\System32\cmd.exe", &cli).unwrap();
    let cli = crate::platform::canonicalize(cli).unwrap();
    let mine = tile_of(&cli, &helper, |run| run);
    let root = mine.child.id();
    std::fs::rename(&cli, dir.path().join("claude.exe.old")).unwrap();
    assert_ne!(process_path(root).as_deref(), Some(&*cli));
    assert!(proven(|| Some(mine.helper), root, &is(&helper), By::Program(&cli)));
}

/// A backup or a virus scan moves the date of change of a good file.
#[test]
fn a_helper_that_was_only_touched_is_read_again() {
    let dir = tempfile::tempdir().unwrap();
    let helper = copied(dir.path(), "helper.exe");
    let touch = || {
        std::thread::sleep(Duration::from_millis(30));
        for on in [true, false] {
            let mut rights = std::fs::metadata(&helper).unwrap().permissions();
            rights.set_readonly(on);
            std::fs::set_permissions(&helper, rights).unwrap();
        }
    };
    let told = is(&helper);
    let other = Helper { content: [0; 32], ..is(&helper) };
    let mine = tile(&helper);
    let root = mine.child.id();
    touch();
    assert!(FileStamp::of(&helper).unwrap().only_touched(&told.stamp));
    assert!(proven(|| Some(mine.helper), root, &told, By::Anybody));
    // The same dates and size, another content.
    assert!(!proven(|| Some(mine.helper), root, &other, By::Anybody));
    if let Some(real) = std::env::var_os("PLY_CONNECT_TEST_SIDECAR") {
        let began = Instant::now();
        content(Path::new(&real)).unwrap();
        println!("reading the helper: {:?}", began.elapsed());
    }
}

#[test]
fn what_is_known_of_the_helper_follows_the_file() {
    let dir = tempfile::tempdir().unwrap();
    let helper = copied(dir.path(), "helper.exe");
    let first = known(&helper).unwrap();
    assert_eq!(known(&helper).unwrap(), first);
    assert_eq!(first.1, content(&helper).unwrap());
    std::fs::write(&helper, b"another").unwrap();
    let now = known(&helper).unwrap();
    assert!(now.0 != first.0 && now.1 == content(&helper).unwrap() && now.1 != first.1);
}

/// npm's Codex: `root` starts the program, which starts the helper. `root` is
/// a `cmd` here, as `node` is there.
#[test]
fn behind_node_the_helper_must_come_from_the_codex_that_node_itself_started() {
    let dir = tempfile::tempdir().unwrap();
    let helper = copied(dir.path(), "helper.exe");
    let codex = dir.path().join("codex.exe");
    let second = dir.path().join("second.exe");
    for at in [&codex, &second] {
        std::fs::copy(r"C:\Windows\System32\cmd.exe", at).unwrap();
    }
    let [codex, second] = [codex, second].map(|at| crate::platform::canonicalize(at).unwrap());
    let run = |cli: &Path, run: String| format!(r#""{}" /d /s /c "{run}""#, cli.display());
    let from = |t: &Tile, root: u32| proven(|| Some(t.helper), root, &is(&helper), By::Behind(&codex));
    let mine = tile_running(&helper, |it| run(&codex, it));
    let root = mine.child.id();
    assert!(from(&mine, root));
    // Straight from `node`: whatever its script is, it isn't Codex.
    let bare = tile(&helper);
    assert!(!from(&bare, bare.child.id()));
    // Another program that `node` started, though it is the same content.
    let other = tile_running(&helper, |it| run(&second, it));
    assert!(!from(&other, other.child.id()));
    // The same Codex, but one a shell in this terminal opened, and Codex's
    // own shell running the helper by hand.
    let nested = tile_running(&helper, |it| run(&second, run(&codex, it)));
    assert!(!from(&nested, nested.child.id()));
    let by_shell = tile_running(&helper, |it| run(&codex, run(&second, it)));
    assert!(!from(&by_shell, by_shell.child.id()));
    // The whole chain of another terminal.
    let next = tile_running(&helper, |it| run(&codex, it));
    assert!(from(&next, next.child.id()) && !from(&next, root) && !from(&mine, next.child.id()));
}

/// Its number passed to a process that began later.
#[test]
fn a_program_put_in_the_place_of_codex_while_it_runs_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let helper = copied(dir.path(), "helper.exe");
    let codex = dir.path().join("codex.exe");
    std::fs::copy(r"C:\Windows\System32\cmd.exe", &codex).unwrap();
    let codex = crate::platform::canonicalize(codex).unwrap();
    let mine = tile_running(&helper, |it| format!(r#""{}" /d /s /c "{it}""#, codex.display()));
    let asks = || proven(|| Some(mine.helper), mine.child.id(), &is(&helper), By::Behind(&codex));
    assert!(asks());
    // What ran was moved away and the good one put back in its place.
    std::fs::rename(&codex, dir.path().join("was.exe")).unwrap();
    std::fs::copy(r"C:\Windows\System32\cmd.exe", &codex).unwrap();
    assert!(!asks());
}
