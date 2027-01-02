//! What Windows has in place of an inode, and of a pipe read without waiting.
use super::*;
use std::io::Read;
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::AsRawHandle;
use windows_sys::Win32::Storage::FileSystem::{
    FileBasicInfo, GetFileInformationByHandle, GetFileInformationByHandleEx, BY_HANDLE_FILE_INFORMATION, FILE_FLAG_BACKUP_SEMANTICS,
    FILE_BASIC_INFO, FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES,
};

pub(in crate::connect) mod npm;
mod scoop;
pub(super) use npm::{runs_more, Behind};

/// The file itself, whatever its name: its disk and its number there.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(in crate::connect) struct FileStamp {
    volume: u32,
    index: u64,
    size: u64,
    modified: u64,
    /// Of anything about it, its dates set back by hand included.
    changed: i64,
    created: u64,
    directory: bool,
}

impl FileStamp {
    /// Nothing but the date of change: a backup, a virus scan or an attribute
    /// moves it, and so does a file written in place with its dates put back.
    /// What is in it has to be looked at again.
    pub(in crate::connect) fn only_touched(&self, since: &Self) -> bool {
        self.changed != since.changed
            && (self.volume, self.index, self.size, self.modified, self.created, self.directory)
                == (since.volume, since.index, since.size, since.modified, since.created, since.directory)
    }

    pub(in crate::connect) fn of(path: &Path) -> Option<Self> {
        Self::read(path, 0)
    }

    /// Of the link, when the path is one.
    fn of_link(path: &Path) -> Option<Self> {
        Self::read(path, FILE_FLAG_OPEN_REPARSE_POINT)
    }

    fn read(path: &Path, flags: u32) -> Option<Self> {
        // Attributes only: a running program can be asked too.
        let file = std::fs::OpenOptions::new()
            .access_mode(FILE_READ_ATTRIBUTES)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | flags)
            .open(path)
            .ok()?;
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        // SAFETY: an open file and a writable struct of the right type.
        if unsafe { GetFileInformationByHandle(file.as_raw_handle() as _, &mut info) } == 0 {
            return None;
        }
        let mut basic = FILE_BASIC_INFO::default();
        // SAFETY: the same file, and a struct of the size and kind asked for.
        let asked = unsafe {
            GetFileInformationByHandleEx(file.as_raw_handle() as _, FileBasicInfo, (&raw mut basic).cast(), size_of_val(&basic) as u32)
        };
        if asked == 0 {
            return None;
        }
        let both = |high: u32, low: u32| (u64::from(high) << 32) | u64::from(low);
        Some(Self {
            volume: info.dwVolumeSerialNumber,
            index: both(info.nFileIndexHigh, info.nFileIndexLow),
            size: both(info.nFileSizeHigh, info.nFileSizeLow),
            modified: both(info.ftLastWriteTime.dwHighDateTime, info.ftLastWriteTime.dwLowDateTime),
            changed: basic.ChangeTime,
            created: both(info.ftCreationTime.dwHighDateTime, info.ftCreationTime.dwLowDateTime),
            directory: info.dwFileAttributes & 0x10 != 0,
        })
    }
}

/// Codex as npm installs it or either from Scoop: its own program can be told.
pub(in crate::connect) fn behind_its_launcher(program: &str, path: &str) -> bool {
    Identity::read(program, path).is_some_and(|found| found.behind.is_some())
}

/// It can be started, but through a `node` that isn't Codex's, a script or a launcher Plyloft can't tell: a chat of it
/// works by hand, and opening another doesn't change that.
pub(in crate::connect) fn through_another(program: &str, path: &str) -> bool {
    let at = Path::new(program);
    at.is_absolute() && crate::shell_env::is_executable_file(at) && Identity::read(program, path).is_none()
}

impl Identity {
    /// The same files by everything but their date of change.
    pub(super) fn only_touched(&self, since: &Self) -> bool {
        let same = |a: &FileStamp, b: &FileStamp| a == b || a.only_touched(b);
        self != since
            && self.selected == since.selected
            && self.canonical == since.canonical
            && same(&self.target_stamp, &since.target_stamp)
            && match (&self.behind, &since.behind) {
                (None, None) => same(&self.selected_stamp, &since.selected_stamp),
                // The `.cmd` says which script `node` reads.
                (Some(now), Some(was)) => self.selected_stamp == since.selected_stamp && now.same_but_touched(was),
                _ => false,
            }
    }

