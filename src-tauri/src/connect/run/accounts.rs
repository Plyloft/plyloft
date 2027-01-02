//! The account the person chose for each chat of a team, by its id in
//! Plyloft's own list. Which AI it belongs to is the place's `provider`. Only
//! Claude has several accounts now: another AI needs no other field, only its
//! own list here. Whether one is signed in is read as Settings does it.
use super::models::{LEAD, REVIEWER};
use super::*;
use crate::ai_accounts::{self, SignedIn, MAIN_ID};
use crate::settings::ClaudeAccountsSettings;

/// An id as Plyloft makes them, or `main`.
pub(super) fn names_one(id: &str) -> bool {
    ai_accounts::valid_id(id)
}

impl Chosen {
    pub(super) fn account(&self) -> Result<Option<String>> {
        if self.account.as_ref().is_some_and(|a| self.provider != "Claude" || !names_one(a)) {
            return Err("Choose the account from the menu.".into());
        }
        Ok(self.account.clone())
    }
}

/// Whose settings and sign-ins these are, so a test gives its own.
pub(in crate::connect) struct Accounts<'a> {
    pub(in crate::connect) list: &'a ClaudeAccountsSettings,
    pub(in crate::connect) signed_in: &'a dyn Fn(Option<&str>) -> SignedIn,
}

impl Accounts<'_> {
    /// Said before anything opens: another account is never put in its place.
    fn ready(&self, chats: &[(&Chosen, String)]) -> Result<()> {
        let mut seen: HashMap<Option<String>, SignedIn> = HashMap::new();
        for (chat, who) in chats.iter().filter(|(c, _)| c.provider == "Claude") {
            let look = |on: Option<&str>| *seen.entry(on.map(str::to_owned)).or_insert_with(|| (self.signed_in)(on));
            ai_accounts::ready_in(self.list, look, chat.account.as_deref(), who)?;
        }
        Ok(())
    }
    /// With several, the one just looked at is written down for each chat:
    /// another default later doesn't mix the team.
    pub(in crate::connect) fn for_team(&self, c: &mut Consent) -> Result<()> {
        let mut chats = vec![(&c.lead, LEAD.to_owned())];
        chats.extend(c.workers.iter().enumerate().map(|(i, w)| (w, format!("chat {}", i + 1))));
        chats.extend(c.reviewer.iter().map(|r| (r, REVIEWER.to_owned())));
        self.ready(&chats)?;
        if !self.list.accounts.is_empty() {
            let new = ai_accounts::chosen_in(self.list, None)?.unwrap_or_else(|| MAIN_ID.to_owned());
            let all = std::iter::once(&mut c.lead).chain(&mut c.workers).chain(&mut c.reviewer);
            all.filter(|p| p.provider == "Claude" && p.account.is_none()).for_each(|p| p.account = Some(new.clone()));
        }
        Ok(())
    }
    /// Only the ones chosen again: the others run where they ran.
    pub(in crate::connect) fn for_resume(&self, chosen: &HashMap<String, Chosen>) -> Result<()> {
        self.ready(&chosen.values().filter(|c| c.account.is_some()).map(|c| (c, "this chat".to_owned())).collect::<Vec<_>>())
    }
}

/// What the app knows now. With no settings yet, the start itself says so.
pub(in crate::connect) fn now_in(app: &tauri::AppHandle, look: impl FnOnce(&Accounts) -> Result<()>) -> Result<()> {
    use tauri::Manager;
    let Some(store) = app.try_state::<crate::settings::SettingsStore>() else { return Ok(()) };
    let list = store.snapshot().ai_accounts.claude;
    look(&Accounts { list: &list, signed_in: &ai_accounts::signed_in })
}

