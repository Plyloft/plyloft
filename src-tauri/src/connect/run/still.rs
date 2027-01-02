//! A team never stands still in silence. Whatever the reason, something that
//! is due and on which nothing has moved for some minutes is named, with the
//! place it waits at: what a chat was given or was to be woken for, a chat to
//! open or to write to first, a report to look at. Only a chat seen at work
//! whose terminal prints, or one that asks the person (it has its own row),
//! starts the wait again. The reasons are for the log alone, in fixed words.
use super::*;

/// Longer than any one step of Plyloft's own takes: the wake, then the second
/// one, each with its time for an answer (`tasks.rs`).
const STILL: i64 = 6 * 60_000;
/// And over all those steps together, whatever comes between them.
const CAP: i64 = 15 * 60_000;
/// The chat that plans, at its prompt with no task given.
const NO_PLAN: i64 = 60_000;
/// With nothing due at all, later than a team left with something running
/// takes to be ready.
const REST: i64 = STILL + 60_000;
/// The line of all checks, or a copy being made ready: both can be slow and
/// go on by themselves.
const SLOW: i64 = 30 * 60_000;
/// A program at work prints more often than this.
const PRINTS: i64 = 60_000;
/// A computer that slept did nothing meanwhile.
const STEP: i64 = 5000;

/// Why the window or the backend didn't write to a chat (`heldReason.ts`).
const REASONS: [&str; 21] = [
    "notOpen", "ended", "asks", "plan", "conversation", "turnOpen", "working", "workingBefore", "search", "noBox", "typed", "justTyped",
    "boxBefore", "questionUnread", "typedUnread", "noProof", "notDrawn", "moved", "typedUnseen", "backend", "unknown",
];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum What {
    /// The chat has something open.
    Open,
    /// The same, and only something it left on still runs.
    Background,
    /// It ended its turn and gave no task.
    Plan,
    /// A chat to open, or to write to for the first time.
    Start,
    /// Finished work that Plyloft is to look at.
    Check,
    /// Its checks still wait for their turn or for memory.
    Line,
    /// Its copy is still being made ready.
    Copy,
    /// Nothing is due, and the team isn't ready either.
    Rest,
}
#[derive(Clone, Debug, PartialEq, Serialize)]
pub(super) struct Still {
    pub(super) slot: String,
    pub(super) what: What,
}
/// What is due at a place, and what it looked like: another look starts the
/// wait again.
struct Due {
    slot: String,
    what: What,
    /// What the row says: it can change without starting the wait again.
    says: What,
    mark: String,
    /// What is the same through Plyloft's own steps: from its first moment on
    /// it is named after `CAP` at the latest.
    base: Option<String>,
    wait: i64,
}
impl Due {
    fn new(slot: &Slot, what: What, mark: String, wait: i64) -> Self {
        Self { slot: slot.slot.clone(), what, says: what, mark, base: None, wait }
    }
}
#[derive(Clone, Debug, Default)]
pub(super) struct Waits {
    since: HashMap<(String, What), (String, i64)>,
    /// By place: how long the same has been due there, over all steps.
    all: HashMap<String, (String, i64)>,
    looked: Option<i64>,
    pub(super) named: Vec<Still>,
    /// By terminal: how much it printed, and when that last grew.
    prints: HashMap<String, (u64, i64)>,
    /// By terminal: why nothing was written there the last time.
    refused: HashMap<String, &'static str>,
}

impl Room {
    /// Seen at work, and its terminal says so too: what the window read may
    /// be a screen from before.
    fn moves(&self, run: &Run, chat: &str, t: i64) -> bool {
        match self.state_of(chat, t) {
            ChatState::Working => {
                let pty = self.peer(chat).map(|p| p.pty.as_str()).unwrap_or_default();
                run.moment.waits.prints.get(pty).is_some_and(|(_, at)| t - at < PRINTS)
            }
            // The question has its row, and the limit pauses the team.
            ChatState::AsksPerson | ChatState::UsageLimit => true,
            ChatState::YourTurn | ChatState::Background | ChatState::Unknown => false,
        }
    }

