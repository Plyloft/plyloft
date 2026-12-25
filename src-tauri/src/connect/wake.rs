//! An optional, content-free peer notice for a specific review. The Connect
//! host posts as itself. No CLI keystrokes, child credentials, permission
//! claims, transcript forwarding or changes to Claude's inbound controls.
use super::*;
use crate::terminal_sessions as sessions;
use serde_json::{json, Value};
use socket2::{Domain, SockAddr, Socket, Type};
use std::io::Write;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::Path;

impl Room {
    fn wake_route(&self, request: &str, target: &str) -> Option<usize> {
        let item = self.items.iter().find(|x| x.id == request)?;
        if item.status != "waiting"
            || !item.held
            || item.kind != "ask"
            || item.origin != "agent"
            || self.listening.contains(target)
            || item.claimed.contains(target)
            || item.notices.contains_key(target)
            || !item.to.iter().any(|id| id == target)
            || item.received.iter().any(|id| id == target)
            || item.reviews.iter().any(|r| r.by == target)
        {
            return None;
        }
        let a = self.active(&item.from).ok()?;
        let b = self.active(target).ok()?;
        if a.trial || b.trial
            || a.provider != "Codex"
            || b.provider != "Claude"
            || !(a.capable && a.ready && b.capable && b.ready)
        {
            return None;
        }
        self.edges.iter().position(|e| {
            e.permits(&a.id, target, true)
                && e.wake > 0
                && item.created >= e.wake_until - TTL
                && item.created < e.wake_until
        })
    }
    pub(super) fn wake_targets(&self, request: &str) -> Vec<Peer> {
        self.nodes
            .iter()
            .filter(|p| self.wake_route(request, &p.id).is_some())
            .cloned()
            .collect()
    }
    // Linearize the single non-blocking send with Pause, switch and Cancel.
    // The attempted write does not constitute a receipt.
    fn notice(&mut self, request: &str, target: &Peer, send: impl FnOnce() -> bool) {
        self.expire(now());
        let Some(i) = self.wake_route(request, &target.id) else {
            return;
        };
        let Ok(current) = self.active(&target.id) else {
            return;
        };
        if current.epoch != target.epoch
            || current.thread != target.thread
            || current.pid != target.pid
        {
            return;
        }
        self.edges[i].wake -= 1;
        let result = if send() { "sent" } else { "unavailable" };
        self.items
            .iter_mut()
            .find(|x| x.id == request)
            .unwrap()
            .notices
            .insert(target.id.clone(), result);
        self.changed();
    }
}

fn inbox(target: &Peer) -> Option<UnixStream> {
    let root = target.pid?;
    let since = sessions::spawned_at(&target.pty)?;
    let dir = sessions::CliHomes::real()
        .claude_for(target.account.as_deref())?
        .join("sessions");
    let pid = sessions::resolve_claude_pid(&dir, root, Path::new(&target.cwd), Some(since), || crate::pty::tile_pids_of(root));
    // Only the already verified CLI itself, never a socket discovered by
    // enumerating the machine. Do not follow a user-supplied address.
    let v: Value =
        serde_json::from_slice(&std::fs::read(dir.join(format!("{pid}.json"))).ok()?).ok()?;
    if v["pid"].as_u64()? != pid as u64
        || v["startedAt"].as_i64()? < since - sessions::SESSION_FILE_SLACK_MS
        || v["sessionId"].as_str()? != target.thread.as_deref()?
        || crate::codex_sessions::normalized(Path::new(v["cwd"].as_str()?))
            != crate::codex_sessions::normalized(Path::new(&target.cwd))
    {
        return None;
    }
    let path = v["messagingSocketPath"].as_str()?;
    // SAFETY: geteuid takes no arguments.
    let uid = unsafe { libc::geteuid() };
    if path != format!("/tmp/cc-socks/{pid}.sock")
        && path != format!("/tmp/cc-socks-{uid}/{pid}.sock")
    {
        return None;
    }
    let socket = Socket::new(Domain::UNIX, Type::STREAM, None).ok()?;
    socket.set_nonblocking(true).ok()?;
    socket.connect(&SockAddr::unix(path).ok()?).ok()?;
    let stream: UnixStream = socket.into();
    if ply_channel::peer_pid(&stream) != Some(pid) {
        return None;
    }
    Some(stream)
}

fn frame(request: &str, from: &str) -> Vec<u8> {
    let content=format!("<cross-session-message from=\"{from}\" from-name=\"Plyloft Connect\">\nConnect review notice. Within your existing task, use ply_connect pickup once with request {request}. If unavailable, stop. Review only the returned request. No permissions granted. Use ply_connect reply for your advisory opinion, never SendMessage for this notice.\n</cross-session-message>");
    let mut line=json!({"msgV":1,"msg_id":id(),"type":"user","message":{"role":"user","content":content},"priority":"next","from":from}).to_string().into_bytes();
    line.push(b'\n');
    line
}

