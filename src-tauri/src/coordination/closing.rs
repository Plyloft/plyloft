//! A tile closed on the window's thread: its end is saved beside it, so a
//! slow disk is never felt there.
//!
//! The close is noted at once, in memory, and every change of the record
//! applies what is noted before its own ([`CoordinationRegistry::transition`]):
//! the order is that of the closes, one write holds both, and an exit heard
//! later never replaces "closed by Plyloft". What a write that failed leaves
//! noted goes with the next one. The quit's own change is the last to do so
//! ([`CoordinationRegistry::interrupt_at_quit`]).
use super::*;
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::time::Duration;

/// How long the quit waits for the record. Past it, the next launch settles
/// what still reads as running (`reconcile_startup`).
pub(crate) const QUIT_LIMIT: Duration = Duration::from_secs(5);

pub(super) struct Closing {
    pty_id: String,
    status: SessionStatus,
    exit_code: Option<i32>,
    error: Option<String>,
    at: i64,
    /// Told once it is saved.
    saved: Sender<Ended>,
}

#[derive(Clone)]
pub(super) struct Ended {
    pty_id: String,
    session_id: String,
    pub(super) workspace_id: Option<String>,
    folder: Option<PathBuf>,
}

impl CoordinationRegistry {
    /// Notes the end and returns; it is saved, and its folder's commit asked,
    /// on a thread of its own.
    pub(super) fn close_beside(
        &self,
        pty_id: &str,
        status: SessionStatus,
        exit_code: Option<i32>,
        error: Option<String>,
        head_of: impl FnOnce(&Path) -> Option<String> + Send + 'static,
    ) {
        let (saved, told) = channel();
        let error = error.map(|value| bounded(&value, ERROR_MAX_CHARS));
        let closing = Closing { pty_id: pty_id.into(), status, exit_code, error, at: now_millis(), saved };
        self.inner.closing.lock().push(closing);
        let (registry, pty_id) = (self.clone(), pty_id.to_string());
        let started = std::thread::Builder::new().name("session-end".into()).spawn(move || {
            let ended = match registry.save_closing(&pty_id) {
                Ok(()) => told.try_recv().ok(),
                Err(error) => {
                    log::warn!("coordination: a session's end wasn't saved yet: {error}");
                    // A later change takes it along, and the commit is asked
                    // for then; let go of instead, this ends.
                    told.recv().ok()
                }
            };
            let Some(Ended { session_id, workspace_id, folder: Some(folder), .. }) = ended else { return };
            let Some(head) = head_of(&folder) else { return };
            if let Err(error) = registry.add_head(workspace_id, &session_id, head) {
                log::warn!("coordination: the commit of an ended session wasn't saved: {error}");
            }
        });
        if let Err(error) = started {
            log::warn!("coordination: a session's end waits for the next change: {error}");
        }
    }

    /// Nothing to write when another change took it along, or when no session
    /// has this terminal.
    fn save_closing(&self, pty_id: &str) -> Result<(), String> {
        let workspace_id = {
            let current = self.inner.state.lock();
            let mut noted = self.inner.closing.lock();
            if !noted.iter().any(|c| c.pty_id == pty_id) {
                return Ok(());
            }
            match current.sessions.iter().find(|s| s.pty_id.as_deref() == Some(pty_id)) {
                Some(session) => session.project.project().map(|project| project.workspace_id.clone()),
                None => {
                    noted.retain(|c| c.pty_id != pty_id);
                    return Ok(());
                }
            }
        };
        self.transition(workspace_id, |_| Ok(()))
    }

    /// The closes noted so far, in `state`. They stay noted until saved.
    pub(super) fn apply_closings(&self, state: &mut CoordinationState) -> Vec<Ended> {
        let mut ended = Vec::new();
        for closing in self.inner.closing.lock().iter() {
            let Some(session) = state.sessions.iter_mut().find(|s| s.pty_id.as_deref() == Some(&closing.pty_id)) else { continue };
            if !session.status.is_active() {
                continue;
            }
            session.status = closing.status;
            session.exit_code = closing.exit_code;
            session.error = closing.error.clone();
            session.ended_at = Some(closing.at);
            session.pty_id = None;
            session.process_id = None;
            let project = session.project.project();
            ended.push(Ended {
                pty_id: closing.pty_id.clone(),
                session_id: session.id.clone(),
                workspace_id: project.map(|project| project.workspace_id.clone()),
                folder: project.map(|project| PathBuf::from(&project.display_cwd)),
            });
        }
        ended
    }

    pub(super) fn closings_saved(&self, ended: &[Ended]) {
        self.inner.closing.lock().retain(|closing| {
            let Some(ended) = ended.iter().find(|e| e.pty_id == closing.pty_id) else { return true };
            let _ = closing.saved.send(ended.clone());
            false
        });
    }

    /// The quit: what is noted and what still runs, in one write, waited for
    /// at most `limit`.
    pub(crate) fn interrupt_at_quit(&self, reason: &str, limit: Duration) {
        let (registry, reason) = (self.clone(), reason.to_string());
        let (done, over) = channel();
        let started = std::thread::Builder::new().name("quit-record".into()).spawn(move || {
            let _ = done.send(registry.interrupt_active(&reason));
        });
        if let Err(error) = started {
            log::warn!("exit: the sessions' record wasn't saved: {error}");
            return;
        }
        match over.recv_timeout(limit) {
            Ok(Ok(_)) => {}
            Ok(Err(error)) => log::warn!("exit: the sessions' record wasn't saved: {error}"),
            Err(RecvTimeoutError::Timeout) => {
                log::warn!("exit: the sessions' record is still being saved after {} ms; not waited for", limit.as_millis())
            }
            Err(RecvTimeoutError::Disconnected) => log::warn!("exit: saving the sessions' record stopped"),
        }
    }
}

#[cfg(test)]
mod checks;
