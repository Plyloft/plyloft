//! Cards an orchestrator proposes. Its text is untrusted: it waits here (and
//! in `connect-work.json`, `work.rs`) until the person reads it, edits it and
//! presses Create. Only that press makes a card, the way any new card is made.
//! Nothing starts unless they pressed *Create and start* (`run/cards.rs`).
//! The orchestrator then reads fixed words about those cards and no others.
// Connect is on Mac and Windows only, so elsewhere nothing is ever proposed.
#![cfg_attr(not(any(test, target_os = "macos", windows)), allow(dead_code))]

use super::*;
use crate::kanban::KanbanCard;
use crate::workspace::KanbanSyncMode;
use serde_json::{json, Value};
use std::time::Duration;

const MAX_CARDS: usize = 10;
/// In characters, the others in bytes.
const MAX_TITLE: usize = 120;
const MAX_TEXT: usize = 4000;
const MAX_ALL: usize = 32 * 1024;
const MAX_AREA: usize = 64;
const PER_HOUR: usize = 5;
const HOUR: i64 = 60 * 60 * 1000;
/// Decided proposals an orchestrator can still follow.
const MAX_FOLLOWED: usize = 5;
/// And those whose cards the Map still shows under their team.
const MAX_SHOWN: usize = 20;

/// What `cards` may say of the cards with these IDs, in fixed words. A card
/// that isn't in the answer couldn't be read.
pub(crate) type ReadCards = Box<dyn Fn(&str, &[String]) -> HashMap<String, Value> + Send + Sync>;

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(super) enum Stage {
    /// Waits for the person.
    Open,
    /// The person pressed Create.
    Creating,
    Decided,
}

/// Kept across a restart with its cards' IDs (`work.rs`). It can be decided on
/// without its chat, which follows the cards again once it is back.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Proposal {
    pub(super) id: String,
    pub(super) from: String,
    /// Whose it was, while that chat isn't here. `from` is no chat's ID then.
    #[serde(serialize_with = "named")]
    pub(super) who: Option<work::Who>,
    pub(super) at: i64,
    pub(super) stage: Stage,
    /// Hidden characters were taken out of its text.
    pub(super) cleaned: bool,
    pub(super) cards: Vec<Draft>,
}

/// The conversation ID stays in the backend.
fn named<S: serde::Serializer>(who: &Option<work::Who>, to: S) -> std::result::Result<S::Ok, S::Error> {
    who.as_ref().map(|w| json!({"name": w.name, "provider": w.provider})).serialize(to)
}
impl Proposal {
    pub(super) fn kept(id: String, who: work::Who, at: i64, stage: Stage, cleaned: bool, cards: Vec<Draft>) -> Self {
        Self { from: id.clone(), id, who: Some(who), at, stage, cleaned, cards }
    }
    pub(super) fn outlive(&mut self, who: work::Who) {
        self.from.clone_from(&self.id);
        self.who = Some(who);
    }
    pub(super) fn rejoin(&mut self, chat: String) {
        self.from = chat;
        self.who = None;
    }
}
/// What a saved card must still be: as this module would have kept it.
pub(super) fn readable(title: &str, text: &str, area: Option<&str>) -> bool {
    let same = |s: &str, lines| visible(s, lines) == (s.to_owned(), false);
    title_of(title).is_ok_and(|(t, cleaned)| t == title && !cleaned)
        && text.len() <= MAX_TEXT
        && same(text, true)
        && area.is_none_or(|a| !a.is_empty() && a.len() <= MAX_AREA && same(a, false))
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Draft {
    /// The card's own ID from the start, so no press can make it twice.
    pub(super) id: String,
    pub(super) title: String,
    pub(super) text: String,
    /// As the chat wrote it. The window looks for it among the areas.
    pub(super) area: Option<String>,
    pub(super) created: bool,
    /// The person changed the title. The chat is told that, never the title.
    #[serde(skip)]
    pub(super) retitled: bool,
}

/// One card as the person left it in the sheet.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Pick {
    pub(super) id: String,
    pub(super) title: String,
    pub(super) text: String,
    pub(super) area: Option<String>,
}

