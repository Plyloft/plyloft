//! What the system says of the processes that run now, for `process_load.rs`:
//! parents, processor time, memory and short names. No child process. A path
//! is read only where a program's file name is its version, and only the
//! program's folder name is kept, to know a helper macOS runs for Plyloft's
//! window, and to name the app a program outside Plyloft belongs to, of which
//! only that name is kept. Arguments are looked at only of a session's `node`
//! or Python that is computing, for which known tool it runs
//! (`process_doing.rs`), only while the person has the figures open, and wiped
//! at once like an environment.
//!
//! An environment is looked at only for Plyloft's own mark (`session_mark.rs`),
//! and only of this user's programs left with the system, with what is under
//! one that hides its own. Where macOS says what started in Plyloft, of those
//! alone. Where it can't (Plyloft was opened from a terminal), the person's
//! other programs are looked at too: once if they were there first, and again
//! only while one that came later hides its own (`process_load::Strays::sort`).

use crate::process_load::Doing;
use crate::session_mark::Told;

/// One line of the list of every process.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Listed {
    pub pid: u32,
    pub ppid: u32,
    /// Its process group; 0 where there is none (Windows).
    pub group: u32,
    /// Runs as this user.
    pub mine: bool,
}

/// Times in nanoseconds of processor time since it started.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Usage {
    /// When it started, on whatever clock the system keeps: with the pid it
    /// tells a process from a later one given the same number.
    pub born: u64,
    pub own: u64,
    /// Of the children that ended and that it, or the system for it, waited
    /// for, with their own (macOS; 0 on Windows).
    pub reaped: u64,
    /// Bytes that would be free again without it, as near as the system says:
    /// not what it shares, and what macOS compressed at its size now.
    pub memory: u64,
}

/// Numbers the system gives once and never again, so they need no other proof
/// (macOS).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Origin {
    pub id: u64,
    /// The one that started it, also when that one ended and `ppid` says 1.
    /// But [`THE_SYSTEM`] once it starts another program after that.
    pub parent: u64,
}

/// `Origin::parent` of what the system started, and of `(command &)`: it
/// proves nothing.
pub const THE_SYSTEM: u64 = 1;

/// Where a program that no session has belongs.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Place {
    App(String),
    /// Apple's, for iPhone and iPad. The system starts it, so nothing says
    /// which session asked.
    Simulator,
    /// The part of Spotlight that runs as this user.
    SearchIndex,
}

pub trait Processes {
    /// Every process; empty when the system wouldn't say.
    fn list(&mut self) -> Vec<Listed>;
    /// `None` when it ended or belongs to somebody else.
    fn usage(&self, pid: u32) -> Option<Usage>;
    /// The terminal session it is in; 0 when unknown.
    fn session(&self, pid: u32) -> u32;
    fn name(&self, pid: u32) -> Option<String>;
    /// Windows, `root`'s Job Object: every process in it, and the processor
    /// time of all it ever held, the ended ones included.
    fn job(&self, root: u32) -> Option<(Vec<u32>, u64)>;
    fn origin(&self, _pid: u32) -> Option<Origin> {
        None
    }
    /// Whether the system holds Plyloft answerable for it: Plyloft, or what
    /// it started, started it. `None` when the system doesn't say.
    fn ours(&self, _pid: u32) -> Option<bool> {
        None
    }
    /// One of the system's own services, which no command starts. With
    /// `ours`, it works for Plyloft's window.
    fn service(&self, _pid: u32) -> bool {
        false
    }
    /// Plyloft's own mark in its environment, and nothing else of it (macOS).
    fn mark(&self, _pid: u32) -> Told {
        Told::Unmarked
    }
    /// What a program of a language runs, when it is a tool Plyloft knows
    /// (macOS). `None` too when the arguments can't be read.
    fn runs(&self, _pid: u32) -> Option<Doing> {
        None
    }
    /// `None`: the system's own, or not known.
    fn place(&self, _pid: u32) -> Option<Place> {
        None
    }
}

/// A process's footprint counts what macOS compressed, or moved to disk, as
/// large as it was: of one that waits it can be many times the memory it
/// holds, and of a few together more than the computer has. What isn't
/// resident is taken at `squeezed`, how small such memory is now across the
/// computer.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn held(footprint: u64, resident: u64, squeezed: f64) -> u64 {
    let away = footprint.saturating_sub(resident);
    footprint - away + (away as f64 * squeezed.clamp(0.0, 1.0)) as u64
}

/// `/Applications/Shop.app/Contents/…/Helper.app/…` → `Shop`.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn app_in(path: &str) -> Option<String> {
    if path.contains("/System/Library/") {
        return None;
    }
    path.split('/').find_map(|part| part.strip_suffix(".app")).and_then(tidy)
}

