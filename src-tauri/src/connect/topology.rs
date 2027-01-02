//! Which chats were linked, kept across a restart in Plyloft's app data.
//! Conversation IDs, the orchestrator mark, roles, links and the name the
//! person gave a chat. Never a title made from what was said in it, a message,
//! task, review, delegation or notice, and never in a repository.
//! Reading it opens no route: the person recreates the links or dismisses it.
use super::*;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

pub(super) const FILE: &str = "connect-teams.json";
const VERSION: u64 = 1;
const MAX_BYTES: u64 = 256 * 1024;
const MAX_WORKSPACES: usize = 50;
const MAX_CHATS: usize = 32;
const MAX_LINKS: usize = 64;
const RETRY: std::time::Duration = std::time::Duration::from_millis(if cfg!(test) { 20 } else { 2000 });

#[derive(Clone, Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(super) struct Team {
    saved_at: i64,
    chats: Vec<Chat>,
    links: Vec<Link>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Chat {
    conversation: String,
    provider: String,
    #[serde(default)]
    orchestrator: bool,
    #[serde(default)]
    role: Option<String>,
    /// Typed by the person with the pencil. Shown, never matched on.
    #[serde(default)]
    name: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Link {
    from: String,
    to: String,
    #[serde(default)]
    both: bool,
    topic: String,
    #[serde(default)]
    tasks_to: Option<String>,
    /// It had GitHub conditions, which are not kept. It is never recreated
    /// without them.
    #[serde(default)]
    checks: bool,
    /// It was paused. Named in the offer, and never recreated.
    #[serde(default)]
    paused: bool,
    /// In use until a CLI ended by itself. Kept for the next start, not on
    /// offer now, and forgotten when the person closes a chat it joined.
    #[serde(skip)]
    held: bool,
}
#[derive(Serialize)]
struct File<'a> {
    version: u64,
    workspaces: &'a BTreeMap<String, Team>,
}

impl Link {
    fn usable(&self) -> bool {
        !self.checks && !self.paused
    }
    fn pair(&self, a: &str, b: &str) -> bool {
        (self.from == a && self.to == b) || (self.from == b && self.to == a)
    }
}

impl Team {
    /// A hand-edited or damaged link is dropped, never repaired by guessing
    /// which chat or direction it meant. The others stay. Two entries for the
    /// same chat or pair contradict each other, so neither counts.
    fn sane(mut self) -> Option<Self> {
        if self.chats.len() > MAX_CHATS || self.links.len() > MAX_LINKS {
            return None;
        }
        let short = |s: &str, max| clean(s, max).is_ok_and(|c| c == s) && !s.chars().any(char::is_control);
        let line = |s: &str| short(s, 180);
        for chat in &mut self.chats {
            chat.name = chat.name.take().filter(|n| short(n, 256));
        }
        let all = self.chats.clone();
        self.chats.retain(|c| {
            Uuid::parse_str(&c.conversation).is_ok()
                && matches!(c.provider.as_str(), "Claude" | "Codex")
                && c.role.as_deref().is_none_or(line)
                && all.iter().filter(|o| o.conversation == c.conversation).count() == 1
        });
        let known = |id: &str| self.chats.iter().find(|c| c.conversation == id);
        let all = self.links.clone();
        self.links.retain(|l| {
            l.from != l.to
                && line(&l.topic)
                && known(&l.from).is_some()
                && known(&l.to).is_some()
                && all.iter().filter(|o| o.pair(&l.from, &l.to)).count() == 1
                && l.tasks_to.as_deref().is_none_or(|to| {
                    let giver = if to == l.from { &l.to } else { &l.from };
                    l.both
                        && (to == l.from || to == l.to)
                        && known(giver).is_some_and(|c| c.orchestrator)
                })
        });
        self.chats
            .retain(|c| self.links.iter().any(|l| l.from == c.conversation || l.to == c.conversation));
        (!self.links.is_empty()).then_some(self)
    }