/// A proposal that went away before the person decided, though they ended
/// nothing in Connect: whose it was and how many cards, never what they said.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Lost {
    pub(super) id: String,
    pub(super) from: String,
    pub(super) name: Option<String>,
    pub(super) provider: String,
    pub(super) at: i64,
    pub(super) cards: usize,
    /// The chat is still there, but Plyloft can't verify it any more.
    pub(super) unverified: bool,
}

/// The board the sheet was opened on, and what it said about GitHub.
#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Board {
    pub(super) mode: KanbanSyncMode,
    /// Whose issues it creates.
    pub(super) repo: Option<String>,
}

#[derive(Debug, Default, Serialize, PartialEq)]
pub(crate) struct Outcome {
    /// Everything of this proposal made so far, by card ID.
    pub(super) created: Vec<String>,
    pub(super) failed: Option<Failure>,
    /// On a GitHub board: how many issues are still on their way, and how
    /// many wait for the next Sync.
    pub(super) following: usize,
    pub(super) waiting: usize,
}
#[derive(Debug, Serialize, PartialEq)]
pub(super) struct Failure {
    pub(super) id: String,
    pub(super) reason: String,
}
/// Not seen, or it turns the text round: the person would press Create on
/// something else than what they read. A blank glyph hides like the rest.
fn hides(c: char) -> bool {
    matches!(c, '\u{ad}' | '\u{34f}' | '\u{61c}' | '\u{115f}' | '\u{1160}' | '\u{17b4}' | '\u{17b5}' | '\u{180b}'..='\u{180f}' | '\u{200b}'
        | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{2800}' | '\u{3164}' | '\u{fe00}'..='\u{fe0d}' | '\u{feff}'
        | '\u{ffa0}' | '\u{fff9}'..='\u{fffb}' | '\u{1bca0}'..='\u{1bca3}' | '\u{1d173}'..='\u{1d17a}' | '\u{e0000}'..='\u{e0fff}')
        || (c.is_control() && c != '\n' && c != '\t')
}

/// Without what hides. An emoji and a Persian word need a variation selector
/// or a joiner: one of each stays, the selector right after something seen
/// and the joiner between two. A row of them would spell a text out unseen.
fn seen(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut joiner = None;
    let (mut selected, mut after) = (true, false);
    for c in text.chars().filter(|c| !hides(*c)) {
        match c {
            '\u{fe0e}' | '\u{fe0f}' if !selected && joiner.is_none() => {
                out.push(c);
                selected = true;
            }
            '\u{200c}' | '\u{200d}' if after => joiner = joiner.or(Some(c)),
            '\u{fe0e}' | '\u{fe0f}' | '\u{200c}' | '\u{200d}' => {}
            _ => {
                after = !c.is_whitespace();
                selected = !after;
                out.extend(joiner.take().filter(|_| after));
                out.push(c);
            }
        }
    }
    out
}

/// A long row of wide blanks wraps into empty lines, so it becomes two
/// spaces. Plain spaces and tabs stay: they indent code, and don't wrap.
fn narrow(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut row = String::new();
    for c in line.chars().map(Some).chain([None]) {
        if let Some(c) = c.filter(|c| *c != '\n' && c.is_whitespace()) {
            row.push(c);
            continue;
        }
        let long = !row.is_ascii() && row.chars().count() > 2;
        out.push_str(if long { "  " } else { &row });
        row.clear();
        out.extend(c);
    }
    out
}

/// The text as the person will read it, and whether something hidden went.
/// Plyloft's own marks of an issue (`<!-- plyloft:claim … -->`) hide in one
/// too, and would be believed there: they become plain text.
pub(crate) fn visible(text: &str, lines: bool) -> (String, bool) {
    let text = text.replace("\r\n", "\n").replace(['\r', '\u{2028}', '\u{2029}', '\u{85}'], "\n");
    let mut out = seen(&text);
    let mut cleaned = out.len() != text.len();
    let mut from = 0;
    while let Some(at) = out[from..].find("<!--").map(|at| from + at) {
        let inside = out[at + 4..].trim_start().trim_start_matches('/').trim_start();
        let ours = ["plyloft:", "atelier:"].iter().any(|own| inside.get(..own.len()).is_some_and(|s| s.eq_ignore_ascii_case(own)));
        if ours {
            out.insert(at + 1, ' ');
            cleaned = true;
        }
        from = at + 4;
    }
    if !lines {
        return (out.split_whitespace().collect::<Vec<_>>().join(" "), cleaned);
    }
    let out = narrow(&out);
    // An empty stretch would push what follows it out of sight.
    let mut empty = 0;
    let kept = out.trim().split('\n').filter_map(|line| {
        let blank = line.trim().is_empty();
        empty = if blank { empty + 1 } else { 0 };
        (empty <= 2).then_some(if blank { "" } else { line })
    });
    (kept.collect::<Vec<_>>().join("\n"), cleaned)
}

