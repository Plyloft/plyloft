//! Cards 3.1 and 3.2: the conversation of a Claude or Codex terminal, read from
//! that CLI's own file for the chat the Wall draws over it. It only reads, keeps
//! it in memory and logs nothing of it. That the AI asks something is never
//! taken from the file: the screen says it (`src/lib/wallChat.ts`).

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom};
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tauri::State;

use crate::chat_transcript::{ChatItem, ClaudeFold};
use crate::codex_transcript::CodexFold;
use crate::compare::ConversationLink;
use crate::pty::PtyRegistry;
use crate::terminal_sessions::SessionKind;

/// Which conversation the tile is in is asked again this often (`/clear`).
const LOOK_AGAIN: Duration = Duration::from_millis(1_000);

/// What each CLI's file says, as the same items.
enum Fold {
    Claude(Box<ClaudeFold>),
    Codex(Box<CodexFold>),
}

impl Fold {
    fn of(kind: SessionKind) -> Self {
        match kind {
            SessionKind::Claude => Self::Claude(Box::default()),
            SessionKind::Codex => Self::Codex(Box::default()),
        }
    }

    fn push_bytes(&mut self, bytes: &[u8]) {
        match self {
            Self::Claude(fold) => fold.push_bytes(bytes),
            Self::Codex(fold) => fold.push_bytes(bytes),
        }
    }

    fn items(&self) -> &[ChatItem] {
        match self {
            Self::Claude(fold) => fold.items(),
            Self::Codex(fold) => fold.items(),
        }
    }

    fn take_dirty(&mut self) -> Vec<ChatItem> {
        match self {
            Self::Claude(fold) => fold.take_dirty(),
            Self::Codex(fold) => fold.take_dirty(),
        }
    }

    /// Messages went away (Codex went back to an earlier one).
    fn take_shortened(&mut self) -> bool {
        match self {
            Self::Claude(_) => false,
            Self::Codex(fold) => fold.take_shortened(),
        }
    }
}

struct Followed {
    id: String,
    kind: SessionKind,
    file: Option<PathBuf>,
    at: u64,
    fold: Fold,
    looked: Instant,
}

/// Codex's terminals with no conversation to show: when that was looked at,
/// and whether it can't be told which one it is.
type Without = HashMap<String, (Instant, bool)>;

#[derive(Default)]
pub struct WallChats(Mutex<HashMap<String, Followed>>, Mutex<Without>);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WallChatRead {
    /// Null: Plyloft can't tell which one it is. Then nothing is shown of it.
    conversation: Option<String>,
    /// These are all of it (its end), not what changed.
    whole: bool,
    items: Vec<ChatItem>,
    /// How many are before them.
    earlier: usize,
    /// Codex has conversations here and Plyloft can't tell which is this
    /// one's; false while it has none yet.
    unclear: bool,
}

impl Followed {
    fn new(id: String, kind: SessionKind, file: Option<PathBuf>) -> Self {
        Self { id, kind, file, at: 0, fold: Fold::of(kind), looked: Instant::now() }
    }

    /// What the file grew by. True: it is another file than before (shorter),
    /// read again from its start.
    fn read(&mut self) -> std::io::Result<bool> {
        let Some(path) = &self.file else { return Ok(false) };
        let mut file = std::fs::File::open(path)?;
        let len = file.metadata()?.len();
        let again = len < self.at;
        if again {
            self.at = 0;
            self.fold = Fold::of(self.kind);
        }
        if len > self.at {
            file.seek(SeekFrom::Start(self.at))?;
            let mut bytes = Vec::with_capacity((len - self.at) as usize);
            self.at += file.take(len - self.at).read_to_end(&mut bytes)? as u64;
            self.fold.push_bytes(&bytes);
        }
        Ok(again)
    }
}

