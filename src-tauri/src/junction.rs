//! A directory junction: Windows' link to a folder that needs no privilege.
//! Made by the system call `mklink /J` itself makes, without starting
//! `cmd.exe`: a Codex chat's own folder links a dozen of them while the
//! window waits, and each program started for one costs 16 ms or more.

/// The most Windows takes (MAXIMUM_REPARSE_DATA_BUFFER_SIZE).
const LARGEST: usize = 16 * 1024;
const MOUNT_POINT: u32 = 0xA000_0003;

/// What the system is told: the folder in its own form, then as it is shown.
/// `None` for a folder a junction can't lead to (on another computer, not
/// whole, or too long).
fn data(target: &str) -> Option<Vec<u8>> {
    let shown = target.strip_prefix(r"\\?\").unwrap_or(target);
    let drive = matches!(shown.as_bytes(), [letter, b':', b'\\', ..] if letter.is_ascii_alphabetic());
    if !drive && !shown.starts_with("Volume{") {
        return None;
    }
    let units = |text: &str| text.encode_utf16().collect::<Vec<u16>>();
    let (real, shown) = (units(&format!(r"\??\{shown}")), units(if drive { shown } else { target }));
    if real.contains(&0) {
        return None;
    }
    let (real_len, shown_len) = (real.len() * 2, shown.len() * 2);
    // Four numbers, then the two names, each with its closing zero.
    let len = 8 + real_len + 2 + shown_len + 2;
    if 8 + len > LARGEST {
        return None;
    }
    let mut out = MOUNT_POINT.to_le_bytes().to_vec();
    for number in [len, 0, 0, real_len, real_len + 2, shown_len] {
        out.extend((number as u16).to_le_bytes());
    }
    for unit in real.into_iter().chain([0]).chain(shown).chain([0]) {
        out.extend(unit.to_le_bytes());
    }
    Some(out)
}

/// The same folder, written with `\\?\` or without: what is read back has it
/// where a path is too long to do without.
#[cfg(any(windows, test))]
fn same(read: &std::path::Path, target: &std::path::Path) -> bool {
    let plain = |path: &std::path::Path| path.to_str().map(|p| std::path::PathBuf::from(p.strip_prefix(r"\\?\").unwrap_or(p)));
    plain(read).is_some_and(|read| plain(target) == Some(read))
}

/// A junction at `link` to the absolute `target`. Nothing is left at `link`
/// when it can't be made, or doesn't lead to that folder; one already there
/// stays. The folder needn't be one that may be listed.
#[cfg(windows)]
pub(crate) fn make(target: &std::path::Path, link: &std::path::Path) -> std::io::Result<()> {
    use std::io::{Error, ErrorKind};
    let data = target
        .to_str()
        .and_then(data)
        .ok_or_else(|| Error::new(ErrorKind::InvalidInput, "a junction can't lead to this folder"))?;
    std::fs::create_dir(link)?;
    let made = set(link, &data).and_then(|()| {
        if std::fs::metadata(link)?.is_dir() && same(&std::fs::read_link(link)?, target) {
            Ok(())
        } else {
            Err(Error::other("the junction doesn't lead to its folder"))
        }
    });
    if made.is_err() {
        // The link or the empty folder alone, never what it leads to.
        let _ = std::fs::remove_dir(link);
    }
    made
}

#[cfg(windows)]
fn set(link: &std::path::Path, data: &[u8]) -> std::io::Result<()> {
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    use windows_sys::Win32::Storage::FileSystem::{FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT};
    use windows_sys::Win32::System::{Ioctl::FSCTL_SET_REPARSE_POINT, IO::DeviceIoControl};
    let folder = std::fs::OpenOptions::new()
        .write(true)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .open(link)?;
    let mut returned = 0;
    // SAFETY: an open folder, and a buffer of the length given; no answer is
    // asked for and the call doesn't outlive either.
    let ok = unsafe {
        DeviceIoControl(
            folder.as_raw_handle() as _,
            FSCTL_SET_REPARSE_POINT,
            data.as_ptr().cast(),
            data.len() as u32,
            std::ptr::null_mut(),
            0,
            &mut returned,
            std::ptr::null_mut(),
        )
    };
    if ok == 0 { Err(std::io::Error::last_os_error()) } else { Ok(()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_system_is_told_the_folder_in_both_forms() {
        let told = data(r"C:\a b").unwrap();
        let number = |at: usize| u16::from_le_bytes([told[at], told[at + 1]]) as usize;
        assert_eq!(told[..4], MOUNT_POINT.to_le_bytes());
        assert_eq!(number(4), told.len() - 8);
        let name = |at: usize, len: usize| {
            let units: Vec<u16> = told[16 + at..16 + at + len].chunks(2).map(|u| u16::from_le_bytes([u[0], u[1]])).collect();
            String::from_utf16(&units).unwrap()
        };
        assert_eq!(name(number(8), number(10)), r"\??\C:\a b");
        assert_eq!(name(number(12), number(14)), r"C:\a b");
        assert_eq!(told[told.len() - 2..], [0, 0]);
        assert_eq!(data(r"\\?\C:\a b"), Some(told));
    }

    #[test]
    fn a_folder_it_cant_lead_to_is_refused() {
        for no in [r"\\server\share\x", r"\\?\UNC\server\share\x", "relative", r"C:relative", "/a", ""] {
            assert_eq!(data(no), None, "{no}");
        }
        assert_eq!(data(&format!(r"C:\{}", "x".repeat(9000))), None);
    }

    #[test]
    fn what_is_read_back_is_compared_whatever_its_form() {
        let same = |a: &str, b: &str| super::same(a.as_ref(), b.as_ref());
        assert!(same(r"\\?\C:\a b", r"C:\a b"));
        assert!(same(r"C:\a b", r"\\?\C:\a b"));
        assert!(same(r"\\?\Volume{1}\x", r"\\?\Volume{1}\x"));
        assert!(!same(r"\\?\C:\a", r"C:\b"));
    }

    /// One may enter it and not list it; and a path past 260 characters.
    #[cfg(windows)]
    #[test]
    fn a_folder_that_cant_be_listed_and_a_long_one_are_linked() {
        let dir = tempfile::tempdir().unwrap();
        let root = crate::platform::canonicalize(dir.path()).unwrap();
        let closed = root.join("closed");
        std::fs::create_dir(&closed).unwrap();
        std::fs::write(closed.join("f"), "x").unwrap();
        let icacls = |args: &[&str]| {
            let done = crate::platform::new_command("icacls").arg(&closed).args(args).output().unwrap();
            assert!(done.status.success());
        };
        icacls(&["/deny", "*S-1-1-0:(RD)"]);
        let listed = std::fs::read_dir(&closed).is_ok();
        let made = make(&closed, &root.join("to closed"));
        icacls(&["/remove:d", "*S-1-1-0"]);
        assert!(!listed, "the folder can be listed: nothing is proved");
        made.unwrap();
        assert_eq!(std::fs::read_to_string(root.join("to closed").join("f")).unwrap(), "x");

        let long = root.join("l".repeat(150)).join("m".repeat(150));
        std::fs::create_dir_all(&long).unwrap();
        make(&long, &root.join("to long")).unwrap();
        assert!(std::fs::metadata(root.join("to long")).unwrap().is_dir());
    }

    /// `mklink` had to refuse a `%`, which `cmd` would expand.
    #[cfg(windows)]
    #[test]
    fn a_folder_with_any_name_is_linked_and_let_go_alone() {
        let dir = tempfile::tempdir().unwrap();
        let root = crate::platform::canonicalize(dir.path()).unwrap();
        for name in ["100% & più", "%PATH%", "plain"] {
            let (target, link) = (root.join(name), root.join(format!("to {name}")));
            std::fs::create_dir(&target).unwrap();
            std::fs::write(target.join("f"), "x").unwrap();
            make(&target, &link).unwrap();
            assert_eq!(std::fs::read_to_string(link.join("f")).unwrap(), "x");
            assert_eq!(crate::platform::read_link(&link).unwrap(), target);
            assert!(make(&target, &link).is_err(), "one already there stays");
            assert!(link.join("f").exists());
            crate::platform::remove_link(&link).unwrap();
            assert!(target.join("f").exists());
        }
        let nowhere = root.join("to nowhere");
        assert!(make(&root.join("missing"), &nowhere).is_err());
        assert!(std::fs::symlink_metadata(&nowhere).is_err(), "nothing is left behind");
    }

    /// What one costs, against `mklink`: `--ignored --nocapture`.
    #[cfg(windows)]
    #[test]
    #[ignore]
    fn what_fourteen_cost() {
        let dir = tempfile::tempdir().unwrap();
        let root = crate::platform::canonicalize(dir.path()).unwrap();
        let target = root.join("t");
        std::fs::create_dir(&target).unwrap();
        let began = std::time::Instant::now();
        for n in 0..14 {
            make(&target, &root.join(format!("a{n}"))).unwrap();
        }
        println!("COST 14 by the system: {:?}", began.elapsed());
        let began = std::time::Instant::now();
        for n in 0..14 {
            let made = crate::platform::new_command(r"C:\Windows\System32\cmd.exe")
                .args(["/D", "/C", "mklink", "/J"])
                .arg(root.join(format!("b{n}")))
                .arg(&target)
                .output()
                .unwrap();
            assert!(made.status.success());
        }
        println!("COST 14 by mklink: {:?}", began.elapsed());
    }
}
