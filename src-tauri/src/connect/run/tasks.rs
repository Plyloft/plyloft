//! The tasks of a run: what each costs, when a chat gets one, what becomes of
//! its report, and a second wake for one nobody answers.
use super::*;
use progress::Progress;

/// How long a chat sits at its prompt over a task before the second wake, and
/// again before the task is given up.
const IDLE: i64 = 3 * 60_000;
/// In a run nobody waits longer: Plyloft wakes the chat.
pub(in crate::connect) const WAIT: Duration = Duration::from_secs(20);
pub(in crate::connect) const NO_ASK: &str = "In this team, reviews go through Plyloft. Put your question in a report, or tell the user and finish your turn.";

const GIVEN_UP: &str = "Plyloft woke this chat again and it didn't answer. Its work may be half done.";
const NOT_WRITTEN: &str = "Plyloft couldn't write to this chat, so it wasn't woken again. Its work may be half done.";
const NO_TURNS: &str = "This chat didn't answer, and no turn was left to wake it again. Its work may be half done.";
const LOST: &str = "Plyloft closed suddenly and no longer has this task. Its work may be half done: look at it before you give it again.";
const LATE: &str = "This report came late: Plyloft had already said that this chat didn't answer.";

impl Room {
    /// Right before the tasks are queued, once everything else was checked.
    pub(in crate::connect) fn run_assigns(&mut self, from: &str, to: &[String], text: &str) -> Result<()> {
        let Some(run) = self.run_led_by(from) else { return Ok(()) };
        if !run.on {
            return Err("The user paused this team. Say what is open and finish your turn.".into());
        }
        for chat in to {
            if run.holding(chat).is_some_and(|s| s.part == Part::Reviewer) {
                return Err("One recipient only reviews: Plyloft gives it the finished work. Choose another chat.".into());
            }
            let before = self.items.iter().filter(|x| x.kind == "task" && x.from == from && x.to[0] == *chat && x.text == text).count();
            if before >= 2 {
                return Err("This chat already had this task twice. Tell the user what is missing.".into());
            }
        }
        let run = self.run.as_mut().expect("found above");
        run.pay(to.len())?;
        run.given += to.len() as u32;
        // Saved before the next beat could say it.
        run.finished = Some(false);
        Ok(())
    }

    /// Whether this chat may have this item now. While Plyloft looks at one
    /// task the chat gets only its fix, so what is checked is one work.
    pub(in crate::connect) fn run_hands(&self, item: &Item, to: &str) -> bool {
        if item.kind != "task" || !self.run_keeps(item) {
            return true;
        }
        let Some(run) = self.run.as_ref().filter(|r| r.on) else { return false };
        let Some(slot) = run.holding(to) else { return true };
        let mine = run.after.iter().find(|a| a.slot == slot.slot && a.stage != Stage::Done);
        mine.is_none_or(|a| a.task == item.id || a.now.as_ref() == Some(&item.id))
    }

    /// The text of a task is about to leave. The commit it starts from is
    /// kept from the first time.
    pub(in crate::connect) fn run_handed(&mut self, key: &str, start: Option<&facts::Start>) {
        let Some(item) = self.items.iter().find(|x| x.id == key && x.kind == "task") else { return };
        if !self.run_keeps(item) || item.origin == "plyloft" {
            return;
        }
        let Some(slot) = self.slot_of(&item.to[0]) else { return };
        let (resumed, base) = (item.resumed, start.and_then(facts::Start::commit));
        let run = self.run.as_mut().expect("it keeps the task");
        if let Ok(place) = run.at(&slot) {
            if place.base.is_none() {
                place.base.clone_from(&base);
            }
        }
        match run.after_at(key) {
            Some(a) => {
                a.resumed |= resumed;
                if a.base.is_none() {
                    a.base = base;
                }
            }
            None => run.after.push(After { task: key.into(), slot, base, resumed, ..After::default() }),
        }
    }

    /// What a chat of the run hears when nothing comes. At once while it is
    /// paused.
    pub(in crate::connect) fn run_rest(&self, me: &str, waited: Duration) -> Option<String> {
        let on = self.run_member(me)?;
        if !on {
            return Some("The user paused this team. Finish your turn now. Plyloft writes here when it goes on.".into());
        }
        let open: Vec<&str> = self
            .items
            .iter()
            .filter(|x| x.kind == "task" && x.to[0] == me && matches!(x.status, "received" | "accepted") && self.run_keeps(x))
            .map(|x| x.id.as_str())
            .collect();
        if open.is_empty() {
            let rest = "Nothing waits for you. Finish your turn: Plyloft wakes you when something arrives. Don't call receive again now.";
            return (waited >= WAIT).then(|| rest.into());
        }
        Some({
            format!("Nothing new waits. You took these tasks and didn't report how they ended: {}. Go on with them, or use report with stage completed or blocked. Then finish your turn.", open.join(", "))
        })
    }

