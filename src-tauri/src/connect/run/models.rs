//! The model and the effort the person chose for each chat of a team. The
//! menus' own catalog says what there is (`model_catalog`), and the flags are
//! the ones a card's sessions get (`ModelChoice`). They are added where the
//! terminal is started, so whatever opens that chat again (Resume team,
//! Reopen all, Continue on) starts it on the same model.
use super::*;
use crate::coordination::{ExecutionKind, Provider, SpawnIntent, SpawnProject};
use crate::model_catalog::ModelCatalog;
use crate::settings::ModelChoice;
use crate::terminal_sessions::{claude_resumed_session, codex_resumed_session};
use std::path::Path;

pub(super) const LEAD: &str = "the chat that plans the work";
pub(super) const REVIEWER: &str = "the chat that reviews";

/// One argument of its own, never a flag.
pub(super) fn fits_a_flag(value: &str) -> bool {
    crate::team_models::usable(value)
}

fn vendor(provider: &str) -> &'static str {
    if provider == "Codex" { "codex" } else { "claude" }
}

impl Chosen {
    pub(super) fn slot(&self, part: Part) -> Result<Slot> {
        let name = provider(&self.provider)?;
        if [&self.model, &self.effort].into_iter().flatten().any(|v| !fits_a_flag(v)) {
            return Err("Choose the model and the effort from the menu.".into());
        }
        Ok(Slot { model: self.model.clone(), effort: self.effort.clone(), account: self.account()?, ..Slot::new(name, part) })
    }

    /// Said before anything opens: another model or level is never put in
    /// its place. `who`: "the chat that reviews".
    fn available(&self, catalog: &ModelCatalog, who: &str) -> Result<()> {
        let vendor = vendor(&self.provider);
        let known = if vendor == "codex" { &catalog.codex } else { &catalog.claude };
        let label = |id: &str| known.models.iter().find(|m| m.id == id).map_or(id, |m| m.label.as_str()).to_owned();
        if let Some(model) = self.model.as_deref().filter(|m| !catalog.offers(vendor, m)) {
            return Err(format!("{} isn’t available now. Choose another model for {who}.", label(model)));
        }
        let choice = ModelChoice { model: self.model.clone(), reasoning: self.effort.clone() };
        if catalog.fit(vendor, choice.clone()) != choice {
            let effort = choice.reasoning.unwrap_or_default();
            let on = choice.model.as_deref().map_or(self.provider.clone(), label);
            return Err(format!("{on} can’t run with {effort} effort now. Choose another effort for {who}."));
        }
        Ok(())
    }
}

impl Consent {
    pub(in crate::connect) fn available(&self, catalog: &ModelCatalog) -> Result<()> {
        self.lead.available(catalog, LEAD)?;
        for (i, c) in self.workers.iter().enumerate() {
            c.available(catalog, &format!("chat {}", i + 1))?;
        }
        self.reviewer.iter().try_for_each(|c| c.available(catalog, REVIEWER))
    }
}

/// Chosen again before Resume, by place: what a chat was on isn't there any
/// more. Its conversation stays, so its AI does too.
pub(in crate::connect) fn all_available(chosen: &HashMap<String, Chosen>, catalog: &ModelCatalog) -> Result<()> {
    chosen.values().try_for_each(|c| c.available(catalog, "this chat"))
}

impl Run {
    pub(super) fn may_choose(&self, chosen: &HashMap<String, Chosen>) -> Result<()> {
        for (place, c) in chosen {
            c.slot(Part::Worker)?;
            if !self.slots.iter().any(|s| s.slot == *place && s.provider == c.provider) {
                return Err("This chat is no longer in the team.".into());
            }
            if self.slots.iter().any(|s| s.slot == *place && s.has_terminal()) {
                return Err("This chat is already open. Look at the team again.".into());
            }
        }
        Ok(())
    }
    pub(super) fn choose(&mut self, chosen: HashMap<String, Chosen>) {
        for (place, c) in chosen {
            if let Some(slot) = self.slots.iter_mut().find(|s| s.slot == place) {
                slot.go_on_with(&c);
                (slot.model, slot.effort) = (c.model, c.effort);
            }
        }
    }
}

impl Slot {
    fn flags(&self) -> Vec<String> {
        let choice = ModelChoice { model: self.model.clone(), reasoning: self.effort.clone() };
        if self.provider == "Codex" { choice.codex_flags() } else { choice.claude_flags() }
    }
}

