use super::*;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::time::{Duration, Instant};

/// A terminal that takes a write only when told to, and shows what it took.
struct Gated {
    go: Receiver<()>,
    took: Sender<Vec<u8>>,
}

impl Write for Gated {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.go.recv().map_err(|_| std::io::Error::other("gone"))?;
        let n = buf.len().min(4);
        let _ = self.took.send(buf[..n].to_vec());
        Ok(n)
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

type Told = Arc<Mutex<Vec<(&'static str, Result<(), String>)>>>;

struct Rig {
    writer: PtyWriter,
    go: Sender<()>,
    took: Receiver<Vec<u8>>,
    told: Told,
}

fn rig() -> Rig {
    let (go, gate) = channel();
    let (took_tx, took) = channel();
    let writer: Box<dyn Write + Send> = Box::new(Gated { go: gate, took: took_tx });
    Rig { writer: writer.into(), go, took, told: Default::default() }
}

impl Rig {
    fn push(&self, name: &'static str, data: &[u8], kind: InputKind) -> Result<(), String> {
        let told = Arc::clone(&self.told);
        let done = Box::new(move |result| told.lock().push((name, result)));
        self.writer.input().push(data.to_vec(), kind, Box::new(|_| {}), done)
    }

    fn told(&self) -> Vec<(&'static str, Result<(), String>)> {
        self.told.lock().clone()
    }

    fn until_told(&self, n: usize) -> Vec<(&'static str, Result<(), String>)> {
        for _ in 0..500 {
            if self.told().len() >= n {
                return self.told();
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("told only {:?}", self.told());
    }

    /// The next `n` bytes the terminal took.
    fn taken(&self, n: usize) -> Vec<u8> {
        let mut all = Vec::new();
        while all.len() < n {
            self.go.send(()).unwrap();
            all.extend(self.took.recv_timeout(Duration::from_secs(5)).expect("a write"));
        }
        all
    }
}

#[test]
fn typed_bytes_keep_their_order_and_each_write_stays_whole() {
    let rig = rig();
    rig.push("paste", b"\x1b[200~pasted\x1b[201~", InputKind::Typed).unwrap();
    rig.push("answer", b"\x1b[1;1R", InputKind::Typed).unwrap();
    rig.push("enter", b"\r", InputKind::Typed).unwrap();
    // Behind the paste: heard as soon as they are queued. The paste itself
    // is heard only once it was written.
    assert_eq!(rig.told(), [("answer", Ok(())), ("enter", Ok(()))]);
    assert_eq!(rig.taken(25), b"\x1b[200~pasted\x1b[201~\x1b[1;1R\r");
    assert_eq!(rig.until_told(3)[2], ("paste", Ok(())));
}

#[test]
fn a_write_of_plyloft_s_own_is_refused_while_anything_waits() {
    let rig = rig();
    // Emptied again, so nothing of it is left to be drawn (`pty_typed.rs`).
    rig.push("typed", b"abc\x15", InputKind::Typed).unwrap();
    assert_eq!(rig.push("own", b"message\r", InputKind::Own), Err(PTY_BUSY.into()));
    assert_eq!(rig.taken(4), b"abc\x15");
    rig.until_told(1);
    // Free again: it goes, and is heard once it was written.
    assert_eq!(rig.push("own", b"mess", InputKind::Own), Ok(()));
    assert_eq!(rig.told().len(), 1);
    // Nor does a second one wait behind it.
    assert_eq!(rig.push("second", b"more", InputKind::Own), Err(PTY_BUSY.into()));
    assert_eq!(rig.taken(4), b"mess");
    assert_eq!(rig.until_told(2), [("typed", Ok(())), ("own", Ok(()))]);
}

#[test]
fn a_full_queue_refuses_a_write_whole_and_keeps_what_it_has() {
    let rig = rig();
    // Alone in the queue any size goes in.
    rig.push("first", &vec![b'a'; MAX_WAITING + 8], InputKind::Typed).unwrap();
    assert_eq!(rig.push("second", b"\x1b[200~b\x1b[201~", InputKind::Typed), Err(PTY_INPUT_FULL.into()));
    assert!(rig.told().is_empty());
    let first = rig.taken(MAX_WAITING + 8);
    assert!(first.iter().all(|b| *b == b'a'));
    rig.until_told(1);
    rig.push("third", b"\x03", InputKind::Typed).unwrap();
    assert_eq!(rig.taken(1), b"\x03", "nothing of the refused write");
}

#[test]
fn the_enter_after_a_refused_paste_does_not_go() {
    let rig = rig();
    rig.push("first", &vec![b'a'; MAX_WAITING], InputKind::Typed).unwrap();
    let paste = b"\x1b[200~rm it\x1b[201~";
    assert_eq!(rig.push("paste", paste, InputKind::Typed), Err(PTY_INPUT_FULL.into()));
    let _ = rig.taken(MAX_WAITING - 64);
    // Still full; and with room again.
    assert_eq!(rig.push("enter", b"\r", InputKind::Typed), Err(PTY_INPUT_FULL.into()));
    let rig = after_a_refusal();
    assert_eq!(rig.push("enter", b"\r", InputKind::Typed), Err(PTY_INPUT_REST.into()));
    // That Enter closed the refused line: typed again, as ever.
    rig.push("text", b"ls", InputKind::Typed).unwrap();
    assert_eq!(rig.taken(2), b"ls");
    rig.until_told(2);
    rig.push("enter", b"\r", InputKind::Typed).unwrap();
    assert_eq!(rig.taken(1), b"\r");
}

/// A terminal with room again after it refused a paste.
fn after_a_refusal() -> Rig {
    let rig = rig();
    rig.push("first", &vec![b'a'; MAX_WAITING], InputKind::Typed).unwrap();
    assert_eq!(rig.push("paste", b"\x1b[200~rm it\x1b[201~", InputKind::Typed), Err(PTY_INPUT_FULL.into()));
    let _ = rig.taken(MAX_WAITING);
    rig.until_told(1);
    rig
}

#[test]
fn the_rest_of_a_refused_line_does_not_pass_as_a_line_of_its_own() {
    let rest = || Err(PTY_INPUT_REST.to_string());
    let rig = after_a_refusal();
    for key in [&b"x"[..], b" ", b"\x7f", b"\x1b\r"] {
        assert_eq!(rig.push("key", key, InputKind::Typed), rest(), "{key:?}");
    }
    // Not text: the terminal's own answers and the arrows go, and end nothing.
    for key in [&b"\x1b[O"[..], b"\x1b[1;1R", b"\x1b[A"] {
        rig.push("answer", key, InputKind::Typed).unwrap();
        assert_eq!(rig.taken(key.len()), key);
    }
    assert_eq!(rig.push("tail", b"y\r", InputKind::Typed), rest());
    rig.push("next", b"ls", InputKind::Typed).unwrap();

    for start in [&b"\x03"[..], b"\x1b[200~whole\x1b[201~"] {
        let rig = after_a_refusal();
        assert_eq!(rig.push("key", b"x", InputKind::Typed), rest());
        rig.push("start", start, InputKind::Typed).unwrap();
        rig.push("enter", b"\r", InputKind::Typed).unwrap();
        assert_eq!(rig.taken(start.len() + 1), [start, b"\r"].concat());
    }
}

#[test]
fn a_refusal_is_over_once_nothing_was_typed_or_waited_for_a_while() {
    let rig = after_a_refusal();
    let input = rig.writer.input();
    let refused = input.0.queue.lock().refused.expect("a refusal");
    assert_eq!(rig.push("key", b"x", InputKind::Typed), Err(PTY_INPUT_REST.into()));
    assert!(input.0.queue.lock().refused.unwrap() >= refused, "each one starts the wait again");
    input.0.queue.lock().refused = Instant::now().checked_sub(REST_OF_REFUSED);
    rig.push("enter", b"\r", InputKind::Typed).unwrap();
    assert_eq!(rig.taken(1), b"\r");

    // An answer of the terminal's refused for want of room: no line is cut.
    let rig = self::rig();
    rig.push("first", &vec![b'a'; MAX_WAITING], InputKind::Typed).unwrap();
    assert_eq!(rig.push("answer", b"\x1b[1;1R", InputKind::Typed), Err(PTY_INPUT_FULL.into()));
    assert!(rig.writer.input().0.queue.lock().refused.is_none());
}

#[test]
fn closing_tells_everyone_who_waits_and_writes_nothing_more() {
    let Rig { writer, go, took, told } = rig();
    let input = writer.input();
    let push = |name: &'static str, kind| {
        let told = Arc::clone(&told);
        input.push(b"abcd".to_vec(), kind, Box::new(|_| {}), Box::new(move |r| told.lock().push((name, r))))
    };
    push("under way", InputKind::Typed).unwrap();
    push("behind", InputKind::Typed).unwrap();
    std::thread::sleep(Duration::from_millis(50));
    drop(writer); // its thread is still in the first write
    assert_eq!(*told.lock(), [("behind", Ok(())), ("under way", Err(PTY_GONE.to_string()))]);
    assert_eq!(push("after", InputKind::Typed), Err(PTY_GONE.into()));
    go.send(()).unwrap();
    assert_eq!(took.recv_timeout(Duration::from_secs(5)).unwrap(), b"abcd");
    // The thread ends and lets go of the terminal: "behind" never went.
    assert!(took.recv_timeout(Duration::from_secs(5)).is_err());
}

#[test]
fn a_write_that_fails_says_so_and_runs_no_hook() {
    let rig = rig();
    let hooked = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let seen = Arc::clone(&hooked);
    drop(rig.go);
    let hook = Box::new(move |_: &[u8]| seen.store(true, std::sync::atomic::Ordering::SeqCst));
    let (tx, heard) = channel();
    rig.writer.input().push(b"abcd".to_vec(), InputKind::Own, hook, Box::new(move |r| tx.send(r).unwrap())).unwrap();
    assert_eq!(heard.recv_timeout(Duration::from_secs(5)).unwrap(), Err("write: gone".into()));
    assert!(!hooked.load(std::sync::atomic::Ordering::SeqCst));
}

/// The hook ran before the caller hears; and an idle terminal has no thread
/// until its first write.
#[test]
fn a_write_is_heard_after_its_hook() {
    let writer: PtyWriter = (Box::new(std::io::sink()) as Box<dyn Write + Send>).into();
    assert!(writer.0.queue.lock().writer.is_some());
    let order = Arc::new(Mutex::new(Vec::new()));
    let (a, b) = (Arc::clone(&order), Arc::clone(&order));
    let (tx, rx) = channel();
    let done = Box::new(move |_| {
        b.lock().push("done");
        tx.send(()).unwrap();
    });
    writer.input().push(b"x".to_vec(), InputKind::Own, Box::new(move |_| a.lock().push("written")), done).unwrap();
    rx.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(*order.lock(), ["written", "done"]);
    assert!(writer.0.queue.lock().writer.is_none());
}

#[test]
fn of_the_sizes_asked_for_the_last_is_set() {
    let pair = portable_pty::native_pty_system().openpty(PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 }).unwrap();
    let master: PtyMaster = pair.master.into();
    let set = Arc::new(Mutex::new(Vec::new()));
    let (tx, rx) = channel();
    let held = master.0.pty.lock();
    for cols in 81..=100 {
        let (set, tx) = (Arc::clone(&set), tx.clone());
        master.request_size(cols, 30, move |c, r| set.lock().push((c, r)), Box::new(move |result| tx.send(result).unwrap()));
    }
    drop(held);
    for _ in 81..=100 {
        assert_eq!(rx.recv_timeout(Duration::from_secs(5)).unwrap(), Ok(()));
    }
    assert_eq!(set.lock().last(), Some(&(100, 30)));
    assert!(set.lock().len() <= 2, "{:?}", set.lock());
    assert_eq!(master.read(|pty| pty.get_size()).unwrap().cols, 100);
}

/// A menu printed after the window's look would take the Enter.
#[test]
fn nothing_goes_to_a_screen_the_window_has_not_drawn() {
    let rig = rig();
    let input = rig.writer.input();
    let push = |drawn| input.push_at(b"abcd".to_vec(), InputKind::Own, drawn, Box::new(|_| {}), Box::new(|_| {}));
    input.printed(10);
    assert_eq!(push(Some(10)), Ok(()));
    assert_eq!(rig.taken(4), b"abcd");
    std::thread::sleep(Duration::from_millis(50));
    input.printed(3);
    assert_eq!(push(Some(10)), Err(PTY_MOVED.into()), "3 bytes later");
    assert_eq!(push(Some(14)), Err(PTY_MOVED.into()), "never of this terminal");
    assert_eq!(push(Some(13)), Ok(()));
}
