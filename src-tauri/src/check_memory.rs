//! Whether new card checks wait for memory (`check_queue.rs`). Only the
//! start of one is held: nothing that runs is slowed or stopped.
//!
//! `memory_facts::is_low` was made for log lines. Its two bars are too eager
//! to hold work: a busy 16 GB Mac keeps a third of its memory compressed
//! and 2 GB available for hours and answers well. Here macOS's own word on
//! memory pressure comes first, and swap alone says nothing.

use crate::memory_facts::{self, MemoryFacts};
use std::time::Duration;

const GB: u64 = 1024 * 1024 * 1024;

/// How often memory is read while a check is held; never otherwise.
pub const EVERY: Duration = Duration::from_secs(1);
/// Short of memory is several low readings, over this long at least: a
/// linker's peak passes before that.
const LOW_READINGS: u32 = 3;
const LOW_FOR: Duration = Duration::from_secs(4);
/// It has come back after several good ones, over this long.
const GOOD_READINGS: u32 = 3;
const GOOD_FOR: Duration = Duration::from_secs(10);
/// Readings further apart than this don't make a row (the computer slept,
/// or nobody was held).
const ROW_BROKEN: Duration = Duration::from_secs(15);
/// With no other card check running, none of ours will give memory back, so
/// waiting only lets a peak of something else pass.
pub const ALONE: Duration = Duration::from_secs(2 * 60);
/// The longest a check waits for memory, whatever the readings say.
pub const LONGEST: Duration = Duration::from_secs(10 * 60);
/// Those that waited their longest don't start together, on a computer still
/// short of memory: the last of 8 a minute after the first.
pub const APART: Duration = Duration::from_secs(10);

/// macOS's `kern.memorystatus_vm_pressure_level`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pressure {
    Normal,
    Warning,
    Critical,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Reading {
    Low,
    /// Not low, and not enough to go on after a shortage.
    Between,
    Good,
}

