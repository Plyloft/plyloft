//! Exact, per-launch CLI version evidence. The setup snapshot intentionally
//! tolerates wrapper noise and old answers; Connect's gate needs a proof of
//! the actual executable selected for the tile instead.
use crate::cli_fresh::Cli;
use crate::worktrees::FetchRegistry;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};
#[cfg(target_os = "macos")]
use {
    std::io::{self, Read},
    std::os::fd::AsRawFd,
    std::os::unix::fs::MetadataExt,
};
#[cfg(windows)]
pub(super) mod windows;
#[cfg(windows)]
use windows::output;
#[cfg(windows)]
pub(super) use windows::{behind_its_launcher, through_another, FileStamp};
#[cfg(target_os = "macos")]
pub(super) mod mac;
#[cfg(target_os = "macos")]
use mac as windows_or_mac;
#[cfg(windows)]
use windows as windows_or_mac;
#[cfg(target_os = "macos")]
pub(super) use mac::{same_file, through_another};
use super::caller::process_path;

/// Windows reads a program of hundreds of megabytes through its virus scan
/// the first time it starts it.
const PROBE_TIMEOUT: Duration = Duration::from_secs(if cfg!(windows) { 10 } else { 3 });
const MAX_OUTPUT: usize = 1024;
const PROOF_TTL: Duration = Duration::from_secs(30);
const MAX_PENDING: usize = 128;

#[cfg(target_os = "macos")]
#[derive(Debug, PartialEq, Eq)]
struct FileStamp {
    dev: u64,
    ino: u64,
    size: u64,
    modified: (i64, i64),
    changed: (i64, i64),
    directory: bool,
}

#[cfg(target_os = "macos")]
impl FileStamp {
    fn of(path: &Path) -> Option<Self> {
        path.metadata().ok().map(Self::from)
    }
    /// On a Mac any difference is another file.
    fn only_touched(&self, _since: &Self) -> bool {
        false
    }
}

