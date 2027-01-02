//! 1.193.0: a Codex conversation whose link is gone.
//!
//! Codex's index names each conversation's file by its path in the overlay the
//! session ran in, and for the conversations of today that path is the only
//! one it takes (`thread-store/src/local/thread_rollout_resolver.rs`, 0.180.0).
//! The overlay leaves a link to the member's home there
//! (`codex_home::leave_tombstone`). Before 1.193.0 a quit could end Plyloft
//! with that folder half removed, and the next start took the rest away with
//! no link: the conversation was all there, and its resume ended with "no
//! rollout found for thread id …" (walked on Windows, 3 quits of 5).
//!
//! So a resume looks its own conversation up in Codex's index and puts that
//! one link back. It only reads: the index for a path with that id, never a
//! conversation. And it only adds: a link to the member's own Codex home, at
//! a name of Plyloft's overlays folder where nothing stands.

use std::io::Read;
use std::path::{Path, PathBuf};

const CHUNK: usize = 1 << 20;
/// More than a path before the id, and what comes after it in the file's name.
const AROUND: usize = 4096;

/// The links put back for conversation `id`.
pub(crate) fn restore(id: &str, real_home: &Path, overlays_root: &Path) -> Vec<PathBuf> {
    let known = uuid::Uuid::parse_str(id).is_ok_and(|u| u.hyphenated().to_string() == id);
    if !known || !real_home.is_dir() || !overlays_root.is_dir() {
        return Vec::new();
    }
    // Codex records the folder's resolved path, which can be spelled otherwise
    // than ours (a link above it, a short Windows name, other capitals).
    let mut roots = vec![overlays_root.to_string_lossy().into_owned()];
    if let Ok(resolved) = overlays_root.canonicalize() {
        let resolved = resolved.to_string_lossy();
        roots.push(resolved.strip_prefix(r"\\?\").unwrap_or(&resolved).to_string());
    }
    let mut put_back = Vec::new();
    for index in indexes(real_home) {
        each_mention(&index, id.as_bytes(), |before, after| {
            let Some(path) = path_in(before, id, after) else { return };
            let Some((overlay, file)) = roots.iter().find_map(|root| place_of(&path, root, id)) else { return };
            if !conversation_is_there(real_home, &file) {
                return;
            }
            let at = overlays_root.join(overlay);
            // Whatever stands there stays as it is, a link to elsewhere too.
            if !at.symlink_metadata().is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) {
                return;
            }
            match crate::platform::link(real_home, &at) {
                Ok(()) => {
                    log::info!("codex: put back the link of a conversation at {}", at.display());
                    put_back.push(at);
                }
                Err(error) => log::warn!("codex: could not put back the link {}: {error}", at.display()),
            }
        });
    }
    put_back
}

/// Codex's `state_<n>.sqlite` and the journal beside each, where it keeps them.
fn indexes(real_home: &Path) -> Vec<PathBuf> {
    let set = std::env::var_os("CODEX_SQLITE_HOME").filter(|v| !v.is_empty()).map(PathBuf::from);
    let chosen = std::fs::read_to_string(real_home.join("config.toml"))
        .ok()
        .and_then(|text| toml::from_str::<toml::Table>(&text).ok())
        .and_then(|config| config.get("sqlite_home")?.as_str().map(|home| real_home.join(home)));
    let mut out: Vec<PathBuf> = Vec::new();
    for folder in [set, chosen, Some(real_home.to_path_buf())].into_iter().flatten() {
        for entry in std::fs::read_dir(&folder).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let index = name.starts_with("state_") && (name.ends_with(".sqlite") || name.ends_with(".sqlite-wal"));
            if index && entry.file_type().is_ok_and(|t| t.is_file()) && !out.contains(&entry.path()) {
                out.push(entry.path());
            }
        }
    }
    out
}

/// Every place where `id` stands in the file, with up to [`AROUND`] bytes
/// before and after it. Read in pieces: an index can be large.
fn each_mention(file: &Path, id: &[u8], mut found: impl FnMut(&[u8], &[u8])) {
    let Ok(mut file) = std::fs::File::open(file) else { return };
    let finder = memchr::memmem::Finder::new(id);
    let mut held: Vec<u8> = Vec::new();
    // Mentions that start before this were told with the piece before.
    let mut told = 0;
    loop {
        let read = match file.by_ref().take(CHUNK as u64).read_to_end(&mut held) {
            Ok(read) => read,
            Err(_) => return,
        };
        let last = read == 0;
        // One near the end waits for what follows it.
        let until = if last { held.len() } else { held.len().saturating_sub(AROUND).max(told) };
        for at in finder.find_iter(&held).filter(|at| (told..until).contains(at)) {
            let end = at + id.len();
            found(&held[at.saturating_sub(AROUND)..at], &held[end..held.len().min(end + AROUND)]);
        }
        if last {
            return;
        }
        let from = until.saturating_sub(AROUND);
        told = until - from;
        held.drain(..from);
    }
}

