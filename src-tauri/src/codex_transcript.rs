//! Card 3.2: what a Codex terminal's own conversation file (`rollout-*.jsonl`)
//! says, as the items the Wall's chat draws (`chat_transcript.rs`). A pure
//! fold: it opens nothing, keeps what it read in memory and logs none of it.
//!
//! Measured on `codex exec` 0.180.0 (trial 0.4). *Inferred* marks what was not
//! seen in a file yet, the interactive Codex included.
//!
//! - **Everything is said twice**, as a `response_item` and as an
//!   `item_completed`. The AI's two share an id; the person's don't, and are
//!   paired by their words within the turn.
//! - **Whose the words are is written on each part**
//!   (`content_item_metadata[].provenance.type`). An older file without it
//!   goes by how the text opens.
//! - **A message is written once it is whole**, a command once it ended. Until
//!   then only the call is there, often a script: it says that something runs,
//!   not what.
//! - **A picture is a copy of Codex's own**, left in the temporary folder. Where
//!   it is stands in both records (its public source, 0.180.0): in a part of
//!   Codex's own before the picture, and in the item's `local_image`.
//! - **What Codex asks is not known to be in the file.** The screen says it.
//!
//! Tools carry the names the chat already has words for (`Bash`, `Edit`,
//! `Read`): `didWords` in `src/lib/wallChat.ts` says "Ran npm test".

use std::collections::{BTreeSet, HashMap};

use serde_json::Value;

use crate::chat_transcript::{brief, ChatItem, ToolOutcome};

/// The most kept of what a command of the person's (`!`) printed.
const PRINTED_CAP: usize = 4_000;
const DETAIL_CAP: usize = 200;

fn str_of<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

fn list<'a>(value: &'a Value, key: &str) -> &'a [Value] {
    value.get(key).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

/// What a tool works on. A file's path loses its beginning, not its name,
/// which would read as another file.
fn detail_of(name: &str, detail: &str) -> String {
    if name == "Read" || name == "Edit" { brief("path", detail) } else { capped(detail, DETAIL_CAP) }
}

fn capped(text: &str, cap: usize) -> String {
    text.chars().take(cap).collect()
}

/// The words of the parts of these kinds.
fn words(parts: &[Value], kinds: &[&str]) -> String {
    let its = parts.iter().filter(|p| str_of(p, "type").is_some_and(|k| kinds.contains(&k)));
    its.filter_map(|p| str_of(p, "text")).collect::<Vec<_>>().join("\n")
}

/// Where a picture is, in what Codex itself writes before it.
fn picture_path(before: &str) -> Option<String> {
    let (number, path) = before.strip_prefix("<image name=[Image #")?.strip_suffix("\">")?.split_once("] path=\"")?;
    (!path.is_empty() && number.bytes().all(|b| b.is_ascii_digit())).then(|| path.to_string())
}

/// Two records of one message can differ in spaces, or in what stands for a
/// picture.
fn letters(text: &str) -> String {
    text.chars().filter(|c| c.is_alphanumeric()).collect()
}

/// A call's result: a string, or its parts.
fn result_text(output: &Value) -> String {
    match output {
        Value::String(text) => text.clone(),
        Value::Array(parts) => words(parts, &["input_text", "output_text", "text"]),
        _ => String::new(),
    }
}

enum End {
    With(ToolOutcome),
    /// The script goes on in this cell.
    Cell(String),
}

/// How a call ended, by the words its result opens with. One with no known
/// opening counts as done: it doesn't say how it went.
fn ending(result: &str) -> End {
    if let Some(cell) = result.strip_prefix("Script running with cell ID ").and_then(|r| r.split_whitespace().next()) {
        return End::Cell(cell.to_string());
    }
    // Older versions: the code in words, or in JSON around the output.
    let code = ["Exit code: ", "Process exited with code "]
        .iter()
        .find_map(|p| result.lines().take(6).find_map(|l| l.trim().strip_prefix(p)))
        .and_then(|n| n.trim().parse::<i64>().ok())
        .or_else(|| serde_json::from_str::<Value>(result).ok()?.pointer("/metadata/exit_code")?.as_i64());
    End::With(if result.starts_with("aborted by user") {
        ToolOutcome::Denied
    } else if result.starts_with("Script failed") || code.is_some_and(|c| c != 0) {
        ToolOutcome::Failed
    } else {
        ToolOutcome::Done
    })
}