#[cfg(target_os = "macos")]
impl From<std::fs::Metadata> for FileStamp {
    fn from(meta: std::fs::Metadata) -> Self {
        Self {
            dev: meta.dev(),
            ino: meta.ino(),
            size: meta.size(),
            modified: (meta.mtime(), meta.mtime_nsec()),
            changed: (meta.ctime(), meta.ctime_nsec()),
            directory: meta.is_dir(),
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
struct Identity {
    selected: PathBuf,
    canonical: PathBuf,
    selected_stamp: FileStamp,
    target_stamp: FileStamp,
    /// The program itself, when `canonical` is the `node` that starts it, or
    /// on a Mac the script that `node` reads.
    behind: Option<windows_or_mac::Behind>,
}

#[cfg(target_os = "macos")]
impl Identity {
    /// On a Mac any difference is another file.
    fn only_touched(&self, _since: &Self) -> bool {
        false
    }

    /// `path` is where Windows finds `node`. A script is only npm's of Codex.
    fn read(program: &str, _path: &str) -> Option<Self> {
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
        let behind = if mac::is_script(&canonical) { Some(mac::Behind::read(&canonical)?) } else { None };
        Some(Self {
            selected: selected.to_owned(),
            canonical,
            selected_stamp,
            target_stamp,
            behind,
        })
    }
}

pub(crate) struct Proof {
    identity: Identity,
    path: String,
    /// Where it was asked: a launcher may pick a version by the folder.
    #[cfg(windows)]
    folder: Option<String>,
    /// To ask it once more (`still_holds`).
    #[cfg(windows)]
    again: (Arc<FetchRegistry>, Cli),
    version: String,
    measured: Instant,
}

impl Proof {
    /// Darwin can briefly report the parent's image after PTY spawn returns.
    /// Only that specific pre-exec state warrants another observation. No
    /// listener is started before the exact CLI and file stamp match.
    /// On Windows the terminal's group is asked for too: without it no helper
    /// could prove where it comes from.
    pub(super) fn matches_process(&self, pid: u32) -> bool {
        #[cfg(windows)]
        if !super::caller::has_group(pid) {
            return false;
        }
        // On a Mac `node` is still on its way, and may become the program
        // later: who starts the helper is what counts (`caller::is_tiles_from`).
        #[cfg(target_os = "macos")]
        if self.behind_node() {
            return self.measured.elapsed() < PROOF_TTL && process_path(pid).is_some();
        }
        let started = Instant::now();
        let parent = std::cell::OnceCell::new();
        self.verify_image(
            || process_path(pid),
            |observed| {
                cfg!(target_os = "macos")
                    && pid != std::process::id()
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
            #[cfg(target_os = "macos")]
            let same = same_file(&path, &self.identity.canonical);
            #[cfg(windows)]
            let same = path == self.identity.canonical;
            if same {
                return self.measured.elapsed() < PROOF_TTL
                    && FileStamp::of(&path).is_some_and(|now| {
                        #[cfg(windows)]
                        if now.only_touched(&self.identity.target_stamp) {
                            return true;
                        }
                        now == self.identity.target_stamp
                    });
            }
            if delay_ms == 0 || !still_starting(&path) {
                return false;
            }
            wait(Duration::from_millis(delay_ms));
        }
        false
    }

    /// The program itself, past npm's launchers and Scoop's.
    pub(super) fn program(&self) -> PathBuf {
        let behind = self.identity.behind.as_ref().map(|behind| &behind.native);
        behind.unwrap_or(&self.identity.canonical).clone()
    }

    /// The terminal's own process is the launcher that starts it: `node`, or
    /// Scoop's.
    pub(super) fn behind_node(&self) -> bool {
        self.identity.behind.is_some()
    }

    /// `with`: the `NODE_OPTIONS` its terminal gets.
    pub(super) fn runs_as_checked(&self, with: Option<&std::ffi::OsStr>) -> bool {
        // Only npm's has a package, and a `node` that reads them.
        let node = self.identity.behind.as_ref().is_some_and(|behind| behind.version.is_some());
        !node || with.is_none_or(|with| with.to_str().is_some_and(|with| !windows_or_mac::runs_more(with)))
    }

    /// Still the files the version was asked of.
    #[cfg(target_os = "macos")]
    pub(super) fn holds(&self) -> bool {
        !self.touched()
    }

    /// Still the files the version was asked of. It can take seconds.
    #[cfg(windows)]
    pub(super) fn holds(&self) -> bool {
        !self.touched() || self.still_holds()
    }

    pub(crate) fn version(&self) -> &str {
        &self.version
    }

    pub(crate) fn valid_for(&self, program: &str, path: &str) -> bool {
        self.measured.elapsed() < PROOF_TTL
            && path == self.path
            && Identity::read(program, path)
                .is_some_and(|now| now == self.identity || now.only_touched(&self.identity))
    }

    /// Only the date of change moved since the version was read. It has to be
    /// asked again before the chat's channel opens (`still_holds`). On a Mac,
    /// any difference.
    pub(super) fn touched(&self) -> bool {
        self.now().as_ref() != Some(&self.identity)
    }

    /// Asked while the program runs, when Windows lets nobody write in it: the
    /// answer is that of what runs. Quicker than reading hundreds of megabytes
    /// again, and nothing to keep at every start for a case this rare.
    #[cfg(windows)]
    fn still_holds(&self) -> bool {
        let (children, cli) = &self.again;
        let Some(program) = self.identity.selected.to_str() else { return false };
        self.says_the_same(|| {
            read_version(children, *cli, program, &self.path, self.folder.as_deref(), PROBE_TIMEOUT)
        })
    }

    #[cfg(windows)]
    fn says_the_same(&self, ask: impl FnMut() -> Option<String>) -> bool {
        settled(|| self.now(), ask).is_some_and(|(now, version)| {
            version == self.version && (now == self.identity || now.only_touched(&self.identity))
        })
    }

    fn now(&self) -> Option<Identity> {
        Identity::read(self.identity.selected.to_str()?, &self.path)
    }
}

/// The registry owns the short-lived probes and their latest evidence for
/// each tile preflight, scoped to its exact PTY id, workspace and provider.
pub(crate) struct Proofs {
    children: Arc<FetchRegistry>,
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
            children: Arc::new(FetchRegistry::refusing_with(
                "Plyloft is quitting; no Connect version probe started",
            )),
            latest: Mutex::new(HashMap::new()),
        }
    }
}

impl Proofs {
    pub(crate) fn check(&self, ws: &str, cli: Cli, pty: &str, program: &str, path: &str, folder: Option<&str>) {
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
        let proof = self.probe(cli, program, path, folder);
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
        folder: Option<&str>,
    ) -> Option<Proof> {
        let proof = self
            .latest
            .lock()
            .remove(&(ws.to_owned(), cli, pty.to_owned()))?
            .proof?;
        #[cfg(windows)]
        let here = proof.folder.as_deref() == folder;
        #[cfg(not(windows))]
        let here = { let _ = folder; true };
        (here && proof.valid_for(program, path)).then_some(proof)
    }

    pub(crate) fn shutdown(&self) {
        self.children.shutdown();
        self.latest.lock().clear();
    }

    /// What it says now, for a question asked before any chat opens. It proves
    /// nothing about one that opens later.
    pub(super) fn version(&self, cli: Cli, program: &str, path: &str) -> Option<String> {
        self.probe(cli, program, path, None).map(|proof| proof.version)
    }

    fn probe(&self, cli: Cli, program: &str, path: &str, folder: Option<&str>) -> Option<Proof> {
        let (identity, version) = settled(
            || Identity::read(program, path),
            || read_version(&self.children, cli, program, path, folder, PROBE_TIMEOUT),
        )?;
        // What ran is what its package says it has.
        if identity.behind.as_ref().is_some_and(|behind| behind.version.as_ref().is_some_and(|its| *its != version)) {
            return None;
        }
        Some(Proof {
            identity,
            path: path.into(),
            #[cfg(windows)]
            folder: folder.map(str::to_owned),
            #[cfg(windows)]
            again: (self.children.clone(), cli),
            version,
            measured: Instant::now(),
        })
    }
}

/// The version of a file that stayed the same while it was asked. One that was
/// only touched meanwhile is asked once more: what is in it may be new.
fn settled(
    read: impl Fn() -> Option<Identity>,
    mut ask: impl FnMut() -> Option<String>,
) -> Option<(Identity, String)> {
    for _ in 0..2 {
        let identity = read()?;
        let version = ask()?;
        let after = read()?;
        if after == identity {
            return Some((identity, version));
        }
        if !after.only_touched(&identity) {
            return None;
        }
    }
    None
}

fn strict_version(cli: Cli, stdout: &[u8], stderr: &[u8]) -> Option<String> {
    if !stderr.is_empty() {
        return None;
    }
    let banner = std::str::from_utf8(stdout).ok()?;
    let banner = banner.strip_suffix('\n').unwrap_or(banner);
    #[cfg(windows)]
    let banner = banner.strip_suffix('\r').unwrap_or(banner);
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
#[cfg(target_os = "macos")]
fn nonblocking(pipe: &impl AsRawFd) -> Option<()> {
    let fd = pipe.as_raw_fd();
    // SAFETY: fd belongs to the owned child pipe for the duration of this call.
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
    if flags < 0 {
        return None;
    }
    (unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } == 0).then_some(())
}

#[cfg(target_os = "macos")]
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
    folder: Option<&str>,
    timeout: Duration,
) -> Option<String> {
    let mut command = crate::platform::command(program, path);
    #[cfg(windows)]
    if let Some(folder) = folder {
        command.current_dir(folder);
    }
    #[cfg(not(windows))]
    let _ = folder;
    command
        .arg("--version")
        .env("PATH", path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    crate::platform::own_group(&mut command);
    let (out, err) = output(children, &mut command, timeout)?;
    strict_version(cli, &out, &err)
}

/// All it said, once it ended well by itself within the time.
#[cfg(target_os = "macos")]
fn output(children: &FetchRegistry, command: &mut Command, timeout: Duration) -> Option<(Vec<u8>, Vec<u8>)> {
    let (mut child, _group) = children.spawn(command).ok()?;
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
                return Some((out, err));
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    })();
    // Keep ownership registered until the complete group has been stopped.
    crate::platform::kill_group(child.id() as crate::platform::Pgid);
    let _ = child.wait();
    answer
}

