use super::super::tests::fixture;
use super::*;
use serde_json::{json, Value};
use tempfile::TempDir;

pub(super) const WS: &str = "proj-1";
const OLD: i64 = 60_000;

/// As the person set it in that CLI.
pub(super) fn chosen(provider: &str) -> Value {
    json!({"provider": provider})
}
fn workers(claude: usize, codex: usize) -> Value {
    let all = |name, n| std::iter::repeat_n(chosen(name), n);
    all("Claude", claude).chain(all("Codex", codex)).collect()
}
pub(super) fn consent(change: impl FnOnce(&mut Value)) -> Consent {
    let mut v = json!({"goal": "Fix the footer", "lead": chosen("Claude"), "workers": workers(1, 1), "reviewer": null,
        "place": "copies", "limits": {"extra": 1, "wakes": 20, "hours": 4, "rounds": 2}, "checks": true});
    change(&mut v);
    serde_json::from_value(v).unwrap()
}
fn start(r: &mut Room, change: impl FnOnce(&mut Value)) {
    r.control(Action::StartRun { consent: consent(change) }).unwrap();
    r.expire(now());
}
fn resume(wakes: u8, hours: u8) -> Action {
    let more = (wakes + hours > 0).then_some(More { wakes, hours });
    Action::ResumeRun { more, trials: HashMap::new(), chosen: HashMap::new() }
}
fn run(r: &Room) -> &Run {
    r.run.as_ref().unwrap()
}
fn view(r: &Room) -> &View {
    r.run_view.as_ref().unwrap()
}
fn next(r: &Room) -> Option<(String, &'static str)> {
    view(r).todo.first().map(|t| (t.slot.clone(), t.act))
}
pub(super) fn slot(r: &Room, part: Part) -> Slot {
    run(r).slots.iter().find(|s| s.part == part).unwrap().clone()
}
pub(super) fn act(r: &mut Room, action: Action) -> Result<()> {
    let done = r.control(action);
    r.expire(now());
    done
}
fn say(r: &mut Room, slot: &str, state: SlotState, why: Option<&str>, pty: Option<&str>) -> Result<()> {
    act(r, Action::SlotState { slot: slot.into(), state, why: why.map(Into::into), pty: pty.map(Into::into), copy: None })
}
fn claim(slot: &str) -> Action {
    Action::ClaimSlot { slot: slot.into() }
}
/// The chat a window opened, as `Launch` puts it in the room.
fn chat(r: &mut Room, provider: &str, thread: Option<String>) -> String {
    let mut p = fixture().nodes.remove(0);
    p.id = id();
    p.pty = format!("pty-{}", p.id);
    p.provider = provider.into();
    p.ready = false;
    p.thread = thread.or_else(|| (provider == "Claude").then(id));
    let key = p.id.clone();
    r.nodes.push(p);
    key
}
fn open(r: &mut Room, key: &str) -> String {
    act(r, claim(key)).unwrap();
    let place = run(r).slots.iter().find(|s| s.slot == key).unwrap().clone();
    let chat = chat(r, &place.provider, place.conversation.clone());
    // A resumed Claude may go on under another id: known at its first call.
    let resumed = place.provider == "Claude" && place.conversation.is_some();
    let node = r.nodes.iter_mut().find(|p| p.id == chat).unwrap();
    node.pending_resume = resumed;
    node.resume_source = place.conversation.clone().filter(|_| resumed);
    let pty = node.pty.clone();
    say(r, key, SlotState::Opening, None, Some(&pty)).unwrap();
    act(r, Action::JoinRun { slot: key.into(), pty, copy: None }).unwrap();
    chat
}
fn message(r: &mut Room, key: &str) {
    act(r, claim(key)).unwrap();
    say(r, key, SlotState::On, None, None).unwrap();
}
/// Its first Connect call.
fn ready(r: &mut Room, chat: &str) {
    let p = r.peer(chat).unwrap().clone();
    if p.pending_resume {
        assert!(r.observe_claude(chat, p.account.as_deref(), p.thread.as_ref().unwrap()));
        r.expire(now());
    }
    let p = r.nodes.iter_mut().find(|p| p.id == chat).unwrap();
    p.ready = true;
    p.thread.get_or_insert_with(id);
    r.expire(now());
}
/// Does every step there is, as a good window with willing chats.
fn go(r: &mut Room) {
    for _ in 0..40 {
        let Some((key, what)) = next(r) else { return };
        if matches!(what, "open" | "reopen") {
            open(r, &key);
        } else {
            message(r, &key);
            let chat = run(r).slots.iter().find(|s| s.slot == key).unwrap().chat.clone().unwrap();
            ready(r, &chat);
        }
    }
    panic!("it never ends");
}
pub(super) fn team(change: impl FnOnce(&mut Value)) -> Room {
    let mut r = Room::default();
    start(&mut r, change);
    go(&mut r);
    r
}
pub(super) fn of(r: &Room, part: Part) -> String {
    slot(r, part).chat.unwrap()
}
pub(super) fn give(r: &mut Room, to: &str, text: &str) -> Result<String> {
    let lead = of(r, Part::Lead);
    r.assign(&lead, vec![to.into()], text).map(|t| t[0].0.clone())
}
fn item<'a>(r: &'a Room, key: &str) -> &'a Item {
    r.items.iter().find(|x| x.id == key).unwrap()
}
fn item_mut<'a>(r: &'a mut Room, key: &str) -> &'a mut Item {
    r.items.iter_mut().find(|x| x.id == key).unwrap()
}
/// The hand-over, as the transport does it.
pub(super) fn take(r: &mut Room, key: &str) {
    let to = item(r, key).to[0].clone();
    assert!(r.run_hands(item(r, key), &to), "held back");
    r.run_handed(key, None);
    let x = item_mut(r, key);
    x.received.push(to);
    Room::task_received(x);
    r.expire(now());
}
/// With nothing for Plyloft to look at first (`after.rs` has its own tests).
pub(super) fn done(r: &mut Room, key: &str, verdict: Option<&str>) -> Result<()> {
    let by = item(r, key).to[0].clone();
    if item(r, key).status == "received" {
        r.report_task(&by, key, "accepted", "On it", None)?;
    }
    r.report_task(&by, key, "completed", "Done", verdict)?;
    let _ = r.tell_lead(key);
    Ok(())
}
/// The orchestrator collects every note.
pub(super) fn read(r: &mut Room) {
    let lead = of(r, Part::Lead);
    let notes: Vec<String> = r.items.iter().filter(|x| x.kind == "note" && x.status == "sent" && x.to[0] == lead).map(|x| x.id.clone()).collect();
    for n in notes {
        item_mut(r, &n).close("read");
        r.run_read(&n);
    }
    r.expire(now());
}
fn beat(r: &mut Room, state: ChatState) {
    let ids: Vec<String> = r.nodes.iter().map(|p| p.id.clone()).collect();
    for id in ids {
        r.states.insert(id, (state, now()));
    }
}
fn why(r: &Room) -> Option<String> {
    assert_eq!(run(r).on, run(r).why.is_none());
    run(r).why.clone()
}
/// Its chat sits at the prompt over it, long enough for the next step.
fn sits(r: &mut Room, key: &str) {
    beat(r, ChatState::YourTurn);
    r.expire(now());
    if let Some(at) = r.run.as_mut().unwrap().moment.idle.get_mut(key) {
        *at -= 3 * 60_000;
    }
    r.expire(now());
}
fn given_up(r: &mut Room, chat: &str, key: &str) {
    sits(r, key);
    age(r, key);
    r.woke.clear();
    r.typed.clear();
    let seen = r.peer(chat).unwrap().clone();
    r.wake_for_tests(key, &seen).unwrap();
    sits(r, key);
    assert_eq!(item(r, key).status, "blocked");
    r.expire(now());
}
fn age(r: &mut Room, key: &str) {
    item_mut(r, key).created -= OLD;
}
fn looks(r: &Room) -> Vec<String> {
    view(r).look.iter().map(|l| l.what.clone()).collect()
}

/// A run that is on over two chats of a test room, for the tests of others.
pub(in crate::connect) fn team_of(r: &mut Room, lead: &str, worker: &str) {
    let read = consent(|v| {
        v["workers"] = workers(0, 1);
        v["codexCommits"] = json!(true);
    });
    r.control(Action::StartRun { consent: read }).unwrap();
    for (part, chat) in [(Part::Lead, lead), (Part::Worker, worker)] {
        let pty = r.peer(chat).unwrap().pty.clone();
        let place = r.run.as_mut().unwrap().slots.iter_mut().find(|s| s.part == part).unwrap();
        (place.state, place.told, place.chat, place.pty) = (SlotState::On, true, Some(chat.into()), Some(pty));
    }
    r.expire(now());
}

#[test]
fn a_consent_past_its_limits_starts_nothing_and_a_good_one_turns_connect_on() {
    type Change = fn(&mut Value);
    let no: [Change; 12] = [
        |v| v["goal"] = json!(" "),
        |v| v["lead"] = chosen("Other"),
        |v| v["workers"] = workers(0, 0),
        |v| v["workers"] = workers(3, 3),
        |v| v["workers"] = workers(300, 0),
        |v| v["reviewer"] = chosen("Gemini"),
        |v| v["limits"]["extra"] = json!(7),
        |v| v["limits"]["wakes"] = json!(41),
        |v| v["limits"]["wakes"] = json!(3),
        |v| v["limits"]["hours"] = json!(13),
        |v| v["limits"]["rounds"] = json!(4),
        |v| v["trials"] = json!({"Claude": {"version": "1.0.0", "newer": false}}),
    ];
    for (n, change) in no.into_iter().enumerate() {
        let mut r = Room::default();
        assert!(r.control(Action::StartRun { consent: consent(change) }).is_err(), "{n}");
        assert!(r.run.is_none() && !r.enabled, "{n}");
    }
    let mut r = Room::default();
    start(&mut r, |_| ());
    assert!(r.enabled && run(&r).on);
    assert!(r.control(Action::StartRun { consent: consent(|_| ()) }).is_err(), "one at a time");
}

#[test]
fn the_window_does_one_step_at_a_time_and_nobody_else_can_take_it() {
    let mut r = Room::default();
    start(&mut r, |_| ());
    let (lead, what) = next(&r).unwrap();
    assert_eq!((lead.as_str(), what), (slot(&r, Part::Lead).slot.as_str(), "open"));
    let other = slot(&r, Part::Worker).slot;
    assert!(act(&mut r, claim(&other)).is_err(), "not its turn");
    act(&mut r, claim(&lead)).unwrap();
    assert!(next(&r).is_none());
    assert!(act(&mut r, claim(&lead)).is_err(), "granted once");
    // A trust question: named, and the others go on.
    say(&mut r, &lead, SlotState::Opening, None, Some("pty-1")).unwrap();
    assert!(say(&mut r, &lead, SlotState::Opening, None, Some("pty-2")).is_err(), "one terminal");
    assert!(say(&mut r, &lead, SlotState::Held, Some("anything"), None).is_err());
    say(&mut r, &lead, SlotState::Held, Some("trust"), None).unwrap();
    assert_eq!(next(&r).map(|n| n.1), Some("open"));
    go(&mut r);
    assert_eq!(slot(&r, Part::Lead).state, SlotState::Held);
    let late = chat(&mut r, "Claude", None);
    r.nodes.iter_mut().find(|p| p.id == late).unwrap().pty = "pty-1".into();
    act(&mut r, Action::JoinRun { slot: lead.clone(), pty: "pty-1".into(), copy: None }).unwrap();
    assert_eq!(next(&r), Some((lead.clone(), "message")), "the orchestrator's message is the last");
    message(&mut r, &lead);
    ready(&mut r, &late);
    assert!(r.peer(&late).unwrap().orchestrator && next(&r).is_none());
    assert_eq!(r.task_routes().len(), 2);
    assert_eq!(run(&r).used.wakes, 3, "each message is one");
}

#[test]
fn a_step_that_did_nothing_costs_nothing_and_an_old_one_is_given_back() {
    let mut r = Room::default();
    start(&mut r, |_| ());
    let back = |r: &mut Room, key: &str| {
        let at = Instant::now().checked_sub(Duration::from_secs(121)).expect("up for two minutes");
        r.run.as_mut().unwrap().moment.claims.insert(key.into(), at);
        r.expire(now());
    };
    let lead = next(&r).unwrap().0;
    act(&mut r, claim(&lead)).unwrap();
    back(&mut r, &lead);
    assert_eq!(next(&r), Some((lead.clone(), "open")), "a window that was loaded again");
    // Its terminal is there: it is found, not opened twice.
    act(&mut r, claim(&lead)).unwrap();
    let there = chat(&mut r, "Claude", None);
    let pty = r.peer(&there).unwrap().pty.clone();
    say(&mut r, &lead, SlotState::Opening, None, Some(&pty)).unwrap();
    back(&mut r, &lead);
    assert_eq!(slot(&r, Part::Lead).chat, Some(there));
    let (worker, _) = next(&r).unwrap();
    let chat = open(&mut r, &worker);
    act(&mut r, claim(&worker)).unwrap();
    assert_eq!(run(&r).used.wakes, 1);
    say(&mut r, &worker, SlotState::ToMessage, None, None).unwrap();
    assert_eq!(run(&r).used.wakes, 0, "nothing was typed");
    // Seen busy before anything was claimed: it doesn't hold the others.
    say(&mut r, &worker, SlotState::Held, Some("busy"), None).unwrap();
    assert!(next(&r).is_some_and(|n| n.0 != worker));
    say(&mut r, &worker, SlotState::ToMessage, None, None).unwrap();
    act(&mut r, claim(&worker)).unwrap();
    back(&mut r, &worker);
    let place = |r: &Room| run(r).slots.iter().find(|s| s.slot == worker).unwrap().clone();
    assert_eq!((place(&r).state, place(&r).why.as_deref()), (SlotState::Held, Some("noAnswer")), "never typed again by itself");
    ready(&mut r, &chat);
    assert_eq!(place(&r).state, SlotState::On, "it answered after all");
}