fn title_of(text: &str) -> Result<(String, bool)> {
    let (title, cleaned) = visible(text, false);
    if title.is_empty() || title.chars().count() > MAX_TITLE {
        return Err(format!("A card needs a title of at most {MAX_TITLE} characters, on one line."));
    }
    Ok((title, cleaned))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Proposed {
    title: String,
    text: String,
    area: Option<String>,
}

/// Fixed words and numbers of Plyloft's: no title, no text, nothing a person
/// or another AI wrote.
pub(super) fn card_words(card: &KanbanCard) -> Value {
    use crate::kanban::{card_delivery, CardDelivery, KanbanColumnId, VerifyStatus};
    use crate::pr_status::{PrChecks, PrState};
    let pr = card.pr_url.as_ref().and(card.pr.as_ref());
    let state = match (card_delivery(card), &card.column_id) {
        _ if card.archived => "archived",
        (CardDelivery::Landed, _) => "done",
        (CardDelivery::Sent, _) if pr.is_some_and(|p| p.state == PrState::Closed) => "pullRequestClosed",
        (CardDelivery::Sent, _) => "inPullRequest",
        (_, KanbanColumnId::Todo) => "notStarted",
        (_, KanbanColumnId::InProgress) => "inProgress",
        (_, KanbanColumnId::Complete) => "done",
    };
    let checks = match card.verify_status {
        VerifyStatus::None => "none",
        VerifyStatus::Queued => "queued",
        VerifyStatus::Running => "running",
        VerifyStatus::Passed => "passed",
        VerifyStatus::Failed => "failed",
        VerifyStatus::Skipped => "skipped",
        VerifyStatus::Legacy => "unknown",
    };
    let last = card.builder.as_ref().and_then(|b| b.snapshots.last()).map(|s| s.n);
    let review = match card.builder.as_ref().and_then(|b| b.review.as_ref()) {
        None => "none",
        Some(r) => match r.status.as_str() {
            "running" => "running",
            "failed" => "failed",
            "skipped" => "skipped",
            "done" if last.is_some_and(|n| n != r.snapshot_n) => "olderVersion",
            "done" => match r.verdict.as_deref() {
                Some("approve") => "approved",
                Some("changes_requested") => "changesRequested",
                _ => "incomplete",
            },
            _ => "unknown",
        },
    };
    let pr = pr.map(|p| {
        let state = match p.state {
            PrState::Open => "open",
            PrState::Merged => "merged",
            PrState::Closed => "closed",
        };
        let checks = match p.checks {
            PrChecks::None => "none",
            PrChecks::Pending => "pending",
            PrChecks::Passing => "passing",
            PrChecks::Failing => "failing",
        };
        json!({"number": p.number, "state": state, "checks": checks})
    });
    json!({"state": state, "checks": checks, "review": review, "pullRequest": pr})
}

impl Room {
    fn leads(&self, me: &str) -> Result<()> {
        if self.active(me)?.orchestrator {
            return Ok(());
        }
        Err("Only a chat the user made an orchestrator can propose cards.".into())
    }

    /// Called at every change: a proposal goes with the chat that made it,
    /// also when that chat only stops being an orchestrator.
    pub(super) fn prune_proposals(&mut self) {
        self.rejoin_proposals();
        let unverified: Vec<String> = self.nodes.iter().filter(|n| !n.capable).map(|n| n.id.clone()).collect();
        for chat in unverified {
            self.lose_proposal(&chat, true);
        }
        let nodes = &self.nodes;
        // Its cards go on while it can't be verified: they stay on the Map.
        self.proposals.retain(|p| {
            p.who.is_some() || nodes.iter().any(|n| n.id == p.from && n.orchestrator && (n.capable || p.stage != Stage::Open))
        });
    }

    /// The chat that plans a team closes, and the team is still there: the
    /// cards it proposed stay with it, by its conversation.
    pub(super) fn hold_cards(&mut self, chat: &str) {
        let Some(who) = self.nodes.iter().find(|n| n.id == chat).map(Peer::who) else { return };
        if who.conversation.is_none() || self.run.as_ref().and_then(run::Run::planner) != who.conversation {
            return;
        }
        for p in self.proposals.iter_mut().filter(|p| p.from == chat && p.who.is_none() && p.stage == Stage::Decided) {
            p.outlive(who.clone());
        }
    }

    /// What the chat that plans this team proposed, also while it isn't here.
    pub(super) fn proposed_by(&self, run: &run::Run) -> Vec<String> {
        let (planner, chats) = (run.planner(), &self.nodes);
        let its = |p: &&Proposal| {
            let chat = p.who.as_ref().map(|w| &w.conversation).or_else(|| chats.iter().find(|n| n.id == p.from).map(|n| &n.thread));
            planner.is_some() && chat == Some(&planner)
        };
        self.proposals.iter().filter(its).map(|p| p.id.clone()).collect()
    }

    /// The chat goes with a proposal the person hasn't decided on. They
    /// pressed nothing about it, so it is said until they dismiss it.
    pub(super) fn lose_proposal(&mut self, chat: &str, unverified: bool) {
        let Some(node) = self.nodes.iter().find(|n| n.id == chat) else { return };
        let Some(at) = self.proposals.iter().position(|p| p.from == chat && p.stage == Stage::Open) else { return };
        let p = self.proposals.remove(at);
        let cards = p.cards.iter().filter(|c| !c.created).count();
        self.lost.push(Lost { id: p.id, from: p.from, name: node.name.clone(), provider: node.provider.clone(), at: now(), cards, unverified });
        if self.lost.len() > MAX_FOLLOWED {
            self.lost.remove(0);
        }
    }

    /// Refused whole or kept whole, never cut.
    pub(super) fn propose_cards(&mut self, me: &str, cards: &Value) -> Result<Value> {
        self.leads(me)?;
        if self.proposals.iter().any(|p| p.from == me && p.stage != Stage::Decided) {
            return Err("The user hasn't decided on your last proposal yet. Don't propose again. Look with cards later, when the user asks.".into());
        }
        let t = now();
        self.proposed.retain(|(_, at)| t - at < HOUR);
        if self.proposed.iter().filter(|(by, _)| by == me).count() >= PER_HOUR {
            return Err(format!("At most {PER_HOUR} proposals an hour. Ask the user here instead."));
        }
        let list: Vec<Proposed> = serde_json::from_value(cards.clone())
            .map_err(|_| "Each card has a title, a text and, if needed, an area. Nothing else.")?;
        if list.is_empty() || list.len() > MAX_CARDS {
            return Err(format!("Propose 1 to {MAX_CARDS} cards at a time."));
        }
        let mut all = 0;
        let mut hidden = false;
        let mut drafts = Vec::with_capacity(list.len());
        for (n, card) in list.into_iter().enumerate() {
            let at = |e: String| format!("Card {}: {e} Nothing was proposed.", n + 1);
            let (title, a) = title_of(&card.title).map_err(at)?;
            let (text, b) = visible(&card.text, true);
            if text.is_empty() || text.len() > MAX_TEXT {
                return Err(at(format!("Write a text of at most {MAX_TEXT} bytes.")));
            }
            let (area, c) = visible(card.area.as_deref().unwrap_or_default(), false);
            if area.len() > MAX_AREA {
                return Err(at(format!("An area has at most {MAX_AREA} bytes.")));
            }
            all += title.len() + text.len();
            hidden |= a || b || c;
            let area = Some(area).filter(|a| !a.is_empty());
            drafts.push(Draft { id: id(), title, text, area, created: false, retitled: false });
        }
        if all > MAX_ALL {
            return Err(format!("All the cards together have at most {MAX_ALL} bytes. Nothing was proposed."));
        }
        let count = drafts.len();
        self.proposed.push((me.into(), t));
        self.proposals.push(Proposal { id: id(), from: me.into(), who: None, at: t, stage: Stage::Open, cleaned: hidden, cards: drafts });
        self.changed();
        Ok(json!({"cards": count, "state": "waitingForUser",
            "scope": "Nothing was created. The user reads the proposal in Plyloft, can change or drop cards, and creates them or not. Only the user can have Plyloft start them, a few at a time. Don't wait for it and don't propose the same again. Tell the user it is there. cards says later what became of them."}))
    }

    pub(super) fn dismiss_proposal(&mut self, key: &str) -> Result<()> {
        if let Some(at) = self.lost.iter().position(|l| l.id == key) {
            self.lost.remove(at);
            self.changed();
            return Ok(());
        }
        match self.proposals.iter().find(|p| p.id == key).map(|p| p.stage) {
            None => Err("This proposal is no longer there.".into()),
            Some(Stage::Creating) => Err("Its cards are already being created.".into()),
            Some(Stage::Decided) => Err("This proposal was already decided.".into()),
            Some(Stage::Open) => {
                self.settle_proposal(key);
                Ok(())
            }
        }
    }

    /// Keeps what `cards` needs, and no text.
    fn settle_proposal(&mut self, key: &str) {
        let Some(p) = self.proposals.iter_mut().find(|p| p.id == key) else { return };
        p.stage = Stage::Decided;
        p.cards.iter_mut().for_each(|c| c.text.clear());
        let from = p.from.clone();
        let mut over = self.proposals.iter().filter(|p| p.from == from && p.stage == Stage::Decided).count();
        self.proposals.retain(|p| {
            let old = p.from == from && p.stage == Stage::Decided && over > MAX_SHOWN;
            over -= usize::from(old);
            !old
        });
        self.changed();
    }

    /// The cards of its own proposals, by the title it gave them.
    pub(super) fn cards_view(&self, me: &str, known: &HashMap<String, Value>) -> Result<Value> {
        self.leads(me)?;
        let mut cards = vec![];
        let mine: Vec<_> = self.proposals.iter().filter(|p| p.from == me).collect();
        let old = mine.iter().filter(|p| p.stage == Stage::Decided).count().saturating_sub(MAX_FOLLOWED);
        for p in mine.into_iter().skip(old) {
            for c in &p.cards {
                let mut said = match (c.created, p.stage) {
                    (true, _) => known.get(&c.id).cloned().unwrap_or_else(|| json!({"state": "unknown"})),
                    (false, Stage::Decided) => json!({"state": "notCreated"}),
                    (false, _) => json!({"state": "waitingForUser"}),
                };
                said["title"] = json!(c.title);
                if c.created {
                    said["titleEdited"] = json!(c.retitled);
                }
                cards.push(said);
            }
        }
        Ok(json!({"cards": cards,
            "scope": "Only the cards the user created from your proposals, oldest first, by the title you gave. titleEdited true means the user changed it. States are Plyloft's own records of each card, not proof that the work is right. removed means the user deleted the card. notCreated means the user left it out: don't propose it again unless asked. unknown means it couldn't be read."}))
    }
}

/// Puts the proposal back if creating stops in any way it shouldn't.
struct Creating<'a>(&'a Hub, &'a str, &'a str);
impl Drop for Creating<'_> {
    fn drop(&mut self) {
        self.0.on_proposal(self.1, self.2, |p| {
            if p.stage == Stage::Creating {
                p.stage = Stage::Open;
            }
        });
    }
}

