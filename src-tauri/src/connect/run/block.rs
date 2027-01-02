//! A task that stopped with something still wrong, and the person's two ways
//! on: one more try, or the work as it is. Each answer is about one exact
//! block. What it was about is made again under the room lock, and anything
//! that moved meanwhile turns the answer down.
use super::*;
use sha2::Digest;

/// Somebody settled it already, or it is no longer there.
pub(crate) const GONE: &str = "This is already settled.";
/// It isn't what the person looked at any more.
pub(crate) const CHANGED: &str = "This changed since you looked at it. Look again, then choose.";
const NOT_NOW: &str = "This task can’t have another try now.";
const UNREAD: &str = "Plyloft can’t read this task’s folder now. Try again in a moment.";
const AGAIN_TEXT: &str = "The user asked for one more fix of this task. It goes to the same chat: wait for its report.";
const TAKEN_TEXT: &str = "The user takes this task as it is. It was not approved: never call it approved, and say so in your summary. Don't send it back for the same findings. Go on with what comes next.";
/// Up to this it is shown whole. Longer, not at all.
const WHOLE: usize = 8 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Way {
    /// A fix by the same chat, looked at like any other.
    Again,
    /// Closed without an approval, and never called good.
    Take,
}

/// What the person is asked about.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::connect) struct Block {
    pub(super) task: String,
    slot: String,
    /// checksFailed or findings.
    pub(super) what: &'static str,
    /// Fixes done, and how many it could have so far.
    pub(super) round: u8,
    pub(super) rounds: u8,
    /// The one its folder is at, as far as is known.
    commit: Option<String>,
    /// That isn't the one that was looked at.
    pub(super) moved: bool,
    /// What the reviewer wrote, or what the check printed last. None: no
    /// longer known, or too long to be shown whole.
    pub(super) found: Option<String>,
    pub(super) too_long: bool,
    pub(super) can: Vec<Way>,
    /// Of all this is about. It goes back with the answer.
    pub(super) mark: String,
}

impl After {
    /// What is still wrong, in a task that is over.
    fn stuck(&self) -> Option<&'static str> {
        match (self.stage, self.taken, self.review, self.checks) {
            (Stage::Done, false, Some(Verdict::Changes), _) => Some("findings"),
            (Stage::Done, false, _, Some(Checks::Failed)) => Some("checksFailed"),
            _ => None,
        }
    }
    /// What a review that wasn't done leaves.
    pub(super) fn unless_open(&self, verdict: Verdict) -> Verdict {
        if verdict == Verdict::NotDone && self.open { Verdict::Changes } else { verdict }
    }
}

impl Room {
    /// The blocks of a team that is on, in the order the tasks were given.
    pub(super) fn blocks(&self, run: &Run) -> Vec<Block> {
        run.after.iter().filter(|_| run.on).filter_map(|a| self.block(run, a)).collect()
    }
    fn block(&self, run: &Run, a: &After) -> Option<Block> {
        let what = a.stuck()?;
        let again = self.can_again(run, a, what).then_some(Way::Again);
        Some(Block {
            task: a.task.clone(),
            slot: a.slot.clone(),
            what,
            round: a.round,
            rounds: run.limits.rounds.saturating_add(a.more),
            commit: a.at.clone().or_else(|| a.commit.clone()),
            moved: a.at.is_some() && a.at != a.commit,
            too_long: a.found.as_ref().is_some_and(|f| f.len() > WHOLE),
            found: a.found.clone().filter(|f| f.len() <= WHOLE),
            can: again.into_iter().chain([Way::Take]).collect(),
            mark: self.mark(run, a),
        })
    }

    /// Tasks the same chat got after this one. Its folder holds them too.
    fn later(run: &Run, a: &After) -> usize {
        run.after.iter().skip_while(|b| b.task != a.task).skip(1).filter(|b| b.slot == a.slot).count()
    }
    fn in_hand(&self, chat: &str) -> usize {
        self.items.iter().filter(|x| x.kind == "task" && x.to[0] == chat && x.open()).count()
    }
    fn can_again(&self, run: &Run, a: &After, what: &str) -> bool {
        let slot = run.slots.iter().find(|s| s.slot == a.slot && s.state == SlotState::On);
        let Some((lead, chat)) = run.lead().zip(slot.and_then(|s| s.chat.as_deref())) else { return false };
        // With nothing to send back, somebody has to read the work again.
        let known = a.found.is_some() || what == "checksFailed" || self.reviewer().is_some();
        known && run.wakes_left() > 0 && Self::later(run, a) == 0 && self.in_hand(chat) == 0 && self.takes_tasks(lead, chat)
    }