/// Low, when macOS says critical, or when what is available is less than one
/// more check is likely to need: a tenth of memory, 2 GB at most (a 64 GB
/// computer with 5 GB available isn't short). While macOS says all is well
/// that takes half as little: it counts what it can still compress. While it
/// warns, a fifth, 4 GB at most: a 16 GB Mac with two builds running was
/// measured at 2.6 to 3 GB available under that warning, moving up to 1 GB
/// to disk in 5 seconds. Good is a sixth, 4 GB at most, without a warning;
/// or a quarter with one, which can outlast the shortage.
fn judge(total: u64, available: u64, pressure: Option<Pressure>) -> Reading {
    if total == 0 {
        return Reading::Good;
    }
    let tenth = (total / 10).min(2 * GB);
    let fifth = (total / 5).min(4 * GB);
    let sixth = (total / 6).min(4 * GB);
    let quarter = (total / 4).min(6 * GB);
    let (low, good) = match pressure {
        Some(Pressure::Critical) => return Reading::Low,
        Some(Pressure::Warning) => (fifth, quarter),
        Some(Pressure::Normal) => (tenth / 2, sixth),
        None => (tenth, sixth),
    };
    if available < low {
        Reading::Low
    } else if available >= good {
        Reading::Good
    } else {
        Reading::Between
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Row {
    since: Duration,
    last: Duration,
    readings: u32,
}

impl Row {
    fn first(now: Duration) -> Self {
        Self { since: now, last: now, readings: 1 }
    }
    fn next(row: Option<Self>, now: Duration) -> Self {
        match row {
            Some(row) if now.saturating_sub(row.last) < ROW_BROKEN => Self { last: now, readings: row.readings + 1, ..row },
            _ => Self::first(now),
        }
    }
    fn lasted(&self, readings: u32, long: Duration) -> bool {
        self.readings >= readings && self.last.saturating_sub(self.since) >= long
    }
}

/// What the readings so far say.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Memory {
    #[default]
    Enough,
    /// Low, not for long enough to say so: a check is held, quietly.
    Doubtful(LowRow),
    /// Short, with the good readings in a row since.
    Short(Shortage),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LowRow(Row);
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Shortage {
    last: Duration,
    good: Option<Row>,
}

impl Memory {
    /// After one more reading at `now`. No answer from the system holds nobody.
    pub fn after(self, now: Duration, total: u64, available: u64, pressure: Option<Pressure>) -> Self {
        let reading = judge(total, available, pressure);
        match self {
            // One nobody followed says nothing about now.
            Memory::Short(shortage) if now.saturating_sub(shortage.last) >= ROW_BROKEN => {
                Memory::Enough.after(now, total, available, pressure)
            }
            Memory::Short(_) if reading != Reading::Good => Memory::Short(Shortage { last: now, good: None }),
            Memory::Short(shortage) => {
                let row = Row::next(shortage.good, now);
                if row.lasted(GOOD_READINGS, GOOD_FOR) {
                    Memory::Enough
                } else {
                    Memory::Short(Shortage { last: now, good: Some(row) })
                }
            }
            _ if reading != Reading::Low => Memory::Enough,
            _ => {
                let before = if let Memory::Doubtful(LowRow(row)) = self { Some(row) } else { None };
                let row = Row::next(before, now);
                if row.lasted(LOW_READINGS, LOW_FOR) {
                    Memory::Short(Shortage { last: now, good: None })
                } else {
                    Memory::Doubtful(LowRow(row))
                }
            }
        }
    }

    /// In a word, for a person, right after the reading it is made of.
    /// Enough is said of a good reading only: a check may start on less.
    pub fn word(self, total: u64, available: u64, pressure: Option<Pressure>) -> Option<Word> {
        if total == 0 {
            return None;
        }
        Some(match (self, judge(total, available, pressure)) {
            (Memory::Short(_), _) if pressure == Some(Pressure::Critical) => Word::Critical,
            (Memory::Short(_), _) => Word::Short,
            (Memory::Enough, Reading::Good) => Word::Good,
            _ => Word::Little,
        })
    }

    /// Short, and said so.
    pub fn is_short(self) -> bool {
        matches!(self, Memory::Short(_))
    }

    /// A check that waited for memory has just started: the next one waits
    /// for good readings with that one at work, so they don't all start
    /// together.
    pub fn after_a_start(now: Duration) -> Self {
        Memory::Short(Shortage { last: now, good: None })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Word {
    Good,
    /// Not good, and not short for certain.
    Little,
    Short,
    /// Short, and macOS says it can't make room any more.
    Critical,
}

/// The word as it is told: near the bar it doesn't come and go. Little is
/// told at once; good again only after [`GOOD_LOOKS`] in a row.
#[derive(Debug, Default)]
pub struct Told {
    word: Option<Word>,
    good: u32,
}
const GOOD_LOOKS: u32 = 3;

impl Told {
    /// `opened`: the person has just opened the figures. What was told before
    /// that nobody read, so one good look is enough.
    pub fn next(&mut self, word: Option<Word>, opened: bool) -> Option<Word> {
        self.good = if word == Some(Word::Good) { self.good + 1 } else { 0 };
        if opened || self.word != Some(Word::Little) || self.good == 0 || self.good >= GOOD_LOOKS {
            self.word = word;
        }
        self.word
    }
}

/// Whether a check whose turn it is may start. `waited`: since memory first
/// held it, whatever happened in between, so the longest wait is a promise,
/// give or take [`APART`]; `since_last`: since one last started for having
/// waited enough.
pub fn may_start(memory: Memory, others_run: bool, waited: Duration, since_last: Option<Duration>, anyway: bool) -> bool {
    let longest = if others_run { LONGEST } else { ALONE };
    anyway || memory == Memory::Enough || (waited >= longest && since_last.is_none_or(|since| since >= APART))
}

/// How the line reads memory and time; tests hand in their own.
pub struct Watch {
    pub read: Box<dyn Fn() -> Option<(MemoryFacts, Option<Pressure>)> + Send + Sync>,
    /// A clock that only goes forward.
    pub now: Box<dyn Fn() -> Duration + Send + Sync>,
    /// `None`: nobody looks again by itself (tests do).
    pub every: Option<Duration>,
}

impl Watch {
    pub fn system() -> Self {
        let start = std::time::Instant::now();
        Self { read: Box::new(read), now: Box::new(move || start.elapsed()), every: Some(EVERY) }
    }
}

fn read() -> Option<(MemoryFacts, Option<Pressure>)> {
    let facts = memory_facts::read()?;
    #[cfg(debug_assertions)]
    if let Some(pretend) = std::env::var_os("PLYLOFT_TEST_MEMORY") {
        return Some(pretended(facts, std::path::Path::new(&pretend)));
    }
    Some((facts, memory_facts::pressure()))
}

/// For a walk in a development build, without filling the computer's memory:
/// the file holds the gigabytes to pretend are available. No file, or no
/// number in it: the real reading.
#[cfg(debug_assertions)]
fn pretended(mut facts: MemoryFacts, file: &std::path::Path) -> (MemoryFacts, Option<Pressure>) {
    let gigabytes = std::fs::read_to_string(file).ok().and_then(|text| text.trim().parse::<f64>().ok());
    match gigabytes {
        Some(gigabytes) => {
            facts.available_bytes = (gigabytes * GB as f64) as u64;
            (facts, None)
        }
        None => (facts, memory_facts::pressure()),
    }
}

#[cfg(test)]
#[path = "check_memory_tests.rs"]
mod tests;