impl Hub {
    /// How to read the board, for `cards`.
    pub(crate) fn follow_cards(&self, read: ReadCards) {
        let _ = self.3.set(read);
    }

    /// Read before the room lock, never under it.
    pub(super) fn read_cards(&self, ws: &str, me: &str) -> HashMap<String, Value> {
        let ids: Vec<String> = {
            let rooms = self.0.lock();
            let mine = rooms.get(ws).into_iter().flat_map(|r| &r.proposals).filter(|p| p.from == me);
            mine.flat_map(|p| &p.cards).filter(|c| c.created).map(|c| c.id.clone()).collect()
        };
        match self.3.get() {
            Some(read) if !ids.is_empty() => read(ws, &ids),
            _ => HashMap::new(),
        }
    }

    fn on_proposal(&self, ws: &str, key: &str, change: impl FnOnce(&mut Proposal)) {
        let mut rooms = self.0.lock();
        let Some(room) = rooms.get_mut(ws) else { return };
        if let Some(p) = room.proposals.iter_mut().find(|p| p.id == key) {
            change(p);
            room.changed();
        }
    }

    /// The person's press. Everything is checked before the first card, one
    /// press at a time, and the first failure stops it: the cards after it
    /// would be out of order. What was made stays, and another press makes
    /// only the rest. `make` runs with no lock held. A press already made goes
    /// on if the chat that proposed goes meanwhile.
    pub(super) fn create_cards(&self, ws: &str, key: &str, picks: Vec<Pick>, mut make: impl FnMut(&Pick) -> Result<()>) -> Result<Outcome> {
        let (picks, mut made) = {
            let mut rooms = self.0.lock();
            let room = rooms.get_mut(ws).filter(|r| r.enabled);
            let p = room.and_then(|r| r.proposals.iter_mut().find(|p| p.id == key));
            let p = p.ok_or("This proposal is no longer there. Nothing was created.")?;
            match p.stage {
                Stage::Open => {}
                Stage::Creating => return Err("These cards are already being created.".into()),
                Stage::Decided => return Err("This proposal was already decided. Nothing was created.".into()),
            }
            let mut clean = Vec::with_capacity(picks.len());
            for (n, mut pick) in picks.into_iter().enumerate() {
                if !p.cards.iter().any(|c| c.id == pick.id) || clean.iter().any(|c: &Pick| c.id == pick.id) {
                    return Err("The proposal changed. Nothing was created.".into());
                }
                let at = |e: String| format!("Card {}: {e} Nothing was created.", n + 1);
                pick.title = title_of(&pick.title).map_err(at)?.0;
                pick.text = visible(&pick.text, true).0;
                if pick.text.len() > MAX_TEXT {
                    return Err(at(format!("Shorten its text to {MAX_TEXT} bytes.")));
                }
                clean.push(pick);
            }
            if clean.is_empty() {
                return Err("Tick at least one card.".into());
            }
            p.stage = Stage::Creating;
            let made: Vec<(String, bool)> = p.cards.iter().map(|c| (c.id.clone(), c.created)).collect();
            if let Some(room) = rooms.get_mut(ws) {
                room.changed();
            }
            (clean, made)
        };
        let _open_again = Creating(self, ws, key);
        let mut failed = None;
        for pick in &picks {
            let own = made.iter_mut().find(|(id, _)| *id == pick.id).expect("checked above");
            if own.1 {
                continue;
            }
            if let Err(reason) = make(pick) {
                failed = Some(Failure { id: pick.id.clone(), reason });
                break;
            }
            own.1 = true;
            self.on_proposal(ws, key, |p| {
                if let Some(c) = p.cards.iter_mut().find(|c| c.id == pick.id) {
                    c.created = true;
                    c.retitled = c.title != pick.title;
                }
            });
        }
        if failed.is_none() {
            if let Some(room) = self.0.lock().get_mut(ws) {
                room.settle_proposal(key);
            }
        }
        Ok(Outcome { created: made.into_iter().filter(|m| m.1).map(|m| m.0).collect(), failed, following: 0, waiting: 0 })
    }
}

