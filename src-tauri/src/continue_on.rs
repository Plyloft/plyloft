//! 1.180.0 (E5): **Continue on {name}** on a terminal tile — the same Claude
//! conversation, moved to another of the person's Claude accounts, only on
//! their press (PLAN-1180 §5 E5, owner's answers §13).
//!
//! The order at the press (plan D2), each step stopping everything after it:
//! 1. [`check`]: the target is signed in (S3), the conversation has a
//!    transcript (S4), nothing else has it open (S15), and no secondary
//!    involved links somewhere else (S17). Says whether this is the first
//!    time (the window then shows S5–S8), and whether the conversation goes
//!    on **alone** on the target ([`Checked::alone`], S56 in the sheet).
//!    Until 1.180.1's second half, a secondary whose folders weren't linked
//!    yet while other sessions of it ran refused the press (S45, S55); now
//!    only the pressed conversation moves (see below).
//! 2. [`close`]: the checks again, then the safety copy when the target is a
//!    secondary (S44: nothing more happens), then the session on the old
//!    account is ended and **waited for** (`PtyRegistry::end_and_wait`;
//!    S16: nothing changed, it keeps running). Something that took the
//!    conversation up meanwhile (S15) stops the move *after* the end:
//!    [`Checked::stopped`], and the tile offers the way back.
//! 3. [`link`]: the project's conversations (and plans and file history) of
//!    every secondary involved become links into the primary's folder
//!    (S17: nothing was moved), and the transcript must then be found from
//!    the target's folder. The sessions are counted again under the sharing
//!    engine's lock first. When that whole-folder share would move a folder
//!    other sessions of the secondary write in (the counts S45 and S55 were
//!    said on), only the pressed conversation goes, its own session ended
//!    already: from a busy source it is brought into the primary's folder
//!    (`SharePair::bring_home`); a busy target gets names of its own for it
//!    alone (`SharePair::link_alone`), and its own project memory stays its
//!    own until it is free. The next whole-folder share of that secondary
//!    (at a later press, or ahead of a session) takes those names back first.
//!    S17 when that is refused (nothing moved); S54 when a bring-home stopped
//!    after part of it reached the primary (the launch pass finishes it).
//!
//! 1.180.1: the links are usually there before the press. A new account's
//! `plans/` and `file-history/` are linked when it is added
//! (`ai_accounts::link_side_for_new`), and before each Claude session on a
//! secondary is spawned, [`share_ahead`] links what is still missing while
//! no other session of that account could be writing there: the side when
//! none runs anywhere, the session's project folder when none runs in that
//! project (a safety copy first when its own conversations would move into
//! the primary's; off the window's thread only). It never waits for the
//! engine and never stops the session; what it leaves is left for a later
//! start or for the press, where the refusals above remain the last line.
//! Both count sessions the same way ([`sessions_on_secondary`]), including
//! the ones starting but not yet registered (`PtyRegistry::claude_starts_on`).
//!
//! `todos/` is not linked, on purpose: Claude 2.1.335 no longer writes it
//! (E0/T7, `claude_share::CONVERSATION_SIDE`).
//!
//! Q3 (owner): a tile whose account was since removed from Plyloft goes on
//! from the primary, when the primary's folder reaches its transcript.
//!
//! Plyloft never edits a transcript: a last line cut short (Claude stopped
//! mid-write) is Claude's to read at `--resume`.
//! 4. The window starts the same tile again with `claude --resume <id>` on
//!    the target (`pty_spawn`, which honours the account asked for with a
//!    resume, injects the cached PATH and registers the child in
//!    `PtyRegistry`, so it is killed at exit). Its row is recorded on the
//!    target (`record_start_on`): History and Resume follow it.
//!
//! Plyloft types nothing into Claude. Conversations always live in the
//! primary's folder; links are made only for the side that is a secondary.
//! The words are the approved ones (STRINGS-1180 S3, S4, S15–S17, S45; S44
//! from `safety_copy_commands`; S55 from 1.180.1; S56, the sheet's, in
//! `src/lib/continueOn.ts`).

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime};

use crate::ai_accounts::{SignedIn, MAIN_ID, UNKNOWN_ACCOUNT};
use crate::claude_share::{KeyState, LinkPart, ShareError};
use crate::pty::Ended;

/// S3.
pub fn not_signed_in(name: &str) -> String {
    format!("{name} isn't signed in.")
}
/// S4.
pub const NO_CONVERSATION_YET: &str = "This session has no conversation yet.";
/// S15.
pub const OPEN_IN_ANOTHER_SESSION: &str = "This conversation is open in another session. Close it there first.";
/// S16.
pub fn not_closed(from: &str) -> String {
    format!("Plyloft couldn't close the session on {from}, so nothing changed. It is still running here.")
}
/// S17.
pub fn not_shared(name: &str) -> String {
    format!("Plyloft couldn't share this project's conversations with {name}. Nothing was moved.")
}
/// S54: the project folders were linked, but `plans/` or `file-history/`
/// weren't.
pub fn not_finished(name: &str) -> String {
    format!("Plyloft couldn't finish sharing this project's conversations with {name}. Nothing was lost.")
}
/// S45: a session of `name` in this project, while its folder for the
/// project isn't linked yet. 1.180.1 (second half): no press refuses with
/// it any more (the conversation goes on alone instead); kept with its
/// approved words.
#[cfg_attr(not(test), allow(dead_code))]
pub fn others_running(name: &str) -> String {
    format!("Close the other sessions running on {name} in this project first.")
}
/// S55 (1.180.1): a session of `name` in any project, while its `plans/`
/// and `file-history/` aren't linked yet (they hold every project's). Since
/// the second half of 1.180.1 no press refuses with it (as S45).
#[cfg_attr(not(test), allow(dead_code))]
pub fn sessions_running_on(name: &str) -> String {
    format!("Close the sessions running on {name} first.")
}

/// What the window sends at each step. Accounts are ids (`"main"` or
/// absent: the primary); no path but the tile's own folder crosses.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContinueRequest {
    pub workspace_id: String,
    pub cwd: String,
    /// The tile's live session; absent for an ended tile.
    #[serde(default)]
    pub pty_id: Option<String>,
    /// The conversation the tile knows of (an ended tile's; a live one's is
    /// read again here, following a `/clear`).
    #[serde(default)]
    pub conversation_id: Option<String>,
    /// The account the tile runs (or ran) on.
    #[serde(default)]
    pub from: Option<String>,
    /// The account pressed.
    #[serde(default)]
    pub to: Option<String>,
    /// At the link, for a conversation nothing opens right away (a chat of a
    /// paused team): Terminals' record then says where it is now.
    #[serde(default)]
    pub record: bool,
}