    fn dues(&self, run: &Run, t: i64) -> Vec<Due> {
        let mut all: Vec<Due> = vec![];
        let left_on = |chat: &str| self.states.get(chat).is_some_and(|(s, _)| *s == ChatState::Background);
        // The person has a row for it already.
        let by_itself = |s: &Slot| matches!(s.why.as_deref(), Some("settingUp" | "busy"));
        let asks = run.slots.iter().any(|s| s.state == SlotState::Held && !by_itself(s));
        let states: String = run.slots.iter().map(|s| format!("{:?}{:?} ", s.state, s.why)).collect();
        let copies = |s: &Slot| s.state == SlotState::Held && s.why.as_deref() == Some("settingUp");
        let preparing = run.slots.iter().any(copies);
        for s in &run.slots {
            let starts = matches!(s.state, SlotState::ToOpen | SlotState::Opening | SlotState::ToMessage | SlotState::Messaging);
            if copies(s) {
                all.push(Due::new(s, What::Copy, String::new(), SLOW));
            // The one that plans is written to once a chat that works is there.
            } else if (s.state == SlotState::Held && by_itself(s)) || (starts && !((asks || preparing) && s.part == Part::Lead)) {
                all.push(Due::new(s, What::Start, states.clone(), STILL));
            }
            let Some(chat) = s.chat.as_deref().filter(|_| s.state == SlotState::On) else { continue };
            let new = |x: &&Item| x.status == "sent" && x.received.is_empty();
            let waits = |x: &&Item| {
                x.to.first().is_some_and(|to| to == chat)
                    && match x.kind {
                        // One behind another's check isn't its yet.
                        "task" => x.open() && (!new(x) || self.run_hands(x, chat)),
                        "note" => new(x),
                        _ => false,
                    }
            };
            let open: Vec<&Item> = self.items.iter().filter(waits).collect();
            // At its wait for what comes, it takes it by itself.
            let listens = self.listening.contains(chat) && !open.iter().any(new);
            if open.is_empty() || listens || self.moves(run, chat, t) {
                continue;
            }
            // Each wake is a step that Plyloft took by itself, and it says so
            // when they are over. None comes twice, and `CAP` is over all of them,
            // so a chat it can do nothing about is still named.
            let step = |x: &Item| {
                let has = |keys: &HashSet<String>| u8::from(keys.contains(&x.id));
                format!("{} {} {}{}{} ", x.id, x.status, u8::from(x.woken), has(&run.moment.nudged), has(&run.moment.nudge))
            };
            let mark = open.iter().map(|x| step(x)).collect();
            let what = if left_on(chat) { What::Background } else { What::Open };
            // A second wake that can't be typed is given up at about `STILL`.
            let wait = if open.iter().any(|x| run.moment.nudge.contains(&x.id)) { REST } else { STILL };
            let base = open.iter().map(|x| format!("{} {} ", x.id, x.status)).collect();
            all.push(Due { base: Some(base), ..Due::new(s, what, mark, wait) });
        }
        let noted = |a: &After| self.items.iter().any(|x| x.status == "sent" && x.report.as_ref().is_some_and(|r| r.task == a.task));
        for a in &run.after {
            let Some(slot) = run.slots.iter().find(|s| s.slot == a.slot) else { continue };
            let wait = match a.stage {
                Stage::Reported if !asks => STILL,
                // One that runs ends by itself.
                Stage::Checking if after::runs(&a.task) => continue,
                Stage::Checking => SLOW,
                // Its report waits at the orchestrator's place.
                Stage::Done if !a.told && !noted(a) => STILL,
                Stage::Reviewing | Stage::Fixing if a.now.is_none() => STILL,
                // The person's row, the chat's own, or over.
                Stage::Reported | Stage::AsksChecks | Stage::Working | Stage::Reviewing | Stage::Fixing | Stage::Done => continue,
            };
            let mut due = Due::new(slot, What::Check, format!("{} {:?} {}", a.task, a.stage, a.round), wait);
            if a.stage == Stage::Checking && after::in_line(&a.task) {
                due.says = What::Line;
            }
            all.push(due);
        }
        let lead = run.slots.iter().find(|s| s.part == Part::Lead && s.state == SlotState::On);
        let works = |s: &Slot| s.chat.as_deref().is_some_and(|c| self.moves(run, c, t) || self.listening.contains(c));
        if let Some(lead) = lead.filter(|_| all.is_empty() && !asks && !self.ready_for(t) && !run.slots.iter().any(works)) {
            // With tasks given, whatever is open was looked at above.
            if !run.after.iter().any(|a| a.stage != Stage::Done) {
                let state = lead.chat.as_deref().map_or(ChatState::Unknown, |c| self.state_of(c, t));
                let (what, wait) = match state {
                    _ if run.given > 0 => (What::Rest, REST),
                    ChatState::YourTurn => (What::Plan, NO_PLAN),
                    _ => (What::Plan, STILL),
                };
                all.push(Due::new(lead, what, format!("{}", state == ChatState::YourTurn), wait));
            }
        }
        all
    }

