use super::super::checks::*;
use super::*;

const ALL: [ChatState; 6] = [ChatState::Working, ChatState::YourTurn, ChatState::Background, ChatState::AsksPerson, ChatState::UsageLimit, ChatState::Unknown];

/// `ms` go by, in the beats of the driver. The window says the same all along;
/// `prints`: every terminal prints meanwhile.
fn goes_by(r: &mut Room, ms: i64, state: ChatState, prints: bool) {
    let from = r.run.as_ref().unwrap().moment.waits.looked.unwrap_or_else(now);
    for n in 1..=ms / STEP {
        let t = from + n * STEP;
        let ids: Vec<String> = r.nodes.iter().map(|p| p.id.clone()).collect();
        r.states = ids.into_iter().map(|id| (id, (state, t))).collect();
        let all = r.nodes.iter().map(|p| (p.pty.clone(), if prints { t as u64 } else { 7 })).collect();
        r.saw_prints(&all, t);
        r.tick_still(t);
    }
}
fn named(r: &Room) -> Vec<What> {
    r.run.as_ref().unwrap().moment.waits.named.iter().map(|n| n.what).collect()
}

#[test]
fn whatever_holds_a_wake_it_ends_in_work_or_in_a_row() {
    for state in ALL {
        for prints in [false, true] {
            for why in REASONS {
                let mut r = team(|_| ());
                let worker = of(&r, Part::Worker);
                give(&mut r, &worker, "Fix it").unwrap();
                let pty = r.peer(&worker).unwrap().pty.clone();
                r.note_refused(&pty, why);
                goes_by(&mut r, STILL - STEP, state, prints);
                assert!(named(&r).is_empty(), "{state:?} {prints} {why}: too soon");
                // A terminal that printed nothing new is believed for a while.
                let more = if state == ChatState::Working && !prints { PRINTS } else { 0 };
                goes_by(&mut r, more + 3 * STEP, state, prints);
                // At work, and its terminal says so; or a row of its own.
                let goes_on = (state == ChatState::Working && prints) || matches!(state, ChatState::AsksPerson | ChatState::UsageLimit);
                let what = if state == ChatState::Background { What::Background } else { What::Open };
                assert_eq!(named(&r), if goes_on { vec![] } else { vec![what] }, "{state:?} {prints} {why}");
                if !goes_on {
                    let run = r.run.as_ref().unwrap();
                    let said = r.why_still(run, &run.moment.waits.named[0], run.moment.waits.looked.unwrap());
                    assert!(said.ends_with(&format!("last refusal {why}")) && !said.contains("Fix it"), "{said}");
                }
            }
        }
    }
}

/// A chat at its prompt over what it was given, in the driver's own beats and
/// from its first moment. It is written to `after` (first, second wake) once
/// that is due, or never. When it was named and when it was given up.
fn tries(after: [Option<i64>; 2], state: impl Fn(i64) -> ChatState) -> (Option<i64>, Option<i64>) {
    let mut r = team(|_| ());
    let worker = of(&r, Part::Worker);
    let key = give(&mut r, &worker, "Fix it").unwrap();
    let from = r.items.iter().find(|x| x.id == key).unwrap().created;
    let (mut due, mut still) = ([Some(from + 15_000), None], None);
    for n in 1..=40 * 60_000 / STEP {
        let t = from + n * STEP;
        for k in 0..2 {
            if due[k].zip(after[k]).is_some_and(|(at, more)| t >= at + more) {
                // As `wake_now` leaves it.
                r.items.iter_mut().find(|x| x.id == key).unwrap().woken = true;
                r.second_wake_done(&key);
                r.states.remove(&worker);
                r.tick_run(t);
                due[k] = None;
            }
        }
        r.states.insert(worker.clone(), (state(t - from), t));
        r.tick_run(t);
        if due[1].is_none() && r.second_wake_due(&key) {
            due[1] = Some(t);
        }
        if still.is_none() && named(&r).iter().any(|w| matches!(w, What::Open | What::Background)) {
            still = Some(t - from);
        }
        if r.items.iter().any(|x| x.id == key && x.status == "blocked") {
            return (still, Some(t - from));
        }
    }
    (still, None)
}

#[test]
fn nobody_is_called_while_plyloft_still_tries_by_itself() {
    let min = 60_000;
    for first in [0, min, 5 * min] {
        for second in [Some(0), Some(min), Some(5 * min), None] {
            let (still, over) = tries([Some(first), second], |_| ChatState::YourTurn);
            let over = over.expect("it is given up");
            // Only one so late that it is over after a quarter of an hour.
            assert_eq!(still, (over > CAP).then_some(CAP + STEP), "woken after {first} and {second:?}: given up at {over}");
            // Its own steps, and nothing on top of them.
            let took = first + 3 * min + second.map_or(6 * min, |s| s + 3 * min);
            assert!(over <= took + min, "{first} {second:?}: {over}");
        }
    }
}