/// What a check (and a close) tells the window.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Checked {
    /// The conversation to resume on the target, read at this step.
    pub conversation_id: String,
    /// A secondary involved has no link for this project yet: the window
    /// shows the first-time sheet (S5–S8, plan §3.8).
    pub first_time: bool,
    /// The account the session is on (`None`: the primary), as this step
    /// read it.
    pub from: Option<String>,
    /// 1.180.1: the target is a secondary with other sessions open whose
    /// folders aren't linked yet: only this conversation is shared with it
    /// for now, and it uses that account's own project memory until those
    /// sessions are closed. The first-time sheet adds S56. Always with
    /// `first_time`.
    pub alone: bool,
    /// Only from [`close`]: the old session was ended, but the move stops
    /// here. These are the words (S15); the tile offers the way back.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stopped: Option<String>,
}

/// `None`: the primary.
fn account_of(raw: Option<&str>) -> Option<String> {
    match raw {
        None | Some(MAIN_ID) | Some("") => None,
        Some(id) => Some(id.to_string()),
    }
}

/// The project keys of `cwd` under Claude's `projects/`: as written and
/// canonical (`/tmp` is `/private/tmp`), once each (on Windows a name that
/// differs only in case is the same key).
pub fn project_keys(cwd: &Path) -> Vec<String> {
    let mut keys = vec![crate::terminal_sessions::claude_project_key(&cwd.to_string_lossy())];
    if let Ok(real) = crate::platform::canonicalize(cwd) {
        let key = crate::terminal_sessions::claude_project_key(&real.to_string_lossy());
        if !keys.iter().any(|k| same_key(k, &key)) {
            keys.push(key);
        }
    }
    keys
}

fn same_key(a: &str, b: &str) -> bool {
    if cfg!(windows) {
        a.eq_ignore_ascii_case(b)
    } else {
        a == b
    }
}

/// The facts a press reads and the steps it takes; [`Real`] in the app,
/// fakes in the tests.
pub(crate) trait World {
    /// The primary, or an account Plyloft lists.
    fn known(&self, account: Option<&str>) -> bool;
    fn name(&self, account: Option<&str>) -> String;
    fn signed_in(&self, account: Option<&str>) -> SignedIn;
    /// A live session's process id; `None` once it ended or for no session.
    fn live_pid(&self, pty: &str) -> Option<u32>;
    /// The conversation a live tile is in now, and its account, from its
    /// record (`None`: no record).
    fn live_conversation(&self, pty: &str, pid: u32) -> Option<(Option<String>, Option<String>)>;
    /// The account's folder reaches the conversation's transcript.
    fn transcript_on(&self, account: Option<&str>, id: &str) -> bool;
    /// Another tile, a Builder, or a Claude on any account has it open.
    fn open_elsewhere(&self, id: &str, cwd: &Path, except_pty: Option<&str>, except_pid: Option<u32>) -> bool;
    fn key_state(&self, secondary: &str, key: &str) -> KeyState;
    /// `secondary`'s `plans/` and `file-history/` already link to the
    /// primary's.
    fn side_linked(&self, secondary: &str) -> bool;
    /// Live sessions on `secondary` whose folder is one of `keys`, the
    /// pressed one left out.
    fn others_in_project(&self, secondary: &str, keys: &[String], except_pty: Option<&str>, except_pid: Option<u32>) -> usize;
    /// Live sessions on `secondary` in any project, the pressed one left out.
    fn sessions_on(&self, secondary: &str, except_pty: Option<&str>, except_pid: Option<u32>) -> usize;
    /// The safety copy before a move to `secondary`; `Err` holds S44.
    fn safety_copy(&self, workspace_id: &str, keys: &[String], secondary: &str) -> Result<(), String>;
    /// Ends the session on account `from` and waits for it.
    fn end(&self, pty: &str, from: Option<&str>) -> Ended;
    /// `projects/<key>` for each key, then `plans/` and `file-history/`,
    /// with `still_free` asked first under the sharing engine's lock.
    /// `Ok(false)`: it said no, nothing changed. An error says which half
    /// stopped.
    fn link(&self, secondary: &str, keys: &[String], still_free: &dyn Fn() -> bool) -> Result<bool, (LinkPart, ShareError)>;
    /// 1.180.1 (D2): only conversation `id` of `secondary` (its session
    /// ended) goes into the primary's folder (`SharePair::bring_home`).
    fn bring_home(&self, secondary: &str, keys: &[String], id: &str) -> Result<(), ShareError>;
    /// 1.180.1 (D1): `secondary` reaches only conversation `id` in the
    /// primary's folder, by names of its own (`SharePair::link_alone`).
    fn link_alone(&self, secondary: &str, keys: &[String], id: &str) -> Result<(), ShareError>;
    /// Terminals' record says that conversation `id`, closed, is on `to` now
    /// (`terminal_sessions::moved`). A card's Builder isn't in it.
    fn record_move(&self, _id: &str, _to: Option<&str>) -> Result<(), String> {
        Err("continue on: not a conversation of Terminals".into())
    }
}

/// What a press is about, read once per step.
#[derive(Debug, Clone, PartialEq)]
struct Press {
    from: Option<String>,
    to: Option<String>,
    conversation: String,
    /// The live session, when there is one.
    pty: Option<String>,
    pid: Option<u32>,
    keys: Vec<String>,
    cwd: PathBuf,
    /// The source's folder gets links. False from a secondary that doesn't
    /// reach the conversation to an account that does (a link that stopped
    /// half way): nothing of it is there to link.
    link_from: bool,
}

impl Press {
    /// The secondaries involved: the source (when it gets links) and the
    /// target that aren't the primary.
    fn secondaries(&self) -> Vec<&str> {
        let mut out: Vec<&str> = Vec::new();
        let from = if self.link_from { self.from.as_deref() } else { None };
        for id in [from, self.to.as_deref()].into_iter().flatten() {
            if !out.contains(&id) {
                out.push(id);
            }
        }
        out
    }
}

