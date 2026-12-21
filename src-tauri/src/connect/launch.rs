use super::*;
use crate::coordination::{ExecutionKind, Provider, SpawnIntent, SpawnProject};

/// Owned by exactly one tile wait thread. Never transfer it on Continue on.
pub(crate) struct Launch {
    hub: Hub,
    ws: String,
    key: String,
    #[cfg(target_os = "macos")]
    listener: Option<super::transport::Endpoint>,
}
impl Drop for Launch {
    fn drop(&mut self) {
        if let Some(room) = self.hub.0.lock().get_mut(&self.ws) {
            if room.peer(&self.key).is_ok() {
                room.remove(&self.key);
            }
        }
    }
}
impl Launch {
    pub(crate) fn prepare(
        hub: &Hub,
        pty: &str,
        intent: &SpawnIntent,
        args: &mut Vec<String>,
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
            paused: false,
            ready: false,
            capable: false,
            thread: None,
            pid: None,
            epoch: 0,
            pending_resume: false,
            resume_source: None,
        };
        #[cfg(target_os = "macos")]
        let listener = if hub.0.lock().get(ws).is_some_and(|r| r.enabled) {
            super::transport::Endpoint::prepare(&mut node, args)
        } else {
            None
        };
        #[cfg(not(target_os = "macos"))]
        let _ = args;
        let mut rooms = hub.0.lock();
        let room = rooms.entry(ws.clone()).or_default();
        if room.nodes.iter().any(|p| p.pty == pty) {
            return None;
        }
        room.nodes.push(node);
        room.changed();
        Some(Self {
            hub: hub.clone(),
            ws: ws.clone(),
            key,
            #[cfg(target_os = "macos")]
            listener,
        })
    }
    pub(crate) fn start(&mut self, pid: Option<u32>) {
        #[cfg(target_os = "macos")]
        if let (Some(listener), Some(pid)) = (self.listener.take(), pid) {
            if let Some(p) = self
                .hub
                .0
                .lock()
                .get_mut(&self.ws)
                .and_then(|r| r.nodes.iter_mut().find(|p| p.id == self.key))
            {
                p.pid = Some(pid);
            }
            listener.start(self.hub.clone(), self.ws.clone(), self.key.clone(), pid);
        }
        #[cfg(not(target_os = "macos"))]
        let _ = pid;
    }
}