impl Followed {
    /// Never old words as if they were all: the window asks again, and shows
    /// the terminal when that goes on. A file not written yet has none.
    fn read_or_say(&mut self) -> Result<bool, String> {
        match self.read() {
            Err(e) if self.at == 0 && e.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(_) => Err("The conversation can't be read now.".into()),
            Ok(again) => Ok(again),
        }
    }
}

fn nothing(unclear: bool) -> WallChatRead {
    WallChatRead { conversation: None, whole: true, items: vec![], earlier: 0, unclear }
}

fn answer(followed: &mut Followed, whole: bool, last: usize) -> WallChatRead {
    let whole = followed.fold.take_shortened() || whole;
    let changed = followed.fold.take_dirty();
    let all = followed.fold.items();
    let earlier = all.len().saturating_sub(last);
    WallChatRead {
        conversation: Some(followed.id.clone()),
        items: if whole { all[earlier..].to_vec() } else { changed },
        whole,
        earlier,
        unclear: false,
    }
}

/// Where a conversation's file ended, taken right before a message is written.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mark {
    conversation: String,
    at: u64,
}

/// The window knows it by this word (`wallChatSend.ts`).
const LOST: &str = "lost";
fn unread(_: std::io::Error) -> String {
    "The conversation can't be read now.".into()
}

/// A message of the person's.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Said {
    text: String,
    pasted_images: usize,
    /// Where they were, once Claude has written it.
    pictures: Vec<String>,
}

fn mark_of(followed: &Followed) -> Result<Mark, String> {
    let at = match followed.file.as_ref().map(std::fs::metadata) {
        None => 0,
        Some(Err(e)) if e.kind() == std::io::ErrorKind::NotFound => 0,
        Some(Err(_)) => return Err("The conversation can't be read now.".into()),
        Some(Ok(m)) => m.len(),
    };
    Ok(Mark { conversation: followed.id.clone(), at })
}

/// What the person said after `mark`, by the file's own position. In another
/// conversation, or a file that got shorter, nothing can be told any more:
/// [`LOST`], never "nothing was said".
fn said_since(followed: &Followed, mark: &Mark) -> Result<Vec<Said>, String> {
    if followed.id != mark.conversation {
        return Err(LOST.into());
    }
    let file = match followed.file.as_ref().map(std::fs::File::open) {
        None => None,
        Some(Err(e)) if e.kind() == std::io::ErrorKind::NotFound => None,
        Some(file) => Some(file.map_err(unread)?),
    };
    let Some(mut file) = file else { return if mark.at == 0 { Ok(vec![]) } else { Err(LOST.into()) } };
    let len = file.metadata().map_err(unread)?.len();
    if len < mark.at {
        return Err(LOST.into());
    }
    if len == mark.at {
        return Ok(vec![]);
    }
    // From the byte before: a line already begun at the mark isn't after it.
    file.seek(SeekFrom::Start(mark.at.saturating_sub(1))).map_err(unread)?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).map_err(unread)?;
    let from = if mark.at == 0 { Some(0) } else { bytes.iter().position(|b| *b == b'\n').map(|n| n + 1) };
    let mut fold = Fold::of(followed.kind);
    fold.push_bytes(&bytes[from.unwrap_or(bytes.len())..]);
    Ok(fold
        .take_dirty()
        .into_iter()
        .filter_map(|item| match item {
            ChatItem::User { text, pasted_images, pictures, .. } => Some(Said { text, pasted_images: pasted_images as usize, pictures }),
            _ => None,
        })
        .collect())
}

/// Null: Plyloft can't tell which conversation it is.
#[tauri::command(async)]
pub fn wall_chat_mark(registry: State<'_, PtyRegistry>, chats: State<'_, WallChats>, pty_id: String) -> Result<Option<Mark>, String> {
    follow(&registry, &chats, &pty_id);
    chats.0.lock().get(&pty_id).map(mark_of).transpose()
}

