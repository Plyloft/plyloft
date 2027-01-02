//! The orchestrator of a project: one Claude chat, off until the person turns
//! it on, that has no tool but Plyloft's own (`launch.rs`).
//!
//! `projects/<ws>/orchestrator.json` keeps what the person decided:
//! `{schemaVersion, noThanks, consent: {account, model, reads: [{provider,
//! account}], at}, conversations, leftOut, used, limit,
//! moreOn}`. Never a text. `conversations` are the ones
//! it is in, `used` all it was in, to count what it used, and `leftOut` those the person keeps from it, so that whatever opens one again opens it without tools. A file
//! that can't be read, or a newer Plyloft's, is an orchestrator that is off.
//! That a conversation was ever one's is kept apart (`past.rs`).

use crate::atomic::{load_or_set_aside_versioned, newer_refusal, Loaded};
use crate::project_config::ProjectConfigStore;
use crate::workspace::WorkspaceStore;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::io::Read;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, Runtime, State};

mod channel;
mod launch;
mod news;
mod past;
mod team;
mod tools;
mod usage;
pub(crate) use launch::{opening, Live};
pub(crate) use past::closed;
#[cfg(test)]
pub(crate) use past::note;

pub const FILE: &str = "orchestrator.json";
const VERSION: u32 = 1;
const VERSION_KEY: &str = "schemaVersion";
const WHAT: &str = "This project's orchestrator";
const MAX_BYTES: usize = 1024 * 1024;
/// The last ones: a `/clear` makes another.
const MAX_CONVERSATIONS: usize = 50;
/// Refused past these: none is forgotten to make room.
const MAX_LEFT_OUT: usize = 1_000;

/// Held from the read to the write, and while a project's file goes.
static LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

/// An AI, and for Claude the account, whose answers it may read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reads {
    pub provider: String,
    /// Claude only: `main` or the account's id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Consent {
    /// The Claude account it runs on: `main` or its id.
    pub account: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default)]
    pub reads: Vec<Reads>,
    #[serde(default)]
    pub at: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Kept {
    pub no_thanks: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub consent: Option<Consent>,
    pub conversations: Vec<String>,
    /// Conversations it never reads, whoever's turn it is.
    pub left_out: Vec<String>,
    /// Turned off and on again, today's questions are still today's.
    pub used: Vec<Used>,
    /// Questions a day, where the person set a number.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<u32>,
    /// The day "Go on today" was pressed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub more_on: Option<String>,
}

/// A conversation it was in, and the account it ran on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Used {
    pub conversation: String,
    pub account: String,
}

#[derive(Debug, Default)]
struct File {
    version: u32,
    kept: Kept,
    /// Everything as it was read.
    whole: Map<String, Value>,
}

fn parse(bytes: &[u8]) -> Result<File, String> {
    if bytes.len() > MAX_BYTES {
        return Err(format!("it is larger than {MAX_BYTES} bytes"));
    }
    let whole: Map<String, Value> = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
    let version = match whole.get(VERSION_KEY) {
        None => VERSION,
        Some(v) => v.as_u64().map(|v| u32::try_from(v).unwrap_or(u32::MAX)).ok_or("schemaVersion is not a number")?,
    };
    let kept = serde_json::from_value(Value::Object(whole.clone())).map_err(|e| e.to_string())?;
    Ok(File { version, kept, whole })
}

/// Writes nothing. What it can't read is off, and isn't offered either.
pub(crate) fn read(dir: &Path) -> Kept {
    let path = dir.join(FILE);
    let bytes = std::fs::File::open(&path).and_then(|file| {
        let mut bytes = Vec::new();
        file.take(MAX_BYTES as u64 + 1).read_to_end(&mut bytes).map(|_| bytes)
    });
    match bytes {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Kept::default(),
        Ok(bytes) => match parse(&bytes) {
            Ok(file) if file.version <= VERSION => file.kept,
            _ => Kept { no_thanks: true, ..Kept::default() },
        },
        Err(_) => Kept { no_thanks: true, ..Kept::default() },
    }
}

