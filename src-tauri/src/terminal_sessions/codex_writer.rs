//! A fresh Codex terminal may restore an older conversation from its own
//! picker. A file's recent modification in a shared folder proves nothing.
//! Inspect only the direct Codex child of this PTY. Never scan other apps.
use std::mem::{size_of, size_of_val};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

// Darwin sys/proc_info.h. libc exposes vnode_info_path but not its enclosing
// vnode_fdinfowithpath. Refuse a different result size on a future system.
#[repr(C)]
struct VnodeFd {
    flags: u32,
    status: u32,
    offset: i64,
    kind: i32,
    guard: u32,
    vnode: libc::vnode_info_path,
}

fn direct_codex(pid: i32) -> bool {
    if pid <= 1 {
        return false;
    }
    // SAFETY: proc_bsdinfo contains only plain integer fields and arrays.
    let mut info: libc::proc_bsdinfo = unsafe { std::mem::zeroed() };
    let len = size_of_val(&info) as i32;
    // SAFETY: the OS writes at most len bytes into info.
    let n = unsafe {
        libc::proc_pidinfo(
            pid,
            libc::PROC_PIDTBSDINFO,
            0,
            std::ptr::addr_of_mut!(info).cast(),
            len,
        )
    };
    if n != len || info.pbi_ppid != std::process::id() || unsafe { libc::getsid(pid) } != pid {
        return false;
    }
    let mut path = [0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    // SAFETY: the buffer is writable for the supplied length.
    let n = unsafe { libc::proc_pidpath(pid, path.as_mut_ptr().cast(), path.len() as u32) };
    n > 0
        && Path::new(std::ffi::OsStr::from_bytes(&path[..n as usize]))
            .file_name()
            .is_some_and(|s| {
                s == "codex"
                    || s == "codex-aarch64-apple-darwin"
                    || s == "codex-x86_64-apple-darwin"
            })
}

fn writer(pid: i32, root: &Path) -> Option<PathBuf> {
    const PROX_FDTYPE_VNODE: u32 = 1;
    const PROC_PIDFDVNODEPATHINFO: i32 = 2;
    const FWRITE: u32 = 2;
    let root = root.canonicalize().ok()?;
    // A truncated enumeration could hide a second writer.
    let mut fds = vec![
        libc::proc_fdinfo {
            proc_fd: 0,
            proc_fdtype: 0
        };
        1024
    ];
    let capacity = size_of_val(fds.as_slice()) as i32;
    // SAFETY: the allocated slice covers the byte count passed to libproc.
    let n = unsafe {
        libc::proc_pidinfo(
            pid,
            libc::PROC_PIDLISTFDS,
            0,
            fds.as_mut_ptr().cast(),
            capacity,
        )
    };
    if n <= 0 || n >= capacity || n % libc::PROC_PIDLISTFD_SIZE != 0 {
        return None;
    }
    fds.truncate(n as usize / size_of::<libc::proc_fdinfo>());
    let mut unique = None;
    for fd in fds.iter().filter(|fd| fd.proc_fdtype == PROX_FDTYPE_VNODE) {
        // SAFETY: all fields are integer types or arrays of integers.
        let mut file: VnodeFd = unsafe { std::mem::zeroed() };
        let len = size_of_val(&file) as i32;
        // SAFETY: the kernel receives a writable VnodeFd of exactly len bytes.
        let got = unsafe {
            libc::proc_pidfdinfo(
                pid,
                fd.proc_fd,
                PROC_PIDFDVNODEPATHINFO,
                std::ptr::addr_of_mut!(file).cast(),
                len,
            )
        };
        if got != len {
            return None;
        }
        if file.flags & FWRITE == 0 {
            continue;
        }
        let bytes: Vec<u8> = file
            .vnode
            .vip_path
            .iter()
            .flatten()
            .take_while(|&&c| c != 0)
            .map(|&c| c as u8)
            .collect();
        let path = Path::new(std::ffi::OsStr::from_bytes(&bytes));
        if !path.starts_with(&root)
            || !path
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with("rollout-") && n.ends_with(".jsonl"))
        {
            continue;
        }
        let meta = path.symlink_metadata().ok()?;
        let stat = &file.vnode.vip_vi.vi_stat;
        if !meta.is_file()
            || meta.ino() != stat.vst_ino
            || meta.dev() as u32 != stat.vst_dev
            || path.canonicalize().ok()? != path
            || unique.is_some()
        {
            return None;
        }
        unique = Some(path.to_owned());
    }
    unique
}

/// None means unsupported launcher. Some(None) means we observed the native
/// process but could not prove an identity. Do not guess by file time then.
pub(super) fn probe(pid: u32, home: &Path, cwd: &Path) -> Option<Option<(String, i64)>> {
    let pid = i32::try_from(pid).ok()?;
    if !direct_codex(pid) {
        return None;
    }
    Some(writer(pid, &home.join("sessions")).and_then(|path| {
        let (id, started) = crate::codex_sessions::session_of(&path, cwd)?;
        let uuid = uuid::Uuid::parse_str(&id).ok()?;
        if uuid.to_string() != id
            || !path
                .file_name()?
                .to_str()?
                .ends_with(&format!("-{id}.jsonl"))
            || crate::intake::rollout_is_intake(&path)
            || !direct_codex(pid)
        {
            return None;
        }
        Some((id, started))
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_single_writable_rollout_is_evidence() {
        // The probe deliberately rejects a changing descriptor table. Isolate
        // this fixture from concurrent Rust tests opening and closing files.
        const CHILD: &str = "PLY_TEST_CODEX_WRITER_CHILD";
        if std::env::var_os(CHILD).is_none() {
            let status = crate::platform::new_command(std::env::current_exe().unwrap())
                .args(["--exact", "terminal_sessions::codex_writer::tests::only_a_single_writable_rollout_is_evidence"])
                .env(CHILD, "1")
                .status()
                .unwrap();
            assert!(status.success());
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("rollout-one.jsonl");
        let b = dir.path().join("rollout-two.jsonl");
        let pid = std::process::id() as i32;
        let first = std::fs::File::create(&a).unwrap();
        std::fs::write(&b, b"").unwrap();
        let _read = std::fs::File::open(&b).unwrap();
        assert_eq!(writer(pid, dir.path()), Some(a.canonicalize().unwrap()));
        let _second = std::fs::File::create(&b).unwrap();
        assert_eq!(writer(pid, dir.path()), None);
        drop(first);
        assert_eq!(writer(pid, dir.path()), Some(b.canonicalize().unwrap()));
        assert!(!direct_codex(pid));
    }
}
