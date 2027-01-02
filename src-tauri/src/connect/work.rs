//! What a team had in hand, kept across a restart in Plyloft's app data: its
//! tasks with their reports, and the cards an orchestrator proposed.
//!
//! Reading it back starts nothing. A task that was open waits as "to resume"
//! for the person's press, which queues it once more between the same two
//! conversations. No consent, delegation, decision or permission to wake a
//! chat is written here, nor a message or a review request. The texts are the
//! chats' own: data, never logged. None stays longer than [`MAX_AGE`]: the
//! file is written again without what is too old, and the copies Plyloft made
//! of one it couldn't read end as well.
use super::*;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::time::Duration;

pub(super) const FILE: &str = "connect-work.json";
const VERSION: u64 = 1;
const MAX_BYTES: usize = 1024 * 1024;
const MAX_WORKSPACES: usize = 50;
const MAX_AGE: i64 = 30 * 24 * 60 * 60 * 1000;
/// Finished tasks kept for one project, besides the open ones.
const MAX_DONE: usize = 20;
const MAX_PROPOSALS: usize = 40;
const MAX_TEXT: usize = 4000;
const PAUSE: Duration = Duration::from_millis(if cfg!(test) { 5 } else { 250 });
/// How often what got too old is looked for while nothing changes.
const LOOK: Duration = Duration::from_secs(60 * 60);
const RETRY: Duration = Duration::from_millis(if cfg!(test) { 20 } else { 5000 });

/// One end of a task. Without a conversation it can be read, never resumed.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(super) struct Who {
    pub(super) conversation: Option<String>,
    pub(super) provider: String,
    /// Typed by the person. Never a title made from what was said.
    pub(super) name: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Said {
    stage: String,
    text: String,
    at: i64,
}

/// What Plyloft read of the folder when the chat reported. Who shared it is
/// not kept: those were chats of that run.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Folder {
    folder: String,
    #[serde(default)]
    branch: Option<String>,
    #[serde(default)]
    commit: Option<String>,
    change: facts::Change,
    #[serde(default)]
    files: Option<usize>,
    #[serde(default)]
    uncommitted: Option<usize>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Task {
    pub(super) id: String,
    pub(super) from: Who,
    pub(super) to: Who,
    pub(super) text: String,
    /// The state it was in, in the room's own word.
    state: String,
    created: i64,
    #[serde(default)]
    pub(super) received_at: Option<i64>,
    #[serde(default)]
    reports: Vec<Said>,
    #[serde(default)]
    facts: Option<Folder>,
    /// Its place in the run it is of. A chat that never answered has no
    /// conversation to find it by.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    place: Option<String>,
    /// Open until a chat's program ended by itself in this run. Offered at
    /// the next start, and dropped when the person closes that chat.
    #[serde(skip)]
    held: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Plan {
    id: String,
    from: Who,
    at: i64,
    #[serde(default)]
    cleaned: bool,
    decided: bool,
    cards: Vec<Card>,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Card {
    id: String,
    title: String,
    #[serde(default)]
    text: String,
    #[serde(default)]
    area: Option<String>,
    #[serde(default)]
    created: bool,
    #[serde(default)]
    retitled: bool,
}

#[derive(Clone, Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(super) struct Work {
    saved_at: i64,
    /// The person put the line about it away.
    hushed: bool,
    tasks: Vec<Task>,
    proposals: Vec<Plan>,
}
#[derive(Serialize)]
struct File<'a> {
    version: u64,
    workspaces: &'a BTreeMap<String, Work>,
}

/// Why something from last time isn't there, said until the person has read it.
#[derive(Clone, Debug, Serialize, PartialEq)]
pub(super) struct Trouble {
    /// damaged: set aside whole. partly: a copy was kept, the rest is here.
    /// newer and unread: left as it is, and nothing is kept this time.
    pub(super) why: &'static str,
    /// The name of the file it was kept as, in Plyloft's app data.
    pub(super) file: Option<String>,
}
impl Trouble {
    pub(super) fn names_a_file(&self) -> bool {
        self.file.is_some()
    }
}

/// A task of last time as the window shows it. No conversation ID leaves here.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Kept {
    pub(super) id: String,
    from: End,
    to: End,
    text: String,
    /// `toResume`, or how it ended.
    pub(super) state: &'static str,
    /// The chat had it already.
    received: bool,
    created: i64,
    at: i64,
    report: Option<String>,
    facts: Option<facts::TaskFacts>,
    /// What a press still needs: `chats` open again, their `links`, or `unknown`:
    /// it was never known which conversation that was.
    pub(super) needs: Option<&'static str>,
    /// Its place in the run, while somebody can be in it.
    slot: Option<String>,
}
#[derive(Clone, Debug, Serialize)]
struct End {
    id: Option<String>,
    name: Option<String>,
    provider: String,
    /// Its place in the list of the links from last time.
    place: Option<usize>,
}