    /// Everything an answer is about, in one short word. A new task for the
    /// same chat, or the same one given to another, makes it a different one.
    fn mark(&self, run: &Run, a: &After) -> String {
        let chat = run.slots.iter().find(|s| s.slot == a.slot).and_then(|s| s.chat.as_deref());
        let text = self.items.iter().find(|x| x.id == a.task).map(|x| x.text.as_str());
        let same = self.items.iter().filter(|x| x.kind == "task" && Some(x.text.as_str()) == text).count();
        let all = serde_json::json!([
            [run.id, run.on, a.task, a.slot, chat, a.now, a.stage],
            [a.round, a.more, a.commit, a.at, a.checks, a.review, a.taken, a.found],
            [Self::later(run, a), chat.map(|c| self.in_hand(c)), same],
        ]);
        format!("{:x}", sha2::Sha256::digest(all.to_string().as_bytes()))
    }

    /// The task, while it still is what the person saw.
    fn same_block(&self, task: &str, mark: &str) -> Result<(&Run, &After)> {
        let run = self.run.as_ref().ok_or(GONE)?;
        let a = run.after.iter().find(|a| a.task == task && a.stuck().is_some()).ok_or(GONE)?;
        if !run.on || self.mark(run, a) != mark {
            return Err(CHANGED.into());
        }
        Ok((run, a))
    }

    /// The person's answer. Nothing changes when it is turned down.
    pub(in crate::connect) fn unblock(&mut self, task: &str, mark: &str, way: Way) -> Result<()> {
        let (run, a) = self.same_block(task, mark)?;
        if way == Way::Again && !self.can_again(run, a, a.stuck().ok_or(GONE)?) {
            return Err(NOT_NOW.into());
        }
        let rounds = run.limits.rounds;
        let (found, by_review, before) = (a.found.clone(), a.review == Some(Verdict::Changes), a.clone());
        let a = self.after_of(task).ok_or(GONE)?;
        if way == Way::Take {
            a.taken = true;
        } else {
            // One fix of its own, once the usual ones are all used.
            a.more = a.more.max((a.round + 1).saturating_sub(rounds));
            (a.told, a.late, a.at, a.open) = (false, false, None, by_review && found.is_none());
            if let Some(found) = found {
                if let Err(why) = self.queue_fix(task, &after::fix_text(by_review, &found)) {
                    *self.after_of(task).ok_or(GONE)? = before;
                    return Err(why);
                }
            } else {
                // Lost with a restart: the same commit is looked at again, and
                // what is found goes back once more.
                (a.stage, a.now, a.checks, a.review) = (Stage::Reported, None, None, None);
            }
            // The note of before is no longer true, if it still waits.
            let old = |x: &Item| x.status == "sent" && x.report.as_ref().is_some_and(|r| r.task == task);
            self.items.iter_mut().filter(|x| old(x)).for_each(|x| x.close("expired"));
        }
        let run = self.run.as_mut().ok_or(GONE)?;
        run.look.retain(|l| l.task.as_deref() != Some(task));
        run.moment.given_up.retain(|_, was| was.task != task);
        self.say_to_lead(&format!("{}\nTask: {task}", if way == Way::Take { TAKEN_TEXT } else { AGAIN_TEXT }));
        self.changed();
        Ok(())
    }

    /// The commit the block is about, and the folder it is in while its chat
    /// is open.
    fn blocked_at(&self, task: &str, mark: &str) -> Result<Option<(Option<String>, std::path::PathBuf)>> {
        let (run, a) = self.same_block(task, mark)?;
        let chat = run.slots.iter().find(|s| s.slot == a.slot).and_then(|s| s.chat.as_deref());
        let commit = a.at.clone().or_else(|| a.commit.clone());
        Ok(chat.and_then(|c| self.peer(c).ok()).map(|p| (commit, p.cwd.clone().into())))
    }
    /// The next answer is about this commit.
    fn moved_to(&mut self, task: &str, commit: Option<String>) {
        if let Some(a) = self.after_of(task).filter(|a| a.stuck().is_some()) {
            a.at = commit;
            self.changed();
        }
    }
}

impl Hub {
    /// The person's answer, from this window or from their phone. The folder
    /// is read first, outside the lock: a commit made since is other work, and
    /// the person is shown that first. Edits without a commit are not: a chat
    /// has them at any moment, and nothing of them was looked at before.
    pub(crate) fn unblock(&self, ws: &str, task: &str, mark: &str, way: Way) -> Result<()> {
        let at = self.0.lock().get(ws).ok_or(GONE)?.blocked_at(task, mark)?;
        if let Some((commit, cwd)) = at.filter(|(commit, _)| commit.is_some()) {
            let there = facts::tree_now(&cwd).ok_or(UNREAD)?.commit.clone();
            if there != commit {
                if let Some(room) = self.0.lock().get_mut(ws) {
                    room.moved_to(task, there);
                }
                return Err(CHANGED.into());
            }
        }
        self.apply(ws, Action::Unblock { task: task.into(), mark: mark.into(), way }, None).map(drop)
    }
}