/// The `len` places from `at`, or as many as `room` still has: Windows takes
/// the length from the file it reads, and some files give it in bytes.
#[cfg_attr(not(windows), allow(dead_code))]
fn within(room: &[u16], at: *const u16, len: usize) -> Option<&[u16]> {
    let bytes = (at as usize).checked_sub(room.as_ptr() as usize)?;
    let rest = room.get(bytes / 2..).filter(|rest| bytes % 2 == 0 && !rest.is_empty())?;
    Some(&rest[..len.min(rest.len())])
}

/// WebView2, that many apps show their pages with: its own name says nothing
/// of whose they are.
#[cfg_attr(not(windows), allow(dead_code))]
fn is_web_view(name: &str) -> bool {
    tidy(name).is_some_and(|name| name.eq_ignore_ascii_case("msedgewebview2"))
}

/// The one that isn't a web view, from `pid` up; `None` when it ended.
#[cfg_attr(not(windows), allow(dead_code))]
fn host_of(pid: u32, is_web: impl Fn(u32) -> bool, parent: impl Fn(u32) -> Option<u32>) -> Option<u32> {
    std::iter::successors(Some(pid), |pid| parent(*pid)).take(8).find(|pid| !is_web(*pid))
}

/// From its own path and that of the app the system holds answerable for it.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn place_of(own: &str, answerable: Option<&str>) -> Option<Place> {
    if own.contains("/CoreSimulator/") || own.contains("/CoreSimulator.framework/") || own.contains("/Simulator.app/") {
        return Some(Place::Simulator);
    }
    if own.starts_with("/System/Library/") && own.rsplit('/').next().is_some_and(|name| name.starts_with("mdworker")) {
        return Some(Place::SearchIndex);
    }
    if let Some(app) = answerable.and_then(app_in).or_else(|| app_in(own)) {
        return Some(Place::App(app));
    }
    let systems = ["/System/", "/usr/libexec/", "/usr/sbin/", "/usr/bin/", "/bin/", "/sbin/", "/Library/Apple/"];
    if own.is_empty() || systems.iter().any(|folder| own.starts_with(folder)) {
        return None;
    }
    tidy(own.rsplit('/').next()?).map(Place::App)
}

/// A program's short name as people know it: no `.exe`, nothing invisible.
fn tidy(name: &str) -> Option<String> {
    let name: String = name.chars().filter(|c| !c.is_control()).take(40).collect();
    let name = name.trim();
    let cut = name.len().checked_sub(4).filter(|&at| name.is_char_boundary(at) && name[at..].eq_ignore_ascii_case(".exe"));
    let name = cut.map_or(name, |at| &name[..at]);
    (!name.is_empty()).then(|| name.to_string())
}

/// `2.1.358`: Claude Code's program file is called as its version.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn is_version(name: &str) -> bool {
    name.starts_with(|c: char| c.is_ascii_digit()) && name.chars().all(|c| c.is_ascii_digit() || c == '.')
}

/// `…/claude/versions/2.1.358` → `claude`.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn named_by_folder(path: &str) -> Option<String> {
    let folder = path.rsplit('/').skip(1).find(|part| !part.is_empty() && *part != "versions" && !is_version(part))?;
    tidy(folder)
}

/// `/System/…/com.apple.WebKit.WebContent.xpc/Contents/MacOS/…`. By its place,
/// not its name: only macOS puts anything under `/System`, and only the system
/// starts what is in an `.xpc`. Only the web view's own: macOS also starts
/// services for a session's tools (a virtual machine, the Metal compiler).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn is_service(path: &str) -> bool {
    path.starts_with("/System/")
        && path.contains(".xpc/Contents/MacOS/")
        && ["/com.apple.WebKit.", "/com.apple.SafariPlatformSupport."].iter().any(|own| path.contains(own))
}

#[cfg(target_os = "macos")]
mod os {
    use super::{held, is_service, is_version, named_by_folder, place_of, tidy, Doing, Listed, Origin, Place, Processes, Told, Usage};
    use std::cell::RefCell;
    use std::mem::{size_of, MaybeUninit};

    /// The two reads Apple doesn't document, kept together. Each can go with
    /// any macOS: what they would say is then not known, and no answer is
    /// ever built on their absence.
    mod undocumented {
        use super::{size_of, MaybeUninit, Origin};
        use std::sync::OnceLock;

        /// `struct proc_uniqidentifierinfo` (xnu, `proc_info_private.h`).
        #[repr(C)]
        #[derive(Clone, Copy)]
        struct UniqueId {
            uuid: [u8; 16],
            id: u64,
            parent: u64,
            reserved: [u64; 3],
        }
        const PROC_PIDUNIQIDENTIFIERINFO: i32 = 17;

        pub fn origin(pid: u32) -> Option<Origin> {
            let mut info = MaybeUninit::<UniqueId>::zeroed();
            let size = size_of::<UniqueId>() as i32;
            // SAFETY: writes at most `size` bytes.
            let wrote = unsafe { libc::proc_pidinfo(pid as i32, PROC_PIDUNIQIDENTIFIERINFO, 0, info.as_mut_ptr().cast(), size) };
            // SAFETY: plain integers, zeroed before the call.
            let info = unsafe { info.assume_init() };
            (wrote == size && info.id != 0).then_some(Origin { id: info.id, parent: info.parent })
        }

