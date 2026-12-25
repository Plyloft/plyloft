//! 1.187.0: Claude's own multiple-choice questions, answered in the Inbox.
//! Off unless the person turned on "Answer Claude's questions in the Inbox".
//!
//! The one exception to "Plyloft answers no screen of an AI" (AGENTS.md):
//! Claude Code hands its `AskUserQuestion` to a `PreToolUse` hook before it
//! draws it, and takes the answer from there. Plyloft passes back the choice
//! the person made for that very question, nothing else: no key is pressed,
//! no screen is read, nothing is chosen, suggested or completed for them. The
//! hook's matcher names that one tool, so permissions, plans, the folder's
//! trust and the sign-in never come here.
//!
//! In doubt the question goes back to the chat, where Claude asks it as it
//! always did: an unknown shape, nobody to show it to, time over, the setting
//! turned off, Plyloft gone. The texts stay in memory while the question
//! waits: never logged, saved, or put in an event.
//!
//! Mac only for now: the channel tells who calls by the socket's peer process,
//! which Windows needs its own version of (`channel.rs`).

#[cfg(target_os = "macos")]
mod channel;
#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, SyncSender};
use std::sync::Arc;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// Tells the window to read the list again. Carries nothing.
pub const CHANGED: &str = "inbox-questions://changed";
/// The first Claude Code measured with the whole path (2026-12-25).
const MIN_CLAUDE: (u32, u32, u32) = (2, 1, 358);
/// Claude stops the hook by itself at this many seconds.
const HOOK_TIMEOUT_S: u64 = 600;
/// Given back to the chat before Claude's own limit.
const WAIT: Duration = Duration::from_secs(570);
/// The window has this long to say that it shows it.
const TO_SHOW: Duration = Duration::from_secs(5);
/// For the helper to say that Claude has the answer.
const TO_CONFIRM: Duration = Duration::from_secs(3);
const MAX_OTHER: usize = 2_000;
const IN_CHAT: &str = "The question is in Plyloft's Inbox";

pub const GONE: &str = "This question isn't waiting any more. Look in the chat.";
pub const NOT_CONFIRMED: &str = "Plyloft can't tell if Claude got your answer. Look in the chat.";

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Choice {
    pub label: String,
    pub description: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Question {
    pub question: String,
    pub header: String,
    pub multi_select: bool,
    pub options: Vec<Choice>,
}

/// A question that waits, as the window shows it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Waiting {
    /// Made for this one time it is asked.
    pub id: String,
    pub pty_id: String,
    pub asked_at: i64,
    pub expires_at: i64,
    pub questions: Vec<Question>,
}

/// The person's answer to one question: the options by their place, and
/// their own words.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Answer {
    #[serde(default)]
    pub choices: Vec<usize>,
    #[serde(default)]
    pub other: Option<String>,
}

/// Text that reads as it is: nothing hidden, nothing that turns it around.
fn plain(text: &str) -> bool {
    !text.chars().any(|c| {
        (c.is_control() && c != '\n' && c != '\t')
            || matches!(c, '\u{200b}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}')
    })
}

fn text(value: Option<&Value>, max: usize) -> Option<String> {
    let text = value?.as_str()?;
    (!text.trim().is_empty() && text.chars().count() <= max && plain(text)).then(|| text.to_owned())
}

fn only(value: &Value, keys: &[&str]) -> bool {
    value.as_object().is_some_and(|o| o.keys().all(|k| keys.contains(&k.as_str())))
}