/// The account the conversation leaves from. Pressing the account it is
/// already on is refused. Q3 (owner): an account since removed from
/// Plyloft counts as the primary when the primary's folder reaches the
/// transcript (its links led there); then "Continue on" the primary simply
/// resumes it there.
fn source(world: &dyn World, from: Option<String>, to: &Option<String>, conversation: Option<&str>) -> Result<Option<String>, String> {
    if world.known(from.as_deref()) {
        return if from == *to { Err(UNKNOWN_ACCOUNT.into()) } else { Ok(from) };
    }
    if conversation.is_some_and(|id| world.transcript_on(None, id)) {
        return Ok(None);
    }
    Err(UNKNOWN_ACCOUNT.into())
}

/// Whether the source's folder takes part. Not when it doesn't reach the
/// conversation and the target already does: then it simply resumes in the
/// target's folder. `Err`: neither has it.
fn source_reaches(world: &dyn World, from: &Option<String>, to: &Option<String>, conversation: &str) -> Result<bool, String> {
    if world.transcript_on(from.as_deref(), conversation) {
        return Ok(true);
    }
    if world.transcript_on(to.as_deref(), conversation) {
        return Ok(false);
    }
    Err(NO_CONVERSATION_YET.into())
}

/// The press as it stands now: S3, then S4.
fn read_press(world: &dyn World, req: &ContinueRequest) -> Result<Press, String> {
    let to = account_of(req.to.as_deref());
    if !world.known(to.as_deref()) {
        return Err(UNKNOWN_ACCOUNT.into());
    }
    let live = req.pty_id.as_deref().and_then(|pty| world.live_pid(pty).map(|pid| (pty.to_string(), pid)));
    let read = live.as_ref().and_then(|(pty, pid)| world.live_conversation(pty, *pid));
    let tile_from = match &read {
        Some((_, account)) => account.clone(),
        None => account_of(req.from.as_deref()),
    };
    let conversation = read
        .and_then(|(id, _)| id)
        .or_else(|| req.conversation_id.clone())
        .filter(|id| !id.is_empty());
    let from = source(world, tile_from, &to, conversation.as_deref())?;
    if world.signed_in(to.as_deref()) == SignedIn::No {
        return Err(not_signed_in(&world.name(to.as_deref())));
    }
    let conversation = conversation.ok_or_else(|| NO_CONVERSATION_YET.to_string())?;
    let link_from = source_reaches(world, &from, &to, &conversation)?;
    let cwd = PathBuf::from(&req.cwd);
    Ok(Press {
        link_from,
        keys: project_keys(&cwd),
        cwd,
        from,
        to,
        conversation,
        pid: live.as_ref().map(|(_, pid)| *pid),
        pty: live.map(|(pty, _)| pty),
    })
}

/// Step 1: whether the press may go on, and whether it is the first time.
pub(crate) fn check(world: &dyn World, req: &ContinueRequest) -> Result<Checked, String> {
    check_press(world, req).map(|(_, checked)| checked)
}

fn check_press(world: &dyn World, req: &ContinueRequest) -> Result<(Press, Checked), String> {
    let press = read_press(world, req)?;
    if world.open_elsewhere(&press.conversation, &press.cwd, press.pty.as_deref(), press.pid) {
        return Err(OPEN_IN_ANOTHER_SESSION.into());
    }
    let mut first_time = false;
    let mut alone = false;
    for secondary in press.secondaries() {
        let states: Vec<KeyState> = press.keys.iter().map(|key| world.key_state(secondary, key)).collect();
        if states.contains(&KeyState::Elsewhere) {
            return Err(not_shared(&world.name(Some(secondary))));
        }
        // Q5 (owner): its own folder for the project would move; and its
        // `plans/` and `file-history/` hold every project's. While another
        // session of it writes there (the counts S45 and S55 were said on),
        // only this conversation goes (1.180.1): no refusal.
        let mut busy = false;
        if states.iter().any(|s| *s != KeyState::Linked) {
            first_time = true;
            busy |= world.others_in_project(secondary, &press.keys, press.pty.as_deref(), press.pid) > 0;
        }
        if !world.side_linked(secondary) {
            first_time = true;
            busy |= world.sessions_on(secondary, press.pty.as_deref(), press.pid) > 0;
        }
        // S56 speaks of the target's own memory: a busy source only brings
        // the conversation home.
        if busy && press.to.as_deref() == Some(secondary) {
            alone = true;
        }
    }
    let checked =
        Checked { conversation_id: press.conversation.clone(), first_time, from: press.from.clone(), alone, stopped: None };
    Ok((press, checked))
}

/// Step 2: the checks again, the safety copy (target a secondary), then the
/// old session ended and waited for. An ended tile has nothing to end.
pub(crate) fn close(world: &dyn World, req: &ContinueRequest) -> Result<Checked, String> {
    let (press, checked) = check_press(world, req)?;
    if let Some(to) = press.to.as_deref() {
        world.safety_copy(&req.workspace_id, &press.keys, to)?;
    }
    if let Some(pty) = press.pty.as_deref() {
        match world.end(pty, press.from.as_deref()) {
            Ended::Gone | Ended::NotFound => {}
            Ended::StillRunning => return Err(not_closed(&world.name(press.from.as_deref()))),
        }
        // Ended: a Claude that took the conversation up meanwhile (the old
        // tile's own record row is left out until its exit is written). The
        // session is gone already, so this is not "nothing changed": the
        // tile says it and offers the way back.
        if world.open_elsewhere(&press.conversation, &press.cwd, Some(pty), None) {
            return Ok(Checked { stopped: Some(OPEN_IN_ANOTHER_SESSION.into()), ..checked });
        }
    }
    Ok(checked)
}

