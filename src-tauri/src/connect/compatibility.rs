//! Exact, per-launch CLI version evidence. The setup snapshot intentionally
//! tolerates wrapper noise and old answers; Connect's gate needs a proof of
//! the actual executable selected for the tile instead.
use crate::cli_fresh::Cli;
use crate::worktrees::FetchRegistry;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::io::{self, Read};
use std::os::fd::AsRawFd;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

const PROBE_TIMEOUT: Duration = Duration::from_secs(3);
const MAX_OUTPUT: usize = 1024;
const PROOF_TTL: Duration = Duration::from_secs(30);
const MAX_PENDING: usize = 128;

#[derive(Debug, PartialEq, Eq)]
struct FileStamp {
    dev: u64,
    ino: u64,
    size: u64,
    modified: (i64, i64),
    changed: (i64, i64),
}

impl From<std::fs::Metadata> for FileStamp {
    fn from(meta: std::fs::Metadata) -> Self {
        Self {
            dev: meta.dev(),
            ino: meta.ino(),
            size: meta.size(),
            modified: (meta.mtime(), meta.mtime_nsec()),
            changed: (meta.ctime(), meta.ctime_nsec()),
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
struct Identity {
    selected: PathBuf,
    canonical: PathBuf,
    selected_stamp: FileStamp,
    target_stamp: FileStamp,
}

impl Identity {
    fn read(program: &str) -> Option<Self> {
        let selected = Path::new(program);
        // Never guess a cwd or resolve a bare name differently from the PTY.
        if !selected.is_absolute() || !crate::shell_env::is_executable_file(selected) {
            return None;
        }
        let selected_stamp = selected.symlink_metadata().ok()?.into();
        let canonical = selected.canonicalize().ok()?;
        let meta = selected.metadata().ok()?;
        let target = canonical.metadata().ok()?;
        if !meta.is_file() || meta.dev() != target.dev() || meta.ino() != target.ino() {
            return None;
        }
        let target_stamp = FileStamp::from(target);
        if FileStamp::from(meta) != target_stamp
            || FileStamp::from(selected.symlink_metadata().ok()?) != selected_stamp
            || selected.canonicalize().ok()? != canonical
        {
            return None;
        }
        Some(Self {
            selected: selected.to_owned(),
            canonical,
            selected_stamp,
            target_stamp,
        })
    }
}

pub(crate) struct Proof {
    identity: Identity,
    path: String,
    version: String,
    measured: Instant,
}

pub(crate) fn process_path(pid: u32) -> Option<PathBuf> {
    if pid <= 1 || pid > i32::MAX as u32 {
        return None;
    }
    let mut buffer = [0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    // SAFETY: macOS receives the size of the mutable buffer.
    let n = unsafe {
        libc::proc_pidpath(
            pid as libc::pid_t,
            buffer.as_mut_ptr().cast(),
            buffer.len() as u32,
        )
    };
    if n <= 0 {
        return None;
    }
    let result = std::str::from_utf8(buffer.get(..n as usize)?).ok()?;
    Path::new(result.trim_end_matches('\0')).canonicalize().ok()
}

impl Proof {
    /// Darwin can briefly report the parent's image after PTY spawn returns.
    /// Only that specific pre-exec state warrants another observation. No
    /// listener is started before the exact CLI and file stamp match.
    pub(super) fn matches_process(&self, pid: u32) -> bool {
        let started = Instant::now();
        let parent = std::cell::OnceCell::new();
        self.verify_image(
            || process_path(pid),
            |observed| {
                pid != std::process::id()
                    && parent
                        .get_or_init(|| process_path(std::process::id()))
                        .as_deref()
                        == Some(observed)
                    && started.elapsed() < Duration::from_millis(100)
            },
            std::thread::sleep,
        )
    }

    fn verify_image(
        &self,
        mut image: impl FnMut() -> Option<PathBuf>,
        mut still_starting: impl FnMut(&Path) -> bool,
        mut wait: impl FnMut(Duration),
    ) -> bool {
        for delay_ms in [1, 2, 4, 8, 16, 32, 32, 0] {
            let Some(path) = image() else { return false };
            if path == self.identity.canonical {
                return self.measured.elapsed() < PROOF_TTL
                    && path
                        .metadata()
                        .is_ok_and(|m| FileStamp::from(m) == self.identity.target_stamp);
            }
            if delay_ms == 0 || !still_starting(&path) {
                return false;
            }
            wait(Duration::from_millis(delay_ms));
        }
        false
    }

    pub(crate) fn version(&self) -> &str {
        &self.version
    }

    pub(crate) fn valid_for(&self, program: &str, path: &str) -> bool {
        self.measured.elapsed() < PROOF_TTL
            && path == self.path
            && Identity::read(program).as_ref() == Some(&self.identity)
    }
}

/// The registry owns the short-lived probes and their latest evidence for
/// each tile preflight, scoped to its exact PTY id, workspace and provider.
pub(crate) struct Proofs {
    children: FetchRegistry,
    latest: Mutex<HashMap<(String, Cli, String), Check>>,
}

struct Check {
    attempt: uuid::Uuid,
    started: Instant,
    proof: Option<Proof>,
}

impl Default for Proofs {
    fn default() -> Self {
        Self {
            children: FetchRegistry::refusing_with(
                "Plyloft is quitting; no Connect version probe started",
            ),
            latest: Mutex::new(HashMap::new()),
        }
    }
}

impl Proofs {
    pub(crate) fn check(&self, ws: &str, cli: Cli, pty: &str, program: &str, path: &str) {
        if ws.len() > 256 || crate::pty_tile_id::valid_tile_id(pty).is_err() {
            return;
        }
        let key = (ws.to_owned(), cli, pty.to_owned());
        let attempt = uuid::Uuid::new_v4();
        {
            let mut latest = self.latest.lock();
            // A cancelled preflight never spawns. Its entry expires here,
            // and the hard cap bounds the registry even under rapid retries.
            latest.retain(|_, check| check.started.elapsed() < PROOF_TTL);
            latest.remove(&key);
            if latest.len() >= MAX_PENDING {
                return;
            }
            latest.insert(
                key.clone(),
                Check {
                    attempt,
                    started: Instant::now(),
                    proof: None,
                },
            );
        }
        let proof = self.probe(cli, program, path);
        let mut latest = self.latest.lock();
        if let Some(check) = latest.get_mut(&key).filter(|c| c.attempt == attempt) {
            if proof.is_some() {
                check.proof = proof;
            } else {
                latest.remove(&key);
            }
        }
    }

    pub(crate) fn take(
        &self,
        ws: &str,
        cli: Cli,
        pty: &str,
        program: &str,
        path: &str,
    ) -> Option<Proof> {
        let proof = self
            .latest
            .lock()
            .remove(&(ws.to_owned(), cli, pty.to_owned()))?
            .proof?;
        proof.valid_for(program, path).then_some(proof)
    }

    pub(crate) fn shutdown(&self) {
        self.children.shutdown();
        self.latest.lock().clear();
    }

    fn probe(&self, cli: Cli, program: &str, path: &str) -> Option<Proof> {
        let identity = Identity::read(program)?;
        let version = read_version(&self.children, cli, program, path, PROBE_TIMEOUT)?;
        if Identity::read(program)? != identity {
            return None;
        }
        Some(Proof {
            identity,
            path: path.into(),
            version,
            measured: Instant::now(),
        })
    }
}

fn strict_version(cli: Cli, stdout: &[u8], stderr: &[u8]) -> Option<String> {
    if !stderr.is_empty() {
        return None;
    }
    let banner = std::str::from_utf8(stdout).ok()?;
    let banner = banner.strip_suffix('\n').unwrap_or(banner);
    let version = match cli {
        Cli::Claude => banner.strip_suffix(" (Claude Code)")?,
        Cli::Codex => banner.strip_prefix("codex-cli ")?,
    };
    let parsed = semver::Version::parse(version).ok()?;
    if !parsed.pre.is_empty()
        || !parsed.build.is_empty()
        || parsed.to_string() != version
        || [parsed.major, parsed.minor, parsed.patch]
            .iter()
            .any(|&part| part > u32::MAX as u64)
    {
        return None;
    }
    Some(version.to_owned())
}

// Drain two bounded, nonblocking pipes on the blocking worker itself. A
// noisy launcher or a descendant retaining a pipe cannot extend the probe.
fn nonblocking(pipe: &impl AsRawFd) -> Option<()> {
    let fd = pipe.as_raw_fd();
    // SAFETY: fd belongs to the owned child pipe for the duration of this call.
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
    if flags < 0 {
        return None;
    }
    (unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } == 0).then_some(())
}

fn drain(pipe: &mut impl Read, out: &mut Vec<u8>) -> Option<bool> {
    let mut buffer = [0u8; MAX_OUTPUT + 1];
    loop {
        match pipe.read(&mut buffer) {
            Ok(0) => return Some(true),
            Ok(n) => {
                if out.len() + n > MAX_OUTPUT {
                    return None;
                }
                out.extend_from_slice(&buffer[..n]);
            }
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => return Some(false),
            Err(_) => return None,
        }
    }
}

fn read_version(
    children: &FetchRegistry,
    cli: Cli,
    program: &str,
    path: &str,
    timeout: Duration,
) -> Option<String> {
    let mut command = crate::platform::command(program, path);
    command
        .arg("--version")
        .env("PATH", path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    crate::platform::own_group(&mut command);
    let (mut child, _group) = children.spawn(&mut command).ok()?;
    let started = Instant::now();
    let answer = (|| {
        let mut stdout = child.stdout.take()?;
        let mut stderr = child.stderr.take()?;
        nonblocking(&stdout)?;
        nonblocking(&stderr)?;
        let mut out = Vec::new();
        let mut err = Vec::new();
        loop {
            if started.elapsed() >= timeout {
                return None;
            }
            drain(&mut stdout, &mut out)?;
            drain(&mut stderr, &mut err)?;
            if let Some(status) = child.try_wait().ok()? {
                // Re-drain after the exit to include its last writes. If a
                // descendant still owns a pipe, the answer is incomplete.
                if !status.success()
                    || !drain(&mut stdout, &mut out)?
                    || !drain(&mut stderr, &mut err)?
                {
                    return None;
                }
                return strict_version(cli, &out, &err);
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    })();
    // Keep ownership registered until the complete group has been stopped.
    crate::platform::kill_group(child.id() as crate::platform::Pgid);
    let _ = child.wait();
    answer
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};

    #[test]
    fn only_a_single_exact_provider_banner_proves_a_stable_version() {
        assert_eq!(
            strict_version(Cli::Claude, b"2.1.354 (Claude Code)\n", b"").as_deref(),
            Some("2.1.354")
        );
        assert_eq!(
            strict_version(Cli::Codex, b"codex-cli 0.179.0\n", b"").as_deref(),
            Some("0.179.0")
        );
        for malformed in [
            "codex-cli 0.179.0-beta.1",
            "codex-cli 0.179.0+build",
            "codex-cli 0.179.00",
            "0.179.0",
            "codex-cli 0.179.0\ncodex-cli 0.180.0",
            "WARNING: 0.179.0",
            " codex-cli 0.179.0",
        ] {
            assert_eq!(
                strict_version(Cli::Codex, malformed.as_bytes(), b""),
                None,
                "{malformed}"
            );
        }
        assert_eq!(
            strict_version(Cli::Codex, b"codex-cli 0.179.0", b"extra version"),
            None
        );
        assert_eq!(strict_version(Cli::Claude, b"codex-cli 0.179.0", b""), None);
    }

    #[test]
    fn proof_is_bound_to_the_selected_executable_and_path() {
        let dir = tempfile::tempdir().unwrap();
        let first = dir.path().join("first");
        let second = dir.path().join("second");
        let link = dir.path().join("codex");
        for file in [&first, &second] {
            std::fs::write(file, b"example executable").unwrap();
            std::fs::set_permissions(file, std::fs::Permissions::from_mode(0o700)).unwrap();
        }
        symlink(&first, &link).unwrap();
        let program = link.to_str().unwrap();
        let proof = Proof {
            identity: Identity::read(program).unwrap(),
            path: "/bin".into(),
            version: "0.179.0".into(),
            measured: Instant::now(),
        };
        assert!(proof.valid_for(program, "/bin"));
        assert!(!proof.valid_for(program, "/usr/bin"));
        assert!(!proof.valid_for(first.to_str().unwrap(), "/bin"));
        std::fs::remove_file(&link).unwrap();
        symlink(&second, &link).unwrap();
        assert!(!proof.valid_for(program, "/bin"));
        let identity = Identity::read(program).unwrap();
        std::fs::write(&second, b"different bytes and size").unwrap();
        assert_ne!(Identity::read(program).unwrap(), identity);
    }

    #[test]
    fn preflights_are_independent_and_consumed_only_by_the_named_tile() {
        let dir = tempfile::tempdir().unwrap();
        let stub = dir.path().join("codex");
        std::fs::write(&stub, b"executable fixture").unwrap();
        std::fs::set_permissions(&stub, std::fs::Permissions::from_mode(0o700)).unwrap();
        let program = stub.to_str().unwrap();
        let proofs = Proofs::default();
        let first = uuid::Uuid::new_v4().to_string();
        let second = uuid::Uuid::new_v4().to_string();
        for pty in [&first, &second] {
            proofs.latest.lock().insert(
                ("workspace".into(), Cli::Codex, pty.clone()),
                Check {
                    attempt: uuid::Uuid::new_v4(),
                    started: Instant::now(),
                    proof: Some(Proof {
                        identity: Identity::read(program).unwrap(),
                        path: "/bin".into(),
                        version: "0.179.0".into(),
                        measured: Instant::now(),
                    }),
                },
            );
        }
        assert!(proofs
            .take("other-workspace", Cli::Codex, &first, program, "/bin")
            .is_none());
        assert!(proofs
            .take("workspace", Cli::Claude, &first, program, "/bin")
            .is_none());
        assert!(proofs
            .take("workspace", Cli::Codex, &second, program, "/bin")
            .is_some());
        assert!(proofs
            .take("workspace", Cli::Codex, &first, program, "/bin")
            .is_some());
        assert!(proofs
            .take("workspace", Cli::Codex, &second, program, "/bin")
            .is_none());
    }

    #[test]
    fn bounded_pipes_reject_overflow() {
        let mut input = io::Cursor::new(vec![b'x'; MAX_OUTPUT + 1]);
        let mut output = Vec::new();
        assert_eq!(drain(&mut input, &mut output), None);
        assert!(output.len() <= MAX_OUTPUT);
    }
}

#[cfg(test)]
#[test]
fn transient_parent_is_not_a_proof_and_only_the_expected_child_can_pass() {
    let exe = std::env::current_exe().unwrap();
    let mut proof = Proof {
        identity: Identity::read(exe.to_str().unwrap()).unwrap(),
        path: String::new(),
        version: "0.179.0".into(),
        measured: Instant::now(),
    };
    let parent = PathBuf::from("/parent");
    let child = proof.identity.canonical.clone();
    let check = |proof: &Proof, images: Vec<Option<PathBuf>>| {
        let mut images = images.into_iter();
        let mut waited = Duration::ZERO;
        let ok = proof.verify_image(
            || images.next().expect("unexpected retry"),
            |observed| observed == parent,
            |delay| waited += delay,
        );
        (ok, waited.as_millis())
    };
    assert_eq!(check(&proof, vec![Some(child.clone())]), (true, 0));
    assert_eq!(
        check(
            &proof,
            vec![
                Some(parent.clone()),
                Some(parent.clone()),
                Some(child.clone())
            ]
        ),
        (true, 3)
    );
    assert_eq!(check(&proof, vec![Some(parent.clone()), None]), (false, 1));
    assert_eq!(
        check(&proof, vec![Some(parent.clone()), Some("/wrapper".into())]),
        (false, 1)
    );
    assert_eq!(check(&proof, vec![Some(parent.clone()); 8]), (false, 95));
    proof.measured = Instant::now() - PROOF_TTL;
    assert_eq!(check(&proof, vec![Some(child.clone())]), (false, 0));
    proof.measured = Instant::now();
    proof.identity.target_stamp.ino ^= 1;
    assert_eq!(check(&proof, vec![Some(child)]), (false, 0));
}

#[test]
fn process_image_must_be_the_probed_target() {
    let own = std::env::current_exe().unwrap();
    let mut proof = Proof {
        identity: Identity::read(own.to_str().unwrap()).unwrap(),
        path: String::new(),
        version: "2.1.355".into(),
        measured: Instant::now(),
    };
    assert!(proof.matches_process(std::process::id()));
    assert!(!proof.matches_process(0));
    proof.identity.canonical = "/different".into();
    assert!(!proof.matches_process(std::process::id()));
}