/// One card, the way *New card* makes one: the plan's rule for the board, the
/// area, the author's stamp and, on a GitHub Issues board, its issue. Never
/// started. Every card is checked against the board the sheet was opened on.
pub(super) fn make_card<R: tauri::Runtime>(app: &tauri::AppHandle<R>, ws: &str, board: &Board, pick: &Pick) -> Result<()> {
    use crate::{commands, kanban, license, settings, workspace};
    use tauri::Manager;
    let workspaces = app.state::<workspace::WorkspaceStore>();
    let mode = workspaces.snapshot().workspaces.iter().find(|w| w.id == ws).map(|w| w.kanban_sync_mode);
    let mode = mode.ok_or("This project is no longer in Plyloft.")?;
    if mode != board.mode || commands::workspace_github_target(&workspaces, ws) != board.repo {
        return Err("This project’s board changed. Close this and open the proposal again.".into());
    }
    let store = app.state::<kanban::KanbanStore>();
    // Made by an earlier press whose end was lost.
    if store.load(ws)?.iter().any(|c| c.id == pick.id) {
        return Ok(());
    }
    commands::kanban_card_create(
        app.clone(),
        store,
        app.state::<settings::SettingsStore>(),
        workspaces,
        app.state::<license::LicenseStore>(),
        ws.into(),
        pick.id.clone(),
        pick.title.clone(),
        Some(pick.text.clone()).filter(|t| !t.is_empty()),
        kanban::KanbanColumnId::Todo,
        pick.area.clone(),
    )?;
    // The board orders new cards by the time they were made.
    std::thread::sleep(std::time::Duration::from_millis(2));
    Ok(())
}