impl Hub {
    /// The arguments of a Claude or Codex tile, with what was chosen for its
    /// place in the project's team: found by the terminal's name, told before
    /// it starts, or by the conversation it opens again. Unchanged for any
    /// other tile; a place left as the person set it in the CLI gets no model.
    /// `cwd`: where it starts, for a Codex that commits in the team's copy.
    pub(crate) fn with_team_place(&self, mut args: Vec<String>, intent: &SpawnIntent, pty: Option<&str>, cwd: Option<&Path>) -> Vec<String> {
        let SpawnProject::Project { workspace_id: ws, .. } = &intent.project else { return args };
        let (name, talk) = match (intent.execution_kind, intent.provider) {
            (ExecutionKind::ProviderTile, Provider::Claude) => ("Claude", claude_resumed_session(&args)),
            (ExecutionKind::ProviderTile, Provider::Codex) => ("Codex", codex_resumed_session(&args)),
            _ => return args,
        };
        let flags = |run: &Run| {
            let its = |s: &&Slot| s.provider == name && ((pty.is_some() && s.pty.as_deref() == pty) || (talk.is_some() && s.conversation == talk));
            run.slots.iter().find(its).map(|s| (s.flags(), run.commits(s)))
        };
        // After a restart a chat can be opened before Connect was looked at.
        let here = self.0.lock().get(ws).filter(|r| r.loaded).map(|r| r.run.as_ref().and_then(flags));
        let found = here.unwrap_or_else(|| self.5.run(ws).and_then(|(team, _)| team.as_ref().and_then(flags)));
        let Some((flags, commits)) = found else { return args };
        args.extend(flags);
        // Git is asked with no lock held.
        if let Some(dir) = cwd.filter(|_| commits) {
            args.extend(git::flags(dir, &crate::codex_home::real_codex_home()));
        }
        args
    }
}

#[cfg(all(test, any(target_os = "macos", windows)))]
mod checks {
    use super::super::checks::*;
    use super::*;
    use crate::model_catalog::{CatalogModel, VendorCatalog};
    use serde_json::{json, Value};

    const CONVERSATION: &str = "0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b13";

    fn intent(provider: Provider, kind: ExecutionKind) -> SpawnIntent {
        use crate::coordination::{Attendance, Enforcement, RetentionClass, WriteIntent};
        SpawnIntent {
            provider,
            execution_kind: kind,
            attendance: Attendance::HumanAttended,
            write_intent: WriteIntent::Unknown,
            enforcement: Enforcement::Advisory,
            project: SpawnProject::Project { workspace_id: WS.into(), cwd: "/p".into() },
            capability: None,
            card_id: None,
            swarm_id: None,
            role_id: None,
            run_id: None,
            retention_class: RetentionClass::Interactive,
            objective: None,
            account: None,
        }
    }
    fn on(provider: &str, model: &str, effort: Option<&str>) -> Value {
        json!({"provider": provider, "model": model, "effort": effort})
    }
    /// Claude plans on a model, one Claude and one Codex build, the last as
    /// the person set it.
    fn chose(v: &mut Value) {
        v["lead"] = on("Claude", "claude-opus-5-5", Some("high"));
        v["workers"] = json!([chosen("Claude"), on("Codex", "gpt-6.1-sol", Some("ultra"))]);
        v["reviewer"] = on("Codex", "gpt-6-luna", None);
    }
    fn hub_with(room: Room) -> Hub {
        let hub = Hub::default();
        hub.0.lock().insert(WS.into(), Room { loaded: true, ..room });
        hub
    }
    fn args_in(hub: &Hub, provider: Provider, given: &[&str], pty: Option<&str>, cwd: Option<&Path>) -> Vec<String> {
        hub.with_team_place(given.iter().map(|a| a.to_string()).collect(), &intent(provider, ExecutionKind::ProviderTile), pty, cwd)
    }
    fn args(hub: &Hub, provider: Provider, given: &[&str], pty: Option<&str>) -> Vec<String> {
        args_in(hub, provider, given, pty, None)
    }

