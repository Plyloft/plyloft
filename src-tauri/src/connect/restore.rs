//! A Continue on may remember topology for an explicit new link. The offer
//! never carries a message, task, review, delegation or transport permission.
//! The orchestrator mark, the role and who takes tasks come back only with a
//! press that names them, checked again at that press.
use super::*;

#[derive(Clone, Serialize)]
pub(super) struct RestoreOffer {
    id: String,
    source: String,
    links: Vec<PreviousLink>,
    /// The source was an orchestrator when it ended.
    orchestrator: bool,
    /// The role the person had typed for it.
    role: Option<String>,
    #[serde(skip)]
    source_epoch: u64,
    #[serde(skip)]
    source_thread: String,
    #[serde(skip)]
    cwd: String,
    #[serde(skip)]
    account: Option<String>,
    #[serde(skip)]
    ended: bool,
    #[serde(skip)]
    created: i64,
    target: Option<RestoreTarget>,
}

#[derive(Clone, Serialize)]
struct PreviousLink {
    requirements: Vec<Requirement>,
    id: String,
    counterpart: String,
    outgoing: bool,
    both: bool,
    topic: String,
    /// Who took tasks on it: "counterpart", or "chat" for the one that moved.
    tasks: Option<&'static str>,
    #[serde(skip)]
    epoch: u64,
}

impl PreviousLink {
    fn tasks_of(edge: &Edge, source: &str) -> Option<&'static str> {
        edge.tasks_to.as_ref().map(|to| if to == source { "chat" } else { "counterpart" })
    }
}

#[derive(Clone, Serialize, PartialEq)]
struct RestoreTarget {
    id: String,
    #[serde(skip)]
    epoch: u64,
    #[serde(skip)]
    pending_resume: bool,
}

impl RestoreOffer {
    fn matches_target(&self, p: &Peer) -> bool {
        p.id != self.source
            && p.provider == "Claude"
            && p.account == self.account
            && p.cwd == self.cwd
            && p.resume_source.as_deref() == Some(&self.source_thread)
    }
}

impl Room {
    /// Capture while the original node still owns its existing links. The
    /// Continue on caller will only show this offer for the replacement it
    /// actually started, and supplying the offer itself grants nothing.
    pub(super) fn remember_links(&mut self, pty: &str, to: Option<String>) -> Result<()> {
        let source = self
            .nodes
            .iter()
            .find(|p| p.pty == pty)
            .ok_or("Session ended.")?;
        let source = self.active(&source.id)?;
        let account = to.filter(|s| !s.is_empty() && s != crate::ai_accounts::MAIN_ID);
        if source.provider != "Claude"
            || !source.capable
            || source.pending_resume
            || source.account == account
        {
            return Err("The session cannot offer previous links.".into());
        }
        let source_thread = source
            .thread
            .clone()
            .ok_or("The conversation is not verified yet.")?;
        let links = self
            .edges
            .iter()
            .filter_map(|edge| {
                let outgoing = edge.from == source.id;
                if edge.paused || (!outgoing && edge.to != source.id) {
                    return None;
                }
                let counterpart = self
                    .active(if outgoing { &edge.to } else { &edge.from })
                    .ok()?;
                Some(PreviousLink {
                    requirements: edge.requirements.clone(),
                    id: edge.id.clone(),
                    counterpart: counterpart.id.clone(),
                    outgoing,
                    both: edge.both,
                    topic: edge.topic.clone(),
                    tasks: PreviousLink::tasks_of(edge, &source.id),
                    epoch: counterpart.epoch,
                })
            })
            .collect::<Vec<_>>();
        let source_id = source.id.clone();
        let offer = RestoreOffer {
            id: id(),
            source: source_id.clone(),
            links,
            orchestrator: source.orchestrator,
            role: source.role.clone(),
            source_epoch: source.epoch,
            source_thread,
            cwd: source.cwd.clone(),
            account,
            ended: false,
            created: now(),
            target: None,
        };
        // Each live source may have at most one offer. Supersede any offer
        // for which this is already the account's replacement.
        self.restores.retain(|r| {
            r.source != source_id && !r.target.as_ref().is_some_and(|t| t.id == source_id)
        });
        if !offer.links.is_empty() {
            if self.restores.len() >= MAX_ITEMS {
                self.restores.remove(0);
            }
            self.restores.push(offer);
        }
        self.changed();
        Ok(())
    }