impl Slot {
    /// Its terminal is there, also one that asks something and has no chat
    /// yet: what it runs on is no longer to be chosen.
    pub(super) fn has_terminal(&self) -> bool {
        self.pty.is_some() && self.state != SlotState::Gone
    }
    /// The account chosen again at Resume. The window moved the conversation
    /// there first, in Terminals' record too, or it starts again (`fresh`).
    pub(super) fn go_on_with(&mut self, c: &Chosen) {
        let Some(account) = &c.account else { return };
        self.account = Some(account.clone());
        if c.fresh {
            (self.conversation, self.told) = (None, false);
        }
    }
    /// The chat that is here says which account it runs on: also after a
    /// Continue on, which is the person's later choice.
    pub(super) fn runs_on(&mut self, account: Option<&str>) {
        if self.provider == "Claude" {
            self.account = Some(account.unwrap_or(MAIN_ID).to_owned());
        }
    }
}

#[cfg(all(test, any(target_os = "macos", windows)))]
mod checks {
    use super::super::checks::*;
    use super::*;
    use crate::settings::AiAccountEntry;
    use serde_json::{json, Value};

    const CONVERSATION: &str = "0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b13";

    fn on(account: &str) -> Value {
        json!({"provider": "Claude", "account": account})
    }
    fn slots(r: &Room) -> &[Slot] {
        &r.run.as_ref().unwrap().slots
    }
    fn on_of(r: &Room) -> Vec<Option<&str>> {
        slots(r).iter().map(|s| s.account.as_deref()).collect()
    }
    fn two() -> ClaudeAccountsSettings {
        let one = |id: &str, name: &str| AiAccountEntry {
            id: id.into(),
            name: name.into(),
            added_at: String::new(),
            uses_main: None,
            continue_on_explained: false,
            extra: Default::default(),
        };
        ClaudeAccountsSettings { accounts: vec![one("aaaa1111", "Work"), one("bbbb2222", "Studio")], ..Default::default() }
    }

    #[test]
    fn one_team_can_mix_accounts_and_the_step_that_opens_a_chat_names_its_own() {
        let mut r = Room::default();
        let consent = consent(|v| {
            v["lead"] = on("aaaa1111");
            v["workers"] = json!([on("bbbb2222"), on("bbbb2222"), chosen("Claude")]);
            v["reviewer"] = chosen("Codex");
        });
        r.control(Action::StartRun { consent }).unwrap();
        assert_eq!(on_of(&r), [Some("aaaa1111"), Some("bbbb2222"), Some("bbbb2222"), None, None]);
        r.expire(now());
        let seen = serde_json::to_value(r.run_view.as_ref().unwrap()).unwrap();
        assert_eq!((&seen["todo"][0]["do"], &seen["todo"][0]["account"]), (&json!("open"), &json!("aaaa1111")));
        assert_eq!((&seen["slots"][1]["account"], &seen["slots"][3]["account"]), (&json!("bbbb2222"), &Value::Null));
    }

    #[test]
    fn what_isnt_an_account_of_that_ai_starts_nothing() {
        for bad in [on("../x"), on(""), on("A B"), json!({"provider": "Codex", "account": "main"})] {
            let mut r = Room::default();
            let consent = consent(|v| v["workers"][0] = bad.clone());
            assert!(r.control(Action::StartRun { consent }).is_err(), "{bad}");
            assert!(r.run.is_none());
        }
    }