#[tauri::command(async)]
pub fn wall_chat_since(registry: State<'_, PtyRegistry>, chats: State<'_, WallChats>, pty_id: String, mark: Mark) -> Result<Vec<Said>, String> {
    let unclear = follow(&registry, &chats, &pty_id);
    // Read outside the lock, which every chat's read waits for.
    let Some(followed) = chats.0.lock().get(&pty_id).map(|f| Followed::new(f.id.clone(), f.kind, f.file.clone())) else {
        return Err(nowhere(unclear).into());
    };
    said_since(&followed, &mark)
}

/// Why what was said can't be read. `unclear`: it may be another conversation
/// now, so nobody will ever tell; else it has only not begun yet.
fn nowhere(unclear: bool) -> &'static str {
    if unclear { LOST } else { "The conversation hasn't begun yet." }
}

/// Keeps which conversation the tile is in. True: Codex has some, and it
/// can't be told which.
fn follow(registry: &PtyRegistry, chats: &WallChats, pty_id: &str) -> bool {
    let known = chats.0.lock().get(pty_id).is_some_and(|f| f.file.is_some() && f.looked.elapsed() < LOOK_AGAIN);
    if known {
        return false;
    }
    if let Some((looked, unclear)) = chats.1.lock().get(pty_id) {
        if looked.elapsed() < LOOK_AGAIN {
            return *unclear;
        }
    }
    let live = crate::terminal_sessions::live_conversation(pty_id, registry.process_id(pty_id), &crate::terminal_sessions::CliHomes::real());
    let link = live.as_ref().map(|l| crate::compare::link_of(l, cfg!(windows)));
    let codex = live.as_ref().is_some_and(|l| l.kind == SessionKind::Codex);
    let live = live.filter(|_| link == Some(ConversationLink::Known));
    // Of chats that ended nothing is kept.
    let mut without = chats.1.lock();
    without.retain(|pty, _| registry.process_id(pty).is_some());
    without.remove(pty_id);
    let mut all = chats.0.lock();
    all.retain(|pty, _| registry.process_id(pty).is_some());
    let Some((id, kind, file)) = live.and_then(|l| Some((l.id?, l.kind, l.file))) else {
        all.remove(pty_id);
        let unclear = codex && link == Some(ConversationLink::Ambiguous);
        if codex {
            without.insert(pty_id.to_string(), (Instant::now(), unclear));
        }
        return unclear;
    };
    match all.get_mut(pty_id) {
        Some(f) if f.id == id => {
            f.file = file;
            f.looked = Instant::now();
        }
        _ => {
            all.insert(pty_id.to_string(), Followed::new(id, kind, file));
        }
    }
    false
}

/// `fresh`: the chat has nothing drawn yet, and wants the `last` ones; else
/// what changed since the last read.
#[tauri::command(async)]
pub fn wall_chat_read(registry: State<'_, PtyRegistry>, chats: State<'_, WallChats>, pty_id: String, fresh: bool, last: usize) -> Result<WallChatRead, String> {
    let unclear = follow(&registry, &chats, &pty_id);
    let mut all = chats.0.lock();
    let Some(followed) = all.get_mut(&pty_id) else { return Ok(nothing(unclear)) };
    // Never read before: a mark may have found this conversation first.
    let mut whole = fresh || followed.at == 0;
    whole |= followed.read_or_say()?;
    Ok(answer(followed, whole, last))
}

/// A conversation no terminal is in, from its own file.
pub(crate) fn past(id: String, file: PathBuf, last: usize) -> Result<WallChatRead, String> {
    let mut followed = Followed::new(id, SessionKind::Claude, Some(file));
    followed.read_or_say()?;
    Ok(answer(&mut followed, true, last))
}

/// Larger than what Claude takes.
const PICTURE_MAX: u64 = 40 * 1024 * 1024;

