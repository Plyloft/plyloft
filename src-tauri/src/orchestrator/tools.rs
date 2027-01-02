//! What each of its tools does. The reading begins with the person's question:
//! nothing calls a tool while nobody asked.

use super::channel::{Answer, Call};
use super::launch::Live;
use super::news::{news, Chat, Found};
use super::{read, usage, Reads};
use crate::ai_accounts::MAIN_ID;
use crate::terminal_sessions as sessions;
use serde_json::{json, Value};
use std::path::Path;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Runtime};

/// The window answers from what it already has.
const WINDOW: Duration = Duration::from_secs(8);
const NO_WINDOW: &str = "Plyloft didn't say which chats are open. Tell the user to ask again in a moment.";
const NO_MORE: &str = "Today's questions are used up. Tell the user they can press \"Go on today\" under this chat.";
const ELSEWHERE: &str = "This chat is in another conversation now, not the orchestrator's. Tell the user to turn the orchestrator off and on again.";
const UNSURE: &str = "Plyloft can't tell which conversation this chat is in now. Tell the user to ask again in a moment.";
const OVER: &str = "The orchestrator was turned off.";

pub(super) fn answer<R: Runtime>(app: &AppHandle<R>, live: &Live, pty: &str, call: Call) -> Answer {
    let (ws, dir) = live.of(pty).ok_or(OVER)?;
    // Now, not at the window's last look: a `/resume` may have come between.
    let now = sessions::live_conversation(pty, app.state::<crate::pty::PtyRegistry>().process_id(pty), &sessions::CliHomes::real());
    let now = now.filter(is_known).and_then(|its| its.id).ok_or(UNSURE)?;
    live.followed(pty, &now).map_err(|_| UNSURE)?;
    let (here, its_own) = live.place(pty).ok_or(OVER)?;
    if !its_own {
        return Err(ELSEWHERE.into());
    }
    match call.tool.as_str() {
        "news" => {
            let memory = live.memory(pty).ok_or(OVER)?;
            let today = usage::today();
            let mut used = super::used_now(&read(&dir));
            // Without its file nothing counts the questions: the readings do.
            if !here.is_some_and(|c| super::has_file(&read(&dir), &c)) {
                used.today.questions += memory.lock().told_on(today) + 1;
            }
            if used.over() {
                return Err(NO_MORE.into());
            }
            let chats = chats(app, live, &ws)?;
            // Read after the window answered: a consent taken back meanwhile holds.
            let kept = read(&dir);
            if kept.consent.is_none() {
                return Err(OVER.into());
            }
            let (text, marks) = news(&kept, &chats, &mut memory.lock(), &|chat| look(app, live, &dir, &ws, chat));
            Ok((text.to_string(), Box::new(move || memory.lock().arrived(today, marks))))
        }
        "propose_message" => {
            let kept = read(&dir);
            let memory = live.memory(pty).ok_or(OVER)?;
            let said = |name: &str| call.args.get(name).and_then(Value::as_str).unwrap_or_default();
            let to = memory.lock().called(said("chat")).ok_or("Call news first, and use the id it gives that chat.")?;
            let found = look(app, live, &dir, &ws, &to);
            memory.lock().propose(&kept, to, found, said("text"))?;
            let _ = app.emit("orchestrator://changed", &ws);
            Ok(("The user sees it under your answer, and can change it, send it or dismiss it. It isn't sent: don't say it was.".into(), Box::new(|| {})))
        }
        "propose_team" => {
            let memory = live.memory(pty).ok_or(OVER)?;
            let accounts = app.state::<crate::settings::SettingsStore>().snapshot().ai_accounts.claude;
            let goal = call.args.get("goal").and_then(Value::as_str).unwrap_or_default();
            memory.lock().propose_team(goal, call.args.get("tasks").unwrap_or(&Value::Null), &|name| super::team::account_named(&accounts, name))?;
            let _ = app.emit("orchestrator://changed", &ws);
            Ok(("The user sees it under your answer. They open it, change what they want, and start the team or dismiss it. Nothing has started: don't say it has.".into(), Box::new(|| {})))
        }
        _ => Err("The orchestrator has no such tool.".into()),
    }
}

fn chats<R: Runtime>(app: &AppHandle<R>, live: &Live, ws: &str) -> Result<Vec<Chat>, String> {
    let (request, answered) = live.ask_window();
    let asked = app.emit("orchestrator://chats", json!({"request": request, "workspaceId": ws}));
    let said = asked.ok().and_then(|()| answered.recv_timeout(WINDOW).ok());
    live.asked_window(&request);
    said.ok_or_else(|| NO_WINDOW.into())
}

fn on(account: Option<String>) -> Reads {
    Reads { provider: "claude".into(), account: Some(account.unwrap_or_else(|| MAIN_ID.into())) }
}

fn is_known(its: &sessions::LiveConversation) -> bool {
    crate::compare::link_of(its, cfg!(windows)) == crate::compare::ConversationLink::Known
}

/// A terminal of this very project, whoever named it, and whose conversation
/// is known for sure.
pub(super) fn look<R: Runtime>(app: &AppHandle<R>, live: &Live, dir: &Path, ws: &str, pty: &str) -> Option<Found<'static>> {
    // Never its own answers, nor another project's orchestrator's.
    if live.of(pty).is_some() {
        return None;
    }
    let registry = app.state::<crate::pty::PtyRegistry>();
    let pid = registry.process_id(pty)?;
    let homes = sessions::CliHomes::real();
    let in_tile = sessions::project_dir_of(pty).is_some_and(|its| its == dir);
    let (reads, its) = if in_tile {
        let title = sessions::refresh_title(pty, Some(pid), &homes)?;
        let its = sessions::live_conversation(pty, Some(pid), &homes)?;
        let reads = match its.kind {
            sessions::SessionKind::Claude => on(title.account),
            sessions::SessionKind::Codex => Reads { provider: "codex".into(), account: None },
        };
        (reads, its)
    } else {
        // A card's Builder: only Claude says which conversation it is in.
        let builders = app.state::<crate::builder::BuilderRegistry>();
        let account = builders.claude_account_in(ws, pty)?;
        let (cwd, since) = registry.claude_place(pty)?;
        let its = crate::compare::builder_conversation(&homes, account.as_deref(), Some(pid), &cwd, since)?;
        (on(account), its)
    };
    // One it may not be in isn't its conversation.
    let known = is_known(&its);
    let conversation = its.id.clone().filter(|_| known);
    let left_out = live.is_left_out(dir, pty, conversation.as_deref());
    Some(Found { reads, conversation, left_out, in_tile, answer: Box::new(move || crate::compare::tile_answer(Some(its))) })
}