#[test]
fn a_terminal_that_goes_before_it_joined_leaves_a_place_to_try_again() {
    for part in [Part::Lead, Part::Worker] {
        let mut r = Room::default();
        start(&mut r, |_| ());
        if part == Part::Worker {
            let lead = next(&r).unwrap().0;
            open(&mut r, &lead);
        }
        let (key, _) = next(&r).unwrap();
        act(&mut r, claim(&key)).unwrap();
        let there = chat(&mut r, "Claude", None);
        let pty = r.peer(&there).unwrap().pty.clone();
        say(&mut r, &key, SlotState::Opening, None, Some(&pty)).unwrap();
        r.forget_chat(&pty);
        r.expire(now());
        let place = run(&r).slots.iter().find(|s| s.slot == key).unwrap().clone();
        let left = if part == Part::Lead { (SlotState::Held, Some("failed")) } else { (SlotState::Gone, Some("closed")) };
        assert_eq!((place.state, place.why.as_deref()), left);
        assert!(run(&r).on);
        say(&mut r, &key, SlotState::ToOpen, None, None).unwrap();
        assert_eq!(next(&r), Some((key, "open")));
    }
}

#[test]
fn two_codex_in_one_folder_open_one_after_the_other() {
    let mut r = Room::default();
    start(&mut r, |v| {
        v["lead"] = chosen("Codex");
        v["workers"] = workers(0, 2);
        v["place"] = json!("project");
    });
    let lead = slot(&r, Part::Lead).slot;
    let (first, _) = next(&r).unwrap();
    assert_ne!(first, lead, "it opens last");
    let one = open(&mut r, &first);
    message(&mut r, &first);
    assert!(next(&r).is_none(), "until the first is told apart");
    ready(&mut r, &one);
    let (second, _) = next(&r).unwrap();
    assert!(second != first && second != lead);
    let two = open(&mut r, &second);
    message(&mut r, &second);
    assert!(next(&r).is_none());
    ready(&mut r, &two);
    assert_eq!(next(&r), Some((lead, "open")));
    // In copies nobody waits.
    let mut r = Room::default();
    start(&mut r, |v| v["lead"] = chosen("Codex"));
    assert_eq!(next(&r).unwrap().0, slot(&r, Part::Lead).slot);
}

#[test]
fn every_task_costs_one_and_the_run_pauses_when_none_is_left() {
    let mut r = team(|v| v["limits"]["wakes"] = json!(5));
    let worker = of(&r, Part::Worker);
    assert_eq!(run(&r).wakes_left(), 2);
    let one = give(&mut r, &worker, "One").unwrap();
    let two = give(&mut r, &worker, "Two").unwrap();
    assert!(give(&mut r, &worker, "Three").is_err());
    r.expire(now());
    assert!(run(&r).on, "what was paid for still goes on");
    for key in [&one, &two] {
        take(&mut r, key);
        done(&mut r, key, None).unwrap();
    }
    r.expire(now());
    assert!(run(&r).on);
    read(&mut r);
    assert_eq!(why(&r).as_deref(), Some("used"));
    assert!(view(&r).spent);
    assert!(act(&mut r, resume(0, 0)).is_err());
    assert!(act(&mut r, resume(36, 0)).is_err(), "40 in all");
    assert_eq!(run(&r).limits.wakes, 5);
    act(&mut r, resume(35, 8)).unwrap();
    assert!(run(&r).on && run(&r).limits.wakes == 40 && run(&r).limits.hours == 12);
}

#[test]
fn the_same_text_goes_to_the_same_chat_twice_at_most() {
    let mut r = team(|_| ());
    let worker = of(&r, Part::Worker);
    for _ in 0..2 {
        let key = give(&mut r, &worker, "Again").unwrap();
        take(&mut r, &key);
        done(&mut r, &key, None).unwrap();
    }
    let used = run(&r).used.wakes;
    assert!(give(&mut r, &worker, "Again").is_err());
    assert_eq!(run(&r).used.wakes, used);
}

#[test]
fn nothing_of_a_run_expires_by_the_clock() {
    let mut r = team(|_| ());
    let worker = of(&r, Part::Worker);
    let waits = give(&mut r, &worker, "Waits").unwrap();
    let key = give(&mut r, &worker, "Later").unwrap();
    take(&mut r, &waits);
    item_mut(&mut r, &waits).deadline = 1;
    item_mut(&mut r, &key).deadline = 1;
    r.expire(now());
    assert!(r.items.iter().filter(|x| x.kind == "task").all(Item::open));
    done(&mut r, &waits, None).unwrap();
    let note = r.items.iter().find(|x| x.kind == "note").unwrap().id.clone();
    item_mut(&mut r, &note).deadline = 1;
    r.expire(now());
    assert_eq!(item(&r, &note).status, "sent");
    // Without the run its tasks close and its notes end like any other.
    act(&mut r, Action::EndRun).unwrap();
    assert!(r.run_view.is_none() && !r.items.iter().any(|x| x.kind == "task" && x.open()));
    assert!(item(&r, &note).deadline > now());
}

