//! What a line of a conversation file says, and who said it: the person's
//! words or the AI's, nothing else. Tool calls and what they gave back,
//! reminders, thinking, images, summaries and a subagent's lines are not
//! words of either. The shapes are the ones `chat_transcript.rs` (Claude),
//! `compare.rs`/`compare_asks.rs` and `session_titles.rs` (Codex) read.
//!
//! Only the fields named here are kept: the rest of a line (base64, a tool's
//! output) is passed over without a copy.

use std::borrow::Cow;

use memchr::memmem;
use serde::de::{Deserializer, IgnoredAny, MapAccess, SeqAccess, Visitor};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Who {
    You,
    Ai,
}

/// Never `Debug`: what was said doesn't reach a log.
#[derive(Default)]
pub(super) struct Said {
    pub who: Option<Who>,
    pub text: String,
    /// unix ms, when the line says it.
    pub at: Option<i64>,
    /// Claude: the folder the line was written in.
    pub cwd: Option<String>,
    /// The person's message before anything was taken out of it, to tell a
    /// card's planning conversation by its opening.
    pub raw_person: Option<String>,
}

/// A line that couldn't be read: broken JSON, or a message in a shape
/// Plyloft doesn't know.
pub(super) struct Unread;

// ── Lenient fields ───────────────────────────────────────────────────────

/// A string or a flag; anything else is passed over, never an error.
#[derive(Default)]
enum Loose<'a> {
    #[default]
    Other,
    Str(Cow<'a, str>),
    Bool(bool),
}

impl Loose<'_> {
    fn str(&self) -> Option<&str> {
        match self {
            Loose::Str(s) => Some(s),
            _ => None,
        }
    }
    fn is(&self, want: &str) -> bool {
        self.str() == Some(want)
    }
    fn yes(&self) -> bool {
        matches!(self, Loose::Bool(true))
    }
}

macro_rules! passed_over {
    ($other:expr) => {
        fn visit_unit<E>(self) -> Result<Self::Value, E> {
            Ok($other)
        }
        fn visit_i64<E>(self, _: i64) -> Result<Self::Value, E> {
            Ok($other)
        }
        fn visit_u64<E>(self, _: u64) -> Result<Self::Value, E> {
            Ok($other)
        }
        fn visit_f64<E>(self, _: f64) -> Result<Self::Value, E> {
            Ok($other)
        }
    };
}

fn drain_map<'de, A: MapAccess<'de>>(mut map: A) -> Result<(), A::Error> {
    while map.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {}
    Ok(())
}

impl<'de: 'a, 'a> Deserialize<'de> for Loose<'a> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = Loose<'de>;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("anything")
            }
            fn visit_borrowed_str<E>(self, s: &'de str) -> Result<Self::Value, E> {
                Ok(Loose::Str(Cow::Borrowed(s)))
            }
            fn visit_str<E>(self, s: &str) -> Result<Self::Value, E> {
                Ok(Loose::Str(Cow::Owned(s.to_string())))
            }
            fn visit_bool<E>(self, b: bool) -> Result<Self::Value, E> {
                Ok(Loose::Bool(b))
            }
            passed_over!(Loose::Other);
            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
                while seq.next_element::<IgnoredAny>()?.is_some() {}
                Ok(Loose::Other)
            }
            fn visit_map<A: MapAccess<'de>>(self, map: A) -> Result<Self::Value, A::Error> {
                drain_map(map).map(|()| Loose::Other)
            }
        }
        d.deserialize_any(V)
    }
}

/// A message's content: a text, or its parts.
#[derive(Default)]
enum Content<'a> {
    #[default]
    Missing,
    Text(Cow<'a, str>),
    Parts(Vec<Part<'a>>),
    Unknown,
}

#[derive(Default)]
struct Part<'a> {
    kind: Loose<'a>,
    text: Loose<'a>,
}

