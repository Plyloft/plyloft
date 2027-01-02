//! A team's run and a line of cards, kept across a restart in Plyloft's app
//! data: the goal, the limits, what was used, whose conversation is in each
//! place and where each task is. Reading it back starts nothing: whatever was
//! on is paused until the person's press. A file of its own, because an older
//! Plyloft writes `connect-work.json` again without what it doesn't know.
use super::cards::CardRun;
use super::*;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::PathBuf;

pub(in crate::connect) const FILE: &str = "connect-runs.json";
const VERSION: u64 = 1;
const MAX_BYTES: usize = 256 * 1024;
const MAX_WORKSPACES: usize = 50;
const MAX_AGE: i64 = 30 * 24 * HOUR;
/// Closed ones too. A place opened again is the same place, and the extra
/// ones are counted for good, so a team never has more.
const MAX_PLACES: usize = 2 + MAX_WORKERS as usize + MAX_EXTRA as usize;
/// More than the wakes allow.
const MAX_AFTER: usize = 100;

/// Written by the thread of `work`. The first lock is held for a moment; the
/// other from the picture to the end of the write.
#[derive(Default)]
pub(in crate::connect) struct Store(Mutex<Saved>, Mutex<()>);
#[derive(Default)]
struct Saved {
    path: Option<PathBuf>,
    /// By project: `{savedAt, team?, cards?}`.
    runs: BTreeMap<String, Value>,
    dirty: bool,
    failing: bool,
    /// Some team of last time couldn't be read.
    unknown: bool,
    leaving: Vec<String>,
    /// Said once in the window, as for the tasks.
    trouble: Option<work::Trouble>,
}
type Rooms = Mutex<HashMap<String, Room>>;

fn saved_at(v: &Value) -> i64 {
    v["savedAt"].as_i64().unwrap_or(0)
}
/// Time alone is no reason to write.
fn same(a: &Value, b: &Value) -> bool {
    let still = |v: &Value| {
        let mut v = v.clone();
        v["savedAt"] = Value::Null;
        for at in ["/team/used/ms", "/cards/ms"] {
            if let Some(ms) = v.pointer_mut(at) {
                *ms = json!(ms.as_i64().unwrap_or(0) / 60_000);
            }
        }
        v
    };
    still(a) == still(b)
}

impl Slot {
    pub(super) fn sane(&self) -> bool {
        let id = |s: &String| Uuid::parse_str(s).is_ok();
        let line = |s: &String, max| clean(s, max).is_ok_and(|c| c == *s) && !s.chars().any(char::is_control);
        id(&self.slot)
            && provider(&self.provider).is_ok()
            && self.role.as_ref().is_none_or(|r| line(r, 180))
            && self.copy_id.as_ref().is_none_or(|c| line(c, 128))
            && self.conversation.as_ref().is_none_or(id)
            && [&self.model, &self.effort].into_iter().flatten().all(|v| models::fits_a_flag(v))
            && self.account.as_deref().is_none_or(accounts::names_one)
    }
}
impl Run {
    fn sane(&self) -> bool {
        let l = &self.limits;
        clean(&self.goal, 4000).is_ok_and(|g| g == self.goal)
            && Uuid::parse_str(&self.id).is_ok()
            && (1..=MAX_PLACES).contains(&self.slots.len())
            && self.places() <= MAX_CHATS
            && self.slots.iter().enumerate().all(|(i, s)| {
                s.sane() && (s.part == Part::Lead) == (i == 0) && !self.slots[..i].iter().any(|o| o.slot == s.slot)
            })
            && l.extra <= MAX_EXTRA
            && l.wakes <= MAX_WAKES
            && l.hours <= MAX_HOURS
            && l.rounds <= MAX_ROUNDS
            && self.used.ms >= 0
            && self.after.len() <= MAX_AFTER
            && self.trials.keys().all(|p| provider(p).is_ok())
    }
}

impl Run {
    /// Of a file that doesn't say it (up to 1.192.0): every task that was given
    /// is over, was approved or checked, and the chat that plans knows. That
    /// it was about to give another one isn't in there.
    fn surely_over(&self, look: &[Look]) -> bool {
        let reviewed = self.slots.iter().any(|s| s.part == Part::Reviewer);
        let fine = |a: &After| {
            let approved = a.review == Some(Verdict::Approve);
            let checked = a.checks == Some(Checks::Passed) && a.not_run.is_empty();
            a.stage == Stage::Done && a.told && a.now.is_none() && !a.open && !a.taken && (approved || (checked && !reviewed))
        };
        look.is_empty()
            && !self.after.is_empty()
            && self.given as usize == self.after.len()
            && self.after.iter().all(fine)
            && self.slots.iter().all(|s| s.told || s.closed)
    }
}

