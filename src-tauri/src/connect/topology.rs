//! Which chats were linked, kept across a restart in Plyloft's app data.
//! Conversation IDs, the orchestrator mark, roles and links only. Never a
//! message, task, review, delegation or notice, and never in a repository.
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

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(super) struct Team {
    #[serde(default)]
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
}
#[derive(Serialize)]
struct File<'a> {
    version: u64,
    workspaces: &'a BTreeMap<String, Team>,
}

impl Link {
    fn pair(&self, a: &str, b: &str) -> bool {
        (self.from == a && self.to == b) || (self.from == b && self.to == a)
    }
}

impl Team {
    /// A hand-edited or damaged entry is dropped whole, never repaired by
    /// guessing which chat or direction it meant.
    fn valid(&self) -> bool {
        let line = |s: &str| clean(s, 180).is_ok_and(|c| c == s) && !s.chars().any(char::is_control);
        let known = |id: &str| self.chats.iter().find(|c| c.conversation == id);
        !self.links.is_empty()
            && self.links.len() <= MAX_LINKS
            && self.chats.len() <= MAX_CHATS
            && self.chats.iter().enumerate().all(|(i, c)| {
                Uuid::parse_str(&c.conversation).is_ok()
                    && matches!(c.provider.as_str(), "Claude" | "Codex")
                    && c.role.as_deref().is_none_or(line)
                    && !self.chats[..i].iter().any(|o| o.conversation == c.conversation)
            })
            && self.links.iter().enumerate().all(|(i, l)| {
                l.from != l.to
                    && line(&l.topic)
                    && known(&l.from).is_some()
                    && known(&l.to).is_some()
                    && !self.links[..i].iter().any(|o| o.pair(&l.from, &l.to))
                    && l.tasks_to.as_deref().is_none_or(|to| {
                        let giver = if to == l.from { &l.to } else { &l.from };
                        l.both
                            && (to == l.from || to == l.to)
                            && known(giver).is_some_and(|c| c.orchestrator)
                    })
            })
    }
}

/// The one file, read once at startup. `path` is None in tests that don't
/// need it, when it can't be read safely and once Plyloft is quitting.
#[derive(Default)]
pub(super) struct Store(Mutex<Saved>);
#[derive(Default)]
struct Saved {
    path: Option<PathBuf>,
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
            let team: Team = serde_json::from_value(team.clone()).ok()?;
            (clean(ws, 256).is_ok_and(|w| w == *ws) && team.valid()).then(|| (ws.clone(), team))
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
    pub(super) fn close(&self) {
        self.0.lock().path = None;
    }
}

impl Saved {
    fn put(&mut self, ws: &str, team: Option<Team>) {
        let Some(path) = self.path.clone() else {
            return;
        };
        let same = match (&team, self.teams.get(ws)) {
            (None, None) => true,
            (Some(a), Some(b)) => a.chats == b.chats && a.links == b.links,
            _ => false,
        };
        if same {
            return;
        }
        match team {
            Some(team) => {
                self.teams.insert(ws.into(), team);
            }
            None => {
                self.teams.remove(ws);
            }
        }
        while self.teams.len() > MAX_WORKSPACES {
            let oldest = self.teams.iter().min_by_key(|(_, t)| t.saved_at);
            let Some(key) = oldest.map(|(k, _)| k.clone()) else {
                break;
            };
            self.teams.remove(&key);
        }
        let file = File {
            version: VERSION,
            workspaces: &self.teams,
        };
        if let Err(error) = crate::atomic::write_atomic_json(&path, &file) {
            log::warn!("connect: the links could not be saved: {error}");
        }
    }
}

impl Hub {
    pub(crate) fn open_teams(&self, config_dir: &Path) {
        self.1.open(config_dir.join(FILE));
    }
    pub(crate) fn forget_workspace(&self, ws: &str) {
        let mut store = self.1 .0.lock();
        self.0.lock().remove(ws);
        store.put(ws, None);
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
    }
}

impl Action {
    pub(super) fn shapes_team(&self) -> bool {
        matches!(
            self,
            Action::Role { .. }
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

/// What the window shows of the saved team. No conversation ID leaves here.
#[derive(Clone, Serialize)]
pub(super) struct Offer {
    chats: Vec<OfferChat>,
    /// Links one press recreates now, links still waiting for a chat, and
    /// links the person draws again because of their GitHub conditions.
    ready: usize,
    waiting: usize,
    checks: usize,
}
#[derive(Clone, Serialize)]
struct OfferChat {
    id: Option<String>,
    provider: String,
    role: Option<String>,
    orchestrator: bool,
    state: &'static str,
}

impl Room {
    /// Only the same conversation counts, and only once it is identified:
    /// never a title, a folder or how recent a chat is.
    fn holder(&self, chat: &Chat) -> (&'static str, Option<&Peer>) {
        let mut same = self.nodes.iter().filter(|p| {
            let is = |id: &Option<String>| id.as_deref() == Some(&chat.conversation);
            p.provider == chat.provider && p.capable && (is(&p.thread) || is(&p.resume_source))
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

    /// A link the person has drawn between two of those chats replaces the
    /// saved one for good, also if it is unticked, paused or removed later,
    /// and also when a chat was not checked yet.
    pub(super) fn settle_team(&mut self) {
        self.team = None;
        let Some(mut team) = self.saved.take() else {
            return;
        };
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
        let ready = |l: &&Link| at.contains_key(&l.from) && at.contains_key(&l.to);
        let checks = team.links.iter().filter(|l| l.checks).count();
        let usable = team.links.iter().filter(|l| !l.checks).filter(ready).count();
        self.team = Some(Offer {
            ready: usable,
            waiting: team.links.len() - checks - usable,
            checks,
            chats: team
                .chats
                .iter()
                .map(|c| {
                    let (state, peer) = self.holder(c);
                    OfferChat {
                        id: peer.map(|p| p.id.clone()),
                        provider: c.provider.clone(),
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
            !l.checks
                && matches!((at.get(&l.from), at.get(&l.to)), (Some(a), Some(b))
                    if !self.edges.iter().any(|e| e.pair(a, b)))
        });
        if now_open.is_empty() {
            return Err("Open the same conversations again first.".into());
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

    /// The links as they are, plus what is saved and still undecided.
    fn team_now(&self) -> Option<Team> {
        let mut chats: Vec<Chat> = self
            .nodes
            .iter()
            .filter(|p| !p.pending_resume)
            .filter_map(|p| {
                Some(Chat {
                    conversation: p.thread.clone()?,
                    provider: p.provider.clone(),
                    orchestrator: p.orchestrator,
                    role: p.role.clone(),
                })
            })
            .collect();
        let thread = |key: &str| {
            let p = self.nodes.iter().find(|p| p.id == key && !p.pending_resume)?;
            p.thread.clone()
        };
        let mut links: Vec<Link> = self
            .edges
            .iter()
            .filter(|e| !e.paused)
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
                    }
                    None => chats.push(Chat {
                        conversation: id,
                        ..chat.clone()
                    }),
                }
            }
            for link in &saved.links {
                let (from, to) = (current(&link.from), current(&link.to));
                if from != to && !links.iter().any(|l| l.pair(&from, &to)) {
                    links.push(Link {
                        tasks_to: link.tasks_to.as_deref().map(current),
                        from,
                        to,
                        ..link.clone()
                    });
                }
            }
        }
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
        let team = Team {
            saved_at: now(),
            chats: keep,
            links,
        };
        team.valid().then_some(team)
    }
}

#[cfg(all(test, target_os = "macos"))]
mod checks;