fn word(state: &str) -> Option<&'static str> {
    ["sent", "received", "accepted", "completed", "blocked", "declined", "expired", "uncertain"]
        .into_iter()
        .find(|known| *known == state)
}
fn same(text: &str, limit: usize) -> bool {
    clean(text, limit).is_ok_and(|c| c == text)
}
fn line(text: &str, limit: usize) -> bool {
    same(text, limit) && !text.chars().any(char::is_control)
}

impl Who {
    fn sane(&self) -> bool {
        matches!(self.provider.as_str(), "Claude" | "Codex")
            && self.name.as_deref().is_none_or(|n| line(n, 256))
            && self.conversation.as_deref().is_none_or(|c| Uuid::parse_str(c).is_ok())
    }
    fn is(&self, ids: &[String]) -> bool {
        self.conversation.as_ref().is_some_and(|c| ids.contains(c))
    }
}

impl Task {
    pub(super) fn open(&self) -> bool {
        matches!(self.state.as_str(), "sent" | "received" | "accepted")
    }
    fn at(&self) -> i64 {
        self.reports.last().map(|r| r.at).or(self.received_at).unwrap_or(self.created)
    }
    fn sane(&self) -> bool {
        Uuid::parse_str(&self.id).is_ok()
            && self.from.sane()
            && self.to.sane()
            && self.place.as_deref().is_none_or(|p| Uuid::parse_str(p).is_ok())
            && word(&self.state).is_some()
            && same(&self.text, MAX_TEXT)
            && self.reports.len() <= 4
            && self.reports.iter().all(|r| {
                matches!(r.stage.as_str(), "accepted" | "completed" | "blocked" | "declined") && same(&r.text, 2000)
            })
            && self.facts.as_ref().is_none_or(|f| {
                let short = |s: &String| s.chars().count() <= 100 && !s.chars().any(char::is_control);
                short(&f.folder) && f.branch.as_ref().is_none_or(short) && f.commit.as_deref().is_none_or(full_commit)
            })
    }
    fn folder(&self) -> Option<facts::TaskFacts> {
        let f = self.facts.clone()?;
        Some(facts::TaskFacts {
            folder: f.folder,
            branch: f.branch,
            commit: f.commit,
            change: f.change,
            files: f.files,
            uncommitted: f.uncommitted,
            shared: facts::Shared::default(),
        })
    }
}

impl Plan {
    fn sane(&self) -> bool {
        Uuid::parse_str(&self.id).is_ok()
            && self.from.sane()
            && !self.cards.is_empty()
            && self.cards.len() <= 10
            && self.cards.iter().enumerate().all(|(i, c)| {
                Uuid::parse_str(&c.id).is_ok()
                    && !self.cards[..i].iter().any(|o| o.id == c.id)
                    && proposals::readable(&c.title, &c.text, c.area.as_deref())
                    && (self.decided || !c.text.is_empty())
            })
    }
}

impl Work {
    fn len(&self) -> usize {
        self.tasks.len() + self.proposals.len()
    }
    fn aged(&self, now: i64) -> bool {
        self.tasks.iter().any(|t| now - t.at() >= MAX_AGE) || self.proposals.iter().any(|p| now - p.at >= MAX_AGE)
    }
    fn bounded(mut self, now: i64) -> Option<Self> {
        self.tasks.retain(|t| now - t.at() < MAX_AGE);
        self.proposals.retain(|p| now - p.at < MAX_AGE);
        self.tasks.sort_by_key(|t| (!t.open(), std::cmp::Reverse(t.at())));
        let open = self.tasks.iter().filter(|t| t.open()).count().min(MAX_ITEMS);
        self.tasks.truncate(open + MAX_DONE);
        self.proposals.sort_by_key(|p| (p.decided, std::cmp::Reverse(p.at)));
        self.proposals.truncate(MAX_PROPOSALS);
        // Oldest first, as the room has them.
        self.proposals.reverse();
        (!self.tasks.is_empty() || !self.proposals.is_empty()).then_some(self)
    }