    /// Run just before removal of the old session, while its links and
    /// identity can still be checked. A source revoked in the meantime
    /// cannot carry links into the offer.
    pub(super) fn finish_restore_source(&mut self, source: &str) {
        self.prune_restores(now());
        for offer in &mut self.restores {
            if offer.source == source {
                offer.ended = true;
            }
        }
    }

    pub(super) fn prune_restores(&mut self, t: i64) -> bool {
        if !self.enabled || self.paused {
            let changed = !self.restores.is_empty();
            self.restores.clear();
            return changed;
        }
        let mut changed = false;
        let old_len = self.restores.len();
        let nodes = &self.nodes;
        let edges = &self.edges;
        self.restores.retain_mut(|offer| {
            if t < offer.created || t >= offer.created + TTL {
                return false;
            }
            if offer.ended {
                if nodes.iter().any(|p| p.id == offer.source) {
                    return false;
                }
                let mut candidates = nodes.iter().filter(|p| offer.matches_target(p));
                let candidate = candidates.next();
                if candidates.next().is_some() {
                    return false;
                }
                if let Some(target) = candidate {
                    if target.paused || !target.capable {
                        return false;
                    }
                    if let Some(bound) = &offer.target {
                        // A resumed Claude may first identify its copy under
                        // a different UUID, incrementing the identity epoch.
                        let identified = bound.pending_resume && !target.pending_resume;
                        if bound.id != target.id
                            || (bound.epoch != target.epoch
                                && !(identified && target.epoch == bound.epoch + 1))
                        {
                            return false;
                        }
                    }
                    let bound = Some(RestoreTarget {
                        id: target.id.clone(),
                        epoch: target.epoch,
                        pending_resume: target.pending_resume,
                    });
                    changed |= offer.target != bound;
                    offer.target = bound;
                } else if offer.target.is_some() {
                    return false;
                }
            } else if let Some(source) = nodes.iter().find(|p| {
                p.id == offer.source
                    && !p.paused
                    && p.capable
                    && p.epoch == offer.source_epoch
                    && p.thread.as_deref() == Some(&offer.source_thread)
            }) {
                // What the person takes back before the switch stays so.
                offer.orchestrator = source.orchestrator;
                offer.role.clone_from(&source.role);
            } else {
                return false;
            }
            let old = offer.links.len();
            offer.links.retain_mut(|link| {
                let peer_valid = nodes
                    .iter()
                    .any(|p| p.id == link.counterpart && !p.paused && p.epoch == link.epoch);
                if !peer_valid {
                    return false;
                }
                let before = link.tasks;
                if !offer.ended {
                    link.tasks = edges
                        .iter()
                        .find(|e| e.id == link.id)
                        .and_then(|e| PreviousLink::tasks_of(e, &offer.source));
                } else if link.tasks == Some("chat")
                    && !nodes.iter().any(|p| p.id == link.counterpart && p.orchestrator)
                {
                    // The other chat gives no tasks any more.
                    link.tasks = None;
                }
                changed |= link.tasks != before;
                if offer.ended {
                    // A newly made link (including a manual one) supersedes
                    // the offer for this pair and must never be overwritten.
                    !offer.target.as_ref().is_some_and(|target| {
                        edges.iter().any(|e| e.pair(&target.id, &link.counterpart))
                    })
                } else {
                    edges.iter().any(|e| e.id == link.id && !e.paused)
                }
            });
            changed |= offer.links.len() != old;
            !offer.links.is_empty()
        });
        changed || self.restores.len() != old_len
    }