    #[test]
    fn each_chat_starts_on_its_own_model_and_the_default_passes_nothing() {
        let mut room = team(chose);
        for (i, s) in room.run.as_mut().unwrap().slots.iter_mut().enumerate() {
            s.pty = Some(format!("t{i}"));
        }
        let hub = hub_with(room);
        assert_eq!(args(&hub, Provider::Claude, &[], Some("t0")), ["--model", "claude-opus-5-5", "--effort", "high"]);
        assert!(args(&hub, Provider::Claude, &[], Some("t1")).is_empty());
        assert_eq!(args(&hub, Provider::Codex, &[], Some("t2")), ["-m", "gpt-6.1-sol", "-c", "model_reasoning_effort=ultra"]);
        assert_eq!(args(&hub, Provider::Codex, &[], Some("t3")), ["-m", "gpt-6-luna"]);
        // Any other tile of the project, and anything that isn't a tile.
        assert!(args(&hub, Provider::Claude, &[], Some("mine")).is_empty());
        assert!(args(&hub, Provider::Claude, &[], None).is_empty());
        assert!(args(&hub, Provider::Codex, &[], Some("t0")).is_empty());
        assert!(hub.with_team_place(vec![], &intent(Provider::Claude, ExecutionKind::ShellTile), Some("t0"), None).is_empty());
    }

    #[test]
    fn a_conversation_opened_again_keeps_its_model_also_before_connect_was_looked_at() {
        let mut room = team(chose);
        for s in &mut room.run.as_mut().unwrap().slots {
            // Closed since, and opened by another button than Resume team.
            (s.pty, s.conversation) = (None, (s.part != Part::Reviewer).then(id));
        }
        let ids: Vec<String> = room.run.as_ref().unwrap().slots.iter().filter_map(|s| s.conversation.clone()).collect();
        let hub = hub_with(room);
        let claude = ["--resume", &ids[0]];
        let codex = ["resume", &ids[2], "-C", "/p"];
        let check = |hub: &Hub| {
            assert_eq!(args(hub, Provider::Claude, &claude, Some("new")), [&claude[..], &["--model", "claude-opus-5-5", "--effort", "high"]].concat());
            assert_eq!(args(hub, Provider::Codex, &codex, None), [&codex[..], &["-m", "gpt-6.1-sol", "-c", "model_reasoning_effort=ultra"]].concat());
            assert_eq!(args(hub, Provider::Claude, &["--resume", &ids[1]], None), ["--resume", &ids[1]]);
            assert_eq!(args(hub, Provider::Claude, &["--resume", CONVERSATION], None), ["--resume", CONVERSATION]);
        };
        check(&hub);
        // A restart: the file alone knows it.
        let dir = tempfile::TempDir::new().unwrap();
        let file = json!({"version": 1, "workspaces": {WS: hub.0.lock()[WS].run_now(now()).unwrap()}});
        std::fs::write(dir.path().join(store::FILE), file.to_string()).unwrap();
        let again = Hub::default();
        again.open_teams(dir.path());
        assert!(again.0.lock().is_empty());
        check(&again);
        let seen = again.apply(WS, Action::View, None).unwrap();
        assert_eq!(seen.run.as_ref().unwrap().slots[0].model.as_deref(), Some("claude-opus-5-5"));
        check(&again);
        again.shutdown();
    }

    /// A project with one copy of a team, on Plyloft's own branch.
    fn project_with_copy() -> (tempfile::TempDir, std::path::PathBuf) {
        let repo = tempfile::tempdir().unwrap();
        let git = |args: &[&str]| crate::git::run(repo.path(), args).unwrap();
        git(&["init", "-q", "-b", "main"]);
        git(&["-c", "user.email=t@example.com", "-c", "user.name=T", "commit", "--allow-empty", "-q", "-m", "first"]);
        let copy = repo.path().join(".plyloft-worktrees/a");
        git(&["worktree", "add", "-q", "-b", "plyloft/copy-a-team-codex", copy.to_str().unwrap()]);
        (repo, copy)
    }