    /// And how many entries weren't ones Plyloft writes.
    fn parse(value: &serde_json::Value) -> (Self, usize) {
        fn each<T: serde::de::DeserializeOwned>(list: &serde_json::Value, sane: impl Fn(&T) -> bool, odd: &mut usize) -> Vec<T> {
            let empty = vec![];
            let all = list.as_array().unwrap_or_else(|| {
                *odd += usize::from(!list.is_null());
                &empty
            });
            let good: Vec<T> =
                all.iter().filter_map(|v| serde_json::from_value(v.clone()).ok()).filter(|v| sane(v)).collect();
            *odd += all.len() - good.len();
            good
        }
        let mut odd = usize::from(!value.is_object());
        let mut work = Work {
            saved_at: value["savedAt"].as_i64().unwrap_or(0),
            hushed: value["hushed"].as_bool().unwrap_or(false),
            tasks: each(&value["tasks"], Task::sane, &mut odd),
            proposals: each(&value["proposals"], Plan::sane, &mut odd),
        };
        // The same task twice: which one is right would be a guess.
        let ids: Vec<String> = work.tasks.iter().map(|t| t.id.clone()).collect();
        let before = work.tasks.len();
        work.tasks.retain(|t| ids.iter().filter(|id| **id == t.id).count() == 1);
        odd += before - work.tasks.len();
        (work, odd)
    }
}

type Works = BTreeMap<String, Work>;

/// With how many entries weren't ones Plyloft writes, and whether anything
/// of the file isn't in what is returned.
fn parse(bytes: &[u8], now: i64) -> std::result::Result<(Works, usize, bool), &'static str> {
    let value: serde_json::Value = serde_json::from_slice(bytes).map_err(|_| "not JSON")?;
    if value["version"].as_u64().is_some_and(|v| v > VERSION) {
        return Err("newer");
    }
    let all = value["workspaces"].as_object().ok_or("no projects in it")?;
    let (mut odd, mut less) = (0, false);
    let mut works: Vec<(String, Work)> = vec![];
    for (ws, work) in all {
        if !clean(ws, 256).is_ok_and(|w| w == *ws) {
            odd += 1;
            continue;
        }
        let (work, wrong) = Work::parse(work);
        odd += wrong;
        let all = work.len();
        let kept = work.bounded(now);
        less |= kept.as_ref().map_or(0, Work::len) < all;
        works.extend(kept.map(|w| (ws.clone(), w)));
    }
    works.sort_by_key(|(_, w)| std::cmp::Reverse(w.saved_at));
    less |= odd > 0 || works.len() > MAX_WORKSPACES;
    works.truncate(MAX_WORKSPACES);
    Ok((works.into_iter().collect(), odd, less))
}

/// Rung at every change of a room, so nothing has to remember to save.
#[derive(Clone)]
pub(super) struct Bell(Sender<()>);
impl Bell {
    pub(super) fn ring(&self) {
        let _ = self.0.send(());
    }
}

/// The first lock is held for a moment, also by the window: never over a read
/// or a write of the disk. The last one is held from the picture to the end of
/// the write, so an older picture never lands over a newer one.
#[derive(Default)]
pub(super) struct Store(Mutex<Saved>, std::sync::OnceLock<Bell>, Mutex<()>);
#[derive(Default)]
struct Saved {
    /// None in tests that don't need it, and once Plyloft is quitting.
    path: Option<PathBuf>,
    /// The file couldn't be read, or is a newer Plyloft's: it is left as it is.
    alone: bool,
    works: Works,
    trouble: Option<Trouble>,
    /// The file doesn't hold `works` yet.
    dirty: bool,
    /// Projects whose copies are still to be deleted.
    leaving: Vec<String>,
    /// Said once, not at every try.
    failing: bool,
}
type Rooms = Mutex<HashMap<String, Room>>;

fn name_of(path: Option<PathBuf>) -> Option<String> {
    Some(path?.file_name()?.to_string_lossy().into_owned())
}

/// The copies Plyloft made beside the file, with when. Nothing else has
/// exactly such a name, and a link or a folder isn't one.
pub(super) fn copies(path: &Path) -> Vec<(PathBuf, i64)> {
    let prefix = format!("{}{}", path.file_name().unwrap_or_default().to_string_lossy(), crate::atomic::UNREADABLE_SUFFIX);
    let all = path.parent().and_then(|dir| std::fs::read_dir(dir).ok()).into_iter().flatten().flatten();
    all.filter_map(|entry| {
        let name = entry.file_name().into_string().ok()?;
        let at = name.strip_prefix(&prefix)?;
        let at = at.bytes().all(|b| b.is_ascii_digit()).then(|| at.parse().ok())??;
        entry.file_type().ok()?.is_file().then(|| (entry.path(), at))
    })
    .collect()
}

/// Whether a copy may hold something of one of these projects. One that can't
/// be read as projects may hold anybody's.
pub(super) fn may_hold(copy: &Path, projects: &[String]) -> bool {
    let small = std::fs::metadata(copy).is_ok_and(|m| m.len() <= 8 * MAX_BYTES as u64);
    let value = small.then(|| std::fs::read(copy).ok()).flatten().and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok());
    let all = value.as_ref().and_then(|v| v["workspaces"].as_object());
    all.is_none_or(|all| projects.iter().any(|ws| all.contains_key(ws)))
}