    fn parse(value: &serde_json::Value) -> Option<Self> {
        fn each<T: serde::de::DeserializeOwned>(list: &serde_json::Value, max: usize) -> Option<Vec<T>> {
            let list = list.as_array().filter(|l| l.len() <= max)?;
            Some(list.iter().filter_map(|v| serde_json::from_value(v.clone()).ok()).collect())
        }
        Team {
            saved_at: value["savedAt"].as_i64().unwrap_or(0),
            chats: each(&value["chats"], MAX_CHATS)?,
            links: each(&value["links"], MAX_LINKS)?,
        }
        .sane()
    }
}

/// The one file, read once at startup. `path` is None in tests that don't
/// need it, when it can't be read safely and once Plyloft is quitting.
#[derive(Default)]
pub(super) struct Store(Mutex<Saved>);
#[derive(Default)]
struct Saved {
    path: Option<PathBuf>,
    /// The file doesn't hold `teams` yet: the last write failed.
    dirty: bool,
    retrying: bool,
    teams: BTreeMap<String, Team>,
}

fn read(path: &Path) -> std::result::Result<BTreeMap<String, Team>, &'static str> {
    use std::io::Read;
    let file = match std::fs::File::open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
        Err(_) => return Err("cannot be read"),
    };
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "cannot be read")?;
    if bytes.len() as u64 > MAX_BYTES {
        log::warn!("connect: the saved links are too large and are ignored");
        return Ok(BTreeMap::new());
    }
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
        log::warn!("connect: the saved links are damaged and are ignored");
        return Ok(BTreeMap::new());
    };
    if value["version"].as_u64().is_some_and(|v| v > VERSION) {
        return Err("come from a newer version");
    }
    let mut teams: Vec<(String, Team)> = value["workspaces"]
        .as_object()
        .into_iter()
        .flatten()
        .filter_map(|(ws, team)| {
            let named = clean(ws, 256).is_ok_and(|w| w == *ws);
            Some((ws.clone(), Team::parse(team).filter(|_| named)?))
        })
        .collect();
    teams.sort_by_key(|(_, t)| std::cmp::Reverse(t.saved_at));
    teams.truncate(MAX_WORKSPACES);
    Ok(teams.into_iter().collect())
}

impl Store {
    fn open(&self, path: PathBuf) {
        let mut saved = self.0.lock();
        match read(&path) {
            Ok(teams) => {
                saved.teams = teams;
                saved.path = Some(path);
            }
            // Leave the file alone rather than write over what we can't read.
            Err(why) => log::warn!("connect: the saved links {why}; links are not kept this time"),
        }
    }
    pub(super) fn team(&self, ws: &str) -> Option<Team> {
        self.0.lock().teams.get(ws).cloned()
    }
    /// The last chance for a write that failed, then none.
    pub(super) fn close(&self) {
        let mut saved = self.0.lock();
        saved.flush();
        saved.path = None;
    }
    /// A failed write would leave a link the person removed in the file. It
    /// is tried again apart, until it works or Plyloft quits.
    fn retry(self: &Arc<Self>) {
        let mut saved = self.0.lock();
        if !saved.dirty || saved.path.is_none() || std::mem::replace(&mut saved.retrying, true) {
            return;
        }
        drop(saved);
        let store = Arc::downgrade(self);
        let spawned = std::thread::Builder::new().name("connect-links".into()).spawn(move || {
            let mut wait = RETRY;
            loop {
                std::thread::sleep(wait);
                wait = (wait * 2).min(RETRY * 32);
                let Some(store) = store.upgrade() else { return };
                let mut saved = store.0.lock();
                saved.flush();
                if !saved.dirty || saved.path.is_none() {
                    saved.retrying = false;
                    return;
                }
            }
        });
        if spawned.is_err() {
            self.0.lock().retrying = false;
        }
    }
}