/// The questions of one hook call. `None` for anything the Inbox couldn't
/// show whole (an option with a preview, a field not known): the chat can.
fn read(asked: &Value) -> Option<(Vec<Question>, Value)> {
    if asked.get("hook_event_name")? != "PreToolUse" || asked.get("tool_name")? != "AskUserQuestion" {
        return None;
    }
    let input = asked.get("tool_input")?;
    if !only(input, &["questions", "metadata"]) {
        return None;
    }
    let list = input.get("questions")?.as_array()?;
    if list.is_empty() || list.len() > 4 {
        return None;
    }
    let mut questions: Vec<Question> = Vec::new();
    for q in list {
        if !only(q, &["question", "header", "options", "multiSelect"]) {
            return None;
        }
        let question = text(q.get("question"), 2_000)?;
        let mut options: Vec<Choice> = Vec::new();
        let given = q.get("options")?.as_array()?;
        if given.len() < 2 || given.len() > 8 {
            return None;
        }
        for o in given {
            if !only(o, &["label", "description"]) {
                return None;
            }
            let label = text(o.get("label"), 500)?;
            let description = match o.get("description") {
                None | Some(Value::Null) => String::new(),
                Some(Value::String(s)) if s.is_empty() => String::new(),
                some => text(some, 2_000)?,
            };
            if options.iter().any(|x| x.label == label) {
                return None;
            }
            options.push(Choice { label, description });
        }
        // Claude reads the answers by the question's text.
        if questions.iter().any(|x| x.question == question) {
            return None;
        }
        questions.push(Question {
            question,
            header: text(q.get("header"), 200).unwrap_or_default(),
            multi_select: match q.get("multiSelect") {
                None => false,
                Some(v) => v.as_bool()?,
            },
            options,
        });
    }
    Some((questions, input.clone()))
}

/// What Claude reads for each question. An error for anything not answered
/// whole: Claude would take a missing answer as "didn't answer".
fn words(questions: &[Question], answers: &[Answer]) -> Result<Vec<String>, String> {
    if questions.len() != answers.len() {
        return Err("Answer every question first.".into());
    }
    questions
        .iter()
        .zip(answers)
        .map(|(q, a)| {
            let mut places = a.choices.clone();
            places.sort_unstable();
            places.dedup();
            if places.len() != a.choices.len() || places.iter().any(|i| *i >= q.options.len()) {
                return Err("That choice isn't in the question.".to_string());
            }
            let mut said: Vec<String> = places.iter().map(|i| q.options[*i].label.clone()).collect();
            if let Some(other) = a.other.as_deref().map(str::trim).filter(|o| !o.is_empty()) {
                if other.chars().count() > MAX_OTHER {
                    return Err(format!("Your own answer can be {MAX_OTHER} characters at most."));
                }
                if !plain(other) {
                    return Err("Your own answer has hidden characters. Type it again.".into());
                }
                said.push(other.to_owned());
            }
            match said.len() {
                0 => Err("Answer every question first.".into()),
                1 => Ok(said.remove(0)),
                // As Claude writes several choices itself.
                _ if q.multi_select => Ok(said.join(", ")),
                _ => Err("That question takes one answer.".into()),
            }
        })
        .collect()
}

/// The hook's reply: the questions as Claude asked them, with the answers.
fn reply(input: &Value, questions: &[Question], said: &[String]) -> String {
    let mut updated = input.clone();
    let answers: serde_json::Map<String, Value> =
        questions.iter().zip(said).map(|(q, a)| (q.question.clone(), json!(a))).collect();
    updated["answers"] = Value::Object(answers);
    json!({"hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": "allow",
        "updatedInput": updated,
    }})
    .to_string()
}

/// Why a chat open now still asks in the chat, with the setting on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Why {
    /// It was started with Claude settings of its own.
    OwnSettings,
    /// Claude runs under another program, so its hook can't be told apart.
    Launcher,
}

/// What keeps the setting from working, for the line beside it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WithoutEffect {
    /// `old` or `unknown`: the installed Claude can't be used for it.
    claude: Option<&'static str>,
    version: Option<String>,
    needs: String,
    chats: Vec<Why>,
}

enum Turn {
    Answer(String, SyncSender<bool>),
    Release,
}

struct Held {
    waiting: Waiting,
    input: Value,
    turn: Sender<Turn>,
    shown: bool,
}

#[derive(Default)]
struct State {
    held: Vec<Held>,
    /// Each session's channel, removed with it.
    dirs: HashMap<String, tempfile::TempDir>,
    /// The sessions that ask in the chat all the same, until they end.
    without: HashMap<String, Why>,
    closed: bool,
}