#[cfg(all(test, target_os = "macos"))]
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
            identity: Identity::read(program, "").unwrap(),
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
        let identity = Identity::read(program, "").unwrap();
        std::fs::write(&second, b"different bytes and size").unwrap();
        assert_ne!(Identity::read(program, "").unwrap(), identity);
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
                        identity: Identity::read(program, "").unwrap(),
                        path: "/bin".into(),
                        version: "0.179.0".into(),
                        measured: Instant::now(),
                    }),
                },
            );
        }
        assert!(proofs
            .take("other-workspace", Cli::Codex, &first, program, "/bin", None)
            .is_none());
        assert!(proofs
            .take("workspace", Cli::Claude, &first, program, "/bin", None)
            .is_none());
        assert!(proofs
            .take("workspace", Cli::Codex, &second, program, "/bin", None)
            .is_some());
        assert!(proofs
            .take("workspace", Cli::Codex, &first, program, "/bin", None)
            .is_some());
        assert!(proofs
            .take("workspace", Cli::Codex, &second, program, "/bin", None)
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

#[cfg(all(test, target_os = "macos"))]
#[test]
fn transient_parent_is_not_a_proof_and_only_the_expected_child_can_pass() {
    let exe = std::env::current_exe().unwrap();
    let mut proof = Proof {
        identity: Identity::read(exe.to_str().unwrap(), "").unwrap(),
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
    proof.identity.target_stamp = FileStamp::of(Path::new(env!("CARGO_MANIFEST_DIR"))).unwrap();
    assert_eq!(check(&proof, vec![Some(child)]), (false, 0));
}

// On Windows: `windows/checks.rs`.
#[cfg(all(test, target_os = "macos"))]
#[test]
fn process_image_must_be_the_probed_target() {
    let own = std::env::current_exe().unwrap();
    let mut proof = Proof {
        identity: Identity::read(own.to_str().unwrap(), "").unwrap(),
        path: String::new(),
        version: "2.1.355".into(),
        measured: Instant::now(),
    };
    assert!(proof.matches_process(std::process::id()));
    assert!(!proof.matches_process(0));
    proof.identity.canonical = "/different".into();
    assert!(!proof.matches_process(std::process::id()));
}