        /// The app the system holds answerable for `pid` (whose name a
        /// permission request would show). It passes from parent to child
        /// and outlives the parent. `libsystem` has it, no header does.
        pub fn responsible(pid: u32) -> Option<u32> {
            type Asks = unsafe extern "C" fn(libc::pid_t) -> libc::pid_t;
            static ASKS: OnceLock<Option<Asks>> = OnceLock::new();
            let asks = (*ASKS.get_or_init(|| {
                // SAFETY: looks a name up among the libraries already loaded.
                let found = unsafe { libc::dlsym(libc::RTLD_DEFAULT, c"responsibility_get_pid_responsible_for_pid".as_ptr()) };
                // SAFETY: when there, it takes a pid and answers one.
                (!found.is_null()).then(|| unsafe { std::mem::transmute::<*mut libc::c_void, Asks>(found) })
            }))?;
            // SAFETY: reads only; -1 when it can't say.
            u32::try_from(unsafe { asks(pid as i32) }).ok().filter(|pid| *pid > 0)
        }
    }

    /// `struct proc_bsdshortinfo` (`sys/proc_info.h`): the one read that also
    /// answers for processes of other users, as `sudo`'s.
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct ShortInfo {
        pid: u32,
        ppid: u32,
        pgid: u32,
        status: u32,
        comm: [u8; 16],
        flags: u32,
        uid: u32,
        ids: [u32; 5],
        reserved: u32,
    }
    const PROC_PIDT_SHORTBSDINFO: i32 = 13;

    pub struct System {
        uid: u32,
        /// Ticks to nanoseconds.
        scale: (u64, u64),
        /// The app to be answerable: Plyloft, when the system says it is so
        /// for itself. Started from a terminal the terminal is, with all it
        /// ever started, and that says nothing.
        app: Option<u32>,
        /// [`squeezed`] at the last list.
        squeezed: f64,
        /// Where an environment is put for as long as its mark is looked for;
        /// zeros at any other time.
        room: RefCell<Vec<u8>>,
    }

    impl System {
        /// For a test, whose app is whatever runs it.
        #[cfg(test)]
        pub fn of_the_app_that_runs_this() -> Self {
            Self { app: undocumented::responsible(std::process::id()), ..Self::new() }
        }

        #[allow(deprecated)] // `mach2` for one call isn't worth it.
        pub fn new() -> Self {
            let mut base = libc::mach_timebase_info { numer: 0, denom: 0 };
            // SAFETY: fills the struct; getuid only reads.
            let uid = unsafe {
                libc::mach_timebase_info(&mut base);
                libc::getuid()
            };
            let me = std::process::id();
            let app = undocumented::responsible(me).filter(|app| *app == me);
            Self { uid, scale: (u64::from(base.numer.max(1)), u64::from(base.denom.max(1))), app, squeezed: squeezed(), room: RefCell::default() }
        }

        fn ns(&self, ticks: u64) -> u64 {
            (u128::from(ticks) * u128::from(self.scale.0) / u128::from(self.scale.1)) as u64
        }
    }

    fn text(read: impl Fn(*mut libc::c_void, u32) -> i32, room: usize) -> Option<String> {
        let mut buf = vec![0u8; room];
        let got = read(buf.as_mut_ptr().cast(), room as u32);
        (got > 0).then(|| String::from_utf8_lossy(&buf[..(got as usize).min(room)]).into_owned())
    }

    fn path_of(pid: u32) -> Option<String> {
        // SAFETY: writes at most `size` bytes into the buffer.
        text(|buf, size| unsafe { libc::proc_pidpath(pid as i32, buf, size) }, 4096)
    }

    /// The memory the compressor holds, of what is in it or on disk; 1 when
    /// the system won't say.
    fn squeezed() -> f64 {
        extern "C" {
            fn mach_port_deallocate(task: libc::mach_port_t, name: libc::mach_port_t) -> libc::kern_return_t;
        }
        let mut stats = MaybeUninit::<libc::vm_statistics64>::zeroed();
        let mut count = libc::HOST_VM_INFO64_COUNT;
        // SAFETY: `count` is the size of `stats` in integers, as the call
        // expects, and the host's send right is given back.
        #[allow(deprecated)]
        let stats = unsafe {
            let host = libc::mach_host_self();
            let rc = libc::host_statistics64(host, libc::HOST_VM_INFO64, stats.as_mut_ptr().cast(), &mut count);
            mach_port_deallocate(libc::mach_task_self(), host);
            if rc != libc::KERN_SUCCESS {
                return 1.0;
            }
            stats.assume_init()
        };
        let was = stats.total_uncompressed_pages_in_compressor;
        if was == 0 { 1.0 } else { stats.compressor_page_count as f64 / was as f64 }
    }