#[test]
fn whatever_stops_it_only_the_person_goes_on() {
    type Case = (&'static str, fn(&mut Room));
    let cases: [Case; 6] = [
        ("person", |r| act(r, Action::PauseRun).unwrap()),
        ("time", |r| {
            let run = r.run.as_mut().unwrap();
            run.moment.since = run.moment.since.map(|(t, at)| (t - 4 * HOUR, at));
        }),
        ("usageLimit", |r| {
            let states = r.nodes.iter().map(|p| (p.id.clone(), ChatState::UsageLimit)).collect();
            act(r, Action::States { states, drafts: HashSet::new() }).unwrap();
        }),
        ("failures", |r| {
            let chats: Vec<String> = run(r).slots[1..].iter().map(|s| s.chat.clone().unwrap()).collect();
            for (n, to) in [&chats[1], &chats[1], &chats[1]].into_iter().enumerate() {
                let key = give(r, to, &format!("{n}")).unwrap();
                take(r, &key);
                r.report_task(to, &key, "declined", "No", None).unwrap();
            }
        }),
        ("pausedAll", |r| act(r, Action::Pause { id: "*".into(), paused: true }).unwrap()),
        ("lead", |r| {
            let pty = r.peer(&of(r, Part::Lead)).unwrap().pty.clone();
            r.forget_chat(&pty);
        }),
    ];
    for (reason, stop) in cases {
        let mut r = team(|_| ());
        let worker = of(&r, Part::Worker);
        let key = give(&mut r, &worker, "Fix it").unwrap();
        let turn = run(&r).moment.turn;
        stop(&mut r);
        r.expire(now());
        assert_eq!(why(&r).as_deref(), Some(reason));
        assert_ne!(run(&r).moment.turn, turn, "{reason}");
        beat(&mut r, ChatState::YourTurn);
        assert!(next(&r).is_none(), "{reason}");
        if reason != "lead" {
            age(&mut r, &key);
            assert!(r.wake_next_for_tests().is_empty(), "{reason}");
            assert!(give(&mut r, &worker, "More").is_err(), "{reason}");
            assert!(item(&r, &key).open(), "{reason}: kept");
            assert!(!r.run_hands(item(&r, &key), &worker), "{reason}");
        }
        act(&mut r, resume(0, 1)).unwrap();
        assert!(run(&r).on && !r.paused, "{reason}");
        assert_eq!(next(&r).map(|n| n.1), Some(if reason == "lead" { "reopen" } else { "resume" }), "{reason}");
        if reason == "lead" {
            go(&mut r);
            r.expire(now());
            assert!(item(&r, &key).open() && item(&r, &key).resumed, "taken up again");
            assert_eq!(r.items.iter().filter(|x| x.id == key).count(), 1);
        }
    }
}

#[test]
fn one_question_holds_only_the_chat_that_asks_it() {
    let mut r = team(|_| ());
    let chats: Vec<String> = run(&r).slots[1..].iter().map(|s| s.chat.clone().unwrap()).collect();
    for c in &chats {
        let key = give(&mut r, c, "Fix it").unwrap();
        age(&mut r, &key);
    }
    r.typed.clear();
    beat(&mut r, ChatState::YourTurn);
    assert_eq!(r.wake_next_for_tests().len(), 2);
    r.states.insert(chats[0].clone(), (ChatState::AsksPerson, now()));
    assert_eq!(r.wake_next_for_tests(), [chats[1].clone()]);
    // The orchestrator's own question holds nobody else either.
    let lead = of(&r, Part::Lead);
    r.states.insert(lead, (ChatState::AsksPerson, now()));
    assert_eq!(r.wake_next_for_tests(), [chats[1].clone()]);
}

#[test]
fn a_version_not_measured_is_woken_only_with_the_consent_that_names_it() {
    for (trials, woken) in [
        (json!({}), false),
        (json!({"Claude": {"version": "2.1.400", "newer": false}}), true),
        (json!({"Claude": {"version": "2.1.399", "newer": false}}), false),
        (json!({"Claude": {"version": "2.1.399", "newer": true}}), true),
        (json!({"Claude": {"version": "2.1.401", "newer": true}}), false),
        (json!({"Codex": {"version": null, "newer": true}}), false),
    ] {
        let mut r = team(|v| {
            v["workers"] = workers(1, 0);
            v["trials"] = trials.clone();
        });
        let worker = of(&r, Part::Worker);
        let p = r.nodes.iter_mut().find(|p| p.id == worker).unwrap();
        (p.trial, p.version) = (true, Some("2.1.400".into()));
        let key = give(&mut r, &worker, "Fix it").unwrap();
        age(&mut r, &key);
        beat(&mut r, ChatState::YourTurn);
        assert_eq!(r.wake_next_for_tests().len(), usize::from(woken), "{trials}");
        assert_eq!(r.may_try("Claude", "2.1.400"), woken);
        act(&mut r, Action::PauseRun).unwrap();
        assert!(!r.may_try("Claude", "2.1.400"));
        let trials = [("Claude".to_owned(), Trial { version: Some("2.1.400".into()), newer: false })].into();
        act(&mut r, Action::ResumeRun { more: None, trials, chosen: HashMap::new() }).unwrap();
        assert!(r.may_try("Claude", "2.1.400"), "ticked at Resume");
    }
}

#[test]
fn a_task_nobody_answers_is_woken_once_more_and_then_given_up() {
    let mut r = team(|_| ());
    let worker = of(&r, Part::Worker);
    let key = give(&mut r, &worker, "Fix it").unwrap();
    take(&mut r, &key);
    let used = run(&r).used.wakes;
    let idle = |r: &mut Room| {
        beat(r, ChatState::YourTurn);
        r.expire(now());
        if let Some(at) = r.run.as_mut().unwrap().moment.idle.get_mut(&key) {
            *at -= 3 * 60_000;
        }
        r.expire(now());
    };
    beat(&mut r, ChatState::Working);
    r.expire(now());
    assert!(run(&r).moment.idle.is_empty(), "it is at work");
    idle(&mut r);
    age(&mut r, &key);
    assert_eq!(run(&r).used.wakes, used + 1);
    r.typed.clear();
    assert_eq!(r.wake_next_for_tests(), [worker.clone()]);
    let seen = r.peer(&worker).unwrap().clone();
    r.wake_for_tests(&key, &seen).unwrap();
    r.woke.clear();
    r.typed.clear();
    beat(&mut r, ChatState::YourTurn);
    assert!(r.wake_next_for_tests().is_empty(), "once");
    idle(&mut r);
    assert_eq!(item(&r, &key).status, "blocked");
    r.expire(now());
    let lead = of(&r, Part::Lead);
    let note = r.items.iter().find(|x| x.report.as_ref().is_some_and(|t| t.task == key)).expect("the orchestrator is told");
    assert!(note.to[0] == lead && note.text.contains("didn't answer"));
    assert_eq!(run(&r).used.wakes, used + 1);
    assert_eq!(looks(&r), ["noAnswer"]);
}

#[test]
fn a_second_wake_that_cannot_be_typed_does_not_hide_the_task() {
    let mut r = team(|_| ());
    let worker = of(&r, Part::Worker);
    let key = give(&mut r, &worker, "Fix it").unwrap();
    take(&mut r, &key);
    let used = run(&r).used.wakes;
    for n in 0..2 {
        beat(&mut r, ChatState::YourTurn);
        r.expire(now());
        assert_eq!(r.second_wake_due(&key), n == 1);
        assert_eq!(item(&r, &key).status, "received");
        *r.run.as_mut().unwrap().moment.idle.get_mut(&key).expect("it is timed") -= (n + 1) * 3 * 60_000;
        r.expire(now());
    }
    // The window never found its prompt free.
    assert_eq!(item(&r, &key).status, "blocked");
    assert!(!r.second_wake_due(&key));
    assert_eq!((run(&r).used.wakes, looks(&r)), (used + 1, vec!["noAnswer".to_owned()]));
    let said = &item(&r, &key).progress.last().unwrap().text;
    assert!(said.contains("couldn't write to this chat") && !said.contains("woke this chat again"), "{said}");
    assert_eq!(run(&r).moment.failures, 0, "the chat didn't fail");
}

#[test]
fn a_task_is_not_given_up_while_the_persons_text_is_in_the_box() {
    let mut r = team(|_| ());
    let worker = of(&r, Part::Worker);
    let key = give(&mut r, &worker, "Fix it").unwrap();
    take(&mut r, &key);
    r.drafts = [worker.clone()].into();
    for _ in 0..4 {
        beat(&mut r, ChatState::YourTurn);
        r.expire(now());
        *r.run.as_mut().unwrap().moment.idle.get_mut(&key).expect("it is timed") -= 7 * 60_000;
        r.expire(now());
    }
    assert_eq!(item(&r, &key).status, "received");
    assert!(r.second_wake_due(&key), "it goes once the box is free");
    // Sent or cleared: from here the wake has its time again.
    r.drafts.clear();
    beat(&mut r, ChatState::YourTurn);
    r.expire(now());
    assert_eq!(item(&r, &key).status, "received");
    assert!(looks(&r).is_empty());
}

#[test]
fn with_no_turn_left_it_does_not_say_that_it_woke_the_chat_again() {
    let mut r = team(|_| ());
    let worker = of(&r, Part::Worker);
    let key = give(&mut r, &worker, "Fix it").unwrap();
    take(&mut r, &key);
    let run = r.run.as_mut().unwrap();
    run.used.wakes = run.limits.wakes;
    sits(&mut r, &key);
    let x = item(&r, &key);
    assert_eq!(x.status, "blocked");
    assert!(x.progress.last().unwrap().text.contains("no turn was left"));
}

#[test]
fn links_of_a_team_nobody_can_read_are_still_offered() {
    let newer = r#"{"version":2,"workspaces":{}}"#;
    for (file, kept) in [(Some(newer), true), (Some("{ not json"), true), (None, false)] {
        let dir = TempDir::new().unwrap();
        if let Some(file) = file {
            write(&dir, file);
        }
        // The second start finds the broken one set aside.
        for _ in 0..2 {
            let hub = hub(&dir);
            hub.apply(WS, Action::View, None).unwrap();
            within(&hub, |r| {
                assert_eq!(r.outlives_for_tests(steps::TOPIC), kept, "{file:?}");
                start(r, |_| ());
                r.end_run();
                assert!(!r.outlives_for_tests(steps::TOPIC), "this one ended here");
            });
            hub.5.close(&Default::default());
        }
    }
}

#[test]
fn a_covered_window_does_not_start_the_wait_again() {
    let mut r = team(|_| ());
    let worker = of(&r, Part::Worker);
    let key = give(&mut r, &worker, "Fix it").unwrap();
    take(&mut r, &key);
    beat(&mut r, ChatState::YourTurn);
    r.expire(now());
    let since = run(&r).moment.idle[&key];
    let ago = |r: &mut Room, ms: i64| r.states.values_mut().for_each(|(_, at)| *at = now() - ms);
    // Its slowed timers say nothing for half a minute.
    ago(&mut r, 30_000);
    r.expire(now());
    assert_eq!(run(&r).moment.idle.get(&key), Some(&since));
    r.stirred(&worker);
    assert!(run(&r).moment.idle.is_empty(), "somebody typed there, or it called");
    // Nothing is done on an old word.
    sits(&mut r, &key);
    assert!(r.second_wake_due(&key));
    r.second_wake_done(&key);
    beat(&mut r, ChatState::YourTurn);
    r.expire(now());
    *r.run.as_mut().unwrap().moment.idle.get_mut(&key).unwrap() -= 3 * 60_000;
    ago(&mut r, 30_000);
    r.expire(now());
    assert_eq!(item(&r, &key).status, "received");
    ago(&mut r, 4 * 60_000);
    r.expire(now());
    assert!(run(&r).moment.idle.is_empty(), "silent too long to know");
}

#[test]
fn finished_is_said_only_when_it_is() {
    let mut r = team(|_| ());
    let worker = of(&r, Part::Worker);
    let settle = |r: &mut Room| {
        beat(r, ChatState::YourTurn);
        r.expire(now());
        if let Some(at) = &mut r.run.as_mut().unwrap().moment.lead_free {
            *at -= 60_000;
        }
        r.expire(now());
        view(r).ready
    };
    assert!(!settle(&mut r), "no task was ever given");
    let key = give(&mut r, &worker, "Fix it").unwrap();
    assert!(!settle(&mut r), "one is open");
    take(&mut r, &key);
    done(&mut r, &key, None).unwrap();
    assert!(!settle(&mut r), "its report wasn't read");
    read(&mut r);
    assert!(settle(&mut r));
    assert!(looks(&r).is_empty());
    // A place that waits for the person isn't finished.
    let mut held = r.clone();
    held.run.as_mut().unwrap().slots.last_mut().unwrap().state = SlotState::Held;
    assert!(!settle(&mut held));
    beat(&mut r, ChatState::Working);
    r.expire(now());
    assert!(!view(&r).ready, "the orchestrator goes on");
    let key = give(&mut r, &worker, "More").unwrap();
    take(&mut r, &key);
    r.report_task(&worker, &key, "blocked", "Can't", None).unwrap();
    read(&mut r);
    assert!(settle(&mut r));
    assert_eq!(looks(&r), ["blocked"]);
}

#[test]
fn a_chat_that_ends_in_the_middle_is_said_and_doesnt_stop_the_others() {
    let mut r = team(|_| ());
    let worker = of(&r, Part::Worker);
    let key = give(&mut r, &worker, "Fix it").unwrap();
    take(&mut r, &key);
    r.set_aside(&worker);
    r.expire(now());
    let place = slot(&r, Part::Worker);
    assert_eq!((place.state, place.why.as_deref()), (SlotState::Gone, Some("ended")));
    assert!(run(&r).on && place.conversation.is_some());
    assert_eq!(looks(&r), ["chatEnded"]);
    let lead = of(&r, Part::Lead);
    assert!(r.items.iter().any(|x| x.kind == "note" && x.origin == "plyloft" && x.to[0] == lead));
    // Resume opens the same conversation and gives the same task back, once.
    act(&mut r, Action::PauseRun).unwrap();
    let used = run(&r).used.wakes;
    act(&mut r, resume(0, 0)).unwrap();
    go(&mut r);
    r.expire(now());
    let back: Vec<_> = r.items.iter().filter(|x| x.id == key).collect();
    assert!(back.len() == 1 && back[0].open() && back[0].resumed);
    assert_eq!(run(&r).used.wakes, used + 2, "two messages, not the task");
    assert!(looks(&r).is_empty());
    // One the person closes stays closed, until they ask for it.
    let pty = r.peer(&of(&r, Part::Worker)).unwrap().pty.clone();
    r.forget_chat(&pty);
    r.expire(now());
    act(&mut r, Action::PauseRun).unwrap();
    act(&mut r, resume(0, 0)).unwrap();
    let place = slot(&r, Part::Worker);
    assert_eq!(place.why.as_deref(), Some("closed"));
    say(&mut r, &place.slot, SlotState::ToOpen, None, None).unwrap();
    assert_eq!(slot(&r, Part::Worker).state, SlotState::ToOpen);
}

#[test]
fn a_fix_and_a_review_cost_one_each_and_nothing_else_reaches_the_chat_meanwhile() {
    let mut r = team(|v| v["reviewer"] = chosen("Codex"));
    let (worker, reviewer) = (of(&r, Part::Worker), of(&r, Part::Reviewer));
    assert_eq!(r.reviewer(), Some(reviewer.clone()));
    assert!(give(&mut r, &reviewer, "Do it").is_err(), "it only reviews");
    let key = give(&mut r, &worker, "Fix it").unwrap();
    let later = give(&mut r, &worker, "Later").unwrap();
    take(&mut r, &key);
    let hands = |r: &Room, key: &str| r.run_hands(item(r, key), &worker);
    assert!(!hands(&r, &later));
    let used = run(&r).used.wakes;
    let review = r.queue_review(&key, "Read abc..def").unwrap();
    assert_eq!((run(&r).used.wakes, r.after_of(&review).unwrap().stage), (used + 1, Stage::Reviewing));
    take(&mut r, &review);
    r.report_task(&reviewer, &review, "accepted", "On it", None).unwrap();
    for bad in [None, Some("merge")] {
        assert!(r.report_task(&reviewer, &review, "completed", "Fine", bad).is_err(), "it needs a verdict");
    }
    for round in 1..=2 {
        let fix = r.queue_fix(&key, &format!("Findings {round}")).unwrap();
        assert!(hands(&r, &fix) && !hands(&r, &later));
        assert_eq!(r.after_of(&key).unwrap().round, round);
        item_mut(&mut r, &fix).close("completed");
    }
    assert!(r.queue_fix(&key, "Findings 3").is_err(), "two rounds");
    assert_eq!(run(&r).used.wakes, used + 3);
    r.tell_lead(&key).unwrap();
    r.tell_lead(&key).unwrap();
    assert_eq!(r.items.iter().filter(|x| x.report.is_some()).count(), 1);
    assert!(hands(&r, &later), "now the next one");
}

#[test]
fn a_verdict_is_kept_and_a_refused_review_says_it_wasnt_done() {
    for (verdict, look) in [(Some("approve"), None), (Some("changes"), Some("findings")), (None, Some("notReviewed"))] {
        let mut r = team(|v| v["reviewer"] = chosen("Codex"));
        let (worker, reviewer) = (of(&r, Part::Worker), of(&r, Part::Reviewer));
        let key = give(&mut r, &worker, "Fix it").unwrap();
        take(&mut r, &key);
        let review = r.queue_review(&key, "Read abc..def").unwrap();
        take(&mut r, &review);
        if verdict.is_some() {
            done(&mut r, &review, verdict).unwrap();
        } else {
            r.report_task(&reviewer, &review, "declined", "No", None).unwrap();
            let _ = r.tell_lead(&key);
        }
        r.expire(now());
        assert_eq!(looks(&r), look.into_iter().collect::<Vec<_>>());
        assert_eq!(r.after_of(&key).unwrap().stage, Stage::Done);
        assert_eq!(r.after_for_agent(&key).unwrap()["review"], json!(verdict.unwrap_or("notDone")));
    }
}

#[test]
fn the_orchestrator_opens_only_what_was_allowed() {
    let mut r = team(|v| v["workers"] = workers(1, 0));
    let (lead, worker) = (of(&r, Part::Lead), of(&r, Part::Worker));
    let ask = |provider: &str| json!([{"provider": provider, "role": "Tests"}]);
    assert!(r.open_chats(&worker, &ask("Claude")).is_err(), "not the orchestrator");
    assert!(r.open_chats(&lead, &ask("Codex")).is_err(), "not a kind the person chose");
    for bad in [json!([]), json!("Claude"), json!([{"provider": "Claude"}]), json!([{"provider": "Claude", "role": "a\nb"}])] {
        assert!(r.open_chats(&lead, &bad).is_err(), "{bad}");
    }
    r.open_chats(&lead, &ask("Claude")).unwrap();
    assert!(r.open_chats(&lead, &ask("Claude")).is_err(), "one more was allowed");
    r.expire(now());
    go(&mut r);
    let new = run(&r).slots.last().unwrap().clone();
    assert!(new.by_lead && new.state == SlotState::On);
    assert_eq!(r.peer(&new.chat.unwrap()).unwrap().role.as_deref(), Some("Tests"));
    assert_eq!(r.task_routes().len(), 2);
    // Twelve in all, whatever the numbers say.
    let mut r = team(|v| {
        v["workers"] = workers(5, 0);
        v["reviewer"] = chosen("Claude");
        v["limits"] = json!({"extra": 6, "wakes": 40, "hours": 1, "rounds": 1});
    });
    let lead = of(&r, Part::Lead);
    let six: Vec<Value> = (0..6).map(|n| json!({"provider": "Claude", "role": format!("{n}")})).collect();
    assert!(r.open_chats(&lead, &json!(six)).is_err());
    r.open_chats(&lead, &json!(six[..5])).unwrap();
}

#[test]
fn a_chat_of_a_run_never_listens_and_is_told_why() {
    let mut r = team(|_| ());
    let worker = of(&r, Part::Worker);
    assert_eq!(r.run_rest(&worker, Duration::ZERO), None);
    assert!(r.run_rest(&worker, WAIT).unwrap().contains("Finish your turn"));
    let key = give(&mut r, &worker, "Fix it").unwrap();
    take(&mut r, &key);
    assert!(r.run_rest(&worker, Duration::ZERO).unwrap().contains(&key));
    act(&mut r, Action::PauseRun).unwrap();
    assert!(r.run_rest(&worker, Duration::ZERO).unwrap().contains("paused"));
    assert_eq!(fixture().run_rest("a", WAIT), None);
}

fn hub(dir: &TempDir) -> Hub {
    let hub = Hub::default();
    hub.open_teams(dir.path());
    hub.apply(WS, Action::View, None).unwrap();
    hub
}
fn within<T>(hub: &Hub, change: impl FnOnce(&mut Room) -> T) -> T {
    change(hub.0.lock().get_mut(WS).unwrap())
}
/// One task reported and not read, one half way, then a quit.
fn at_work(dir: &TempDir) -> (Room, [String; 2]) {
    let hub = hub(dir);
    let keys = within(&hub, |r| {
        start(r, |_| ());
        go(r);
        let worker = of(r, Part::Worker);
        let one = give(r, &worker, "Reported").unwrap();
        take(r, &one);
        r.after_of(&one).unwrap().base = Some("a".repeat(40));
        done(r, &one, None).unwrap();
        let two = give(r, &worker, "Half way").unwrap();
        take(r, &two);
        r.changed();
        [one, two]
    });
    let last = within(&hub, |r| r.clone());
    hub.shutdown();
    (last, keys)
}

#[test]
fn after_a_quit_nothing_starts_and_one_press_goes_on_where_it_was() {
    let dir = TempDir::new().unwrap();
    let (old, [reported, half]) = at_work(&dir);
    assert!(old.items.iter().any(|x| x.kind == "note" && x.status == "sent"), "a report nobody read");
    let hub = hub(&dir);
    let seen = hub.apply(WS, Action::View, None).unwrap();
    assert!(!seen.enabled && view(&seen).state == "paused" && view(&seen).why.as_deref() == Some("quit") && view(&seen).todo.is_empty());
    assert_eq!(view(&seen).used.wakes, run(&old).used.wakes);
    // Whatever version the window has.
    hub.apply(WS, resume(0, 0), None).unwrap();
    within(&hub, |r| {
        r.expire(now());
        assert_eq!(next(r).map(|n| n.1), Some("reopen"));
        go(r);
        r.expire(now());
        for part in [Part::Lead, Part::Worker] {
            assert_eq!(slot(r, part).conversation, slot(&old, part).conversation);
        }
        let back: Vec<_> = r.items.iter().filter(|x| x.kind == "task").collect();
        assert!(back.len() == 1 && back[0].id == half && back[0].resumed);
        // Made again, once, for the orchestrator to read.
        let notes = |r: &Room| r.items.iter().filter(|x| x.report.as_ref().is_some_and(|t| t.task == reported)).count();
        assert_eq!(notes(r), 1);
        r.expire(now());
        assert_eq!(notes(r), 1);
        assert_eq!(r.after_of(&reported).unwrap().base, Some("a".repeat(40)));
        assert!(r.after_of(&half).unwrap().resumed);
        assert_eq!(run(r).used.wakes, run(&old).used.wakes + 3, "the messages, not the tasks");
    });
    hub.shutdown();
}

/// The Codex of a team on a menu of its own: it is in the team, and no call
/// of its has said which conversation it is in. Its place, and its task.
fn unheard(r: &mut Room) -> (String, String) {
    start(r, |_| ());
    for _ in 0..20 {
        let Some((key, what)) = next(r) else { break };
        let place = run(r).slots.iter().find(|s| s.slot == key).unwrap().clone();
        if matches!(what, "open" | "reopen") {
            open(r, &key);
        } else if place.provider == "Codex" {
            act(r, claim(&key)).unwrap();
            say(r, &key, SlotState::Held, Some("question"), None).unwrap();
        } else {
            message(r, &key);
            ready(r, &place.chat.unwrap());
        }
    }
    let place = run(r).slots.iter().find(|s| s.provider == "Codex").unwrap().clone();
    assert!(place.state == SlotState::Held && place.conversation.is_none());
    let key = give(r, &place.chat.unwrap(), "Colours").unwrap();
    r.changed();
    (place.slot, key)
}

#[test]
fn the_page_is_kept_awake_only_while_something_goes_on() {
    let dir = TempDir::new().unwrap();
    let hub = hub(&dir);
    assert!(!hub.goes_on());
    within(&hub, |r| {
        start(r, |_| ());
        go(r);
    });
    assert!(hub.goes_on());
    hub.apply(WS, Action::PauseRun, None).unwrap();
    assert!(!hub.goes_on(), "paused");
    hub.apply(WS, resume(0, 0), None).unwrap();
    assert!(hub.goes_on());
    // Ready for the person: once the window had the time to say it.
    within(&hub, |r| {
        r.run.as_mut().unwrap().given = 1;
        r.run.as_mut().unwrap().slots.iter_mut().for_each(|s| s.state = SlotState::On);
        beat(r, ChatState::YourTurn);
        r.expire(now());
        *r.run.as_mut().unwrap().moment.lead_free.as_mut().unwrap() -= 61_000;
        r.expire(now());
        assert!(view(r).ready);
    });
    assert!(hub.goes_on(), "just now");
    let ago = |s: u64| Instant::now().checked_sub(Duration::from_secs(s)).expect("up for a minute");
    within(&hub, |r| r.run.as_mut().unwrap().moment.ready = Some(ago(60)));
    assert!(!hub.goes_on(), "ready");
    // The page sleeps now, so nobody speaks of its chats any more.
    within(&hub, |r| {
        r.states.values_mut().for_each(|(_, at)| *at -= 300_000);
        r.expire(now());
        assert!(view(r).ready, "said, and still true");
    });
    assert!(!hub.goes_on());
    within(&hub, |r| {
        beat(r, ChatState::Working);
        r.expire(now());
    });
    assert!(hub.goes_on(), "it works again");
    hub.apply(WS, Action::EndRun, None).unwrap();
    assert!(!hub.goes_on(), "ended");
}

#[test]
fn a_computer_that_slept_keeps_the_page_awake_until_it_said_ready() {
    for left in [ChatState::YourTurn, ChatState::Background] {
        let dir = TempDir::new().unwrap();
        let hub = hub(&dir);
        within(&hub, |r| {
            *r = team(|_| ());
            r.run.as_mut().unwrap().given = 1;
            beat(r, left);
            r.expire(now());
            // Twenty minutes go by at once.
            r.states.values_mut().for_each(|(_, at)| *at -= 20 * 60_000);
            *r.run.as_mut().unwrap().moment.lead_free.as_mut().unwrap() -= if left == ChatState::Background { 3 * 60_000 } else { 20 * 60_000 };
        });
        assert!(hub.goes_on(), "{left:?}: nobody said it yet");
        within(&hub, |r| r.expire(now()));
        assert!(hub.goes_on(), "{left:?}");
        within(&hub, |r| assert_eq!(view(r).ready, left == ChatState::YourTurn, "what it left on may still run"));
    }
}

#[test]
fn an_allowed_wake_or_a_line_of_cards_alone_keeps_the_page_awake() {
    let team = || {
        let mut r = fixture();
        r.control(Action::Orchestrate { id: "a".into(), topic: "Team".into(), links: vec![Member { id: "b".into(), tasks: true }] }).unwrap();
        r
    };
    let dir = TempDir::new().unwrap();
    let hub = hub(&dir);
    let on = |r: &Room| {
        hub.0.lock().insert(WS.into(), r.clone());
        hub.goes_on()
    };
    let mut r = team();
    assert!(!on(&r), "links alone");
    r.allow_waking("a", 3, 1).unwrap();
    assert!(on(&r));
    r.stop_waking("*", "person");
    assert!(!on(&r));

    let mut r = team();
    r.propose_cards("a", &json!([{"title": "One", "text": "Do it"}])).unwrap();
    r.proposals[0].cards[0].created = true;
    let consent = json!({"proposal": r.proposals[0].id, "ids": [r.proposals[0].cards[0].id], "atOnce": 1, "afterMerge": false, "hours": 1});
    r.control(Action::StartCards { consent: serde_json::from_value(consent).unwrap() }).unwrap();
    assert!(on(&r));
    let mut over = r.clone();
    over.card_run.as_mut().unwrap().cards[0].step = cards::CardStep::Ready;
    assert!(!on(&over), "each is ready or merged");
    r.control(Action::PauseCards { why: "person".into() }).unwrap();
    assert!(!on(&r));
}

/// The window listens for this name, and only `lib.rs` starts it.
#[test]
fn the_tick_is_started_at_launch_under_the_name_the_window_knows() {
    let setup = include_str!("../../lib.rs").replace(char::is_whitespace, "");
    assert!(setup.contains(".connect.keep_page_awake(app.handle().clone());"));
    let window = include_str!("../../../../src/lib/connectTick.ts");
    assert!(window.contains(&format!("export const TICK = \"{}\";", super::super::tick::TICK)));
}

#[test]
fn the_links_of_an_ended_team_are_not_offered_after_a_quit() {
    let mut r = team(|_| ());
    for (n, p) in r.nodes.iter_mut().enumerate() {
        (p.pending_resume, p.thread) = (false, Some(format!("00000000-0000-4000-8000-{n:012}")));
    }
    let kept = r.team_now().expect("a quit alone keeps them");
    // As after a quit: the chats are closed, the links are on file.
    (r.saved, r.edges) = (Some(kept), vec![]);
    r.settle_team();
    assert!(r.team.is_some());
    r.end_run();
    r.settle_team();
    assert!(r.team.is_none() && r.team_now().is_none());
}

#[test]
fn a_task_of_a_chat_that_never_answered_is_there_after_a_quit() {
    let dir = TempDir::new().unwrap();
    let first = hub(&dir);
    let (place, key) = within(&first, unheard);
    first.shutdown();
    let hub = hub(&dir);
    let before = |r: &mut Room| {
        r.settle_work();
        serde_json::to_value(&r.before).unwrap()
    };
    hub.apply(WS, resume(0, 0), None).unwrap();
    within(&hub, |r| {
        r.expire(now());
        let kept = before(r);
        assert_eq!((&kept[0]["id"], &kept[0]["slot"], &kept[0]["needs"]), (&json!(key), &json!(place), &json!("chats")));
        // The person goes on without it: said to them and to the orchestrator.
        let mut without = r.clone();
        say(&mut without, &place, SlotState::Gone, Some("skipped"), None).unwrap();
        go(&mut without);
        assert!(looks(&without).contains(&"chatEnded".to_string()), "{:?}", looks(&without));
        let kept = before(&mut without);
        assert_eq!((&kept[0]["id"], &kept[0]["slot"]), (&json!(key), &Value::Null));
        // Its new chat ends before the task is given to it: said too.
        let mut ended = r.clone();
        let chat = loop {
            let (key, what) = next(&ended).unwrap();
            if key == place {
                break open(&mut ended, &key);
            }
            if matches!(what, "open" | "reopen") {
                open(&mut ended, &key);
            } else {
                message(&mut ended, &key);
            }
        };
        ended.remove(&chat);
        ended.expire(now());
        assert!(looks(&ended).contains(&"chatEnded".to_string()), "{:?}", looks(&ended));
        // Open again by its own row, not by a Resume: nothing is left to say.
        say(&mut ended, &place, SlotState::ToOpen, None, None).unwrap();
        go(&mut ended);
        ended.expire(now());
        assert!(item(&ended, &key).open() && !looks(&ended).contains(&"chatEnded".to_string()));
        // Handed over once, it is that conversation's and nobody else's.
        let mut taken = r.clone();
        taken.kept[0].received_at = Some(1);
        go(&mut taken);
        assert!(taken.items.iter().all(|x| x.id != key));

        go(r);
        r.expire(now());
        let chat = run(r).slots.iter().find(|s| s.slot == place).unwrap().chat.clone().unwrap();
        let back = item(r, &key);
        assert!(back.to == [chat] && back.status == "sent" && back.resumed);
        assert!(r.kept.is_empty());
        take(r, &key);
        assert_eq!(item(r, &key).status, "received");
    });
    hub.shutdown();
}

#[test]
fn a_task_of_a_chat_that_never_answered_follows_its_place_when_it_opens_again() {
    let mut r = Room::default();
    let (place, key) = unheard(&mut r);
    act(&mut r, Action::BringBack { slot: place.clone() }).unwrap();
    go(&mut r);
    r.expire(now());
    let chat = run(&r).slots.iter().find(|s| s.slot == place).unwrap().chat.clone().unwrap();
    assert!(item(&r, &key).to == [chat] && item(&r, &key).status == "sent");
}

fn write(dir: &TempDir, text: &str) {
    std::fs::write(dir.path().join(store::FILE), text).unwrap();
}
fn saved(dir: &TempDir) -> String {
    std::fs::read_to_string(dir.path().join(store::FILE)).unwrap_or_default()
}
const FIRST: &str = r#"{"version":1,"workspaces":{"proj-1":{"savedAt":SAVED,"team":{
  "id":"0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b11","goal":"Fix the footer","startedAt":1,"why":null,
  "limits":{"extra":2,"wakes":20,"hours":4,"rounds":2},"used":{"extra":0,"wakes":6,"ms":60000},"place":"copies","checks":true,
  "trials":{"Claude":{"version":"2.1.400","newer":true}},
  "chats":[{"slot":"0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b12","provider":"Claude","part":"lead","role":null,"byLead":false,"copyId":null,"conversation":"0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b13","told":true,"closed":false},
           {"slot":"0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b14","provider":"Codex","part":"worker"}],
  "after":[{"task":"0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b15","slot":"0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b14","round":1,"stage":"fixing","base":"abc","told":false}],
  "look":[{"what":"blocked","task":null,"slot":null}],"given":3},
 "cards":{"proposal":"0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b16","cards":[{"id":"0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b17","step":"working"},{"id":"0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b18"}],
  "atOnce":2,"afterMerge":false,"hours":4}}}}"#;