impl Saved {
    fn put(&mut self, ws: &str, team: Option<Team>) {
        if self.path.is_none() {
            return;
        }
        let same = match (&team, self.teams.get(ws)) {
            (None, None) => true,
            (Some(a), Some(b)) => a.chats == b.chats && a.links == b.links,
            _ => false,
        };
        if same {
            return self.flush();
        }
        match team {
            Some(team) => {
                self.teams.insert(ws.into(), team);
            }
            None => {
                self.teams.remove(ws);
            }
        }
        self.dirty = true;
        self.flush();
    }

    fn drop_oldest(&mut self) {
        let oldest = self.teams.iter().min_by_key(|(_, t)| t.saved_at);
        if let Some(key) = oldest.map(|(k, _)| k.clone()) {
            self.teams.remove(&key);
        }
    }

    /// Never a file the next start would refuse: the oldest teams go first.
    fn flush(&mut self) {
        let Some(path) = self.path.clone().filter(|_| self.dirty) else {
            return;
        };
        while self.teams.len() > MAX_WORKSPACES {
            self.drop_oldest();
        }
        let written = loop {
            let file = File { version: VERSION, workspaces: &self.teams };
            match serde_json::to_string_pretty(&file) {
                Ok(text) if text.len() as u64 > MAX_BYTES && !self.teams.is_empty() => self.drop_oldest(),
                Ok(text) => break crate::atomic::write_atomic_text(&path, &text),
                Err(error) => break Err(error.to_string()),
            }
        };
        self.dirty = written.is_err();
        if let Err(error) = written.as_ref().map_err(|e| e.as_str()) {
            if !self.retrying {
                log::warn!("connect: the links could not be saved yet: {error}");
            }
        }
    }
}

impl Hub {
    pub(crate) fn open_teams(&self, config_dir: &Path) {
        self.1.open(config_dir.join(FILE));
        self.5.open(config_dir.join(run::store::FILE));
        self.4.open(config_dir.join(work::FILE), &self.0, &self.5);
    }
    pub(crate) fn forget_workspace(&self, ws: &str) {
        let mut store = self.1 .0.lock();
        self.0.lock().remove(ws);
        store.put(ws, None);
        drop(store);
        self.1.retry();
        self.5.forget(ws);
        self.4.forget(ws);
    }
    /// Whether a team, or a line of cards, goes on by itself here.
    pub(crate) fn going_on(&self, ws: &str) -> bool {
        let rooms = self.0.lock();
        rooms.get(ws).is_some_and(|r| r.run.as_ref().is_some_and(|run| run.is_on()) || r.card_run.as_ref().is_some_and(|run| run.is_on()))
    }
    /// What a quit does, for one project: its team pauses, everything is
    /// saved, and the project is read again from there when it is back. Before
    /// its chats end, so that none of them is taken for closed by the person.
    pub(crate) fn put_down(&self, ws: &str) {
        {
            let mut rooms = self.0.lock();
            let Some(room) = rooms.get_mut(ws).filter(|r| r.loaded) else { return };
            // One that is finished stays so: there is nothing to stop.
            if !room.run.as_ref().is_some_and(run::Run::was_finished) {
                room.pause_run("person");
            }
            room.pause_cards("person");
        }
        self.remember(ws);
        self.5.save(&self.0);
        self.4.save(&self.0);
        self.0.lock().remove(ws);
    }
    /// The store lock is held from the picture to the write, so an older
    /// picture never lands over a newer one. No file is written under the
    /// lock that routing takes.
    pub(super) fn remember(&self, ws: &str) {
        let mut store = self.1 .0.lock();
        let team = {
            let rooms = self.0.lock();
            match rooms.get(ws) {
                Some(room) if room.loaded => room.team_now(),
                _ => return,
            }
        };
        store.put(ws, team);
        drop(store);
        self.1.retry();
    }
}

