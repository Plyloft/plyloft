//! *Create and start*: the cards the person read and ticked, a few at a time.
//! The window starts them (`cardRunStore.ts`); the record and its limits are
//! here. Shipping stays the person's.
use super::super::*;
use super::HOUR;
use std::time::Instant;

const AT_ONCE: u8 = 3;
const HOURS: u8 = 12;
const WHYS: [&str; 6] = ["person", "time", "refused", "asked", "team", "quit"];

/// What the person's sheet says.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct CardConsent {
    pub(super) proposal: String,
    /// In the order to start them.
    pub(super) ids: Vec<String>,
    pub(super) at_once: u8,
    pub(super) after_merge: bool,
    pub(super) hours: u8,
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum CardStep {
    #[default]
    Waiting,
    /// A window took it: granted once.
    Starting,
    Working,
    Ready,
    /// Refused, asked something, out of rounds, or half way at a restart.
    NeedsYou,
    Merged,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::connect) struct OneCard {
    pub(super) id: String,
    #[serde(default)]
    pub(super) step: CardStep,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::connect) struct CardRun {
    pub(super) proposal: String,
    pub(super) cards: Vec<OneCard>,
    pub(super) at_once: u8,
    pub(super) after_merge: bool,
    pub(super) hours: u8,
    /// Time while it was on, up to the last pause.
    #[serde(default)]
    pub(super) ms: i64,
    /// While it is on.
    #[serde(default)]
    pub(super) until: Option<i64>,
    /// None: it is on.
    #[serde(default)]
    pub(super) why: Option<String>,
    #[serde(skip)]
    since: Option<(i64, Instant)>,
}

impl CardRun {
    pub(in crate::connect) fn is_on(&self) -> bool {
        self.why.is_none()
    }
    pub(super) fn sane(&self) -> bool {
        let id = |s: &str| Uuid::parse_str(s).is_ok();
        id(&self.proposal)
            && (1..=10).contains(&self.cards.len())
            && self.cards.iter().enumerate().all(|(i, c)| id(&c.id) && !self.cards[..i].iter().any(|o| o.id == c.id))
            && (1..=AT_ONCE).contains(&self.at_once)
            && (1..=HOURS).contains(&self.hours)
            && self.ms >= 0
    }
    /// Read back after a restart: it waits for the person's press, and so
    /// does each card that was half way.
    pub(super) fn after_quit(mut self) -> Self {
        self.until = None;
        self.why.get_or_insert_with(|| "quit".into());
        for c in &mut self.cards {
            if matches!(c.step, CardStep::Starting | CardStep::Working) {
                c.step = CardStep::NeedsYou;
            }
        }
        self
    }
    /// By the clock that says more, as for a team.
    pub(super) fn ms(&self, t: i64) -> i64 {
        let now = self.since.map_or(0, |(from, at)| (t - from).max(at.elapsed().as_millis() as i64).max(0));
        self.ms.saturating_add(now)
    }
    fn whole(&self) -> i64 {
        i64::from(self.hours) * HOUR
    }
    fn begin(&mut self) {
        let t = now();
        self.why = None;
        self.since = Some((t, Instant::now()));
        self.until = Some(t + self.whole() - self.ms);
    }
    /// Still something to start or to follow.
    pub(in crate::connect) fn going(&self) -> bool {
        self.cards.iter().any(|c| matches!(c.step, CardStep::Waiting | CardStep::Starting | CardStep::Working))
    }
}

impl Room {
    pub(in crate::connect) fn start_cards(&mut self, consent: CardConsent) -> Result<()> {
        if self.card_run.as_ref().is_some_and(CardRun::going) {
            return Err("Other cards are still being started. End them first.".into());
        }
        let CardConsent { proposal, ids, at_once, after_merge, hours } = consent;
        let made = self.proposals.iter().find(|p| p.id == proposal).ok_or("This proposal is no longer there. Nothing was started.")?;
        if ids.iter().any(|id| !made.cards.iter().any(|c| c.id == *id && c.created)) {
            return Err("Only cards created from this proposal can be started. Nothing was started.".into());
        }
        let cards = ids.into_iter().map(|id| OneCard { id, step: CardStep::Waiting }).collect();
        let mut run = CardRun { proposal, cards, at_once, after_merge, hours, ms: 0, until: None, why: None, since: None };
        if !run.sane() {
            return Err(format!("Choose at least one card, {AT_ONCE} at a time at most, for up to {HOURS} hours."));
        }
        run.begin();
        self.card_run = Some(run);
        Ok(())
    }

