//! A member can prepare one bounded sequence of Codex receives. Only a
//! verified CLI call with that sequence's ticket waits for a message.
//! Never launch a turn or put input into a terminal from this module.
use super::*;

#[derive(Clone, Serialize)]
pub(super) struct Standby {
    #[serde(skip)]
    pub ticket: String,
    pub until: i64,
    pub remaining: u8,
    pub started: bool,
    pub waiting: bool,
    pub sources: Vec<String>,
    #[serde(skip)]
    links: Vec<String>,
}

impl Room {
    pub(super) fn set_standby(&mut self, key: &str, enabled: bool) -> Result<()> {
        if !enabled {
            self.standby.remove(key);
            return Ok(());
        }
        let peer = self.active(key)?;
        if peer.provider != "Codex" || !peer.ready || !peer.capable || peer.thread.is_none() {
            return Err("Verify this Codex conversation first.".into());
        }
        if self.standby.contains_key(key) || self.listening.contains(key) {
            return Err("Stop the current listening session first.".into());
        }
        let mut sources = Vec::new();
        let mut links = Vec::new();
        for edge in &self.edges {
            let from = if edge.to == key { &edge.from } else { &edge.to };
            if edge.permits(from, key, false)
                && self.active(from).is_ok_and(|p| p.ready && p.capable)
            {
                sources.push(from.clone());
                links.push(edge.id.clone());
            }
        }
        if sources.is_empty() {
            return Err("Choose a verified incoming link first.".into());
        }
        self.standby.insert(
            key.to_owned(),
            Standby {
                ticket: id(),
                until: now() + TTL,
                remaining: 6,
                started: false,
                waiting: false,
                sources,
                links,
            },
        );
        Ok(())
    }

    pub(super) fn stop_standby_for(&mut self, key: &str) {
        self.standby.retain(|receiver, window| {
            key != "*" && receiver != key && !window.sources.iter().any(|from| from == key)
        });
    }

    pub(super) fn stop_standby_link(&mut self, edge: &str) {
        self.standby
            .retain(|_, window| !window.links.iter().any(|id| id == edge));
    }

    pub(super) fn standby_call(&mut self, key: &str, ticket: &str) -> Result<&Standby> {
        let window = self
            .standby
            .get_mut(key)
            .filter(|s| s.ticket == ticket)
            .ok_or("Listening stopped or expired. Do not retry.")?;
        if !window.started {
            window.started = true;
            self.version += 1;
        }
        Ok(window)
    }

    // Consume only after all external checks, under the same lock as
    // handoff. A failed write is uncertain. It must not be replayed.
    pub(super) fn take_standby(&mut self, key: &str, ticket: &str, from: &str) -> Option<u8> {
        let window = self.standby.get_mut(key)?;
        if !window.started || window.ticket != ticket || !window.sources.iter().any(|id| id == from)
        {
            return None;
        }
        window.remaining = window.remaining.checked_sub(1)?;
        let remaining = window.remaining;
        if remaining == 0 {
            self.standby.remove(key);
        }
        Some(remaining)
    }
}

#[cfg(test)]
mod checks {
    use super::super::tests::{fixture, link};
    use super::*;

    fn armed() -> (Room, String) {
        let mut room = fixture();
        link(&mut room, "a", "d", None);
        room.control(Action::Standby {
            id: "d".into(),
            enabled: true,
        })
        .unwrap();
        let ticket = room.standby["d"].ticket.clone();
        (room, ticket)
    }

    #[test]
    fn snapshot_is_bound_to_the_recipient_and_six_handoffs() {
        let (mut room, ticket) = armed();
        assert!(!room.standby["d"].started);
        assert!(room.standby_call("f", &ticket).is_err());
        assert!(room.standby_call("d", "other").is_err());
        assert!(room.set_standby("a", true).is_err());
        assert!(room.set_standby("d", true).is_err());
        link(&mut room, "b", "d", None);
        room.standby_call("d", &ticket).unwrap();
        assert_eq!(room.take_standby("d", &ticket, "b"), None);
        for n in (0..6).rev() {
            assert_eq!(room.take_standby("d", &ticket, "a"), Some(n));
        }
        assert!(room.standby_call("d", &ticket).is_err());
        assert_eq!(room.take_standby("d", &ticket, "a"), None);
    }

    #[test]
    fn release_is_final_even_when_the_same_participants_reconnect() {
        for event in [
            "expiry", "rollback", "pause", "unlink", "mute", "disable", "stop", "remove", "edit",
        ] {
            let (mut r, ticket) = armed();
            let until = r.standby["d"].until;
            r.standby_call("d", &ticket).unwrap();
            let edge = r.edges[0].id.clone();
            match event {
                "expiry" => r.expire(until),
                "rollback" => r.expire(until - TTL - 1),
                "pause" => r
                    .control(Action::Pause {
                        id: edge,
                        paused: true,
                    })
                    .unwrap(),
                "unlink" => r.control(Action::Unlink { id: edge }).unwrap(),
                "mute" => r
                    .control(Action::Pause {
                        id: "a".into(),
                        paused: true,
                    })
                    .unwrap(),
                "disable" => r.control(Action::Enable { enabled: false }).unwrap(),
                "stop" => r.set_standby("d", false).unwrap(),
                "remove" => r.remove("a"),
                _ => link(&mut r, "a", "d", None),
            }
            assert!(r.standby.is_empty(), "{event}");
            let _ = r.set_standby("d", true);
            assert!(r.standby_call("d", &ticket).is_err(), "{event}");
        }
    }

    #[test]
    fn only_a_verified_incoming_link_can_be_armed_and_new_input_stops_it() {
        let mut r = fixture();
        link(&mut r, "d", "f", None);
        r.edges[0].both = false;
        assert!(r.set_standby("d", true).is_err());
        r.nodes[2].ready = false;
        assert!(r.set_standby("f", true).is_err());
        let (r, ticket) = armed();
        let hub = Hub::default();
        hub.0.lock().insert("test".into(), r);
        hub.submitted("pty-d"); // starter
        hub.0
            .lock()
            .get_mut("test")
            .unwrap()
            .standby_call("d", &ticket)
            .unwrap();
        hub.submitted("pty-f");
        assert!(!hub.prepare_input("pty-d", true, true));
        assert!(hub.0.lock()["test"].standby.contains_key("d"));
        hub.submitted("pty-d");
        assert!(hub.0.lock()["test"].standby.is_empty());
    }
}
