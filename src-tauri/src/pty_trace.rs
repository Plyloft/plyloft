//! Dev-only (docs/app-tester/DESIGN.md, "The rehearsal"): what Plyloft wrote
//! into each terminal, as it left. A session that is closed drops what its
//! program hadn't read, so the program can't tell of a key pressed right
//! before the close; this can. Compiled only with the test bridge, and silent
//! unless `PLY_TEST_PTY_LOG` names a file: one JSON line for each write.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

fn file() -> Option<&'static Path> {
    static FILE: OnceLock<Option<PathBuf>> = OnceLock::new();
    FILE.get_or_init(|| std::env::var_os("PLY_TEST_PTY_LOG").filter(|v| !v.is_empty()).map(PathBuf::from)).as_deref()
}

fn add(path: &Path, entry: serde_json::Value) {
    let kept = std::fs::OpenOptions::new().create(true).append(true).open(path).and_then(|mut f| f.write_all(format!("{entry}\n").as_bytes()));
    if let Err(error) = kept {
        log::error!("pty trace: {error}");
    }
}

/// The app is up and traces: whoever reads knows that silence means nothing
/// was written.
pub(crate) fn armed() {
    if let Some(path) = file() {
        add(path, serde_json::json!({ "event": "armed", "at": crate::terminal_sessions::now_ms() }));
    }
}

/// `data` went into the terminal behind `fd`.
#[cfg(unix)]
pub(super) fn wrote(fd: std::os::fd::RawFd, data: &[u8]) {
    if let Some(path) = file() {
        add(path, entry(fd, data));
    }
}

/// `pid`: the program in front there, 0 when it is gone. The first bytes only.
#[cfg(unix)]
fn entry(fd: std::os::fd::RawFd, data: &[u8]) -> serde_json::Value {
    // SAFETY: a plain question about an open terminal of ours.
    let pid = unsafe { libc::tcgetpgrp(fd) }.max(0);
    let hex: String = data.iter().take(32).map(|b| format!("{b:02x}")).collect();
    serde_json::json!({ "event": "wrote", "at": crate::terminal_sessions::now_ms(), "pid": pid, "bytes": data.len(), "hex": hex })
}

#[cfg(all(test, unix))]
mod tests {
    use portable_pty::{native_pty_system, CommandBuilder, PtySize};
    use std::io::Write;

    #[test]
    fn a_write_names_the_program_and_its_bytes() {
        let pair = native_pty_system().openpty(PtySize::default()).unwrap();
        let mut child = pair.slave.spawn_command(CommandBuilder::new("/bin/cat")).unwrap();
        let pid = child.process_id().unwrap();
        let mut writer = crate::pty_writer::writer(pair.master.as_ref()).unwrap();
        writer.write_all(b"\r").unwrap();
        let entry = super::entry(pair.master.as_raw_fd().unwrap(), b"\r");
        assert_eq!((entry["pid"].as_u64(), entry["bytes"].as_u64()), (Some(pid.into()), Some(1)));
        assert_eq!(entry["hex"], "0d");
        // Closed first: a program can't end while its echo waits to be read.
        drop((writer, pair));
        let _ = child.kill();
        let until = std::time::Instant::now() + std::time::Duration::from_secs(10);
        while child.try_wait().unwrap().is_none() {
            assert!(std::time::Instant::now() < until, "cat didn't end");
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
    }
}
