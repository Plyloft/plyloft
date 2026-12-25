//! The walk of 31e808b, end to end: a pretend Claude (`scripts/rehearsal`) in
//! a real terminal, stopped while the person types, then reading again. A
//! message for the Builder looks at the box as `builder_box_read` does, over
//! and over, and is written as `builder_box_write` writes it: never joined to
//! the letters, and in once, alone, when they are gone.
//!
//! `PLY_LETTERS_ROUNDS=50` repeats it with other delays.

use super::*;
use crate::builder_box::write_if_same;
use crate::builder_screens::{ScreenGrids, ScreenSource};
use crate::typed_box::box_text;

struct Pretend {
    root: tempfile::TempDir,
    registry: PtyRegistry,
    child: Box<dyn portable_pty::Child + Send + Sync>,
    source: ScreenSource,
    grids: ScreenGrids,
}

impl Pretend {
    /// `draw_ms`: how long after the reading the letters are drawn; until then
    /// it draws the screen as it was.
    fn start(draw_ms: u64) -> Self {
        let root = tempfile::tempdir().unwrap();
        let control = root.path().join("control");
        std::fs::create_dir_all(&control).unwrap();
        std::fs::create_dir_all(root.path().join("claude")).unwrap();
        std::fs::write(root.path().join("PRETEND-CLI-ROOT"), "").unwrap();
        std::fs::write(control.join("draw-ms"), draw_ms.to_string()).unwrap();
        let pair = native_pty_system().openpty(PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 }).unwrap();
        let mut command = CommandBuilder::new("node");
        command.arg(concat!(env!("CARGO_MANIFEST_DIR"), "/../scripts/rehearsal/pretend-cli.mjs"));
        command.args(["claude", "--session-id", "s1"]);
        command.env("PLYLOFT_PRETEND_CLI", "1");
        command.env("PLYLOFT_PRETEND_ROOT", root.path());
        command.env("CLAUDE_CONFIG_DIR", root.path().join("claude"));
        command.cwd(root.path());
        let child = pair.slave.spawn_command(command).unwrap();
        drop(pair.slave);
        let reader = pair.master.try_clone_reader().unwrap();
        let writer = PtyWriter::from(crate::pty_writer::writer(pair.master.as_ref()).unwrap());
        let capture = Arc::new(Mutex::new(Vec::new()));
        let (tx, rx) = std::sync::mpsc::sync_channel(64);
        let (seen, input) = (capture.clone(), writer.input());
        thread::spawn(move || run_reader_loop(reader, tx, Some(seen), None, Some(input)));
        thread::spawn(move || while rx.recv().is_ok() {});
        let session = PtySession {
            killer: child.clone_killer(),
            writer,
            master: pair.master.into(),
            activity: None,
            process_id: child.process_id(),
            reaped: Default::default(),
        };
        let registry = PtyRegistry::default();
        registry.register("p1".into(), session).unwrap();
        let source = ScreenSource { key: "c1".into(), pty_id: "p1".into(), vendor: "claude".into(), capture, last_output_at: 0 };
        let it = Self { root, registry, child, source, grids: ScreenGrids::default() };
        it.until("its prompt", |it| it.text() == Some(String::new()));
        it
    }

    fn rows(&self) -> Vec<String> {
        self.grids.box_rows(&self.source, Some((24, 80)), 1)
    }

    fn text(&self) -> Option<String> {
        box_text("claude", &self.rows(), false)
    }

    fn until(&self, what: &str, holds: impl Fn(&Self) -> bool) {
        let until = Instant::now() + Duration::from_secs(20);
        while !holds(self) {
            assert!(Instant::now() < until, "{what}: {:#?}\n{}", self.rows(), self.log());
            thread::sleep(Duration::from_millis(10));
        }
    }

    fn log(&self) -> String {
        std::fs::read_to_string(self.root.path().join("control/log.jsonl")).unwrap_or_default()
    }

    fn submitted(&self) -> Vec<String> {
        let events = self.log().lines().map(|line| serde_json::from_str::<serde_json::Value>(line).unwrap()).collect::<Vec<_>>();
        events.iter().filter(|e| e["event"] == "submitted").map(|e| e["text"].as_str().unwrap().to_string()).collect()
    }

    fn signal(&self, signal: i32) {
        unsafe { libc::kill(self.child.process_id().unwrap() as libc::pid_t, signal) };
    }

    fn types(&self, data: &[u8]) {
        self.registry.queue_input("p1", data.to_vec(), crate::pty_io::InputKind::Typed, false, Box::new(|_| {})).unwrap();
    }

    /// One try of the message, as the window makes it.
    fn try_message(&self) -> bool {
        let ((rows, text), look) = self.registry.look("p1", || {
            let rows = self.rows();
            let text = box_text("claude", &rows, false);
            ((rows, text.clone()), text)
        });
        let free = look.known() && text.is_some_and(|text| text.is_empty());
        free && write_if_same(&self.grids, &self.source, Some((24, 80)), &rows, || self.registry.write("p1", MESSAGE)).unwrap()
    }
}

impl Drop for Pretend {
    fn drop(&mut self) {
        self.signal(libc::SIGCONT);
        self.registry.kill_all();
        let _ = self.child.wait();
    }
}

const MESSAGE: &[u8] = b"\x1b[200~[Plyloft] Review comments\x1b[201~\r";

fn letters_then_message(stopped: Duration, draw_ms: u64) {
    let it = Pretend::start(draw_ms);
    let told = format!("stopped {stopped:?}, drawn after {draw_ms} ms");
    it.signal(libc::SIGSTOP);
    it.types(b"abc");
    let tries = |long: Duration| {
        let until = Instant::now() + long;
        while Instant::now() < until {
            assert!(!it.try_message(), "{told}: written with the letters there\n{}", it.log());
            thread::sleep(Duration::from_millis(5));
        }
    };
    tries(stopped);
    it.signal(libc::SIGCONT);
    tries(Duration::from_millis(draw_ms + 1200));
    assert_eq!(it.text().as_deref(), Some("abc"), "{told}");
    it.types(b"\x7f\x7f\x7f");
    it.until("the message", |it| it.try_message());
    it.until("its arrival", |it| !it.submitted().is_empty());
    assert_eq!(it.submitted(), ["[Plyloft] Review comments"], "{told}");
}

#[test]
fn a_message_never_joins_letters_drawn_after_the_program_reads_again() {
    let rounds: u64 = std::env::var("PLY_LETTERS_ROUNDS").ok().and_then(|n| n.parse().ok()).unwrap_or(6);
    let round = |n: u64| letters_then_message(Duration::from_millis((n * 611) % 3000), [0, 60, 200, 400, 900, 2500][n as usize % 6]);
    for start in (0..rounds).step_by(6) {
        thread::scope(|scope| {
            for n in start..(start + 6).min(rounds) {
                scope.spawn(move || round(n));
            }
        });
    }
}

/// Emptied by the person before it was read: nothing to wait for.
#[test]
fn letters_deleted_before_they_were_read_hold_nothing() {
    let it = Pretend::start(200);
    it.signal(libc::SIGSTOP);
    it.types(b"abc\x15");
    assert!(!it.try_message());
    it.signal(libc::SIGCONT);
    it.until("the message", |it| it.try_message());
    it.until("its arrival", |it| !it.submitted().is_empty());
    assert_eq!(it.submitted(), ["[Plyloft] Review comments"]);
}