/// `edit` on what is there now, written whole. Refused on a newer Plyloft's.
pub(crate) fn change(dir: &Path, edit: impl FnOnce(&mut Kept) -> Result<(), String>) -> Result<Kept, String> {
    let _serial = LOCK.lock();
    let path = dir.join(FILE);
    let file = match load_or_set_aside_versioned(&path, (VERSION_KEY, VERSION), parse)? {
        Loaded::Read(file) if file.version > VERSION => return Err(newer_refusal(WHAT, file.version, VERSION)),
        Loaded::Newer(version) => return Err(newer_refusal(WHAT, version, VERSION)),
        Loaded::Read(file) => file,
        Loaded::Missing | Loaded::SetAside(_) => File::default(),
    };
    let mut kept = file.kept.clone();
    edit(&mut kept)?;
    if kept == file.kept {
        return Ok(kept);
    }
    let Value::Object(ours) = serde_json::to_value(&kept).map_err(|e| e.to_string())? else {
        return Err("the orchestrator's file is not an object".into());
    };
    let mut out = file.whole;
    out.remove("consent");
    out.extend(ours);
    out.insert(VERSION_KEY.into(), VERSION.into());
    crate::atomic::write_atomic_json(&path, &out)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).map_err(|e| format!("protect {FILE}: {e}"))?;
    }
    Ok(kept)
}

impl Kept {
    fn leave_out(&mut self, conversation: &str) -> Result<(), String> {
        if self.left_out.iter().any(|c| c == conversation) {
            return Ok(());
        }
        if self.left_out.len() == MAX_LEFT_OUT {
            return Err("Too many chats are left out.".into());
        }
        self.left_out.push(conversation.to_owned());
        Ok(())
    }
    /// The conversation it is in now, after the ones before.
    fn is_in(&mut self, conversation: &str) {
        self.conversations.retain(|c| c != conversation);
        self.conversations.push(conversation.to_owned());
        let over = self.conversations.len().saturating_sub(MAX_CONVERSATIONS);
        self.conversations.drain(..over);
        if let Some(account) = self.consent.as_ref().map(|c| c.account.clone()) {
            self.used.retain(|u| u.conversation != conversation);
            self.used.push(Used { conversation: conversation.to_owned(), account });
            let over = self.used.len().saturating_sub(MAX_CONVERSATIONS);
            self.used.drain(..over);
        }
    }
}

/// A deleted project's, with the ones set aside.
pub fn forget_workspace(dir: &Path) -> Result<(), String> {
    let _serial = LOCK.lock();
    let Ok(entries) = std::fs::read_dir(dir) else { return Ok(()) };
    for entry in entries.flatten().filter(|e| e.file_name().to_string_lossy().starts_with(FILE)) {
        std::fs::remove_file(entry.path()).map_err(|e| format!("remove {}: {e}", entry.path().display()))?;
    }
    Ok(())
}

/// What the window knows of it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    no_thanks: bool,
    consent: Option<Consent>,
    /// With the terminals left out before they had a conversation.
    left_out: Vec<String>,
    conversation: Option<String>,
    /// Its terminal, while it has one.
    pty: Option<String>,
    /// The message that waits for the person, in memory only.
    proposal: Option<news::Proposal>,
    /// The team that waits for the person, in memory only.
    team: Option<team::Team>,
}

fn view(app: &AppHandle<impl Runtime>, workspace_id: &str, kept: Kept) -> View {
    let live = &app.state::<crate::pty::PtyRegistry>().orchestrators;
    let pty = live.pty(workspace_id);
    let left_out = kept.left_out.iter().cloned().chain(live.left()).collect();
    let (proposal, team) = pty.as_deref().and_then(|pty| live.memory(pty)).map(|memory| {
        let memory = memory.lock();
        (memory.proposal.clone(), memory.team.clone())
    }).unwrap_or_default();
    View { left_out, proposal, team, no_thanks: kept.no_thanks, conversation: kept.conversations.last().cloned(), consent: kept.consent, pty }
}

/// A project deleted meanwhile is nobody's: nothing is made for it.
fn dir_of<R: Runtime>(app: &AppHandle<R>, workspace_id: &str) -> Result<PathBuf, String> {
    if !app.state::<WorkspaceStore>().snapshot().workspaces.iter().any(|w| w.id == workspace_id) {
        return Err("This project isn't open any more.".into());
    }
    Ok(app.state::<ProjectConfigStore>().workspace_dir(workspace_id))
}

