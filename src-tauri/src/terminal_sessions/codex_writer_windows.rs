//! `codex_writer.rs` on Windows: which conversation the Codex of a terminal
//! holds open. Windows says which programs have a file open: asking reads
//! nothing of the file and needs no administrator (`named_by` then reads the
//! first line of the one that was found, as on a Mac). Not through the Restart
//! Manager, which answers the same but writes two events into the person's
//! Application log each time.
//!
//! It says only "open", never "for writing", and it is asked file by file, so
//! here only a file that is found is evidence. None found says nothing, and
//! the older ways decide, as before.
use std::path::{Path, PathBuf};

type Found = Option<Result<Option<PathBuf>, ()>>;

/// The one of `files` that `open` finds in use. `Some(Err)`: two, so it can't
/// be told. None: Windows couldn't be asked, or not in time.
///
/// Each answer takes milliseconds and there can be thousands of files: they
/// come newest first, and once it is `late` the rest aren't asked of. The
/// first `own`, begun since this Codex started, all have to be: what it began
/// itself is among them. The second answer says whether all were asked of: if
/// not, another one may be open too, reopened from before.
fn one_of(files: &[PathBuf], own: usize, late: impl Fn() -> bool, mut open: impl FnMut(&Path) -> Result<bool, ()>) -> (Found, bool) {
    let mut found = None;
    for (at, file) in files.iter().enumerate() {
        if late() {
            return (if at < own { None } else { found.map(|f| Ok(Some(f))) }, false);
        }
        match open(file) {
            Err(()) => return (None, false),
            Ok(true) if found.replace(file.clone()).is_some() => return (Some(Err(())), true),
            Ok(_) => {}
        }
    }
    (Some(Ok(found)), true)
}

/// What may be said of the conversation a terminal is in. That it is still in
/// its own takes having asked of all: one found before the time was over
/// may be the one it left, and then the older ways decide.
fn sure((found, whole): (Found, bool)) -> Found {
    found.filter(|f| *f != Ok(None) && (whole || f.is_err()))
}

/// `files` by when each conversation began, as its name says, and how many
/// did since `since` (unix ms).
fn newest_first(mut files: Vec<PathBuf>, since: i64) -> (Vec<PathBuf>, usize) {
    files.sort_unstable_by(|a, b| b.file_name().cmp(&a.file_name()));
    let before = |f: &&PathBuf| f.file_name().and_then(|n| n.to_str()).is_some_and(|n| crate::codex_sessions::started_before(n, since));
    let own = files.iter().take_while(|f| !before(f)).count();
    (files, own)
}

/// A process as the list has it: `name` is its program's file name.
#[derive(Clone, Debug)]
struct Listed {
    pid: u32,
    parent: u32,
    name: String,
}

/// The one Codex `root` is or started, through npm's launcher too. What that
/// Codex starts is its own. `born`: a number can be used again, so a child
/// older than who it names as its parent is no proof, and neither is an
/// unknown time. None, or two: it can't be told.
fn codex_of(root: u32, all: &[Listed], born: impl Fn(u32) -> Option<u64>) -> Option<(u32, u64)> {
    let mut found = None;
    let mut next = vec![(root, born(root)?)];
    let mut seen = std::collections::HashSet::new();
    while let Some((pid, at)) = next.pop() {
        if !seen.insert(pid) {
            continue;
        }
        if all.iter().any(|p| p.pid == pid && p.name.eq_ignore_ascii_case("codex.exe")) {
            if found.replace((pid, at)).is_some() {
                return None;
            }
            continue;
        }
        for child in all.iter().filter(|p| p.parent == pid && p.pid != pid) {
            let Some(its) = born(child.pid) else {
                // Gone since the list was made, or not this person's.
                if child.name.eq_ignore_ascii_case("codex.exe") {
                    return None;
                }
                continue;
            };
            if its >= at {
                next.push((child.pid, its));
            }
        }
    }
    found
}

#[cfg(windows)]
pub(super) use system::{held, probe};