impl Action {
    /// The person's own consent, taken back or given: it doesn't need Connect
    /// on, and says whole what it changes.
    pub(super) fn of_run(&self) -> bool {
        matches!(
            self,
            Action::StartRun { .. }
                | Action::ClaimSlot { .. }
                | Action::JoinRun { .. }
                | Action::SlotState { .. }
                | Action::ChecksOk { .. }
                | Action::BringBack { .. }
                | Action::Unblock { .. }
                | Action::PauseRun
                | Action::ResumeRun { .. }
                | Action::EndRun
                | Action::StartCards { .. }
                | Action::CardStep { .. }
                | Action::PauseCards { .. }
                | Action::ResumeCards { .. }
                | Action::EndCards
        )
    }
    /// A cancelled task is this choice's doing.
    pub(super) fn ends_tasks(&self) -> bool {
        matches!(
            self,
            Action::Cancel { .. }
                | Action::Link { .. }
                | Action::Unlink { .. }
                | Action::Pause { .. }
                | Action::Orchestrate { .. }
                | Action::StopOrchestrating { .. }
        )
    }
    pub(super) fn shapes_team(&self) -> bool {
        matches!(
            self,
            Action::Role { .. }
                | Action::Names { .. }
                | Action::Link { .. }
                | Action::Unlink { .. }
                | Action::Pause { .. }
                | Action::RestoreLinks { .. }
                | Action::RetireCodex { .. }
                | Action::Orchestrate { .. }
                | Action::StopOrchestrating { .. }
                | Action::RestoreTeam
                | Action::DismissTeam
                | Action::Enable { enabled: false }
        )
    }
}

/// What the window shows of the saved team. The press is the person's consent,
/// so every link is listed whole. No conversation ID leaves here: `from`, `to`
/// and `tasksTo` are places in `chats`.
#[derive(Clone, Serialize)]
pub(super) struct Offer {
    chats: Vec<OfferChat>,
    links: Vec<OfferLink>,
    /// Whose proposal of cards that is still here, so it is named alike.
    pub(super) proposers: HashMap<String, usize>,
    #[serde(skip)]
    held: Vec<Chat>,
}
impl Offer {
    /// The same chat among the ones listed.
    pub(super) fn place(&self, who: &super::work::Who) -> Option<usize> {
        let id = who.conversation.as_deref()?;
        self.held.iter().position(|c| c.provider == who.provider && c.conversation == id)
    }
    /// Program and conversation of the ones the person gave no name.
    pub(super) fn unnamed(&self) -> Vec<(String, String)> {
        let unnamed = self.held.iter().filter(|c| c.name.is_none());
        unnamed.map(|c| (c.provider.clone(), c.conversation.clone())).collect()
    }
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OfferLink {
    from: usize,
    to: usize,
    both: bool,
    topic: String,
    tasks_to: Option<usize>,
    /// ready: one press recreates it now. waiting: a chat is missing. checks
    /// and paused: only the person can draw it again.
    state: &'static str,
}
#[derive(Clone, Serialize)]
struct OfferChat {
    /// Asks for its title (`names`), and says nothing else.
    key: String,
    id: Option<String>,
    provider: String,
    name: Option<String>,
    role: Option<String>,
    orchestrator: bool,
    state: &'static str,
}

impl Room {
    /// Only the same conversation counts, and only once it is identified:
    /// never a title, a folder or how recent a chat is.
    fn holder(&self, chat: &Chat) -> (&'static str, Option<&Peer>) {
        self.holder_of(&chat.provider, &chat.conversation)
    }
    pub(super) fn holder_of(&self, provider: &str, conversation: &str) -> (&'static str, Option<&Peer>) {
        let mut same = self.nodes.iter().filter(|p| {
            let is = |id: &Option<String>| id.as_deref() == Some(conversation);
            p.provider == provider && p.capable && (is(&p.thread) || is(&p.resume_source))
        });
        let Some(peer) = same.next() else {
            return ("missing", None);
        };
        if same.next().is_some() {
            return ("twice", None);
        }
        let identified = if peer.provider == "Claude" {
            !peer.pending_resume
        } else {
            peer.ready
        };
        match (peer.paused, identified) {
            (true, _) => ("paused", Some(peer)),
            (_, false) => ("unverified", Some(peer)),
            _ => ("open", Some(peer)),
        }
    }