    impl Processes for System {
        fn list(&mut self) -> Vec<Listed> {
            self.squeezed = squeezed();
            // SAFETY: a null buffer asks for the count only.
            let count = unsafe { libc::proc_listallpids(std::ptr::null_mut(), 0) };
            if count <= 0 {
                return Vec::new();
            }
            let mut pids = vec![0 as libc::pid_t; count as usize + 256];
            // SAFETY: the buffer holds that many bytes.
            let got = unsafe { libc::proc_listallpids(pids.as_mut_ptr().cast(), (pids.len() * size_of::<libc::pid_t>()) as i32) };
            pids.truncate(got.max(0) as usize);
            pids.into_iter()
                .filter(|pid| *pid > 0)
                .filter_map(|pid| {
                    let mut info = MaybeUninit::<ShortInfo>::zeroed();
                    let size = size_of::<ShortInfo>() as i32;
                    // SAFETY: writes at most `size` bytes. The 1 asks for
                    // ended processes nobody waited for yet too.
                    let wrote = unsafe { libc::proc_pidinfo(pid, PROC_PIDT_SHORTBSDINFO, 1, info.as_mut_ptr().cast(), size) };
                    // SAFETY: plain integers, zeroed before the call.
                    let info = unsafe { info.assume_init() };
                    (wrote == size).then(|| Listed { pid: info.pid, ppid: info.ppid, group: info.pgid, mine: info.uid == self.uid })
                })
                .collect()
        }

        fn usage(&self, pid: u32) -> Option<Usage> {
            let mut usage = MaybeUninit::<libc::rusage_info_v2>::zeroed();
            // SAFETY: RUSAGE_INFO_V2 fills a rusage_info_v2.
            let info = unsafe {
                if libc::proc_pid_rusage(pid as i32, libc::RUSAGE_INFO_V2, usage.as_mut_ptr().cast()) != 0 {
                    return None;
                }
                usage.assume_init()
            };
            Some(Usage {
                born: info.ri_proc_start_abstime,
                own: self.ns(info.ri_user_time.saturating_add(info.ri_system_time)),
                reaped: self.ns(info.ri_child_user_time.saturating_add(info.ri_child_system_time)),
                memory: held(info.ri_phys_footprint, info.ri_resident_size, self.squeezed),
            })
        }

        fn session(&self, pid: u32) -> u32 {
            // SAFETY: only reads the process table.
            unsafe { libc::getsid(pid as i32) }.max(0) as u32
        }

        fn name(&self, pid: u32) -> Option<String> {
            // SAFETY: writes at most `size` bytes into the buffer.
            let name = text(|buf, size| unsafe { libc::proc_name(pid as i32, buf, size) }, 64)?;
            if !is_version(&name) {
                return tidy(&name);
            }
            path_of(pid).and_then(|path| named_by_folder(&path)).or_else(|| tidy(&name))
        }

        fn job(&self, _root: u32) -> Option<(Vec<u32>, u64)> {
            None
        }

        fn origin(&self, pid: u32) -> Option<Origin> {
            undocumented::origin(pid)
        }

        fn ours(&self, pid: u32) -> Option<bool> {
            Some(undocumented::responsible(pid)? == self.app?)
        }

        fn service(&self, pid: u32) -> bool {
            path_of(pid).is_some_and(|path| is_service(&path))
        }

        fn mark(&self, pid: u32) -> Told {
            self.with_arguments(pid, crate::session_mark::read_in).unwrap_or(Told::Hidden)
        }

        fn runs(&self, pid: u32) -> Option<Doing> {
            self.with_arguments(pid, |answer| crate::process_load::run_by(crate::session_mark::arguments_in(answer)))?
        }

        fn place(&self, pid: u32) -> Option<Place> {
            let own = path_of(pid)?;
            let answerable = undocumented::responsible(pid).filter(|app| *app != pid).and_then(path_of);
            place_of(&own, answerable.as_deref())
        }
    }