/// What the file held, what to say, and whether it has to be written again.
type Found = (Works, Option<Trouble>, bool);

impl Store {
    fn read(path: &Path) -> Found {
        let unread = || (Works::new(), Some(Trouble { why: "unread", file: None }), false);
        let aside = |why: &str| match crate::atomic::set_aside_unreadable(path, why) {
            Ok(None) => (Works::new(), None, false),
            Ok(kept) => (Works::new(), Some(Trouble { why: "damaged", file: name_of(kept) }), false),
            Err(_) => unread(),
        };
        match std::fs::metadata(path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return (Works::new(), None, false),
            Ok(meta) if meta.is_file() && meta.len() > MAX_BYTES as u64 => return aside("too large"),
            Ok(meta) if meta.is_file() => {}
            _ => return unread(),
        }
        let Ok(bytes) = std::fs::read(path) else { return unread() };
        let t = now();
        // Made at an earlier start that ended before the file was written.
        let copied = || {
            let mut all = copies(path).into_iter().filter(|(_, at)| t - at < MAX_AGE);
            all.find(|(copy, _)| std::fs::read(copy).is_ok_and(|b| b == bytes)).map(|(copy, _)| copy)
        };
        match parse(&bytes, t) {
            Ok((works, 0, less)) => (works, None, less),
            // What is readable goes on, and the whole of it is kept as it was.
            Ok((works, ..)) => match copied().map_or_else(|| crate::atomic::keep_unreadable_copy(path, &bytes), Ok) {
                Ok(kept) => (works, Some(Trouble { why: "partly", file: name_of(Some(kept)) }), true),
                Err(_) => unread(),
            },
            Err("newer") => (Works::new(), Some(Trouble { why: "newer", file: None }), false),
            Err(why) => aside(why),
        }
    }

    /// `runs`: saved by the same thread (`run::store`).
    pub(super) fn open(self: &Arc<Self>, path: PathBuf, rooms: &Arc<Rooms>, runs: &Arc<run::store::Store>) {
        {
            let found = Self::read(&path);
            let mut saved = self.0.lock();
            (saved.works, saved.trouble, saved.dirty) = found;
            // Leave alone what can't be read rather than write over it.
            saved.alone = saved.trouble.as_ref().is_some_and(|t| matches!(t.why, "unread" | "newer"));
            saved.path = Some(path);
            if let Some(trouble) = &saved.trouble {
                log::warn!("connect: the tasks of last time are not all here ({})", trouble.why);
            }
        }
        let (tx, rx) = channel();
        let bell = Bell(tx);
        // What is too old leaves the disk now, not at the next change.
        bell.ring();
        if self.1.set(bell).is_err() {
            return;
        }
        let (store, rooms, runs) = (Arc::downgrade(self), Arc::downgrade(rooms), Arc::downgrade(runs));
        let _ = std::thread::Builder::new().name("connect-work".into()).spawn(move || {
            let mut again = false;
            loop {
                match rx.recv_timeout(if again { RETRY } else { LOOK }) {
                    Err(RecvTimeoutError::Disconnected) => return,
                    Err(RecvTimeoutError::Timeout) => {}
                    Ok(()) => std::thread::sleep(PAUSE),
                }
                while rx.try_recv().is_ok() {}
                let (Some(store), Some(rooms)) = (store.upgrade(), rooms.upgrade()) else { return };
                again = store.save(&rooms) | runs.upgrade().is_some_and(|runs| runs.save(&rooms));
            }
        });
    }