    /// `starting` is a grant, once and in order. The rest is what the window
    /// saw of the card, also while the line is paused.
    pub(in crate::connect) fn step_card(&mut self, id: &str, step: CardStep) -> Result<()> {
        const NO: &str = "This card can’t be started now.";
        let run = self.card_run.as_mut().ok_or("These cards are no longer followed.")?;
        let at = run.cards.iter().position(|c| c.id == id).ok_or("This card isn’t one of these.")?;
        let was = run.cards[at].step;
        match step {
            CardStep::Starting => {
                let busy = run.cards.iter().filter(|c| matches!(c.step, CardStep::Starting | CardStep::Working)).count();
                let before = &run.cards[..at];
                let next = was == CardStep::Waiting && !before.iter().any(|c| c.step == CardStep::Waiting);
                let merged = !run.after_merge || before.iter().all(|c| c.step == CardStep::Merged);
                if run.why.is_some() || !next || !merged || busy >= usize::from(run.at_once) {
                    return Err(NO.into());
                }
            }
            _ if step == was => {}
            // Nothing was started after all: Resume tries it again.
            CardStep::Waiting if was == CardStep::Starting => {}
            CardStep::Working if was == CardStep::Starting => {}
            CardStep::NeedsYou if matches!(was, CardStep::Starting | CardStep::Working) => {}
            CardStep::Ready if matches!(was, CardStep::Working | CardStep::NeedsYou) => {}
            CardStep::Merged if matches!(was, CardStep::Working | CardStep::Ready | CardStep::NeedsYou) => {}
            _ => return Err(NO.into()),
        }
        run.cards[at].step = step;
        Ok(())
    }

    /// Cards already started go on, as any card does.
    pub(in crate::connect) fn pause_cards(&mut self, why: &str) {
        let Some(run) = self.card_run.as_mut().filter(|r| r.why.is_none()) else { return };
        // The team's stop has nothing to stop there.
        if why == "team" && !run.going() {
            return;
        }
        run.ms = run.ms(now());
        run.why = Some(WHYS.iter().find(|w| **w == why).unwrap_or(&"person").to_string());
        (run.since, run.until) = (None, None);
    }

    pub(in crate::connect) fn resume_cards(&mut self, hours: Option<u8>) -> Result<()> {
        let run = self.card_run.as_mut().ok_or("These cards are no longer followed.")?;
        if run.why.is_none() {
            return Err("These cards are already being started.".into());
        }
        let all = run.hours.saturating_add(hours.unwrap_or(0));
        if all > HOURS {
            return Err(format!("Up to {HOURS} hours in all. End this and start the cards from the Board."));
        }
        if run.ms >= i64::from(all) * HOUR {
            return Err("No time is left. Add some hours.".into());
        }
        run.hours = all;
        run.begin();
        Ok(())
    }

    /// Nothing more is started from it. The cards stay on the Board.
    pub(in crate::connect) fn end_cards(&mut self) {
        self.card_run = None;
    }

    /// Only a line that waits for the person: one at work isn't of last time.
    pub(in crate::connect) fn forget_cards(&mut self) {
        self.card_run = self.card_run.take().filter(|r| r.why.is_none() && r.going());
    }

    pub(super) fn tick_cards(&mut self, t: i64) -> bool {
        let over = self.card_run.as_ref().is_some_and(|r| r.why.is_none() && r.going() && r.ms(t) >= r.whole());
        if over {
            self.pause_cards("time");
        }
        over
    }
}