type On = Box<dyn Fn() -> bool + Send + Sync>;
type Notify = Box<dyn Fn() + Send + Sync>;

#[derive(Default)]
struct Shared {
    state: Mutex<State>,
    wired: std::sync::OnceLock<(On, Notify)>,
}

/// The questions that wait, of every session. In memory only.
#[derive(Clone, Default)]
pub struct Hub(Arc<Shared>);

/// What a question waits with, on its own thread.
trait Line {
    /// The far side ended: Esc in the chat, the session closed.
    fn gone(&self) -> bool;
    /// Hands the answer over; true once the helper gave it to Claude.
    fn give(&mut self, reply: &str) -> bool;
}

impl Hub {
    /// Once, at startup. Until then nothing is on.
    pub fn wire(&self, on: impl Fn() -> bool + Send + Sync + 'static, notify: impl Fn() + Send + Sync + 'static) {
        let _ = self.0.wired.set((Box::new(on), Box::new(notify)));
    }

    fn on(&self) -> bool {
        self.0.wired.get().is_some_and(|(on, _)| on())
    }

    fn changed(&self) {
        if let Some((_, notify)) = self.0.wired.get() {
            notify();
        }
    }

    /// What waits. Reading it is the window's word that it shows them.
    pub fn list(&self) -> Vec<Waiting> {
        let mut state = self.0.state.lock();
        state
            .held
            .iter_mut()
            .map(|h| {
                h.shown = true;
                h.waiting.clone()
            })
            .collect()
    }

    fn take(&self, id: &str) -> Option<Held> {
        let mut state = self.0.state.lock();
        let at = state.held.iter().position(|h| h.waiting.id == id)?;
        Some(state.held.remove(at))
    }

    /// The person's answer to this question of this session, once. A wrong
    /// one leaves it waiting.
    pub fn answer(&self, id: &str, pty: &str, answers: &[Answer]) -> Result<Vec<String>, String> {
        let (held, said) = {
            let mut state = self.0.state.lock();
            let at = state.held.iter().position(|h| h.waiting.id == id && h.waiting.pty_id == pty).ok_or(GONE)?;
            if state.held[at].waiting.expires_at <= chrono::Utc::now().timestamp_millis() {
                return Err(GONE.into());
            }
            let said = words(&state.held[at].waiting.questions, answers)?;
            (state.held.remove(at), said)
        };
        let (done, confirmed) = std::sync::mpsc::sync_channel(1);
        let line = reply(&held.input, &held.waiting.questions, &said);
        held.turn.send(Turn::Answer(line, done)).map_err(|_| GONE.to_string())?;
        let got = confirmed.recv_timeout(TO_CONFIRM + Duration::from_secs(2)).unwrap_or(false);
        self.changed();
        if got { Ok(said) } else { Err(NOT_CONFIRMED.into()) }
    }

    /// Back to the chat, where Claude asks it.
    pub fn release(&self, id: &str) {
        if let Some(held) = self.take(id) {
            let _ = held.turn.send(Turn::Release);
        }
        self.changed();
    }

    fn end(&self, pty: &str) {
        let mut state = self.0.state.lock();
        state.held.retain(|h| h.waiting.pty_id != pty);
        state.dirs.remove(pty);
        state.without.remove(pty);
        drop(state);
        self.changed();
    }

    fn note(&self, pty: &str, why: Why) {
        self.0.state.lock().without.insert(pty.to_owned(), why);
    }

    fn without_effect(&self, version: Option<&str>) -> WithoutEffect {
        let on = self.on();
        let mut chats: Vec<Why> = if on { self.0.state.lock().without.values().copied().collect() } else { Vec::new() };
        chats.sort_unstable_by_key(|w| *w as u8);
        chats.dedup();
        let claude = match version.and_then(crate::shell_env::parse_semver) {
            _ if !on => None,
            None => Some("unknown"),
            Some(v) if v < MIN_CLAUDE => Some("old"),
            Some(_) => None,
        };
        let (a, b, c) = MIN_CLAUDE;
        WithoutEffect { claude, version: version.map(str::to_owned), needs: format!("{a}.{b}.{c}"), chats }
    }