    fn holders(&self, team: &Team) -> HashMap<String, String> {
        team.chats
            .iter()
            .filter_map(|c| match self.holder(c) {
                ("open", Some(p)) => Some((c.conversation.clone(), p.id.clone())),
                _ => None,
            })
            .collect()
    }

    /// A saved chat can stand under the ID it was resumed from.
    fn conversations(&self, key: &str) -> Vec<String> {
        let node = self.nodes.iter().find(|p| p.id == key);
        node.map_or(vec![], |p| {
            [&p.thread, &p.resume_source].into_iter().flatten().cloned().collect()
        })
    }

    /// Its CLI ended by itself: `/exit`, a crash, or the Mac shutting down
    /// before Plyloft. Only the person closing the tile forgets its links.
    pub(super) fn set_aside(&mut self, key: &str) {
        let ids = self.conversations(key);
        let Some(node) = self.nodes.iter().find(|p| p.id == key) else { return };
        let pty = node.pty.clone();
        if let Some(now) = self.team_now() {
            let saved = self.saved.get_or_insert_with(Team::default);
            for link in now.links {
                let joined = ids.contains(&link.from) || ids.contains(&link.to);
                if !joined || saved.links.iter().any(|l| l.pair(&link.from, &link.to)) {
                    continue;
                }
                for chat in &now.chats {
                    if chat.conversation != link.from && chat.conversation != link.to {
                        continue;
                    }
                    match saved.chats.iter_mut().find(|c| c.conversation == chat.conversation) {
                        Some(known) => known.clone_from(chat),
                        None => saved.chats.push(chat.clone()),
                    }
                }
                saved.links.push(Link { held: true, ..link });
            }
        }
        self.hold_work(key);
        self.ended.insert(pty, ids);
        self.remove(key);
    }

    /// The person closed the chat, or it went on to another conversation. Its
    /// links in use go, also those kept since a CLI ended. The offer stays:
    /// reopening a chat with Connect can need its tile closed first.
    pub(super) fn forget_chat(&mut self, pty: &str) -> bool {
        self.forget_as(pty, "closed")
    }
    /// It went on to another conversation.
    pub(super) fn leave_chat(&mut self, pty: &str) -> bool {
        self.forget_as(pty, "left")
    }
    fn forget_as(&mut self, pty: &str, why: &str) -> bool {
        let live = self.nodes.iter().find(|p| p.pty == pty).map(|p| p.id.clone());
        let slot = self.slot_at(pty);
        let leads = live.as_ref().is_some_and(|key| self.run_led_by(key).is_some());
        let ids = match &live {
            Some(key) => self.conversations(key),
            None => match self.ended.remove(pty) {
                Some(ids) => ids,
                None => return false,
            },
        };
        if let Some(key) = live {
            // The team waits for its orchestrator: Resume opens it again.
            if leads {
                self.hold_work(&key);
            }
            self.remove(&key);
        }
        self.slot_closed(slot, why);
        if !leads {
            self.forget_held(&ids);
        }
        if let Some(team) = &mut self.saved {
            team.links
                .retain(|l| !(l.held && (ids.contains(&l.from) || ids.contains(&l.to))));
        }
        true
    }

    /// Whether this chat ended while in a conversation other than `session`.
    pub(super) fn ended_elsewhere(&self, pty: &str, session: &str) -> bool {
        self.ended.get(pty).is_some_and(|ids| !ids.iter().any(|id| id == session))
    }