    #[test]
    fn an_account_that_is_gone_or_signed_out_is_said_with_its_chat() {
        let mut list = two();
        let signed_in = |id: Option<&str>| match id {
            Some("bbbb2222") => SignedIn::No,
            None => SignedIn::Unknown,
            _ => SignedIn::Yes,
        };
        let ask = |list: &ClaudeAccountsSettings, one: Value| Accounts { list, signed_in: &signed_in }.for_team(&mut consent(|v| v["workers"][0] = one));
        for good in [chosen("Claude"), chosen("Codex"), on("main"), on("aaaa1111")] {
            assert_eq!(ask(&list, good), Ok(()));
        }
        assert_eq!(ask(&list, on("cccc3333")).unwrap_err(), "The account chosen for chat 1 was removed from Plyloft. Choose another one.");
        let out = "Studio isn’t signed in. Sign in to it in Settings, or choose another account for ";
        assert_eq!(ask(&list, on("bbbb2222")).unwrap_err(), format!("{out}chat 1."));
        // None chosen: the one new chats start on.
        list.current = Some("bbbb2222".into());
        assert_eq!(ask(&list, on("main")).unwrap_err(), format!("{out}{LEAD}."));
        let again = |c: Value| Accounts { list: &list, signed_in: &signed_in }.for_resume(&HashMap::from([(id(), serde_json::from_value(c).unwrap())]));
        assert!(again(on("bbbb2222")).is_err());
        assert_eq!((again(on("aaaa1111")), again(chosen("Claude"))), (Ok(()), Ok(())), "only the ones chosen again");
    }

    #[test]
    fn a_chat_that_joins_later_is_on_the_account_of_the_last_one_that_builds() {
        let mut r = team(|v| {
            v["workers"] = json!([on("aaaa1111"), on("bbbb2222"), chosen("Codex")]);
            v["limits"]["extra"] = json!(3);
        });
        // The test's chats all run on Main: what was chosen for the places.
        for (slot, account) in r.run.as_mut().unwrap().slots.iter_mut().skip(1).zip(["aaaa1111", "bbbb2222"]) {
            slot.account = Some(account.into());
        }
        let lead = of(&r, Part::Lead);
        r.open_chats(&lead, &json!([{"provider": "Claude", "role": "Tests"}, {"provider": "Codex", "role": "Docs"}])).unwrap();
        let new: Vec<_> = slots(&r).iter().filter(|s| s.by_lead).map(|s| s.account.as_deref()).collect();
        assert_eq!(new, [Some("bbbb2222"), None]);
    }

    #[test]
    fn the_chat_that_comes_back_says_the_account_so_a_later_continue_on_wins() {
        let mut r = team(|v| v["workers"] = json!([on("aaaa1111")]));
        let at = slots(&r).iter().position(|s| s.part == Part::Worker).unwrap();
        let chat = slots(&r)[at].chat.clone().unwrap();
        let pty = r.peer(&chat).unwrap().pty.clone();
        // Moved with Continue on: another terminal has the same conversation.
        let i = r.nodes.iter().position(|p| p.id == chat).unwrap();
        r.nodes[i].account = Some("bbbb2222".into());
        let slot = &mut r.run.as_mut().unwrap().slots[at];
        slot.account = Some("aaaa1111".into());
        (slot.chat, slot.state) = (None, SlotState::Opening);
        let key = slot.slot.clone();
        r.join_run(&key, &pty, None).unwrap();
        assert_eq!(slots(&r)[at].account.as_deref(), Some("bbbb2222"));
        // Also before the team takes it back.
        let slot = &mut r.run.as_mut().unwrap().slots[at];
        (slot.account, slot.chat, slot.state) = (Some("aaaa1111".into()), None, SlotState::ToOpen);
        assert!(slot.conversation.is_some());
        r.follow_slots();
        assert_eq!(slots(&r)[at].account.as_deref(), Some("bbbb2222"));
    }

    #[test]
    fn the_account_looked_at_is_written_down_so_another_default_later_mixes_nothing() {
        let list = two();
        let signed_in = |_: Option<&str>| SignedIn::Yes;
        let fixed = |list: &ClaudeAccountsSettings| {
            let mut c = consent(|v| {
                v["workers"] = json!([on("aaaa1111"), chosen("Claude")]);
                v["reviewer"] = chosen("Codex");
            });
            Accounts { list, signed_in: &signed_in }.for_team(&mut c).unwrap();
            [&c.lead, &c.workers[0], &c.workers[1], c.reviewer.as_ref().unwrap()].map(|p| p.account.clone())
        };
        let ids = |all: [Option<&str>; 4]| all.map(|a| a.map(str::to_owned));
        assert_eq!(fixed(&list), ids([Some("main"), Some("aaaa1111"), Some("main"), None]));
        let other = ClaudeAccountsSettings { current: Some("bbbb2222".into()), ..list };
        assert_eq!(fixed(&other), ids([Some("bbbb2222"), Some("aaaa1111"), Some("bbbb2222"), None]));
        // With one account there is nothing to write down.
        let mut c = consent(|_| ());
        Accounts { list: &ClaudeAccountsSettings::default(), signed_in: &signed_in }.for_team(&mut c).unwrap();
        assert_eq!((&c.lead.account, &c.workers[0].account), (&None, &None));
    }

