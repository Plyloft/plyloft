//! What a team had in hand, kept across a restart in Plyloft's app data: its
//! tasks with their reports, and the cards an orchestrator proposed.
//!
//! Reading it back starts nothing. A task that was open waits as "to resume"
//! for the person's press, which queues it once more between the same two
//! conversations. No consent, delegation, decision or permission to wake a
//! chat is written here, nor a message or a review request. The texts are the
//! chats' own: data, never logged.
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
const MAX_PROPOSALS: usize = 10;
const MAX_TEXT: usize = 4000;
const PAUSE: Duration = Duration::from_millis(if cfg!(test) { 5 } else { 250 });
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
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Task {
    pub(super) id: String,
    pub(super) from: Who,
    pub(super) to: Who,
    text: String,
    /// The state it was in, in the room's own word.
    state: String,
    created: i64,
    #[serde(default)]
    received_at: Option<i64>,
    #[serde(default)]
    reports: Vec<Said>,
    #[serde(default)]
    facts: Option<Folder>,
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
    file: Option<String>,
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
}
#[derive(Clone, Debug, Serialize)]
struct End {
    id: Option<String>,
    name: Option<String>,
    provider: String,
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
    fn open(&self) -> bool {
        matches!(self.state.as_str(), "sent" | "received" | "accepted")
    }
    fn at(&self) -> i64 {
        self.reports.last().map(|r| r.at).or(self.received_at).unwrap_or(self.created)
    }
    fn sane(&self) -> bool {
        Uuid::parse_str(&self.id).is_ok()
            && self.from.sane()
            && self.to.sane()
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

fn parse(bytes: &[u8], now: i64) -> std::result::Result<(Works, usize), &'static str> {
    let value: serde_json::Value = serde_json::from_slice(bytes).map_err(|_| "not JSON")?;
    if value["version"].as_u64().is_some_and(|v| v > VERSION) {
        return Err("newer");
    }
    let all = value["workspaces"].as_object().ok_or("no projects in it")?;
    let mut odd = 0;
    let mut works: Vec<(String, Work)> = vec![];
    for (ws, work) in all {
        if !clean(ws, 256).is_ok_and(|w| w == *ws) {
            odd += 1;
            continue;
        }
        let (work, wrong) = Work::parse(work);
        odd += wrong;
        works.extend(work.bounded(now).map(|w| (ws.clone(), w)));
    }
    works.sort_by_key(|(_, w)| std::cmp::Reverse(w.saved_at));
    works.truncate(MAX_WORKSPACES);
    Ok((works.into_iter().collect(), odd))
}

/// Rung at every change of a room, so nothing has to remember to save.
#[derive(Clone)]
pub(super) struct Bell(Sender<()>);
impl Bell {
    pub(super) fn ring(&self) {
        let _ = self.0.send(());
    }
}

/// `path` is None in tests that don't need it, when the file has to be left
/// alone and once Plyloft is quitting.
#[derive(Default)]
pub(super) struct Store(Mutex<Saved>, std::sync::OnceLock<Bell>);
#[derive(Default)]
struct Saved {
    path: Option<PathBuf>,
    works: Works,
    trouble: Option<Trouble>,
    /// The file doesn't hold `works` yet: the last write failed.
    dirty: bool,
}
type Rooms = Mutex<HashMap<String, Room>>;

fn name_of(path: Option<PathBuf>) -> Option<String> {
    Some(path?.file_name()?.to_string_lossy().into_owned())
}

impl Store {
    fn read(path: &Path) -> (Works, Option<Trouble>) {
        let unread = || (Works::new(), Some(Trouble { why: "unread", file: None }));
        let aside = |why: &str| match crate::atomic::set_aside_unreadable(path, why) {
            Ok(None) => (Works::new(), None),
            Ok(kept) => (Works::new(), Some(Trouble { why: "damaged", file: name_of(kept) })),
            Err(_) => unread(),
        };
        match std::fs::metadata(path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return (Works::new(), None),
            Ok(meta) if meta.is_file() && meta.len() > MAX_BYTES as u64 => return aside("too large"),
            Ok(meta) if meta.is_file() => {}
            _ => return unread(),
        }
        let Ok(bytes) = std::fs::read(path) else { return unread() };
        match parse(&bytes, now()) {
            Ok((works, 0)) => (works, None),
            // What is readable goes on, and the whole of it is kept as it was.
            Ok((works, _)) => match crate::atomic::keep_unreadable_copy(path, &bytes) {
                Ok(kept) => (works, Some(Trouble { why: "partly", file: name_of(Some(kept)) })),
                Err(_) => unread(),
            },
            Err("newer") => (Works::new(), Some(Trouble { why: "newer", file: None })),
            Err(why) => aside(why),
        }
    }