    /// A resumed Claude goes on under a new ID, and so do its saved links.
    /// Not while another tile holds the old one: which goes on is a guess.
    pub(super) fn follow_copy(&mut self, old: &str, new: &str) {
        let held = |id: &Option<String>| id.as_deref() == Some(old);
        if self.nodes.iter().filter(|p| held(&p.thread) || held(&p.resume_source)).count() > 1 {
            return;
        }
        let Some(team) = self.saved.as_mut() else { return };
        if team.chats.iter().any(|c| c.conversation == new) {
            return;
        }
        let ends = team.links.iter_mut().flat_map(|l| [Some(&mut l.from), Some(&mut l.to), l.tasks_to.as_mut()]);
        for id in ends.flatten().chain(team.chats.iter_mut().map(|c| &mut c.conversation)) {
            if id == old {
                *id = new.to_owned();
            }
        }
    }

    pub(super) fn dismiss_team(&mut self) {
        if let Some(team) = &mut self.saved {
            team.links.retain(|l| l.held);
        }
    }

    /// The person took the role back. The saved links with this chat stay on
    /// offer as plain ones, so a later press can't return the mark or a tick.
    pub(super) fn forget_lead(&mut self, key: &str) {
        let ids = self.conversations(key);
        let Some(team) = &mut self.saved else { return };
        for chat in team.chats.iter_mut().filter(|c| ids.contains(&c.conversation)) {
            chat.orchestrator = false;
        }
        for link in &mut team.links {
            let giver = match &link.tasks_to {
                Some(to) if *to == link.from => &link.to,
                Some(_) => &link.from,
                None => continue,
            };
            if ids.contains(giver) {
                link.tasks_to = None;
            }
        }
    }

    /// The role the person sets now, or clears, replaces the saved one.
    pub(super) fn settle_role(&mut self, key: &str, role: &Option<String>) {
        let ids = self.conversations(key);
        for chat in self.saved.iter_mut().flat_map(|t| &mut t.chats) {
            if ids.contains(&chat.conversation) {
                chat.role.clone_from(role);
            }
        }
    }

    /// So does the name, also when the person takes it away.
    pub(super) fn settle_name(&mut self, key: &str, name: &Option<String>) {
        let ids = self.conversations(key);
        for chat in self.saved.iter_mut().flat_map(|t| &mut t.chats) {
            if ids.contains(&chat.conversation) {
                chat.name.clone_from(name);
            }
        }
    }

    /// A link the person has drawn between two of those chats replaces the
    /// saved one for good, also if it is unticked, paused or removed later,
    /// and also when a chat was not checked yet.
    pub(super) fn settle_team(&mut self) {
        self.team = None;
        let Some(mut team) = self.saved.take() else {
            return;
        };
        team.links.retain(|l| self.outlives(&l.topic));
        for edge in &self.edges {
            let (a, b) = (self.conversations(&edge.from), self.conversations(&edge.to));
            team.links.retain(|l| {
                !(a.contains(&l.from) && b.contains(&l.to) || a.contains(&l.to) && b.contains(&l.from))
            });
        }
        let at = self.holders(&team);
        if team.links.is_empty() {
            return;
        }
        team.chats
            .retain(|c| team.links.iter().any(|l| l.from == c.conversation || l.to == c.conversation));
        // What is held isn't offered, nor a chat that only it joins.
        let shown: Vec<&Chat> = team
            .chats
            .iter()
            .filter(|c| {
                let joins = |l: &&Link| l.from == c.conversation || l.to == c.conversation;
                team.links.iter().filter(|l| !l.held).any(|l| joins(&l))
            })
            .collect();
        if shown.is_empty() {
            self.saved = Some(team);
            return;
        }
        let place = |id: &str| shown.iter().position(|c| c.conversation == id);
        self.team = Some(Offer {
            proposers: HashMap::new(),
            held: shown.iter().map(|c| (*c).clone()).collect(),
            links: team
                .links
                .iter()
                .filter(|l| !l.held)
                .filter_map(|l| {
                    Some(OfferLink {
                        from: place(&l.from)?,
                        to: place(&l.to)?,
                        both: l.both,
                        topic: l.topic.clone(),
                        tasks_to: l.tasks_to.as_deref().and_then(place),
                        state: match l {
                            l if l.checks => "checks",
                            l if l.paused => "paused",
                            l if at.contains_key(&l.from) && at.contains_key(&l.to) => "ready",
                            _ => "waiting",
                        },
                    })
                })
                .collect(),
            chats: shown
                .iter()
                .map(|c| {
                    let (state, peer) = self.holder(c);
                    OfferChat {
                        key: super::names::key(&c.provider, &c.conversation),
                        id: peer.map(|p| p.id.clone()),
                        provider: c.provider.clone(),
                        name: c.name.clone(),
                        role: c.role.clone(),
                        orchestrator: c.orchestrator,
                        state,
                    }
                })
                .collect(),
        });
        self.saved = Some(team);
    }

