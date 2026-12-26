//! Until when each chat waits in `receive`, and when a wait was over, so that
//! a team never stops listening without the person seeing it.
//! Nothing here starts a turn. *Keep listening* only ends the wait a chat is
//! already in, with a fixed answer that asks it to wait again.
use super::*;

/// How long one `receive` waits. The CLIs give up a little later (2200 s).
#[cfg(any(target_os = "macos", windows))]
pub(super) const WAIT: std::time::Duration = std::time::Duration::from_secs(2100);
/// Not an error: the chat was told to stop at one of those.
#[cfg(any(test, target_os = "macos", windows))]
pub(super) const AGAIN: &str = "Nothing arrived yet. The user pressed Keep listening in Plyloft. Use ply_connect receive again now, in this same turn.";

#[derive(Clone, Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(super) struct Wait {
    /// None once it is over.
    until: Option<i64>,
    ended: Option<i64>,
    /// Over because the time ran out, not because something arrived.
    ran_out: bool,
}

impl Room {
    #[cfg(any(test, target_os = "macos", windows))]
    pub(super) fn wait_began(&mut self, key: &str, until: i64) {
        self.renew.remove(key);
        self.waits.insert(key.into(), Wait { until: Some(until), ..Wait::default() });
    }

    /// The first reason stands. Nothing is said of a wait that was withdrawn
    /// (Pause, a changed conversation): it is no longer in the list.
    #[cfg(any(test, target_os = "macos", windows))]
    pub(super) fn wait_over(&mut self, key: &str, ran_out: bool) {
        self.renew.remove(key);
        if let Some(wait) = self.waits.get_mut(key).filter(|w| w.until.is_some()) {
            *wait = Wait { until: None, ended: Some(now()), ran_out };
        }
    }

    pub(super) fn forget_wait(&mut self, key: &str) {
        self.waits.remove(key);
        self.renew.remove(key);
    }

    /// It joins a team now: a wait that was over before was for something
    /// else, and the team never asked it to listen.
    pub(super) fn forget_ended_wait(&mut self, key: &str) {
        if self.waits.get(key).is_some_and(|w| w.until.is_none()) {
            self.forget_wait(key);
        }
    }

    /// The person's press, for chats that wait in `receive` right now.
    pub(super) fn keep_listening(&mut self, ids: Vec<String>) -> Result<()> {
        if ids.is_empty() || !ids.iter().any(|id| self.listening.contains(id)) {
            return Err("These chats are no longer listening. Start them again.".into());
        }
        for id in ids {
            if self.active(&id).is_ok() && self.listening.contains(&id) {
                self.renew.insert(id);
            }
        }
        Ok(())
    }

    /// Whether this wait has to end now so that the chat begins a new one.
    #[cfg(any(test, target_os = "macos", windows))]
    pub(super) fn renewed(&mut self, key: &str) -> bool {
        self.renew.remove(key)
    }
}

#[cfg(all(test, any(target_os = "macos", windows)))]
mod checks {
    use super::super::tests::fixture;
    use super::*;

    fn waiting() -> Room {
        let mut r = fixture();
        r.listening.insert("d".into());
        r.wait_began("d", now() + 1000);
        r
    }

    #[test]
    fn the_end_of_a_wait_is_kept_with_its_first_reason() {
        let mut r = waiting();
        assert!(r.waits["d"].until.is_some() && r.waits["d"].ended.is_none());
        r.wait_over("d", true);
        r.wait_over("d", false);
        assert!(r.waits["d"].ran_out && r.waits["d"].ended.is_some() && r.waits["d"].until.is_none());
        r.wait_began("d", now() + 1000);
        assert!(!r.waits["d"].ran_out && r.waits["d"].ended.is_none());
        r.wait_over("d", false);
        assert!(!r.waits["d"].ran_out && r.waits["d"].ended.is_some());
        r.wait_over("a", true);
        assert!(!r.waits.contains_key("a"), "never listened");
    }

    #[test]
    fn a_wait_over_before_the_team_says_nothing_of_the_team() {
        let mut r = fixture();
        for chat in ["a", "d", "f"] {
            r.wait_began(chat, now() + 1000);
        }
        r.wait_over("a", true);
        r.wait_over("d", false);
        let lead = |r: &mut Room| r.control(Action::Orchestrate { id: "a".into(), topic: "Team".into(),
            links: ["d", "f"].map(|id| team::Member { id: id.into(), tasks: true }).into() }).unwrap();
        lead(&mut r);
        assert!(!r.waits.contains_key("a") && !r.waits.contains_key("d"));
        assert!(r.waits["f"].until.is_some(), "it listens now");
        // One of the team that stopped is still said when the person edits it.
        r.wait_over("f", true);
        lead(&mut r);
        assert!(r.waits["f"].ran_out);
    }

    #[test]
    fn keep_listening_reaches_only_a_wait_that_is_open_and_only_once() {
        let mut r = waiting();
        let press = |r: &mut Room, ids: &[&str]| r.control(Action::KeepListening { ids: ids.iter().map(|s| s.to_string()).collect() });
        assert!(press(&mut r, &[]).is_err());
        assert!(press(&mut r, &["a"]).is_err());
        press(&mut r, &["d", "a", "nobody"]).unwrap();
        assert!(!r.renewed("a") && !r.renewed("nobody"));
        assert!(r.renewed("d") && !r.renewed("d"));
        // One that ended meanwhile doesn't cut the next one short.
        press(&mut r, &["d"]).unwrap();
        r.wait_over("d", false);
        r.wait_began("d", now() + 1000);
        assert!(!r.renewed("d"));
    }

    #[test]
    fn what_the_person_withdrew_is_not_said_to_have_stopped() {
        for n in 0..4 {
            let mut r = waiting();
            match n {
                0 => r.control(Action::Pause { id: "*".into(), paused: true }).unwrap(),
                1 => r.control(Action::Pause { id: "d".into(), paused: true }).unwrap(),
                2 => r.control(Action::Enable { enabled: false }).unwrap(),
                _ => r.remove("d"),
            }
            r.wait_over("d", false);
            assert!(r.waits.is_empty(), "{n}");
        }
    }
}