#[test]
fn a_chat_plyloft_does_nothing_about_is_named_as_soon_as_before() {
    let min = 60_000;
    // Never written to, and nothing left to try.
    assert_eq!(tries([None, None], |_| ChatState::YourTurn), (Some(STILL + STEP), None));
    // Woken, and then nobody can tell what it does: no second wake is counted.
    let (still, over) = tries([Some(0), None], |_| ChatState::Unknown);
    assert!(over.is_none() && still.is_some_and(|at| at <= STILL + min), "{still:?}");
}

#[test]
fn all_steps_together_never_hide_a_chat_for_longer_than_a_quarter_of_an_hour() {
    let min = 60_000;
    // Each step just in time to start the wait again, and then nobody can tell
    // what the chat does.
    for left in [ChatState::Unknown, ChatState::Background] {
        let state = |at: i64| if at < 14 * min { ChatState::YourTurn } else { left };
        let (still, over) = tries([Some(5 * min + 40_000), Some(5 * min + 40_000)], state);
        assert_eq!((still, over), (Some(CAP + STEP), None), "{left:?}");
    }
}

#[test]
fn the_backend_s_own_reasons_end_in_a_row_too() {
    type Change = fn(&mut Room, &str);
    let all: [(&str, Change); 7] = [
        ("unverified", |r, id| r.nodes.iter_mut().find(|p| p.id == id).unwrap().thread = None),
        ("unverified", |r, id| r.nodes.iter_mut().find(|p| p.id == id).unwrap().ready = false),
        ("unverified", |r, id| r.nodes.iter_mut().find(|p| p.id == id).unwrap().pending_resume = true),
        ("listening", |r, id| drop(r.listening.insert(id.into()))),
        ("justWoken", |r, id| { r.woke.insert(id.into(), now() + 24 * 60 * 60_000 - 1); }),
        ("busy", |_, _| ()),
        ("none", |_, _| ()),
    ];
    for (why, change) in all {
        let mut r = team(|_| ());
        let worker = of(&r, Part::Worker);
        give(&mut r, &worker, "Fix it").unwrap();
        change(&mut r, &worker);
        let state = if why == "busy" { ChatState::Unknown } else { ChatState::YourTurn };
        goes_by(&mut r, STILL + 2 * STEP, state, true);
        assert_eq!(named(&r), [What::Open], "{why}");
    }
}

#[test]
fn a_report_that_waits_for_the_orchestrator_is_named_at_its_place() {
    // The team of 2026-12-29: all work done, and the last wake never went.
    let mut r = team(|_| ());
    let worker = of(&r, Part::Worker);
    let key = give(&mut r, &worker, "Fix it").unwrap();
    take(&mut r, &key);
    done(&mut r, &key, None).unwrap();
    assert!(r.items.iter().any(|x| x.kind == "note" && x.status == "sent"));
    goes_by(&mut r, STILL + 2 * STEP, ChatState::YourTurn, false);
    let lead = slot(&r, Part::Lead).slot;
    assert_eq!(r.run.as_ref().unwrap().moment.waits.named, [Still { slot: lead, what: What::Open }]);
    // It reaches the page by itself: the view is another one.
    r.expire(now());
    let version = r.version;
    r.run.as_mut().unwrap().moment.waits.since.values_mut().for_each(|(_, waited)| *waited = STILL);
    r.expire(now());
    assert!(!r.run_view.as_ref().unwrap().still.is_empty() && r.version >= version);
    read(&mut r);
    assert!(r.run_view.as_ref().unwrap().still.is_empty());
}

#[test]
fn what_moves_starts_the_wait_again_and_a_sleeping_computer_doesn_t_count() {
    let mut r = team(|_| ());
    let worker = of(&r, Part::Worker);
    let key = give(&mut r, &worker, "Fix it").unwrap();
    goes_by(&mut r, STILL - STEP, ChatState::YourTurn, false);
    take(&mut r, &key);
    goes_by(&mut r, STILL - STEP, ChatState::YourTurn, false);
    assert!(named(&r).is_empty(), "it took it meanwhile");
    // A night with the lid closed.
    let at = r.run.as_ref().unwrap().moment.waits.looked.unwrap();
    r.states.values_mut().for_each(|(_, a)| *a = at + 8 * 60 * 60_000);
    r.tick_still(at + 8 * 60 * 60_000 - STEP);
    assert!(named(&r).len() <= 1);
    let mut r = team(|_| ());
    let worker = of(&r, Part::Worker);
    give(&mut r, &worker, "Fix it").unwrap();
    goes_by(&mut r, STEP, ChatState::YourTurn, false);
    let at = r.run.as_ref().unwrap().moment.waits.looked.unwrap();
    r.tick_still(at + 8 * 60 * 60_000);
    assert!(named(&r).is_empty());
    // A paused team waits for nobody.
    goes_by(&mut r, STILL + STEP, ChatState::YourTurn, false);
    assert_eq!(named(&r), [What::Open]);
    act(&mut r, Action::PauseRun).unwrap();
    r.tick_still(now());
    assert!(named(&r).is_empty());
}