    /// One press. Fresh links between the chats open now, with no message,
    /// task, delegation or notice of before. The rest stays on offer.
    pub(super) fn restore_team(&mut self) -> Result<()> {
        if self.paused {
            return Err("Connect is off or paused.".into());
        }
        let mut team = self.saved.clone().ok_or("The saved links are no longer available.")?;
        let at = self.holders(&team);
        let (now_open, rest): (Vec<Link>, Vec<Link>) = team.links.into_iter().partition(|l| {
            !l.held
                && l.usable()
                && matches!((at.get(&l.from), at.get(&l.to)), (Some(a), Some(b))
                    if !self.edges.iter().any(|e| e.pair(a, b)))
        });
        if now_open.is_empty() {
            return Err("Open the same conversations again first.".into());
        }
        let mut gives = self.task_routes();
        gives.extend(now_open.iter().filter_map(|l| {
            let to = l.tasks_to.as_ref()?;
            let from = if *to == l.from { &l.to } else { &l.from };
            Some((at[from].clone(), at[to].clone()))
        }));
        if team::circle(gives) {
            return Err("Chats would give tasks in a circle with these links. Dismiss them and create the ones you want.".into());
        }
        for link in now_open {
            let mut edge = Edge::plain(
                at[&link.from].clone(),
                at[&link.to].clone(),
                link.both,
                link.topic.clone(),
            );
            edge.tasks_to = link.tasks_to.as_ref().map(|to| at[to].clone());
            self.edges.push(edge);
            for chat in &team.chats {
                if chat.conversation != link.from && chat.conversation != link.to {
                    continue;
                }
                let key = &at[&chat.conversation];
                if let Some(p) = self.nodes.iter_mut().find(|p| p.id == *key) {
                    p.orchestrator |= chat.orchestrator;
                    if p.role.is_none() {
                        p.role.clone_from(&chat.role);
                    }
                }
            }
        }
        team.links = rest;
        self.saved = (!team.links.is_empty()).then_some(team);
        Ok(())
    }

    /// An ended team doesn't come back, so its links aren't offered either.
    /// Where nobody can say whether it ended, they are kept.
    fn outlives(&self, topic: &str) -> bool {
        self.run.is_some() || self.run_unknown || topic != run::steps::TOPIC
    }

    #[cfg(test)]
    pub(super) fn outlives_for_tests(&self, topic: &str) -> bool {
        self.outlives(topic)
    }

