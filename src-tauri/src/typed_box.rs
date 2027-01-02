//! 1.184.2: Plyloft answers no screen of an AI. The prompts the backend types
//! by itself — an intake's first message, Finish planning's, an agent's — go
//! into the CLI's prompt box and nowhere else: the session's screen is drawn
//! right before the text ([`TypedScreen::takes_text`]) and again right before its Enter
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
    sessions: Option<crate::pty::PtySessions>,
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
            sessions: None,
        }
    }

    /// With what the person typed there and the screen doesn't show yet: an
    /// empty box isn't one until that is drawn ([`crate::pty_io::BoxLook`]).
    pub(crate) fn of(mut self, sessions: Option<crate::pty::PtySessions>) -> Self {
        self.sessions = sessions;
        self
    }

    /// The screen now, at the PTY's (rows, cols).
    pub(crate) fn rows(&self, size: Option<(u16, u16)>) -> Vec<String> {
        self.grids.box_rows(&self.source, size, now_ms())
    }

    /// The box waits with nothing typed in it.
    pub(crate) fn takes_text(&self, size: Option<(u16, u16)>) -> bool {
        self.box_text(size).is_some_and(|text| text.is_empty())
    }

    /// The text in the box, when it waits ([`box_text`]).
    pub(crate) fn box_text(&self, size: Option<(u16, u16)>) -> Option<String> {
        let read = || box_text(&self.source.vendor, &self.rows(size), cfg!(windows));
        let Some(sessions) = &self.sessions else { return read() };
        let (text, look) = sessions.look(&self.source.pty_id, || {
            let text = read();
            (text.clone(), text)
        });
        text.filter(|_| look.known())
    }

    /// Whether the Enter of `text`, just typed, may go: waits a little for the
    /// box to show it. Another text there may be a menu's row.
    pub(crate) fn takes_enter(&self, text: &str, size: impl Fn() -> Option<(u16, u16)>, alive: impl Fn() -> bool) -> bool {
        let until = Instant::now() + HOLDS_WAIT;
        loop {
            if !alive() {
                return false;
            }
            let rows = self.rows(size());
            if holds_text(&self.source.vendor, &rows, cfg!(windows)) && shows_text(&self.source.vendor, &rows, text) {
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
pub(crate) fn is_numbered(row: &str) -> bool {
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

/// Claude's mode line cut short (`· 1 shell · en…`, real at 35 columns) where a
/// turn's words may have been, or "enter to view tasks": the down arrow left the
/// box, and its Enter isn't the box's. Not where what is cut can only be an idle
/// line's. `tileScreen.ts::claudeModeRowCut`, the same.
pub(crate) fn mode_row_cut(row: &str) -> bool {
    let row = row.trim();
    let in_hint = row.rsplit_once('(').is_some_and(|(_, rest)| !rest.contains(')'));
    let last = row.rsplit(" · ").next().unwrap_or_default().trim();
    is_mode_row(row) && row.ends_with('…') && !in_hint && !last.starts_with(['↓', '←', '?']) && !last.starts_with("/tasks")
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
    let choice = footer.iter().any(|row| is_choice(row));
    (!choice && !asks(&joined(footer))).then_some(bottom)
}

fn is_choice(row: &str) -> bool {
    inner(row).starts_with(['❯', '›', '>']) || is_numbered(row)
}

/// The rest of a box's first row, after its chevron.
fn after_chevron(row: &str) -> Option<&str> {
    inner(row).strip_prefix(['❯', '>']).filter(|rest| rest.is_empty() || rest.starts_with(' '))
}

/// Claude's own hint that its box is idle, on its mode line.
fn has_idle_hint(row: &str) -> bool {
    let row = row.to_lowercase();
    row.contains("(shift+tab to cycle)") || row.contains("? for shortcuts")
}

/// The most rows of a status line of the person's own.
const STATUS_MAX: usize = 12;

/// Without the rows of the person's own status line (Claude's `statusLine`)
/// that could be anything: a prompt sign, a number, a rule, or more rows than
/// a footer has. Only where the box is drawn whole and Claude's idle hint is
/// the last row, and nothing between them asks or shows a turn: a question
/// takes the hint's place. `promptBoxState.ts::withoutStatusRows`, the same.
fn without_status_rows(rows: &[String]) -> Vec<String> {
    let whole = || rows.to_vec();
    let Some(last) = rows.last().filter(|row| has_idle_hint(row)) else { return whole() };
    let lowest = rows.len().saturating_sub(STATUS_MAX + 2).max(2);
    let Some(bottom) = (lowest..rows.len() - 1)
        .rev()
        .find(|&at| is_bottom_rule(&rows[at]) && after_chevron(&rows[at - 1]).is_some() && is_top_rule(&rows[at - 2]))
    else {
        return whole();
    };
    let status = &rows[bottom + 1..rows.len() - 1];
    let choices = status.iter().filter(|row| is_choice(row)).count();
    let odd = choices > 0 || status.len() >= FOOTER_MAX || status.iter().any(|row| is_bottom_rule(row));
    let question = status.iter().any(|row| row.trim_end().ends_with(':') || row.split_whitespace().any(|word| word.ends_with('?')));
    let words = joined(&rows[bottom + 1..]);
    // A sign among other rows may be a menu's: only alone is it a status line's.
    if !odd || (choices > 0 && status.len() > 1) || question || asks(&words) || words.contains(['↑', '↓']) || footer_busy(&rows[bottom + 1..]) {
        return whole();
    }
    rows[..=bottom].iter().chain([last]).cloned().collect()
}

/// While its box holds text Claude draws a question above it, no choice marked,
/// and says how to answer right above the box (2.1.358, measured).
/// `tileScreen.ts::claudeAnswerHintAbove`, the same.
fn answer_hint_above(above: &[String]) -> bool {
    let mut last: Vec<&str> = above.iter().rev().map(|row| row.trim()).filter(|row| !row.is_empty()).take(3).collect();
    last.reverse();
    let words = last.join(" ").to_lowercase();
    words.contains("send or clear your message to") || words.contains("you can answer in a moment")
}

/// A running turn's words in Claude's footer, whole words: a status line may
/// name `feature/rescue`, `description-api` or a queue. Claude cuts its last
/// part short with `…`: a cut part that could start those words counts as
/// them, any other (`my-notes…`) doesn't
/// (`tileScreen.ts::claudeFooterBusy`, the same).
fn footer_busy(footer: &[String]) -> bool {
    const RUNNING: [&str; 3] = ["esc to interrupt", "ctrl+b to run in background", "press up to edit queued messages"];
    let words = joined(footer).to_lowercase();
    let words = words.split_whitespace().collect::<Vec<_>>().join(" ");
    let cut = |row: &str| {
        let row = row.trim().to_lowercase();
        let last = row.rsplit(" · ").next().unwrap_or_default().trim();
        last.strip_suffix('…').is_some_and(|stub| RUNNING.iter().any(|phrase| phrase.starts_with(stub.trim())))
    };
    words.split([' ', '(', ')', '·', ',']).any(|word| word == "esc")
        || words.contains("ctrl+b to")
        || words.contains("queued message")
        || cut(&words)
        || footer.iter().any(|row| mode_row_cut(row))
}

fn is_mode_row(row: &str) -> bool {
    row.trim_start().starts_with(['⏵', '⏸'])
}

/// Text that starts with `!` or `/`: more after it would run in the shell.
fn is_escaped(draft: &str) -> bool {
    draft.starts_with(['!', '/'])
}

/// A prompt box that waits: nothing asked, no turn running.
struct Waiting {
    /// The text in it: the person's, or Plyloft's own not sent yet. The CLI's
    /// placeholder is none, its grey suggestion was never in the rows.
    draft: String,
    /// The CLI's idle footer is under it.
    known: bool,
}

fn claude_waits(rows: &[String], windows: bool) -> Option<Waiting> {
    let rows = &without_status_rows(rows);
    let bottom = claude_bottom(rows, FOOTER_MAX, windows)?;
    // One row between its rules, the chevron's.
    if bottom < 2 || !is_top_rule(&rows[bottom - 2]) {
        return None;
    }
    let draft = after_chevron(&rows[bottom - 1])?.trim();
    let footer = &rows[bottom + 1..];
    if footer_busy(footer) {
        return None;
    }
    // Since the last finished turn: no spinner, no menu drawn over the box.
    let above = &rows[..bottom - 2];
    if answer_hint_above(above) {
        return None;
    }
    let from = above.iter().rposition(|row| row.contains("· done")).map_or(0, |at| at + 1);
    let since = &above[from..];
    if since.iter().any(|row| crate::chat_screen::is_working_line(row)) {
        return None;
    }
    // A tool at work, the last thing above the box.
    let last = above.iter().rev().find(|row| !row.trim().is_empty());
    if last.is_some_and(|row| row.trim().strip_prefix('⎿').is_some_and(|rest| rest.trim().starts_with("Running"))) {
        return None;
    }
    let menu = since.iter().rposition(|row| inner(row).starts_with('❯') && is_numbered(row));
    if menu.is_some_and(|at| !since[at + 1..].iter().any(|row| row.trim_start().starts_with(['⏺', '●', '⎿']))) {
        return None;
    }
    let draft = if draft.starts_with("Try \"") { "" } else { draft };
    Some(Waiting { draft: draft.to_string(), known: claude_known(footer) })
}

fn claude_known(footer: &[String]) -> bool {
    has_idle_hint(&joined(footer)) || footer.iter().any(|row| is_mode_row(row))
}

/// The down arrow left the box for Claude's background tasks, its hint cut
/// short: its Enter would open them ([`asks`] reads the whole hint).
fn task_chosen_cut(row: &str) -> bool {
    let row = row.trim().to_lowercase();
    let last = row.rsplit(" · ").next().unwrap_or_default().trim();
    is_mode_row(&row) && last.strip_suffix('…').is_some_and(|stub| !stub.trim().is_empty() && "enter to view tasks".starts_with(stub.trim()))
}

fn claude_holds(rows: &[String], windows: bool) -> bool {
    let rows = &without_status_rows(rows);
    // A `/` draft lists some 30 rows of commands under the box.
    let Some(bottom) = claude_bottom(rows, usize::MAX, windows) else { return false };
    let under = &rows[bottom + 1..];
    if under.iter().any(|row| task_chosen_cut(row)) {
        return false;
    }
    let Some(top) = rows[..bottom].iter().rposition(|row| is_top_rule(row)) else {
        // A long message pushed the box's top off the screen: its own footer
        // says it is the box, and not a question half drawn under a rule.
        return bottom > 0 && under.len() <= FOOTER_MAX && claude_known(under);
    };
    if answer_hint_above(&rows[..top]) {
        return false;
    }
    let Some(first) = rows.get(top + 1).filter(|_| top + 1 < bottom) else { return false };
    let Some(text) = inner(first).strip_prefix(['❯', '>']) else { return false };
    let command = text.trim_start().starts_with('/');
    let empty = text.trim().is_empty() && joined(&rows[top + 2..bottom]).is_empty();
    !empty && (command || under.len() <= FOOTER_MAX)
}

/// Codex moves these in and around its box while nothing happens.
fn is_moving_glyph(c: char) -> bool {
    matches!(c, '\u{2800}'..='\u{28FF}' | '·' | '.' | '•' | '*' | '+' | '˙')
}

/// Codex 0.179's Recap picker, drawn over a box that looks free: its key line
/// (wrapped or not) right above the box, its moving dots in or under it, or
/// cut with `…`. `attention.ts::codexMenuAboveComposer`, the same.
fn codex_menu_above(rows: &[String], at: usize) -> bool {
    const KEYS: &str = "↑↓chooseenterselect";
    let above: String = rows[at.saturating_sub(6)..at].join("\n").chars().filter(|c| !is_moving_glyph(*c)).collect();
    let Some(start) = above.rfind("↑↓") else { return false };
    if above[..start].chars().next_back().is_some_and(|c| !c.is_whitespace()) {
        return false;
    }
    let line: String = above[start..].chars().filter(|c| !c.is_whitespace()).flat_map(char::to_lowercase).collect();
    if line.split_once('…').is_some_and(|(stub, _)| KEYS.starts_with(stub)) {
        return true;
    }
    // The whole line with other words after it is one left in the transcript.
    let after = line.strip_prefix("↑↓chooseenterselectescdismisstypetocontinue");
    line.starts_with(KEYS) && after.is_none_or(str::is_empty)
}

/// Codex that never learned the terminal's colours draws its box between two
/// rules: blank, as the edges of its shaded band are.
/// `attention.ts::withoutCodexRules`, the same.
fn without_codex_rules(rows: &[String]) -> Vec<String> {
    let rule = |row: &String| row.trim_end().chars().count() >= 8 && row.trim_end().chars().all(|c| c == '─');
    let mut rows = rows.to_vec();
    let Some(at) = rows.iter().rposition(|row| row.starts_with('›')) else { return rows };
    let under = rows[at + 1..].iter().position(|row| !row.is_empty() && !row.starts_with(char::is_whitespace)).map(|n| at + 1 + n);
    if let Some(under) = under.filter(|under| at > 0 && rule(&rows[at - 1]) && rule(&rows[*under])) {
        rows[at - 1].clear();
        rows[under].clear();
    }
    rows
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
    let asked = is_numbered(&rows[at]) || asks(&words) || words.to_lowercase().contains("esc to") || codex_menu_above(rows, at);
    (own && !asked).then_some((at, footer))
}

/// Codex's own end of a turn, the last thing above its box.
fn codex_turn_ended_above(rows: &[String], at: usize) -> bool {
    let last = rows[..at].iter().rev().find(|row| row.chars().any(|c| !c.is_whitespace() && !is_moving_glyph(c)));
    last.is_some_and(|row| row.trim_start_matches(['─', ' ']).starts_with("Worked for "))
}

/// The text of Codex's box on the rows under its `›` one, where that is empty
/// (Ctrl+J, then a word): everything between it and the footer, which is the
/// last block of rows and never right under it. `rows`: its rules blank.
/// `tileScreen.ts::codexTextUnder`, the same.
fn codex_text_under(rows: &[String], at: usize) -> String {
    let mut blocks: Vec<Vec<&str>> = vec![Vec::new()];
    for row in &rows[at + 1..] {
        if row.chars().all(|c| c.is_whitespace() || is_moving_glyph(c)) {
            blocks.push(Vec::new());
        } else if let Some(block) = blocks.last_mut() {
            block.push(row.trim());
        }
    }
    let near = blocks.remove(0);
    blocks.retain(|block| !block.is_empty());
    blocks.pop();
    near.into_iter().chain(blocks.into_iter().flatten()).collect::<Vec<_>>().join(" ")
}

fn codex_waits(rows: &[String]) -> Option<Waiting> {
    let (at, footer) = codex_box(rows)?;
    let status = |row: &String| row.to_lowercase().contains("esc to interrupt") && !row.starts_with("  ");
    if rows[at.saturating_sub(12)..at].iter().any(status) {
        return None;
    }
    // The splash before Codex's trust question draws the hints alone: they
    // prove the box only under a turn that ended.
    let hints = |row: &&String| row.contains("? for shortcuts");
    if hints(footer.first()?) && !codex_turn_ended_above(rows, at) {
        return None;
    }
    let draft = rows[at].trim_start_matches('›').trim();
    let empty = draft == "Ask Codex to do anything" || draft.chars().all(|c| c.is_whitespace() || is_moving_glyph(c));
    Some(Waiting { draft: if empty { codex_text_under(rows, at) } else { draft.to_string() }, known: hints(footer.last()?) })
}

fn waits(vendor: &str, rows: &[String], windows: bool) -> Option<Waiting> {
    match vendor {
        "claude" => claude_waits(settled(rows), windows),
        "codex" => codex_waits(&without_codex_rules(settled(rows))),
        _ => None,
    }
}

/// The CLI waits at its prompt box and nothing is asked: text may be typed.
/// The box may hold the person's own ([`box_text`]).
pub(crate) fn takes_text(vendor: &str, rows: &[String], windows: bool) -> bool {
    waits(vendor, rows, windows).is_some_and(|it| !is_escaped(&it.draft) && (it.known || it.draft.is_empty()))
}

/// The text in a box that waits, empty when it is; None when the screen isn't
/// such a box.
pub(crate) fn box_text(vendor: &str, rows: &[String], windows: bool) -> Option<String> {
    waits(vendor, rows, windows).map(|it| it.draft)
}

/// Claude's box, chevron row under its top rule, is what the screen's bottom
/// shows and nothing is asked. No word on a turn: a card's chat reads that
/// from the transcript, and a spinner there may be left stale (`chat.rs`).
pub(crate) fn claude_box_shown(rows: &[String], windows: bool) -> bool {
    claude_box_text(rows, windows).is_some()
}

/// The text in that box, Claude's placeholder left out.
pub(crate) fn claude_box_text(rows: &[String], windows: bool) -> Option<String> {
    let rows = &without_status_rows(settled(rows));
    let bottom = claude_bottom(rows, FOOTER_MAX, windows)?;
    let top = rows[..bottom].iter().rposition(|row| is_top_rule(row)).filter(|top| top + 1 < bottom)?;
    if answer_hint_above(&rows[..top]) {
        return None;
    }
    let first = after_chevron(&rows[top + 1])?.trim();
    let first = if first.starts_with("Try \"") { "" } else { first };
    Some(format!("{first} {}", joined(&rows[top + 2..bottom])).trim().to_string())
}

/// The box shows `text`: its first words, its end where the box scrolled, or
/// the CLI's `[Pasted …]` block. `promptBoxState.ts::mayEnterAfterPaste`.
fn shows_text(vendor: &str, rows: &[String], text: &str) -> bool {
    const WORDS: usize = 24;
    let compact = |text: &str| -> Vec<char> {
        text.chars().filter(|c| !c.is_whitespace() && !is_moving_glyph(*c) && !matches!(c, '│' | '|')).collect()
    };
    let rows = settled(rows);
    let shown = if vendor == "codex" {
        let Some(at) = rows.iter().rposition(|row| row.starts_with('›')) else { return false };
        &rows[at..]
    } else {
        let Some(bottom) = rows.iter().rposition(|row| is_bottom_rule(row)) else { return false };
        &rows[rows[..bottom].iter().rposition(|row| is_top_rule(row)).map_or(0, |top| top + 1)..bottom]
    };
    let shown = shown.join(" ");
    let mut pasted = shown.split("[Pasted").skip(1).filter_map(|rest| rest.split_once(']'));
    if pasted.any(|(block, _)| block.contains(|c: char| c.is_ascii_digit())) {
        return true;
    }
    let (shown, text) = (compact(shown.trim_start().trim_start_matches(['❯', '›', '>'])), compact(text));
    let start = &text[..text.len().min(WORDS)];
    let end = &text[text.len().saturating_sub(WORDS)..];
    !text.is_empty() && (shown.starts_with(start) || (end.len() == WORDS && shown.windows(WORDS).any(|at| at == end)))
}

/// The box is still what the screen's bottom shows, with text in it (its
/// slash menu may be open): the Enter sends that text and answers nothing.
pub(crate) fn holds_text(vendor: &str, rows: &[String], windows: bool) -> bool {
    let rows = settled(rows);
    match vendor {
        "claude" => claude_holds(rows, windows),
        "codex" => {
            let rows = &without_codex_rules(rows);
            codex_box(rows).is_some_and(|(at, _)| !rows[at].trim_start_matches('›').trim().is_empty())
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Codex 0.180.0 on Windows, its first use (read in the tile, 2027-01-02):
    /// `codexSandbox.test.tsx` has the same screens.
    #[test]
    fn codex_takes_text_once_its_windows_sandbox_is_ready_and_not_before() {
        let screen = |above: &[&str], below: &[&str]| -> Vec<String> {
            let head = ["  >_ OpenAI Codex (v0.180.0)", "     C:\\ply-test\\repo", " "];
            head.iter().chain(above).chain(&[" "; 20]).chain(below).map(|row| row.to_string()).collect()
        };
        let notice = ["• Sandbox ready", "  Codex can now safely edit files and execute commands in", "your computer"];
        let footer = ["  GPT-6.3 Astra low · C:\\ply-test\\repo", "  ← for agents · ? for shortcuts"];
        let ready = screen(&notice, &["  Local  ctrl+x b cycle", " ", "› Ask Codex to do anything", " ", footer[0], footer[1]]);
        let asks = |rows: &[String]| crate::builder::screen_block(&rows.join("\n")).is_some();
        assert!(takes_text("codex", &ready, true) && !asks(&ready));
        let setting_up = screen(&[], &[
            "• Setting up sandbox... (0s)", "  └ Hang tight, this may take a few minutes", " ", "› Input disabled until setup completes.", " ", footer[0],
        ]);
        assert!(!takes_text("codex", &setting_up, true));
        let question = screen(&[], &[
            "  Set up the Codex agent sandbox to protect your files and control network access. Learn", "  more <https://developers.openai.com/codex/windows>", " ",
            "› 1. Set up default sandbox (requires Administrator permissions)", "  2. Use non-admin sandbox (higher risk if prompt injected)", "  3. Quit", " ", "  enter select · esc back",
        ]);
        assert!(!takes_text("codex", &question, true));
    }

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

    /// Its idle and working screens, and the menu above it, are among the recorded ones.
    #[test]
    fn a_codex_box_between_two_rules_holds_what_is_typed_there() {
        let rule = "─".repeat(116);
        let screen = |text: &str| {
            ["─ Worked for 3s • 11:22", "", &rule, &format!("› {text}"), "  and a second row", &rule, "  GPT-6.3 Astra low · ~/p", "  ? for shortcuts"].map(str::to_string)
        };
        let words = screen("my own words");
        assert!(takes_text("codex", &words, false) && holds_text("codex", &words, false));
        assert_eq!(box_text("codex", &words, false).as_deref(), Some("my own words"));
        assert!(!takes_text("codex", &screen("!ls"), false));
        assert!(!takes_text("codex", &screen("1. Trust and continue"), false));
        // One rule alone proves no box.
        let mut open = words.to_vec();
        open.remove(2);
        assert!(!takes_text("codex", &open, false) && !holds_text("codex", &open, false));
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
            let account = screen["name"].as_str().unwrap().contains("another account");
            let text = rows.join("\r\n");
            assert_eq!(crate::builder::account_question_pending(text.as_bytes()), account, "{}", screen["name"]);
            assert_eq!(crate::claude_session::blocking_screen(&text, false) == Some(crate::claude_session::ACCOUNT_QUESTION), account, "{}", screen["name"]);
            for windows in [false, true] {
                assert!(vendor != "claude" || !claude_box_shown(&rows, windows), "{}", screen["name"]);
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
        // The down arrow, pressed after the text went in, chose the background
        // tasks: the Enter would open them, said whole or cut (35 columns).
        // A turn's own words cut there don't stop the Enter of what is typed.
        for (end, goes) in [("enter to view tasks", false), ("enter to vi…", false), ("en…", false), ("esc to in…", true), ("↓ to man…", true)] {
            let mode = format!("  ⏵⏵ auto mode on · 1 shell · {end}");
            assert_eq!(holds_text("claude", &rows(&[rule, "❯ go on", rule, &mode]), false), goes, "{end}");
            assert_eq!(holds_text("claude", &rows(&["  the end of a long brief", rule, &mode]), false), goes, "{end}, no top rule");
        }
        // A question half drawn, no choice yet, under what the person said.
        assert!(!holds_text("claude", &rows(&["❯ go on", "", rule, " Bash command", "", "   rm -rf build"]), false));
        assert!(!holds_text("claude", &rows(&["❯ /hello", "", "No prompt box here"]), false));
        // A tile that ConPTY shrank has no footer: only on Windows is it proof.
        assert!(takes_text("claude", &rows(&[rule, "❯", rule]), true));
        assert!(!takes_text("claude", &rows(&[rule, "❯", rule]), false));
    }

    /// The person's own status line, and screens that only look like the box
    /// (`src/lib/promptBoxState.test.ts` reads the same file).
    #[test]
    fn a_status_line_changes_nothing_and_a_menu_beside_the_box_does() {
        let file = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/test/fixtures/boxesInDoubt.json");
        let json: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
        let mut wrong = Vec::new();
        for screen in json["screens"].as_array().unwrap() {
            let rows: Vec<String> = serde_json::from_value(screen["rows"].clone()).unwrap();
            for windows in [false, true] {
                if takes_text(screen["vendor"].as_str().unwrap(), &rows, windows) != (screen["state"] == "free") {
                    wrong.push(format!("{} windows={windows}", screen["name"]));
                }
            }
            // The text it holds, where the file says it: none of the person's is
            // missed, on whichever row it is.
            if let Some(text) = screen["text"].as_str() {
                let read = box_text(screen["vendor"].as_str().unwrap(), &rows, false).unwrap_or_default();
                if read != text {
                    wrong.push(format!("{} holds {read:?}", screen["name"]));
                }
            }
            // The card's chat and the plan exchange read the same.
            if screen["name"].as_str().unwrap().contains("chosen") && crate::chat_screen::composer_idle(&rows) {
                wrong.push(format!("{} in a card's chat", screen["name"]));
            }
        }
        assert!(wrong.is_empty(), "{wrong:#?}");
    }
}
