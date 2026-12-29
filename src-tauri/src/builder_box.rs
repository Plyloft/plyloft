//! 1.184.2: Plyloft answers no screen of an AI. Every message Plyloft writes
//! by itself into a Builder's session is typed with its Enter, and on a
//! screen that asks (a trust question, a permission) that Enter is an answer.
//! So the window reads the session's screen as it is now
//! ([`builder_box_read`]), judges it (`src/lib/promptBoxState.ts`), and the
//! write ([`builder_box_write`]) draws the screen once more and goes only
//! when it is still the one that was judged. What the CLI prints after that
//! last look and before it reads the bytes is the one gap left.
//!
//! The rows are the person's screen: to the window only, never logged or
//! kept.

use crate::builder::BuilderRegistry;
use crate::builder_screens::{now_ms, ScreenGrids, ScreenSource};
use crate::pty::PtyRegistry;
use serde::Serialize;
use std::collections::HashSet;
use tauri::{AppHandle, Manager};

/// One session's whole screen now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BoxRead {
    pub vendor: String,
    /// Every row, top to bottom, the CLI's own grey text left out of its
    /// input row.
    pub rows: Vec<String>,
    /// When its PTY last printed (ms).
    pub last_output_at: Option<i64>,
    /// The person typed text the screen doesn't show yet, or may not
    /// (`pty_typed.rs`): its box isn't known, however empty it looks.
    pub typed_unseen: bool,
    /// The text in the box is the person's.
    pub typed: bool,
    /// Its program hasn't read something yet, a key or Plyloft's own words:
    /// not known either. Never true on Windows, which can't say.
    pub unread: bool,
}

/// Codex moves these around its composer while nothing happens (0.154's
/// glyphs, 0.180.0's dots): two screens that differ only there are the same.
fn is_moving_glyph(c: char) -> bool {
    matches!(c, '\u{2800}'..='\u{28FF}' | '·' | '.' | '•' | '*' | '+' | '˙')
}

/// Whether both show the same screen, but for Codex's moving glyphs.
fn same_screen(vendor: &str, a: &[String], b: &[String]) -> bool {
    let plain = |rows: &[String]| -> Vec<String> {
        let mut rows: Vec<String> = rows
            .iter()
            .map(|row| {
                if vendor != "codex" {
                    return row.trim_end().to_string();
                }
                row.chars().map(|c| if is_moving_glyph(c) { ' ' } else { c }).collect::<String>().trim_end().to_string()
            })
            .collect();
        while rows.last().is_some_and(String::is_empty) {
            rows.pop();
        }
        rows
    };
    plain(a) == plain(b)
}

/// Runs `write` only while `source`'s screen is the one `judged` shows.
/// False: nothing was written.
pub(crate) fn write_if_same(
    grids: &ScreenGrids,
    source: &ScreenSource,
    size: Option<(u16, u16)>,
    judged: &[String],
    write: impl FnOnce() -> Result<(), String>,
) -> Result<bool, String> {
    if !same_screen(&source.vendor, &grids.box_rows(source, size, now_ms()), judged) {
        return Ok(false);
    }
    match write() {
        Ok(()) => Ok(true),
        // Something typed there waits to be read or drawn: the box isn't free.
        Err(error) if error == crate::pty_io::PTY_BUSY => Ok(false),
        Err(error) => Err(error),
    }
}

/// The live Builder session on `pty_id`; None once its child has ended.
fn live_source(app: &AppHandle, pty_id: &str) -> Option<ScreenSource> {
    let source = app
        .state::<BuilderRegistry>()
        .screen_sources(&HashSet::new())
        .into_iter()
        .find(|source| source.pty_id == pty_id)?;
    (!app.state::<PtyRegistry>().exited(pty_id)).then_some(source)
}

/// The Builder session's screen as it is this instant; null when `pty_id` is
/// no live Builder's.
#[tauri::command]
pub async fn builder_box_read(app: AppHandle, pty_id: String) -> Result<Option<BoxRead>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let source = live_source(&app, &pty_id)?;
        let pty = app.state::<PtyRegistry>();
        let (rows, look) = pty.look(&pty_id, || {
            let rows = app.state::<BuilderRegistry>().screens.box_rows(&source, pty.screen_size(&pty_id), now_ms());
            let text = crate::typed_box::box_text(&source.vendor, &rows, cfg!(windows));
            (rows, text)
        });
        Some(BoxRead {
            vendor: source.vendor,
            rows,
            last_output_at: (source.last_output_at > 0).then_some(source.last_output_at),
            typed_unseen: look.unseen,
            typed: look.typed,
            unread: look.unread,
        })
    })
    .await
    .map_err(|e| format!("builder screen: {e}"))
}