/// What was read of one project, ready for its room.
pub(in crate::connect) type Kept = (Option<Run>, Option<CardRun>);
pub(super) fn kept(v: &Value) -> Kept {
    let team = serde_json::from_value::<Run>(v["team"].clone()).ok().filter(Run::sane).map(|mut run| {
        run.why.get_or_insert_with(|| "quit".into());
        run
    });
    let cards = serde_json::from_value::<CardRun>(v["cards"].clone()).ok().filter(CardRun::sane).map(CardRun::after_quit);
    (team, cards)
}

/// With whether something in it wasn't what Plyloft writes.
fn parse(bytes: &[u8], t: i64) -> std::result::Result<(BTreeMap<String, Value>, bool), &'static str> {
    let value: Value = serde_json::from_slice(bytes).map_err(|_| "not JSON")?;
    if value["version"].as_u64().is_some_and(|v| v > VERSION) {
        return Err("newer");
    }
    let all = value["workspaces"].as_object().ok_or("no projects in it")?;
    let mut odd = false;
    let mut runs = BTreeMap::new();
    for (ws, v) in all {
        let (team, cards) = kept(v);
        odd |= (team.is_none() && !v["team"].is_null()) || (cards.is_none() && !v["cards"].is_null());
        if clean(ws, 256).is_ok_and(|w| w == *ws) && (team.is_some() || cards.is_some()) && t - saved_at(v) < MAX_AGE {
            runs.insert(ws.clone(), v.clone());
        }
    }
    Ok((runs, odd))
}

impl Store {
    pub(in crate::connect) fn open(&self, path: PathBuf) {
        let name = |at: Option<PathBuf>| at.and_then(|p| p.file_name().map(|n| n.to_string_lossy().into_owned()));
        let trouble = |why, file| Some(work::Trouble { why, file });
        let aside = |why: &str| match crate::atomic::set_aside_unreadable(&path, why) {
            Ok(at) => (Some(BTreeMap::new()), trouble("damaged", name(at))),
            Err(_) => (None, trouble("unread", None)),
        };
        let (runs, said) = match std::fs::metadata(&path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (Some(BTreeMap::new()), None),
            Ok(m) if m.is_file() && m.len() > 4 * MAX_BYTES as u64 => aside("too large"),
            Ok(m) if m.is_file() => match std::fs::read(&path).map(|bytes| (parse(&bytes, now()), bytes)) {
                Err(_) => (None, trouble("unread", None)),
                Ok((Ok((runs, false)), _)) => (Some(runs), None),
                Ok((Ok((runs, true)), bytes)) => match crate::atomic::keep_unreadable_copy(&path, &bytes) {
                    Ok(at) => (Some(runs), trouble("partly", name(Some(at)))),
                    Err(_) => (None, trouble("unread", None)),
                },
                Ok((Err("newer"), _)) => (None, trouble("newer", None)),
                Ok((Err(why), _)) => aside(why),
            },
            _ => (None, trouble("unread", None)),
        };
        // Set aside at an earlier start, and nothing written since.
        let aside = said.is_none() && !path.exists() && !work::copies(&path).is_empty();
        {
            let mut saved = self.0.lock();
            saved.unknown = said.is_some() || aside;
            saved.trouble = said;
        }
        // Leave alone what can't be read rather than write over it.
        let Some(runs) = runs else {
            log::warn!("connect: the teams of last time couldn't be read; none is kept this time");
            return;
        };
        let mut saved = self.0.lock();
        (saved.runs, saved.path) = (runs, Some(path));
    }

    pub(in crate::connect) fn run(&self, ws: &str) -> Option<Kept> {
        self.0.lock().runs.get(ws).map(kept)
    }

    pub(in crate::connect) fn unknown(&self) -> bool {
        self.0.lock().unknown
    }
    pub(in crate::connect) fn trouble(&self) -> Option<work::Trouble> {
        self.0.lock().trouble.clone()
    }
    pub(in crate::connect) fn dismiss_trouble(&self) {
        self.0.lock().trouble = None;
    }