    /// `team`: also the orchestrator mark, the role and who takes tasks.
    pub(super) fn restore_links(&mut self, offer_id: &str, target_id: &str, team: bool) -> Result<()> {
        let offer = self
            .restores
            .iter()
            .find(|r| r.id == offer_id)
            .cloned()
            .ok_or("The previous links are no longer available.")?;
        let target = self.active(target_id)?;
        if !offer.ended
            || !offer.matches_target(target)
            || !target.capable
            || target.pending_resume
            || !offer
                .target
                .as_ref()
                .is_some_and(|bound| bound.id == target.id && bound.epoch == target.epoch)
        {
            return Err("Wait until Connect has verified the resumed conversation.".into());
        }
        for link in &offer.links {
            let peer = self.active(&link.counterpart)?;
            if peer.epoch != link.epoch || self.edges.iter().any(|e| e.pair(target_id, &peer.id)) {
                return Err("A previous link changed. Check the latest state.".into());
            }
        }
        if team {
            let mut gives = self.task_routes();
            for link in &offer.links {
                let there = &link.counterpart;
                gives.extend(match link.tasks {
                    None => None,
                    // Both ends as in a choice of the person's: a two-way link,
                    // tools at both, and the mark on the one that gives.
                    Some(_) if !link.both || self.active(there).map(|p| !p.capable || p.pending_resume)? => {
                        return Err("A chat can't take tasks as before. Restore the links only, then choose its tasks again.".into());
                    }
                    Some("chat") if self.active(there)?.orchestrator => Some((there.clone(), target_id.to_owned())),
                    Some("counterpart") if offer.orchestrator => Some((target_id.to_owned(), there.clone())),
                    Some(_) => return Err("The orchestrator changed. Check the latest state.".into()),
                });
            }
            if super::team::circle(gives) {
                return Err("Chats would give tasks in a circle with these links. Restore the links only, then choose the tasks again.".into());
            }
            if let Some(p) = self.nodes.iter_mut().find(|p| p.id == target_id) {
                p.orchestrator |= offer.orchestrator;
                if p.role.is_none() {
                    p.role.clone_from(&offer.role);
                }
            }
        }
        // All links were validated before any mutation. Fresh identifiers
        // and no grants keep old requests and decisions closed.
        for link in offer.links {
            let tasks_to = link.tasks.filter(|_| team).map(|who| {
                if who == "chat" { target_id.to_owned() } else { link.counterpart.clone() }
            });
            let (from, to) = if link.outgoing {
                (target_id.to_owned(), link.counterpart)
            } else {
                (link.counterpart, target_id.to_owned())
            };
            self.edges.push(Edge {
                requirements: link.requirements,
                id: id(),
                from,
                to,
                both: link.both,
                topic: link.topic,
                paused: false,
                delegate: None,
                remaining: 0,
                in_flight: None,
                until: 0,
                wake: 0,
                wake_until: 0,
                tasks_to,
            });
        }
        self.restores.retain(|r| r.id != offer_id);
        self.changed();
        Ok(())
    }