/// On this computer's own disks. Windows takes either slash, and any two of
/// them first name another computer.
fn on_a_disk(path: &str, windows: bool) -> bool {
    let b = path.as_bytes();
    if windows {
        b.len() > 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && matches!(b[2], b'\\' | b'/')
    } else {
        path.starts_with('/') && !path.starts_with("//")
    }
}

/// "gone" or "unread". Only a picture's bytes, by what they are, and only from
/// this computer: on Windows a network path would sign in to that computer.
fn picture(path: &str) -> Result<Vec<u8>, &'static str> {
    let at = std::path::Path::new(path);
    if !on_a_disk(path, cfg!(windows)) {
        return Err("unread");
    }
    let meta = std::fs::metadata(at).map_err(|e| if e.kind() == std::io::ErrorKind::NotFound { "gone" } else { "unread" })?;
    if !meta.is_file() || meta.len() > PICTURE_MAX {
        return Err("unread");
    }
    let mut bytes = Vec::new();
    std::fs::File::open(at).and_then(|f| f.take(PICTURE_MAX).read_to_end(&mut bytes)).map_err(|_| "unread")?;
    let known = bytes.starts_with(b"\x89PNG\r\n\x1a\n") || bytes.starts_with(b"\xff\xd8\xff") || bytes.starts_with(b"GIF8") || (bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"));
    if known { Ok(bytes) } else { Err("unread") }
}

