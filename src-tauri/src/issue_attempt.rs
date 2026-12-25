//! A card gets one issue, also when Plyloft ends while GitHub makes it.
//!
//! 1.186.0. Between the moment GitHub has the issue and the moment its
//! number is saved on the card, a quit or a crash left a card that looks
//! like it never had one, and the next Sync made a second issue. So the
//! start of the attempt is saved on the card first
//! ([`KanbanCard::gh_create_attempt`]), with the text it sends: the card may
//! be edited before anyone looks. It comes off with the number, or when
//! GitHub plainly refused. While it is there,
//!
//! - a create looks for that issue first (`github::issue_create_once`), and
//! - a read of the issues gives it back to its card ([`relink`]) instead of
//!   making a second card of it.

use crate::github::{normalised_body, CreateWindow, GhIssue, LookFor};
use crate::issue_edit::{brief_hash, GhLastRead};
use crate::kanban::{KanbanCard, KanbanStore};
use serde::{Deserialize, Serialize};

/// What was about to be sent, and when.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateAttempt {
    /// Unix ms.
    pub at: i64,
    pub title: String,
    /// Hashes ([`brief_hash`]) of the issue's whole text and of the brief.
    pub body: String,
    pub brief: String,
}

impl CreateAttempt {
    fn of(card: &KanbanCard, body: &str) -> Self {
        Self {
            at: crate::kanban::now_ms(),
            title: card.title.clone(),
            body: brief_hash(Some(&normalised_body(body))),
            brief: brief_hash(card.notes.as_deref()),
        }
    }

    /// Whether an issue with this text, made then, is the one it made.
    pub(crate) fn made(&self, title: &str, body: &str, created: chrono::DateTime<chrono::Utc>) -> bool {
        self.title.trim() == title.trim()
            && self.body == brief_hash(Some(&normalised_body(body)))
            && CreateWindow::begun_at(self.at).holds(created)
    }

    /// The card takes `number`. What was edited since is owed, judged by
    /// what the issue was made with.
    fn settle(self, card: &mut KanbanCard, number: u64, body_now: &str) {
        let title = (card.title != self.title).then(|| self.title.clone());
        let brief = (brief_hash(card.notes.as_deref()) != self.brief).then(|| self.brief.clone());
        let knowledge = brief_hash(Some(&normalised_body(body_now))) != self.body;
        card.sync_pending = title.is_some() || brief.is_some() || knowledge;
        card.gh_last_read = card.sync_pending.then(|| GhLastRead {
            title,
            brief,
            knowledge: knowledge.then(String::new),
            updated_at: None,
        });
        card.gh_issue_number = Some(number);
        card.gh_create_attempt = None;
        // Its status label went on after the number, so it never did.
        card.gh_labels_pending = true;
    }
}

/// GitHub answered, and said no: there is no issue to look for. Anything
/// else (the connection went, `gh` was ended) may have come after it.
fn refused(error: &str) -> bool {
    let said = |words: &str| error.contains(words);
    said("error connecting to")
        || said("HTTP 4")
        || said("gh auth login")
        || (said("GraphQL: ") && !said("omething went wrong"))
}

/// The issue of `card`, made with `body`: a new one, or the one an attempt
/// that Plyloft didn't see the end of had made. The caller stamps the number.
pub(crate) fn create(
    store: &KanbanStore,
    repo: &str,
    workspace_id: &str,
    card: &KanbanCard,
    body: &str,
    look_for: LookFor,
) -> Result<u64, String> {
    let earlier = store.get_card(workspace_id, &card.id)?.gh_create_attempt;
    let mark = |attempt: Option<CreateAttempt>| {
        store.with_card_unstamped(workspace_id, &card.id, |c| {
            c.gh_create_attempt = attempt;
            Ok(())
        })
    };
    let begun = std::cell::Cell::new(false);
    let make = |earlier: Option<&CreateAttempt>| {
        crate::github::issue_create_once(repo, &card.id, &card.title, body, look_for, earlier, &|| {
            mark(Some(CreateAttempt::of(card, body)))?;
            begun.set(true);
            Ok(())
        })
    };
    let mut made = make(earlier.as_ref());
    if let Ok((number, true)) = made {
        // R2: one another card already holds isn't this card's: the look-up
        // is spent, so this creates.
        if store.load(workspace_id)?.iter().any(|c| c.id != card.id && c.gh_issue_number == Some(number)) {
            made = make(None);
        }
    }
    match made {
        Ok((number, found)) => {
            if let (true, Some(attempt)) = (found, earlier) {
                let settled = store.with_card_unstamped(workspace_id, &card.id, |c| {
                    attempt.settle(c, number, body);
                    Ok(())
                });
                if let (Ok(_), Ok(now)) = (settled, store.get_card(workspace_id, &card.id)) {
                    if now.sync_pending {
                        crate::issue_edit::push_pending(store, repo, workspace_id, &now, number)?;
                    }
                }
            }
            Ok(number)
        }
        Err(error) => {
            if begun.get() && refused(&error) {
                if let Err(e) = mark(None) {
                    log::warn!("github_sync: card '{}' keeps the mark of a refused create: {e}", card.id);
                }
            }
            Err(error)
        }
    }
}

