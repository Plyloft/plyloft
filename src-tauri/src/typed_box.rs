//! 1.184.2: Plyloft answers no screen of an AI. The prompts the backend types
//! by itself — an intake's first message, Finish planning's, an agent's — go
//! into the CLI's prompt box and nowhere else: the session's screen is drawn
//! right before the text ([`takes_text`]) and again right before its Enter
//! ([`holds_text`]). A screen neither knows is not the box. The Builder's
//! messages are the window's (`builder_box.rs`, `src/lib/promptBoxState.ts`),
//! whose rules these are.
//!
//! The rows are read in memory: never logged or kept.

use crate::builder_screens::{now_ms, ScreenGrids, ScreenSource};
use parking_lot::Mutex;
use std::sync::Arc;
use std::time::{Duration, Instant};

/// How long an Enter waits for the box to show the text just typed. After
/// it the text stays in the box, for the person's own Enter.
const HOLDS_WAIT: Duration = Duration::from_secs(if cfg!(test) { 1 } else { 10 });
const HOLDS_POLL: Duration = Duration::from_millis(100);

/// One session's screen, drawn from what its PTY wrote.
pub(crate) struct TypedScreen {
    grids: ScreenGrids,
    source: ScreenSource,
}

impl TypedScreen {
    pub(crate) fn new(pty_id: &str, vendor: &str, capture: Arc<Mutex<Vec<u8>>>) -> Self {
        Self {
            grids: ScreenGrids::default(),
            source: ScreenSource {
                key: pty_id.into(),
                pty_id: pty_id.into(),
                vendor: vendor.into(),
                capture,
                last_output_at: 0,
            },
        }
    }

    /// The screen now, at the PTY's (rows, cols).
    pub(crate) fn rows(&self, size: Option<(u16, u16)>) -> Vec<String> {
        self.grids.box_rows(&self.source, size, now_ms())
    }

    pub(crate) fn takes_text(&self, size: Option<(u16, u16)>) -> bool {
        takes_text(&self.source.vendor, &self.rows(size), cfg!(windows))
    }

    /// Whether the text's Enter may go: waits a little for the box to draw it.
    pub(crate) fn takes_enter(&self, size: impl Fn() -> Option<(u16, u16)>, alive: impl Fn() -> bool) -> bool {
        let until = Instant::now() + HOLDS_WAIT;
        loop {
            if !alive() {
                return false;
            }
            if holds_text(&self.source.vendor, &self.rows(size()), cfg!(windows)) {
                return true;
            }
            if Instant::now() >= until {
                return false;
            }
            std::thread::sleep(HOLDS_POLL);
        }
    }
}

/// The most rows under Claude's box: its footer.
const FOOTER_MAX: usize = 4;

fn settled(rows: &[String]) -> &[String] {
    let end = rows.iter().rposition(|row| !row.trim().is_empty()).map_or(0, |at| at + 1);
    &rows[..end]
}

fn is_rule_char(c: char) -> bool {
    matches!(c, '─' | '━')
}

fn is_bottom_rule(row: &str) -> bool {
    let row = row.trim().trim_start_matches('╰').trim_end_matches('╯');
    row.chars().count() >= 8 && row.chars().all(is_rule_char)
}

/// A flat rule, or one with the session's name in it.
fn is_top_rule(row: &str) -> bool {
    let row = row.trim().trim_start_matches('╭').trim_end_matches('╮');
    row.chars().take_while(|c| is_rule_char(*c)).count() >= 8 && row.chars().last().is_some_and(is_rule_char)
}

fn inner(row: &str) -> &str {
    row.trim_start_matches([' ', '│', '|']).trim_end_matches([' ', '│', '|'])
}

/// A choice: `1. …`, with or without its marker.
fn is_numbered(row: &str) -> bool {
    let row = inner(row).trim_start_matches(['❯', '›', '>']).trim_start();
    let digits = row.chars().take_while(char::is_ascii_digit).count();
    digits > 0 && row[digits..].starts_with(". ")
}

/// A question's key hint, or any other that says a menu has the keys.
fn asks(footer: &str) -> bool {
    let footer = footer.to_lowercase();
    ["enter to ", "press enter", "enter select", "enter continue", "esc to cancel", "esc to exit", "esc to go back", "esc back", "esc cancel"]
        .iter()
        .any(|hint| footer.contains(hint))
}

fn joined(rows: &[String]) -> String {
    rows.iter().map(|row| row.trim()).filter(|row| !row.is_empty()).collect::<Vec<_>>().join(" ")
}

/// Claude's box from the bottom rule down: that rule's row, when what is
/// under it is a footer and no menu.
fn claude_bottom(rows: &[String], footer_max: usize, windows: bool) -> Option<usize> {
    let bottom = rows.iter().rposition(|row| is_bottom_rule(row))?;
    let footer = &rows[bottom + 1..];
    // ConPTY drops the rows under the box when the tile shrinks; on a Mac a
    // rule drawn last is a screen half drawn.
    if (footer.is_empty() && !windows) || footer.len() > footer_max {
        return None;
    }
    let choice = footer.iter().any(|row| inner(row).starts_with(['❯', '›', '>']) || is_numbered(row));
    (!choice && !asks(&joined(footer))).then_some(bottom)
}