    /// As a slow disk does.
    #[cfg(test)]
    fn writing(&self) -> impl Drop + '_ {
        self.2.lock()
    }

    pub(super) fn bell(&self) -> Option<Bell> {
        self.1.get().cloned()
    }
    pub(super) fn work(&self, ws: &str) -> Option<Work> {
        self.0.lock().works.get(ws).cloned()
    }
    pub(super) fn trouble(&self) -> Option<Trouble> {
        self.0.lock().trouble.clone()
    }
    pub(super) fn dismiss_trouble(&self) {
        self.0.lock().trouble = None;
    }

    /// True: it has to be tried again. Never on the window's thread, but at
    /// the quit.
    pub(super) fn save(&self, rooms: &Rooms) -> bool {
        self.sweep(rooms, now())
    }
    fn sweep(&self, rooms: &Rooms, t: i64) -> bool {
        let _writing = self.2.lock();
        let (path, text, leaving) = {
            let mut saved = self.0.lock();
            let Some(path) = saved.path.clone() else { return false };
            let pictures: Vec<(String, Option<Work>)> = {
                let mut rooms = rooms.lock();
                let loaded = rooms.iter_mut().filter(|(_, r)| r.loaded);
                loaded.map(|(ws, r)| { r.forget_old(t); (ws.clone(), r.work_now(t)) }).collect()
            };
            for (ws, work) in pictures {
                saved.put(ws, work);
            }
            saved.expire(t);
            (path, saved.text(), std::mem::take(&mut saved.leaving))
        };
        let written = text.map_or(Ok(()), |text| crate::atomic::write_atomic_text(&path, &text));
        let (mut gone, mut stuck) = (vec![], false);
        for (copy, at) in copies(&path) {
            if t - at < MAX_AGE && (leaving.is_empty() || !may_hold(&copy, &leaving)) {
                continue;
            }
            match std::fs::remove_file(&copy) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => stuck |= !leaving.is_empty(),
                _ => gone.extend(name_of(Some(copy))),
            }
        }
        let mut saved = self.0.lock();
        if let Err(error) = &written {
            saved.dirty = true;
            if !saved.failing {
                log::warn!("connect: the tasks could not be saved yet: {error}");
            }
        }
        saved.failing = written.is_err();
        if stuck {
            saved.leaving.extend(leaving);
        }
        if saved.trouble.as_ref().is_some_and(|t| t.file.as_ref().is_some_and(|f| gone.contains(f))) {
            saved.trouble = None;
        }
        // Projects already open say it too.
        for room in rooms.lock().values_mut() {
            if room.trouble.as_ref().is_some_and(|t| t.file.as_ref().is_some_and(|f| gone.contains(f))) {
                room.trouble = None;
                room.changed();
            }
        }
        written.is_err() || stuck
    }
    pub(super) fn close(&self, rooms: &Rooms) {
        self.save(rooms);
        self.0.lock().path = None;
    }
    /// The project's texts leave the file and its copies, by the thread that
    /// writes.
    pub(super) fn forget(&self, ws: &str) {
        let mut saved = self.0.lock();
        saved.put(ws.into(), None);
        saved.leaving.push(ws.into());
        drop(saved);
        if let Some(bell) = self.bell() {
            bell.ring();
        }
    }
}

impl Saved {
    fn put(&mut self, ws: String, work: Option<Work>) {
        let same = match (&work, self.works.get(&ws)) {
            (None, None) => true,
            (Some(a), Some(b)) => a.tasks == b.tasks && a.proposals == b.proposals && a.hushed == b.hushed,
            _ => false,
        };
        if same || self.path.is_none() || self.alone {
            return;
        }
        match work {
            Some(work) => self.works.insert(ws, work),
            None => self.works.remove(&ws),
        };
        self.dirty = true;
    }

    /// Never a file the next start would refuse. What is over goes first.
    fn shrink(&mut self, over: usize) {
        let mut freed = 0;
        let size = |t: &Task| serde_json::to_string_pretty(t).map_or(0, |s| s.len());
        while freed < over {
            let oldest = self
                .works
                .iter()
                .flat_map(|(ws, w)| w.tasks.iter().filter(|t| !t.open()).map(move |t| (t.at(), ws.clone(), t.id.clone())))
                .min();
            if let Some((_, ws, id)) = oldest {
                let tasks = &mut self.works.get_mut(&ws).expect("found above").tasks;
                freed += tasks.iter().find(|t| t.id == id).map_or(1, size).max(1);
                tasks.retain(|t| t.id != id);
            } else {
                let oldest = self.works.iter().min_by_key(|(_, w)| w.saved_at).map(|(ws, _)| ws.clone());
                let Some(ws) = oldest else { return };
                log::warn!("connect: too much to keep, the oldest project's tasks were dropped");
                self.works.remove(&ws);
                return;
            }
        }
    }

    fn expire(&mut self, now: i64) {
        let old: Vec<String> = self.works.iter().filter(|(_, w)| w.aged(now)).map(|(ws, _)| ws.clone()).collect();
        for ws in old {
            let kept = self.works.get(&ws).cloned().and_then(|w| w.bounded(now));
            self.put(ws, kept);
        }
    }

    /// What the file should hold, when it doesn't.
    fn text(&mut self) -> Option<String> {
        if self.alone || !std::mem::take(&mut self.dirty) {
            return None;
        }
        while self.works.len() > MAX_WORKSPACES {
            let oldest = self.works.iter().min_by_key(|(_, w)| w.saved_at).map(|(ws, _)| ws.clone());
            self.works.remove(&oldest.unwrap_or_default());
        }
        loop {
            match serde_json::to_string_pretty(&File { version: VERSION, workspaces: &self.works }) {
                Ok(text) if text.len() > MAX_BYTES && !self.works.is_empty() => self.shrink(text.len() - MAX_BYTES),
                Ok(text) => return Some(text),
                Err(error) => {
                    log::warn!("connect: the tasks could not be written: {error}");
                    return None;
                }
            }
        }
    }
}