impl<'de: 'a, 'a> Deserialize<'de> for Part<'a> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = Part<'de>;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("a part of a message")
            }
            fn visit_borrowed_str<E>(self, _: &'de str) -> Result<Self::Value, E> {
                Ok(Part::default())
            }
            fn visit_str<E>(self, _: &str) -> Result<Self::Value, E> {
                Ok(Part::default())
            }
            fn visit_bool<E>(self, _: bool) -> Result<Self::Value, E> {
                Ok(Part::default())
            }
            passed_over!(Part::default());
            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
                while seq.next_element::<IgnoredAny>()?.is_some() {}
                Ok(Part::default())
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut part = Part::default();
                while let Some(key) = map.next_key::<Loose<'de>>()? {
                    match key.str() {
                        Some("type") => part.kind = map.next_value()?,
                        Some("text") => part.text = map.next_value()?,
                        _ => {
                            map.next_value::<IgnoredAny>()?;
                        }
                    }
                }
                Ok(part)
            }
        }
        d.deserialize_any(V)
    }
}

impl<'de: 'a, 'a> Deserialize<'de> for Content<'a> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = Content<'de>;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("a message's content")
            }
            fn visit_borrowed_str<E>(self, s: &'de str) -> Result<Self::Value, E> {
                Ok(Content::Text(Cow::Borrowed(s)))
            }
            fn visit_str<E>(self, s: &str) -> Result<Self::Value, E> {
                Ok(Content::Text(Cow::Owned(s.to_string())))
            }
            fn visit_bool<E>(self, _: bool) -> Result<Self::Value, E> {
                Ok(Content::Unknown)
            }
            passed_over!(Content::Unknown);
            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
                let mut parts = Vec::new();
                while let Some(part) = seq.next_element::<Part<'de>>()? {
                    parts.push(part);
                }
                Ok(Content::Parts(parts))
            }
            fn visit_map<A: MapAccess<'de>>(self, map: A) -> Result<Self::Value, A::Error> {
                drain_map(map).map(|()| Content::Unknown)
            }
        }
        d.deserialize_any(V)
    }
}

impl Content<'_> {
    /// The text parts of the kinds named, one under the other.
    fn text(&self, kinds: &[&str]) -> Result<String, Unread> {
        match self {
            Content::Text(s) => Ok(s.to_string()),
            Content::Parts(parts) => Ok(parts
                .iter()
                .filter(|p| p.kind.str().is_some_and(|k| kinds.contains(&k)))
                .filter_map(|p| p.text.str())
                .collect::<Vec<_>>()
                .join("\n")),
            Content::Missing | Content::Unknown => Err(Unread),
        }
    }
}

// ── A line ───────────────────────────────────────────────────────────────

#[derive(Default, Deserialize)]
#[serde(default)]
struct Line<'a> {
    #[serde(borrow, rename = "type")]
    kind: Loose<'a>,
    #[serde(borrow)]
    timestamp: Loose<'a>,
    // Claude.
    #[serde(borrow)]
    cwd: Loose<'a>,
    #[serde(borrow, rename = "isSidechain")]
    sidechain: Loose<'a>,
    #[serde(borrow, rename = "isMeta")]
    meta: Loose<'a>,
    #[serde(borrow, rename = "isCompactSummary")]
    summary: Loose<'a>,
    #[serde(borrow, rename = "isVisibleInTranscriptOnly")]
    transcript_only: Loose<'a>,
    #[serde(borrow, rename = "toolDenialKind")]
    denial: Loose<'a>,
    #[serde(borrow)]
    origin: Lenient<Origin<'a>>,
    #[serde(borrow)]
    message: Lenient<Message<'a>>,
    // Codex.
    #[serde(borrow)]
    payload: Lenient<Payload<'a>>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Origin<'a> {
    #[serde(borrow)]
    kind: Loose<'a>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Message<'a> {
    #[serde(borrow)]
    model: Loose<'a>,
    #[serde(borrow)]
    content: Content<'a>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Payload<'a> {
    #[serde(borrow, rename = "type")]
    kind: Loose<'a>,
    #[serde(borrow)]
    role: Loose<'a>,
    #[serde(borrow)]
    content: Content<'a>,
    #[serde(borrow)]
    message: Content<'a>,
    #[serde(borrow)]
    item: Lenient<Item<'a>>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Item<'a> {
    #[serde(borrow, rename = "type")]
    kind: Loose<'a>,
    #[serde(borrow)]
    content: Content<'a>,
}

/// An object of a known shape, or nothing when it is something else.
struct Lenient<T>(Option<T>);

impl<T> Default for Lenient<T> {
    fn default() -> Self {
        Lenient(None)
    }
}

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Lenient<T> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V<T>(std::marker::PhantomData<T>);
        impl<'de, T: Deserialize<'de>> Visitor<'de> for V<T> {
            type Value = Lenient<T>;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("anything")
            }
            fn visit_str<E>(self, _: &str) -> Result<Self::Value, E> {
                Ok(Lenient(None))
            }
            fn visit_bool<E>(self, _: bool) -> Result<Self::Value, E> {
                Ok(Lenient(None))
            }
            passed_over!(Lenient(None));
            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
                while seq.next_element::<IgnoredAny>()?.is_some() {}
                Ok(Lenient(None))
            }
            fn visit_map<A: MapAccess<'de>>(self, map: A) -> Result<Self::Value, A::Error> {
                T::deserialize(serde::de::value::MapAccessDeserializer::new(map)).map(|t| Lenient(Some(t)))
            }
        }
        d.deserialize_any(V(std::marker::PhantomData))
    }
}