#[test]
fn a_runs_file_from_1_191_0_still_opens() {
    let dir = TempDir::new().unwrap();
    write(&dir, &FIRST.replace("SAVED", &now().to_string()));
    let hub = hub(&dir);
    let seen = hub.apply(WS, Action::View, None).unwrap();
    let run = run(&seen);
    assert_eq!((run.goal.as_str(), run.why.as_deref(), run.slots.len(), run.used.wakes), ("Fix the footer", Some("quit"), 2, 6));
    assert!(run.slots[0].told && !run.slots[1].told && run.trials["Claude"].newer);
    assert_eq!((run.after[0].stage, run.after[0].round), (Stage::Fixing, 1));
    let cards = serde_json::to_value(&seen.card_run).unwrap();
    assert_eq!((&cards["why"], &cards["cards"][0]["step"], &cards["cards"][1]["step"]), (&json!("quit"), &json!("needsYou"), &json!("waiting")));
    hub.shutdown();
}

/// Every chat at its prompt, long enough to say that the team is ready.
fn rests(r: &mut Room) {
    beat(r, ChatState::YourTurn);
    r.expire(now());
    if let Some(at) = &mut r.run.as_mut().unwrap().moment.lead_free {
        *at -= 61_000;
    }
    r.expire(now());
}
/// A team whose one task went well, was reviewed and was read.
fn finished(r: &mut Room) -> String {
    start(r, |v| v["reviewer"] = chosen("Codex"));
    go(r);
    let worker = of(r, Part::Worker);
    let key = give(r, &worker, "Fix it").unwrap();
    take(r, &key);
    done(r, &key, None).unwrap();
    let a = r.after_of(&key).unwrap();
    (a.stage, a.checks, a.review) = (Stage::Done, Some(Checks::Passed), Some(Verdict::Approve));
    read(r);
    rests(r);
    r.changed();
    key
}
/// Plyloft is closed and opened again.
fn reopened(dir: &TempDir, hub_: Hub) -> (Hub, Room) {
    hub_.shutdown();
    let hub = hub(dir);
    let seen = hub.apply(WS, Action::View, None).unwrap();
    (hub, seen)
}