/// Step 3: each secondary involved shares this project's conversations
/// (and plans and file history) with the primary; then the target's folder
/// must reach the transcript. The session is already ended: nothing here
/// may run while it writes.
pub(crate) fn link(world: &dyn World, req: &ContinueRequest) -> Result<(), String> {
    let to = account_of(req.to.as_deref());
    let Some(conversation) = req.conversation_id.clone().filter(|id| !id.is_empty()) else {
        return Err(NO_CONVERSATION_YET.into());
    };
    if !world.known(to.as_deref()) {
        return Err(UNKNOWN_ACCOUNT.into());
    }
    let from = source(world, account_of(req.from.as_deref()), &to, Some(&conversation))?;
    // The same reading as the check's: a source that no longer reaches the
    // conversation, going to an account that does, gets no links.
    let link_from = source_reaches(world, &from, &to, &conversation).unwrap_or(true);
    let press = Press {
        link_from,
        keys: project_keys(Path::new(&req.cwd)),
        cwd: PathBuf::from(&req.cwd),
        from,
        to,
        conversation,
        pty: None,
        pid: None,
    };
    // The source whose conversation this call brought into the primary's
    // folder (D2). Once there, a later failure isn't "Nothing was moved":
    // S54, and the source reaches it again by names of its own, so the
    // tile's way back resumes it there.
    let mut brought_home: Option<&str> = None;
    let result = link_press(world, &press, &mut brought_home);
    match (result, brought_home) {
        (Ok(()), _) => Ok(()),
        (Err(failure), None) => Err(failure.words(world)),
        (Err(failure), Some(source)) => {
            match world.link_alone(source, &press.keys, &press.conversation) {
                Ok(()) => log::info!("continue on: the conversation alone is shared again with {source} after a failure"),
                Err(error) => {
                    log::warn!("continue on: sharing the conversation alone again with {source}: {}", share_error_kind(&error))
                }
            }
            Err(not_finished(&world.name(failure.named.as_deref())))
        }
    }
}

/// [`link`], then Terminals' record where the request asks for it.
pub(crate) fn link_and_record(world: &dyn World, req: &ContinueRequest) -> Result<(), String> {
    link(world, req)?;
    if !req.record {
        return Ok(());
    }
    let to = account_of(req.to.as_deref());
    world.record_move(req.conversation_id.as_deref().unwrap_or_default(), to.as_deref()).map_err(|e| {
        log::warn!("continue on: the record wasn't updated: {e}");
        if e == crate::terminal_sessions::NEWER_FILE { RECORD_IS_NEWER } else { NOT_RECORDED }.into()
    })
}

const NOT_RECORDED: &str = "Plyloft couldn’t save where this conversation is now. Try again.";
/// Trying again can't succeed: what can.
const RECORD_IS_NEWER: &str =
    "A newer Plyloft saved this project’s chats, so this one can’t change account here. Update Plyloft, or choose the account it was on.";

/// Why [`link_press`] stopped: the words and the account they name.
struct LinkFailure {
    /// S54 when true, else S17.
    unfinished: bool,
    named: Option<String>,
}

impl LinkFailure {
    /// S17: nothing was moved.
    fn s17(named: Option<&str>) -> Self {
        LinkFailure { unfinished: false, named: named.map(str::to_string) }
    }

    /// S54: part of it was shared.
    fn s54(named: Option<&str>) -> Self {
        LinkFailure { unfinished: true, named: named.map(str::to_string) }
    }

    fn words(&self, world: &dyn World) -> String {
        let name = world.name(self.named.as_deref());
        if self.unfinished {
            not_finished(&name)
        } else {
            not_shared(&name)
        }
    }
}

/// [`link`]'s steps; `brought_home` is set once a bring-home succeeded.
fn link_press<'a>(world: &dyn World, press: &'a Press, brought_home: &mut Option<&'a str>) -> Result<(), LinkFailure> {
    for secondary in press.secondaries() {
        // Counted again under the engine's lock: a session started on the
        // secondary since the check (the old one is ended: none left out).
        let keys = &press.keys;
        let still_free = || {
            let project_free = keys.iter().all(|key| world.key_state(secondary, key) == KeyState::Linked)
                || world.others_in_project(secondary, keys, None, None) == 0;
            let side_free = world.side_linked(secondary) || world.sessions_on(secondary, None, None) == 0;
            project_free && side_free
        };
        match world.link(secondary, keys, &still_free) {
            Ok(true) => {}
            // 1.180.1: other sessions of it write in the folders the share
            // would move (S45, S55 before). Only this conversation goes: the
            // source brings it into the primary's folder, the target reaches
            // it by names of its own. The source first (`secondaries`), so
            // from one busy secondary to another it is in the primary's
            // folder when the target's names are made.
            Ok(false) => {
                let source = press.link_from && press.from.as_deref() == Some(secondary);
                if source {
                    if let Err(error) = world.bring_home(secondary, keys, &press.conversation) {
                        log::warn!("continue on: bringing the conversation home from {secondary}: {}", share_error_kind(&error));
                        return Err(match error {
                            // Part of it reached the primary's folder: not
                            // "Nothing was moved" (S54); the launch pass
                            // finishes it.
                            ShareError::Unfinished { .. } | ShareError::LeftForLaunch(_) => {
                                LinkFailure::s54(Some(secondary))
                            }
                            _ => LinkFailure::s17(Some(secondary)),
                        });
                    }
                    *brought_home = Some(secondary);
                    log::info!("continue on: the conversation alone was brought home from {secondary}");
                }
                if press.to.as_deref() == Some(secondary) {
                    if let Err(error) = world.link_alone(secondary, keys, &press.conversation) {
                        log::warn!("continue on: sharing the conversation alone with {secondary}: {}", share_error_kind(&error));
                        return Err(LinkFailure::s17(Some(secondary)));
                    }
                    log::info!("continue on: the conversation alone is shared with {secondary}");
                }
            }
            Err((LinkPart::Projects, error)) => {
                log::warn!("continue on: sharing {secondary}'s project folder: {}", share_error_kind(&error));
                return Err(LinkFailure::s17(Some(secondary)));
            }
            // The project folders are linked already, so S17's "Nothing was
            // moved" isn't true: S54. The move stops here even though the
            // transcript may be reachable: on the target, Claude would write
            // this conversation's plans and file history apart from the
            // primary's, and rewind would miss them. The tile offers the way
            // back.
            Err((LinkPart::ConversationSide, error)) => {
                log::warn!("continue on: sharing {secondary}'s plans and file history: {}", share_error_kind(&error));
                return Err(LinkFailure::s54(Some(secondary)));
            }
        }
    }
    if !world.transcript_on(press.to.as_deref(), &press.conversation) {
        // The secondary named is the one whose folder had to reach it.
        let named = press.to.as_deref().or(press.from.as_deref());
        log::warn!("continue on: the conversation isn't reachable from the target after the links");
        return Err(LinkFailure::s17(named));
    }
    Ok(())
}

/// What a resume on the tile's own account may do (the way back after S17
/// or S15, Try {to} again after S18).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Resumable {
    /// That account's folder reaches the transcript. When not (a link that
    /// stopped half way), the window offers the primary instead: the
    /// conversation lives in the primary's folder.
    pub reachable: bool,
}