    #[test]
    fn only_a_codex_that_works_in_the_teams_copy_can_commit_there() {
        let (repo, copy) = project_with_copy();
        let team_in = |place: &str| {
            let mut room = team(|v| {
                v["lead"] = chosen("Codex");
                v["workers"] = json!([chosen("Claude"), chosen("Codex")]);
                v["reviewer"] = chosen("Codex");
                v["place"] = json!(place);
                v["codexCommits"] = json!(true);
            });
            for (i, s) in room.run.as_mut().unwrap().slots.iter_mut().enumerate() {
                s.pty = Some(format!("t{i}"));
            }
            room.run.as_mut().unwrap().slots[2].conversation = Some(CONVERSATION.into());
            hub_with(room)
        };
        let hub = team_in("copies");
        let at = |provider, given: &[&str], pty, dir: &Path| args_in(&hub, provider, given, Some(pty), Some(dir));
        let new = at(Provider::Codex, &[], "t2", &copy);
        assert_eq!((new.len(), new[0].as_str()), (2, "-c"), "{new:?}");
        assert!(new[1].starts_with("sandbox_workspace_write.writable_roots=["));
        // Opened again, whichever button did it.
        let given = ["resume", CONVERSATION];
        assert_eq!(at(Provider::Codex, &given, "new", &copy), [&given.map(String::from)[..], &new[..]].concat());
        // The one that plans, the one that reviews, Claude, a chat of the
        // person's own, and the project's folder.
        for (provider, pty, dir) in [
            (Provider::Codex, "t0", &*copy), (Provider::Codex, "t3", &*copy), (Provider::Claude, "t1", &*copy),
            (Provider::Codex, "mine", &*copy), (Provider::Codex, "t2", repo.path()),
        ] {
            assert!(at(provider, &[], pty, dir).is_empty(), "{pty}");
        }
        let project = team_in("project");
        assert!(!project.0.lock()[WS].run.as_ref().unwrap().codex_commits, "the page said it, but there are no copies");
        assert!(args_in(&project, Provider::Codex, &[], Some("t2"), Some(&copy)).is_empty());
        // The person closed this seat: opened by hand, it asks as before.
        let mut room = hub.0.lock()[WS].clone();
        room.run.as_mut().unwrap().slots[2].closed = true;
        assert_eq!(args_in(&hub_with(room), Provider::Codex, &given, Some("new"), Some(&copy)), given);
        // A team an older version saved never read that sentence, nor did this.
        let mut room = hub.0.lock()[WS].clone();
        let mut saved = serde_json::to_value(room.run.as_ref().unwrap()).unwrap();
        assert_eq!(saved.as_object_mut().unwrap().remove("codexCommits"), Some(json!(true)));
        let old: Run = serde_json::from_value(saved).unwrap();
        assert!(!old.codex_commits);
        room.run = Some(old);
        assert_eq!(args_in(&hub_with(room), Provider::Codex, &given, Some("new"), Some(&copy)), given);
        // A start whose page didn't say it gives nothing, now or opened again.
        let mut room = team(|v| {
            v["workers"] = json!([chosen("Codex")]);
            v["place"] = json!("copies");
        });
        let run = room.run.as_mut().unwrap();
        assert!(!run.codex_commits, "only the page can allow it");
        (run.slots[1].pty, run.slots[1].conversation) = (Some("t1".into()), Some(CONVERSATION.into()));
        let hub = hub_with(room);
        assert!(args_in(&hub, Provider::Codex, &[], Some("t1"), Some(&copy)).is_empty());
        assert_eq!(args_in(&hub, Provider::Codex, &given, Some("new"), Some(&copy)), given);
        // Nor does a Codex that joins a team that started without one.
        let mut room = team(|v| {
            v["lead"] = chosen("Claude");
            v["workers"] = json!([chosen("Claude")]);
            v["reviewer"] = json!(null);
            v["place"] = json!("copies");
            v["codexCommits"] = json!(true);
        });
        let run = room.run.as_mut().unwrap();
        assert!(!run.codex_commits, "no Codex did the work");
        (run.slots[1].provider, run.slots[1].pty) = ("Codex".into(), Some("late".into()));
        assert!(args_in(&hub_with(room), Provider::Codex, &[], Some("late"), Some(&copy)).is_empty());
    }