    /// Whether a report on this task needs a verdict.
    fn is_review(&self, key: &str) -> bool {
        self.run.as_ref().is_some_and(|r| r.after.iter().any(|a| a.now.as_deref() == Some(key) && a.stage == Stage::Reviewing))
    }
    pub(in crate::connect) fn verdict_of(&self, key: &str, stage: &str, verdict: Option<&str>) -> Result<Option<Verdict>> {
        if stage != "completed" || !self.is_review(key) {
            return Ok(None);
        }
        match verdict {
            Some("approve") => Ok(Some(Verdict::Approve)),
            Some("changes") => Ok(Some(Verdict::Changes)),
            _ => Err("This is a review: report completed with verdict approve or changes.".into()),
        }
    }

    /// Whether Plyloft takes this report before the orchestrator does.
    pub(in crate::connect) fn run_takes(&self, key: &str, status: &str) -> bool {
        self.run.as_ref().is_some_and(|r| {
            r.after.iter().any(|a| a.now.as_deref() == Some(key) || (a.task == key && status == "completed"))
        })
    }

    /// The task is closed. Its report is `taken` here, or already on its way
    /// to the orchestrator.
    pub(in crate::connect) fn run_reported(&mut self, key: &str, status: &'static str, verdict: Option<Verdict>, taken: bool) {
        let Some(a) = self.after_of(key) else { return };
        let (task, stage) = (a.task.clone(), a.stage);
        if status == "completed" && stage != Stage::Reviewing {
            // The words of a fix are the last ones about the task.
            if task != key {
                let said = self.items.iter().find(|x| x.id == key).and_then(|x| x.progress.last().cloned());
                if let (Some(said), Some(x)) = (said, self.items.iter_mut().find(|x| x.id == task)) {
                    x.progress.push(said);
                }
            }
            if let Some(a) = self.after_of(key) {
                a.stage = Stage::Reported;
            }
        } else if verdict.is_some() {
            if let Some(a) = self.after_of(key) {
                a.review = verdict;
            }
        }
        let run = self.run.as_mut().expect("it has the task");
        if status == "completed" {
            run.moment.failures = 0;
            if stage == Stage::Reviewing || !self.late_beside(&task) {
                after::on_completed(self, key);
            }
            return;
        }
        if taken {
            run.moment.failures += 1;
            if stage != Stage::Reviewing {
                let slot = run.after_at(key).map(|a| a.slot.clone());
                run.note(status, Some(task), slot);
            }
            after::on_refused(self, key);
        } else {
            self.unfinished(key, status);
        }
    }
    /// Over, and not done: the orchestrator is told, the person sees it.
    fn unfinished(&mut self, key: &str, what: &str) {
        let Some(run) = &mut self.run else { return };
        run.moment.failures += 1;
        self.left_open(key, what);
    }
    /// The same, for no fault of the chat's.
    fn left_open(&mut self, key: &str, what: &str) {
        let Some(run) = &mut self.run else { return };
        let slot = run.after_at(key).map(|a| {
            (a.stage, a.now) = (Stage::Done, None);
            a.slot.clone()
        });
        run.note(what, Some(key.into()), slot);
    }

    /// The orchestrator has the note.
    pub(in crate::connect) fn run_read(&mut self, note: &str) {
        let task = self.items.iter().find(|x| x.id == note).and_then(|x| x.report.as_ref()).map(|r| r.task.clone());
        if let Some(a) = task.and_then(|t| self.run.as_mut()?.after.iter_mut().find(|a| a.task == t)) {
            a.told = true;
        }
    }