#[tauri::command(async)]
pub fn orchestrator_load(app: AppHandle, configs: State<'_, ProjectConfigStore>, workspace_id: String) -> View {
    let kept = read(&configs.workspace_dir(&workspace_id));
    view(&app, &workspace_id, kept)
}

/// For good in this project: it is offered no more by itself.
#[tauri::command(async)]
pub fn orchestrator_no_thanks(app: AppHandle, workspace_id: String) -> Result<View, String> {
    let kept = change(&dir_of(&app, &workspace_id)?, |kept| {
        kept.no_thanks = true;
        Ok(())
    })?;
    Ok(view(&app, &workspace_id, kept))
}

/// The person's press on "Turn on", with what the sheet named. Its chat is a
/// new one: what another consent had it read stays in that conversation.
#[tauri::command(async)]
pub fn orchestrator_turn_on(app: AppHandle, workspace_id: String, consent: Consent) -> Result<View, String> {
    let dir = dir_of(&app, &workspace_id)?;
    if app.state::<crate::pty::PtyRegistry>().orchestrators.pty(&workspace_id).is_some() {
        return Err(launch::ALREADY_ON.into());
    }
    launch::new_enough()?;
    let kept = change(&dir, |kept| turn_on(kept, consent, chrono::Utc::now().timestamp_millis()))?;
    Ok(view(&app, &workspace_id, kept))
}

fn named(r: &Reads) -> Result<(), String> {
    match (r.provider.as_str(), &r.account) {
        ("claude", Some(_)) | ("codex", None) => Ok(()),
        _ => Err("Look at the chats of this project again.".into()),
    }
}

/// The person's yes to one more AI or account.
#[tauri::command(async)]
pub fn orchestrator_let_read(app: AppHandle, workspace_id: String, reads: Reads) -> Result<View, String> {
    named(&reads)?;
    let kept = change(&dir_of(&app, &workspace_id)?, |kept| {
        let consent = kept.consent.as_mut().ok_or(launch::NOT_ON)?;
        if !consent.reads.contains(&reads) {
            consent.reads.push(reads);
        }
        Ok(())
    })?;
    Ok(view(&app, &workspace_id, kept))
}

/// One chat in or out, by its terminal and the conversation it is in.
#[tauri::command(async)]
pub fn orchestrator_leave_out(app: AppHandle, workspace_id: String, pty_id: String, conversation: Option<String>, out: bool) -> Result<View, String> {
    let dir = dir_of(&app, &workspace_id)?;
    let live = app.state::<crate::pty::PtyRegistry>().orchestrators.clone();
    let of: Vec<String> = conversation.into_iter().chain(live.conversation_of(&pty_id)).collect();
    // Out at once, in only once it is saved.
    if out {
        live.leave(&pty_id, true);
    }
    let kept = change(&dir, |kept| {
        kept.left_out.retain(|c| !of.contains(c));
        if out {
            of.iter().try_for_each(|c| kept.leave_out(c))?;
        }
        Ok(())
    })?;
    if !out {
        live.leave(&pty_id, false);
    }
    Ok(view(&app, &workspace_id, kept))
}

/// Right before it is sent: the chat it was written for is still that one.
#[tauri::command(async)]
pub fn orchestrator_proposal_check(app: AppHandle, workspace_id: String, id: String) -> Result<(), String> {
    let dir = dir_of(&app, &workspace_id)?;
    let live = app.state::<crate::pty::PtyRegistry>().orchestrators.clone();
    let memory = live.pty(&workspace_id).and_then(|pty| live.memory(&pty)).ok_or(launch::NOT_ON)?;
    let proposal = memory.lock().proposal.clone().filter(|p| p.id == id).ok_or("That message isn't waiting any more.")?;
    proposal.still_for(tools::look(&app, &live, &dir, &workspace_id, &proposal.pty))
}