/// The path that `id` is part of: what is printable around it, up to the end
/// of a conversation's file name.
fn path_in(before: &[u8], id: &str, after: &[u8]) -> Option<String> {
    let end = memchr::memmem::find(after, b".jsonl")?;
    let tail = &after[..end];
    if !tail.iter().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')) {
        return None;
    }
    let start = before.iter().rposition(|b| *b < 0x20).map_or(0, |i| i + 1);
    // The bytes of the row before the path can be anything: only the end counts.
    let head = String::from_utf8_lossy(&before[start..]);
    Some(format!("{head}{id}{}.jsonl", std::str::from_utf8(tail).ok()?))
}

/// The overlay and the file under `sessions` that the path names, if it is one
/// of this overlays folder and nothing else.
fn place_of(path: &str, root: &str, id: &str) -> Option<(String, PathBuf)> {
    let rest = &path[path.rfind(root)? + root.len()..];
    let mut parts = rest.split(['/', '\\']);
    if parts.next() != Some("") {
        return None;
    }
    let overlay = parts.next().filter(|name| uuid::Uuid::parse_str(name).is_ok_and(|u| u.hyphenated().to_string() == *name))?;
    if parts.next() != Some("sessions") {
        return None;
    }
    let parts: Vec<&str> = parts.collect();
    let (file, days) = parts.split_last()?;
    let dated = days.len() == 3 && days.iter().all(|d| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit()));
    if !dated || !file.starts_with("rollout-") || !file.contains(id) {
        return None;
    }
    Some((overlay.to_string(), days.iter().chain([file]).collect()))
}

