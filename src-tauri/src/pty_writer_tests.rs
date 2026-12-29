//! 1.184.2: closing a session types nothing into it (`pty_writer`).

use std::path::{Path, PathBuf};

/// No other file asks portable-pty for its writer: that one types a newline
/// and an end-of-file when dropped.
#[test]
fn no_session_writer_is_made_anywhere_else() {
    fn sources(dir: &Path, out: &mut Vec<PathBuf>) {
        for entry in std::fs::read_dir(dir).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() {
                if path.file_name().is_some_and(|n| n != "target") {
                    sources(&path, out);
                }
            } else if path.extension().is_some_and(|e| e == "rs") {
                out.push(path);
            }
        }
    }
    let mut files = Vec::new();
    sources(Path::new(env!("CARGO_MANIFEST_DIR")), &mut files);
    assert!(files.iter().any(|f| f.ends_with("src/pty.rs")), "the scan reads the sources");
    let call = concat!("take_", "writer(");
    let bare: Vec<_> = files
        .iter()
        .filter(|f| !f.ends_with("src/pty_writer.rs"))
        .filter(|f| std::fs::read_to_string(f).unwrap().contains(call))
        .collect();
    assert!(bare.is_empty(), "use pty_writer::writer: {bare:?}");
}

#[cfg(unix)]
mod unix {
    use crate::pty::{PtyRegistry, PtySession};
    use crate::pty_io::{InputKind, PtyWriter};
    use crate::pty_writer::writer;
    use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
    use std::io::{Read, Write};
    use std::path::Path;
    use std::sync::atomic::Ordering;
    use std::time::{Duration, Instant};

    type Spawned = (Box<dyn MasterPty + Send>, Box<dyn Child + Send + Sync>);

