//! One step of the window at a time: which chat it may open or write to next,
//! what it says of it, and what the run looks like after that.
use super::*;

/// A step nobody speaks of for this long is given back: the window may have
/// been loaded again.
const CLAIM: Duration = Duration::from_secs(120);
/// The orchestrator sits at its prompt this long before the run is over.
const SETTLED: i64 = 60_000;
/// As long as the window waits before it says that nothing moves.
const LEFT_ON: i64 = 5 * 60_000;
pub(in crate::connect) const TOPIC: &str = "The work of this team";
/// What the window may say of a place.
const FROM_WINDOW: [&str; 16] = [
    "trust", "signIn", "permission", "question", "settingUp", "setupFailed", "noCopy", "disk", "trial", "text", "sentence", "busy", "unclear", "failed", "noTools",
    "skipped",
];

impl Room {
    fn alone(run: &Run, slot: &Slot) -> bool {
        slot.provider == "Codex" && run.place_of(slot) == Place::Project
    }

    /// Two Codex that begin together in one folder can't be told apart, so the
    /// next one opens after the first made a Connect call. The orchestrator
    /// gets its message last, and where it is such a Codex it also opens last.
    fn todo(&self) -> Option<Todo> {
        let run = self.run.as_ref().filter(|r| r.on && self.enabled && !self.paused)?;
        if run.slots.iter().any(|s| matches!(s.state, SlotState::Opening | SlotState::Messaging)) {
            return None;
        }
        let ready = |s: &Slot| s.chat.as_ref().is_some_and(|c| self.active(c).is_ok_and(|p| p.ready));
        let unsure = |s: &Slot| {
            Self::alone(run, s) && !matches!(s.state, SlotState::ToOpen | SlotState::Gone) && !ready(s)
        };
        let step = |s: &Slot, act: &'static str| Todo {
            slot: s.slot.clone(),
            act,
            provider: s.provider.clone(),
            part: s.part,
            place: run.place_of(s),
            copy_id: s.copy_id.clone(),
            pty: s.pty.clone().filter(|_| matches!(act, "message" | "resume")),
            conversation: s.conversation.clone().filter(|_| act == "reopen"),
            account: s.account.clone(),
        };
        let message = |s: &Slot| step(s, if s.told { "resume" } else { "message" });
        let others = || run.slots.iter().filter(|s| s.part != Part::Lead);
        if let Some(s) = others().find(|s| s.state == SlotState::ToMessage) {
            return Some(message(s));
        }
        let lead = run.slots.iter().find(|s| s.part == Part::Lead)?;
        let last = Self::alone(run, lead) && others().any(|s| Self::alone(run, s) && s.state != SlotState::Gone);
        let to_open = |s: &&Slot| s.state == SlotState::ToOpen && !(Self::alone(run, s) && run.slots.iter().any(unsure));
        let first = std::iter::once(lead).filter(|_| !last).chain(others()).find(to_open);
        let after = || Some(lead).filter(|_| last && !others().any(|s| s.state == SlotState::ToOpen)).filter(to_open);
        if let Some(s) = first.or_else(after) {
            return Some(step(s, if s.conversation.is_some() { "reopen" } else { "open" }));
        }
        // A resumed Claude is linked at its first call (`link_run`), and it
        // calls only once it has its message: that one can't wait for the link.
        let works = |s: &Slot| {
            let linked = |(a, b): (&String, &String)| self.takes_tasks(a, b) || self.active(a).is_ok_and(|p| p.pending_resume);
            s.part == Part::Worker && s.state == SlotState::On && ready(s) && lead.chat.as_ref().zip(s.chat.as_ref()).is_some_and(linked)
        };
        (lead.state == SlotState::ToMessage && others().any(works)).then(|| message(lead))
    }

    pub(in crate::connect) fn claim_slot(&mut self, slot: &str) -> Result<()> {
        let todo = self.todo().filter(|t| t.slot == slot).ok_or("Nothing is to be done for this chat now.")?;
        let run = self.run.as_mut().expect("it has a step");
        let writes = matches!(todo.act, "message" | "resume");
        if writes {
            run.pay(1)?;
        }
        let slot = run.at(slot)?;
        slot.state = if writes { SlotState::Messaging } else { SlotState::Opening };
        // A new conversation knows neither the goal nor its part.
        slot.told &= todo.act != "open";
        slot.why = None;
        let key = slot.slot.clone();
        run.moment.claims.insert(key, Instant::now());
        Ok(())
    }

    fn copy_of(copy: Option<String>) -> Result<Option<String>> {
        let copy = copy.map(|c| clean(&c, 128)).transpose()?;
        if copy.as_ref().is_some_and(|c| c.chars().any(|c| c.is_control() || c.is_whitespace())) {
            return Err("This copy isn’t known.".into());
        }
        Ok(copy)
    }

    /// Also on a paused run: the chat is open, and Resume goes on from there.
    pub(in crate::connect) fn join_run(&mut self, slot: &str, pty: &str, copy: Option<String>) -> Result<()> {
        let copy = Self::copy_of(copy)?;
        let run = self.run.as_mut().ok_or("This team is no longer here.")?;
        let taken = run.slots.iter().any(|s| s.slot != slot && s.pty.as_deref() == Some(pty));
        let place = run.at(slot)?;
        if place.pty.as_deref() == Some(pty) && place.chat.is_some() {
            return Ok(());
        }
        if taken || !matches!(place.state, SlotState::Opening | SlotState::Held) || place.chat.is_some() {
            return Err("This place isn’t waiting for a chat.".into());
        }
        let node = self.nodes.iter_mut().find(|p| p.pty == pty).ok_or("This chat isn’t open yet.")?;
        let same = |c: &String| node.thread.as_ref() == Some(c) || node.resume_source.as_ref() == Some(c);
        if node.provider != place.provider || (node.capable && !place.conversation.as_ref().is_none_or(same)) {
            return Err("This isn’t the chat of this place.".into());
        }
        if copy.is_some() {
            place.copy_id = copy;
        }
        place.runs_on(node.account.as_deref());
        place.pty = Some(pty.into());
        run.moment.claims.remove(slot);
        // It is back, whichever press opened it.
        run.look.retain(|l| l.what != "chatEnded" || l.slot.as_deref() != Some(slot));
        let place = run.at(slot)?;
        if !node.capable {
            // By hand until it is opened again.
            place.state = SlotState::Held;
            place.why = Some(if node.trial_available { "trial" } else { "noTools" }.into());
            return Ok(());
        }
        (place.state, place.why, place.linked) = (SlotState::ToMessage, None, false);
        place.chat = Some(node.id.clone());
        if place.role.is_some() {
            node.role.clone_from(&place.role);
        }
        Ok(())
    }

    pub(in crate::connect) fn set_slot(&mut self, slot: &str, state: SlotState, why: Option<String>, pty: Option<String>, copy: Option<String>) -> Result<()> {
        const NO: &str = "This place changed meanwhile.";
        let copy = Self::copy_of(copy)?;
        let why = match why {
            Some(w) => Some(FROM_WINDOW.iter().find(|x| **x == w).ok_or("Unknown reason.")?.to_string()),
            None => None,
        };
        let pty = pty.map(|p| clean(&p, 128)).transpose()?;
        let run = self.run.as_mut().ok_or("This team is no longer here.")?;
        if pty.is_some() && run.slots.iter().any(|s| s.slot != slot && s.pty == pty) {
            return Err(NO.into());
        }
        let full = run.places() >= MAX_CHATS;
        let place = run.at(slot)?;
        if full && place.closed && state == SlotState::ToOpen {
            return Err(format!("A team has up to {MAX_CHATS} chats. Go without another one first."));
        }
        let was = place.state;
        let refund = was == SlotState::Messaging && match state {
            SlotState::ToMessage => true,
            // The sentence itself is there: it went half way.
            SlotState::Held => why.as_deref() != Some("sentence"),
            _ => false,
        };
        match (was, state) {
            (SlotState::Opening, SlotState::Opening) => {
                if place.pty.is_some() && pty.is_some() && place.pty != pty {
                    return Err(NO.into());
                }
                place.pty = pty.or(place.pty.take());
                place.why = why;
            }
            (SlotState::Messaging, SlotState::Messaging) => {}
            (SlotState::Opening | SlotState::Held, SlotState::ToOpen) if place.chat.is_none() => {
                (place.pty, place.why) = (None, None);
            }
            (SlotState::Messaging | SlotState::Held, SlotState::ToMessage) if place.chat.is_some() => place.why = None,
            (SlotState::Messaging, SlotState::On) => (place.told, place.why) = (true, None),
            (SlotState::Held, SlotState::On) if place.chat.is_some() && (place.told || place.why.as_deref() == Some("sentence")) => {
                (place.told, place.why) = (true, None);
            }
            (SlotState::On, SlotState::On) => {}
            // The person's press on a place that is empty.
            (SlotState::Gone, SlotState::ToOpen) => {
                (place.state, place.why, place.closed) = (state, None, false);
                // What its chat had when it ended goes on with it.
                self.release_held();
                return Ok(());
            }
            // Its chat ended, and the person goes on without it.
            (SlotState::Gone, SlotState::Gone) if place.part != Part::Lead && why.as_deref() == Some("skipped") => {
                let had: Vec<String> = place.conversation.iter().cloned().collect();
                self.forget_held(&had);
                return self.skip_slot(slot);
            }
            (SlotState::Gone, _) => return Err(NO.into()),
            (_, SlotState::Held) => {
                place.why = Some(why.ok_or("Say why it waits.")?);
                place.pty = pty.or(place.pty.take());
            }
            (_, SlotState::Gone) if place.part != Part::Lead && why.as_deref() == Some("skipped") => {
                if copy.is_some() {
                    place.copy_id = copy;
                }
                return self.skip_slot(slot);
            }
            _ => return Err(NO.into()),
        }
        place.state = state;
        if copy.is_some() {
            place.copy_id = copy;
        }
        if refund {
            run.used.wakes = run.used.wakes.saturating_sub(1);
        }
        if matches!(state, SlotState::Opening | SlotState::Messaging) {
            run.moment.claims.insert(slot.into(), Instant::now());
        } else {
            run.moment.claims.remove(slot);
        }
        Ok(())
    }

    /// The person's press. The window ends the hidden terminal right after
    /// this: by then it is nobody's, so its tasks aren't given up with it.
    pub(in crate::connect) fn bring_back(&mut self, slot: &str) -> Result<()> {
        let run = self.run.as_mut().ok_or("This team is no longer here.")?;
        let place = run.at(slot)?;
        let lead = place.part == Part::Lead;
        let chat = place.chat.take().ok_or("This place changed meanwhile.")?;
        (place.state, place.why, place.pty, place.linked) = (SlotState::ToOpen, None, None, false);
        run.moment.claims.remove(slot);
        if lead {
            run.slots.iter_mut().for_each(|s| s.linked = false);
        }
        self.hold_work(&chat);
        self.remove(&chat);
        self.release_held();
        Ok(())
    }

    /// The person goes on without it. The chat itself stays as it is, out of
    /// the team.
    fn skip_slot(&mut self, slot: &str) -> Result<()> {
        let run = self.run.as_mut().ok_or("This team is no longer here.")?;
        let lead = run.lead().map(str::to_owned);
        let chat = run.at(slot)?.chat.clone();
        if let Some(chat) = chat {
            self.slot_lost(&chat, "skipped");
            let i = lead.and_then(|lead| self.edges.iter().position(|e| e.pair(&lead, &chat) && e.tasks_to.as_deref() == Some(&chat)));
            if let Some(i) = i {
                self.stop_tasks(i);
            }
        } else {
            let waits = self.kept_for(slot);
            let run = self.run.as_mut().expect("found above");
            run.at(slot)?.leave("skipped");
            if waits {
                run.note("chatEnded", None, Some(slot.into()));
                #[cfg(any(test, target_os = "macos", windows))]
                self.say_to_lead(NOT_DONE);
            }
        }
        self.slot_closed(Some(slot.into()), "skipped");
        Ok(())
    }

    /// Everything that happens by itself with time. True: something changed.
    pub(in crate::connect) fn tick_run(&mut self, t: i64) -> bool {
        let cards = self.tick_cards(t);
        if self.run.is_none() {
            return self.run_view.take().is_some() || cards;
        }
        self.give_back();
        self.follow_slots();
        let linked = self.link_run();
        #[cfg(any(test, target_os = "macos", windows))]
        self.tick_tasks(t);
        self.end_by_itself(t);
        #[cfg(any(test, target_os = "macos", windows))]
        self.tick_still(t);
        let ready = self.ready_for(t);
        // What a restart would have to take up again isn't finished: the task
        // of a chat that ended half way. Cards started from its proposal are no
        // task of it, and have their own pause and Resume.
        let left = self.task_left();
        if let Some(run) = &mut self.run {
            if run.on {
                run.finished = Some(ready && !left);
            }
            run.moment.ready = if ready { run.moment.ready.or_else(|| Some(Instant::now())) } else { None };
        }
        let view = self.view_run(t);
        let changed = view != self.run_view;
        self.run_view = view;
        changed || cards || linked
    }

    fn give_back(&mut self) {
        let Some(run) = &mut self.run else { return };
        let late: Vec<String> = run.moment.claims.iter().filter(|(_, at)| at.elapsed() >= CLAIM).map(|(s, _)| s.clone()).collect();
        let mut join = vec![];
        for key in late {
            run.moment.claims.remove(&key);
            let Ok(slot) = run.at(&key) else { continue };
            match (slot.state, &slot.pty) {
                (SlotState::Opening, Some(pty)) if self.nodes.iter().any(|p| p.pty == *pty) => join.push((key, pty.clone())),
                // Its terminal never started.
                (SlotState::Opening, _) => (slot.state, slot.pty, slot.why) = (SlotState::ToOpen, None, None),
                // It may have been typed: writing it again is a guess.
                (SlotState::Messaging, _) => (slot.state, slot.why) = (SlotState::Held, Some("noAnswer".into())),
                _ => {}
            }
        }
        for (key, pty) in join {
            if self.join_run(&key, &pty, None).is_err() {
                if let Some(Ok(slot)) = self.run.as_mut().map(|r| r.at(&key)) {
                    (slot.state, slot.why) = (SlotState::Held, Some("failed".into()));
                }
            }
        }
    }

    pub(super) fn follow_slots(&mut self) {
        let mut lost = vec![];
        let Some(run) = &mut self.run else { return };
        for slot in &mut run.slots {
            let Some(chat) = &slot.chat else {
                // Moved with Continue on meanwhile: the later choice counts.
                let same = |p: &&Peer| p.provider == slot.provider && p.thread.is_some() && p.thread == slot.conversation;
                if let Some(p) = self.nodes.iter().find(same) {
                    slot.runs_on(p.account.as_deref());
                }
                continue;
            };
            match self.nodes.iter().find(|p| p.id == *chat) {
                Some(p) if p.capable => {
                    // One nobody wrote to has nothing in it, and no record to
                    // open it from: its place would wait for good.
                    if slot.state == SlotState::ToMessage && !slot.told {
                        slot.conversation = None;
                    } else if !p.pending_resume && p.thread.is_some() {
                        slot.conversation.clone_from(&p.thread);
                    }
                    // It answered, so the message was there after all.
                    if p.ready && slot.state == SlotState::Held && slot.why.as_deref() == Some("noAnswer") {
                        (slot.state, slot.why, slot.told) = (SlotState::On, None, true);
                    }
                }
                _ => lost.push(chat.clone()),
            }
        }
        for chat in lost {
            self.slot_lost(&chat, "ended");
        }
    }

    /// Once for each chat, as soon as both ends are identified. True: a link was
    /// drawn. The run may look the same, yet the chat that plans leads again:
    /// what waited for it, its cards too, goes back to it with that change.
    fn link_run(&mut self) -> bool {
        let Some(run) = self.run.as_ref().filter(|r| r.on) else { return false };
        let Some(lead) = run.lead().map(str::to_owned) else { return false };
        let known = |id: &str| self.active(id).is_ok_and(|p| p.capable && !p.pending_resume);
        if !known(&lead) {
            return false;
        }
        let new: Vec<String> = run
            .slots
            .iter()
            .filter(|s| s.part != Part::Lead && !s.linked)
            .filter_map(|s| s.chat.clone())
            .filter(|c| known(c))
            .collect();
        let any = !new.is_empty();
        for chat in new {
            if let Err(why) = self.orchestrate(&lead, TOPIC, vec![Member { id: chat.clone(), tasks: true }]) {
                log::warn!("connect: a chat of the team couldn't be linked: {why}");
            }
            if let Some(run) = &mut self.run {
                run.moment.drew = true;
                run.slots.iter_mut().filter(|s| s.chat.as_ref() == Some(&chat)).for_each(|s| s.linked = true);
            }
        }
        any
    }

    /// Something of the team is still in hand.
    pub(super) fn busy(&self, run: &Run) -> bool {
        let gone = |slot: &str| run.slots.iter().any(|s| s.slot == slot && s.state == SlotState::Gone);
        self.items.iter().any(|x| self.run_keeps(x) && (x.kind != "task" || x.open()))
            || run.after.iter().any(|a| match a.stage {
                Stage::Done => !a.told,
                Stage::Working | Stage::Fixing => !gone(&a.slot),
                _ => true,
            })
    }

    fn end_by_itself(&mut self, t: i64) {
        let Some(run) = self.run.as_ref().filter(|r| r.on) else { return };
        let why = if run.ms(t) >= run.whole() {
            "time"
        } else if run.moment.failures >= 3 {
            "failures"
        } else if run.moment.short && !self.busy(run) {
            "used"
        } else {
            // An old word says nothing new: a window nobody sees sleeps once
            // it has said that the team is ready.
            let old = run.lead().is_some_and(|l| self.states.get(l).is_some_and(|(s, _)| s.at_prompt()) && self.state_of(l, t) == ChatState::Unknown);
            let listens = run.lead().is_some_and(|l| self.listening.contains(l));
            let free = run.lead().is_some_and(|l| self.state_of(l, t).at_prompt()) && !listens;
            if let Some(run) = self.run.as_mut().filter(|_| listens || !old) {
                run.moment.lead_free = free.then(|| run.moment.lead_free.filter(|at| *at <= t).unwrap_or(t));
            }
            return;
        };
        self.pause_run(why);
    }

    pub(super) fn look(&self, run: &Run) -> Vec<Look> {
        let reviewed = run.slots.iter().any(|s| s.part == Part::Reviewer);
        let mut all = run.look.clone();
        // By hand, on the canvas. Nothing reaches it, and the run would wait
        // without a word.
        let lead = run.lead();
        let still = |s: &&Slot| {
            let Some(chat) = s.chat.as_deref() else { return false };
            self.peer(chat).is_ok_and(|p| p.paused)
                || self.edges.iter().any(|e| e.paused && lead.is_some_and(|l| e.pair(l, chat)) && e.tasks_to.as_deref() == Some(chat))
        };
        for s in run.slots.iter().filter(|_| run.on).filter(still) {
            all.push(Look { what: "chatPaused".into(), task: None, slot: Some(s.slot.clone()) });
        }
        // One the person took as it is asks them nothing more.
        for a in run.after.iter().filter(|a| a.stage == Stage::Done && !a.taken) {
            let mut say = |what: &str| {
                all.push(Look { what: what.into(), task: Some(a.task.clone()), slot: Some(a.slot.clone()) })
            };
            // Also where the work went to another branch or was taken back.
            let nothing = a.commit.is_some() && a.commit == a.base;
            if nothing {
                say("noChange");
            }
            match a.checks {
                Some(Checks::Failed) => say("checksFailed"),
                // Left out in the consent, where they could be asked for.
                Some(Checks::NotRun) if !run.checks && run.place == Place::Copies && a.not_run.is_empty() => {}
                // The rest passed, and that isn't all of them.
                Some(Checks::Passed) if !a.not_run.is_empty() => say("checksNotRun"),
                Some(Checks::SharedFolder | Checks::NotAllowed | Checks::NoDisk | Checks::NotRun) => say("checksNotRun"),
                Some(Checks::Passed | Checks::NoneSet) | None => {}
            }
            match a.review {
                Some(Verdict::Changes) => say("findings"),
                Some(Verdict::NotDone) if reviewed && !nothing => say("notReviewed"),
                _ => {}
            }
        }
        all
    }

    /// All the person asked for is done.
    pub(super) fn ready_for(&self, t: i64) -> bool {
        let Some(run) = &self.run else { return false };
        // With something still running it may go on by itself, or never.
        let more = if run.lead().is_some_and(|l| self.states.get(l).is_some_and(|(s, _)| *s == ChatState::Background)) { LEFT_ON } else { 0 };
        let settled = self.todo().is_none() && run.slots.iter().all(|s| matches!(s.state, SlotState::On | SlotState::Gone));
        run.on && run.given > 0 && settled && !self.busy(run) && run.moment.lead_free.is_some_and(|at| t - at >= SETTLED + more)
    }
    /// The window had the time to say so, also from out of sight.
    pub(in crate::connect) fn long_ready(&self, t: i64) -> bool {
        let said = Duration::from_millis(SETTLED as u64);
        self.ready_for(t) && self.run.as_ref().is_some_and(|r| r.moment.ready.is_some_and(|at| at.elapsed() >= said))
    }

    fn view_run(&self, t: i64) -> Option<View> {
        let run = self.run.as_ref()?;
        let todo = self.todo();
        let ready = run.is_over() || self.ready_for(t);
        let chats = run.slots.iter().filter_map(|s| s.chat.clone());
        Some(View {
            id: run.id.clone(),
            state: if run.on { "on" } else if run.is_over() { "finished" } else { "paused" },
            why: run.why.clone(),
            goal: run.goal.clone(),
            started_at: run.started_at,
            until: run.moment.since.map(|(from, _)| from + run.whole() - run.used.ms),
            limits: run.limits,
            used: run.used,
            place: run.place,
            checks: run.checks,
            trials: run.trials.clone(),
            slots: run
                .slots
                .iter()
                .map(|s| SlotView {
                    slot: s.slot.clone(),
                    provider: s.provider.clone(),
                    part: s.part,
                    role: s.role.clone(),
                    by_lead: s.by_lead,
                    copy_id: s.copy_id.clone(),
                    model: s.model.clone(),
                    effort: s.effort.clone(),
                    account: s.account.clone(),
                    conversation: s.conversation.clone().filter(|_| !run.on && s.chat.is_none()),
                    place: run.place_of(s),
                    state: s.state,
                    why: s.why.clone(),
                    pty: s.pty.clone(),
                    chat: s.chat.clone(),
                    closed: s.closed,
                })
                .collect(),
            todo: todo.into_iter().collect(),
            after: run.after.clone(),
            ready,
            look: self.look(run),
            blocks: self.blocks(run),
            finishing: if run.on { vec![] } else { chats.filter(|c| self.state_of(c, t).at_work()).collect() },
            spent: !run.on && run.spent(),
            still: run.moment.waits.named.clone(),
            proposals: self.proposed_by(run),
        })
    }
}