    /// `selected` may be npm's `.cmd`: what counts is the program it starts,
    /// which has to be the CLI itself, or the `node` of Codex's own package.
    /// Scoop's launcher is told by what it names. Another script, a batch file
    /// or another launcher is not. `path` is where `node` is looked for.
    pub(super) fn read(program: &str, path: &str) -> Option<Self> {
        let selected = Path::new(program);
        if !selected.is_absolute() || !crate::shell_env::is_executable_file(selected) {
            return None;
        }
        let look = || {
            let argv = crate::platform::launch_argv(program, path);
            let (target, behind) = match argv.as_slice() {
                [target] => (target, None),
                [node, script] => (node, Some(Behind::read(Path::new(script))?)),
                _ => return None,
            };
            let canonical = crate::platform::canonicalize(target).ok()?;
            let native = canonical.extension().is_some_and(|e| e.eq_ignore_ascii_case("exe"));
            if !native {
                return None;
            }
            // Scoop's launcher: the program it starts is named beside it.
            let behind = match behind {
                None if canonical.with_extension("shim").exists() => Some(Behind::scoop(&canonical)?),
                // Two launchers, one behind the other.
                Some(_) if canonical.with_extension("shim").exists() => return None,
                behind => behind,
            };
            let found = Self {
                selected: selected.to_owned(),
                selected_stamp: FileStamp::of_link(selected)?,
                target_stamp: FileStamp::of(&canonical)?,
                canonical,
                behind,
            };
            (!found.target_stamp.directory).then_some(found)
        };
        let first = look()?;
        let now = look()?;
        (now == first || now.only_touched(&first)).then_some(now)
    }
}

/// All it said, once it ended well by itself within the time. Each pipe has a
/// thread, never waited for past the limit: a program it left running can keep
/// a pipe open, and then the answer isn't whole.
pub(super) fn output(children: &FetchRegistry, command: &mut Command, timeout: Duration) -> Option<(Vec<u8>, Vec<u8>)> {
    fn drained(pipe: impl Read + Send + 'static) -> Option<std::sync::mpsc::Receiver<Option<Vec<u8>>>> {
        let (sender, said) = std::sync::mpsc::channel();
        let read = move || {
            let mut out = Vec::new();
            let whole = pipe.take(MAX_OUTPUT as u64 + 1).read_to_end(&mut out).is_ok() && out.len() <= MAX_OUTPUT;
            let _ = sender.send(whole.then_some(out));
        };
        std::thread::Builder::new().name("connect-version".into()).spawn(read).ok()?;
        Some(said)
    }
    let until = Instant::now() + timeout;
    let (mut child, _group) = children.spawn(command).ok()?;
    let answer = (|| {
        let (out, err) = (drained(child.stdout.take()?)?, drained(child.stderr.take()?)?);
        let status = loop {
            if let Some(status) = child.try_wait().ok()? {
                break status;
            }
            if Instant::now() >= until {
                return None;
            }
            std::thread::sleep(Duration::from_millis(10));
        };
        // What it wrote is there already: only a pipe still held open waits.
        let rest = || until.saturating_duration_since(Instant::now()).min(Duration::from_secs(1));
        let out = out.recv_timeout(rest()).ok()??;
        let err = err.recv_timeout(rest()).ok()??;
        status.success().then_some((out, err))
    })();
    // Keep ownership registered until the complete group has been stopped.
    crate::platform::kill_group(child.id() as crate::platform::Pgid);
    let _ = child.wait();
    answer
}

/// As if `program` had answered `version`.
#[cfg(test)]
pub(in crate::connect) fn proved(program: &Path, path: &str, version: &str) -> Option<Proof> {
    Some(Proof {
        identity: Identity::read(program.to_str()?, path)?,
        path: path.into(),
        folder: None,
        again: (Arc::new(FetchRegistry::refusing_with("closed")), Cli::Codex),
        version: version.into(),
        measured: Instant::now(),
    })
}

#[cfg(test)]
pub(in crate::connect) mod checks;
