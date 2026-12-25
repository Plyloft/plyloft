//! 1.186.0: Plyloft's messages to a Builder that no session has taken yet.
//!
//! A message waits in the window for the session's empty prompt
//! (`BuilderRuntime.pending`). A quit or a crash lost it without a word. The
//! window mirrors what waits here, and drops a message once it went in or
//! the person let go of it. At the next launch the card and the Inbox say it
//! wasn't sent; it goes only on the person's press.
//!
//! Not here: the checks' result and a review's findings (the card records
//! those), and Compare and Connect, which stay in memory. The texts are never
//! logged, and on a Mac only the person's own account can read the file.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

const FILE: &str = "held_messages.json";
/// The longest message kept, and all of them together, in bytes. One that
/// doesn't fit still waits for its session; the person is told it wouldn't
/// survive a quit. A text is never cut.
const MAX_TEXT: usize = 256 * 1024;
const MAX_ALL: usize = 4 * 1024 * 1024;
/// One file at a time: two saves never cross.
static WRITING: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

/// One message, as the window holds it.
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct HeldMessage {
    pub id: String,
    pub workspace_id: String,
    /// The card's id, or the key of one of its two builds.
    pub session_key: String,
    /// The session it waited for.
    pub pty_id: String,
    pub text: String,
    /// What it is about (`heldOrigins.ts`).
    pub origin: String,
    pub at: i64,
    /// Why nobody took it: `ended` (its session), `failed` (typing it);
    /// empty: it was waiting when Plyloft closed.
    pub why: String,
    /// Plyloft had started to type it: it may have arrived. Written before
    /// the first key.
    pub tried: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub follow: Option<HeldFollow>,
}

/// What else is true of the card once the message is in (`followSent`).
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct HeldFollow {
    /// The person's own words, for the Reviewer.
    pub requests: Vec<HeldRequest>,
    /// The line comments it carries.
    pub comments: Vec<String>,
    pub changes_sent: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub round: Option<String>,
    pub pr: String,
    /// The checks' run it is about.
    pub run: String,
}

#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct HeldRequest {
    pub text: String,
    pub source: String,
}

/// Never the text, whoever prints it.
impl std::fmt::Debug for HeldMessage {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HeldMessage").field("id", &self.id).field("origin", &self.origin).finish_non_exhaustive()
    }
}

#[derive(Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct HeldFile {
    messages: Vec<HeldMessage>,
}

pub(crate) fn load(dir: &Path) -> Result<Vec<HeldMessage>, String> {
    let path = dir.join(FILE);
    let bytes = match std::fs::read(&path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("read {FILE}: {e}")),
    };
    match serde_json::from_slice::<HeldFile>(&bytes) {
        Ok(file) => Ok(file.messages),
        Err(e) => {
            // Kept aside, never written over.
            log::warn!("held messages: {FILE} can't be read ({:?}); kept aside", e.classify());
            crate::platform::rename(&path, &dir.join(format!("{FILE}.unreadable")))
                .map_err(|e| format!("set {FILE} aside: {e}"))?;
            Ok(Vec::new())
        }
    }
}

/// Keeps what fits, in order, and returns the ids of the others.
pub(crate) fn save(dir: &Path, messages: Vec<HeldMessage>) -> Result<Vec<String>, String> {
    let mut all = 0;
    let (kept, left): (Vec<_>, Vec<_>) = messages.into_iter().partition(|m| {
        let asked = m.follow.iter().flat_map(|f| &f.requests).map(|r| r.text.len()).sum::<usize>();
        let fits = m.text.len() <= MAX_TEXT && all + m.text.len() + asked <= MAX_ALL;
        if fits {
            all += m.text.len() + asked;
        }
        fits
    });
    write(dir, kept)?;
    Ok(left.into_iter().map(|m| m.id).collect())
}

/// A project taken out of Plyloft: its cards are gone, and so is what waited
/// for them.
pub(crate) fn forget_workspace(dir: &Path, workspace_id: &str) -> Result<(), String> {
    let mut messages = load(dir)?;
    let before = messages.len();
    messages.retain(|m| m.workspace_id != workspace_id);
    if messages.len() == before { Ok(()) } else { write(dir, messages) }
}

fn write(dir: &Path, messages: Vec<HeldMessage>) -> Result<(), String> {
    let _writing = WRITING.lock();
    let path = dir.join(FILE);
    if messages.is_empty() {
        return match std::fs::remove_file(&path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("remove {FILE}: {e}")),
            _ => Ok(()),
        };
    }
    crate::atomic::write_atomic_json(&path, &HeldFile { messages })?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).map_err(|e| format!("protect {FILE}: {e}"))?;
    }
    Ok(())
}