/// Text that starts with `!` or `/`: more after it would run in the shell.
fn is_escaped(draft: &str) -> bool {
    draft.starts_with(['!', '/'])
}

fn claude_takes(rows: &[String], windows: bool) -> bool {
    let Some(bottom) = claude_bottom(rows, FOOTER_MAX, windows) else { return false };
    // One row between its rules, the chevron's.
    if bottom < 2 || !is_top_rule(&rows[bottom - 2]) {
        return false;
    }
    let Some(draft) = inner(&rows[bottom - 1]).strip_prefix(['❯', '>']) else { return false };
    if !(draft.is_empty() || draft.starts_with(' ')) {
        return false;
    }
    let (draft, footer) = (draft.trim(), joined(&rows[bottom + 1..]).to_lowercase());
    let running = ["esc", "ctrl+b", "queued", "es…"].iter().any(|word| footer.contains(word));
    let known = claude_known(&footer);
    let empty = draft.is_empty() || draft.starts_with("Try \"");
    if running || is_escaped(draft) || !(known || empty) {
        return false;
    }
    // Since the last finished turn: no spinner, no menu drawn over the box.
    let above = &rows[..bottom - 2];
    let from = above.iter().rposition(|row| row.contains("· done")).map_or(0, |at| at + 1);
    let since = &above[from..];
    if since.iter().any(|row| crate::chat_screen::is_working_line(row)) {
        return false;
    }
    // A tool at work, the last thing above the box.
    let last = above.iter().rev().find(|row| !row.trim().is_empty());
    if last.is_some_and(|row| row.trim().strip_prefix('⎿').is_some_and(|rest| rest.trim().starts_with("Running"))) {
        return false;
    }
    let menu = since.iter().rposition(|row| inner(row).starts_with('❯') && is_numbered(row));
    menu.is_none_or(|at| since[at + 1..].iter().any(|row| row.trim_start().starts_with(['⏺', '●', '⎿'])))
}

fn claude_known(footer: &str) -> bool {
    footer.contains("shift+tab to cycle") || footer.contains("? for shortcuts") || footer.starts_with(['⏵', '⏸'])
}

fn claude_holds(rows: &[String], windows: bool) -> bool {
    // A `/` draft lists some 30 rows of commands under the box.
    let Some(bottom) = claude_bottom(rows, usize::MAX, windows) else { return false };
    let under = &rows[bottom + 1..];
    let Some(top) = rows[..bottom].iter().rposition(|row| is_top_rule(row)) else {
        // A long message pushed the box's top off the screen: its own footer
        // says it is the box, and not a question half drawn under a rule.
        return bottom > 0 && under.len() <= FOOTER_MAX && claude_known(&joined(under).to_lowercase());
    };
    let Some(first) = rows.get(top + 1).filter(|_| top + 1 < bottom) else { return false };
    let Some(text) = inner(first).strip_prefix(['❯', '>']) else { return false };
    let command = text.trim_start().starts_with('/');
    let empty = text.trim().is_empty() && joined(&rows[top + 2..bottom]).is_empty();
    !empty && (command || under.len() <= FOOTER_MAX)
}

/// Codex's box: the last `›` row and what is under it.
fn codex_box(rows: &[String]) -> Option<(usize, Vec<&String>)> {
    let at = rows.iter().rposition(|row| row.starts_with('›'))?;
    let footer: Vec<&String> = rows[at + 1..]
        .iter()
        .filter(|row| row.chars().any(|c| !c.is_whitespace() && !matches!(c, '\u{2800}'..='\u{28FF}')))
        .collect();
    let words = footer.iter().map(|row| row.trim()).collect::<Vec<_>>().join(" ");
    let own = footer.len() <= 8 && footer.iter().all(|row| row.starts_with(' ') && !is_numbered(row));
    (own && !is_numbered(&rows[at]) && !asks(&words) && !words.to_lowercase().contains("esc to")).then_some((at, footer))
}

fn codex_takes(rows: &[String]) -> bool {
    let Some((at, footer)) = codex_box(rows) else { return false };
    let status = |row: &String| row.to_lowercase().contains("esc to interrupt") && !row.starts_with("  ");
    if rows[at.saturating_sub(12)..at].iter().any(status) {
        return false;
    }
    let draft = rows[at].trim_start_matches('›').trim();
    let empty = draft == "Ask Codex to do anything"
        || draft.chars().all(|c| c.is_whitespace() || matches!(c, '\u{2800}'..='\u{28FF}' | '·' | '.' | '•' | '*' | '+' | '˙'));
    // The splash before Codex's trust question draws the hints alone.
    let hints = |row: &&String| row.contains("? for shortcuts");
    let (Some(first), Some(last)) = (footer.first(), footer.last()) else { return false };
    !is_escaped(draft) && !hints(first) && (hints(last) || empty)
}

/// The CLI waits at its prompt box and nothing is asked: text may be typed.
pub(crate) fn takes_text(vendor: &str, rows: &[String], windows: bool) -> bool {
    match vendor {
        "claude" => claude_takes(settled(rows), windows),
        "codex" => codex_takes(settled(rows)),
        _ => false,
    }
}