#[test]
fn a_finished_team_is_still_finished_after_a_restart_and_nothing_of_it_starts() {
    let dir = TempDir::new().unwrap();
    let one = hub(&dir);
    let key = within(&one, finished);
    let before = within(&one, |r| view(r).clone());
    assert!(before.ready && before.look.is_empty());
    let (two, seen) = reopened(&dir, one);
    let after = view(&seen);
    assert_eq!((after.state, &after.why, after.ready), ("finished", &None, true));
    assert_eq!((&after.look, &after.after, after.used.wakes), (&before.look, &before.after, before.used.wakes));
    assert!(after.todo.is_empty() && after.blocks.is_empty() && after.until.is_none());
    // Its task keeps its words, and its chats can still be opened again.
    assert!(seen.before.iter().any(|k| k.id == key && k.state == "completed"));
    assert!(after.slots.iter().filter(|s| !s.closed).all(|s| s.conversation.is_some()));
    // No beat, page or window takes a step of it.
    assert!(!two.goes_on() && !two.going_on(WS));
    within(&two, |r| {
        for _ in 0..3 {
            rests(r);
            assert!(view(r).todo.is_empty() && r.nodes.is_empty() && run(r).used.wakes == before.used.wakes);
        }
        assert!(r.control(claim(&slot(r, Part::Lead).slot)).is_err());
    });
    // And once more.
    let (three, seen) = reopened(&dir, two);
    assert!(view(&seen).state == "finished" && view(&seen).ready);
    three.shutdown();
}

#[test]
fn what_was_left_to_look_at_is_still_there_after_a_restart() {
    let dir = TempDir::new().unwrap();
    let one = hub(&dir);
    within(&one, |r| {
        let key = finished(r);
        r.after_of(&key).unwrap().checks = Some(Checks::Failed);
        r.run.as_mut().unwrap().note("blocked", Some(key), None);
        rests(r);
        r.changed();
    });
    let before = within(&one, |r| view(r).clone());
    assert!(before.ready && before.look.len() == 2);
    let (two, seen) = reopened(&dir, one);
    assert_eq!((view(&seen).state, view(&seen).ready, &view(&seen).look), ("finished", true, &before.look));
    two.shutdown();
}

#[test]
fn a_finished_team_goes_on_only_with_the_persons_press_and_is_then_like_any_other() {
    let dir = TempDir::new().unwrap();
    let one = hub(&dir);
    within(&one, finished);
    let (two, _) = reopened(&dir, one);
    two.apply(WS, resume(0, 0), None).unwrap();
    within(&two, |r| {
        r.expire(now());
        assert_eq!(next(r).map(|n| n.1), Some("reopen"));
        assert!(view(r).state == "on" && !view(r).ready);
    });
    // Closed half way, it isn't the finished one of before.
    let (three, seen) = reopened(&dir, two);
    assert_eq!((view(&seen).state, view(&seen).why.as_deref(), view(&seen).ready), ("paused", Some("quit"), false));
    three.shutdown();
}

#[test]
fn a_team_that_wasnt_finished_is_paused_after_a_restart_as_before() {
    type Change = fn(&mut Room);
    let cases: [(&str, Change, &str); 6] = [
        ("who plans works", |r| beat(r, ChatState::Working), "quit"),
        ("a task is out", |r| { let w = of(r, Part::Worker); give(r, &w, "More").unwrap(); }, "quit"),
        ("a report nobody read", |r| r.run.as_mut().unwrap().after[0].told = false, "quit"),
        ("its checks ask the person", |r| r.run.as_mut().unwrap().after[0].stage = Stage::AsksChecks, "quit"),
        ("a place waits for the person", |r| r.run.as_mut().unwrap().slots[1].state = SlotState::Held, "quit"),
        ("the person stopped it", |r| r.pause_run("person"), "person"),
    ];
    for (name, change, why) in cases {
        let dir = TempDir::new().unwrap();
        let one = hub(&dir);
        within(&one, |r| {
            finished(r);
            change(r);
            r.expire(now());
            r.changed();
        });
        let (two, seen) = reopened(&dir, one);
        assert_eq!((view(&seen).state, view(&seen).why.as_deref(), view(&seen).ready), ("paused", Some(why), false), "{name}");
        two.shutdown();
    }
}

/// Cards on the way, each at `steps`.
fn with_cards(r: &mut Room, steps: &[cards::CardStep]) {
    let cards: Vec<_> = steps.iter().map(|step| cards::OneCard { id: id(), step: *step }).collect();
    r.card_run = Some(serde_json::from_value(json!({"proposal": id(), "cards": cards, "atOnce": 1, "afterMerge": false, "hours": 1})).unwrap());
    r.expire(now());
    r.changed();
}
fn cards_now(r: &Room) -> (Option<String>, Vec<cards::CardStep>) {
    let run = r.card_run.as_ref().unwrap();
    (run.why.clone(), run.cards.iter().map(|c| c.step).collect())
}

/// The team's tasks and the cards started from its proposal are apart: no card
/// is a task of it, and nothing of a card comes back to its chats.
#[test]
fn a_finished_team_and_cards_still_to_do_are_each_as_they_were_after_a_restart() {
    use cards::CardStep::*;
    let dir = TempDir::new().unwrap();
    let one = hub(&dir);
    within(&one, |r| {
        finished(r);
        with_cards(r, &[Ready, Working, Waiting]);
    });
    assert!(within(&one, |r| view(r).ready));
    let (two, seen) = reopened(&dir, one);
    assert_eq!((view(&seen).state, &view(&seen).why, view(&seen).ready), ("finished", &None, true));
    // Not one of them is lost or taken for done, and none goes on by itself.
    assert_eq!(cards_now(&seen), (Some("quit".into()), vec![Ready, NeedsYou, Waiting]));
    assert!(!two.goes_on() && !two.going_on(WS));
    // And once more, with nothing pressed.
    let (three, seen) = reopened(&dir, two);
    assert_eq!((view(&seen).state, cards_now(&seen)), ("finished", (Some("quit".into()), vec![Ready, NeedsYou, Waiting])));
    // The cards go on by their own press: no chat of the team opens for it.
    let seen = three.apply(WS, Action::ResumeCards { hours: None }, None).unwrap();
    assert_eq!((cards_now(&seen).0, view(&seen).state), (None, "finished"));
    within(&three, |r| {
        let next = r.card_run.as_ref().unwrap().cards[2].id.clone();
        r.control(Action::CardStep { id: next, step: Starting }).unwrap();
        rests(r);
        assert!(view(r).todo.is_empty() && r.nodes.is_empty());
    });
    let (four, seen) = reopened(&dir, three);
    assert_eq!((view(&seen).state, cards_now(&seen).1), ("finished", vec![Ready, NeedsYou, NeedsYou]));
    // The project put away and back.
    four.put_down(WS);
    let seen = four.apply(WS, Action::View, None).unwrap();
    assert_eq!((view(&seen).state, cards_now(&seen).1), ("finished", vec![Ready, NeedsYou, NeedsYou]));
    four.shutdown();
}

#[test]
fn a_team_half_way_is_paused_after_a_restart_also_where_its_cards_are_over() {
    use cards::CardStep::*;
    for steps in [[Working, Waiting], [Ready, Merged]] {
        let dir = TempDir::new().unwrap();
        let one = hub(&dir);
        within(&one, |r| {
            finished(r);
            let w = of(r, Part::Worker);
            give(r, &w, "More").unwrap();
            with_cards(r, &steps);
        });
        let (two, seen) = reopened(&dir, one);
        assert_eq!((view(&seen).state, view(&seen).why.as_deref(), view(&seen).ready), ("paused", Some("quit"), false));
        two.shutdown();
    }
}

/// Ready by today's rules, as its place is empty: the task is still to be done.
#[test]
fn a_task_left_half_way_by_a_chat_that_ended_is_never_finished_after_a_restart() {
    let dir = TempDir::new().unwrap();
    let one = hub(&dir);
    within(&one, |r| {
        finished(r);
        let worker = of(r, Part::Worker);
        let key = give(r, &worker, "More").unwrap();
        take(r, &key);
        r.set_aside(&worker);
        r.expire(now());
        read(r);
        rests(r);
        assert!(view(r).ready && looks(r).contains(&"chatEnded".to_string()));
        r.changed();
    });
    let (two, seen) = reopened(&dir, one);
    assert_eq!((view(&seen).state, view(&seen).why.as_deref(), view(&seen).ready), ("paused", Some("quit"), false));
    two.shutdown();
}

#[test]
fn a_task_given_right_before_the_quit_is_not_forgotten() {
    let dir = TempDir::new().unwrap();
    let one = hub(&dir);
    within(&one, |r| {
        finished(r);
        let worker = of(r, Part::Worker);
        // No beat comes between the two.
        give(r, &worker, "More").unwrap();
        r.changed();
    });
    let (two, seen) = reopened(&dir, one);
    assert_eq!((view(&seen).state, view(&seen).why.as_deref()), ("paused", Some("quit")));
    two.shutdown();
}

#[test]
fn a_chat_the_person_closed_stays_out_of_a_finished_team() {
    let dir = TempDir::new().unwrap();
    let one = hub(&dir);
    within(&one, |r| {
        finished(r);
        r.run.as_mut().unwrap().slots.iter_mut().filter(|s| s.part == Part::Reviewer).for_each(|s| {
            s.leave("closed");
            s.closed = true;
        });
        rests(r);
        r.changed();
    });
    let (two, seen) = reopened(&dir, one);
    assert_eq!(view(&seen).state, "finished");
    assert!(view(&seen).slots.iter().all(|s| (s.state == SlotState::Gone) == (s.part == Part::Reviewer)));
    two.shutdown();
}

#[test]
fn a_project_put_away_with_its_team_finished_comes_back_finished() {
    let dir = TempDir::new().unwrap();
    let one = hub(&dir);
    within(&one, finished);
    one.put_down(WS);
    let seen = one.apply(WS, Action::View, None).unwrap();
    assert_eq!((view(&seen).state, &view(&seen).why), ("finished", &None));
    one.shutdown();
}

/// The file of 1.192.0: nothing in it says whether the team was finished.
/// `why` is "quit" where that version opened it once more after the end.
const OVER: &str = r#"{"version":1,"workspaces":{"proj-1":{"savedAt":SAVED,"cards":null,"team":{
  "id":"0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b11","goal":"Fix the footer","startedAt":1,"why":WHY,
  "limits":{"extra":2,"wakes":20,"hours":4,"rounds":2},"used":{"extra":0,"wakes":9,"ms":60000},"place":"copies","checks":false,
  "chats":[{"slot":"0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b12","provider":"Claude","part":"lead","conversation":"0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b13","told":true},
           {"slot":"0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b14","provider":"Claude","part":"worker","conversation":"0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b19","told":true},
           {"slot":"0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b1a","provider":"Codex","part":"reviewer","conversation":"0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b1b","told":true}],
  "after":[{"task":"0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b15","slot":"0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b14","round":1,"stage":"done","now":null,"base":"abc","commit":"def","checks":"notRun","review":"approve","told":true}],
  "look":[],"given":1}}}}"#;