    #[test]
    fn resume_takes_another_account_and_a_conversation_that_is_gone_starts_again() {
        let mut r = team(|_| ());
        let lead = slot(&r, Part::Lead);
        assert_eq!(lead.account.as_deref(), Some("main"), "known since its chat is here");
        let kept = lead.conversation.clone();
        assert!(kept.is_some());
        let press = |r: &mut Room, more: Value| {
            r.pause_run("person");
            let place = r.run.as_mut().unwrap().slots.iter_mut().find(|s| s.slot == lead.slot).unwrap();
            (place.chat, place.pty, place.state) = (None, None, SlotState::ToOpen);
            let mut c = on("aaaa1111");
            c.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            r.control(serde_json::from_value(json!({"op": "resumeRun", "chosen": {lead.slot.clone(): c}})).unwrap()).unwrap();
            slot(r, Part::Lead)
        };
        let now = press(&mut r, json!({}));
        assert_eq!((now.account.as_deref(), now.conversation, now.told), (Some("aaaa1111"), kept, true));
        let now = press(&mut r, json!({"fresh": true}));
        assert_eq!((now.account.as_deref(), now.conversation, now.told), (Some("aaaa1111"), None, false));
    }

    /// A terminal that waits for an answer (trust) keeps what it started with.
    #[test]
    fn nothing_is_chosen_again_for_a_place_whose_terminal_is_open() {
        for pick in [on("bbbb2222"), json!({"provider": "Claude", "model": "claude-opus-5-6"})] {
            let mut r = team(|v| v["lead"] = on("aaaa1111"));
            r.pause_run("person");
            let place = r.run.as_mut().unwrap().slots.iter_mut().find(|s| s.part == Part::Lead).unwrap();
            place.account = Some("aaaa1111".into());
            (place.chat, place.state, place.why) = (None, SlotState::Held, Some("trust".into()));
            assert!(place.pty.is_some());
            let key = place.slot.clone();
            let press = serde_json::from_value(json!({"op": "resumeRun", "chosen": {key: pick}})).unwrap();
            assert_eq!(r.control(press).unwrap_err(), "This chat is already open. Look at the team again.");
            let now = slot(&r, Part::Lead);
            assert_eq!((now.account.as_deref(), now.model, r.run.as_ref().unwrap().on), (Some("aaaa1111"), None, false));
        }
    }

    #[test]
    fn a_place_saved_by_1_191_0_and_1_192_0_reads_as_before() {
        let place = |more: &str| {
            let text = format!(r#"{{"slot":"{CONVERSATION}","provider":"Claude","part":"worker"{more}}}"#);
            serde_json::from_str::<Slot>(&text).unwrap()
        };
        // 1.191.0 knew no model, 1.192.0 no account.
        for old in [place(""), place(r#","model":"claude-opus-5-6","effort":"high""#)] {
            assert!(old.sane() && old.account.is_none());
            let kept = serde_json::to_value(&old).unwrap();
            assert!(kept.get("account").is_none());
        }
        let new = place(r#","account":"aaaa1111""#);
        assert!(new.sane());
        assert_eq!(serde_json::to_value(&new).unwrap()["account"], "aaaa1111");
        for bad in [r#","account":"../x""#, r#","account":"""#, r#","account":"a b""#] {
            assert!(!place(bad).sane(), "{bad}");
        }
    }
}