    impl System {
        /// Hands over what `KERN_PROCARGS2` answers, arguments and
        /// environment, and wipes it. Only what `read` makes of it leaves.
        fn with_arguments<T: 'static>(&self, pid: u32, read: impl FnOnce(&[u8]) -> T) -> Option<T> {
            let mut room = self.room.borrow_mut();
            if room.is_empty() {
                // As long as arguments and environment can be together.
                // SAFETY: only reads a limit.
                let most = unsafe { libc::sysconf(libc::_SC_ARG_MAX) };
                room.resize(usize::try_from(most).unwrap_or(0).clamp(256 * 1024, 4 * 1024 * 1024), 0);
            }
            let mut of = [libc::CTL_KERN, libc::KERN_PROCARGS2, pid as libc::c_int];
            let mut len = room.len();
            // SAFETY: three numbers, and a buffer with room for `len` bytes.
            let rc = unsafe { libc::sysctl(of.as_mut_ptr(), 3, room.as_mut_ptr().cast(), &mut len, std::ptr::null_mut(), 0) };
            let len = len.min(room.len());
            let told = (rc == 0).then(|| read(&room[..len]));
            wipe(&mut room[..len]);
            told
        }
    }

    /// In a way the compiler can't leave out.
    fn wipe(bytes: &mut [u8]) {
        for byte in bytes {
            // SAFETY: a byte of the slice.
            unsafe { std::ptr::write_volatile(byte, 0) };
        }
    }

    #[cfg(test)]
    impl System {
        pub fn holds_nothing(&self) -> bool {
            self.room.borrow().iter().all(|byte| *byte == 0)
        }
    }

    /// Processor time of the calling thread.
    pub fn thread_ns() -> u64 {
        let mut ts = libc::timespec { tv_sec: 0, tv_nsec: 0 };
        // SAFETY: `ts` is a valid timespec to fill.
        unsafe { libc::clock_gettime(libc::CLOCK_THREAD_CPUTIME_ID, &mut ts) };
        ts.tv_sec as u64 * 1_000_000_000 + ts.tv_nsec as u64
    }

    pub fn own_groups() -> Vec<u32> {
        // SAFETY: both only read this process.
        unsafe { vec![0, 1, libc::getpgrp() as u32, libc::getsid(0).max(0) as u32] }
    }

    pub fn physical_cores() -> Option<usize> {
        let mut value = 0i32;
        let mut len = size_of::<i32>();
        // SAFETY: `value` has room for the `len` bytes of an int.
        let rc = unsafe {
            libc::sysctlbyname(c"hw.physicalcpu".as_ptr(), (&mut value as *mut i32).cast(), &mut len, std::ptr::null_mut(), 0)
        };
        (rc == 0 && value > 0).then_some(value as usize)
    }
}

#[cfg(windows)]
mod os {
    use super::{host_of, is_web_view, tidy, within, Listed, Place, Processes, Usage};
    use std::cell::RefCell;
    use std::collections::HashMap;
    use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, HANDLE, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::Security::{EqualSid, GetTokenInformation, TokenUser, PSID, TOKEN_QUERY, TOKEN_USER};
    use windows_sys::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    use windows_sys::Win32::System::SystemInformation::{
        GetLogicalProcessorInformation, RelationProcessorCore, SYSTEM_LOGICAL_PROCESSOR_INFORMATION,
    };
    use windows_sys::Win32::System::Threading::{
        GetCurrentProcess, GetCurrentThread, GetProcessTimes, GetThreadTimes, OpenProcess, OpenProcessToken, QueryFullProcessImageNameW,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };

    struct Open(HANDLE);
    impl Drop for Open {
        fn drop(&mut self) {
            // SAFETY: owned, open, closed once.
            unsafe { CloseHandle(self.0) };
        }
    }

    fn ticks(t: FILETIME) -> u64 {
        (u64::from(t.dwHighDateTime) << 32) | u64::from(t.dwLowDateTime)
    }

    /// `TOKEN_USER` with the identifier it points into, aligned for it.
    struct User(Vec<u64>);

    impl User {
        /// Whose `process` is; `None` when Windows won't say.
        fn of(process: HANDLE) -> Option<Self> {
            let mut token: HANDLE = std::ptr::null_mut();
            // SAFETY: an open process, and a place for the token's handle,
            // closed by `Open`. The first question asks for the size only.
            unsafe {
                if OpenProcessToken(process, TOKEN_QUERY, &mut token) == 0 {
                    return None;
                }
                let token = Open(token);
                let mut size = 0u32;
                GetTokenInformation(token.0, TokenUser, std::ptr::null_mut(), 0, &mut size);
                if (size as usize) < std::mem::size_of::<TOKEN_USER>() {
                    return None;
                }
                let mut room = vec![0u64; (size as usize).div_ceil(8)];
                (GetTokenInformation(token.0, TokenUser, room.as_mut_ptr().cast(), size, &mut size) != 0).then_some(Self(room))
            }
        }

        fn sid(&self) -> PSID {
            // SAFETY: filled as a TOKEN_USER by `of`; the identifier it
            // points to is in the same allocation, which moves with `self`
            // without changing place.
            unsafe { (*self.0.as_ptr().cast::<TOKEN_USER>()).User.Sid }
        }

        fn is(&self, other: &Self) -> bool {
            // SAFETY: two valid identifiers.
            unsafe { EqualSid(self.sid(), other.sid()) != 0 }
        }
    }

    pub struct System {
        names: HashMap<u32, String>,
        parents: HashMap<u32, u32>,
        me: Option<User>,
        /// Names read from program files, by path, so each is read once.
        described: RefCell<HashMap<String, Option<String>>>,
    }

    impl System {
        pub fn new() -> Self {
            // SAFETY: this process's own handle, which needs no closing.
            let me = User::of(unsafe { GetCurrentProcess() });
            Self { names: HashMap::new(), parents: HashMap::new(), me, described: RefCell::default() }
        }

        /// One that is still there and older: numbers are given again.
        fn parent(&self, pid: u32) -> Option<u32> {
            let parent = *self.parents.get(&pid)?;
            (self.usage(parent)?.born <= self.usage(pid)?.born).then_some(parent)
        }

        fn is_web(&self, pid: u32) -> bool {
            self.names.get(&pid).is_some_and(|name| is_web_view(name))
        }
    }