    /// What goes beside an item handed over: what Plyloft did after a report,
    /// and whether it is a review.
    pub(in crate::connect) fn run_beside(&self, key: &str) -> (Option<serde_json::Value>, bool) {
        let report = self.items.iter().find(|x| x.id == key).and_then(|x| x.report.as_ref());
        (report.and_then(|r| self.after_for_agent(&r.task)), self.is_review(key))
    }
    /// Beside a report, apart from the chat's words.
    pub(in crate::connect) fn after_for_agent(&self, task: &str) -> Option<serde_json::Value> {
        let a = self.run.as_ref()?.after.iter().find(|a| a.task == task)?;
        Some(serde_json::json!({"stage":a.stage,"checks":a.checks,"notRun":a.not_run,"review":a.review,"rounds":a.round,"late":a.late,"takenAsIs":a.taken,"base":a.base,"commit":a.commit}))
    }

    pub(in crate::connect) fn run_for_agent(&self, me: &str) -> Option<serde_json::Value> {
        let run = self.run_led_by(me)?;
        Some(serde_json::json!({"paused":!run.on,"wakesLeft":run.wakes_left(),"moreChats":self.more_chats(run)}))
    }

    fn more_chats(&self, run: &Run) -> usize {
        usize::from(run.limits.extra.saturating_sub(run.used.extra)).min(MAX_CHATS.saturating_sub(run.places()))
    }

    /// The orchestrator asks, and gets only what the person allowed. The role
    /// is a label: it is shown, never typed.
    pub(in crate::connect) fn open_chats(&mut self, me: &str, chats: &serde_json::Value) -> Result<serde_json::Value> {
        let run = self.run_led_by(me).ok_or("Only the orchestrator of a team the user started can open chats.")?;
        if !run.on {
            return Err("The user paused this team. Say what is open and finish your turn.".into());
        }
        let list = chats.as_array().filter(|l| !l.is_empty()).ok_or("Name at least one chat.")?;
        let mut new = vec![];
        for one in list {
            let name = provider(one["provider"].as_str().unwrap_or_default())?;
            let mut like = run.slots.iter().filter(|s| s.part == Part::Worker && s.provider == name);
            if !like.clone().any(|s| !s.by_lead) {
                return Err(format!("The user allowed no {name} chats that do the work."));
            }
            // On the model and the account of the last one of that AI.
            let (model, effort, account) = like.next_back().map(|s| (s.model.clone(), s.effort.clone(), s.account.clone())).unwrap_or_default();
            let role = called("role", one["role"].as_str().unwrap_or_default(), 180)?;
            if role.chars().any(char::is_control) {
                return Err("Give a one-line role.".into());
            }
            new.push(Slot { role: Some(role), by_lead: true, model, effort, account, ..Slot::new(name, Part::Worker) });
        }
        let left = self.more_chats(run);
        if new.len() > left {
            return Err(format!("The user allows {left} more chats. Use the ones you have."));
        }
        let n = new.len();
        if usize::from(run.wakes_left()) < n {
            return Err("Too few wakes are left for another chat. Use the ones you have.".into());
        }
        let run = self.run.as_mut().expect("found above");
        run.used.extra += n as u8;
        run.slots.extend(new);
        self.changed();
        Ok(serde_json::json!({"opening":n,"moreChats":left - n,
            "scope":"Plyloft opens them one at a time. The user may have to answer a question in each. Finish your turn now. Use peers later: they are there once takesTasks is true."}))
    }

    pub(in crate::connect) fn after_of(&mut self, task: &str) -> Option<&mut After> {
        self.run.as_mut()?.after_at(task)
    }
    /// The reviewer chat, while it can take a task.
    pub(in crate::connect) fn reviewer(&self) -> Option<String> {
        let run = self.run.as_ref()?;
        let lead = run.lead()?;
        let chat = run.slots.iter().find(|s| s.part == Part::Reviewer && s.state == SlotState::On)?.chat.clone()?;
        self.takes_tasks(lead, &chat).then_some(chat)
    }

