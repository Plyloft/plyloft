//! Who is at the other end of a tile's local channel. The process the system
//! names there is one clue: what lets it in is that it belongs to that very
//! terminal and runs Plyloft's own helper. In doubt it is turned away.
use ply_channel::{peer_pid, Stream};
use std::path::{Path, PathBuf};

/// Plyloft's helper, as it was when the CLI was told where it is.
pub(crate) struct Helper {
    path: PathBuf,
    #[cfg(windows)]
    stamp: super::compatibility::FileStamp,
    #[cfg(windows)]
    content: [u8; 32],
}

impl Helper {
    /// `path` in full, as the system names a running program.
    pub(crate) fn at(path: PathBuf) -> Option<Self> {
        #[cfg(windows)]
        let (stamp, content) = windows::known(&path)?;
        Some(Self {
            #[cfg(windows)]
            stamp,
            #[cfg(windows)]
            content,
            path,
        })
    }

    pub(crate) fn path(&self) -> &Path {
        &self.path
    }
}

/// Reads the helper ahead, on a worker, before a chat opens (`Helper::at`).
#[cfg(windows)]
pub(crate) fn read_helper_ahead() {
    if let Ok(path) = crate::mcp_launch::resolve_and_validate_sidecar() {
        let _ = crate::platform::canonicalize(path).ok().and_then(Helper::at);
    }
}

/// Plyloft's helper, started inside the terminal whose own process is `root`.
#[cfg(target_os = "macos")]
pub(crate) fn is_tiles(stream: &Stream, root: u32, helper: &Helper) -> bool {
    let Some(pid) = peer_pid(stream) else {
        return false;
    };
    if root <= 1 || !crate::pty::tile_pids_of(root).contains(&pid) {
        return false;
    }
    process_path(pid).as_deref() == Some(helper.path())
}

/// As above, and started by the very program whose version was checked, `cli`,
/// which npm's `node` became or started: `root` itself, or its own child. A
/// second one that something in this terminal started isn't the chat's.
#[cfg(target_os = "macos")]
pub(crate) fn is_tiles_from(stream: &Stream, root: u32, helper: &Helper, cli: &Path, behind: bool) -> bool {
    use super::compatibility::same_file;
    let is_cli = |pid: u32| process_path(pid).is_some_and(|image| same_file(&image, cli));
    let checked = || {
        let pid = peer_pid(stream)?;
        let by = parent_of(pid)?;
        let its = is_cli(by) && (by == root || behind && parent_of(by)? == root && !is_cli(root));
        // Still the same one: a number can pass to another process.
        Some(its && parent_of(pid)? == by && peer_pid(stream)? == pid && is_tiles(stream, root, helper))
    };
    checked() == Some(true)
}

#[cfg(target_os = "macos")]
fn parent_of(pid: u32) -> Option<u32> {
    // SAFETY: plain numbers, all of them valid as zero.
    let mut info: libc::proc_bsdinfo = unsafe { std::mem::zeroed() };
    let size = size_of_val(&info) as libc::c_int;
    // SAFETY: a struct of the size given, for the kind asked.
    let wrote = unsafe { libc::proc_pidinfo(pid as libc::c_int, libc::PROC_PIDTBSDINFO, 0, (&raw mut info).cast(), size) };
    (wrote == size && info.pbi_pid == pid).then_some(info.pbi_ppid)
}

#[cfg(target_os = "macos")]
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

/// As above. A client can make the pipe name another process (it says who
/// opened it, and that can be forged), so everything is asked of one handle,
/// and the pipe once more at the end.
#[cfg(windows)]
pub(crate) fn is_tiles(stream: &Stream, root: u32, helper: &Helper) -> bool {
    windows::proven(|| peer_pid(stream), root, helper, By::Anybody)
}