    /// "Google Chrome": the description in the program's own file, which is
    /// what Task Manager shows.
    fn description(path: &str) -> Option<String> {
        let wide = |text: &str| text.encode_utf16().chain([0]).collect::<Vec<u16>>();
        let file = wide(path);
        // SAFETY: a path that ends in a zero, and `room`, which has the bytes
        // the second call is told of; it stays as it is after that.
        let room = unsafe {
            let size = GetFileVersionInfoSizeW(file.as_ptr(), std::ptr::null_mut());
            if size == 0 {
                return None;
            }
            // 32 bits each: the system expects it aligned.
            let mut room = vec![0u32; (size as usize).div_ceil(4)];
            if GetFileVersionInfoW(file.as_ptr(), 0, size, room.as_mut_ptr().cast()) == 0 {
                return None;
            }
            room
        };
        // SAFETY: the same allocation, in halves.
        let halves = unsafe { std::slice::from_raw_parts(room.as_ptr().cast::<u16>(), room.len() * 2) };
        let value = |of: &str| {
            let mut at = std::ptr::null_mut();
            let mut len = 0u32;
            // SAFETY: what GetFileVersionInfoW filled, a name that ends in a
            // zero, and two places to fill. Nothing is read through `at`.
            let found = unsafe { VerQueryValueW(room.as_ptr().cast(), wide(of).as_ptr(), &mut at, &mut len) } != 0;
            found.then(|| within(halves, at.cast_const().cast(), len as usize)).flatten()
        };
        // The language the file is written in.
        let &[language, page, ..] = value("\\VarFileInfo\\Translation")? else { return None };
        let text = value(&format!("\\StringFileInfo\\{language:04x}{page:04x}\\FileDescription"))?;
        tidy(&String::from_utf16_lossy(text.split(|c| *c == 0).next()?))
    }

    impl Processes for System {
        fn list(&mut self) -> Vec<Listed> {
            self.names.clear();
            self.parents.clear();
            let mut all = Vec::new();
            // SAFETY: a snapshot handle, closed by `Open`.
            let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
            if snapshot == INVALID_HANDLE_VALUE || snapshot.is_null() {
                return all;
            }
            let snapshot = Open(snapshot);
            let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            // SAFETY: an open snapshot and an entry with its size set.
            let mut more = unsafe { Process32FirstW(snapshot.0, &mut entry) } != 0;
            while more {
                let len = entry.szExeFile.iter().position(|c| *c == 0).unwrap_or(entry.szExeFile.len());
                self.names.insert(entry.th32ProcessID, String::from_utf16_lossy(&entry.szExeFile[..len]));
                self.parents.insert(entry.th32ProcessID, entry.th32ParentProcessID);
                all.push(Listed { pid: entry.th32ProcessID, ppid: entry.th32ParentProcessID, group: 0, mine: true });
                // SAFETY: as above.
                more = unsafe { Process32NextW(snapshot.0, &mut entry) } != 0;
            }
            all
        }

        fn usage(&self, pid: u32) -> Option<Usage> {
            // SAFETY: plain-data structs sized as the calls require, and a
            // handle closed by `Open`.
            unsafe {
                let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
                if process.is_null() {
                    return None;
                }
                let process = Open(process);
                let [mut born, mut ended, mut kernel, mut user] = [FILETIME::default(); 4];
                if GetProcessTimes(process.0, &mut born, &mut ended, &mut kernel, &mut user) == 0 {
                    return None;
                }
                let mut memory: PROCESS_MEMORY_COUNTERS = std::mem::zeroed();
                memory.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
                let read = K32GetProcessMemoryInfo(process.0, &mut memory, memory.cb) != 0;
                Some(Usage {
                    born: ticks(born),
                    own: ticks(kernel).saturating_add(ticks(user)).saturating_mul(100),
                    reaped: 0,
                    // The commit is private but may never have been touched;
                    // the working set is in memory but partly shared.
                    memory: if read { memory.WorkingSetSize.min(memory.PagefileUsage) as u64 } else { 0 },
                })
            }
        }

        fn session(&self, _pid: u32) -> u32 {
            0
        }

        fn name(&self, pid: u32) -> Option<String> {
            tidy(self.names.get(&pid)?)
        }

        /// By what its file says it is; what is in Windows' own folder is
        /// Windows'. Only this person's: run as an administrator, Plyloft
        /// could name the services and what other people run too.
        fn place(&self, pid: u32) -> Option<Place> {
            let pid = host_of(pid, |pid| self.is_web(pid), |pid| self.parent(pid)).unwrap_or(pid);
            let mut path = [0u16; 1024];
            let mut len = path.len() as u32;
            // SAFETY: a handle closed by `Open`, and a buffer of `len` places.
            unsafe {
                let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
                if process.is_null() {
                    return None;
                }
                let process = Open(process);
                if !User::of(process.0).zip(self.me.as_ref()).is_some_and(|(whose, me)| whose.is(me)) {
                    return None;
                }
                if QueryFullProcessImageNameW(process.0, 0, path.as_mut_ptr(), &mut len) == 0 {
                    return None;
                }
            }
            let path = String::from_utf16_lossy(&path[..(len as usize).min(path.len())]);
            let folder = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into()).to_lowercase();
            if path.to_lowercase().strip_prefix(&folder).is_some_and(|rest| rest.starts_with('\\')) {
                return None;
            }
            let said = self.described.borrow_mut().entry(path).or_insert_with_key(|path| description(path)).clone();
            said.or_else(|| self.name(pid)).map(Place::App)
        }