    fn queue(&mut self, to: &str, text: &str) -> Result<String> {
        let text = clean(text, 4000)?;
        let run = self.run.as_ref().filter(|r| r.on).ok_or("This team is paused.")?;
        let lead = run.lead().ok_or("The orchestrator’s chat is closed.")?.to_owned();
        if !self.takes_tasks(&lead, to) {
            return Err("This chat takes no tasks now.".into());
        }
        self.reserve(1)?;
        self.run.as_mut().expect("found above").pay(1)?;
        let key = id();
        let mut item = Item::task(key.clone(), lead, to.into(), text);
        item.origin = "plyloft";
        item.place = self.slot_of(to);
        self.items.insert(0, item);
        Ok(key)
    }
    /// A task for the chat that did the work. Costs one wake and one round,
    /// and refuses past either. Its ID goes in `now`.
    pub(in crate::connect) fn queue_fix(&mut self, task: &str, text: &str) -> Result<String> {
        let run = self.run.as_mut().ok_or("This team is no longer here.")?;
        let rounds = run.limits.rounds;
        let a = run.after_at(task).ok_or("This task is no longer here.")?;
        if a.round >= rounds.saturating_add(a.more) {
            return Err("Every fix round was used.".into());
        }
        let slot = a.slot.clone();
        let to = run.at(&slot)?.chat.clone().ok_or("This chat is closed.")?;
        let key = self.queue(&to, text)?;
        let a = self.after_of(task).expect("found above");
        (a.stage, a.now) = (Stage::Fixing, Some(key.clone()));
        a.round += 1;
        self.changed();
        Ok(key)
    }
    /// A task for the reviewer, which has to report with a verdict. Costs one
    /// wake. Its ID goes in `now`.
    pub(in crate::connect) fn queue_review(&mut self, task: &str, text: &str) -> Result<String> {
        self.after_of(task).ok_or("This task is no longer here.")?;
        let to = self.reviewer().ok_or("No chat can review now.")?;
        let key = self.queue(&to, text)?;
        let a = self.after_of(task).expect("found above");
        (a.stage, a.now) = (Stage::Reviewing, Some(key.clone()));
        self.changed();
        Ok(key)
    }

    /// The note held back goes to the orchestrator, with what was checked. It
    /// is made again until it was read.
    pub(in crate::connect) fn tell_lead(&mut self, task: &str) -> Result<()> {
        let run = self.run.as_mut().ok_or("This team is no longer here.")?;
        let a = run.after_at(task).ok_or("This task is no longer here.")?;
        if a.stage == Stage::Reviewing && a.review.is_none() {
            a.review = Some(Verdict::NotDone);
        }
        (a.stage, a.now) = (Stage::Done, None);
        let (task, slot, told, late) = (a.task.clone(), a.slot.clone(), a.told, a.late);
        let chat = run.at(&slot).ok().and_then(|s| s.chat.clone());
        let noted = |x: &Item| x.report.as_ref().is_some_and(|r| r.task == task) && x.status == "sent";
        if told || self.items.iter().any(noted) {
            return Ok(());
        }
        let known = self.items.iter().find(|x| x.id == task && !x.open());
        let live = known.map(|x| (x.status, x.progress.last().map(|p| p.text.clone()).unwrap_or_default(), x.facts.clone()));
        let lost = self.run.as_ref().is_some_and(|r| r.look.iter().any(|l| l.what == "lost" && l.task.as_ref() == Some(&task)));
        let nothing = if lost { ("blocked", LOST.into(), None) } else { ("completed", String::new(), None) };
        let (state, text, facts) = live.or_else(|| self.kept_report(&task)).unwrap_or(nothing);
        let report = TaskReport { task: task.clone(), state, facts };
        let first = if late { format!("{LATE}\n") } else { String::new() };
        self.note_to_lead(chat, format!("Task report · {state} · {task}\n{first}{text}"), Some(report))
    }

    fn note_to_lead(&mut self, from: Option<String>, text: String, report: Option<TaskReport>) -> Result<()> {
        let lead = self.run.as_ref().and_then(Run::lead).ok_or("The orchestrator’s chat is closed.")?.to_owned();
        self.active(&lead)?;
        self.reserve(1)?;
        // A chat that is gone sends nothing: then the note is Plyloft's.
        let from = from.filter(|c| self.takes_tasks(&lead, c));
        let origin = if from.is_some() { "agent" } else { "plyloft" };
        let mut item = Item::task(id(), from.unwrap_or_else(|| lead.clone()), lead, text);
        (item.kind, item.origin, item.report) = ("note", origin, report);
        self.items.insert(0, item);
        self.changed();
        Ok(())
    }
    pub(super) fn say_to_lead(&mut self, text: &str) {
        let _ = self.note_to_lead(None, format!("Plyloft · {text}"), None);
    }

    pub(super) fn tick_tasks(&mut self, t: i64) {
        if !self.run.as_ref().is_some_and(|r| r.on) {
            return;
        }
        self.resume_kept();
        self.settle_after();
        self.second_wakes(t);
    }