impl Peer {
    pub(super) fn who(&self) -> Who {
        Who { conversation: self.thread.clone(), provider: self.provider.clone(), name: self.name.clone() }
    }
}

impl Room {
    fn who(&self, key: &str) -> Who {
        let live = self.nodes.iter().find(|p| p.id == key).map(Peer::who);
        live.or_else(|| self.gone.get(key).cloned()).unwrap_or_default()
    }
    /// A finished task still says whose it was once the chat is gone.
    pub(super) fn note_gone(&mut self, key: &str) {
        let items = &self.items;
        let used = |id: &str| items.iter().any(|x| x.kind == "task" && x.involves(id));
        if let Some(who) = self.nodes.iter().find(|p| p.id == key && used(key)).map(Peer::who) {
            self.gone.insert(key.into(), who);
        }
        self.gone.retain(|id, _| used(id));
    }

    fn task_of(&self, item: &Item) -> Task {
        Task {
            id: item.id.clone(),
            from: self.who(&item.from),
            to: self.who(&item.to[0]),
            text: item.text.clone(),
            state: item.status.into(),
            created: item.created,
            received_at: item.received_at,
            reports: item
                .progress
                .iter()
                .skip(item.progress.len().saturating_sub(4))
                .map(|p| Said { stage: p.stage.clone(), text: p.text.clone(), at: p.at })
                .collect(),
            facts: item.facts.as_ref().map(|f| Folder {
                folder: f.folder.clone(),
                branch: f.branch.clone(),
                commit: f.commit.clone(),
                change: f.change,
                files: f.files,
                uncommitted: f.uncommitted,
            }),
            place: item.place.clone(),
            held: false,
        }
    }

    /// Everything of this room a restart should find. A cancelled task isn't.
    fn work_now(&self, now: i64) -> Option<Work> {
        let live = self.items.iter().filter(|x| x.kind == "task" && word(x.status).is_some()).map(|x| self.task_of(x));
        let mut tasks: Vec<Task> = live.filter(|t| !t.from.provider.is_empty() && !t.to.provider.is_empty()).collect();
        tasks.extend(self.kept.iter().filter(|k| !self.items.iter().any(|x| x.id == k.id && x.open())).cloned());
        let proposals = self
            .proposals
            .iter()
            .map(|p| Plan {
                id: p.id.clone(),
                from: p.who.clone().unwrap_or_else(|| self.who(&p.from)),
                at: p.at,
                cleaned: p.cleaned,
                decided: p.stage == proposals::Stage::Decided,
                cards: p
                    .cards
                    .iter()
                    .map(|c| Card {
                        id: c.id.clone(),
                        title: c.title.clone(),
                        text: c.text.clone(),
                        area: c.area.clone(),
                        created: c.created,
                        retitled: c.retitled,
                    })
                    .collect(),
            })
            .filter(|p| !p.from.provider.is_empty())
            .collect();
        Work { saved_at: now, hushed: self.hushed, tasks, proposals }.bounded(now)
    }

    fn forget_old(&mut self, now: i64) {
        let all = self.kept.len();
        self.kept.retain(|k| now - k.at() < MAX_AGE);
        if self.kept.len() != all {
            self.settle_work();
            self.changed();
        }
    }

    /// Once, before anything can happen in the room.
    pub(super) fn load_work(&mut self, work: Work) {
        self.kept = work.tasks;
        self.hushed = work.hushed;
        for plan in work.proposals {
            let stage = if plan.decided { proposals::Stage::Decided } else { proposals::Stage::Open };
            let cards = plan
                .cards
                .into_iter()
                .map(|c| proposals::Draft { id: c.id, title: c.title, text: c.text, area: c.area, created: c.created, retitled: c.retitled })
                .collect();
            self.proposals.push(proposals::Proposal::kept(plan.id, plan.from, plan.at, stage, plan.cleaned, cards));
        }
    }

    /// The chat's program ended and nobody chose that. Its open tasks wait for the next start, as its links do,
    /// and what it proposed can still be read and created.
    pub(super) fn hold_work(&mut self, key: &str) {
        let open = self.items.iter().filter(|x| x.kind == "task" && x.open() && x.involves(key));
        let held: Vec<Task> = open.map(|x| Task { held: true, ..self.task_of(x) }).collect();
        for task in held {
            self.kept.retain(|k| k.id != task.id);
            self.kept.push(task);
        }
        let Some(who) = self.nodes.iter().find(|p| p.id == key).map(Peer::who) else { return };
        for p in self.proposals.iter_mut().filter(|p| p.from == key && p.who.is_none()) {
            p.outlive(who.clone());
        }
    }