/// How long the press waits for one card's issue, so that the issues come in
/// the order of the cards. Past it, it waits for none of the others.
const ISSUE_PATIENCE: Duration = Duration::from_secs(5);

/// The cards, and on a GitHub board their issues one after the other.
pub(crate) fn maker<'a, R: tauri::Runtime>(app: &'a tauri::AppHandle<R>, ws: &'a str, board: &'a Board, patience: Duration) -> impl FnMut(&Pick) -> Result<()> + 'a {
    let mut in_time = true;
    move |pick| {
        make_card(app, ws, board, pick)?;
        if in_time {
            in_time = crate::card_github_line::settle_within(ws, &pick.id, patience);
        }
        Ok(())
    }
}

/// Of the cards just made, how many issues are still on their way, and how
/// many GitHub didn't get: the next Sync makes those.
pub(crate) fn issues_left<R: tauri::Runtime>(app: &tauri::AppHandle<R>, ws: &str, board: &Board, made: &[String]) -> (usize, usize) {
    use tauri::Manager;
    if board.repo.is_none() {
        return (0, 0);
    }
    // The line first: what leaves it meanwhile is on the board by then.
    let sending: Vec<&String> = made.iter().filter(|id| !crate::card_github_line::settle_within(ws, id, Duration::ZERO)).collect();
    let cards = app.state::<crate::kanban::KanbanStore>().load(ws).unwrap_or_default();
    let without = cards.iter().filter(|c| c.gh_issue_number.is_none() && made.contains(&c.id));
    let (following, waiting): (Vec<_>, Vec<_>) = without.partition(|c| sending.contains(&&c.id));
    (following.len(), waiting.len())
}