fn dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    app.path().app_config_dir().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn held_messages_load(app: tauri::AppHandle) -> Result<Vec<HeldMessage>, String> {
    let dir = dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || load(&dir)).await.map_err(|e| e.to_string())?
}

/// The projects whose cards hold something a Builder never heard: a message
/// here, the checks' result or a review on a card. The Inbox names them at launch
/// before the project is opened, so the window reads those boards then. The
/// boards are only looked at: reading one settles it, which is its load's job.
fn projects(dir: &Path, ids: &[String]) -> Vec<String> {
    let held = load(dir).unwrap_or_default();
    let owes = |id: &str| {
        std::fs::read(crate::kanban::boards_dir(dir).join(format!("{id}.json")))
            .is_ok_and(|board| holds(&board, b"\"undeliveredChecks\"") || owes_a_review(&board))
    };
    ids.iter().filter(|id| held.iter().any(|m| &m.workspace_id == *id) || owes(id)).cloned().collect()
}

/// 1.187.0: whether a card's Builder is still owed a review nobody sent, by
/// the window's rule (`leftOverVerdicts.ts`). A Builder owed nothing has a
/// `null` there, so the word alone says nothing.
fn owes_a_review(board: &[u8]) -> bool {
    use crate::kanban::{ShipStatus, UndeliveredVerdict};
    #[derive(Default, Deserialize)]
    #[serde(default)]
    struct Board {
        cards: Vec<Card>,
    }
    #[derive(Default, Deserialize)]
    #[serde(default, rename_all = "camelCase")]
    struct Card {
        archived: bool,
        ship_status: ShipStatus,
        builder: Option<Builder>,
    }
    #[derive(Default, Deserialize)]
    #[serde(default, rename_all = "camelCase")]
    struct Builder {
        pty_id: Option<String>,
        started_at: i64,
        undelivered_verdict: Option<UndeliveredVerdict>,
        copied_verdict: Option<i64>,
        discarded_verdict: Option<i64>,
    }
    if !holds(board, b"\"undeliveredVerdict\"") {
        return false;
    }
    let cards = serde_json::from_slice::<Board>(board).unwrap_or_default().cards;
    cards.iter().filter(|c| !c.archived && c.ship_status != ShipStatus::Shipped).filter_map(|c| c.builder.as_ref()).any(|b| {
        let started = b.started_at > 0 || b.pty_id.is_some();
        let at = b.undelivered_verdict.as_ref().map(|v| v.at);
        started && at.is_some() && at != b.copied_verdict && at != b.discarded_verdict
    })
}

fn holds(text: &[u8], word: &[u8]) -> bool {
    text.windows(word.len()).any(|w| w == word)
}

#[tauri::command]
pub async fn held_messages_projects(app: tauri::AppHandle, ids: Vec<String>) -> Result<Vec<String>, String> {
    let dir = dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || projects(&dir, &ids)).await.map_err(|e| e.to_string())
}