        fn job(&self, root: u32) -> Option<(Vec<u32>, u64)> {
            crate::platform::group_load(root as crate::platform::Pgid)
        }
    }

    /// Processor time of the calling thread.
    pub fn thread_ns() -> u64 {
        let [mut born, mut ended, mut kernel, mut user] = [FILETIME::default(); 4];
        // SAFETY: the calling thread's own handle and four places to fill.
        let ok = unsafe { GetThreadTimes(GetCurrentThread(), &mut born, &mut ended, &mut kernel, &mut user) } != 0;
        if ok { (ticks(kernel) + ticks(user)) * 100 } else { 0 }
    }

    pub fn own_groups() -> Vec<u32> {
        vec![0]
    }

    pub fn physical_cores() -> Option<usize> {
        let size = std::mem::size_of::<SYSTEM_LOGICAL_PROCESSOR_INFORMATION>();
        let mut bytes = 0u32;
        // SAFETY: a null buffer asks for the size; the second call fills at
        // most the bytes it is told of.
        unsafe {
            GetLogicalProcessorInformation(std::ptr::null_mut(), &mut bytes);
            let mut all: Vec<SYSTEM_LOGICAL_PROCESSOR_INFORMATION> = vec![std::mem::zeroed(); bytes as usize / size + 1];
            let mut room = (all.len() * size) as u32;
            if GetLogicalProcessorInformation(all.as_mut_ptr(), &mut room) == 0 {
                return None;
            }
            all.truncate(room as usize / size);
            let cores = all.iter().filter(|entry| entry.Relationship == RelationProcessorCore).count();
            (cores > 0).then_some(cores)
        }
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
mod os {
    use super::{Listed, Processes, Usage};
    pub struct System;
    impl System {
        pub fn new() -> Self {
            Self
        }
    }
    impl Processes for System {
        fn list(&mut self) -> Vec<Listed> {
            Vec::new()
        }
        fn usage(&self, _pid: u32) -> Option<Usage> {
            None
        }
        fn session(&self, _pid: u32) -> u32 {
            0
        }
        fn name(&self, _pid: u32) -> Option<String> {
            None
        }
        fn job(&self, _root: u32) -> Option<(Vec<u32>, u64)> {
            None
        }
    }
    pub fn thread_ns() -> u64 {
        0
    }
    pub fn own_groups() -> Vec<u32> {
        vec![0, 1]
    }
    pub fn physical_cores() -> Option<usize> {
        None
    }
}

pub use os::{own_groups, thread_ns, System};

/// (cores, places the system runs work in): they differ where a core runs two
/// at a time.
pub fn cores() -> (usize, usize) {
    let logical = std::thread::available_parallelism().map_or(1, usize::from);
    (os::physical_cores().unwrap_or(logical).min(logical).max(1), logical)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_short_and_say_the_program() {
        assert_eq!(tidy("Python").as_deref(), Some("Python"));
        assert_eq!(tidy("node.EXE").as_deref(), Some("node"));
        assert_eq!(tidy(" a\u{1b}b\n").as_deref(), Some("ab"));
        assert_eq!(tidy(".exe"), None);
        assert_eq!(tidy("naïve€").as_deref(), Some("naïve€"));
        assert!(is_version("2.1.358") && !is_version("7zip") && !is_version("."));
        let webkit = "Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.GPU.xpc/Contents/MacOS/com.apple.WebKit.GPU";
        assert!(is_service(&format!("/System/{webkit}")) && is_service(&format!("/System/Cryptexes/OS/System/{webkit}")));
        assert!(!is_service(&format!("/Users/someone/{webkit}")) && !is_service("/usr/bin/yes") && !is_service("com.apple.WebKit.GPU"));
        assert!(is_service("/System/Library/PrivateFrameworks/SafariPlatformSupport.framework/Versions/A/XPCServices/com.apple.SafariPlatformSupport.Helper.xpc/Contents/MacOS/com.apple.SafariPlatformSupport.Helper"));
        // Started for a session's tools, not for the window.
        for other in ["Virtualization.framework/Versions/A/XPCServices/com.apple.Virtualization.VirtualMachine", "Metal.framework/Versions/A/XPCServices/MTLCompilerService"] {
            assert!(!is_service(&format!("/System/Library/Frameworks/{other}.xpc/Contents/MacOS/x")), "{other}");
        }
        assert_eq!(named_by_folder("/Users/someone/.local/share/claude/versions/2.1.358").as_deref(), Some("claude"));
    }

    #[test]
    fn memory_is_what_would_be_free_again() {
        const GB: u64 = 1 << 30;
        assert_eq!(held(3 * GB, 4 * GB, 0.25), 3 * GB, "what it shares isn't its own");
        assert_eq!(held(14 * GB, 2 * GB, 0.25), 5 * GB);
        assert_eq!(held(14 * GB, 2 * GB, 1.0), 14 * GB);
        assert_eq!(held(14 * GB, 2 * GB, f64::NAN), 2 * GB);
    }

    #[test]
    fn a_program_outside_is_named_by_its_app() {
        let app = |name: &str| Some(Place::App(name.into()));
        let chrome = "/Applications/Google Chrome.app/Contents/Frameworks/X.framework/Helpers/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper";
        assert_eq!(place_of(chrome, None), app("Google Chrome"));
        let web = "/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent";
        let safari = "/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app/Contents/MacOS/Safari";
        assert_eq!(place_of(web, Some(safari)), app("Safari"));
        assert_eq!(place_of(web, None), None, "macOS's own");
        assert_eq!(place_of("/System/Library/CoreServices/Finder.app/Contents/MacOS/Finder", None), None);
        let index = "/System/Library/Frameworks/CoreServices.framework/Versions/A/Frameworks/Metadata.framework/Versions/A/Support/mdworker_shared";
        assert_eq!(place_of(index, None), Some(Place::SearchIndex));
        assert_eq!(place_of("/opt/homebrew/bin/node", None), app("node"));
        assert_eq!(place_of("/bin/zsh", Some("/Applications/iTerm.app/Contents/MacOS/iTerm2")), app("iTerm"));
        for part in [
            "/Library/Developer/PrivateFrameworks/CoreSimulator.framework/Versions/A/Resources/x/SimRenderServer",
            "/Library/Developer/CoreSimulator/Volumes/iOS_23/x/sbin/launchd_sim",
            "/Applications/Xcode.app/Contents/Developer/Applications/Simulator.app/Contents/MacOS/Simulator",
        ] {
            assert_eq!(place_of(part, None), Some(Place::Simulator), "{part}");
        }
        assert_eq!(place_of("", None), None);
    }

    #[test]
    fn a_length_from_a_file_ends_with_what_was_read() {
        let room: Vec<u16> = "Shop\0".encode_utf16().collect();
        let at = |bytes: usize| room.as_ptr().cast::<u8>().wrapping_add(bytes).cast::<u16>();
        assert_eq!(within(&room, at(0), 4), Some(&room[..4]));
        for too_long in [6, 10, usize::MAX] {
            assert_eq!(within(&room, at(0), too_long), Some(&room[..]));
        }
        assert_eq!(within(&room, at(4), usize::MAX), Some(&room[2..]));
        assert_eq!(within(&room, at(0), 0), Some(&[][..]));
        for outside in [at(10), at(12), at(1), std::ptr::null(), at(0).wrapping_sub(1)] {
            assert_eq!(within(&room, outside, 2), None);
        }
    }

    #[test]
    fn a_web_view_is_its_apps() {
        // 4 → 3 → 2 (web views) → 1, an app; 7's app has ended.
        let web = |pid| pid != 1;
        let parent = |pid| (pid <= 4).then(|| pid - 1);
        assert_eq!(host_of(4, web, parent), Some(1));
        assert_eq!(host_of(1, web, parent), Some(1));
        assert_eq!(host_of(7, web, parent), None);
        assert_eq!(host_of(9, |_| true, Some), None, "one that is its own parent");
        assert!(is_web_view("msedgewebview2.exe") && !is_web_view("msedge.exe"));
    }

    #[cfg(windows)]
    #[test]
    fn this_program_is_the_persons_own() {
        let mut system = System::new();
        system.list();
        assert!(matches!(system.place(std::process::id()), Some(Place::App(_))));
    }

    #[cfg(any(target_os = "macos", windows))]
    #[test]
    fn this_process_is_listed_and_measured() {
        let mut system = System::new();
        let me = std::process::id();
        let all = system.list();
        assert!(all.iter().any(|p| p.pid == me && p.mine && p.ppid != 0), "{} listed", all.len());
        let before = system.usage(me).expect("itself");
        assert!(before.born > 0 && before.memory > 1024 * 1024, "{before:?}");
        let end = std::time::Instant::now() + std::time::Duration::from_millis(200);
        while std::time::Instant::now() < end {
            std::hint::black_box(0);
        }
        let after = system.usage(me).expect("itself");
        assert_eq!(after.born, before.born);
        assert!(after.own - before.own > 50_000_000, "nanoseconds: {before:?} {after:?}");
        assert!(system.name(me).is_some_and(|name| !name.contains(['/', '\\'])));
        assert_eq!(system.usage(u32::MAX - 7), None);
        let (cores, logical) = cores();
        assert!(cores >= 1 && cores <= logical);
        assert!(thread_ns() > 0);
    }
}