    #[test]
    fn a_place_without_a_choice_is_kept_as_before_and_a_bad_one_is_never_read() {
        let place = |more: &str| {
            let text = format!(r#"{{"slot":"{CONVERSATION}","provider":"Codex","part":"worker"{more}}}"#);
            serde_json::from_str::<Slot>(&text).unwrap()
        };
        let old = place("");
        assert!(old.sane() && old.model.is_none() && old.effort.is_none() && old.flags().is_empty());
        let kept = serde_json::to_value(&old).unwrap();
        assert!(kept.get("model").is_none() && kept.get("effort").is_none());
        assert!(place(r#","model":"gpt-6-sol","effort":"low""#).sane());
        for bad in [r#","model":"--yolo""#, r#","effort":"a b""#, r#","model":"""#, r#","effort":"x\ny""#] {
            assert!(!place(bad).sane(), "{bad}");
        }
    }

    #[test]
    fn what_isnt_one_plain_argument_starts_nothing() {
        for bad in ["-c", "--dangerously-skip-permissions", "a b", "x;y", "$(x)", "\"", "", "x\n"] {
            for key in ["model", "effort"] {
                let mut r = Room::default();
                let consent = consent(|v| v["workers"][0][key] = json!(bad));
                assert!(r.control(Action::StartRun { consent }).is_err(), "{key} {bad:?}");
                assert!(r.run.is_none() && !r.enabled);
            }
        }
    }

    #[test]
    fn a_chat_that_joins_later_is_on_the_model_of_the_last_one_of_its_ai() {
        let mut r = team(|v| {
            v["workers"] = json!([on("Claude", "claude-haiku-5-5", None), on("Claude", "claude-sonnet-5-5", Some("low")), chosen("Codex")]);
            v["limits"]["extra"] = json!(3);
        });
        let lead = of(&r, Part::Lead);
        r.open_chats(&lead, &json!([{"provider": "Claude", "role": "Tests"}, {"provider": "Codex", "role": "Docs"}])).unwrap();
        let new: Vec<_> = r.run.as_ref().unwrap().slots.iter().filter(|s| s.by_lead).collect();
        assert_eq!(new[0].flags(), ["--model", "claude-sonnet-5-5", "--effort", "low"]);
        assert!(new[1].flags().is_empty(), "as the person set it in Codex");
    }

    #[test]
    fn resume_takes_another_choice_for_a_place_of_the_same_ai_or_nothing_at_all() {
        let mut r = team(chose);
        r.pause_run("person");
        let place = |r: &Room, part| r.run.as_ref().unwrap().slots.iter().find(|s| s.part == part).unwrap().slot.clone();
        let (lead, reviewer) = (place(&r, Part::Lead), place(&r, Part::Reviewer));
        let press = |r: &mut Room, slot: &str, c: Value| {
            let action = serde_json::from_value(json!({"op": "resumeRun", "chosen": {slot: c}})).unwrap();
            r.control(action)
        };
        for (slot, bad) in [(&lead, on("Claude", "--yolo", None)), (&lead, on("Codex", "gpt-6-sol", None)), (&id(), chosen("Claude"))] {
            assert!(press(&mut r, slot, bad).is_err());
            assert!(!r.run.as_ref().unwrap().on);
        }
        // Only once its terminal is closed: an open one runs what it started with.
        assert!(press(&mut r, &lead, on("Claude", "claude-opus-5-6", None)).is_err());
        let slot = r.run.as_mut().unwrap().slots.iter_mut().find(|s| s.slot == lead).unwrap();
        (slot.chat, slot.pty, slot.state) = (None, None, SlotState::ToOpen);
        press(&mut r, &lead, on("Claude", "claude-opus-5-6", None)).unwrap();
        let run = r.run.as_ref().unwrap();
        let flags = |slot: &str| run.slots.iter().find(|s| s.slot == slot).unwrap().flags();
        assert!(run.on);
        assert_eq!(flags(&lead), ["--model", "claude-opus-5-6"], "the effort was chosen again too");
        assert_eq!(flags(&reviewer), ["-m", "gpt-6-luna"]);
    }

    #[test]
    fn a_model_or_an_effort_that_isnt_there_is_said_and_never_replaced() {
        let model = |id: &str, efforts: Option<&[&str]>, hidden| CatalogModel {
            id: id.into(),
            label: if id == "small" { "Small".into() } else { id.into() },
            efforts: efforts.map(|e| e.iter().map(|l| l.to_string()).collect()),
            default_effort: None,
            hidden,
            unlisted: false,
        };
        let all = |models| VendorCatalog { efforts: ["low", "high"].map(String::from).into(), models };
        let mut catalog = ModelCatalog {
            claude: all(vec![model("new", None, false), model("old", None, true)]),
            codex: all(vec![model("small", Some(&["low"]), false)]),
            codex_from_cli: true,
            file_from: "bundled",
            claude_effort: true,
            claude_effort_why: None,
        };
        let ask = |catalog: &ModelCatalog, one: Value| consent(|v| v["reviewer"] = one).available(catalog);
        for good in [chosen("Claude"), on("Claude", "new", Some("high")), on("Codex", "small", Some("low")), on("Codex", "small", None)] {
            assert_eq!(ask(&catalog, good), Ok(()));
        }
        for gone in [on("Claude", "old", None), on("Codex", "new", None)] {
            assert!(ask(&catalog, gone).unwrap_err().contains("isn’t available now"));
        }
        assert_eq!(ask(&catalog, on("Codex", "small", Some("high"))).unwrap_err(), "Small can’t run with high effort now. Choose another effort for the chat that reviews.");
        // A Claude Code from before `--effort`.
        catalog.claude_effort = false;
        assert!(ask(&catalog, on("Claude", "new", Some("high"))).is_err());
        assert_eq!(ask(&catalog, on("Claude", "new", None)), Ok(()));
    }
}