/// Before a resume on the account the tile already ran on (`req.to`):
/// nothing else has the conversation open (S15, so it never runs in two
/// sessions), and whether that account's folder reaches it. A removed
/// account's folder reaches nothing.
pub(crate) fn resume_check(world: &dyn World, req: &ContinueRequest) -> Result<Resumable, String> {
    let on = account_of(req.to.as_deref());
    let Some(conversation) = req.conversation_id.clone().filter(|id| !id.is_empty()) else {
        return Err(NO_CONVERSATION_YET.into());
    };
    if world.open_elsewhere(&conversation, Path::new(&req.cwd), req.pty_id.as_deref(), None) {
        return Err(OPEN_IN_ANOTHER_SESSION.into());
    }
    let reachable = world.known(on.as_deref()) && world.transcript_on(on.as_deref(), &conversation);
    if !reachable && !world.transcript_on(None, &conversation) {
        return Err(NO_CONVERSATION_YET.into());
    }
    Ok(Resumable { reachable })
}

/// Whether the session's conversation has a transcript yet (the chip's
/// menu greys its lines with S4 when not).
pub(crate) fn has_conversation(world: &dyn World, req: &ContinueRequest) -> bool {
    let live = req.pty_id.as_deref().and_then(|pty| world.live_pid(pty).map(|pid| (pty, pid)));
    let read = live.and_then(|(pty, pid)| world.live_conversation(pty, pid));
    let from = match &read {
        Some((_, account)) => account.clone(),
        None => account_of(req.from.as_deref()),
    };
    // Q3: an account since removed reads from the primary's folder.
    let removed = !world.known(from.as_deref());
    read.and_then(|(id, _)| id)
        .or_else(|| req.conversation_id.clone())
        .filter(|id| !id.is_empty())
        .is_some_and(|id| world.transcript_on(from.as_deref(), &id) || (removed && world.transcript_on(None, &id)))
}

// ── The app's world ───────────────────────────────────────────────────

/// 1.180.0 (E6): also the card Builder's world (`builder_continue_on.rs`),
/// which reads the Builder's own session and ends it its own way.
pub(crate) struct Real<R: Runtime> {
    app: AppHandle<R>,
    accounts: crate::settings::ClaudeAccountsSettings,
    homes: crate::terminal_sessions::CliHomes,
    project_name: String,
}

impl<R: Runtime> Real<R> {
    pub(crate) fn new(app: &AppHandle<R>, workspace_id: &str) -> Self {
        let accounts = app
            .try_state::<crate::settings::SettingsStore>()
            .map(|store| store.snapshot().ai_accounts.claude)
            .unwrap_or_default();
        let project_name = project_name(app, workspace_id);
        Real { app: app.clone(), accounts, homes: crate::terminal_sessions::CliHomes::real(), project_name }
    }

    fn registry(&self) -> Option<tauri::State<'_, crate::pty::PtyRegistry>> {
        self.app.try_state::<crate::pty::PtyRegistry>()
    }
}

/// The name of project `workspace_id`, for a safety copy's list; empty when
/// it can't be told.
fn project_name<R: Runtime>(app: &AppHandle<R>, workspace_id: &str) -> String {
    app.try_state::<crate::workspace::WorkspaceStore>()
        .and_then(|store| store.snapshot().workspaces.into_iter().find(|w| w.id == workspace_id).map(|w| w.name))
        .unwrap_or_default()
}

/// The live Claude sessions in `claude`'s `sessions/` (pid still alive,
/// other than `except_pid`) whose folder is exactly one of `keys` (`None`:
/// any folder). Claude's own per-process files: read, never written.
fn live_in_folder(claude: &Path, keys: Option<&[String]>, except_pid: Option<u32>) -> usize {
    let Ok(entries) = std::fs::read_dir(claude.join("sessions")) else { return 0 };
    entries
        .flatten()
        .filter(|entry| entry.path().extension().and_then(|e| e.to_str()) == Some("json"))
        .filter(|entry| {
            let path = entry.path();
            let Ok(bytes) = std::fs::read(&path) else { return false };
            let Ok(v) = serde_json::from_slice::<serde_json::Value>(&bytes) else { return false };
            let pid = v
                .get("pid")
                .and_then(serde_json::Value::as_u64)
                .and_then(|p| u32::try_from(p).ok())
                .or_else(|| path.file_stem().and_then(|s| s.to_str()).and_then(|s| s.parse().ok()));
            let in_folder = match keys {
                None => true,
                Some(keys) => v.get("cwd").and_then(serde_json::Value::as_str).is_some_and(|cwd| in_keys(Path::new(cwd), keys)),
            };
            in_folder
                && pid.is_some_and(|p| Some(p) != except_pid && crate::terminal_sessions::pid_alive(p))
        })
        .count()
}

/// `cwd`'s key, as written or canonical, is one of `keys`.
fn in_keys(cwd: &Path, keys: &[String]) -> bool {
    project_keys(cwd).iter().any(|k| keys.iter().any(|key| same_key(k, key)))
}

impl<R: Runtime> World for Real<R> {
    fn known(&self, account: Option<&str>) -> bool {
        account.is_none_or(|id| crate::ai_accounts::find(&self.accounts, id).is_some())
    }

    fn name(&self, account: Option<&str>) -> String {
        match account {
            None => crate::ai_accounts::main_name(&self.accounts),
            Some(id) => crate::ai_accounts::find(&self.accounts, id).map(|a| a.name.clone()).unwrap_or_else(|| id.to_string()),
        }
    }

    fn signed_in(&self, account: Option<&str>) -> SignedIn {
        crate::ai_accounts::signed_in(account)
    }

    fn live_pid(&self, pty: &str) -> Option<u32> {
        let registry = self.registry()?;
        if registry.exited(pty) {
            return None;
        }
        // 1.181.0 (Windows walk): Claude's own pid, which may be a process
        // under the PTY child — the one its `sessions/` file is named by, and
        // the one left out of "open elsewhere" and the counts (`except_pid`).
        registry.claude_pid(pty).or_else(|| registry.process_id(pty))
    }

    fn live_conversation(&self, pty: &str, pid: u32) -> Option<(Option<String>, Option<String>)> {
        let title = crate::terminal_sessions::refresh_title(pty, Some(pid), &self.homes)?;
        Some((title.cli_session_id, title.account))
    }

    fn transcript_on(&self, account: Option<&str>, id: &str) -> bool {
        self.homes
            .claude_for(account)
            .is_some_and(|dir| crate::claude_session::find_transcript(&dir, id).is_some())
    }