/// As above, and started by the very program whose version was checked,
/// `cli`: a launcher that answers for one version and starts another doesn't
/// pass, whatever it is called. `root` itself was checked as it started: it is
/// that program, or with `behind` the `node` that has to have started it.
#[cfg(windows)]
pub(crate) fn is_tiles_from(stream: &Stream, root: u32, helper: &Helper, cli: &Path, behind: bool) -> bool {
    let by = if behind { By::Behind(cli) } else { By::Program(cli) };
    windows::proven(|| peer_pid(stream), root, helper, by)
}

/// Who has to have started the helper.
#[cfg(windows)]
#[derive(Clone, Copy)]
enum By<'a> {
    Anybody,
    Process(u32),
    Program(&'a Path),
    /// That program, started by the terminal's own process.
    Behind(&'a Path),
}

/// As above, and started by the terminal's own process itself: Claude's hook.
/// A command that Claude's shell ran in the same terminal is not.
#[cfg(windows)]
pub(crate) fn is_started_by(stream: &Stream, root: u32, helper: &Helper) -> bool {
    windows::proven(|| peer_pid(stream), root, helper, By::Process(root))
}

#[cfg(windows)]
pub(crate) fn process_path(pid: u32) -> Option<PathBuf> {
    windows::Process::open(pid)?.image()
}

/// The terminal's own process is `pid`, and Windows holds it in the group its
/// children join. Without that group nobody could be let in later.
#[cfg(windows)]
pub(crate) fn has_group(pid: u32) -> bool {
    windows::Process::open(pid).is_some_and(|p| p.running() && p.in_group_of(pid))
}

#[cfg(windows)]
mod windows {
    use super::*;
    use crate::connect::compatibility::FileStamp;
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Wdk::System::Threading::{NtQueryInformationProcess, ProcessBasicInformation};
    use windows_sys::Win32::Foundation::{FILETIME, HANDLE, WAIT_TIMEOUT};
    use windows_sys::Win32::System::Threading::{
        GetProcessId, GetProcessTimes, OpenProcess, QueryFullProcessImageNameW, WaitForSingleObject,
        PROCESS_BASIC_INFORMATION, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
    };

    /// What the file is, read once for as long as it stays the same: a
    /// terminal opens on the window's own thread.
    pub(super) fn known(path: &Path) -> Option<(FileStamp, [u8; 32])> {
        static LAST: parking_lot::Mutex<Option<(PathBuf, FileStamp, [u8; 32])>> = parking_lot::Mutex::new(None);
        let stamp = FileStamp::of(path)?;
        if let Some((_, _, content)) = LAST.lock().as_ref().filter(|(at, was, _)| at == path && *was == stamp) {
            return Some((stamp, *content));
        }
        let content = content(path)?;
        if FileStamp::of(path)? == stamp {
            *LAST.lock() = Some((path.to_owned(), stamp.clone(), content));
        }
        Some((stamp, content))
    }

    /// SHA-256 of what is in a file, read a piece at a time.
    pub(super) fn content(path: &Path) -> Option<[u8; 32]> {
        use sha2::Digest;
        let mut hash = sha2::Sha256::new();
        std::io::copy(&mut std::fs::File::open(path).ok()?, &mut hash).ok()?;
        Some(hash.finalize().into())
    }

    impl Helper {
        /// Still the file the CLI was told of. One that was only touched is
        /// read again; any other difference is another file.
        fn unchanged(&self) -> Option<bool> {
            let now = FileStamp::of(&self.path)?;
            Some(now == self.stamp
                || now.only_touched(&self.stamp) && content(&self.path)? == self.content)
        }
    }

    /// Held open, so its number can't pass to another process meanwhile.
    pub(super) struct Process {
        handle: OwnedHandle,
        pid: u32,
    }

    impl Process {
        pub(super) fn open(pid: u32) -> Option<Self> {
            // 0 and 4 are Windows itself.
            if pid <= 4 {
                return None;
            }
            // SAFETY: a query-only handle, not inheritable, owned from here.
            let raw = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE, 0, pid) };
            // SAFETY: valid when not null.
            (!raw.is_null()).then(|| Self { handle: unsafe { OwnedHandle::from_raw_handle(raw as _) }, pid })
        }

        fn raw(&self) -> HANDLE {
            self.handle.as_raw_handle() as HANDLE
        }

        pub(super) fn running(&self) -> bool {
            // SAFETY: an open handle with SYNCHRONIZE; no wait.
            unsafe { WaitForSingleObject(self.raw(), 0) == WAIT_TIMEOUT && GetProcessId(self.raw()) == self.pid }
        }

        /// When it started, in Windows' own ticks.
        fn created(&self) -> Option<u64> {
            let mut times = [FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 }; 4];
            let [creation, exit, kernel, user] = &mut times;
            // SAFETY: an open handle and four places for its times.
            let ok = unsafe { GetProcessTimes(self.raw(), creation, exit, kernel, user) } != 0;
            let at = (u64::from(times[0].dwHighDateTime) << 32) | u64::from(times[0].dwLowDateTime);
            (ok && at > 0).then_some(at)
        }

        pub(super) fn image(&self) -> Option<PathBuf> {
            use std::os::windows::ffi::OsStringExt;
            let mut buffer = vec![0u16; 32 * 1024];
            let mut len = buffer.len() as u32;
            // SAFETY: the buffer holds `len` UTF-16 units; the handle is open.
            let ok = unsafe { QueryFullProcessImageNameW(self.raw(), PROCESS_NAME_WIN32, buffer.as_mut_ptr(), &mut len) };
            if ok == 0 {
                return None;
            }
            let path = PathBuf::from(std::ffi::OsString::from_wide(buffer.get(..len as usize)?));
            crate::platform::canonicalize(path).ok()
        }

        /// Who started it. The number alone could be a later process's: ask it
        /// only of one in the group of `root`, which `root` began.
        fn parent(&self) -> Option<u32> {
            let mut info = PROCESS_BASIC_INFORMATION::default();
            let len = size_of_val(&info) as u32;
            // SAFETY: an open handle and a struct of the size given.
            let status = unsafe {
                NtQueryInformationProcess(self.raw(), ProcessBasicInformation, (&raw mut info).cast(), len, std::ptr::null_mut())
            };
            (status >= 0).then_some(info.InheritedFromUniqueProcessId as u32)
        }

        pub(super) fn in_group_of(&self, root: u32) -> bool {
            crate::platform::tile_holds(root, self.handle.as_raw_handle())
        }
    }

    /// `peer` asks the pipe who is there; `by` is who must have started it.
    pub(super) fn proven(peer: impl Fn() -> Option<u32>, root: u32, helper: &Helper, by: By) -> bool {
        let checked = || {
            let pid = peer()?;
            let process = Process::open(pid)?;
            let created = process.created()?;
            // Never the CLI itself: the helper is what it starts.
            let its = pid != root && process.in_group_of(root) && process.image()? == helper.path
                && helper.unchanged()?
                && match by {
                    By::Anybody => true,
                    By::Process(pid) => process.parent() == Some(pid),
                    By::Program(cli) => {
                        // Still there and older, or the number is another's.
                        let by = process.parent()?;
                        let parent = Process::open(by)?;
                        // The terminal's own process was that program when it
                        // started (`matches_process`). Claude updates itself by
                        // renaming the file that runs, and has another path then.
                        parent.in_group_of(root) && parent.created()? <= created && (by == root || parent.image()? == cli)
                    }
                    By::Behind(cli) => {
                        let parent = Process::open(process.parent()?)?;
                        let began = parent.created()?;
                        // `node` itself, or a second Codex that something in
                        // this terminal started, isn't the one the chat runs.
                        parent.in_group_of(root) && began <= created && parent.image()? == cli
                            && parent.parent()? == root
                            && Process::open(root)?.created()? <= began
                    }
                };
            // Still the same process, still there, still the one the pipe names.
            let same = Process::open(pid)?.created()? == created && process.running() && peer()? == pid;
            // The terminal may have been closed during the checks.
            Some(its && same && process.in_group_of(root))
        };
        checked() == Some(true)
    }

    #[cfg(test)]
    mod checks;
}