/// A call, before its command or change is written: the name the chat knows it
/// by, and what it says of itself. `None`: Codex's own housekeeping.
fn known_call(name: &str, input: &str) -> Option<(String, String, bool)> {
    let args = || serde_json::from_str::<Value>(input).unwrap_or(Value::Null);
    let command = |v: &Value| match v.get("cmd").or_else(|| v.get("command")) {
        Some(Value::String(c)) => c.clone(),
        Some(Value::Array(c)) => c.last().and_then(Value::as_str).unwrap_or("").to_string(),
        _ => String::new(),
    };
    Some(match name {
        "wait" | "write_stdin" | "update_plan" | "wait_agent" | "close_agent" | "send_input" => return None,
        // Its script is Codex's, not what it runs: never shown as a command.
        "exec" => ("Bash".into(), String::new(), true),
        "shell" | "shell_command" | "local_shell" | "exec_command" => ("Bash".into(), command(&args()), true),
        "apply_patch" => ("Edit".into(), String::new(), true),
        "view_image" => ("Read".into(), str_of(&args(), "path").unwrap_or("").to_string(), false),
        "web_search" => ("WebSearch".into(), String::new(), false),
        "spawn_agent" => ("Task".into(), String::new(), false),
        other => (other.to_string(), String::new(), false),
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Record {
    Response,
    Event,
}

/// A message waiting for its second record.
struct Unpaired {
    record: Record,
    person: bool,
    text: String,
    images: u32,
    at: usize,
}

/// A call whose command or change comes in a line of its own.
struct Call {
    at: usize,
    turn: u64,
    taken: bool,
}

#[derive(Default)]
pub(crate) struct CodexFold {
    items: Vec<ChatItem>,
    dirty: BTreeSet<usize>,
    index: HashMap<String, usize>,
    unpaired: Vec<Unpaired>,
    calls: HashMap<String, Call>,
    /// Cell → the call running in it.
    cells: HashMap<String, String>,
    /// `wait` call → the call it waits for.
    waits: HashMap<String, String>,
    turn: u64,
    /// Where the turns the person started begin.
    asked: Vec<(u64, usize)>,
    /// Another agent wrote the prompts of this file, or of this turn.
    helper: bool,
    helper_turn: bool,
    seen_meta: bool,
    shortened: bool,
    partial: Vec<u8>,
    lines: usize,
}

impl CodexFold {
    /// The bytes the file grew by; a last line still being written waits.
    pub(crate) fn push_bytes(&mut self, bytes: &[u8]) {
        self.partial.extend_from_slice(bytes);
        let Some(end) = self.partial.iter().rposition(|b| *b == b'\n') else { return };
        let whole: Vec<u8> = self.partial.drain(..=end).collect();
        for line in String::from_utf8_lossy(&whole).lines() {
            self.push_line(line);
        }
    }

    pub(crate) fn items(&self) -> &[ChatItem] {
        &self.items
    }

    /// What changed since the last time, in order.
    pub(crate) fn take_dirty(&mut self) -> Vec<ChatItem> {
        let dirty = std::mem::take(&mut self.dirty);
        dirty.into_iter().filter_map(|at| self.items.get(at).cloned()).collect()
    }

    /// Items went away since the last time: what is drawn is drawn again, all.
    pub(crate) fn take_shortened(&mut self) -> bool {
        std::mem::take(&mut self.shortened)
    }

    fn put(&mut self, item: ChatItem) -> usize {
        if let Some(&at) = self.index.get(item.id()) {
            if self.items[at] != item {
                self.items[at] = item;
                self.dirty.insert(at);
            }
            return at;
        }
        let at = self.items.len();
        self.index.insert(item.id().to_string(), at);
        self.dirty.insert(at);
        self.items.push(item);
        at
    }

    fn set_outcome(&mut self, at: usize, to: ToolOutcome) {
        if let Some(ChatItem::Tool { outcome, .. }) = self.items.get_mut(at) {
            if *outcome != to {
                *outcome = to;
                self.dirty.insert(at);
            }
        }
    }

    /// The id written there, or one that is the same when the file is read
    /// again from its start.
    fn id_or_line(&self, id: Option<&str>, before: &str) -> String {
        id.map_or_else(|| format!("{before}line-{}", self.lines), |id| format!("{before}{id}"))
    }

    fn push_line(&mut self, line: &str) {
        self.lines += 1;
        let Ok(entry) = serde_json::from_str::<Value>(line.trim()) else { return };
        let Some(payload) = entry.get("payload") else { return };
        match (str_of(&entry, "type"), str_of(payload, "type")) {
            // The file's own is the first: a fork repeats its parent's.
            (Some("session_meta"), _) if !self.seen_meta => {
                self.seen_meta = true;
                self.helper = payload["source"].get("subagent").is_some() || str_of(payload, "thread_source") == Some("subagent");
            }
            (Some("event_msg"), Some("task_started")) => {
                self.turn += 1;
                self.unpaired.clear();
                let from = &payload["turn_attribution"];
                self.helper_turn = !from["parent_turn_id"].is_null() || !from["initiating_agent_path"].is_null();
            }
            (Some("event_msg"), Some("task_complete")) => {
                // One left in the background isn't stopped: it was started.
                self.end_running(ToolOutcome::Done);
                if let Some(text) = payload.pointer("/error/message").and_then(Value::as_str) {
                    self.error(text);
                }
            }
            // Inferred: the interactive Codex may say it before the turn ends.
            (Some("event_msg"), Some("error")) => {
                if let Some(text) = str_of(payload, "message") {
                    self.error(text);
                }
            }
            (Some("event_msg"), Some("turn_aborted")) => {
                self.end_running(ToolOutcome::Denied);
                if str_of(payload, "reason").is_none_or(|r| r == "interrupted") {
                    let id = self.id_or_line(str_of(payload, "turn_id"), "stopped-");
                    self.put(ChatItem::Interrupted { id });
                }
            }
            // Inferred: the person went back to an earlier message (Esc twice).
            (Some("event_msg"), Some("thread_rolled_back")) => self.roll_back(payload["num_turns"].as_u64().unwrap_or(0) as usize),
            (Some("event_msg"), Some("item_completed")) => self.completed(&payload["item"]),
            // Older versions.
            (Some("event_msg"), Some("user_message")) => {
                let local = list(payload, "local_images");
                let images = list(payload, "images").len() + local.len();
                let paths = local.iter().filter_map(Value::as_str).map(str::to_string).collect();
                self.message(Record::Event, true, None, str_of(payload, "message").unwrap_or(""), images as u32, paths);
            }
            (Some("event_msg"), Some("agent_message")) => {
                self.message(Record::Event, false, None, str_of(payload, "message").unwrap_or(""), 0, vec![]);
            }
            (Some("response_item"), Some("message")) => self.response(payload),
            (Some("response_item"), Some("custom_tool_call" | "function_call")) => self.call(payload),
            (Some("response_item"), Some("custom_tool_call_output" | "function_call_output")) => self.call_ended(payload),
            // `compacted` repeats earlier messages: they aren't said again.
            _ => {}
        }
    }

    // ── Messages ─────────────────────────────────────────────────────────

    fn response(&mut self, payload: &Value) {
        let parts = list(payload, "content");
        let id = str_of(payload, "id");
        match str_of(payload, "role") {
            Some("assistant") => self.message(Record::Response, false, id, &words(parts, &["output_text", "text"]), 0, vec![]),
            Some("user") => {
                let whose = payload.pointer("/internal_chat_message_metadata_passthrough/content_item_metadata").and_then(Value::as_array);
                let persons = |at: usize, part: &Value| match whose {
                    Some(whose) => whose.get(at).is_some_and(|w| {
                        w.pointer("/provenance/type").and_then(Value::as_str) == Some("user")
                            && w.pointer("/provenance/hook").and_then(Value::as_bool) != Some(true)
                    }),
                    None => !str_of(part, "text").is_some_and(|t| {
                        let t = t.trim_start();
                        t.starts_with('<') || t.starts_with("# AGENTS.md instructions")
                    }),
                };
                let mine: Vec<Value> = parts.iter().enumerate().filter(|(at, p)| persons(*at, p)).map(|(_, p)| p).filter(|p| str_of(p, "type") != Some("input_image")).cloned().collect();
                // Counted, never copied. The path only from Codex's own words,
                // which an older file tells only by how they open.
                let images: Vec<usize> = parts.iter().enumerate().filter(|(at, p)| str_of(p, "type") == Some("input_image") && persons(*at, p)).map(|(at, _)| at).collect();
                let before = |at: &usize| at.checked_sub(1).map(|b| (b, &parts[b])).filter(|(b, p)| !persons(*b, p)).and_then(|(_, p)| str_of(p, "text"));
                let paths = images.iter().filter_map(before).filter_map(picture_path).collect();
                self.message(Record::Response, true, id, &words(&mine, &["input_text"]), images.len() as u32, paths);
            }
            _ => {}
        }
    }

    /// One record of a message. Its second changes nothing, unless only that
    /// one says where the pictures are.
    fn message(&mut self, record: Record, person: bool, id: Option<&str>, text: &str, images: u32, paths: Vec<String>) {
        let text = text.trim();
        if (text.is_empty() && images == 0) || (person && (self.helper || self.helper_turn)) {
            return;
        }
        let other = |u: &Unpaired| u.record != record && u.person == person;
        let own = letters(text);
        let near = |u: &Unpaired| {
            let its = letters(&u.text);
            its == own && (!own.is_empty() || u.text == text) || (person && images > 0 && u.images > 0 && (its.contains(&own) || own.contains(&its)))
        };
        let pair = self.unpaired.iter().position(|u| other(u) && u.text == text).or_else(|| self.unpaired.iter().position(|u| other(u) && near(u)));
        if let Some(at) = pair {
            let first = self.unpaired.remove(at).at;
            if let Some(ChatItem::User { pictures, pasted_images, .. }) = self.items.get_mut(first) {
                if pictures.is_empty() && !paths.is_empty() && paths.len() <= *pasted_images as usize {
                    *pictures = paths;
                    self.dirty.insert(first);
                }
            }
            return;
        }
        if id.is_some_and(|id| self.index.contains_key(id)) {
            return;
        }
        let (id, words) = (self.id_or_line(id, ""), text);
        let text = text.to_string();
        let at = self.put(if person {
            ChatItem::User { id, text, pasted_images: images, pictures: paths, files: vec![], queued: false }
        } else {
            ChatItem::Assistant { id, text, done: true, is_error: false }
        });
        self.unpaired.push(Unpaired { record, person, text: words.to_string(), images, at });
        if person && self.asked.last().is_none_or(|(turn, _)| *turn != self.turn) {
            self.asked.push((self.turn, at));
        }
    }

    /// Once a turn, however many lines say it.
    fn error(&mut self, text: &str) {
        let id = format!("error-{}", self.turn);
        self.put(ChatItem::Assistant { id, text: text.to_string(), done: true, is_error: true });
    }

    /// The last `turns` turns of the person's are no longer the conversation.
    fn roll_back(&mut self, turns: usize) {
        if turns == 0 || self.asked.is_empty() {
            return;
        }
        let first = self.asked.len().saturating_sub(turns);
        let from = self.asked[first].1;
        self.asked.truncate(first);
        self.items.truncate(from);
        self.index.retain(|_, at| *at < from);
        self.dirty.retain(|at| *at < from);
        self.calls.retain(|_, c| c.at < from);
        self.unpaired.clear();
        self.shortened = true;
    }

    // ── What it did ──────────────────────────────────────────────────────

    fn call(&mut self, payload: &Value) {
        let Some(call) = str_of(payload, "call_id") else { return };
        let name = str_of(payload, "name").unwrap_or("tool");
        let input = str_of(payload, "input").or_else(|| str_of(payload, "arguments")).unwrap_or("");
        if name == "wait" {
            let cell = serde_json::from_str::<Value>(input).ok().and_then(|v| str_of(&v, "cell_id").map(str::to_string));
            if let Some(waited) = cell.and_then(|c| self.cells.get(&c)) {
                self.waits.insert(call.to_string(), waited.clone());
            }
            return;
        }
        let Some((name, detail, told_later)) = known_call(name, input) else { return };
        let detail = detail_of(&name, &detail);
        let at = self.put(ChatItem::Tool { id: call.to_string(), name, detail, outcome: ToolOutcome::Running });
        if told_later {
            self.calls.insert(call.to_string(), Call { at, turn: self.turn, taken: false });
        }
    }

    fn call_ended(&mut self, payload: &Value) {
        let Some(call) = str_of(payload, "call_id") else { return };
        // A `wait` speaks for the call it waited for.
        let call = self.waits.remove(call).unwrap_or_else(|| call.to_string());
        let outcome = match ending(&result_text(&payload["output"])) {
            End::Cell(cell) => {
                self.cells.insert(cell, call);
                return;
            }
            End::With(outcome) => outcome,
        };
        if self.calls.get(&call).is_some_and(|c| c.taken) {
            // What it ran says how it went; a script that failed after that
            // has to say so itself.
            if outcome == ToolOutcome::Failed {
                self.put(ChatItem::Tool { id: format!("{call}-script"), name: "Bash".into(), detail: String::new(), outcome });
            }
            return;
        }
        if let Some(&at) = self.index.get(&call) {
            self.set_outcome(at, outcome);
        }
    }

    /// A finished item: a command, a change, or the second record of a message.
    fn completed(&mut self, item: &Value) {
        let parts = list(item, "content");
        let kind = str_of(item, "type").unwrap_or("");
        match kind {
            "UserMessage" => {
                let images = parts.iter().filter(|p| str_of(p, "type").is_some_and(|k| k.ends_with("image"))).count();
                let paths = parts.iter().filter(|p| str_of(p, "type") == Some("local_image")).filter_map(|p| str_of(p, "path")).map(str::to_string).collect();
                self.message(Record::Event, true, None, &words(parts, &["text"]), images as u32, paths);
            }
            "AgentMessage" => self.message(Record::Event, false, str_of(item, "id"), &words(parts, &["Text", "text"]), 0, vec![]),
            // Inferred: plan mode's answer.
            "Plan" => self.message(Record::Event, false, str_of(item, "id"), str_of(item, "text").unwrap_or(""), 0, vec![]),
            "CommandExecution" => {
                // `/bin/zsh -lc <what was asked>`.
                let command = list(item, "command").last().and_then(Value::as_str).unwrap_or("");
                // Inferred: a `!` command, which the person ran.
                if str_of(item, "source") == Some("user_shell") {
                    let id = self.id_or_line(str_of(item, "id"), "");
                    let output = capped(str_of(item, "aggregated_output").unwrap_or(""), PRINTED_CAP);
                    self.put(ChatItem::Shell { id, command: command.to_string(), output });
                    return;
                }
                let does = list(item, "parsed_cmd");
                let all = |kind: &str| !does.is_empty() && does.iter().all(|d| str_of(d, "type") == Some(kind));
                let read = does.first().and_then(|d| str_of(d, "path").or_else(|| str_of(d, "name"))).filter(|_| does.len() == 1 && all("read"));
                let (name, detail) = match read {
                    Some(path) => ("Read", path),
                    None if all("search") => ("Grep", command),
                    None => ("Bash", command),
                };
                self.ran(item, &[(name, detail)]);
            }
            "FileChange" => {
                let paths: Vec<&str> = item["changes"].as_object().into_iter().flat_map(|c| c.keys()).map(String::as_str).collect();
                let each: Vec<(&str, &str)> = paths.into_iter().map(|p| ("Edit", p)).collect();
                self.ran(item, if each.is_empty() { &[("Edit", "")] } else { &each });
            }
            "WebSearch" => self.ran(item, &[("WebSearch", str_of(item, "query").unwrap_or(""))]),
            "McpToolCall" => self.ran(item, &[(str_of(item, "tool").unwrap_or("a tool"), "")]),
            "Reasoning" | "ContextCompaction" | "HookPrompt" | "" => {}
            // Never left out in silence.
            other => self.ran(item, &[(other, "")]),
        }
    }

    /// Something it did, one item for each file. Nothing links it to the call
    /// that did it, unless their ids are the same: it takes the place of the
    /// last one of this turn that nothing has taken.
    fn ran(&mut self, item: &Value, did: &[(&str, &str)]) {
        let Some(own) = str_of(item, "id") else { return };
        let mut outcome = match str_of(item, "status") {
            Some("declined") => ToolOutcome::Denied,
            Some("failed") => ToolOutcome::Failed,
            _ if item["exit_code"].as_i64().is_some_and(|c| c != 0) => ToolOutcome::Failed,
            _ => ToolOutcome::Done,
        };
        let (turn, items) = (self.turn, &self.items);
        let waits = |at: usize| matches!(items.get(at), Some(ChatItem::Tool { outcome: ToolOutcome::Running | ToolOutcome::Denied, .. }));
        let call = match self.calls.contains_key(own) {
            true => self.calls.get_mut(own),
            false => self.calls.values_mut().filter(|c| c.turn == turn && !c.taken && waits(c.at)).max_by_key(|c| c.at),
        };
        let mut id = own.to_string();
        if let Some(call) = call {
            call.taken = true;
            id = items[call.at].id().to_string();
            // Stopped by the person, not failed by itself.
            if outcome == ToolOutcome::Failed && matches!(items[call.at], ChatItem::Tool { outcome: ToolOutcome::Denied, .. }) {
                outcome = ToolOutcome::Denied;
            }
        }
        for (n, (name, detail)) in did.iter().enumerate() {
            let id = if n == 0 { id.clone() } else { format!("{own}-{n}") };
            self.put(ChatItem::Tool { id, name: name.to_string(), detail: detail_of(name, detail), outcome });
        }
    }

    fn end_running(&mut self, to: ToolOutcome) {
        for at in 0..self.items.len() {
            if matches!(self.items[at], ChatItem::Tool { outcome: ToolOutcome::Running, .. }) {
                self.set_outcome(at, to);
            }
        }
    }
}

#[cfg(test)]
#[path = "codex_transcript_tests.rs"]
pub(crate) mod tests;