#[test]
fn a_chat_that_never_opens_or_never_gets_its_message_is_named_and_one_the_person_holds_is_not() {
    for state in [SlotState::ToOpen, SlotState::Opening, SlotState::ToMessage, SlotState::Messaging, SlotState::Held] {
        for why in ["settingUp", "busy", "trust"] {
            let mut r = team(|_| ());
            let place = r.run.as_mut().unwrap().slots.iter_mut().find(|s| s.part == Part::Worker).unwrap();
            (place.state, place.why) = (state, (state == SlotState::Held).then(|| why.into()));
            goes_by(&mut r, STILL + 2 * STEP, ChatState::YourTurn, false);
            let mine = slot(&r, Part::Worker).slot;
            let there = r.run.as_ref().unwrap().moment.waits.named.iter().any(|n| n.slot == mine && n.what == What::Start);
            assert_eq!(there, state != SlotState::Held || why == "busy", "{state:?} {why}");
            // A copy can take long: nobody is called for it before that.
            if state == SlotState::Held && why == "settingUp" {
                assert!(named(&r).is_empty());
                goes_by(&mut r, SLOW - STILL, ChatState::YourTurn, false);
                assert_eq!(named(&r), [What::Copy]);
            }
        }
    }
}

#[test]
fn work_nobody_looks_at_is_named_and_a_check_that_waits_has_longer() {
    for (stage, wait) in [(Stage::Reported, STILL), (Stage::Checking, SLOW), (Stage::Reviewing, STILL), (Stage::Fixing, STILL), (Stage::Done, STILL)] {
        let mut r = team(|_| ());
        let place = slot(&r, Part::Worker).slot;
        r.run.as_mut().unwrap().after.push(After { task: "t".into(), slot: place, stage, ..After::default() });
        goes_by(&mut r, wait - STEP, ChatState::YourTurn, false);
        assert!(named(&r).is_empty(), "{stage:?}");
        goes_by(&mut r, 3 * STEP, ChatState::YourTurn, false);
        assert_eq!(named(&r), [What::Check], "{stage:?}");
    }
}

#[test]
fn a_check_that_runs_is_never_called_still_and_one_in_the_line_is_called_that() {
    let mut r = team(|_| ());
    let place = slot(&r, Part::Worker).slot;
    let task = id();
    r.run.as_mut().unwrap().after.push(After { task: task.clone(), slot: place, stage: Stage::Checking, ..After::default() });
    after::doing(&task, true, false);
    goes_by(&mut r, SLOW - STEP, ChatState::YourTurn, false);
    assert!(named(&r).is_empty());
    goes_by(&mut r, 3 * STEP, ChatState::YourTurn, false);
    assert_eq!(named(&r), [What::Line]);
    // Its turn came: hours of slow steps, each within its own limit.
    after::doing(&task, true, true);
    goes_by(&mut r, 4 * SLOW, ChatState::YourTurn, false);
    assert!(named(&r).is_empty());
    // Nobody has it in hand any more.
    after::doing(&task, false, false);
    goes_by(&mut r, SLOW + 2 * STEP, ChatState::YourTurn, false);
    assert_eq!(named(&r), [What::Check]);
}

#[test]
fn an_orchestrator_that_gave_nothing_is_named_and_so_is_a_team_with_nothing_due() {
    for (given, state, wait, what) in [
        (0, ChatState::YourTurn, NO_PLAN, What::Plan),
        (0, ChatState::Background, STILL, What::Plan),
        (0, ChatState::Unknown, STILL, What::Plan),
        (1, ChatState::Unknown, REST, What::Rest),
    ] {
        let mut r = team(|_| ());
        r.run.as_mut().unwrap().given = given;
        goes_by(&mut r, wait - STEP, state, false);
        assert!(named(&r).is_empty(), "{given} {state:?}");
        goes_by(&mut r, 3 * STEP, state, false);
        assert_eq!(named(&r), [what], "{given} {state:?}");
    }
    // Ready isn't still.
    let mut r = team(|_| ());
    r.run.as_mut().unwrap().given = 1;
    r.run.as_mut().unwrap().moment.lead_free = Some(now() - 60 * 60_000);
    goes_by(&mut r, REST + STEP, ChatState::YourTurn, false);
    assert!(named(&r).is_empty());
}

#[test]
fn the_window_s_reasons_are_the_ones_known_here() {
    let there = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../src/lib/heldReason.ts")).unwrap();
    let list = there.split("REASONS = [").nth(1).unwrap().split(']').next().unwrap();
    let theirs: Vec<&str> = list.split('"').skip(1).step_by(2).collect();
    assert_eq!(theirs, REASONS);
}