/// Reads this computer's board, never GitHub.
pub(crate) fn read_board<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> ReadCards {
    use tauri::Manager;
    let app = app.clone();
    Box::new(move |ws, ids| {
        let Ok(board) = app.state::<crate::kanban::KanbanStore>().load(ws) else { return HashMap::new() };
        let words = |id: &String| board.iter().find(|c| c.id == *id).map_or_else(|| json!({"state": "removed"}), card_words);
        ids.iter().map(|id| (id.clone(), words(id))).collect()
    })
}

/// The person's press on Create. Off the window's thread: it writes the board
/// and can wait for GitHub. The window follows it in the room.
#[tauri::command]
pub(crate) async fn connect_cards_create(
    app: tauri::AppHandle,
    registry: tauri::State<'_, crate::pty::PtyRegistry>,
    workspace_id: String,
    proposal: String,
    cards: Vec<Pick>,
    board: Board,
) -> std::result::Result<Outcome, String> {
    let hub = registry.connect.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut done = hub.create_cards(&workspace_id, &proposal, cards, maker(&app, &workspace_id, &board, ISSUE_PATIENCE))?;
        (done.following, done.waiting) = issues_left(&app, &workspace_id, &board, &done.created);
        Ok(done)
    })
    .await
    .map_err(|_| "Creating stopped. Check the Board, then open the proposal again.".to_string())?
}

#[cfg(all(test, any(target_os = "macos", windows)))]
mod checks;