    fn spawn(program: &str, args: &[&str]) -> Spawned {
        let pair = native_pty_system()
            .openpty(PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 })
            .unwrap();
        let mut command = CommandBuilder::new(program);
        command.args(args);
        let child = pair.slave.spawn_command(command).unwrap();
        (pair.master, child)
    }

    fn until(what: &str, mut done: impl FnMut() -> bool) {
        let deadline = Instant::now() + Duration::from_secs(15);
        while !done() {
            assert!(Instant::now() < deadline, "{what}");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    /// A CLI at a question: its terminal raw, every byte it receives written to
    /// `got`. It outlives the hangup, so whatever closing it sends is recorded.
    fn recorder(dir: &Path) -> (Spawned, std::path::PathBuf) {
        let got = dir.join("got");
        let script = format!(
            "trap '' HUP; stty raw -echo; : > '{0}'; exec dd bs=1 of='{0}' 2>/dev/null",
            got.display()
        );
        let spawned = spawn("/bin/sh", &["-c", &script]);
        until("the recorder is up", || got.exists());
        (spawned, got)
    }

    /// Registers `spawned` as the app does: a reader, a thread that waits for it.
    fn register(registry: &PtyRegistry, id: &str, (master, mut child): Spawned) -> u32 {
        let pid = child.process_id().unwrap();
        let reaped: std::sync::Arc<std::sync::atomic::AtomicBool> = Default::default();
        let mut reader = master.try_clone_reader().unwrap();
        std::thread::spawn(move || {
            let mut buf = [0u8; 1024];
            while matches!(reader.read(&mut buf), Ok(n) if n > 0) {}
        });
        let session = PtySession {
            writer: writer(master.as_ref()).unwrap().into(),
            master: master.into(),
            killer: child.clone_killer(),
            activity: None,
            process_id: Some(pid),
            reaped: reaped.clone(),
        };
        registry.register(id.into(), session).unwrap();
        std::thread::spawn(move || {
            let _ = child.wait();
            reaped.store(true, Ordering::SeqCst);
        });
        pid
    }

    fn gone(pid: u32) -> bool {
        unsafe { libc::kill(pid as i32, 0) != 0 }
    }

    #[test]
    fn dropping_the_writer_types_nothing_and_what_is_written_arrives() {
        let dir = tempfile::tempdir().unwrap();
        let ((master, mut child), got) = recorder(dir.path());
        let mut first = writer(master.as_ref()).unwrap();
        first.write_all(b"yes").unwrap();
        first.flush().unwrap();
        until("the bytes arrive", || std::fs::read(&got).unwrap() == b"yes");
        drop(first);
        // The terminal is still open: a byte sent by the drop would be read.
        drop(writer(master.as_ref()).unwrap());
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(std::fs::read(&got).unwrap(), b"yes");
        let _ = unsafe { libc::kill(child.process_id().unwrap() as i32, libc::SIGKILL) };
        let _ = child.wait();
    }

    #[test]
    fn closing_or_quitting_types_nothing_into_a_session_and_ends_it() {
        for quit in [false, true] {
            let dir = tempfile::tempdir().unwrap();
            let registry = PtyRegistry::default();
            let (spawned, got) = recorder(dir.path());
            let pid = register(&registry, "asks", spawned);
            if quit {
                registry.kill_all();
            } else {
                registry.kill("asks").unwrap();
            }
            until("the process is gone", || gone(pid));
            assert_eq!(std::fs::read(&got).unwrap(), b"", "quit: {quit}");
        }
    }

    /// The CLI ended by itself; what it started still reads its terminal.
    #[test]
    fn a_session_that_ended_by_itself_is_let_go_without_a_byte() {
        let dir = tempfile::tempdir().unwrap();
        let registry = PtyRegistry::default();
        let (spawned, got) = recorder(dir.path());
        let pid = register(&registry, "ended", spawned);
        unsafe { libc::kill(pid as i32, libc::SIGKILL) };
        until("the process is gone", || gone(pid));
        assert!(registry.forget_exited("ended"));
        assert_eq!(std::fs::read(&got).unwrap(), b"");
    }

    /// As in the app: a reader holds the terminal open, so it is the signals
    /// that end them, no typed end-of-file needed.
    #[test]
    fn a_shell_and_cat_end_when_their_session_is_closed() {
        for (program, args) in [("/bin/cat", &[][..]), ("/bin/zsh", &["-f", "-i"][..]), ("/bin/bash", &["--norc", "-i"][..])] {
            let registry = PtyRegistry::default();
            let pid = register(&registry, "tile", spawn(program, args));
            std::thread::sleep(Duration::from_millis(300));
            assert!(!gone(pid), "{program} runs");
            registry.kill("tile").unwrap();
            until(program, || gone(pid));
        }
    }

    /// A session the registry refuses is ended whole too: one hangup would
    /// leave a CLI that ignores it running, with nobody to stop it.
    #[test]
    fn a_session_refused_at_its_registration_is_ended_even_when_it_ignores_the_hangup() {
        let dir = tempfile::tempdir().unwrap();
        let registry = PtyRegistry::default();
        let first = register(&registry, "tile", spawn("/bin/cat", &[]));
        let ((master, mut child), got) = recorder(dir.path());
        let session = PtySession {
            writer: writer(master.as_ref()).unwrap().into(),
            master: master.into(),
            killer: child.clone_killer(),
            activity: None,
            process_id: child.process_id(),
            reaped: Default::default(),
        };
        assert!(registry.register("tile".into(), session).is_err());
        until("the refused one is gone", || child.try_wait().unwrap().is_some());
        assert_eq!(std::fs::read(&got).unwrap(), b"");
        assert!(!gone(first), "the live one with that id stays");
        registry.kill("tile").unwrap();
        until("the live one is gone", || gone(first));
    }

    /// Closed with 1 MiB on its way into a program that isn't reading yet and
    /// outlives the hangup: when it reads, there is nothing, not even what the
    /// system already held. The signals end it.
    #[test]
    fn what_still_waits_at_the_close_never_arrives() {
        for quit in [false, true] {
            let dir = tempfile::tempdir().unwrap();
            let registry = PtyRegistry::default();
            let (up, got) = (dir.path().join("up"), dir.path().join("got"));
            let script = format!(
                "trap '' HUP; stty raw -echo; : > '{}'; sleep 0.6; exec dd bs=1 of='{}' 2>/dev/null",
                up.display(),
                got.display()
            );
            let pid = register(&registry, "tile", spawn("/bin/sh", &["-c", &script]));
            until("the program is up", || up.exists());
            let mut waiting = vec![b'x'; 1024 * 1024 - 1];
            waiting.push(b'\r');
            registry.queue_input("tile", waiting, InputKind::Typed, false, None, Box::new(|_| {})).unwrap();
            std::thread::sleep(Duration::from_millis(200));
            if quit {
                registry.kill_all();
            } else {
                registry.kill("tile").unwrap();
            }
            until("the process is gone", || gone(pid));
            // `got` is there: it did come to read.
            assert_eq!(std::fs::read(&got).unwrap().len(), 0, "quit: {quit}");
        }
    }

    /// Dropped while its thread waits for room, or before its first write,
    /// the writer leaves no descriptor open.
    #[test]
    fn a_dropped_queue_closes_its_descriptor() {
        let dir = tempfile::tempdir().unwrap();
        let up = dir.path().join("up");
        let script = format!("stty raw -echo; : > '{}'; exec sleep 25", up.display());
        let (master, mut child) = spawn("/bin/sh", &["-c", &script]);
        until("the program is up", || up.exists());
        let before = open_descriptors_of(master.as_ref());
        for size in [1024 * 1024, 0] {
            let queue: PtyWriter = writer(master.as_ref()).unwrap().into();
            assert_ne!(open_descriptors_of(master.as_ref()), before);
            if size > 0 {
                queue.input().push(vec![b'x'; size], InputKind::Typed, Box::new(|_| {}), Box::new(|_| {})).unwrap();
                std::thread::sleep(Duration::from_millis(300));
            }
            drop(queue);
            let since = Instant::now();
            until("its descriptor is closed", || open_descriptors_of(master.as_ref()) == before);
            assert!(since.elapsed() < Duration::from_secs(1), "{:?}", since.elapsed());
        }
        let _ = child.kill();
        let _ = child.wait();
    }

    /// Whole and in order into a program that reads, however slowly it takes it.
    #[test]
    fn a_long_paste_arrives_whole() {
        let dir = tempfile::tempdir().unwrap();
        let (up, got) = (dir.path().join("up"), dir.path().join("got"));
        let script = format!("stty raw -echo; : > '{}'; exec cat > '{}'", up.display(), got.display());
        let (master, mut child) = spawn("/bin/sh", &["-c", &script]);
        until("the program is up", || up.exists());
        std::thread::sleep(Duration::from_millis(200));
        let sent: Vec<u8> = (0..1024 * 1024).map(|n: usize| b'a' + (n / 7 % 26) as u8).collect();
        let since = Instant::now();
        // Kept until it all arrived: dropped, it drops what is still unread.
        let mut input = writer(master.as_ref()).unwrap();
        input.write_all(&sent).unwrap();
        println!("MEASURE 1 MiB written in {:?}", since.elapsed());
        until("it all arrives", || std::fs::metadata(&got).is_ok_and(|m| m.len() as usize >= sent.len()));
        assert!(std::fs::read(&got).unwrap() == sent);
        let _ = child.kill();
        let _ = child.wait();
    }

    #[test]
    fn no_child_inherits_the_writer() {
        let (master, mut child) = spawn("/bin/cat", &[]);
        let before = open_descriptors_of(master.as_ref());
        let made = writer(master.as_ref()).unwrap();
        let mine: Vec<i32> = open_descriptors_of(master.as_ref()).into_iter().filter(|fd| !before.contains(fd)).collect();
        assert!(!mine.is_empty());
        for fd in mine {
            assert_ne!(unsafe { libc::fcntl(fd, libc::F_GETFD) } & libc::FD_CLOEXEC, 0);
        }
        drop(made);
        assert_eq!(open_descriptors_of(master.as_ref()), before);
        let _ = child.kill();
        let _ = child.wait();
    }

    /// This process's descriptors on the same terminal as `master`.
    fn open_descriptors_of(master: &dyn MasterPty) -> Vec<i32> {
        let device = |fd: i32| {
            let mut stat: libc::stat = unsafe { std::mem::zeroed() };
            (unsafe { libc::fstat(fd, &mut stat) } == 0).then_some((stat.st_dev, stat.st_ino, stat.st_rdev))
        };
        let own = device(master.as_raw_fd().unwrap());
        (0..4096).filter(|&fd| own.is_some() && device(fd) == own).collect()
    }
}