    /// The open tasks from before the pause, once both chats are back. Paid
    /// for already.
    fn resume_kept(&mut self) {
        for key in self.kept_ready() {
            if self.resume_task(&key).is_ok() {
                let after = self.after_of(&key).map(|a| (a.task == key, a.stage));
                if let Some(x) = self.items.iter_mut().find(|x| x.id == key) {
                    // A fix or a review was Plyloft's.
                    if matches!(after, Some((false, _))) {
                        x.origin = "plyloft";
                    }
                }
            }
        }
    }

    /// Notes still owed to the orchestrator, and work nobody has in hand any
    /// more: cancelled by the person, or lost on its way.
    fn settle_after(&mut self) {
        let run = self.run.as_ref().expect("checked by the caller");
        let open = |key: &str| self.items.iter().any(|x| x.id == key && x.open()) || self.waits_kept(key);
        let left: Vec<(String, Stage)> = run
            .after
            .iter()
            .filter(|a| matches!(a.stage, Stage::Working | Stage::Fixing | Stage::Reviewing))
            .map(|a| (a.now.clone().unwrap_or_else(|| a.task.clone()), a.stage))
            .filter(|(key, _)| !open(key))
            .collect();
        for (key, stage) in left {
            if stage != Stage::Working {
                after::on_refused(self, &key);
            } else if self.items.iter().any(|x| x.id == key && x.status == "uncertain") {
                self.unfinished(&key, "noAnswer");
            } else if let Some(run) = &mut self.run {
                run.after.retain(|a| a.task != key);
            }
        }
        let run = self.run.as_ref().expect("checked by the caller");
        let lead_ready = run.lead().is_some_and(|l| self.active(l).is_ok_and(|p| p.ready));
        let owed: Vec<String> = run.after.iter().filter(|a| lead_ready && a.stage == Stage::Done && !a.told).map(|a| a.task.clone()).collect();
        for task in owed {
            let _ = self.tell_lead(&task);
        }
    }

    /// A chat at its prompt with a task it was woken for and didn't take, or
    /// took and never reported on: one more wake, then the task is given up.
    /// Given up too when that wake can't be typed: nobody would know otherwise.
    /// Not while the person's own text is what keeps it from being typed: the
    /// window says so, and it goes once the box is free.
    fn second_wakes(&mut self, t: i64) {
        // The window says it less often while it is covered or hidden: a gap
        // alone is no work.
        let rests = |id: &str| self.states.get(id).is_some_and(|(s, at)| *s == ChatState::YourTurn && t >= *at && t - at <= IDLE);
        let waits: Vec<(String, bool, bool)> = self
            .items
            .iter()
            .filter(|x| self.run_keeps(x))
            .filter(|x| if x.status == "sent" { x.woken } else { matches!(x.status, "received" | "accepted") })
            .map(|x| {
                let to = &x.to[0];
                let rests = rests(to) && !self.listening.contains(to);
                (x.id.clone(), rests, rests && self.state_of(to, t) == ChatState::YourTurn)
            })
            .collect();
        let typed_in = |x: &&Item| self.drafts.contains(&x.to[0]);
        let drafts: HashSet<String> = self.items.iter().filter(typed_in).map(|x| x.id.clone()).collect();
        let run = self.run.as_mut().expect("checked by the caller");
        run.moment.idle.retain(|key, at| *at <= t && waits.iter().any(|(k, rests, _)| k == key && *rests));
        let mut over = vec![];
        for (key, ..) in waits.into_iter().filter(|(_, _, free)| *free) {
            let since = *run.moment.idle.entry(key.clone()).or_insert(t);
            let unsaid = run.moment.nudge.contains(&key);
            if unsaid && drafts.contains(&key) {
                run.moment.idle.insert(key, t);
                continue;
            }
            if t - since < if unsaid { 2 * IDLE } else { IDLE } {
                continue;
            }
            run.moment.idle.remove(&key);
            if !run.moment.nudged.contains(&key) && run.pay(1).is_ok() {
                run.moment.nudged.insert(key.clone());
                run.moment.nudge.insert(key);
            } else {
                let why = if unsaid { NOT_WRITTEN } else if run.moment.nudged.contains(&key) { GIVEN_UP } else { NO_TURNS };
                over.push((key, why));
            }
        }
        for (key, why) in over {
            self.give_up(&key, why);
        }
    }
    /// It was typed to, or it called: it isn't only sitting there.
    pub(in crate::connect) fn stirred(&mut self, chat: &str) {
        if let Some(run) = &mut self.run {
            let items = &self.items;
            run.moment.idle.retain(|key, _| !items.iter().any(|x| x.id == *key && x.to[0] == chat));
        }
    }
    pub(in crate::connect) fn second_wake_due(&self, key: &str) -> bool {
        self.run.as_ref().is_some_and(|r| r.on && r.moment.nudge.contains(key))
    }
    pub(in crate::connect) fn second_wake_done(&mut self, key: &str) {
        if let Some(run) = &mut self.run {
            run.moment.nudge.remove(key);
        }
    }