    fn open_elsewhere(&self, id: &str, cwd: &Path, except_pty: Option<&str>, except_pid: Option<u32>) -> bool {
        crate::terminal_sessions::live_tile_in(id, except_pty)
            || self
                .app
                .try_state::<crate::builder::BuilderRegistry>()
                .is_some_and(|builders| builders.runs_conversation(id))
            || crate::terminal_sessions::conversation_open_anywhere(id, cwd, except_pid)
    }

    fn key_state(&self, secondary: &str, key: &str) -> KeyState {
        crate::ai_accounts::share_pair(secondary).map_or(KeyState::Elsewhere, |pair| pair.project_state(key))
    }

    fn side_linked(&self, secondary: &str) -> bool {
        crate::ai_accounts::share_pair(secondary).is_some_and(|pair| pair.conversation_side_linked())
    }

    fn others_in_project(&self, secondary: &str, keys: &[String], except_pty: Option<&str>, except_pid: Option<u32>) -> usize {
        self.sessions_in(secondary, Some(keys), except_pty, except_pid)
    }

    fn sessions_on(&self, secondary: &str, except_pty: Option<&str>, except_pid: Option<u32>) -> usize {
        self.sessions_in(secondary, None, except_pty, except_pid)
    }

    fn safety_copy(&self, workspace_id: &str, keys: &[String], secondary: &str) -> Result<(), String> {
        let of = crate::safety_copies::CopyOf {
            workspace_id,
            project_name: &self.project_name,
            keys,
            account: Some(secondary),
        };
        crate::safety_copy_commands::make_before_continue(&of).map(|_| ())
    }

    fn end(&self, pty: &str, from: Option<&str>) -> Ended {
        let sessions = self.homes.claude_for(from).map(|dir| dir.join("sessions"));
        self.registry().map_or(Ended::NotFound, |registry| registry.end_and_wait(pty, sessions))
    }

    fn link(&self, secondary: &str, keys: &[String], still_free: &dyn Fn() -> bool) -> Result<bool, (LinkPart, ShareError)> {
        let pair = crate::ai_accounts::share_pair(secondary)
            .ok_or_else(|| (LinkPart::Projects, ShareError::BadName(secondary.to_string())))?;
        pair.link_when(keys, still_free)
    }

    fn bring_home(&self, secondary: &str, keys: &[String], id: &str) -> Result<(), ShareError> {
        let pair = crate::ai_accounts::share_pair(secondary).ok_or_else(|| ShareError::BadName(secondary.to_string()))?;
        pair.bring_home(keys, id)
    }

    fn link_alone(&self, secondary: &str, keys: &[String], id: &str) -> Result<(), ShareError> {
        let pair = crate::ai_accounts::share_pair(secondary).ok_or_else(|| ShareError::BadName(secondary.to_string()))?;
        pair.link_alone(keys, id)
    }

    fn record_move(&self, id: &str, to: Option<&str>) -> Result<(), String> {
        let config = self.app.path().app_config_dir().map_err(|e| e.to_string())?;
        crate::terminal_sessions::moved(&config, id, to)
    }
}

impl<R: Runtime> Real<R> {
    /// [`sessions_on_secondary`] with the app's registry; nothing of the
    /// press is starting.
    fn sessions_in(&self, secondary: &str, keys: Option<&[String]>, except_pty: Option<&str>, except_pid: Option<u32>) -> usize {
        let registry = self.registry();
        sessions_on_secondary(registry.as_deref(), secondary, keys, except_pty, except_pid, None)
    }
}

/// Sessions on `secondary`, in `keys`' folder or any (`None`): its own
/// `sessions/` files (a Claude outside Plyloft too), the ones Plyloft
/// started on it, and the ones starting on it now (past their share ahead,
/// not yet registered: `PtyRegistry::claude_starts_on`; one with no folder
/// counts in every project). The pressed session (`except_pty`,
/// `except_pid`) and the starting one asking (`except_start`) are left out.
/// One process may be counted twice: only "none" matters.
///
/// 1.180.1: the one counting for whether Continue on shares the whole
/// folders or the conversation alone, and for the share ahead of a session
/// ([`share_ahead`]).
pub(crate) fn sessions_on_secondary(
    registry: Option<&crate::pty::PtyRegistry>,
    secondary: &str,
    keys: Option<&[String]>,
    except_pty: Option<&str>,
    except_pid: Option<u32>,
    except_start: Option<u64>,
) -> usize {
    let in_files = crate::ai_accounts::claude_dir(Some(secondary)).map_or(0, |dir| live_in_folder(&dir, keys, except_pid));
    let plyloft = registry.map_or(0, |registry| {
        let running = registry
            .claude_sessions_on(secondary)
            .into_iter()
            .filter(|(pty, cwd)| Some(pty.as_str()) != except_pty && keys.is_none_or(|keys| in_keys(cwd, keys)))
            .count();
        let starting = registry
            .claude_starts_on(secondary, except_start)
            .into_iter()
            .filter(|cwd| keys.is_none_or(|keys| cwd.as_deref().is_none_or(|cwd| in_keys(cwd, keys))))
            .count();
        running + starting
    });
    in_files + plyloft
}

// ── 1.180.1: shared ahead of a session ─────────────────────────────────

/// What the share ahead of a session did with one half, for the log and
/// the tests. Only [`Ahead::Linked`] changed anything.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Ahead {
    /// Linked now.
    Linked,
    /// Linked already: nothing to do.
    Already,
    /// A session of the secondary would see its folders move: left for a
    /// later start, or for Continue on (which then shares the conversation
    /// alone).
    NotFree,
    /// Another change holds the engine, or one waits for the launch.
    Busy,
    /// The project's folder links somewhere else: left alone (Continue on
    /// refuses it with S17).
    Elsewhere,
    /// Its own conversations would move into the primary's, and no safety
    /// copy could be made first: not linked.
    NoCopy,
    /// The engine refused or stopped (logged); not tried again this run.
    Failed,
    /// `plans/` or `file-history/` hold items, and linking them would move
    /// each one on the window's thread: left for the launch pass or a start
    /// off that thread.
    Later,
    /// No project to link: not a project's session, or no folder.
    NoProject,
}

/// Both halves.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct SharedAhead {
    /// `plans/` and `file-history/`.
    pub side: Ahead,
    /// `projects/<key>` for the session's folder.
    pub project: Ahead,
}

