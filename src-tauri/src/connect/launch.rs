use super::*;
use crate::coordination::{ExecutionKind, Provider, SpawnIntent, SpawnProject};

/// Owned by exactly one tile wait thread. Never transfer it on Continue on.
pub(crate) struct Launch {
    hub: Hub,
    ws: String,
    key: String,
    #[cfg(any(target_os = "macos", windows))]
    listener: Option<super::transport::Endpoint>,
    #[cfg(any(target_os = "macos", windows))]
    proof: Option<super::compatibility::Proof>,
    #[cfg(any(target_os = "macos", windows))]
    original_args: Option<Vec<String>>,
}
impl Drop for Launch {
    fn drop(&mut self) {
        self.hub.ended(&self.ws, &self.key);
    }
}

#[cfg(any(target_os = "macos", windows))]
pub(super) fn retract(node: &mut Peer, keep_version: bool) {
    node.capable = false;
    node.ready = false;
    node.trial = false;
    node.thread = None;
    node.pending_resume = false;
    node.resume_source = None;
    if !keep_version {
        node.version = None;
    }
    node.trial_available = node
        .version
        .as_deref()
        // One proved here that lost its tools lost them for another reason.
        .is_some_and(|v| !super::transport::compatible(&node.provider, Some(v)) && trial_candidate(&node.provider, v));
}

#[cfg(any(target_os = "macos", windows))]
fn permitted(room: &Room, node: &Peer) -> bool {
    room.enabled
        && (!node.trial
            || node
                .version
                .as_ref()
                .is_some_and(|version| room.may_try(&node.provider, version)))
}

impl Launch {
    pub(crate) fn prepare(
        hub: &Hub,
        pty: &str,
        intent: &SpawnIntent,
        args: &mut Vec<String>,
        #[cfg(any(target_os = "macos", windows))] proof: Option<super::compatibility::Proof>,
    ) -> Option<Self> {
        let SpawnProject::Project {
            workspace_id: ws,
            cwd,
        } = &intent.project
        else {
            return None;
        };
        if intent.execution_kind != ExecutionKind::ProviderTile {
            return None;
        }
        let provider = match intent.provider {
            Provider::Claude => "Claude",
            Provider::Codex => "Codex",
            _ => return None,
        };
        let key = id();
        let mut node = Peer {
            name: None,
            role: None,
            id: key.clone(),
            pty: pty.into(),
            account: intent.account.clone(),
            cwd: cwd.to_string_lossy().into_owned(),
            provider: provider.into(),
            version: None,
            trial: false,
            trial_available: false,
            launcher: false,
            paused: false,
            ready: false,
            orchestrator: false,
            capable: false,
            thread: None,
            pid: None,
            epoch: 0,
            pending_resume: false,
            resume_source: None,
        };
        #[cfg(any(target_os = "macos", windows))]
        let (mut listener, mut original_args) = if hub.enabled(ws) && proof.is_some() {
            let original = args.clone();
            let version = proof.as_ref().map(|p| p.version());
            let allow_trial = version.is_some_and(|v| hub.trial_allowed(ws, provider, v));
            let listener =
                super::transport::Endpoint::prepare(&mut node, args, version, allow_trial);
            if listener.is_some() {
                (listener, Some(original))
            } else {
                retract(&mut node, true);
                *args = original;
                (None, None)
            }
        } else {
            (None, None)
        };
        #[cfg(not(any(target_os = "macos", windows)))]
        let _ = args;
        let mut rooms = hub.0.lock();
        let room = rooms.entry(ws.clone()).or_default();
        if room.nodes.iter().any(|p| p.pty == pty) {
            #[cfg(any(target_os = "macos", windows))]
            if let Some(original) = original_args.take() {
                *args = original;
            }
            return None;
        }
        #[cfg(any(target_os = "macos", windows))]
        if !permitted(room, &node) {
            listener = None;
            if let Some(original) = original_args.take() {
                *args = original;
            }
            retract(&mut node, room.enabled);
        }
        #[cfg(any(target_os = "macos", windows))]
        room.allow_tools(&node, args);
        room.nodes.push(node);
        room.changed();
        Some(Self {
            hub: hub.clone(),
            ws: ws.clone(),
            key,
            #[cfg(any(target_os = "macos", windows))]
            listener,
            #[cfg(any(target_os = "macos", windows))]
            original_args,
            #[cfg(any(target_os = "macos", windows))]
            proof,
        })
    }

    /// Check once more at the spawn, after configuration and coordination
    /// work. If the file or permission changed, discard the socket and
    /// return the normal tile's argv so no Connect MCP is injected.
    #[cfg(any(target_os = "macos", windows))]
    pub(crate) fn validate_before_spawn(&mut self, cmd: &str, path: &str, command: &portable_pty::CommandBuilder) -> Option<Vec<String>> {
        let as_checked = self.proof.as_ref().is_none_or(|p| p.runs_as_checked(command.get_env("NODE_OPTIONS")));
        if !as_checked || self.proof.is_none() && super::compatibility::through_another(cmd, path) {
            if let Some(room) = self.hub.0.lock().get_mut(&self.ws) {
                if let Some(node) = room.nodes.iter_mut().find(|p| p.id == self.key) {
                    node.launcher = true;
                    room.changed();
                }
            }
        }
        let valid = as_checked && self.proof.as_ref()?.valid_for(cmd, path);
        let mut rooms = self.hub.0.lock();
        if let Some(room) = rooms.get_mut(&self.ws) {
            if let Some(i) = room.nodes.iter().position(|p| p.id == self.key) {
                let node = &room.nodes[i];
                // Disabling Connect revokes an armed trial and clears its
                // capability even if the room was enabled again before spawn.
                if valid && permitted(room, node) && (self.listener.is_none() || node.capable) {
                    return None;
                }
                let keep_version = valid && room.enabled;
                retract(&mut room.nodes[i], keep_version);
                room.changed();
            }
        }
        self.listener = None;
        self.original_args.take()
    }

    pub(crate) fn start(&mut self, pid: Option<u32>) {
        #[cfg(any(target_os = "macos", windows))]
        {
            self.original_args = None;
            let proof = self.proof.take();
            let Some(listener) = self.listener.take() else {
                return;
            };
            let pid = pid.filter(|pid| proof.as_ref().is_some_and(|p| p.matches_process(*pid)));
            let mut rooms = self.hub.0.lock();
            let Some(room) = rooms.get_mut(&self.ws) else {
                return;
            };
            let Some(i) = room.nodes.iter().position(|p| p.id == self.key) else {
                return;
            };
            if let Some(pid) =
                pid.filter(|_| room.nodes[i].capable && permitted(room, &room.nodes[i]))
            {
                room.nodes[i].pid = Some(pid);
                drop(rooms);
                // A program a Mac starts itself was checked as it started.
                let proof = proof.filter(|p| cfg!(windows) || p.behind_node());
                listener.start(self.hub.clone(), self.ws.clone(), self.key.clone(), pid, proof.map(super::transport::Checked::by));
            } else {
                let enabled = room.enabled;
                retract(&mut room.nodes[i], enabled);
                room.changed();
            }
        }
        #[cfg(not(any(target_os = "macos", windows)))]
        let _ = pid;
    }
}