fn holds(line: &[u8], what: &str) -> bool {
    memmem::find(line, what.as_bytes()).is_some()
}

/// Runs `read` on the line, once more with bad bytes replaced when it isn't
/// UTF-8 (a write cut in the middle of a character).
fn parsed<T>(line: &[u8], read: impl Fn(Line) -> Result<T, Unread>) -> Result<T, Unread> {
    match std::str::from_utf8(line) {
        Ok(text) => read(serde_json::from_str(text).map_err(|_| Unread)?),
        Err(_) => read(serde_json::from_str(&String::from_utf8_lossy(line)).map_err(|_| Unread)?),
    }
}

fn at_of(line: &Line) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(line.timestamp.str()?).ok().map(|t| t.timestamp_millis())
}

// ── Claude ───────────────────────────────────────────────────────────────

/// Whether a Claude line can hold a message, by its raw bytes: a key's or a
/// value's quotes are never escaped, so a message that only talks about
/// `"tool_result"` isn't taken for one.
pub(super) fn claude_may_speak(line: &[u8]) -> bool {
    if holds(line, "\"assistant\"") && holds(line, "\"text\"") {
        return true;
    }
    holds(line, "\"user\"") && (!holds(line, "\"tool_result\"") || holds(line, "\"toolDenialKind\""))
}

pub(super) fn claude_names_folder(line: &[u8]) -> bool {
    holds(line, "\"cwd\"")
}

pub(super) fn claude(line: &[u8]) -> Result<Said, Unread> {
    parsed(line, |entry| {
        let mut said = Said { at: at_of(&entry), cwd: entry.cwd.str().filter(|c| !c.is_empty()).map(str::to_string), ..Said::default() };
        if entry.sidechain.yes() || entry.meta.yes() || entry.summary.yes() || entry.transcript_only.yes() {
            return Ok(said);
        }
        let kind = entry.kind.str();
        if !matches!(kind, Some("user" | "assistant")) {
            return Ok(said);
        }
        let Some(message) = &entry.message.0 else { return Err(Unread) };
        if kind == Some("assistant") {
            // Claude Code's own words (an error, a limit), not the AI's.
            if !message.model.is("<synthetic>") {
                said.text = message.content.text(&["text"])?;
                said.who = Some(Who::Ai);
            }
            return Ok(said);
        }
        if entry.origin.0.as_ref().is_some_and(|o| o.kind.str().is_some_and(|k| k != "human")) {
            return Ok(said);
        }
        let result = matches!(&message.content, Content::Parts(parts) if parts.iter().any(|p| p.kind.is("tool_result")));
        if result {
            // What a tool gave back, unless the person refused it in words.
            if entry.denial.is("user-rejected") {
                if let Some(words) = refusal_words(line) {
                    said.text = words;
                    said.who = Some(Who::You);
                }
            }
            return Ok(said);
        }
        let text = message.content.text(&["text"])?;
        if let Some(words) = person_words(&crate::chat_transcript::member_words(&text)) {
            said.text = words;
            said.who = Some(Who::You);
        }
        if !text.trim().is_empty() {
            said.raw_person = Some(text);
        }
        Ok(said)
    })
}