/// The box is still what the screen's bottom shows, with text in it (its
/// slash menu may be open): the Enter sends that text and answers nothing.
pub(crate) fn holds_text(vendor: &str, rows: &[String], windows: bool) -> bool {
    let rows = settled(rows);
    match vendor {
        "claude" => claude_holds(rows, windows),
        "codex" => codex_box(rows).is_some_and(|(at, _)| !rows[at].trim_start_matches('›').trim().is_empty()),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn recorded() -> Vec<(String, String, String, Vec<String>)> {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut out = Vec::new();
        for dir in ["builder_screens_fixtures", "compare_fixtures/screens"] {
            for entry in std::fs::read_dir(root.join(dir)).unwrap() {
                let path = entry.unwrap().path();
                let text = std::fs::read_to_string(&path).unwrap().replace("\r\n", "\n").replace('\u{a0}', " ");
                let (head, body) = text.split_once("\n# ----\n").unwrap();
                let key = |name: &str| head.lines().find_map(|line| line.strip_prefix(&format!("# {name}: "))).map(str::to_string);
                let label = key("screen").or_else(|| key("verdict")).unwrap_or_default();
                let name = path.file_name().unwrap().to_string_lossy().into_owned();
                out.push((name, key("vendor").unwrap(), label, body.lines().map(str::to_string).collect()));
            }
        }
        assert!(out.len() > 80, "the recorded screens were read");
        out
    }

    /// Every recorded screen of both CLIs, Mac and Windows: an idle one takes
    /// text, one that asks takes neither text nor an Enter, one at work no text.
    #[test]
    fn only_an_idle_box_takes_text() {
        // Not proof enough, so nothing is typed: a spinner out of the scan, a
        // narrow turn at work, Codex's splash before its trust question.
        let unknown = [
            "claude-2.1-spinner-outside-scan.synthetic.txt",
            "codex-0.171-narrow-working.synthetic.txt",
            "codex-0.171-mac-trust-2-splash.txt",
        ];
        let mut wrong = Vec::new();
        for (name, vendor, label, rows) in recorded() {
            let (takes, holds) = (takes_text(&vendor, &rows, false), holds_text(&vendor, &rows, false));
            let right = match label.as_str() {
                "idle" | "ready" => takes != unknown.contains(&name.as_str()),
                "asking" => !takes && !holds,
                "working" | "running" | "nothing drawn" => !takes,
                "draft" => holds,
                other => panic!("{name}: {other}"),
            };
            if !right {
                wrong.push(format!("{name}: {label} takes={takes} holds={holds}"));
            }
        }
        assert!(wrong.is_empty(), "{wrong:#?}");
    }

    /// The questions as the CLIs draw them (`src/test/neverAnswer.test.tsx`
    /// reads the same file), on a Mac's screen and in a ConPTY.
    #[test]
    fn no_question_takes_text_or_an_enter() {
        let file = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/test/fixtures/agentQuestions.json");
        let json: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
        let screens = json["screens"].as_array().unwrap();
        assert!(screens.len() >= 18);
        for screen in screens {
            let rows: Vec<String> = serde_json::from_value(screen["rows"].clone()).unwrap();
            let vendor = screen["vendor"].as_str().unwrap();
            // The card says so too: the question that ended the walk's sessions.
            if screen["name"].as_str().unwrap().contains("trust this") {
                let text = rows.join("\r\n");
                assert!(crate::builder::trust_question_pending(text.as_bytes()), "{}", screen["name"]);
                assert!(vendor == "codex" || crate::claude_session::asks_for_folder_trust(&text), "{}", screen["name"]);
            }
            for windows in [false, true] {
                assert!(!takes_text(vendor, &rows, windows), "{}", screen["name"]);
                assert!(!holds_text(vendor, &rows, windows), "{}", screen["name"]);
            }
        }
    }

    #[test]
    fn a_typed_message_takes_its_enter_with_the_slash_menu_open_or_no_top_rule() {
        let rows = |r: &[&str]| r.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let rule = "────────────────";
        let mut menu = vec![rule, "❯ /hello", rule];
        menu.extend(["  /hello      Say hello"; 30]);
        assert!(holds_text("claude", &rows(&menu), false));
        assert!(holds_text("claude", &rows(&["  the end of a long brief", "  1. its list", rule, "  ⏵⏵ auto mode on"]), false));
        assert!(!holds_text("claude", &rows(&[rule, "❯", rule, "  ⏵⏵ auto mode on"]), false));
        // A question half drawn, no choice yet, under what the person said.
        assert!(!holds_text("claude", &rows(&["❯ go on", "", rule, " Bash command", "", "   rm -rf build"]), false));
        assert!(!holds_text("claude", &rows(&["❯ /hello", "", "No prompt box here"]), false));
        // A tile that ConPTY shrank has no footer: only on Windows is it proof.
        assert!(takes_text("claude", &rows(&[rule, "❯", rule]), true));
        assert!(!takes_text("claude", &rows(&[rule, "❯", rule]), false));
    }
}
