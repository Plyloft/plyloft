//! A team it proposed: a goal, and a task for each chat that would work. It
//! starts nothing. The person's New team page is filled with these words, and
//! whatever else a team has (planner, reviewer, checks, limits, where it
//! works) isn't a field here, so no text can ask for it.

use super::news::{clean, Memory};
use crate::ai_accounts::{main_name, MAIN_ID};
use crate::settings::ClaudeAccountsSettings;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// In characters, all of them in view: longer ones are refused, not cut.
pub(super) const MAX_GOAL: usize = 600;
pub(super) const MAX_TASK: usize = 500;
pub(super) const MAX_TASKS: usize = 5;
/// In bytes, all together: the planner gets them after the goal, within the
/// 4,000 a goal has, with a line over them, a number on each and their other
/// lines set in.
pub(super) const MAX_ALL: usize = 3_700;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Team {
    pub id: String,
    pub goal: String,
    pub tasks: Vec<Task>,
}
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub text: String,
    /// Null: the one the person's last team had there.
    pub provider: Option<&'static str>,
    /// Its id, of one that is in Settings now.
    pub account: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Asked {
    task: String,
    #[serde(default)]
    ai: Option<String>,
    #[serde(default)]
    account: Option<String>,
}

pub(super) const WAITS: &str = "One proposal already waits for the user. They take it up or dismiss it first.";

fn cleaned(what: &str, text: &str, max: usize) -> Result<String, String> {
    let text = clean(text);
    if text.is_empty() {
        return Err(format!("{what} is empty."));
    }
    if text.chars().count() > max {
        return Err(format!("{what} is over {max} characters. Write a shorter one."));
    }
    Ok(text)
}

/// Found by the name the user said, which it is never told: an account the
/// consent doesn't name isn't made known by a proposal.
pub(super) fn account_named(accounts: &ClaudeAccountsSettings, name: &str) -> Option<String> {
    let its = |other: &str| other.trim().to_lowercase() == name.trim().to_lowercase();
    let main = its(&main_name(accounts)).then(|| MAIN_ID.to_owned());
    let mut all = main.into_iter().chain(accounts.accounts.iter().filter(|a| its(&a.name)).map(|a| a.id.clone()));
    // Of two with that name the person chooses, on the page.
    all.next().filter(|_| all.next().is_none())
}
/// As the tasks are listed under the goal: in the goal it would be read as
/// one that is on no chat's tile.
fn reads_as_a_task(line: &str) -> bool {
    let line = line.trim_start().to_lowercase();
    line.strip_prefix("worker").is_some_and(|l| l.trim_start().trim_start_matches(|c: char| c.is_numeric()).trim_start().starts_with([':', '\u{ff1a}']))
}

impl Memory {
    /// What the person will see is what is kept here, cleaned already.
    pub(super) fn propose_team(&mut self, goal: &str, tasks: &Value, named: &dyn Fn(&str) -> Option<String>) -> Result<(), String> {
        if self.waits() {
            return Err(WAITS.into());
        }
        let goal = cleaned("The goal", goal, MAX_GOAL)?;
        if goal.lines().any(reads_as_a_task) {
            return Err("Put what each worker does in tasks, not in the goal.".into());
        }
        let asked: Vec<Asked> = serde_json::from_value(tasks.clone()).map_err(|_| "Give each task as task, with ai and account only if the user named them.")?;
        if !(1..=MAX_TASKS).contains(&asked.len()) {
            return Err(format!("Give 1 to {MAX_TASKS} tasks."));
        }
        let tasks = asked.into_iter().enumerate().map(|(i, one)| {
            let text = cleaned(&format!("Task {}", i + 1), &one.task, MAX_TASK)?;
            let provider = match one.ai.as_deref() {
                None => None,
                Some("Claude") => Some("Claude"),
                Some("Codex") => Some("Codex"),
                Some(_) => return Err("A team's chats run on Claude or Codex.".into()),
            };
            let account = match one.account.as_deref().filter(|a| !a.trim().is_empty()) {
                None => None,
                Some(_) if provider == Some("Codex") => return Err("Codex has one account here. Leave its account out.".into()),
                Some(name) => Some(named(name).ok_or("Plyloft has no Claude account of that name. Leave it out: the user can choose it on the page.")?),
            };
            Ok(Task { text, provider: provider.or(account.is_some().then_some("Claude")), account })
        }).collect::<Result<Vec<_>, String>>()?;
        let long = |text: &str| text.len() + 2 * text.matches('\n').count();
        if goal.len() + tasks.iter().map(|t| long(&t.text)).sum::<usize>() > MAX_ALL {
            return Err("The goal and the tasks are too long together. Write shorter ones.".into());
        }
        self.team = Some(Team { id: uuid::Uuid::new_v4().to_string(), goal, tasks });
        Ok(())
    }
}