    pub(super) fn dismiss_restore(&mut self, offer_id: &str) -> Result<()> {
        self.restores.retain(|r| r.id != offer_id);
        self.changed();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn remembered() -> (Room, String) {
        let mut room = super::super::tests::fixture();
        super::super::tests::link(
            &mut room,
            "d",
            "a",
            Some("1111111111111111111111111111111111111111"),
        );
        super::super::tests::link(&mut room, "a", "f", None);
        room.edges[1].both = false;
        room.edges[0].wake = 6;
        room.edges[0].wake_until = now() + TTL;
        room.remember_links("pty-a", Some("work".into())).unwrap();
        let offer = room.restores[0].id.clone();
        (room, offer)
    }

    fn replace(room: &mut Room) {
        let mut replacement = room.peer("a").unwrap().clone();
        replacement.id = "new".into();
        replacement.pty = "pty-new".into();
        replacement.account = Some("work".into());
        replacement.resume_source = replacement.thread.clone();
        replacement.pending_resume = true;
        replacement.ready = false;
        room.remove("a");
        room.nodes.push(replacement);
        room.prune_restores(now());
    }

    #[test]
    fn restored_links_are_fresh_in_their_original_directions_and_never_granted() {
        let (mut room, offer) = remembered();
        let originals = room.edges.clone();
        let item = room
            .post(
                "d".into(),
                vec!["a".into()],
                "Review?".into(),
                "1111111111111111111111111111111111111111".into(),
                true,
                true,
            )
            .unwrap();
        replace(&mut room);
        assert!(room.edges.is_empty());
        assert_eq!(room.items[0].status, "cancelled");
        assert_eq!(room.items[0].id, item);
        assert!(room.restore_links(&offer, "new", false).is_err());
        let copied = id();
        assert!(room.observe_claude("new", Some("work"), &copied));
        room.prune_restores(now());
        room.restore_links(&offer, "new", false).unwrap();
        assert!(room.restores.is_empty());
        assert_eq!(room.edges.len(), 2);
        assert!(room.edges[0].both && room.edges[0].from == "d" && room.edges[0].to == "new");
        assert!(!room.edges[1].both && room.edges[1].from == "new" && room.edges[1].to == "f");
        assert!(room
            .edges
            .iter()
            .zip(originals)
            .all(|(fresh, old)| fresh.id != old.id
                && fresh.topic == old.topic
                && fresh.delegate.is_none()
                && fresh.wake == 0));
        assert_eq!(room.items[0].status, "cancelled");
        assert!(room.restore_links(&offer, "new", false).is_err());
    }

    #[test]
    fn pausing_or_removing_a_counterpart_revokes_its_offer_even_after_resume() {
        let (mut room, offer) = remembered();
        room.control(Action::Pause {
            id: "f".into(),
            paused: true,
        })
        .unwrap();
        room.control(Action::Pause {
            id: "f".into(),
            paused: false,
        })
        .unwrap();
        replace(&mut room);
        assert_eq!(room.restores[0].links.len(), 1);
        room.remove("d");
        room.prune_restores(now());
        assert!(room.restore_links(&offer, "new", false).is_err());
    }

    #[test]
    fn wrong_target_or_manual_link_cannot_be_overwritten() {
        let (mut room, offer) = remembered();
        replace(&mut room);
        let copied = id();
        room.observe_claude("new", Some("work"), &copied);
        room.prune_restores(now());
        assert!(room.restore_links(&offer, "b", false).is_err());
        super::super::tests::link(&mut room, "new", "d", None);
        room.prune_restores(now());
        room.restore_links(&offer, "new", false).unwrap();
        assert_eq!(room.edges[0].from, "new");
        assert_eq!(room.edges[0].to, "d");
    }

    #[test]
    fn pause_all_or_expiry_clears_the_offer() {
        let (mut room, _) = remembered();
        replace(&mut room);
        room.control(Action::Pause {
            id: "*".into(),
            paused: true,
        })
        .unwrap();
        room.prune_restores(now());
        assert!(room.restores.is_empty());
        let (mut room, _) = remembered();
        room.prune_restores(now() + TTL);
        assert!(room.restores.is_empty());
    }

    /// `a` leads and gives `d` a task. `f` leads `a`.
    #[cfg(any(target_os = "macos", windows))] // an orchestrator needs Connect tools
    fn led() -> (Room, String) {
        let mut room = super::super::tests::fixture();
        let lead = |room: &mut Room, id: &str, to: &str| {
            room.control(Action::Orchestrate {
                id: id.into(),
                topic: "Team work".into(),
                links: vec![Member { id: to.into(), tasks: true }],
            })
            .unwrap();
        };
        lead(&mut room, "a", "d");
        lead(&mut room, "f", "a");
        room.control(Action::Role { id: "a".into(), role: Some("Lead".into()) }).unwrap();
        room.assign("a", vec!["d".into()], "Fix the test").unwrap();
        room.remember_links("pty-a", Some("work".into())).unwrap();
        let offer = room.restores[0].id.clone();
        (room, offer)
    }
    fn moved(room: &mut Room) {
        replace(room);
        room.nodes.last_mut().unwrap().orchestrator = false;
        room.nodes.last_mut().unwrap().role = None;
        assert!(room.observe_claude("new", Some("work"), &id()));
        room.prune_restores(now());
    }

    #[cfg(any(target_os = "macos", windows))] // an orchestrator needs Connect tools
    #[test]
    fn one_press_brings_back_the_role_and_who_takes_tasks_but_no_task() {
        let (mut room, offer) = led();
        moved(&mut room);
        // Nothing by itself.
        assert!(!room.peer("new").unwrap().orchestrator && room.edges.is_empty());
        room.control(Action::RestoreLinks { id: offer, target: "new".into(), team: true }).unwrap();
        let new = room.peer("new").unwrap();
        assert!(new.orchestrator && new.role.as_deref() == Some("Lead"));
        assert!(room.takes_tasks("new", "d") && room.takes_tasks("f", "new"));
        assert!(room.edges.iter().all(|e| e.delegate.is_none() && e.wake == 0));
        assert_eq!(room.items.len(), 1);
        assert_eq!(room.items[0].status, "cancelled");
    }

    #[cfg(any(target_os = "macos", windows))] // an orchestrator needs Connect tools
    #[test]
    fn the_links_alone_bring_no_role_and_no_tasks() {
        let (mut room, offer) = led();
        moved(&mut room);
        room.control(Action::RestoreLinks { id: offer, target: "new".into(), team: false }).unwrap();
        assert_eq!(room.edges.len(), 2);
        assert!(room.task_routes().is_empty());
        let new = room.peer("new").unwrap();
        assert!(!new.orchestrator && new.role.is_none());
    }

    #[cfg(any(target_os = "macos", windows))] // an orchestrator needs Connect tools
    #[test]
    fn what_was_taken_back_meanwhile_is_not_offered() {
        // Before the switch.
        let (mut room, _) = led();
        room.control(Action::StopOrchestrating { id: "a".into() }).unwrap();
        moved(&mut room);
        assert!(!room.restores[0].orchestrator);
        assert_eq!(room.restores[0].links.iter().filter(|l| l.tasks.is_some()).count(), 1);
        // After it: the other orchestrator stops.
        room.control(Action::StopOrchestrating { id: "f".into() }).unwrap();
        room.prune_restores(now());
        assert!(room.restores[0].links.iter().all(|l| l.tasks.is_none()));
    }

    #[cfg(any(target_os = "macos", windows))] // an orchestrator needs Connect tools
    #[test]
    fn a_circle_made_meanwhile_is_refused_whole() {
        let (mut room, offer) = led();
        moved(&mut room);
        room.control(Action::Orchestrate {
            id: "d".into(),
            topic: "Team work".into(),
            links: vec![Member { id: "f".into(), tasks: true }],
        })
        .unwrap();
        let edges = room.edges.len();
        let refused = room.control(Action::RestoreLinks { id: offer.clone(), target: "new".into(), team: true });
        assert!(refused.unwrap_err().contains("in a circle"));
        assert_eq!(room.edges.len(), edges);
        assert!(!room.peer("new").unwrap().orchestrator);
        room.control(Action::RestoreLinks { id: offer, target: "new".into(), team: false }).unwrap();
    }

    #[cfg(any(target_os = "macos", windows))] // an orchestrator needs Connect tools
    #[test]
    fn a_chat_not_identified_yet_takes_no_tasks_back() {
        let (mut room, offer) = led();
        moved(&mut room);
        room.nodes.iter_mut().find(|p| p.id == "d").unwrap().pending_resume = true;
        let refused = room.control(Action::RestoreLinks { id: offer.clone(), target: "new".into(), team: true });
        assert!(refused.unwrap_err().contains("can't take tasks as before"));
        assert!(room.edges.is_empty() && !room.peer("new").unwrap().orchestrator);
        room.control(Action::RestoreLinks { id: offer, target: "new".into(), team: false }).unwrap();
    }
}