/// A picture of a message the chat shows.
#[tauri::command(async)]
pub fn wall_chat_picture(path: String) -> Result<tauri::ipc::Response, String> {
    picture(&path).map(tauri::ipc::Response::new).map_err(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chat_transcript::fixtures::*;
    use serde_json::json;
    use std::io::Write;

    fn read_whole(path: &std::path::Path) -> Followed {
        let mut f = Followed::new("x".into(), SessionKind::Claude, Some(path.to_path_buf()));
        f.read().unwrap();
        f
    }
    fn open(f: &Followed) -> bool {
        matches!(&f.fold, Fold::Claude(fold) if fold.turn_open())
    }
    fn command(uuid: &str, name: &str) -> serde_json::Value {
        prompt(uuid, None, json!(format!("<command-name>/{name}</command-name>\n            <command-message>{name}</command-message>\n            <command-args></command-args>")))
    }

    /// A conversation with everything the trial met (Claude 2.1.358).
    fn conversation() -> String {
        let mut queued = prompt("u3", None, json!("two lines\nof a paste"));
        queued["promptSource"] = json!("queued");
        let mut summary = prompt("c1", None, json!("This session is being continued"));
        summary["isCompactSummary"] = json!(true);
        let mut source = prompt("u5b", None, json!([{"type":"text","text":"[Image: source: /tmp/red.png]"}]));
        source["isMeta"] = json!(true);
        lines(&[
            prompt("u1", None, json!("ask me a colour")),
            assistant("a1", "m1", json!([{"type":"tool_use","id":"q1","name":"AskUserQuestion","input":{"questions":[]}}]), Some("tool_use")),
            result("r1", "q1", false),
            assistant("a2", "m2", json!([{"type":"text","text":"GOLF Blue"}]), Some("end_turn")),
            turn_end("t1"),
            // Sent in the middle of the turn, before any answer: one end for two.
            prompt("u2", None, json!("250 words about pears")),
            queued,
            assistant("a3", "m3", json!([{"type":"thinking","thinking":""}]), Some("end_turn")),
            assistant("a4", "m3", json!([{"type":"text","text":"DELTADONE"}]), Some("end_turn")),
            turn_end("t2"),
            prompt("u4", None, json!("400 words about plums")),
            assistant("a5", "m4", json!([{"type":"text","text":"ECHOONE plums are"}]), None),
            interrupt("i1", "m4"),
            prompt("u5", None, json!([{"type":"text","text":"[Image #1] which colour?"},{"type":"image","source":{"type":"base64","data":"iVBOR"}}])),
            source,
            assistant("a6", "m5", json!([{"type":"text","text":"INDIA Red"}]), Some("end_turn")),
            turn_end("t3"),
            json!({"type":"system","subtype":"compact_boundary","uuid":"b1"}),
            summary,
            {
                let mut caveat = prompt("k0", None, json!("<local-command-caveat>The command below was run directly</local-command-caveat>"));
                caveat["isMeta"] = json!(true);
                caveat
            },
            command("k1", "compact"),
            prompt("k2", None, json!("<local-command-stdout>Compacted</local-command-stdout>")),
        ])
    }

    #[test]
    fn each_message_once_in_its_order_and_a_command_is_nobody_s_words() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.jsonl");
        std::fs::write(&path, conversation()).unwrap();
        let f = read_whole(&path);
        let ids: Vec<&str> = f.fold.items().iter().map(|i| i.id()).collect();
        assert_eq!(ids, ["u1", "q1", "m2", "u2", "u3", "m3", "u4", "m4", "i1", "u5", "m5"]);
        assert!(!open(&f), "a command runs no turn");
    }

    #[test]
    fn a_file_that_went_away_is_said_and_one_not_written_yet_is_empty() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.jsonl");
        let mut f = Followed::new("x".into(), SessionKind::Claude, Some(path.clone()));
        assert_eq!(f.read_or_say(), Ok(false));
        std::fs::write(&path, conversation()).unwrap();
        assert_eq!(f.read_or_say(), Ok(false));
        assert!(!f.fold.items().is_empty());
        std::fs::remove_file(&path).unwrap();
        assert!(f.read_or_say().is_err());
    }

    #[test]
    fn only_what_the_person_said_after_the_mark_counts() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.jsonl");
        let f = Followed::new("x".into(), SessionKind::Claude, Some(path.clone()));
        let add = |text: &str| std::fs::OpenOptions::new().create(true).append(true).open(&path).unwrap().write_all(text.as_bytes()).unwrap();
        let said = |mark: &Mark| said_since(&f, mark).unwrap().into_iter().map(|s| (s.text, s.pasted_images)).collect::<Vec<_>>();
        // The first message of a chat: no file yet.
        let first = mark_of(&f).unwrap();
        assert_eq!((first.at, said(&first)), (0, vec![]));
        add(&lines(&[prompt("u1", None, json!("hello there"))]));
        assert_eq!(said(&first), [("hello there".to_string(), 0)]);
        // The same words again: the old ones aren't it.
        let next = mark_of(&f).unwrap();
        add(&lines(&[assistant("a1", "m1", json!([{"type":"text","text":"hello there"}]), Some("end_turn"))]));
        assert_eq!(said(&next), []);
        add(&lines(&[prompt("u2", None, json!([{"type":"text","text":"[Image #1] hello"},{"type":"image","source":{"type":"base64","data":"iVBOR"}}]))]));
        assert_eq!(said(&next).iter().map(|s| s.1).collect::<Vec<_>>(), [1]);
        // One being written at the mark began before it.
        let line = lines(&[prompt("u3", None, json!("half written"))]);
        add(&line[..20]);
        let half = mark_of(&f).unwrap();
        add(&line[20..]);
        assert_eq!(said(&half), []);
        add(&lines(&[prompt("u4", None, json!("after"))]));
        assert_eq!(said(&half), [("after".to_string(), 0)]);
        // Another conversation, a file that got shorter or went: nothing can be told.
        assert_eq!(said_since(&f, &Mark { conversation: "y".into(), at: 0 }), Err(LOST.into()));
        let end = mark_of(&f).unwrap();
        assert_eq!(said(&end), []);
        std::fs::OpenOptions::new().write(true).open(&path).unwrap().set_len(end.at - 1).unwrap();
        assert_eq!(said_since(&f, &end), Err(LOST.into()));
        std::fs::remove_file(&path).unwrap();
        assert_eq!(said_since(&f, &end), Err(LOST.into()));
    }

    #[test]
    fn a_message_s_pictures_say_where_they_were() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.jsonl");
        let from = |uuid: &str, text: &str| {
            let mut p = prompt(uuid, None, json!([{"type":"text","text":text}]));
            p["isMeta"] = json!(true);
            p
        };
        let image = json!({"type":"image","source":{"type":"base64","data":"iVBOR"}});
        let two = prompt("u1", None, json!([{"type":"text","text":"[Image #1] [Image #2]"}, image, image]));
        std::fs::write(&path, lines(&[two, from("s1", "[Image: source: /a b/one.png]"), from("s2", "[Image: source: /c, d/two.png, original 4000x3000, displayed at 2000x1500. Multiply coordinates by 2.00 to map to original image.]"), from("s3", "[Image: source: /one/too/many.png]")])).unwrap();
        let f = read_whole(&path);
        assert!(matches!(&f.fold.items()[0], ChatItem::User { pictures, .. } if *pictures == ["/a b/one.png", "/c, d/two.png"]), "{:?}", f.fold.items());
    }

    #[test]
    fn only_a_picture_s_own_bytes_are_read_and_a_gone_one_is_said() {
        let dir = tempfile::tempdir().unwrap();
        let at = |name: &str, bytes: &[u8]| {
            let path = dir.path().join(name);
            std::fs::write(&path, bytes).unwrap();
            path.to_string_lossy().into_owned()
        };
        assert_eq!(picture(&at("a.png", b"\x89PNG\r\n\x1a\nrest")).unwrap().len(), 12);
        assert_eq!(picture(&at("key.png", b"-----BEGIN")), Err("unread"));
        assert_eq!(picture(&dir.path().to_string_lossy()), Err("unread"));
        assert_eq!(picture(&dir.path().join("b.png").to_string_lossy()), Err("gone"));
        for other in [r"\\server\share\a.png", "//server/share/a.png", r"/\server\share\a.png", r"\/server/share/a.png", r"\\?\UNC\server\share\a.png", r"\a.png", "C:a.png", "a.png"] {
            assert!(!on_a_disk(other, true), "{other}");
        }
        assert!(on_a_disk(r"C:\a b\x.png", true) && on_a_disk("c:/x.png", true) && on_a_disk("/a/x.png", false));
        assert_eq!(picture("a.png"), Err("unread"));
    }

    // As Claude wrote it: the window makes `/card-brief` of it (`saidWords`).
    #[test]
    fn a_skill_the_person_calls_is_their_message() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.jsonl");
        std::fs::write(&path, lines(&[command("s1", "card-brief")])).unwrap();
        let f = read_whole(&path);
        assert!(matches!(&f.fold.items()[0], ChatItem::User { text, .. } if text.contains("<command-name>/card-brief</command-name>")), "{:?}", f.fold.items());
        assert!(open(&f));
    }

    /// The person goes back and forth while the file grows, cut anywhere:
    /// what the chat has built from the pieces is the whole.
    #[test]
    fn read_in_any_pieces_and_closed_and_opened_again_it_is_the_same() {
        let text = conversation();
        for step in [1usize, 7, 113, 1024] {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("c.jsonl");
            let mut file = std::fs::File::create(&path).unwrap();
            let mut f = Followed::new("x".into(), SessionKind::Claude, Some(path.clone()));
            // As the page keeps them: by id, in the order they came.
            let mut drawn: Vec<ChatItem> = vec![];
            for (n, piece) in text.as_bytes().chunks(step).enumerate() {
                file.write_all(piece).unwrap();
                f.read().unwrap();
                let whole = n % 5 == 4; // the chat opened again
                let got = answer(&mut f, whole, 300);
                if whole {
                    drawn.clear();
                }
                for item in got.items {
                    match drawn.iter_mut().find(|d| d.id() == item.id()) {
                        Some(d) => *d = item,
                        None => drawn.push(item),
                    }
                }
            }
            assert_eq!(drawn, read_whole(&path).fold.items(), "pieces of {step}");
        }
    }

    #[test]
    fn a_message_in_a_conversation_nobody_can_tell_any_more_is_lost_and_in_one_not_begun_it_is_not() {
        assert_eq!(nowhere(true), LOST);
        assert_ne!(nowhere(false), LOST);
    }

    /// Codex's own file, by the same way: its messages once, one just sent
    /// found after the mark, and all of it again when it went back.
    #[test]
    fn a_codex_conversation_is_followed_the_same_way() {
        use crate::codex_transcript::tests::{answers, begins, ends, event, said};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("rollout-x.jsonl");
        let mut f = Followed::new("x".into(), SessionKind::Codex, Some(path.clone()));
        let add = |text: &str| std::fs::OpenOptions::new().create(true).append(true).open(&path).unwrap().write_all(text.as_bytes()).unwrap();
        let texts = |items: &[ChatItem]| items.iter().map(|i| match i {
            ChatItem::User { text, .. } | ChatItem::Assistant { text, .. } => text.clone(),
            other => format!("{other:?}"),
        }).collect::<Vec<_>>();
        add(&[begins(), said("u1", "read the notes"), answers("a1", "They say hello."), ends()].concat());
        f.read().unwrap();
        assert_eq!(texts(&answer(&mut f, true, 300).items), ["read the notes", "They say hello."]);
        let mark = mark_of(&f).unwrap();
        assert_eq!(said_since(&f, &mark).unwrap(), []);
        add(&[begins(), said("u2", "and now?")].concat());
        assert_eq!(said_since(&f, &mark).unwrap(), [Said { text: "and now?".into(), pasted_images: 0, pictures: vec![] }]);
        f.read().unwrap();
        let next = answer(&mut f, false, 300);
        assert_eq!((next.whole, texts(&next.items)), (false, vec!["and now?".to_string()]));
        add(&event(json!({"type": "thread_rolled_back", "num_turns": 1})));
        f.read().unwrap();
        let back = answer(&mut f, false, 300);
        assert_eq!((back.whole, texts(&back.items)), (true, vec!["read the notes".to_string(), "They say hello.".into()]));
        assert_eq!(answer(&mut f, false, 300).items, []);
    }

    #[test]
    fn a_very_long_one_is_read_once_and_only_its_end_is_drawn() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.jsonl");
        let words = "word ".repeat(400);
        let turns = 5_000;
        let mut text = String::new();
        for n in 0..turns {
            text += &lines(&[
                prompt(&format!("u{n}"), None, json!(format!("question {n}"))),
                assistant(&format!("x{n}"), &format!("mt{n}"), json!([{"type":"tool_use","id":format!("t{n}"),"name":"Read","input":{"file_path":"/x"}}]), Some("tool_use")),
                result(&format!("r{n}"), &format!("t{n}"), false),
                assistant(&format!("a{n}"), &format!("m{n}"), json!([{"type":"text","text":words}]), Some("end_turn")),
                turn_end(&format!("e{n}")),
            ]);
        }
        std::fs::write(&path, &text).unwrap();
        let from = Instant::now();
        let mut f = read_whole(&path);
        let first = from.elapsed();
        let got = answer(&mut f, true, 300);
        assert_eq!((got.items.len(), got.earlier), (300, turns * 3 - 300));
        std::fs::OpenOptions::new().append(true).open(&path).unwrap().write_all(lines(&[prompt("last", None, json!("one more"))]).as_bytes()).unwrap();
        let from = Instant::now();
        f.read().unwrap();
        let next = answer(&mut f, false, 300);
        println!("{} MB, {} messages: first read {first:?}, one more line {:?}", text.len() / 1_000_000, turns * 3, from.elapsed());
        assert_eq!(next.items.len(), 1);
    }
}