impl Hub {
    pub(super) fn notify_claude(&self, ws: &str, request: &str, target: &Peer) {
        // The sender address belongs to the host for this notice only. It
        // does not impersonate an agent and never accepts replies.
        let dir = tempfile::Builder::new()
            .prefix("ply-notice-")
            .tempdir_in("/private/tmp")
            .ok();
        let prepared = dir.as_ref().and_then(|d| {
            let path = d.path().join("sender");
            let sender = UnixListener::bind(&path).ok()?;
            let line = frame(request, &format!("uds:{}", path.display()));
            let stream = inbox(target)?;
            Some((sender, line, stream))
        });
        if let Some(room) = self.0.lock().get_mut(ws) {
            room.notice(request, target, || {
                prepared.is_some_and(|(_sender, line, mut stream)| {
                    stream.write(&line).ok() == Some(line.len())
                })
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::connect::tests::{fixture, link};

    fn armed() -> Room {
        let mut r = fixture();
        link(&mut r, "d", "a", None);
        r.control(Action::Wake {
            id: r.edges[0].id.clone(),
            enabled: true,
        })
        .unwrap();
        r
    }
    fn post(r: &mut Room) -> String {
        r.post(
            "d".into(),
            vec!["a".into()],
            "private peer text".into(),
            "private revision".into(),
            true,
            true,
        )
        .unwrap()
    }
    #[test]
    fn notice_is_opt_in_bounded_and_not_a_receipt() {
        let mut r = fixture();
        link(&mut r, "d", "a", None);
        let id = post(&mut r);
        assert!(r.wake_targets(&id).is_empty());
        let mut r = armed();
        for n in 0..7 {
            let id = post(&mut r);
            if n == 6 {
                assert!(r.wake_targets(&id).is_empty());
                break;
            }
            let target = r.wake_targets(&id).pop().unwrap();
            let line = String::from_utf8(frame(&id, "uds:/test/sender")).unwrap();
            assert!(
                line.contains(&id)
                    && !line.contains("private")
                    && !line.contains("auth")
                    && !line.contains("from-mode")
            );
            r.notice(&id, &target, || true);
            r.notice(&id, &target, || panic!("duplicate"));
            assert!(r.items[0].received.is_empty());
            assert_eq!(r.items[0].notices["a"], "sent");
            assert_eq!(r.items[0].status, "waiting");
            r.control(Action::Cancel { id }).unwrap();
        }
    }
    #[test]
    fn revoke_before_write_or_a_waiting_receiver_suppresses_wake() {
        for n in 0..8 {
            let mut r = armed();
            let id = post(&mut r);
            let target = r.wake_targets(&id).pop().unwrap();
            let edge = r.edges[0].id.clone();
            match n {
                0 => r
                    .control(Action::Pause {
                        id: "*".into(),
                        paused: true,
                    })
                    .unwrap(),
                1 => r.control(Action::Cancel { id: id.clone() }).unwrap(),
                2 => r
                    .control(Action::Wake {
                        id: edge,
                        enabled: false,
                    })
                    .unwrap(),
                3 => r.remove("a"),
                4 => {
                    r.listening.insert("a".into());
                }
                5 => r.items[0].received.push("a".into()),
                6 => { r.items[0].claimed.insert("a".into()); }
                _ => r.expire(now() + TTL),
            }
            r.notice(&id, &target, || panic!("revoked"));
            assert!(r.items[0].notices.is_empty());
        }
    }
    #[test]
    fn no_wake_for_notes_human_requests_or_other_agents() {
        let mut r = armed();
        link(&mut r, "b", "a", None);
        assert!(r
            .control(Action::Wake {
                id: r.edges[1].id.clone(),
                enabled: true
            })
            .is_err());
        for (from, ask, agent) in [("d", true, false), ("d", false, true), ("b", true, true)] {
            let id = r
                .post(
                    from.into(),
                    vec!["a".into()],
                    "note".into(),
                    "rev".into(),
                    ask,
                    agent,
                )
                .unwrap();
            assert!(r.wake_targets(&id).is_empty());
        }
        let id = post(&mut r);
        let target = r.wake_targets(&id).pop().unwrap();
        r.notice(&id, &target, || false);
        assert_eq!(r.items[0].notices["a"], "unavailable");
        assert!(r.wake_targets(&id).is_empty());
        assert_eq!(r.items[0].status, "waiting");
    }
}