/// The words typed when refusing ("Tell Claude what to change"), inside the
/// refusal Claude Code wrote for them.
fn refusal_words(line: &[u8]) -> Option<String> {
    let entry: serde_json::Value = serde_json::from_slice(line).ok()?;
    let blocks = entry.pointer("/message/content")?.as_array()?;
    blocks.iter().filter(|b| b["type"] == "tool_result").find_map(|b| {
        let text = match &b["content"] {
            serde_json::Value::String(s) => s.clone(),
            serde_json::Value::Array(parts) => {
                parts.iter().filter_map(|p| p["text"].as_str()).collect::<Vec<_>>().join("\n")
            }
            _ => return None,
        };
        crate::compare::refusal_feedback(&text)
    })
}

/// Written by the CLI inside the person's message: taken out with what they
/// hold.
const NOT_TYPED: &[&str] = &[
    "system-reminder",
    "task-notification",
    "local-command-caveat",
    "local-command-stdout",
    "local-command-stderr",
    "bash-stdout",
    "bash-stderr",
    "command-message",
    "user-prompt-submit-hook",
    "ide_opened_file",
    "ide_selection",
];
/// Around what the person did type (a command, its words).
const TYPED_INSIDE: &[&str] = &["command-name", "command-args", "command-contents", "bash-input"];

/// The person's own words in a message, `None` when it has none.
fn person_words(text: &str) -> Option<String> {
    let mut text = text.to_string();
    if text.contains('<') {
        for tag in NOT_TYPED {
            let (open, close) = (format!("<{tag}>"), format!("</{tag}>"));
            while let Some(start) = text.find(&open) {
                let end = text[start..].find(&close).map_or(text.len(), |e| start + e + close.len());
                text.replace_range(start..end, " ");
            }
        }
        for tag in TYPED_INSIDE {
            text = text.replace(&format!("<{tag}>"), "").replace(&format!("</{tag}>"), " ");
        }
    }
    // A message Plyloft wrote for the person to send (Connect).
    if let Some(rest) = crate::session_titles::after_plyloft_message(&text) {
        text = rest;
    }
    let text = text.trim();
    let ours = text.starts_with("[Request interrupted by user") || opens_with_a_cli_tag(text);
    (!text.is_empty() && !ours).then(|| text.to_string())
}

/// `<some-name>` or `<some_name …>` at the start: a block a CLI wrote. A
/// person's `<div>` is their own.
fn opens_with_a_cli_tag(text: &str) -> bool {
    let Some(name) = text.strip_prefix('<') else { return false };
    let end = name.find(|c: char| !(c.is_ascii_lowercase() || c == '-' || c == '_')).unwrap_or(name.len());
    let (name, after) = name.split_at(end);
    name.contains(['-', '_']) && after.starts_with(['>', ' '])
}

// ── Codex ────────────────────────────────────────────────────────────────

pub(super) fn codex_may_speak(line: &[u8]) -> bool {
    // `message`, `user_message`, `agent_message`, `UserMessage`, `AgentMessage`.
    holds(line, "essage\"")
}

pub(super) fn codex(line: &[u8]) -> Result<Said, Unread> {
    parsed(line, |entry| {
        let mut said = Said { at: at_of(&entry), ..Said::default() };
        if !matches!(entry.kind.str(), Some("response_item" | "event_msg")) {
            return Ok(said);
        }
        let Some(payload) = &entry.payload.0 else { return Err(Unread) };
        let (who, text, typed) = match payload.kind.str() {
            Some("message") => match payload.role.str() {
                Some("user") => (Who::You, payload.content.text(&["input_text"])?, false),
                Some("assistant") => (Who::Ai, payload.content.text(&["output_text"])?, false),
                _ => return Ok(said),
            },
            Some("user_message") => (Who::You, payload.message.text(&["text"])?, true),
            Some("agent_message") => (Who::Ai, payload.message.text(&["text"])?, true),
            _ => match &payload.item.0 {
                Some(item) if item.kind.is("UserMessage") => (Who::You, item.content.text(&["text", "input_text"])?, true),
                Some(item) if item.kind.is("AgentMessage") => {
                    (Who::Ai, item.content.text(&["text", "output_text", "Text"])?, true)
                }
                _ => return Ok(said),
            },
        };
        if who == Who::You {
            let own = text.trim();
            // Codex's own context goes as a user message too.
            if !typed && (own.starts_with('<') || own.starts_with("# AGENTS.md instructions")) {
                return Ok(said);
            }
            if let Some(words) = person_words(own) {
                said.text = words;
                said.who = Some(who);
            }
            return Ok(said);
        }
        said.text = text;
        said.who = Some(who);
        Ok(said)
    })
}