/// What [`share_ahead`] reads and calls; the app's in
/// [`share_ahead_of_session`], throwaway folders in the tests.
pub(crate) struct AheadOf<'a> {
    pub pair: crate::claude_share::SharePair,
    /// Other live sessions on the secondary, in these keys' folder or any
    /// (`None`), the one starting left out ([`sessions_on_secondary`]).
    pub others: &'a dyn Fn(Option<&[String]>) -> usize,
    /// The safety copy before its own conversations move into the
    /// primary's; `None` where none may be made (for a tile: it blocks). `Err` holds S44, for the log only.
    pub copy: Option<&'a dyn Fn(&[String]) -> Result<(), String>>,
    /// `plans/` and `file-history/` holding items may be linked here, which
    /// moves each item; false for a tile (`ai_accounts::must_not_wait`):
    /// only an absent or empty one is linked.
    pub move_side: bool,
}

/// The kind of a sharing error, for the log: never a path (a clash names a
/// conversation's file).
pub(crate) fn share_error_kind(error: &ShareError) -> &'static str {
    crate::claude_share::error_kind(error)
}

/// Shares that stopped with an error this run (the account's folder, and
/// `None` for the side or the keys), so a session start doesn't try (and
/// copy) again each time: Continue on still can, on the press.
fn failed_ahead() -> &'static std::sync::Mutex<Vec<(PathBuf, Option<Vec<String>>)>> {
    static FAILED: std::sync::OnceLock<std::sync::Mutex<Vec<(PathBuf, Option<Vec<String>>)>>> = std::sync::OnceLock::new();
    FAILED.get_or_init(Default::default)
}

fn failed_before(account: &Path, what: &Option<Vec<String>>) -> bool {
    failed_ahead().lock().unwrap_or_else(|p| p.into_inner()).iter().any(|(a, w)| a == account && w == what)
}

fn note_failed(account: &Path, what: Option<Vec<String>>) {
    failed_ahead().lock().unwrap_or_else(|p| p.into_inner()).push((account.to_path_buf(), what));
}

/// One half's link through the engine: `None` (busy) and `Pending` read as
/// [`Ahead::Busy`]; an error is logged by kind and remembered.
fn settle(account: &Path, what: Option<Vec<String>>, done: Option<Result<bool, ShareError>>) -> Ahead {
    match done {
        None | Some(Err(ShareError::Pending)) => Ahead::Busy,
        Some(Ok(true)) => Ahead::Linked,
        Some(Ok(false)) => Ahead::NotFree,
        Some(Err(error)) => {
            let half = if what.is_some() { "project folder" } else { "plans and file history" };
            log::warn!("continue on: sharing ahead of a session, its {half}: {}", share_error_kind(&error));
            note_failed(account, what);
            Ahead::Failed
        }
    }
}

/// 1.180.1: before a session starts on a secondary, its links into the
/// primary's folder made while nothing of it can be writing there, so a
/// later Continue on has nothing left to move (and isn't refused):
///
/// - `plans/` and `file-history/`, when no other session of the secondary
///   runs anywhere; on the window's thread (`move_side` false) only while
///   they are absent or empty, the rest left for the launch pass
///   (`ai_accounts::link_sides_in`);
/// - `projects/<key>` for the session's folder (`keys`; `None`: none), when
///   no other session of it runs in this project and the folder doesn't
///   link somewhere else. When its own conversations would move into the
///   primary's, the safety copy is made first; without one, no link.
///
/// The sessions are counted again under the engine's lock, which is never
/// waited for (busy: nothing done). Never stops the session: whatever
/// didn't happen is left for the next start, or for the press.
pub(crate) fn share_ahead(of: &AheadOf, keys: Option<&[String]>) -> SharedAhead {
    let pair = &of.pair;
    let side = if pair.conversation_side_linked() {
        Ahead::Already
    } else if failed_before(&pair.account, &None) {
        Ahead::Failed
    } else if (of.others)(None) > 0 {
        Ahead::NotFree
    } else if !of.move_side && pair.side_holds_own() {
        Ahead::Later
    } else {
        settle(&pair.account, None, pair.try_link_side_when(|| (of.others)(None) == 0))
    };
    let Some(keys) = keys.filter(|keys| !keys.is_empty()) else {
        return SharedAhead { side, project: Ahead::NoProject };
    };
    let states: Vec<KeyState> = keys.iter().map(|key| pair.project_state(key)).collect();
    let what = Some(keys.to_vec());
    let project = if states.iter().all(|s| *s == KeyState::Linked) {
        Ahead::Already
    } else if states.contains(&KeyState::Elsewhere) {
        Ahead::Elsewhere
    } else if failed_before(&pair.account, &what) {
        Ahead::Failed
    } else if (of.others)(Some(keys)) > 0 {
        Ahead::NotFree
    } else if pair.project_holds_own(keys) && !copied(of, keys) {
        Ahead::NoCopy
    } else {
        settle(&pair.account, what, pair.try_link_projects_when(keys, || (of.others)(Some(keys)) == 0))
    };
    SharedAhead { side, project }
}

/// Safety copies made this run by a share ahead (the account's folder and
/// the project's keys), so a start whose link then didn't happen (busy, or a
/// session started meanwhile) doesn't copy again at each next start.
fn copied_ahead() -> &'static std::sync::Mutex<Vec<(PathBuf, Vec<String>)>> {
    static COPIED: std::sync::OnceLock<std::sync::Mutex<Vec<(PathBuf, Vec<String>)>>> = std::sync::OnceLock::new();
    COPIED.get_or_init(Default::default)
}

/// The safety copy before a share ahead moves the secondary's own
/// conversations; false when none may be made here or it failed (logged).
/// At most one per account and project keys per run: one made earlier in
/// this run counts.
///
/// What it holds (`safety_copies::make_in`) is the primary's, not the
/// secondary's: the primary's `projects/<key>/memory` for these keys and the
/// primary's personal skills (the direct children of its `skills/` but
/// `synced` and dot names), links written down, never followed, and files
/// unchanged since the newest copy hard-linked to it. No conversation is
/// copied, so its size is bounded by that project memory and those skills,
/// whatever the conversations weigh. Copies older than 30 days go, the
/// newest three always stay.
fn copied(of: &AheadOf, keys: &[String]) -> bool {
    // None may be made here (the window's thread): nothing moves here
    // either, even on an earlier copy.
    let Some(copy) = of.copy else { return false };
    let account = of.pair.account.clone();
    let done = |list: &Vec<(PathBuf, Vec<String>)>| list.iter().any(|(a, k)| *a == account && k == keys);
    if done(&copied_ahead().lock().unwrap_or_else(|p| p.into_inner())) {
        return true;
    }
    match copy(keys) {
        Ok(()) => {
            let mut list = copied_ahead().lock().unwrap_or_else(|p| p.into_inner());
            if !done(&list) {
                list.push((account, keys.to_vec()));
            }
            true
        }
        Err(_) => {
            log::warn!("continue on: sharing ahead of a session: no safety copy, so the project folder isn't shared yet");
            false
        }
    }
}