    /// The person closed that chat, or it went on to another conversation.
    pub(super) fn forget_held(&mut self, ids: &[String]) {
        self.kept.retain(|k| !(k.held && (k.from.is(ids) || k.to.is(ids))));
    }

    /// A resumed Claude goes on under a new ID, and so does what it had.
    pub(super) fn follow_work(&mut self, old: &str, new: &str) {
        let held = |id: &Option<String>| id.as_deref() == Some(old);
        if self.nodes.iter().filter(|p| held(&p.thread) || held(&p.resume_source)).count() > 1 {
            return;
        }
        let tasks = self.kept.iter_mut().flat_map(|k| [&mut k.from, &mut k.to]);
        for who in tasks.chain(self.proposals.iter_mut().filter_map(|p| p.who.as_mut())) {
            if held(&who.conversation) {
                who.conversation = Some(new.to_owned());
            }
        }
    }

    /// A proposal goes back to its chat only when the same conversation is
    /// open, checked, and an orchestrator again by the person's press.
    pub(super) fn rejoin_proposals(&mut self) {
        for i in 0..self.proposals.len() {
            let Some(who) = &self.proposals[i].who else { continue };
            let Some(peer) = self.open_as(who).filter(|p| p.orchestrator) else { continue };
            let id = peer.id.clone();
            self.proposals[i].rejoin(id);
        }
    }

    fn open_as(&self, who: &Who) -> Option<&Peer> {
        match self.holder_of(&who.provider, who.conversation.as_deref()?) {
            ("open", peer) => peer,
            _ => None,
        }
    }

    /// The place of a task no chat ever had: whoever is in it can take it. One
    /// that was handed over goes only to that same conversation.
    fn place_of(&self, task: &Task) -> Option<&run::Slot> {
        let place = task.place.as_ref().filter(|_| task.received_at.is_none())?;
        self.run.as_ref()?.slots.iter().find(|s| s.slot == *place && !s.closed)
    }
    /// Between the chats of the run, by conversation or by place.
    pub(super) fn of_run(&self, task: &Task) -> bool {
        let Some(run) = &self.run else { return false };
        let ours = |who: &Who| who.conversation.is_some() && run.slots.iter().any(|s| s.conversation == who.conversation);
        ours(&task.from) && (ours(&task.to) || self.place_of(task).is_some())
    }
    /// Something waits for whoever is in this place.
    pub(super) fn kept_for(&self, slot: &str) -> bool {
        self.kept.iter().any(|k| k.open() && k.place.as_deref() == Some(slot))
    }

    /// The two chats of a task, open again, and what a press still misses.
    fn ends(&self, task: &Task) -> (Option<&Peer>, Option<&Peer>, Option<&'static str>) {
        let place = self.place_of(task);
        let there = || self.active(place?.chat.as_deref()?).ok().filter(|p| p.capable && !p.pending_resume);
        let (from, to) = (self.open_as(&task.from), self.open_as(&task.to).or_else(there));
        let needs = match (from, to) {
            (Some(a), Some(b)) => (!self.takes_tasks(&a.id, &b.id)).then_some("links"),
            _ if task.from.conversation.is_none() || (task.to.conversation.is_none() && place.is_none()) => Some("unknown"),
            _ => Some("chats"),
        };
        (from, to, needs)
    }

    pub(super) fn settle_work(&mut self) {
        let end = |who: &Who, peer: Option<&Peer>| End {
            id: peer.map(|p| p.id.clone()),
            name: who.name.clone(),
            provider: who.provider.clone(),
            place: self.team.as_ref().and_then(|t| t.place(who)),
        };
        self.before = self
            .kept
            .iter()
            .filter(|k| !k.held)
            .map(|k| {
                let (from, to, needs) = self.ends(k);
                Kept {
                    id: k.id.clone(),
                    from: end(&k.from, from),
                    to: end(&k.to, to),
                    text: k.text.clone(),
                    state: if k.open() { "toResume" } else { word(&k.state).unwrap_or("uncertain") },
                    received: k.received_at.is_some(),
                    created: k.created,
                    at: k.at(),
                    report: k.reports.last().map(|r| r.text.clone()),
                    facts: k.folder(),
                    needs: needs.filter(|_| k.open()),
                    slot: k.place.clone().filter(|p| self.run.as_ref().is_some_and(|r| r.slots.iter().any(|s| s.slot == *p && !s.closed))),
                }
            })
            .collect();
        if let Some(team) = &mut self.team {
            let of = |p: &proposals::Proposal| Some((p.id.clone(), team.place(p.who.as_ref()?)?));
            team.proposers = self.proposals.iter().filter_map(of).collect();
        }
    }