/// The whole list, as the window has it now. Answers with the ids of those
/// too long to keep.
#[tauri::command]
pub async fn held_messages_save(app: tauri::AppHandle, messages: Vec<HeldMessage>) -> Result<Vec<String>, String> {
    let dir = dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || save(&dir, messages)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(id: &str) -> HeldMessage {
        HeldMessage {
            id: id.into(),
            workspace_id: "ws".into(),
            session_key: "c1".into(),
            pty_id: "p1".into(),
            text: "[Plyloft] a secret".into(),
            origin: "notice".into(),
            at: 5,
            why: "ended".into(),
            tried: true,
            follow: Some(HeldFollow {
                requests: vec![HeldRequest { text: "a secret wish".into(), source: "chat".into() }],
                round: Some(String::new()),
                ..HeldFollow::default()
            }),
        }
    }

    #[test]
    fn what_waits_survives_and_goes_with_the_last_one() {
        let dir = tempfile::tempdir().unwrap();
        assert!(load(dir.path()).unwrap().is_empty());
        save(dir.path(), vec![message("a"), message("b")]).unwrap();
        assert_eq!(load(dir.path()).unwrap(), vec![message("a"), message("b")]);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(dir.path().join(FILE)).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        save(dir.path(), Vec::new()).unwrap();
        assert!(!dir.path().join(FILE).exists());
        save(dir.path(), Vec::new()).unwrap();
    }

    #[test]
    fn an_older_or_newer_file_still_reads_and_a_broken_one_is_kept_aside() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(FILE), r#"{"messages":[{"id":"a","text":"t","later":1}],"later":2}"#).unwrap();
        let old = load(dir.path()).unwrap().remove(0);
        assert_eq!((old.text.as_str(), old.why.as_str(), old.tried, old.follow.is_none()), ("t", "", false, true));
        std::fs::write(dir.path().join(FILE), "{\"mess").unwrap();
        assert!(load(dir.path()).unwrap().is_empty());
        assert_eq!(std::fs::read_to_string(dir.path().join(format!("{FILE}.unreadable"))).unwrap(), "{\"mess");
    }

    #[test]
    fn one_too_long_is_named_and_never_cut() {
        let dir = tempfile::tempdir().unwrap();
        let long = |id: &str, n: usize| HeldMessage { text: "x".repeat(n), ..message(id) };
        let left = save(dir.path(), vec![message("a"), long("big", MAX_TEXT + 1), message("b")]).unwrap();
        assert_eq!(left, ["big"]);
        assert_eq!(load(dir.path()).unwrap(), vec![message("a"), message("b")]);
        let many: Vec<_> = (0..20).map(|n| long(&n.to_string(), MAX_TEXT)).collect();
        let left = save(dir.path(), many).unwrap();
        let kept = load(dir.path()).unwrap();
        assert_eq!(kept.len() + left.len(), 20);
        assert!(!left.is_empty() && kept.iter().all(|m| m.text.len() == MAX_TEXT));
    }

    #[test]
    fn a_deleted_project_takes_its_own_with_it() {
        let dir = tempfile::tempdir().unwrap();
        let other = HeldMessage { workspace_id: "other".into(), ..message("b") };
        save(dir.path(), vec![message("a"), other.clone()]).unwrap();
        forget_workspace(dir.path(), "ws").unwrap();
        assert_eq!(load(dir.path()).unwrap(), vec![other]);
        let commands = include_str!("commands.rs");
        let delete = &commands[commands.find("pub fn workspace_delete(").unwrap()..];
        assert!(delete[..delete.find("#[tauri::command]").unwrap()].contains("held_messages::forget_workspace("));
    }

    #[test]
    fn the_projects_with_something_unsent_are_named_before_they_open() {
        let dir = tempfile::tempdir().unwrap();
        let boards = crate::kanban::boards_dir(dir.path());
        std::fs::create_dir_all(&boards).unwrap();
        std::fs::write(boards.join("checks.json"), r#"{"cards":[{"builder":{"undeliveredChecks":{"at":1}}}]}"#).unwrap();
        std::fs::write(boards.join("quiet.json"), r#"{"cards":[]}"#).unwrap();
        save(dir.path(), vec![message("a")]).unwrap();
        // The Reviewer's findings (1.187.0), on boards as Plyloft writes them:
        // a Builder that is owed nothing has a `null` there.
        let review = |name: &str, change: fn(&mut crate::kanban::KanbanCard)| {
            let mut card = crate::kanban::KanbanCard::new("c".into(), name.into(), "t".into(), None, crate::kanban::KanbanColumnId::InProgress);
            let mut b: crate::kanban::BuilderState = serde_json::from_str(r#"{"vendor":"claude","ptyId":"p","startedAt":5,"snapshots":[]}"#).unwrap();
            b.undelivered_verdict = Some(crate::kanban::UndeliveredVerdict { snapshot_n: 1, at: 9, ..Default::default() });
            card.builder = Some(b);
            change(&mut card);
            crate::atomic::write_atomic_json(&boards.join(format!("{name}.json")), &serde_json::json!({ "cards": [card] })).unwrap();
        };
        review("findings", |_| {});
        review("closed session", |c| c.builder.as_mut().unwrap().pty_id = None);
        review("copied an earlier one", |c| c.builder.as_mut().unwrap().copied_verdict = Some(8));
        review("delivered", |c| c.builder.as_mut().unwrap().undelivered_verdict = None);
        review("copied", |c| c.builder.as_mut().unwrap().copied_verdict = Some(9));
        review("discarded", |c| c.builder.as_mut().unwrap().discarded_verdict = Some(9));
        review("shipped", |c| c.ship_status = crate::kanban::ShipStatus::Shipped);
        review("archived", |c| c.archived = true);
        review("never started", |c| {
            let b = c.builder.as_mut().unwrap();
            (b.pty_id, b.started_at) = (None, 0);
        });
        assert!(std::fs::read_to_string(boards.join("delivered.json")).unwrap().contains("\"undeliveredVerdict\": null"));
        let ids = [
            "ws", "checks", "quiet", "never opened", "findings", "closed session", "copied an earlier one",
            "delivered", "copied", "discarded", "shipped", "archived", "never started",
        ]
        .map(String::from);
        assert_eq!(projects(dir.path(), &ids), ["ws", "checks", "findings", "closed session", "copied an earlier one"]);
    }

    #[test]
    fn printing_one_never_shows_its_text() {
        assert!(!format!("{:?}", message("a")).contains("secret"));
    }
}