/// Sent, started or dismissed by the person: another may be proposed.
#[tauri::command(async)]
pub fn orchestrator_proposal_done(app: AppHandle, workspace_id: String, id: String) -> Result<View, String> {
    let dir = dir_of(&app, &workspace_id)?;
    let live = app.state::<crate::pty::PtyRegistry>().orchestrators.clone();
    if let Some(memory) = live.pty(&workspace_id).and_then(|pty| live.memory(&pty)) {
        memory.lock().done(&id);
    }
    Ok(view(&app, &workspace_id, read(&dir)))
}

/// Counted now, in its own conversations.
#[tauri::command(async)]
pub fn orchestrator_usage(configs: State<'_, ProjectConfigStore>, workspace_id: String) -> usage::Usage {
    used_now(&read(&configs.workspace_dir(&workspace_id)))
}
fn has_file(kept: &Kept, conversation: &str) -> bool {
    let homes = crate::terminal_sessions::CliHomes::real();
    kept.used.iter().any(|u| u.conversation == conversation && usage::file_of(&homes, u).is_some())
}
fn used_now(kept: &Kept) -> usage::Usage {
    let homes = crate::terminal_sessions::CliHomes::real();
    usage::usage(kept, usage::today(), &|used| usage::file_of(&homes, used))
}

/// "Go on today": until the day ends. Or another number of questions a day.
#[tauri::command(async)]
pub fn orchestrator_limit(app: AppHandle, workspace_id: String, limit: Option<u32>) -> Result<usage::Usage, String> {
    let kept = change(&dir_of(&app, &workspace_id)?, |kept| {
        match limit {
            Some(limit @ 1..=1_000) => kept.limit = Some(limit),
            Some(_) => return Err("Choose a number from 1 to 1,000.".into()),
            None => kept.more_on = Some(usage::today().to_string()),
        }
        Ok(())
    })?;
    Ok(used_now(&kept))
}

/// The window's answer to `orchestrator://chats`.
#[tauri::command]
pub fn orchestrator_chats(registry: State<'_, crate::pty::PtyRegistry>, request: String, chats: Vec<news::Chat>) {
    registry.orchestrators.window_said(&request, chats);
}

fn turn_on(kept: &mut Kept, mut consent: Consent, now: i64) -> Result<(), String> {
    if consent.model.as_deref().is_some_and(|m| !crate::team_models::usable(m)) {
        return Err("Choose the model from the menu.".into());
    }
    consent.reads.iter().try_for_each(named)?;
    consent.at = now;
    kept.consent = Some(consent);
    kept.conversations.clear();
    Ok(())
}

/// Off: nothing opens it again but another "Turn on". Its terminal ends here,
/// also one still opening that the window doesn't know; its conversation is
/// only read from now on.
#[tauri::command(async)]
pub fn orchestrator_turn_off(app: AppHandle, workspace_id: String) -> Result<View, String> {
    let kept = change(&dir_of(&app, &workspace_id)?, |kept| {
        kept.consent = None;
        kept.conversations.clear();
        // Turned on once: it is in the project's menu, not offered again.
        kept.no_thanks = true;
        Ok(())
    })?;
    let registry = app.state::<crate::pty::PtyRegistry>();
    if let Some(pty) = registry.orchestrators.pty(&workspace_id) {
        // Gone by itself meanwhile: it is closed either way.
        let _ = registry.kill(&pty);
    }
    Ok(view(&app, &workspace_id, kept))
}

/// A conversation that is only read, as its chat was drawn: its `last` items.
#[tauri::command(async)]
pub fn orchestrator_past(configs: State<'_, ProjectConfigStore>, conversation: String, account: Option<String>, last: usize) -> Result<crate::wall_chat::WallChatRead, String> {
    const GONE: &str = "Its conversation is no longer on this computer.";
    if !configs.root().parent().is_some_and(|config| past::was_its(config, &conversation)) {
        return Err(GONE.into());
    }
    let used = Used { conversation, account: account.unwrap_or_else(|| crate::ai_accounts::MAIN_ID.into()) };
    let file = usage::file_of(&crate::terminal_sessions::CliHomes::real(), &used).ok_or(GONE)?;
    crate::wall_chat::past(used.conversation, file, last)
}

#[cfg(test)]
mod tests;
