//! What it used: questions and tokens, by day and account, counted in its own
//! conversations' files each time. Only which conversations those are is kept.

use super::{Kept, Used};
use crate::ai_accounts::MAIN_ID;
use crate::chat_transcript::{ChatItem, ClaudeFold};
use crate::terminal_sessions::CliHomes;
use chrono::{DateTime, Days, Local, NaiveDate};
use serde::Serialize;
use std::collections::BTreeMap;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

/// Questions a day, unless the person sets another number.
pub(super) const LIMIT: u32 = 20;
/// Of one conversation: its end holds the last days.
const MAX_FILE: u64 = 32 * 1024 * 1024;

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Count {
    pub questions: u32,
    /// Without what Claude read again from its cache.
    pub tokens: u64,
}
impl Count {
    fn add(&mut self, other: Count) {
        self.questions += other.questions;
        self.tokens += other.tokens;
    }
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub today: Count,
    pub accounts: Vec<OfAccount>,
    pub limit: u32,
    /// "Go on today" was pressed.
    pub more: bool,
}
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OfAccount {
    pub account: String,
    pub today: Count,
    /// The last seven days, today among them.
    pub week: Count,
}
impl Usage {
    /// The question it answers now is among today's.
    pub(super) fn over(&self) -> bool {
        !self.more && self.today.questions > self.limit
    }
}

pub(super) fn today() -> NaiveDate {
    Local::now().date_naive()
}

pub(super) fn usage(kept: &Kept, today: NaiveDate, file: &dyn Fn(&Used) -> Option<PathBuf>) -> Usage {
    let from = today - Days::new(6);
    let mut by: BTreeMap<&str, (Count, Count)> = BTreeMap::new();
    for used in &kept.used {
        let days = file(used).and_then(|f| end_of(&f).ok()).map(|text| by_day(&text, from)).unwrap_or_default();
        let (of_today, week) = by.entry(&used.account).or_default();
        for (day, count) in days {
            week.add(count);
            if day == today {
                of_today.add(count);
            }
        }
    }
    let more = kept.more_on.as_deref() == Some(today.to_string().as_str());
    let mut out = Usage { limit: kept.limit.unwrap_or(LIMIT), more, ..Usage::default() };
    for (account, (of_today, week)) in by {
        out.today.add(of_today);
        out.accounts.push(OfAccount { account: account.into(), today: of_today, week });
    }
    out
}

/// Where Claude keeps it, on the account it ran on.
pub(super) fn file_of(homes: &CliHomes, used: &Used) -> Option<PathBuf> {
    let home = homes.claude_for(Some(used.account.as_str()).filter(|a| *a != MAIN_ID))?;
    crate::claude_session::find_transcript(&home, &used.conversation)
}

fn end_of(path: &Path) -> std::io::Result<String> {
    let mut file = std::fs::File::open(path)?;
    let len = file.metadata()?.len();
    file.seek(SeekFrom::Start(len.saturating_sub(MAX_FILE)))?;
    let mut bytes = Vec::new();
    file.take(MAX_FILE).read_to_end(&mut bytes)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// A question is what the person sent, as the chat shows it.
fn by_day(text: &str, from: NaiveDate) -> BTreeMap<NaiveDate, Count> {
    #[derive(serde::Deserialize)]
    struct When {
        timestamp: Option<DateTime<Local>>,
    }
    let mut days: BTreeMap<NaiveDate, ClaudeFold> = BTreeMap::new();
    for line in text.lines() {
        let Some(day) = serde_json::from_str::<When>(line).ok().and_then(|w| w.timestamp).map(|t| t.date_naive()) else { continue };
        if day >= from {
            days.entry(day).or_default().push_line(line);
        }
    }
    days.into_iter()
        .map(|(day, fold)| {
            let questions = fold.items().iter().filter(|i| matches!(i, ChatItem::User { .. })).count() as u32;
            let used = fold.usage();
            (day, Count { questions, tokens: used.input_tokens + used.output_tokens + used.cache_creation_tokens })
        })
        .collect()
}