/// `issues` were just read: the cards of `local` whose issue was made while
/// Plyloft ended take it back. True when one did. Under the board's pass
/// lock, like every create.
pub(crate) fn relink(store: &KanbanStore, workspace_id: &str, repo: &str, issues: &[GhIssue], local: &[KanbanCard]) -> bool {
    let mut held: Vec<u64> = local.iter().filter_map(|c| c.gh_issue_number).collect();
    let mut relinked = false;
    for card in local.iter().filter(|c| c.gh_issue_number.is_none() && c.pr_review.is_none()) {
        let Some(attempt) = card.gh_create_attempt.clone() else { continue };
        let made = issues.iter().filter(|i| !held.contains(&i.number)).filter(|i| {
            let created = i.created_at.as_deref().and_then(|at| chrono::DateTime::parse_from_rfc3339(at).ok());
            created.is_some_and(|at| attempt.made(&i.title, &i.body, at.with_timezone(&chrono::Utc)))
        });
        let Some(number) = made.map(|i| i.number).max() else { continue };
        let settled = store.with_card_unstamped(workspace_id, &card.id, |c| {
            let body = crate::device_claim::card_issue_body(c, None);
            attempt.settle(c, number, &body);
            Ok(())
        });
        match settled {
            Ok(_) => {
                log::info!("github_sync: card '{}' is {repo}#{number}, made as Plyloft ended", card.id);
                held.push(number);
                relinked = true;
            }
            Err(e) => log::warn!("github_sync: card '{}' couldn't take {repo}#{number} back: {e}", card.id),
        }
    }
    relinked
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_card_from_before_1_186_has_no_attempt_and_one_survives_a_relaunch() {
        let old = r#"{"id":"c1","workspaceId":"ws","title":"t","columnId":"todo","createdAt":0,"updatedAt":0,"syncPending":true}"#;
        let mut card: KanbanCard = serde_json::from_str(old).unwrap();
        assert_eq!(card.gh_create_attempt, None);
        assert!(serde_json::to_value(&card).unwrap().get("ghCreateAttempt").is_none(), "left out while None");
        card.gh_create_attempt = Some(CreateAttempt::of(&card, "body"));
        let dir = tempfile::tempdir().unwrap();
        KanbanStore::new(dir.path().to_path_buf()).unwrap().save("ws", vec![card.clone()]).unwrap();
        let again = KanbanStore::new(dir.path().to_path_buf()).unwrap().get_card("ws", "c1").unwrap();
        assert_eq!(again.gh_create_attempt, card.gh_create_attempt);
    }

    #[test]
    fn only_an_answer_of_github_is_a_refusal() {
        for sure in ["HTTP 401: Bad credentials", "error connecting to api.github.com", "GraphQL: Could not resolve to a Repository", "To get started, please run: gh auth login"] {
            assert!(refused(sure), "{sure}");
        }
        for unsure in ["", "HTTP 502: Bad Gateway", "GraphQL: Something went wrong while executing your query", "read tcp: connection reset by peer", "unexpected EOF"] {
            assert!(!refused(unsure), "{unsure}");
        }
    }

    #[test]
    fn the_issue_is_known_by_its_text_and_time() {
        let card = KanbanCard::new("c".into(), "w".into(), "One".into(), Some("Do it".into()), crate::kanban::KanbanColumnId::Todo);
        let attempt = CreateAttempt::of(&card, "a\nb");
        let now = chrono::Utc::now();
        assert!(attempt.made("One", "a\r\nb\n", now));
        assert!(!attempt.made("Two", "a\nb", now));
        assert!(!attempt.made("One", "a", now));
        assert!(!attempt.made("One", "a\nb", now + chrono::Duration::minutes(10)));
        assert!(!attempt.made("One", "a\nb", now - chrono::Duration::minutes(10)));
    }
}