    /// Plyloft quits: nothing waits here any more and no channel is left.
    pub fn shutdown(&self) {
        let mut state = self.0.state.lock();
        state.closed = true;
        state.held.clear();
        state.dirs.clear();
    }

    /// One question, from when Claude hands it over until it is answered or
    /// goes back. Ending without `give` is giving it back.
    fn hold(&self, pty: &str, asked: &Value, line: &mut dyn Line, wait: Duration, to_show: Duration) {
        let Some((questions, input)) = read(asked).filter(|_| self.on()) else { return };
        let (turn, turns): (Sender<Turn>, Receiver<Turn>) = std::sync::mpsc::channel();
        let id = uuid::Uuid::new_v4().to_string();
        let now = chrono::Utc::now().timestamp_millis();
        {
            let mut state = self.0.state.lock();
            if state.closed {
                return;
            }
            state.held.push(Held {
                waiting: Waiting {
                    id: id.clone(),
                    pty_id: pty.to_owned(),
                    asked_at: now,
                    expires_at: now + wait.as_millis() as i64,
                    questions,
                },
                input,
                turn,
                shown: false,
            });
        }
        self.changed();
        let began = Instant::now();
        loop {
            match turns.recv_timeout(Duration::from_millis(100)) {
                Ok(Turn::Answer(reply, done)) => {
                    let _ = done.send(line.give(&reply));
                    break;
                }
                Ok(Turn::Release) | Err(RecvTimeoutError::Disconnected) => break,
                Err(RecvTimeoutError::Timeout) => {}
            }
            // The time shown to the person, on the wall's clock: `Instant`
            // stands still while the computer sleeps.
            let over = || {
                began.elapsed() >= wait
                    || self.0.state.lock().held.iter().any(|h| {
                        h.waiting.id == id && h.waiting.expires_at <= chrono::Utc::now().timestamp_millis()
                    })
            };
            let unseen = || {
                began.elapsed() >= to_show
                    && self.0.state.lock().held.iter().any(|h| h.waiting.id == id && !h.shown)
            };
            if (line.gone() || over() || !self.on() || unseen()) && self.take(&id).is_some() {
                break;
            }
            // Taken already: an answer pressed just now is on its way here.
        }
        self.changed();
    }
}

/// `args` with the hook in Claude's settings for this one session, beside
/// whatever Plyloft already passes there. `None` when it can't be added
/// without changing something of somebody else's.
fn with_hook(args: &[String], helper: &str, socket: &str) -> Option<Vec<String>> {
    let refuses = args.iter().any(|a| a == "-p" || a == "--print" || a.starts_with("--settings="))
        || args.windows(2).any(|w| w[0].to_ascii_lowercase().starts_with("--disallowed") && w[1].contains("AskUserQuestion"));
    if refuses {
        return None;
    }
    let hooks = json!({"PreToolUse": [{"matcher": "AskUserQuestion", "hooks": [{
        "type": "command",
        "command": helper,
        "args": ["--ask", socket],
        "timeout": HOOK_TIMEOUT_S,
        "statusMessage": IN_CHAT,
    }]}]});
    let mut out = args.to_vec();
    match args.iter().position(|a| a == "--settings") {
        Some(at) => {
            let mut settings: Value = serde_json::from_str(args.get(at + 1)?).ok()?;
            let object = settings.as_object_mut()?;
            if object.contains_key("hooks") {
                return None;
            }
            object.insert("hooks".into(), hooks);
            out[at + 1] = settings.to_string();
        }
        None => {
            out.splice(0..0, ["--settings".to_string(), json!({"hooks": hooks}).to_string()]);
        }
    }
    Some(out)
}

/// A chat the person sits at, started with Claude settings of its own.
fn own_settings(args: &[String]) -> bool {
    !args.iter().any(|a| a == "-p" || a == "--print") && args.iter().any(|a| a == "--settings" || a.starts_with("--settings="))
}