    /// True: it has to be tried again. Not on the window's thread, but at the
    /// quit.
    pub(in crate::connect) fn save(&self, rooms: &Rooms) -> bool {
        self.sweep(rooms, now())
    }
    fn sweep(&self, rooms: &Rooms, t: i64) -> bool {
        let _writing = self.1.lock();
        let (path, text, leaving) = {
            let mut saved = self.0.lock();
            let Some(path) = saved.path.clone() else { return false };
            let pictures: Vec<(String, Option<Value>)> =
                rooms.lock().iter().filter(|(_, r)| r.loaded).map(|(ws, r)| (ws.clone(), r.run_now(t))).collect();
            for (ws, new) in pictures {
                saved.put(ws, new);
            }
            let old: Vec<String> = saved.runs.iter().filter(|(_, v)| t - saved_at(v) >= MAX_AGE).map(|(ws, _)| ws.clone()).collect();
            for ws in old {
                saved.put(ws, None);
            }
            (path, saved.text(), std::mem::take(&mut saved.leaving))
        };
        let written = text.map_or(Ok(()), |text| crate::atomic::write_atomic_text(&path, &text));
        // Copies of a file that couldn't be read hold a goal too.
        for (copy, at) in work::copies(&path) {
            if t - at >= MAX_AGE || (!leaving.is_empty() && work::may_hold(&copy, &leaving)) {
                let _ = std::fs::remove_file(&copy);
            }
        }
        let mut saved = self.0.lock();
        if let Err(error) = &written {
            saved.dirty = true;
            if !saved.failing {
                log::warn!("connect: a team could not be saved yet: {error}");
            }
        }
        saved.failing = written.is_err();
        written.is_err()
    }
    pub(in crate::connect) fn close(&self, rooms: &Rooms) {
        self.save(rooms);
        self.0.lock().path = None;
    }
    pub(in crate::connect) fn forget(&self, ws: &str) {
        let mut saved = self.0.lock();
        saved.put(ws.into(), None);
        saved.leaving.push(ws.into());
    }
}

impl Saved {
    fn put(&mut self, ws: String, new: Option<Value>) {
        let unchanged = match (&new, self.runs.get(&ws)) {
            (None, None) => true,
            (Some(a), Some(b)) => same(a, b),
            _ => false,
        };
        if unchanged || self.path.is_none() {
            return;
        }
        match new {
            Some(v) => self.runs.insert(ws, v),
            None => self.runs.remove(&ws),
        };
        self.dirty = true;
    }
    /// Never a file the next start would refuse: the oldest goes first.
    fn text(&mut self) -> Option<String> {
        if !std::mem::take(&mut self.dirty) {
            return None;
        }
        loop {
            let text = serde_json::to_string_pretty(&json!({"version": VERSION, "workspaces": self.runs})).ok()?;
            if self.runs.len() <= MAX_WORKSPACES && text.len() <= MAX_BYTES {
                return Some(text);
            }
            let oldest = self.runs.iter().min_by_key(|(_, v)| saved_at(v)).map(|(ws, _)| ws.clone())?;
            log::warn!("connect: too much to keep, the oldest project's team was dropped");
            self.runs.remove(&oldest);
        }
    }
}

impl Room {
    pub(super) fn run_now(&self, t: i64) -> Option<Value> {
        let team = self.run.as_ref().map(|r| {
            let mut run = r.clone();
            run.used.ms = r.ms(t);
            run
        });
        let cards = self.card_run.as_ref().map(|r| {
            let mut run = r.clone();
            (run.ms, run.until) = (r.ms(t), None);
            run
        });
        (team.is_some() || cards.is_some()).then(|| json!({"savedAt": t, "team": team, "cards": cards}))
    }

    /// Once, before anything can happen in the room.
    pub(in crate::connect) fn load_run(&mut self, (team, cards): Kept) {
        self.run = team;
        self.card_run = cards;
        // The tasks have a file of their own, and a sudden end can come
        // between the two.
        let kept: HashSet<String> = self.kept.iter().map(|k| k.id.clone()).collect();
        let Some(run) = &mut self.run else { return };
        let gone = |a: &&mut After| a.stage == Stage::Working && !kept.contains(&a.task);
        let mut lost = vec![];
        for a in run.after.iter_mut().filter(gone) {
            a.stage = Stage::Done;
            lost.push((a.task.clone(), a.slot.clone()));
        }
        for (task, slot) in lost {
            run.note("lost", Some(task), Some(slot));
        }
        self.load_over();
    }

    /// A team that was finished says so again, and nothing of it is on. Any
    /// doubt leaves it paused.
    fn load_over(&mut self) {
        let left = self.task_left();
        let Some(run) = &self.run else { return };
        let over = run.why.as_deref() == Some("quit") && !left && run.finished.unwrap_or_else(|| run.surely_over(&self.look(run)));
        let Some(run) = &mut self.run else { return };
        run.finished = Some(over);
        if over {
            run.why = None;
            run.slots.iter_mut().filter(|s| s.closed).for_each(|s| s.state = SlotState::Gone);
        }
    }
    /// A task of this team is still to be done, also where nobody has it.
    pub(super) fn task_left(&self) -> bool {
        self.run.as_ref().is_some_and(|r| r.after.iter().any(|a| a.stage != Stage::Done)) || self.kept.iter().any(|k| k.open() && self.of_run(k))
    }
}