    /// The links as they are, plus what is saved and still undecided.
    pub(super) fn team_now(&self) -> Option<Team> {
        // One conversation can be open in two tiles. It is one chat here, as
        // the linked tile has it.
        let linked = |p: &Peer| self.edges.iter().any(|e| e.from == p.id || e.to == p.id);
        let mut peers: Vec<&Peer> = self.nodes.iter().filter(|p| !p.pending_resume).collect();
        peers.sort_by_key(|p| !linked(p));
        let mut chats: Vec<Chat> = vec![];
        for p in peers {
            let Some(conversation) = p.thread.clone() else { continue };
            match chats.iter_mut().find(|c| c.conversation == conversation) {
                Some(known) => known.orchestrator |= p.orchestrator && linked(p),
                None => chats.push(Chat {
                    conversation,
                    provider: p.provider.clone(),
                    orchestrator: p.orchestrator,
                    role: p.role.clone(),
                    name: p.name.clone(),
                }),
            }
        }
        let thread = |key: &str| {
            let p = self.nodes.iter().find(|p| p.id == key && !p.pending_resume)?;
            p.thread.clone()
        };
        let mut links: Vec<Link> = self
            .edges
            .iter()
            .filter(|e| self.outlives(&e.topic))
            .filter_map(|e| {
                Some(Link {
                    from: thread(&e.from)?,
                    to: thread(&e.to)?,
                    both: e.both,
                    topic: e.topic.clone(),
                    tasks_to: match &e.tasks_to {
                        Some(to) => Some(thread(to)?),
                        None => None,
                    },
                    checks: !e.requirements.is_empty(),
                    paused: e.paused,
                    held: false,
                })
            })
            .collect();
        if let Some(saved) = &self.saved {
            // A resumed Claude can carry on under a new ID. Follow it.
            let at: HashMap<&str, String> = saved
                .chats
                .iter()
                .filter_map(|c| match self.holder(c) {
                    ("open", Some(p)) => Some((c.conversation.as_str(), p.thread.clone()?)),
                    _ => None,
                })
                .collect();
            let current = |id: &str| at.get(id).cloned().unwrap_or_else(|| id.to_owned());
            for chat in &saved.chats {
                let id = current(&chat.conversation);
                match chats.iter_mut().find(|c| c.conversation == id) {
                    Some(live) => {
                        live.orchestrator |= chat.orchestrator;
                        if live.role.is_none() {
                            live.role.clone_from(&chat.role);
                        }
                        if live.name.is_none() {
                            live.name.clone_from(&chat.name);
                        }
                    }
                    None => chats.push(Chat {
                        conversation: id,
                        ..chat.clone()
                    }),
                }
            }
            for link in saved.links.iter().filter(|l| self.outlives(&l.topic)) {
                let (from, to) = (current(&link.from), current(&link.to));
                if from != to && !links.iter().any(|l| l.pair(&from, &to)) {
                    links.push(Link {
                        held: false,
                        tasks_to: link.tasks_to.as_deref().map(current),
                        from,
                        to,
                        ..link.clone()
                    });
                }
            }
        }
        links.sort_by_key(|l| !l.usable());
        let mut pairs: Vec<Link> = vec![];
        for link in links {
            match pairs.iter_mut().find(|l| l.pair(&link.from, &link.to)) {
                // Two tiles of one conversation, both linked to this chat.
                Some(known) if known.tasks_to.is_none() && link.tasks_to.is_some() && link.usable() => *known = link,
                Some(_) => {}
                None if link.from != link.to => pairs.push(link),
                None => {}
            }
        }
        let mut links = pairs;
        links.truncate(MAX_LINKS);
        let mut keep: Vec<Chat> = vec![];
        links.retain(|l| {
            let new: Vec<&Chat> = chats
                .iter()
                .filter(|c| c.conversation == l.from || c.conversation == l.to)
                .filter(|c| !keep.iter().any(|k| k.conversation == c.conversation))
                .collect();
            if keep.len() + new.len() > MAX_CHATS {
                return false;
            }
            let new: Vec<Chat> = new.into_iter().cloned().collect();
            keep.extend(new);
            true
        });
        Team {
            saved_at: now(),
            chats: keep,
            links,
        }
        .sane()
    }
}

#[cfg(all(test, any(target_os = "macos", windows)))]
mod checks;