    pub(super) fn open(self: &Arc<Self>, path: PathBuf, rooms: &Arc<Rooms>) {
        {
            let mut saved = self.0.lock();
            (saved.works, saved.trouble) = Self::read(&path);
            // Leave alone what can't be read rather than write over it.
            let alone = saved.trouble.as_ref().is_some_and(|t| matches!(t.why, "unread" | "newer"));
            saved.path = (!alone).then_some(path);
            if let Some(trouble) = &saved.trouble {
                log::warn!("connect: the tasks of last time are not all here ({})", trouble.why);
            }
        }
        let (tx, rx) = channel();
        if self.1.set(Bell(tx)).is_err() {
            return;
        }
        let (store, rooms) = (Arc::downgrade(self), Arc::downgrade(rooms));
        let _ = std::thread::Builder::new().name("connect-work".into()).spawn(move || {
            let mut dirty = false;
            loop {
                if dirty {
                    if rx.recv_timeout(RETRY) == Err(RecvTimeoutError::Disconnected) {
                        return;
                    }
                } else if rx.recv().is_err() {
                    return;
                }
                std::thread::sleep(PAUSE);
                while rx.try_recv().is_ok() {}
                let (Some(store), Some(rooms)) = (store.upgrade(), rooms.upgrade()) else { return };
                dirty = store.save(&rooms);
            }
        });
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

    /// Held from the picture to the write, so an older picture never lands
    /// over a newer one. True: it has to be tried again.
    pub(super) fn save(&self, rooms: &Rooms) -> bool {
        let mut saved = self.0.lock();
        if saved.path.is_none() {
            return false;
        }
        let t = now();
        let pictures: Vec<(String, Option<Work>)> = {
            let rooms = rooms.lock();
            rooms.iter().filter(|(_, r)| r.loaded).map(|(ws, r)| (ws.clone(), r.work_now(t))).collect()
        };
        for (ws, work) in pictures {
            saved.put(ws, work);
        }
        saved.flush();
        saved.dirty
    }
    pub(super) fn close(&self, rooms: &Rooms) {
        self.save(rooms);
        self.0.lock().path = None;
    }
    pub(super) fn forget(&self, ws: &str) {
        let mut saved = self.0.lock();
        saved.put(ws.into(), None);
        saved.flush();
        if saved.dirty {
            if let Some(bell) = self.bell() {
                bell.ring();
            }
        }
    }
}

impl Saved {
    fn put(&mut self, ws: String, work: Option<Work>) {
        let same = match (&work, self.works.get(&ws)) {
            (None, None) => true,
            (Some(a), Some(b)) => a.tasks == b.tasks && a.proposals == b.proposals,
            _ => false,
        };
        if same || self.path.is_none() {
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

    fn flush(&mut self) {
        let Some(path) = self.path.clone().filter(|_| self.dirty) else { return };
        while self.works.len() > MAX_WORKSPACES {
            let oldest = self.works.iter().min_by_key(|(_, w)| w.saved_at).map(|(ws, _)| ws.clone());
            self.works.remove(&oldest.unwrap_or_default());
        }
        let written = loop {
            match serde_json::to_string_pretty(&File { version: VERSION, workspaces: &self.works }) {
                Ok(text) if text.len() > MAX_BYTES && !self.works.is_empty() => self.shrink(text.len() - MAX_BYTES),
                Ok(text) => break crate::atomic::write_atomic_text(&path, &text),
                Err(error) => break Err(error.to_string()),
            }
        };
        self.dirty = written.is_err();
        if let Err(error) = written {
            log::warn!("connect: the tasks could not be saved yet: {error}");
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
            }),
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
        Work { saved_at: now, tasks, proposals }.bounded(now)
    }

    /// Once, before anything can happen in the room.
    pub(super) fn load_work(&mut self, work: Work) {
        self.kept = work.tasks;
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

    /// The two chats of a task, open again, and what a press still misses.
    fn ends(&self, task: &Task) -> (Option<&Peer>, Option<&Peer>, Option<&'static str>) {
        let (from, to) = (self.open_as(&task.from), self.open_as(&task.to));
        let needs = match (from, to) {
            (Some(a), Some(b)) => (!self.takes_tasks(&a.id, &b.id)).then_some("links"),
            _ if task.from.conversation.is_none() || task.to.conversation.is_none() => Some("unknown"),
            _ => Some("chats"),
        };
        (from, to, needs)
    }

    pub(super) fn settle_work(&mut self) {
        let end = |who: &Who, peer: Option<&Peer>| End {
            id: peer.map(|p| p.id.clone()),
            name: who.name.clone(),
            provider: who.provider.clone(),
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
                }
            })
            .collect();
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
        if self.items.iter().any(|x| x.id == key) {
            return Err("This task is already here.".into());
        }
        self.room_for_task(&from, &to)?;
        self.reserve(1)?;
        let task = self.kept.remove(i);
        let mut item = Item::task(task.id, from, to, task.text);
        item.resumed = true;
        item.progress = task
            .reports
            .into_iter()
            .map(|r| Progress { stage: r.stage, text: r.text, at: r.at, note: String::new() })
            .collect();
        self.items.insert(0, item);
        Ok(())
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
    #[cfg(any(test, target_os = "macos"))]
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

#[cfg(all(test, target_os = "macos"))]
mod checks;