    /// The chat was at work out of Plyloft's sight. Its task is open again, so
    /// this report goes the way of any other.
    pub(in crate::connect) fn take_late(&mut self, key: &str, accepts: bool) {
        let Some(run) = &mut self.run else { return };
        let Some(GivenUp { task, stage, counts }) = run.moment.given_up.remove(key) else { return };
        let Some(a) = run.after.iter_mut().find(|a| a.task == task) else { return };
        (a.stage, a.late, a.told) = (stage, true, false);
        a.now = (key != task).then(|| key.into());
        a.review = None;
        if stage != Stage::Reviewing {
            a.checks = None;
        }
        run.moment.failures = run.moment.failures.saturating_sub(u8::from(counts));
        run.look.retain(|l| l.what != "noAnswer" || l.task.as_ref() != Some(&task));
        // The note that nobody answered is no longer true, if it still waits.
        let old = |x: &Item| x.status == "sent" && x.report.as_ref().is_some_and(|r| r.task == task);
        self.items.iter_mut().filter(|x| old(x)).for_each(|x| x.close("expired"));
        if let Some(x) = self.items.iter_mut().find(|x| x.id == key) {
            x.status = if accepts { "received" } else { "accepted" };
            x.progress.retain(|p| ![GIVEN_UP, NOT_WRITTEN, NO_TURNS].contains(&p.text.as_str()));
        }
    }
    pub(in crate::connect) fn may_be_late(&self, key: &str) -> bool {
        self.run.as_ref().is_some_and(|r| r.moment.given_up.contains_key(key))
    }
    /// The chat already has another task: its folder holds both, so nothing
    /// is said of this one alone.
    fn late_beside(&mut self, key: &str) -> bool {
        let Some(run) = &mut self.run else { return false };
        let Some(at) = run.after.iter().position(|a| a.task == key && a.late) else { return false };
        let slot = run.after[at].slot.clone();
        if !run.after.iter().any(|a| a.task != key && a.slot == slot && a.stage != Stage::Done) {
            return false;
        }
        (run.after[at].checks, run.after[at].review) = (Some(Checks::NotRun), Some(Verdict::NotDone));
        let _ = self.tell_lead(key);
        true
    }

    fn give_up(&mut self, key: &str, why: &str) {
        self.second_wake_done(key);
        let ours = self.run_takes(key, "blocked");
        let (task_was, stage) = self.after_of(key).map_or_else(|| (key.to_owned(), Stage::Working), |a| (a.task.clone(), a.stage));
        // Not a failure of the chat's where Plyloft couldn't write to it.
        let was = GivenUp { task: task_was, stage, counts: !ours && why != NOT_WRITTEN };
        let Some(item) = self.items.iter_mut().find(|x| x.id == key) else { return };
        let (task, to) = (item.kind == "task", item.to[0].clone());
        if !task {
            // The orchestrator itself doesn't answer: its note is still in
            // Messages, and `tasks` says the same.
            item.close("expired");
            self.run_read(key);
            let slot = self.slot_of(&to);
            if let Some(run) = &mut self.run {
                run.note("noAnswer", None, slot);
            }
        } else if ours {
            item.close("blocked");
            self.run.as_mut().expect("it takes the task").moment.given_up.insert(key.into(), was);
            after::on_refused(self, key);
        } else {
            item.progress.push(Progress {
                stage: "blocked".into(),
                text: why.into(),
                at: now(),
                note: String::new(),
            });
            item.close("blocked");
            let known = self.after_of(key).is_some();
            if let (false, Some(slot), Some(run)) = (known, self.slot_of(&to), self.run.as_mut()) {
                // It never took it: the note is owed all the same.
                run.after.push(After { task: key.into(), slot, ..After::default() });
            }
            if was.counts {
                self.unfinished(key, "noAnswer");
            } else {
                self.left_open(key, "noAnswer");
            }
            if let Some(run) = &mut self.run {
                run.moment.given_up.insert(key.into(), was);
            }
        }
        self.changed();
    }
}