/// 1.180.1: [`share_ahead`] for a Claude session about to start on
/// `secondary` (`pty.rs`, after `account_env` and before the spawn). `start`
/// is its own entry among the sessions starting, left out of the count.
/// The project's folder is linked only for a project's session
/// (`workspace_id`) with a folder (`cwd`); the safety copy is made only off
/// the window's thread. Logs the account id and what happened; never a
/// folder or a conversation.
pub(crate) fn share_ahead_of_session<R: Runtime>(
    registry: &crate::pty::PtyRegistry,
    secondary: &str,
    start: u64,
    cwd: Option<&Path>,
    workspace_id: Option<&str>,
    app: Option<&AppHandle<R>>,
) {
    let Some(pair) = crate::ai_accounts::share_pair(secondary) else { return };
    if !pair.account.is_dir() {
        return;
    }
    let keys = workspace_id.and(cwd).map(project_keys);
    let others: &dyn Fn(Option<&[String]>) -> usize =
        &|keys| sessions_on_secondary(Some(registry), secondary, keys, None, None, Some(start));
    let copy: &dyn Fn(&[String]) -> Result<(), String> = &|keys| {
        let (Some(app), Some(workspace_id)) = (app, workspace_id) else { return Err(String::new()) };
        let project_name = project_name(app, workspace_id);
        let of = crate::safety_copies::CopyOf { workspace_id, project_name: &project_name, keys, account: Some(secondary) };
        crate::safety_copy_commands::make_before_continue(&of).map(|_| ())
    };
    // A copy blocks: never for a tile, and only where the list can name the
    // project.
    let at_once = crate::ai_accounts::must_not_wait();
    let may_copy = !at_once && app.is_some() && workspace_id.is_some();
    // Nor a side whose items would each be renamed (on Windows each may be
    // retried for a moment): the launch pass links it.
    let of = AheadOf { pair, others, copy: may_copy.then_some(copy), move_side: !at_once };
    let started = std::time::Instant::now();
    let done = share_ahead(&of, keys.as_deref());
    if done.side == Ahead::Linked || done.project == Ahead::Linked {
        log::info!(
            "continue on: shared ahead of a session on {secondary}: side {:?}, project {:?} ({} ms)",
            done.side,
            done.project,
            started.elapsed().as_millis()
        );
    } else if matches!(done.side, Ahead::NotFree | Ahead::Busy | Ahead::Later) || matches!(done.project, Ahead::NotFree | Ahead::Busy | Ahead::NoCopy) {
        log::info!("continue on: not shared ahead of a session on {secondary} yet: side {:?}, project {:?}", done.side, done.project);
    }
}

/// Runs `step` on a blocking thread (folder work, and a wait of up to
/// `END_GRACE` + `END_WAIT_EXTRA`), never on the window's.
async fn blocking<T: Send + 'static>(
    app: AppHandle,
    req: ContinueRequest,
    step: fn(&dyn World, &ContinueRequest) -> T,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let world = Real::new(&app, &req.workspace_id);
        step(&world, &req)
    })
    .await
    .map_err(|e| {
        // No words of its own: the window shows the step's own failure.
        log::warn!("continue on: a step didn't finish: {e}");
        String::new()
    })
}

/// The app's log: the step, the accounts' ids and whether a session was
/// live at its start; only an outcome tag at its end. Never the
/// conversation, a folder or the refusal's words.
fn trace_start(step: &str, req: &ContinueRequest) {
    log::info!(
        "continue on: {step} start from={} to={} live_pty={}",
        req.from.as_deref().unwrap_or("main"),
        req.to.as_deref().unwrap_or("main"),
        req.pty_id.is_some()
    );
}

fn trace_end<T>(step: &str, result: &Result<T, String>, stopped: bool) {
    let outcome = match result {
        Ok(_) if stopped => "stopped",
        Ok(_) => "ok",
        Err(_) => "refused",
    };
    log::info!("continue on: {step} {outcome}");
}

/// Whether the tile's conversation has a transcript yet (S4 when not).
#[tauri::command]
pub async fn continue_on_has_conversation(app: AppHandle, request: ContinueRequest) -> Result<bool, String> {
    blocking(app, request, has_conversation).await
}

/// Step 1 (see the module's notes). `Err` holds the words to show.
#[tauri::command]
pub async fn continue_on_check(app: AppHandle, request: ContinueRequest) -> Result<Checked, String> {
    trace_start("check", &request);
    let result = blocking(app, request, check).await?;
    trace_end("check", &result, false);
    result
}

/// Step 2: checks again, the safety copy, and the old session ended and
/// waited for. `Err` holds the words; nothing changed then.
#[tauri::command]
pub async fn continue_on_close(app: AppHandle, request: ContinueRequest) -> Result<Checked, String> {
    trace_start("close", &request);
    let result = blocking(app, request, close).await?;
    let stopped = result.as_ref().is_ok_and(|c| c.stopped.is_some());
    trace_end("close", &result, stopped);
    result
}

/// Step 3: the links for the secondaries involved (or, while other sessions
/// of one run, the conversation alone). `Err` holds S17 or S54.
#[tauri::command]
pub async fn continue_on_link(app: AppHandle, request: ContinueRequest) -> Result<(), String> {
    trace_start("link", &request);
    let result = blocking(app, request, link_and_record).await?;
    trace_end("link", &result, false);
    result
}

/// Before a resume on the tile's own account (`to`). `Err` holds S15 or S4.
#[tauri::command]
pub async fn continue_on_resume_check(app: AppHandle, request: ContinueRequest) -> Result<Resumable, String> {
    trace_start("resume check", &request);
    let result = blocking(app, request, resume_check).await?;
    trace_end("resume check", &result, false);
    result
}

#[cfg(test)]
#[path = "continue_on_tests.rs"]
mod tests;