#[cfg(windows)]
mod system {
    use super::{codex_of, newest_first, one_of, sure, Found, Listed};
    use std::collections::HashMap;
    use std::os::windows::fs::OpenOptionsExt;
    use std::os::windows::io::AsRawHandle;
    use std::path::{Path, PathBuf};
    use std::time::{Duration, Instant};
    use windows_sys::Wdk::Storage::FileSystem::{FileProcessIdsUsingFileInformation, NtQueryInformationFile};
    use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, INVALID_HANDLE_VALUE, STATUS_INFO_LENGTH_MISMATCH};
    use windows_sys::Win32::Storage::FileSystem::{FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::IO::IO_STATUS_BLOCK;
    use windows_sys::Win32::System::Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

    fn ticks(t: FILETIME) -> u64 {
        (u64::from(t.dwHighDateTime) << 32) | u64::from(t.dwLowDateTime)
    }

    pub(super) fn born(pid: u32) -> Option<u64> {
        // SAFETY: a query-only handle, closed below, and four places for its times.
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if h.is_null() {
                return None;
            }
            let mut t = [FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 }; 4];
            let [made, ended, kernel, user] = &mut t;
            let ok = GetProcessTimes(h, made, ended, kernel, user) != 0;
            CloseHandle(h);
            ok.then(|| ticks(t[0]))
        }
    }

    fn processes() -> Vec<Listed> {
        let mut all = Vec::new();
        // SAFETY: a snapshot walked and closed here, its entry with its size set.
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == INVALID_HANDLE_VALUE {
                return all;
            }
            let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            let mut more = Process32FirstW(snap, &mut e) != 0;
            while more {
                let end = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
                all.push(Listed { pid: e.th32ProcessID, parent: e.th32ParentProcessID, name: String::from_utf16_lossy(&e.szExeFile[..end]) });
                more = Process32NextW(snap, &mut e) != 0;
            }
            CloseHandle(snap);
        }
        all
    }

    /// Whether process `pid` has `file` open now. The file is opened for its
    /// attributes only, which stands in nobody's way.
    pub(super) fn in_use(file: &Path, pid: u32) -> Result<bool, ()> {
        let own = match std::fs::OpenOptions::new()
            .access_mode(FILE_READ_ATTRIBUTES)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE)
            .open(file)
        {
            // Gone since the list was made.
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
            own => own.map_err(|_| ())?,
        };
        // Their count, then a number for each, all as wide as a pointer.
        let mut list = vec![0usize; 32];
        loop {
            let mut status = IO_STATUS_BLOCK::default();
            // SAFETY: an open file, and room for as many bytes as said.
            let said = unsafe {
                NtQueryInformationFile(own.as_raw_handle(), &mut status, list.as_mut_ptr().cast(), std::mem::size_of_val(&list[..]) as u32, FileProcessIdsUsingFileInformation)
            };
            match said {
                0 => {
                    let count = list[0] as u32 as usize;
                    return Ok(list.get(1..=count).ok_or(())?.contains(&(pid as usize)));
                }
                STATUS_INFO_LENGTH_MISMATCH if list.len() < 4096 => list = vec![0; list.len() * 4],
                _ => return Err(()),
            }
        }
    }

    /// What one question may take, over all the conversations there are.
    const ASKING_MAX: Duration = Duration::from_millis(400);
    /// The names have the local time of the same clock, a moment apart.
    const SLACK_MS: i64 = 2_000;

    /// A process's start, in the time the names' ids have.
    fn unix_ms(ticks: u64) -> i64 {
        (ticks / 10_000) as i64 - 11_644_473_600_000
    }

    type Last = HashMap<(u32, u64), (PathBuf, Instant, Duration, (Found, bool))>;
    /// What was found last, by Codex process and folder. The chat on screen
    /// asks about once a second, and asking opens every conversation for its
    /// attributes: all are asked again after 3 s, or after twenty times what it
    /// took, 10 s at most, also where there was no answer: too late, or one file
    /// Windows couldn't be asked of. The one that was found is asked each time.
    static LAST: parking_lot::Mutex<Option<Last>> = parking_lot::Mutex::new(None);

    pub(super) fn open_by(pid: u32, at: u64, root: &Path) -> (Found, bool) {
        let last = LAST.lock().get_or_insert_default().get(&(pid, at)).cloned();
        if let Some((of, since, keep, found)) = last {
            let still = || found.0.as_ref().and_then(|f| f.as_ref().ok()?.as_ref()).is_none_or(|f| in_use(f, pid) == Ok(true));
            if of == root && since.elapsed() < keep && still() {
                return found;
            }
        }
        // Not under the lock: another terminal's question doesn't wait for it.
        let from = Instant::now();
        let (files, own) = newest_first(crate::codex_sessions::rollout_paths(root), unix_ms(at) - SLACK_MS);
        // The time is for asking: a slow disk's list takes none of it.
        let asking = Instant::now();
        let (found, whole) = one_of(&files, own, || asking.elapsed() > ASKING_MAX, |file| in_use(file, pid));
        let found = (found.map(|f| f.and_then(|f| f.map(|f| f.canonicalize().map_err(|_| ())).transpose())), whole);
        // The number may have become another process's meanwhile.
        if born(pid) != Some(at) {
            return (None, false);
        }
        let keep = (from.elapsed() * 20).clamp(Duration::from_secs(3), Duration::from_secs(10));
        let mut last = LAST.lock();
        let last = last.get_or_insert_default();
        last.retain(|(pid, at), _| born(*pid) == Some(*at));
        last.insert((pid, at), (root.to_owned(), Instant::now(), keep, found.clone()));
        found
    }

    /// As on a Mac, but None also when no file was found, or not all were
    /// asked of.
    pub(in crate::terminal_sessions) fn held(pid: u32, home: &Path) -> Option<Result<Option<PathBuf>, ()>> {
        let (codex, at) = codex_of(pid, &processes(), born)?;
        sure(open_by(codex, at, &home.join("sessions")))
    }

    /// As on a Mac: `Some(None)` is a Codex whose conversation can't be told,
    /// and none is guessed for it. The one found before the time was over is
    /// said: the row has no conversation yet, and the one it left is refused.
    pub(in crate::terminal_sessions) fn probe(pid: u32, home: &Path, cwd: &Path) -> Option<Option<(String, i64)>> {
        let (codex, at) = codex_of(pid, &processes(), born)?;
        let file = open_by(codex, at, &home.join("sessions")).0.filter(|found| *found != Ok(None))?.ok().flatten();
        Some(file.and_then(|f| crate::terminal_sessions::named_by(&f, cwd)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn files(n: usize) -> Vec<PathBuf> {
        (0..n).map(|i| Path::new("/s").join(format!("rollout-{i}.jsonl"))).collect()
    }

    #[test]
    fn one_file_in_use_is_found_among_many_and_two_are_never_one() {
        let all = files(1000);
        let find = |used: &[usize]| one_of(&all, 0, || false, |file| Ok(used.iter().any(|&u| file == all[u]))).0;
        for at in [0, 1, 499, 999] {
            assert_eq!(find(&[at]), Some(Ok(Some(all[at].clone()))));
        }
        assert_eq!(find(&[3, 4]), Some(Err(())));
        assert_eq!(find(&[0, 999]), Some(Err(())));
        assert_eq!(find(&[]), Some(Ok(None)));
        assert_eq!(one_of(&[], 0, || false, |_| Ok(true)), (Some(Ok(None)), true));
        // Windows can't say of one: nothing is known, also of the one found.
        assert_eq!(one_of(&all, 0, || false, |file| if file == all[7] { Err(()) } else { Ok(file == all[3]) }), (None, false));
    }

    #[test]
    fn among_thousands_only_as_many_as_there_is_time_for_are_asked_of() {
        let all = files(5000);
        // 2 ms each, 400 ms in all.
        let ask = |own: usize, used: &[usize]| {
            let asked = std::cell::Cell::new(0);
            let said = one_of(&all, own, || asked.get() >= 200, |file| {
                asked.set(asked.get() + 1);
                Ok(used.iter().any(|&u| file == all[u]))
            });
            (said, asked.get())
        };
        assert_eq!(ask(3, &[1]), ((Some(Ok(Some(all[1].clone()))), false), 200), "what it began itself");
        assert_eq!(ask(3, &[1, 150]), ((Some(Err(())), true), 151), "two are never one");
        assert_eq!(ask(3, &[4000]), ((None, false), 200), "one from long ago: not known, never \"none\"");
        // The one it left is found, the one it is in is past the time: a chat
        // isn't said to be still in its own.
        let (left, _) = ask(3, &[1, 4000]);
        assert_eq!(left.0, Some(Ok(Some(all[1].clone()))));
        assert_eq!(sure(left), None, "not known: the older ways look");
        assert_eq!(sure((Some(Ok(Some(all[1].clone()))), true)), Some(Ok(Some(all[1].clone()))));
        assert_eq!(sure(ask(3, &[1, 150]).0), Some(Err(())));
        assert_eq!(sure((Some(Ok(None)), true)), None);
        assert_eq!(ask(300, &[1]), ((None, false), 200), "not all of its own were asked of");
    }

    #[test]
    fn the_newest_come_first_with_how_many_began_since() {
        let of = |d: &str, t: &str| Path::new("/s/2027/01").join(d).join(format!("rollout-2027-01-{d}T{t}-x.jsonl"));
        let (a, b, c) = (of("01", "09-00-00"), of("03", "08-00-00"), of("03", "10-00-00"));
        // Noon of the 4th: a name without its id's time is trusted to a day.
        assert_eq!(newest_first(vec![b.clone(), a.clone(), c.clone()], 1_799_064_000_000), (vec![c, b, a], 2));
    }

    #[test]
    fn the_codex_of_a_terminal_is_the_one_it_started() {
        let p = |pid, parent, name: &str| Listed { pid, parent, name: name.into() };
        let born = |pid: u32| (pid != 66).then_some(u64::from(pid));
        let of = |root, all: &[Listed]| codex_of(root, all, born).map(|(pid, _)| pid);
        assert_eq!(of(10, &[p(10, 1, "codex.exe"), p(11, 10, "codex.exe")]), Some(10), "itself, not what it starts");
        assert_eq!(of(10, &[p(10, 1, "cmd.exe"), p(20, 10, "node.exe"), p(30, 20, "Codex.exe")]), Some(30), "npm's launcher");
        assert_eq!(of(10, &[p(10, 1, "cmd.exe"), p(20, 10, "codex.exe"), p(30, 10, "codex.exe")]), None, "two");
        assert_eq!(of(10, &[p(10, 1, "cmd.exe"), p(30, 2, "codex.exe")]), None, "another terminal's");
        assert_eq!(of(40, &[p(40, 1, "cmd.exe"), p(30, 40, "codex.exe")]), None, "older than its parent: a number used again");
        assert_eq!(of(10, &[p(10, 1, "cmd.exe"), p(66, 10, "codex.exe"), p(30, 10, "codex.exe")]), None, "one that can't be asked");
    }

    /// Another process, this test again, holds the files Windows is asked of.
    #[cfg(windows)]
    #[test]
    fn windows_says_which_file_another_process_has_open() {
        use std::io::{BufRead, Write};
        const HOLDS: &str = "PLY_TEST_HOLDS_ROLLOUTS";
        if let Some(files) = std::env::var_os(HOLDS) {
            let open: Vec<_> = std::env::split_paths(&files)
                .filter(|f| !f.as_os_str().is_empty()) // none is one empty name
                .map(|f| std::fs::OpenOptions::new().append(true).open(f).unwrap())
                .collect();
            println!("\nholding {}", open.len());
            std::io::stdout().flush().unwrap();
            // Until its input ends, or for a minute at most.
            std::thread::spawn(|| { std::thread::sleep(std::time::Duration::from_secs(60)); std::process::exit(1) });
            let _ = std::io::stdin().read_line(&mut String::new());
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let day = dir.path().join("2027").join("01").join("01");
        std::fs::create_dir_all(&day).unwrap();
        // The last five begun since; the others long ago, more than there is time for.
        let all: Vec<PathBuf> = (0..3000).map(|i| day.join(format!("rollout-20{}-01-01T00-00-00-{i:04}.jsonl", if i < 2995 { 20 } else { 99 }))).collect();
        all.iter().for_each(|f| std::fs::write(f, b"{}\n").unwrap());
        let ask = |held: &[&PathBuf]| {
            let mut child = crate::platform::new_command(std::env::current_exe().unwrap())
                .args(["--exact", "--nocapture", "terminal_sessions::codex_writer::tests::windows_says_which_file_another_process_has_open"])
                .env(HOLDS, std::env::join_paths(held).unwrap())
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::piped())
                .spawn()
                .unwrap();
            let mut lines = std::io::BufReader::new(child.stdout.take().unwrap()).lines();
            assert!(lines.any(|l| l.unwrap().starts_with("holding")));
            let at = system::born(child.id()).unwrap();
            let from = std::time::Instant::now();
            let found = system::open_by(child.id(), at, dir.path());
            println!("{} of {} files: {:?}", held.len(), all.len(), from.elapsed());
            assert!(from.elapsed() < std::time::Duration::from_secs(5), "asked of too many");
            assert_eq!(system::open_by(child.id(), at + 1, dir.path()).0, None, "another process with its number");
            println!("again: {:?}", { let from = std::time::Instant::now(); assert_eq!(system::open_by(child.id(), at, dir.path()), found); from.elapsed() });
            drop(child.stdin.take());
            child.wait().unwrap();
            // Closed: what was found a moment ago is no longer said.
            assert!(held.len() != 1 || system::open_by(child.id(), at, dir.path()) != found);
            found
        };
        let one = Some(Ok(Some(all[2997].canonicalize().unwrap())));
        assert_eq!(ask(&[&all[2997]]).0, one);
        assert_eq!(ask(&[&all[2995], &all[2999]]).0, Some(Err(())));
        // And one of the oldest: both, or only the new one without being sure.
        let both = ask(&[&all[2997], &all[0]]);
        assert!(both.0 == Some(Err(())) || both == (one, false), "{both:?}");
        // This process has one open too: it isn't that one's.
        let _mine = std::fs::OpenOptions::new().append(true).open(&all[2998]).unwrap();
        assert!(matches!(ask(&[]).0, None | Some(Ok(None))));
    }
}