/// Writes `data` into the Builder's session if its screen is still `rows`.
/// False, with nothing written, when it changed or the session has ended.
#[tauri::command]
pub async fn builder_box_write(app: AppHandle, pty_id: String, rows: Vec<String>, data: Vec<u8>) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(source) = live_source(&app, &pty_id) else { return Ok(false) };
        let pty = app.state::<PtyRegistry>();
        write_if_same(&app.state::<BuilderRegistry>().screens, &source, pty.screen_size(&pty_id), &rows, || {
            pty.write_input(&pty_id, &data, false)
        })
    })
    .await
    .map_err(|e| format!("builder write: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use parking_lot::Mutex;
    use std::sync::Arc;

    const SIZE: Option<(u16, u16)> = Some((12, 60));

    fn source(vendor: &str, capture: &Arc<Mutex<Vec<u8>>>) -> ScreenSource {
        ScreenSource { key: "c1".into(), pty_id: "p1".into(), vendor: vendor.into(), capture: capture.clone(), last_output_at: 5 }
    }

    fn paint(rows: &[&str]) -> Vec<u8> {
        crate::chat_screen::vt::paint(rows)
    }

    const RULE: &str = crate::chat_screen::vt::RULE;

    #[test]
    fn a_question_drawn_after_the_read_gets_nothing() {
        let capture = Arc::new(Mutex::new(paint(&[RULE, "❯ ", RULE, "  ? for shortcuts"])));
        let grids = ScreenGrids::default();
        let src = source("claude", &capture);
        let judged = grids.box_rows(&src, SIZE, 1);
        let written = std::cell::Cell::new(0);
        let write = || {
            written.set(written.get() + 1);
            Ok(())
        };
        assert_eq!(write_if_same(&grids, &src, SIZE, &judged, write), Ok(true));
        assert_eq!(written.get(), 1);
        // The question comes between the read and the write.
        capture.lock().extend_from_slice(&paint(&[
            RULE,
            "Trust this repository?",
            "❯ No, exit",
            "  Yes, I trust this repository",
            "enter to confirm · esc to cancel",
        ]));
        assert_eq!(write_if_same(&grids, &src, SIZE, &judged, write), Ok(false));
        assert_eq!(written.get(), 1);
        // A write that fails says so.
        let now = grids.box_rows(&src, SIZE, 2);
        assert_eq!(write_if_same(&grids, &src, SIZE, &now, || Err("pty not found".into())), Err("pty not found".into()));
        // Refused behind the person's typing: the window looks again.
        assert_eq!(write_if_same(&grids, &src, SIZE, &now, || Err(crate::pty_io::PTY_BUSY.into())), Ok(false));
    }

    #[test]
    fn codex_s_moving_dots_change_nothing_and_its_words_do() {
        let rows = |r: &[&str]| r.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let a = rows(&["", " .  •", "› Ask Codex to do anything", "  gpt-6 high"]);
        let b = rows(&["", "   ·   ⠂", "› Ask Codex to do anything", "  gpt-6 high", ""]);
        assert!(same_screen("codex", &a, &b));
        assert!(!same_screen("claude", &a, &b));
        assert!(!same_screen("codex", &a, &rows(&["", "", "› 1. Yes, proceed (y)", "  gpt-6 high"])));
    }

    /// Both CLIs draw a suggestion in their empty box, faint: the box reads
    /// empty. What the person typed is drawn plain and stays.
    #[test]
    fn a_faint_suggestion_is_no_text_in_the_box() {
        for (vendor, chevron) in [("claude", "❯"), ("codex", "›")] {
            let capture = Arc::new(Mutex::new(paint(&[RULE, &format!("{chevron} \x1b[2mFind and fix a bug\x1b[22m"), RULE])));
            let grids = ScreenGrids::default();
            let src = source(vendor, &capture);
            assert_eq!(grids.box_rows(&src, SIZE, 1)[1], chevron, "{vendor}");
            let mut now = 1;
            let mut row = |text: &str| {
                capture.lock().extend_from_slice(&paint(&[RULE, &format!("{chevron} {text}"), RULE]));
                now += 1;
                grids.box_rows(&src, SIZE, now)[1].clone()
            };
            // The cursor block over its first letter, inverted.
            assert_eq!(row("\x1b[7mF\x1b[27m\x1b[2mind and fix a bug\x1b[22m"), chevron, "{vendor}");
            assert_eq!(row("\x1b[7mF\x1b[27m\x1b[38;5;244mind and fix a bug\x1b[39m"), chevron, "{vendor}");
            // One typed letter under the block, and words with it at their start.
            assert_eq!(row("\x1b[7mF\x1b[27m"), format!("{chevron} F"));
            assert_eq!(row("\x1b[7mm\x1b[27my own words"), format!("{chevron} my own words"));
            assert_eq!(row("my own words"), format!("{chevron} my own words"));
        }
    }

    /// Claude draws the number of a menu's chosen row grey, as it does its own
    /// suggestions: without it the row reads as text in a box.
    #[test]
    fn a_menu_s_grey_number_stays() {
        let row = |text: &str| {
            let capture = Arc::new(Mutex::new(paint(&[RULE, " Do you want to proceed?", text, "   2. No", " tab to amend · esc to cancel"])));
            ScreenGrids::default().box_rows(&source("claude", &capture), SIZE, 1)[2].clone()
        };
        assert_eq!(row(" ❯ \x1b[2m1.\x1b[22m Yes"), " ❯ 1. Yes");
        assert_eq!(row(" ❯ \x1b[38;5;246m1. \x1b[39mYes"), " ❯ 1. Yes");
    }

    /// The rows the window's tests judge (`src/test/neverAnswer.test.tsx`) are
    /// the ones read here from the CLI's own bytes.
    #[test]
    fn the_windows_fixtures_are_what_is_drawn_here() {
        let file = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/test/fixtures/drawnBoxes.json");
        let json: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
        for screen in json["screens"].as_array().unwrap() {
            let capture = Arc::new(Mutex::new(screen["bytes"].as_str().unwrap().as_bytes().to_vec()));
            let vendor = screen["vendor"].as_str().unwrap();
            let mut rows = ScreenGrids::default().box_rows(&source(vendor, &capture), Some((14, 90)), 1);
            while rows.last().is_some_and(String::is_empty) {
                rows.pop();
            }
            assert_eq!(serde_json::json!(rows), screen["rows"], "{}", screen["name"]);
            assert_eq!(serde_json::json!(crate::typed_box::takes_text(vendor, &rows, false)), screen["free"], "{}", screen["name"]);
        }
    }
}