#[test]
fn a_team_an_older_version_saved_is_finished_only_when_its_file_leaves_no_doubt() {
    let read = |file: &str| {
        let dir = TempDir::new().unwrap();
        write(&dir, file);
        let hub = hub(&dir);
        let seen = hub.apply(WS, Action::View, None).unwrap();
        assert!(seen.run_trouble.is_none());
        hub.shutdown();
        (view(&seen).state, view(&seen).why.clone())
    };
    let over = OVER.replace("SAVED", &now().to_string());
    for why in ["null", "\"quit\""] {
        assert_eq!(read(&over.replace("WHY", why)), ("finished", None), "{why}");
    }
    let over = over.replace("WHY", "null");
    // Its cards are another thing.
    let cards = r#""cards":{"proposal":"0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b16","cards":[{"id":"0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b17","step":"working"}],"atOnce":2,"afterMerge":false,"hours":4}"#;
    assert!(over.contains(r#""cards":null"#));
    assert_eq!(read(&over.replace(r#""cards":null"#, cards)), ("finished", None));
    for (was, is) in [
        (r#""told":true}],
  "look""#, r#""told":false}],
  "look""#),
        (r#""stage":"done""#, r#""stage":"fixing""#),
        (r#""stage":"done""#, r#""stage":"reviewing""#),
        (r#""review":"approve""#, r#""review":"changes""#),
        (r#""review":"approve""#, r#""review":"notDone""#),
        (r#""review":"approve""#, r#""review":null"#),
        (r#""checks":"notRun""#, r#""checks":"failed""#),
        (r#""checks":false"#, r#""checks":true"#),
        (r#""look":[]"#, r#""look":[{"what":"blocked","task":null,"slot":null}]"#),
        (r#""given":1"#, r#""given":2"#),
        (r#""given":1"#, r#""given":0"#),
    ] {
        assert!(over.contains(was), "{was}");
        assert_eq!(read(&over.replace(was, is)), ("paused", Some("quit".into())), "{is}");
    }
    assert_eq!(read(&over.replace(r#""why":null"#, r#""why":"person""#)), ("paused", Some("person".into())));
    // This version said that it wasn't.
    assert_eq!(read(&over.replace(r#""given":1"#, r#""given":1,"finished":false"#)), ("paused", Some("quit".into())));
}

/// What 1.192.0 knows of a team: it reads the new file, and writes it again
/// without what it doesn't know.
#[test]
fn an_older_version_reads_a_finished_team_and_gives_it_back() {
    let dir = TempDir::new().unwrap();
    let one = hub(&dir);
    within(&one, finished);
    one.shutdown();
    let mut file: Value = serde_json::from_str(&saved(&dir)).unwrap();
    assert_eq!(file["version"], json!(1), "a higher one is left alone by 1.192.0, and the team with it");
    let team = file["workspaces"][WS]["team"].as_object_mut().unwrap();
    assert_eq!((&team["finished"], &team["why"]), (&json!(true), &Value::Null));
    team.remove("finished");
    team.insert("why".into(), json!("quit"));
    write(&dir, &file.to_string());
    let two = hub(&dir);
    let seen = two.apply(WS, Action::View, None).unwrap();
    assert!(seen.run_trouble.is_none() && view(&seen).state == "finished");
    two.shutdown();
}

/// 1.193.0 added the person's answers about a task that stopped.
#[test]
fn a_task_of_an_older_file_was_never_taken_and_one_taken_stays_so() {
    let dir = TempDir::new().unwrap();
    let over = FIRST.replace("SAVED", &now().to_string()).replace(r#""stage":"fixing""#, r#""stage":"done","review":"changes""#);
    write(&dir, &over);
    let one = hub(&dir);
    let seen = one.apply(WS, Action::View, None).unwrap();
    let a = &run(&seen).after[0];
    assert_eq!((a.stage, a.taken, a.more, a.open, &a.found), (Stage::Done, false, 0, false, &None));
    within(&one, |r| {
        let a = &mut r.run.as_mut().unwrap().after[0];
        (a.taken, a.more, a.open, a.found) = (true, 2, true, Some("b.txt is missing".into()));
        r.changed();
    });
    one.shutdown();
    assert!(!saved(&dir).contains("b.txt is missing"));
    let again = hub(&dir);
    let seen = again.apply(WS, Action::View, None).unwrap();
    let a = &run(&seen).after[0];
    assert_eq!((a.taken, a.more, a.open, a.review), (true, 2, true, Some(Verdict::Changes)));
    again.shutdown();
}

/// 1.192.0 added the model and the effort. The accounts come after it, and
/// stay across a restart like them.
#[test]
fn a_runs_file_from_1_192_0_still_opens_and_the_accounts_chosen_since_stay() {
    let dir = TempDir::new().unwrap();
    let old = FIRST.replace("SAVED", &now().to_string()).replace(r#""part":"lead","#, r#""part":"lead","model":"claude-opus-5-6","effort":"high","#);
    write(&dir, &old);
    let one = hub(&dir);
    let seen = one.apply(WS, Action::View, None).unwrap();
    let lead = &run(&seen).slots[0];
    assert_eq!((lead.model.as_deref(), lead.effort.as_deref(), &lead.account), (Some("claude-opus-5-6"), Some("high"), &None));
    let chosen = json!({"op": "resumeRun", "chosen": {lead.slot.clone(): {"provider": "Claude", "account": "aaaa1111"}}});
    one.apply(WS, serde_json::from_value(chosen).unwrap(), None).unwrap();
    one.shutdown();
    assert!(saved(&dir).replace(": ", ":").contains(r#""account":"aaaa1111""#));
    let again = hub(&dir);
    let seen = again.apply(WS, Action::View, None).unwrap();
    let slots = &run(&seen).slots;
    assert_eq!((slots[0].account.as_deref(), &slots[1].account), (Some("aaaa1111"), &None));
    again.shutdown();
}

#[test]
fn a_chat_the_person_closed_is_still_said_to_be_after_a_restart() {
    let dir = TempDir::new().unwrap();
    let file = FIRST.replace("SAVED", &now().to_string()).replace(r#""part":"worker"}"#, r#""part":"worker","closed":true}"#);
    write(&dir, &file);
    let hub = hub(&dir);
    let seen = serde_json::to_value(view(&hub.apply(WS, Action::View, None).unwrap())).unwrap();
    let slots = &seen["slots"];
    assert_eq!((&slots[0]["closed"], &slots[1]["closed"], &slots[1]["why"]), (&json!(false), &json!(true), &Value::Null));
    hub.shutdown();
}

#[test]
fn a_newer_file_is_left_alone_a_broken_one_is_set_aside_and_an_old_one_goes() {
    let dir = TempDir::new().unwrap();
    let newer = r#"{"version":2,"workspaces":{"proj-1":{"something":"else"}}}"#;
    write(&dir, newer);
    let one = hub(&dir);
    within(&one, |r| start(r, |_| ()));
    one.shutdown();
    assert_eq!(saved(&dir), newer);
    write(&dir, "{ not json");
    let one = hub(&dir);
    assert!(one.apply(WS, Action::View, None).unwrap().run.is_none());
    let aside = || {
        let all = std::fs::read_dir(dir.path()).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned());
        all.filter(|n| n.starts_with(store::FILE) && n.contains(".unreadable-")).count()
    };
    assert_eq!(aside(), 1);
    let said = one.apply(WS, Action::View, None).unwrap().run_trouble.expect("said in the window");
    assert!(said.why == "damaged" && dir.path().join(said.file.unwrap()).is_file());
    let version = one.0.lock()[WS].version;
    one.apply(WS, Action::ForgetWork, Some(version)).unwrap();
    one.shutdown();
    assert_eq!(aside(), 0, "it may hold this project's");
    assert!(one.apply(WS, Action::View, None).unwrap().run_trouble.is_none(), "the file it named is gone");
    write(&dir, &FIRST.replace("SAVED", &(now() - 31 * 24 * HOUR).to_string()));
    let one = hub(&dir);
    assert!(one.apply(WS, Action::View, None).unwrap().run.is_none());
    one.shutdown();
}

#[test]
fn what_couldnt_be_read_is_said_once_in_every_project() {
    let dir = TempDir::new().unwrap();
    let twice = FIRST.replace("SAVED", &now().to_string()).replace(r#""cards":{"#, r#""cards":{"proposal":1},"was":{"#);
    write(&dir, &twice);
    let one = hub(&dir);
    let seen = one.apply(WS, Action::View, None).unwrap();
    assert!(seen.run.is_some() && seen.run_trouble.as_ref().unwrap().why == "partly" && seen.trouble.is_none());
    assert!(one.apply("proj-2", Action::View, None).unwrap().run_trouble.is_some());
    let version = one.0.lock()[WS].version;
    assert!(one.apply(WS, Action::DismissTrouble, Some(version)).unwrap().run_trouble.is_none());
    for ws in ["proj-2", "proj-3"] {
        assert!(one.apply(ws, Action::View, None).unwrap().run_trouble.is_none(), "{ws}");
    }
    one.shutdown();
}

#[test]
fn a_chat_nobody_can_see_opens_again_with_its_tasks() {
    for part in [Part::Worker, Part::Lead] {
        let mut r = team(|_| ());
        let worker = of(&r, Part::Worker);
        let key = give(&mut r, &worker, "Fix it").unwrap();
        take(&mut r, &key);
        let (place, used) = (slot(&r, part), run(&r).used.wakes);
        act(&mut r, Action::BringBack { slot: place.slot.clone() }).unwrap();
        assert!(act(&mut r, Action::BringBack { slot: place.slot.clone() }).is_err(), "once");
        // The window ends its terminal after that.
        assert!(!r.forget_chat(place.pty.as_deref().unwrap()));
        r.expire(now());
        assert!(run(&r).on && looks(&r).is_empty());
        assert_eq!(next(&r), Some((place.slot.clone(), "reopen")));
        go(&mut r);
        r.expire(now());
        let now_there = run(&r).slots.iter().find(|s| s.slot == place.slot).unwrap().clone();
        assert_eq!((now_there.state, &now_there.conversation), (SlotState::On, &place.conversation));
        let back: Vec<_> = r.items.iter().filter(|x| x.id == key).collect();
        assert!(back.len() == 1 && back[0].open() && back[0].resumed);
        assert_eq!(run(&r).used.wakes, used + 1, "its message");
        assert_eq!(r.task_routes().len(), 2);
    }
    // Also while the team is paused: Resume opens it.
    let mut r = team(|_| ());
    act(&mut r, Action::PauseRun).unwrap();
    let place = slot(&r, Part::Worker);
    act(&mut r, Action::BringBack { slot: place.slot.clone() }).unwrap();
    assert!(next(&r).is_none());
    act(&mut r, resume(0, 0)).unwrap();
    assert!(view(&r).slots.iter().any(|s| s.slot == place.slot && s.state == SlotState::ToOpen));
}

/// The window was loaded again between a chat's start and its message.
#[test]
fn a_chat_that_was_never_written_to_opens_as_a_new_one_and_the_team_goes_on() {
    let mut r = Room::default();
    start(&mut r, |_| ());
    while next(&r).is_some_and(|n| n.1 == "open") {
        let key = next(&r).unwrap().0;
        open(&mut r, &key);
    }
    let lead = slot(&r, Part::Lead);
    assert_eq!((lead.state, lead.told), (SlotState::ToMessage, false));
    act(&mut r, Action::BringBack { slot: lead.slot.clone() }).unwrap();
    assert!(!r.forget_chat(lead.pty.as_deref().unwrap()));
    r.expire(now());
    assert!(run(&r).on, "nobody closed it");
    // Its conversation has nothing in it, and no record to open it from.
    let mut steps = vec![];
    while let Some((key, what)) = next(&r) {
        steps.push((key == lead.slot, what));
        if matches!(what, "open" | "reopen") {
            open(&mut r, &key);
        } else {
            message(&mut r, &key);
            let chat = run(&r).slots.iter().find(|s| s.slot == key).unwrap().chat.clone().unwrap();
            ready(&mut r, &chat);
        }
        assert!(steps.len() < 20);
    }
    assert!(steps.contains(&(true, "open")) && steps.last() == Some(&(true, "message")), "{steps:?}");
    assert_eq!((run(&r).used.wakes, r.task_routes().len()), (3, 2));
}

/// It can't be linked before its first call, and it calls once it is told.
#[test]
fn a_resumed_orchestrator_is_told_before_its_links_and_finds_them_at_its_first_call() {
    for same in [true, false] {
        let mut r = team(|_| ());
        let worker = of(&r, Part::Worker);
        let key = give(&mut r, &worker, "Fix it").unwrap();
        take(&mut r, &key);
        let place = slot(&r, Part::Lead);
        act(&mut r, Action::BringBack { slot: place.slot.clone() }).unwrap();
        let lead = open(&mut r, &place.slot);
        assert!(r.peer(&lead).unwrap().pending_resume && r.task_routes().is_empty());
        assert_eq!(next(&r), Some((place.slot.clone(), "resume")));
        message(&mut r, &place.slot);
        // The transport looks at the time between these two, before it answers.
        let now_in = if same { place.conversation.clone().unwrap() } else { id() };
        let account = r.peer(&lead).unwrap().account.clone();
        assert!(r.observe_claude(&lead, account.as_deref(), &now_in));
        r.expire(now());
        assert_eq!(r.task_routes().len(), 2, "same id: {same}");
        ready(&mut r, &lead);
        assert_eq!(slot(&r, Part::Lead).conversation, Some(now_in));
        let back: Vec<_> = r.items.iter().filter(|x| x.id == key).collect();
        assert!(back.len() == 1 && back[0].open() && back[0].resumed && back[0].from == lead);
        assert!(next(&r).is_none());
    }
}

#[test]
fn without_the_file_everything_else_of_before_is_there() {
    let dir = TempDir::new().unwrap();
    let (_, [reported, half]) = at_work(&dir);
    std::fs::remove_file(dir.path().join(store::FILE)).unwrap();
    let hub = hub(&dir);
    let seen = hub.apply(WS, Action::View, None).unwrap();
    assert!(seen.run.is_none() && seen.card_run.is_none());
    assert!([reported, half].iter().all(|k| seen.before.iter().any(|b| b.id == *k)));
    hub.shutdown();
}

#[test]
fn forgetting_and_removing_the_project_delete_the_goal() {
    for remove in [false, true] {
        let dir = TempDir::new().unwrap();
        at_work(&dir);
        assert!(saved(&dir).contains("Fix the footer"));
        let hub = hub(&dir);
        if remove {
            hub.forget_workspace(WS);
        } else {
            let version = hub.0.lock()[WS].version;
            assert!(hub.apply(WS, Action::ForgetWork, Some(version)).unwrap().run.is_none());
        }
        hub.shutdown();
        assert!(!saved(&dir).contains("Fix the footer"), "{remove}");
    }
}

#[test]
fn taking_back_works_on_a_room_that_moved() {
    let hub = Hub::default();
    hub.0.lock().insert(WS.into(), team(|_| ()));
    let pause = |paused| Action::Pause { id: "*".into(), paused };
    assert!(hub.apply(WS, pause(false), Some(0)).is_err(), "giving back needs what is there now");
    hub.apply(WS, pause(true), Some(0)).unwrap();
    hub.apply(WS, Action::Enable { enabled: false }, Some(0)).unwrap();
    assert!(within(&hub, |r| r.run.is_none()));
    // And without a run.
    hub.0.lock().insert("two".into(), fixture());
    hub.apply("two", pause(true), Some(99)).unwrap();
}

#[test]
fn a_run_that_ended_is_never_taken_for_the_next_one() {
    let hub = Hub::default();
    hub.0.lock().insert(WS.into(), Room::default());
    let begin = || Action::StartRun { consent: consent(|_| ()) };
    hub.apply(WS, begin(), None).unwrap();
    let first = hub.run_live(WS).unwrap();
    hub.apply(WS, Action::EndRun, None).unwrap();
    assert_eq!(hub.run_live(WS), None);
    hub.apply(WS, begin(), None).unwrap();
    assert_ne!(hub.run_live(WS), Some(first));
}

#[test]
fn cards_start_in_order_a_few_at_a_time_and_each_once() {
    use super::cards::CardStep::{self, *};
    let mut r = fixture();
    r.control(Action::Orchestrate { id: "a".into(), topic: "Team".into(), links: vec![Member { id: "b".into(), tasks: true }] }).unwrap();
    r.propose_cards("a", &json!((0..4).map(|n| json!({"title": format!("{n}"), "text": "Do it"})).collect::<Vec<_>>())).unwrap();
    let proposal = r.proposals[0].id.clone();
    let ids: Vec<String> = r.proposals[0].cards.iter().map(|c| c.id.clone()).collect();
    let go = |ids: &[String], after_merge| Action::StartCards {
        consent: serde_json::from_value(json!({"proposal": proposal, "ids": ids, "atOnce": 2, "afterMerge": after_merge, "hours": 4})).unwrap(),
    };
    assert!(r.control(go(&ids, false)).is_err(), "not created yet");
    r.proposals[0].cards.iter_mut().take(3).for_each(|c| c.created = true);
    assert!(r.control(go(&ids, false)).is_err());
    assert!(r.control(go(&[], false)).is_err());
    r.control(go(&ids[..3], false)).unwrap();
    assert!(r.control(go(&ids[..3], false)).is_err(), "one line at a time");
    let why = |r: &Room| serde_json::to_value(&r.card_run).unwrap()["why"].clone();
    let step = |r: &mut Room, n: usize, step: CardStep| r.control(Action::CardStep { id: ids[n].clone(), step });
    assert!(step(&mut r, 1, Starting).is_err(), "in order");
    step(&mut r, 0, Starting).unwrap();
    step(&mut r, 1, Starting).unwrap();
    // Refused, so the window gives it back.
    step(&mut r, 1, Waiting).unwrap();
    step(&mut r, 1, Starting).unwrap();
    step(&mut r, 0, Working).unwrap();
    assert!(step(&mut r, 0, Starting).is_err() && step(&mut r, 0, Waiting).is_err(), "once");
    assert!(step(&mut r, 2, Starting).is_err(), "two at a time");
    step(&mut r, 0, Ready).unwrap();
    // The team's stop stops them too, and what goes on is still followed.
    r.control(Action::PauseRun).unwrap();
    assert_eq!(why(&r), json!("team"));
    r.control(Action::PauseCards { why: "refused".into() }).unwrap();
    assert_eq!(why(&r), json!("team"), "the first reason");
    assert!(step(&mut r, 2, Starting).is_err());
    step(&mut r, 1, NeedsYou).unwrap();
    assert!(r.control(Action::ResumeCards { hours: Some(9) }).is_err(), "12 in all");
    r.control(Action::ResumeCards { hours: None }).unwrap();
    step(&mut r, 2, Starting).unwrap();
    r.expire(now() + 4 * HOUR);
    assert_eq!(why(&r), json!("time"));
    r.control(Action::EndCards).unwrap();
    // One after the other's merge.
    r.control(go(&ids[..2], true)).unwrap();
    for s in [Starting, Working, Ready] {
        step(&mut r, 0, s).unwrap();
    }
    assert!(step(&mut r, 1, Starting).is_err());
    step(&mut r, 0, Merged).unwrap();
    assert!(step(&mut r, 0, Ready).is_err());
    step(&mut r, 1, Starting).unwrap();
}

#[test]
fn a_chat_that_died_gets_its_task_back_when_it_is_opened_again() {
    let mut r = team(|_| ());
    let worker = of(&r, Part::Worker);
    let key = give(&mut r, &worker, "Fix it").unwrap();
    take(&mut r, &key);
    r.set_aside(&worker);
    r.expire(now());
    let place = run(&r).slots.iter().find(|s| s.state == SlotState::Gone).unwrap().slot.clone();
    let mut without = r.clone();
    say(&mut r, &place, SlotState::ToOpen, None, None).unwrap();
    go(&mut r);
    r.expire(now());
    assert!(r.items.iter().any(|x| x.id == key && x.open()), "its task is never taken up");
    // Or the person goes on without it: nothing of it is in hand any more.
    say(&mut without, &place, SlotState::Gone, Some("skipped"), None).unwrap();
    assert!(!without.waits_kept(&key));
    // What is left is the line that says so, for the orchestrator to read.
    let left: Vec<_> = without.items.iter_mut().filter(|x| x.status == "sent" || (x.kind == "task" && x.open())).collect();
    assert!(left.len() == 1 && left[0].kind == "note" && left[0].origin == "plyloft");
    left.into_iter().for_each(|x| x.status = "received");
    assert!(!without.busy(run(&without)));
    act(&mut without, Action::PauseRun).unwrap();
    act(&mut without, resume(0, 0)).unwrap();
    assert!(run(&without).slots.iter().any(|s| s.slot == place && s.state == SlotState::Gone), "left out");
}

#[test]
fn a_new_conversation_hears_the_goal_never_the_words_of_resume() {
    let mut r = Room::default();
    start(&mut r, |v| v["lead"] = chosen("Codex"));
    for _ in 0..40 {
        let Some((key, what)) = next(&r) else { break };
        if matches!(what, "open" | "reopen") {
            open(&mut r, &key);
            continue;
        }
        message(&mut r, &key);
        let s = run(&r).slots.iter().find(|s| s.slot == key).unwrap().clone();
        // The orchestrator never makes its first Connect call.
        if s.part != Part::Lead {
            ready(&mut r, &s.chat.unwrap());
        }
    }
    let lead = slot(&r, Part::Lead);
    assert!(lead.told && lead.conversation.is_none());
    r.set_aside(lead.chat.as_deref().unwrap());
    r.expire(now());
    assert_eq!(why(&r).as_deref(), Some("lead"));
    act(&mut r, resume(0, 0)).unwrap();
    let mut said = vec![];
    for _ in 0..10 {
        let Some((key, what)) = next(&r) else { break };
        if key == lead.slot {
            said.push(what);
        }
        if matches!(what, "open" | "reopen") {
            open(&mut r, &key);
        } else {
            message(&mut r, &key);
        }
    }
    assert_eq!(said, ["open", "message"]);
}

#[test]
fn every_team_the_limits_allow_is_there_after_a_quit() {
    let dir = TempDir::new().unwrap();
    let first = hub(&dir);
    let n = within(&first, |r| {
        start(r, |v| {
            v["workers"] = workers(5, 0);
            v["reviewer"] = chosen("Claude");
            v["limits"] = json!({"extra": 6, "wakes": 40, "hours": 1, "rounds": 1});
        });
        go(r);
        let lead = of(r, Part::Lead);
        let ask = |n: usize| json!((0..n).map(|n| json!({"provider": "Claude", "role": format!("{n}")})).collect::<Vec<_>>());
        r.open_chats(&lead, &ask(5)).unwrap();
        r.expire(now());
        go(r);
        assert!(r.open_chats(&lead, &ask(1)).is_err(), "twelve are open");
        let place = slot(r, Part::Worker);
        r.forget_chat(place.pty.as_deref().unwrap());
        r.open_chats(&lead, &ask(1)).unwrap();
        r.expire(now());
        go(r);
        assert!(say(r, &place.slot, SlotState::ToOpen, None, None).is_err(), "never a thirteenth");
        assert_eq!(run(r).places(), MAX_CHATS);
        r.changed();
        run(r).slots.len()
    });
    first.shutdown();
    let second = hub(&dir);
    assert!(within(&second, |r| r.run.is_some()), "{n} places: the whole team is gone");
}

#[test]
fn a_second_wake_that_was_paid_and_not_typed_survives_a_pause() {
    let mut r = team(|_| ());
    let worker = of(&r, Part::Worker);
    let key = give(&mut r, &worker, "Fix it").unwrap();
    take(&mut r, &key);
    age(&mut r, &key);
    sits(&mut r, &key);
    let used = run(&r).used.wakes;
    assert!(r.second_wake_due(&key));
    act(&mut r, Action::PauseRun).unwrap();
    act(&mut r, resume(0, 0)).unwrap();
    assert!(r.second_wake_due(&key));
    sits(&mut r, &key);
    assert_eq!((run(&r).used.wakes, item(&r, &key).status), (used, "received"), "not paid again");
}

#[test]
fn work_seen_in_the_background_isnt_given_up_and_a_late_report_is_taken() {
    let mut r = team(|_| ());
    let worker = of(&r, Part::Worker);
    let key = give(&mut r, &worker, "Build it").unwrap();
    take(&mut r, &key);
    // The window says `working` while the chat shows work in the background.
    for _ in 0..3 {
        beat(&mut r, ChatState::Working);
        r.expire(now() + 5_000);
    }
    assert!(run(&r).moment.idle.is_empty() && !r.second_wake_due(&key));
    given_up(&mut r, &worker, &key);
    assert_eq!((item(&r, &key).status, looks(&r)), ("blocked", vec!["noAnswer".to_owned()]));
    let failures = run(&r).moment.failures;
    r.report_task(&worker, &key, "completed", "Built", None).unwrap();
    assert_eq!((item(&r, &key).status, run(&r).after[0].stage), ("completed", Stage::Reported), "looked at as any other");
    r.expire(now());
    assert!(looks(&r).is_empty() && run(&r).moment.failures < failures);
    r.tell_lead(&key).unwrap();
    let notes: Vec<&Item> = r.items.iter().filter(|x| x.kind == "note" && x.status == "sent").collect();
    assert!(notes.len() == 1 && notes[0].text.contains("completed") && notes[0].text.contains("came late") && notes[0].text.ends_with("Built"));
    assert!(r.report_task(&worker, &key, "completed", "Again", None).is_err(), "once");
    // It has another task by now: both are in its folder.
    let first = give(&mut r, &worker, "One").unwrap();
    take(&mut r, &first);
    given_up(&mut r, &worker, &first);
    let second = give(&mut r, &worker, "Two").unwrap();
    take(&mut r, &second);
    r.report_task(&worker, &first, "completed", "One is done", None).unwrap();
    let a = run(&r).after.iter().find(|a| a.task == first).unwrap();
    assert_eq!((a.stage, a.checks, a.review), (Stage::Done, Some(Checks::NotRun), Some(Verdict::NotDone)));
    // One the chat itself called blocked stays so.
    r.report_task(&worker, &second, "blocked", "Can't", None).unwrap();
    assert!(r.report_task(&worker, &second, "completed", "After all", None).is_err());
}

#[test]
fn a_task_lost_between_the_two_files_is_said() {
    let mut r = team(|_| ());
    let worker = of(&r, Part::Worker);
    let key = give(&mut r, &worker, "Fix it").unwrap();
    take(&mut r, &key);
    act(&mut r, Action::PauseRun).unwrap();
    let saved = r.run_now(now()).unwrap();
    // Its file has the run, the other one doesn't have the task yet.
    let mut back = Room::default();
    back.load_run(super::store::kept(&saved));
    act(&mut back, resume(0, 0)).unwrap();
    assert_eq!(looks(&back), ["lost"]);
    go(&mut back);
    back.expire(now());
    let note = back.items.iter().find(|x| x.report.as_ref().is_some_and(|t| t.task == key)).expect("the orchestrator is told");
    assert!(note.text.contains("blocked") && note.text.contains("half done"));
    assert_eq!(run(&back).moment.failures, 0, "no chat failed");
}

/// The Map shows the cards a team proposed as long as the team is there.
#[test]
fn the_cards_of_a_team_stay_with_it_while_the_chat_that_plans_is_away() {
    let mut r = team(|_| ());
    let lead = of(&r, Part::Lead);
    r.propose_cards(&lead, &json!([{"title": "One", "text": "Do it"}])).unwrap();
    r.proposals[0].cards[0].created = true;
    r.proposals[0].stage = super::super::proposals::Stage::Decided;
    let key = r.proposals[0].id.clone();
    let its = |r: &mut Room| {
        r.expire(now());
        view(r).proposals.clone()
    };
    assert_eq!(its(&mut r), [key.clone()]);
    // It can't be verified for a while.
    let at = |r: &Room| r.nodes.iter().position(|n| n.id == lead).unwrap();
    let i = at(&r);
    r.nodes[i].capable = false;
    r.changed();
    assert_eq!(its(&mut r), [key.clone()]);
    r.nodes[i].capable = true;
    // Plyloft closed and opened again: no chat is here yet.
    act(&mut r, Action::PauseRun).unwrap();
    let saved = r.run_now(now()).unwrap();
    let p = r.proposals[0].clone();
    let who = r.nodes[i].who();
    let mut back = Room::default();
    back.load_run(super::store::kept(&saved));
    back.proposals.push(super::super::proposals::Proposal::kept(p.id, who, p.at, p.stage, false, p.cards));
    assert!(back.nodes.is_empty());
    assert_eq!(its(&mut back), [key.clone()]);
    // Back at work, and then closed by the person.
    act(&mut back, resume(0, 0)).unwrap();
    go(&mut back);
    assert_eq!(its(&mut back), [key.clone()]);
    let lead = of(&back, Part::Lead);
    assert!(back.proposals[0].from == lead && back.proposals[0].who.is_none(), "followed by its chat again");
    back.remove(&lead);
    assert_eq!(its(&mut back), [key]);
    // Another chat's are never this team's.
    back.proposals[0].who.as_mut().unwrap().conversation = Some(id());
    assert!(its(&mut back).is_empty());
}

#[test]
fn forget_takes_a_paused_line_of_cards_too() {
    let mut r = fixture();
    r.control(Action::Orchestrate { id: "a".into(), topic: "Team".into(), links: vec![Member { id: "b".into(), tasks: true }] }).unwrap();
    r.propose_cards("a", &json!([{"title": "One", "text": "Do it"}])).unwrap();
    r.proposals[0].cards[0].created = true;
    let ids = [r.proposals[0].cards[0].id.clone()];
    let consent = json!({"proposal": r.proposals[0].id, "ids": ids, "atOnce": 1, "afterMerge": false, "hours": 1});
    r.control(Action::StartCards { consent: serde_json::from_value(consent).unwrap() }).unwrap();
    let mut on = r.clone();
    act(&mut on, Action::ForgetWork).unwrap();
    assert!(on.card_run.is_some(), "it is at work now");
    act(&mut r, Action::PauseCards { why: "person".into() }).unwrap();
    act(&mut r, Action::ForgetWork).unwrap();
    assert!(r.card_run.is_none());
}

#[test]
fn a_chat_paused_by_hand_never_holds_the_team_in_silence() {
    for part in [Part::Lead, Part::Worker] {
        let mut r = team(|_| ());
        let worker = of(&r, Part::Worker);
        let key = give(&mut r, &worker, "Fix it").unwrap();
        take(&mut r, &key);
        let place = slot(&r, part);
        let said = |r: &Room| view(r).look.iter().filter(|l| l.what == "chatPaused").map(|l| l.slot.clone().unwrap()).collect::<Vec<_>>();
        assert!(said(&r).is_empty());
        for id in [place.chat.clone().unwrap(), r.edges.iter().find(|e| e.tasks_to.as_ref() == Some(&worker)).unwrap().id.clone()] {
            let mut r = r.clone();
            act(&mut r, Action::Pause { id: id.clone(), paused: true }).unwrap();
            assert!(run(&r).on && said(&r).len() == 1, "{id}");
            act(&mut r, Action::Pause { id, paused: false }).unwrap();
            assert!(run(&r).on && said(&r).is_empty());
        }
    }
}

/// With one AI doing and reviewing, the orchestrator asked the person which
/// chat to choose (walk 2026-12-29).
#[test]
fn the_orchestrator_can_tell_who_works_from_who_reviews() {
    let r = team(|v| v["reviewer"] = chosen("Claude"));
    let lead = of(&r, Part::Lead);
    let seen = r.peers_view(&lead).unwrap();
    let of_chat = |id: &str| seen["links"].as_array().unwrap().iter().find(|l| l["id"] == *id).unwrap().clone();
    let (worker, reviewer) = (of_chat(&of(&r, Part::Worker)), of_chat(&of(&r, Part::Reviewer)));
    assert_eq!((&worker["teamPart"], &worker["takesTasks"]), (&json!("worker"), &json!(true)));
    assert_eq!((&reviewer["teamPart"], &reviewer["takesTasks"]), (&json!("reviewer"), &json!(false)));
    let mine = r.peers_view(&of(&r, Part::Worker)).unwrap();
    assert!(mine["links"][0].get("teamPart").is_none(), "only the orchestrator chooses");
}

#[test]
fn a_task_a_chat_already_has_is_not_hurried_while_something_it_started_runs() {
    let mut r = team(|_| ());
    let worker = of(&r, Part::Worker);
    let key = give(&mut r, &worker, "Fix it").unwrap();
    take(&mut r, &key);
    beat(&mut r, ChatState::YourTurn);
    r.expire(now());
    *r.run.as_mut().unwrap().moment.idle.get_mut(&key).expect("it is timed") -= 3 * 60_000;
    r.expire(now());
    assert!(r.second_wake_due(&key));
    r.items.iter_mut().for_each(|x| x.created -= 60_000);
    beat(&mut r, ChatState::Background);
    assert!(r.wake_next_for_tests().is_empty(), "its tests may run there");
    beat(&mut r, ChatState::YourTurn);
    assert_eq!(r.wake_next_for_tests(), [worker]);
}

#[test]
fn a_team_whose_orchestrator_left_something_running_is_ready_later_and_not_never() {
    let mut r = team(|_| ());
    r.run.as_mut().unwrap().given = 1;
    r.run.as_mut().unwrap().slots.iter_mut().for_each(|s| s.state = SlotState::On);
    beat(&mut r, ChatState::Background);
    r.expire(now());
    *r.run.as_mut().unwrap().moment.lead_free.as_mut().expect("it is at its prompt") -= 61_000;
    r.expire(now());
    assert!(!view(&r).ready, "it may go on by itself");
    *r.run.as_mut().unwrap().moment.lead_free.as_mut().unwrap() -= 5 * 60_000;
    r.expire(now());
    assert!(view(&r).ready);
}

/// A real team, quit while its review waited for a Codex that couldn't be
/// woken. Resume brings the same review to it, also when Codex asks about the
/// folder again and the person answers.
#[test]
fn a_review_nobody_could_bring_reaches_its_chat_after_resume() {
    let key = |n: u8| format!("0f8b5a52-0c0b-4a3e-9a53-0d6a4c1f3b{n:02}");
    let [lead, worker, reviewer, task, review] = [11, 12, 13, 14, 15].map(key);
    let [plans, works, reads] = [21, 22, 23].map(key);
    let place = |slot: &str, part: &str, provider: &str, talk: &str, copy: Option<&str>| {
        json!({"slot": slot, "part": part, "provider": provider, "conversation": talk, "copyId": copy, "base": null, "role": null, "byLead": false, "told": true, "closed": false})
    };
    let chat = |talk: &str, provider: &str| json!({"conversation": talk, "provider": provider, "name": null});
    let teams = json!({"version": 1, "workspaces": {WS: {"savedAt": now(), "cards": null, "team": {
        "id": key(10), "goal": "Two files", "startedAt": 1, "why": null, "place": "copies", "checks": false, "checksOk": [], "given": 1, "look": [], "trials": {},
        "limits": {"extra": 0, "wakes": 10, "hours": 2, "rounds": 2}, "used": {"extra": 0, "wakes": 5, "ms": 3_623_675},
        "chats": [place(&lead, "lead", "Claude", &plans, None), place(&worker, "worker", "Claude", &works, Some("copy-1")), place(&reviewer, "reviewer", "Codex", &reads, Some("copy-2"))],
        "after": [{"task": task, "slot": worker, "round": 0, "stage": "reviewing", "now": review, "base": "a".repeat(40), "commit": "b".repeat(40), "checks": "notRun",
            "notRun": [], "checksOk": null, "review": null, "asked": null, "late": false, "resumed": false, "told": false}]}}}});
    let work = json!({"version": 1, "workspaces": {WS: {"savedAt": now(), "hushed": false, "proposals": [], "tasks": [
        {"id": review, "from": chat(&plans, "Claude"), "to": chat(&reads, "Codex"), "text": "Review it", "state": "sent", "created": now() - OLD, "receivedAt": null, "reports": [], "facts": null, "place": reviewer},
        {"id": task, "from": chat(&plans, "Claude"), "to": chat(&works, "Claude"), "text": "One", "state": "completed", "created": now() - 2 * OLD, "receivedAt": now() - OLD,
            "reports": [{"stage": "completed", "text": "Done", "at": now() - OLD}], "facts": null, "place": worker}]}}});
    for asks in [false, true] {
        let dir = TempDir::new().unwrap();
        write(&dir, &teams.to_string());
        std::fs::write(dir.path().join("connect-work.json"), work.to_string()).unwrap();
        let hub = hub(&dir);
        hub.apply(WS, resume(0, 0), None).unwrap();
        within(&hub, |r| {
            r.expire(now());
            go(r);
            let codex = of(r, Part::Reviewer);
            let sent = |answered, ago| super::super::Enter { at: now() - ago, answered, ..super::super::Enter::new() };
            if asks {
                r.entered(&codex, &sent(true, 14_000));
            }
            let first = sent(false, 10_000);
            r.entered(&codex, &first);
            let turn = super::super::typed::Turn { started: first.at + 7, user: true };
            r.typed_checked(&codex, Some(&turn));
            *r.enters.get_mut(&codex).unwrap() -= 10_000;
            beat(r, ChatState::YourTurn);
            r.expire(now());
            let mine: Vec<_> = r.items.iter().filter(|x| x.to == [codex.clone()] && x.open()).map(|x| x.id.clone()).collect();
            assert_eq!(mine, [review.clone()], "the same review, once");
            // It counts as waiting from when it came back.
            age(r, &review);
            let held: Vec<_> = r.wake_next(now()).into_iter().map(|n| (n.to, n.held)).collect();
            assert_eq!(held, [(codex.clone(), None)], "asks: {asks}");
            take(r, &review);
        });
        hub.shutdown();
    }
}

/// Its terminal opened, and its tools didn't come with it.
#[cfg(target_os = "macos")]
#[test]
fn a_chat_without_tools_says_so_and_only_an_unproved_version_asks_for_a_yes() {
    for (version, why) in [(Some("2.1.358"), "noTools"), (Some("2.1.999"), "trial"), (None, "noTools")] {
        let mut r = Room::default();
        start(&mut r, |_| ());
        let key = slot(&r, Part::Lead).slot;
        act(&mut r, claim(&key)).unwrap();
        let late = chat(&mut r, "Claude", None);
        let node = r.nodes.iter_mut().find(|p| p.id == late).unwrap();
        node.version = version.map(Into::into);
        crate::connect::launch::retract(node, true);
        let pty = node.pty.clone();
        act(&mut r, Action::JoinRun { slot: key.clone(), pty, copy: None }).unwrap();
        let place = run(&r).slots.iter().find(|s| s.slot == key).unwrap();
        assert_eq!((place.state, place.why.as_deref(), &place.chat), (SlotState::Held, Some(why), &None), "{version:?}");
    }
}

/// A team whose goal has a task for each chat: two on the same AI have only
/// their number to tell them apart. Any other team is as it was.
#[test]
fn a_task_for_each_chat_gives_each_its_number_which_the_planner_sees() {
    let roles = |r: &Room| {
        let seen = r.peers_view(&of(r, Part::Lead)).unwrap();
        let mut all: Vec<_> = seen["links"].as_array().unwrap().iter().map(|l| l["role"].as_str().map(str::to_owned)).collect();
        all.sort();
        all
    };
    let two = |v: &mut Value| v["workers"] = workers(2, 0);
    assert_eq!(roles(&team(two)), [None, None]);
    let numbered = team(|v| {
        two(v);
        v["numbered"] = json!(true);
    });
    assert_eq!(roles(&numbered), [Some("Worker 1".into()), Some("Worker 2".into())]);
    assert!(run(&numbered).slots.iter().all(|s| !s.by_lead && s.role.is_some() == (s.part == Part::Worker)));
}