    /// The person's press, and the only way a task of last time is queued
    /// again. The same ID: a chat that had begun can still report on it.
    pub(super) fn resume_task(&mut self, key: &str) -> Result<()> {
        let i = self
            .kept
            .iter()
            .position(|k| k.id == key && !k.held && k.open())
            .ok_or("This task is no longer waiting to be resumed.")?;
        let (from, to) = match self.ends(&self.kept[i]) {
            (Some(a), Some(b), None) => (a.id.clone(), b.id.clone()),
            (.., Some("links")) => return Err("Link these chats again first, with tasks ticked.".into()),
            _ => return Err("Open both conversations again first.".into()),
        };
        if self.items.iter().any(|x| x.id == key && x.open()) {
            return Err("This task is already here.".into());
        }
        self.room_for_task(&from, &to)?;
        self.reserve(1)?;
        let task = self.kept.remove(i);
        // Closed when its chat ended.
        self.items.retain(|x| x.id != key);
        let mut item = Item::task(task.id, from, to, task.text);
        item.place = self.slot_of(&item.to[0]);
        item.resumed = true;
        item.progress = task
            .reports
            .into_iter()
            .map(|r| Progress { stage: r.stage, text: r.text, at: r.at, note: String::new() })
            .collect();
        self.items.insert(0, item);
        Ok(())
    }

    /// The press on a team's Resume takes up again what its chats had when
    /// they ended, without a new start of Plyloft.
    pub(super) fn release_held(&mut self) {
        let ours: Vec<String> = self.kept.iter().filter(|k| self.of_run(k)).map(|k| k.id.clone()).collect();
        self.kept.iter_mut().filter(|k| ours.contains(&k.id)).for_each(|k| k.held = false);
    }
    /// The open ones between the chats of the run that nothing holds back.
    #[cfg(any(test, target_os = "macos", windows))]
    pub(super) fn kept_ready(&self) -> Vec<String> {
        let ours = self.kept.iter().filter(|k| !k.held && k.open() && self.of_run(k));
        ours.filter(|k| self.ends(k).2.is_none()).map(|k| k.id.clone()).collect()
    }
    pub(super) fn waits_kept(&self, key: &str) -> bool {
        self.kept.iter().any(|k| k.id == key && k.open())
    }
    /// Whether a chat that ended had something in hand.
    pub(super) fn held_for(&self, conversation: &str) -> bool {
        self.kept.iter().any(|k| k.held && k.open() && k.to.conversation.as_deref() == Some(conversation))
    }
    /// How a finished task of last time ended.
    #[cfg(any(test, target_os = "macos", windows))]
    pub(super) fn kept_report(&self, key: &str) -> Option<(&'static str, String, Option<facts::TaskFacts>)> {
        let k = self.kept.iter().find(|k| k.id == key && !k.open())?;
        Some((word(&k.state)?, k.reports.last()?.text.clone(), k.folder()))
    }

    /// The person's press: what is left of last time, also with Connect off.
    /// What this run has in hand isn't that.
    pub(super) fn forget_work(&mut self) {
        self.kept.clear();
        // A run waiting to be resumed is of last time too.
        if self.run.as_ref().is_some_and(|r| !r.is_on()) {
            self.end_run();
        }
        self.forget_cards();
        self.proposals.retain(|p| p.who.is_none());
        self.hushed = false;
    }

    pub(super) fn drop_task(&mut self, key: &str) -> Result<()> {
        let before = self.kept.len();
        self.kept.retain(|k| k.held || !(k.id == key || (key == "*" && !k.open())));
        if self.kept.len() == before {
            return Err("This task is no longer in the list.".into());
        }
        Ok(())
    }

    /// For the orchestrator that gave them, once its conversation is back.
    #[cfg(any(test, target_os = "macos", windows))]
    pub(super) fn kept_view(&self, me: &str, room: &mut usize) -> Vec<serde_json::Value> {
        use serde_json::json;
        let mine = self.kept.iter().filter(|k| !k.held).filter(|k| self.open_as(&k.from).is_some_and(|p| p.id == me));
        let mut said = vec![];
        for k in mine {
            let to = self.open_as(&k.to).map(|p| &p.id);
            let state = if k.open() { "toResume" } else { word(&k.state).unwrap_or("uncertain") };
            let excerpt = |s: &str, n: usize| s.chars().take(n).collect::<String>();
            let entry = json!({"task":k.id,"to":to,"state":state,"beforeRestart":true,
                "untrustedText":excerpt(&k.text, 120),
                "untrustedReport":k.reports.last().map(|r| excerpt(&r.text, 300))});
            let Some(left) = room.checked_sub(entry.to_string().len() + 1) else { break };
            *room = left;
            said.push(entry);
        }
        said
    }
}

#[cfg(all(test, any(target_os = "macos", windows)))]
mod checks;
