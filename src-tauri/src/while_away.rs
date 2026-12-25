//! 1.186.0: what "While you were away" reads of the boards of projects not
//! opened yet, off the main thread: a card's last review and when its pull
//! request merged, only for the cards one of them happened to since `since`.
//! The rules are in `src/lib/whileAway.ts`.

use crate::kanban::{KanbanCard, KanbanStore};
use serde::Serialize;
use tauri::State;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewNews {
    status: String,
    verdict: Option<String>,
    at: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CardNews {
    workspace_id: String,
    id: String,
    title: String,
    review: Option<ReviewNews>,
    merged_at: Option<i64>,
}

fn news_since(workspace_id: &str, cards: &[KanbanCard], since: i64) -> Vec<CardNews> {
    cards
        .iter()
        .filter(|c| !c.archived)
        .filter_map(|c| {
            let review = c
                .builder
                .as_ref()
                .and_then(|b| b.review.as_ref())
                .filter(|r| r.at > since)
                .map(|r| ReviewNews { status: r.status.clone(), verdict: r.verdict.clone(), at: r.at });
            let merged_at = c.pr.as_ref().and_then(|p| p.merged_at).filter(|at| *at > since);
            (review.is_some() || merged_at.is_some()).then(|| CardNews {
                workspace_id: workspace_id.to_string(),
                id: c.id.clone(),
                title: c.title.clone(),
                review,
                merged_at,
            })
        })
        .collect()
}

/// A board that can't be read says nothing here: its own page says why.
#[tauri::command(async)]
pub fn while_away_cards(store: State<'_, KanbanStore>, workspace_ids: Vec<String>, since: i64) -> Vec<CardNews> {
    workspace_ids
        .iter()
        .flat_map(|id| store.load(id).map(|cards| news_since(id, &cards, since)).unwrap_or_default())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn card(id: &str, over: serde_json::Value) -> KanbanCard {
        let mut card = serde_json::to_value(KanbanCard::new(
            id.into(),
            "w".into(),
            format!("Card {id}"),
            Some("the person's notes".into()),
            crate::kanban::KanbanColumnId::InProgress,
        ))
        .unwrap();
        for (k, v) in over.as_object().unwrap() {
            card[k] = v.clone();
        }
        serde_json::from_value(card).unwrap()
    }

    #[test]
    fn only_what_happened_since_and_none_of_its_text() {
        let review = |at: i64| {
            json!({"builder": {"vendor": "claude", "bypass": false, "startedAt": 1, "snapshots": [],
                "review": {"snapshotN": 1, "provider": "codex", "status": "done", "verdict": "approve", "excerpt": "the answer", "at": at}}})
        };
        let mut archived = card("d", review(20));
        archived.archived = true;
        let cards = [
            card("a", review(20)),
            card("b", review(10)),
            card("c", json!({"pr": {"number": 4, "mergedAt": 30}})),
            archived,
            card("e", json!({})),
        ];
        let news = serde_json::to_value(news_since("w", &cards, 10)).unwrap();
        assert_eq!(
            news,
            json!([
                {"workspaceId": "w", "id": "a", "title": "Card a", "review": {"status": "done", "verdict": "approve", "at": 20}, "mergedAt": null},
                {"workspaceId": "w", "id": "c", "title": "Card c", "review": null, "mergedAt": 30},
            ])
        );
    }

    #[test]
    fn its_reads_run_off_the_main_thread() {
        assert!(include_str!("while_away.rs").contains("#[tauri::command(async)]\npub fn while_away_cards("));
        assert!(include_str!("commands.rs").contains("#[tauri::command(async)]\npub fn activity_feed("));
    }
}