    /// At every beat of a team that is on.
    pub(super) fn tick_still(&mut self, t: i64) {
        let Some(run) = self.run.as_ref() else { return };
        let dues = if run.on { self.dues(run, t) } else { vec![] };
        let was = &run.moment.waits;
        let gone = was.looked.map_or(0, |at| (t - at).clamp(0, STEP));
        let (mut since, mut all) = (HashMap::new(), HashMap::new());
        let mut named: Vec<Still> = vec![];
        for due in dues {
            let key = (due.slot, due.what);
            let waited = match was.since.get(&key) {
                Some((mark, waited)) if *mark == due.mark => waited + gone,
                _ => 0,
            };
            let total = due.base.map_or(0, |base| {
                let total = match was.all.get(&key.0) {
                    Some((b, total)) if *b == base => total + gone,
                    _ => 0,
                };
                all.insert(key.0.clone(), (base, total));
                total
            });
            if (waited >= due.wait || total >= CAP) && !named.iter().any(|n| n.slot == key.0) {
                named.push(Still { slot: key.0.clone(), what: due.says });
            }
            since.insert(key, (due.mark, waited));
        }
        for n in named.iter().filter(|n| !was.named.contains(n)) {
            let said = self.why_still(run, n, t);
            log::warn!("connect: nothing has moved for some minutes in a team: {said}");
        }
        let waits = &mut self.run.as_mut().expect("found above").moment.waits;
        (waits.since, waits.all, waits.named, waits.looked) = (since, all, named, Some(t));
    }

    /// Fixed words only: no name, no text.
    pub(super) fn why_still(&self, run: &Run, still: &Still, t: i64) -> String {
        let Some(slot) = run.slots.iter().find(|s| s.slot == still.slot) else { return format!("{:?}", still.what) };
        let refused = slot.pty.as_deref().and_then(|p| run.moment.waits.refused.get(p)).copied().unwrap_or("none");
        let chat = slot.chat.as_deref();
        let state = chat.map_or(ChatState::Unknown, |c| self.state_of(c, t));
        let held = chat.and_then(|c| self.held_now(c, t)).unwrap_or("none");
        format!("{:?}, {} {:?}, place {:?}, chat {state:?}, held {held}, last refusal {refused}", still.what, slot.provider, slot.part, slot.state)
    }

    /// `all`: what each terminal printed so far.
    pub(super) fn saw_prints(&mut self, all: &HashMap<String, u64>, t: i64) {
        let Some(run) = &mut self.run else { return };
        let prints = &mut run.moment.waits.prints;
        prints.retain(|pty, _| all.contains_key(pty));
        for pty in run.slots.iter().filter_map(|s| s.pty.as_ref()) {
            let Some(&n) = all.get(pty) else { continue };
            match prints.get_mut(pty) {
                Some((was, at)) if *was != n => (*was, *at) = (n, t),
                Some(_) => {}
                None => drop(prints.insert(pty.clone(), (n, t))),
            }
        }
    }

    pub(in crate::connect) fn note_refused(&mut self, pty: &str, why: &str) {
        let Some(why) = REASONS.iter().find(|r| **r == why) else { return };
        let Some(run) = &mut self.run else { return };
        if run.slots.iter().any(|s| s.pty.as_deref() == Some(pty)) {
            run.moment.waits.refused.insert(pty.into(), why);
        }
    }
}

/// The window says why it wrote nothing to a chat of a team. For the log.
#[tauri::command]
pub(crate) fn connect_refused(registry: tauri::State<'_, crate::pty::PtyRegistry>, workspace_id: String, pty: String, why: String) {
    if let Some(room) = registry.connect.0.lock().get_mut(&workspace_id) {
        room.note_refused(&pty, &why);
    }
}

#[cfg(all(test, any(target_os = "macos", windows)))]
mod checks;
