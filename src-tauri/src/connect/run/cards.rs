//! *Create and start*: the cards the person read and ticked, a few at a time.
//! The window starts them (`cardRunStore.ts`); the record and its limits are
//! here.
use super::super::*;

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
}

const SOON: &str = "Not available yet.";
impl Room {
    pub(in crate::connect) fn start_cards(&mut self, _consent: CardConsent) -> Result<()> {
        Err(SOON.into())
    }
    pub(in crate::connect) fn step_card(&mut self, _id: &str, _step: CardStep) -> Result<()> {
        Err(SOON.into())
    }
    pub(in crate::connect) fn pause_cards(&mut self, _why: &str) {}
    pub(in crate::connect) fn resume_cards(&mut self, _hours: Option<u8>) -> Result<()> {
        Err(SOON.into())
    }
    pub(in crate::connect) fn end_cards(&mut self) {}
}