fn supported(version: Option<&str>) -> bool {
    version.and_then(crate::shell_env::parse_semver).is_some_and(|v| v >= MIN_CLAUDE)
}

/// One session's channel, from before its process starts until it ends.
pub struct Launch {
    hub: Hub,
    pty: String,
    #[cfg(target_os = "macos")]
    endpoint: Option<channel::Endpoint>,
}

impl Launch {
    /// `None`, and `args` untouched, unless the setting is on and this is a
    /// Claude session the Inbox has a row for: a tile or a card's Builder.
    pub fn prepare(
        hub: &Hub,
        pty: &str,
        cmd: &str,
        intent: &crate::coordination::SpawnIntent,
        version: Option<&str>,
        args: &mut Vec<String>,
    ) -> Option<Self> {
        if !hub.on()
            || intent.provider != crate::coordination::Provider::Claude
            || intent.execution_kind != crate::coordination::ExecutionKind::ProviderTile
            || !crate::claude_theme::is_claude_cmd(cmd)
            || !supported(version)
        {
            return None;
        }
        #[cfg(target_os = "macos")]
        {
            let helper = crate::mcp_launch::resolve_and_validate_sidecar().ok()?.canonicalize().ok()?;
            let (endpoint, dir) = channel::Endpoint::open(helper)?;
            let Some(hooked) = with_hook(args, endpoint.helper()?, endpoint.socket()?) else {
                return Self::noted(hub, pty, own_settings(args));
            };
            *args = hooked;
            hub.0.state.lock().dirs.insert(pty.to_owned(), dir);
            Some(Self { hub: hub.clone(), pty: pty.to_owned(), endpoint: Some(endpoint) })
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (pty, args, with_hook as fn(&[String], &str, &str) -> Option<Vec<String>>, own_settings as fn(&[String]) -> bool);
            let _ = Hub::note as fn(&Hub, &str, Why);
            None
        }
    }

    /// No channel for this session; what keeps it out is said while it runs.
    #[cfg(target_os = "macos")]
    fn noted(hub: &Hub, pty: &str, own_settings: bool) -> Option<Self> {
        own_settings.then(|| {
            hub.note(pty, Why::OwnSettings);
            Self { hub: hub.clone(), pty: pty.to_owned(), endpoint: None }
        })
    }

    /// Claude runs as `pid`: only its own hook is listened to.
    pub fn start(&mut self, pid: Option<u32>) {
        #[cfg(target_os = "macos")]
        if let (Some(endpoint), Some(pid)) = (self.endpoint.take(), pid) {
            endpoint.start(self.hub.clone(), self.pty.clone(), pid);
        }
        #[cfg(not(target_os = "macos"))]
        let _ = pid;
    }
}

impl Drop for Launch {
    fn drop(&mut self) {
        self.hub.end(&self.pty);
    }
}

#[tauri::command]
pub fn inbox_questions_list(registry: tauri::State<'_, crate::pty::PtyRegistry>) -> Vec<Waiting> {
    registry.inbox_questions.list()
}

#[tauri::command]
pub async fn inbox_question_answer(
    registry: tauri::State<'_, crate::pty::PtyRegistry>,
    id: String,
    pty_id: String,
    answers: Vec<Answer>,
) -> Result<Vec<String>, String> {
    let hub = registry.inbox_questions.clone();
    tauri::async_runtime::spawn_blocking(move || hub.answer(&id, &pty_id, &answers))
        .await
        .map_err(|_| NOT_CONFIRMED.to_string())?
}

#[tauri::command]
pub fn inbox_question_release(registry: tauri::State<'_, crate::pty::PtyRegistry>, id: String) {
    registry.inbox_questions.release(&id);
}

/// What keeps the setting from working now, if anything.
#[tauri::command]
pub fn inbox_questions_without_effect(registry: tauri::State<'_, crate::pty::PtyRegistry>) -> WithoutEffect {
    registry.inbox_questions.without_effect(crate::shell_env::get().claude_version.as_deref())
}