/// The conversation's own file, or the packed one Codex makes of an old one.
fn conversation_is_there(real_home: &Path, file: &Path) -> bool {
    let plain = real_home.join("sessions").join(file);
    let mut packed = plain.clone().into_os_string();
    packed.push(".zst");
    [plain, PathBuf::from(packed)].iter().any(|f| f.symlink_metadata().is_ok_and(|m| m.is_file()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    const ID: &str = "019b7e0a-5c1d-7a10-8f00-0123456789ab";
    const OTHER: &str = "019b7e0a-5c1d-7a10-8f00-0123456789ac";
    const OVERLAY: &str = "f7fb0f9f-1111-4222-8333-444455556666";

    struct Kit {
        home: TempDir,
        root: TempDir,
    }
    fn file(id: &str) -> String {
        format!("rollout-2027-01-02T15-40-00-{id}.jsonl")
    }
    impl Kit {
        fn new() -> Self {
            let kit = Self { home: TempDir::new().unwrap(), root: TempDir::new().unwrap() };
            kit.says(ID);
            kit
        }
        fn says(&self, id: &str) {
            let day = self.home.path().join("sessions/2027/01/02");
            std::fs::create_dir_all(&day).unwrap();
            std::fs::write(day.join(file(id)), "the conversation").unwrap();
        }
        fn path(&self, overlay: &str, id: &str) -> String {
            let day = self.root.path().join(overlay).join("sessions").join("2027").join("01").join("02");
            day.join(file(id)).to_string_lossy().into_owned()
        }
        /// A row of Codex's table as SQLite lays it out: no separators between
        /// its columns.
        fn index(&self, name: &str, before: usize, paths: &[String]) {
            let mut bytes = vec![0u8; before];
            for path in paths {
                bytes.extend_from_slice(&[0x81, 0x1f, 0x05]);
                bytes.extend_from_slice(format!("{ID}{path}cliC:\\work a title with {ID} in it").as_bytes());
                bytes.extend_from_slice(&[0; 40]);
            }
            std::fs::write(self.home.path().join(name), bytes).unwrap();
        }
        fn restore(&self, id: &str) -> Vec<PathBuf> {
            restore(id, self.home.path(), self.root.path())
        }
        fn names(&self) -> Vec<String> {
            let entries = std::fs::read_dir(self.root.path()).unwrap().flatten();
            let mut names: Vec<String> = entries.map(|e| e.file_name().to_string_lossy().into_owned()).collect();
            names.sort();
            names
        }
    }

    #[test]
    fn a_lost_link_is_put_back_for_the_conversation_that_is_resumed_and_no_other() {
        let kit = Kit::new();
        kit.says(OTHER);
        let other = "aaaaaaaa-1111-4222-8333-444455556666";
        kit.index("state_5.sqlite", 100, &[kit.path(OVERLAY, ID), kit.path(other, OTHER)]);
        let before = std::fs::read(kit.home.path().join("state_5.sqlite")).unwrap();
        assert!(!Path::new(&kit.path(OVERLAY, ID)).exists());
        assert_eq!(kit.restore(ID), [kit.root.path().join(OVERLAY)]);
        assert_eq!(std::fs::read_to_string(kit.path(OVERLAY, ID)).unwrap(), "the conversation");
        assert_eq!(kit.names(), [OVERLAY], "nobody else's");
        assert_eq!(std::fs::read(kit.home.path().join("state_5.sqlite")).unwrap(), before);
        assert!(kit.restore(ID).is_empty(), "once");
    }

    #[test]
    fn it_is_found_wherever_it_stands_in_the_index() {
        // Across every place where two pieces of the file meet, and in the journal.
        for before in [0, CHUNK - AROUND - 200, CHUNK - AROUND, CHUNK - 300, CHUNK - 100, CHUNK - 3, CHUNK, 2 * CHUNK - 150] {
            for name in ["state_5.sqlite", "state_6.sqlite-wal"] {
                let kit = Kit::new();
                kit.index(name, before, &[kit.path(OVERLAY, ID)]);
                assert_eq!(kit.restore(ID).len(), 1, "{name} {before}");
            }
        }
        // Where the member's own setting keeps it.
        let kit = Kit::new();
        std::fs::write(kit.home.path().join("config.toml"), "sqlite_home = \"db\"\n").unwrap();
        kit.index("state_5.sqlite", 0, &[kit.path(OVERLAY, ID)]);
        std::fs::create_dir(kit.home.path().join("db")).unwrap();
        std::fs::rename(kit.home.path().join("state_5.sqlite"), kit.home.path().join("db/state_5.sqlite")).unwrap();
        assert_eq!(kit.restore(ID).len(), 1);
    }

    #[test]
    fn what_stands_there_is_never_touched() {
        let kit = Kit::new();
        kit.index("state_5.sqlite", 0, &[kit.path(OVERLAY, ID)]);
        let at = kit.root.path().join(OVERLAY);
        // An overlay, or what is left of one.
        std::fs::create_dir(&at).unwrap();
        std::fs::write(at.join("kept"), "kept").unwrap();
        assert!(kit.restore(ID).is_empty());
        assert_eq!(std::fs::read_to_string(at.join("kept")).unwrap(), "kept");
        std::fs::remove_dir_all(&at).unwrap();
        // A link, also one that leads nowhere.
        let gone = kit.root.path().join("gone");
        std::fs::create_dir(&gone).unwrap();
        crate::platform::link(&gone, &at).unwrap();
        std::fs::remove_dir(&gone).unwrap();
        assert!(kit.restore(ID).is_empty());
        assert!(at.symlink_metadata().unwrap().file_type().is_symlink() && !at.exists());
    }

    #[test]
    fn nothing_is_made_from_a_path_that_isnt_exactly_one_of_ours() {
        let sep = std::path::MAIN_SEPARATOR;
        let kit = Kit::new();
        let good = kit.path(OVERLAY, ID);
        let root = kit.root.path().to_string_lossy().into_owned();
        for path in [
            good.replace(OVERLAY, ".."),
            good.replace(OVERLAY, "elsewhere"),
            good.replace(OVERLAY, &format!("{OVERLAY}{sep}..")),
            good.replace(&format!("{sep}sessions{sep}"), &format!("{sep}archived_sessions{sep}")),
            good.replace(&format!("2027{sep}01"), &format!("2027{sep}..")),
            good.replace("rollout-", "note-"),
            good.replace(&root, &format!("{root}-other")),
            good.replace(&root, &format!("{sep}another{sep}root")),
            // Its file isn't in the member's home.
            good.replace("15-40-00", "15-40-01"),
            good.replace(".jsonl", ".txt"),
        ] {
            assert_ne!(path, good);
            kit.index("state_5.sqlite", 0, std::slice::from_ref(&path));
            assert!(kit.restore(ID).is_empty(), "{path}");
            assert!(kit.names().is_empty(), "{path}");
        }
        kit.index("state_5.sqlite", 0, &[good]);
        for id in ["", "resume", "..", "019b7e0a", &ID.to_uppercase(), OTHER] {
            assert!(kit.restore(id).is_empty(), "{id}");
        }
        // The same words in a file that is no index of Codex.
        std::fs::rename(kit.home.path().join("state_5.sqlite"), kit.home.path().join("history.jsonl")).unwrap();
        assert!(kit.restore(ID).is_empty());
    }

    #[test]
    fn the_resolved_path_of_the_overlays_folder_is_ours_too() {
        let kit = Kit::new();
        kit.index("state_5.sqlite", 0, &[kit.path(OVERLAY, ID)]);
        let other = TempDir::new().unwrap();
        let through = other.path().join("config");
        crate::platform::link(&kit.root.path().canonicalize().unwrap(), &through).unwrap();
        let resolved = kit.path(OVERLAY, ID).replace(
            &*kit.root.path().to_string_lossy(),
            kit.root.path().canonicalize().unwrap().to_string_lossy().trim_start_matches(r"\\?\"),
        );
        kit.index("state_5.sqlite", 0, &[resolved]);
        assert_eq!(restore(ID, kit.home.path(), &through), [through.join(OVERLAY)]);
        assert!(Path::new(&kit.path(OVERLAY, ID)).is_file());
    }

    #[cfg(unix)]
    #[test]
    fn a_link_in_place_of_the_conversation_is_no_conversation() {
        let kit = Kit::new();
        let own = kit.home.path().join("sessions/2027/01/02").join(file(ID));
        let elsewhere = kit.home.path().join("elsewhere.txt");
        std::fs::rename(&own, &elsewhere).unwrap();
        std::os::unix::fs::symlink(&elsewhere, &own).unwrap();
        kit.index("state_5.sqlite", 0, &[kit.path(OVERLAY, ID)]);
        assert!(kit.restore(ID).is_empty());
    }
}
