use super::super::tests::fixture;
use super::*;
use crate::kanban::{KanbanColumnId, KanbanStore};
use crate::workspace::KanbanSyncMode;
use tauri::Manager;

/// `a` leads `d`; `b` leads nobody.
fn team() -> Room {
    let mut room = fixture();
    lead(&mut room, "a", "d");
    room
}
fn lead(room: &mut Room, id: &str, to: &str) {
    let links = vec![Member { id: to.into(), tasks: true }];
    room.control(Action::Orchestrate { id: id.into(), topic: "Team work".into(), links }).unwrap();
}
fn cards(n: usize) -> Value {
    (1..=n).map(|n| json!({"title": format!("Card {n}"), "text": format!("Do {n}")})).collect()
}
fn hub(room: Room) -> Hub {
    let hub = Hub::default();
    hub.0.lock().insert("w".into(), room);
    hub
}
/// `a` proposed `n` cards: the hub, the proposal and what the sheet sends.
fn proposed(n: usize) -> (Hub, String, Vec<Pick>) {
    let mut room = team();
    room.propose_cards("a", &cards(n)).unwrap();
    let (key, picks) = sheet(&room);
    (hub(room), key, picks)
}
fn sheet(room: &Room) -> (String, Vec<Pick>) {
    let p = room.proposals.iter().find(|p| p.stage != Stage::Decided).unwrap();
    let pick = |c: &Draft| Pick { id: c.id.clone(), title: c.title.clone(), text: c.text.clone(), area: None };
    (p.id.clone(), p.cards.iter().map(pick).collect())
}
fn act(hub: &Hub, action: Action) -> Result<()> {
    hub.0.lock().get_mut("w").unwrap().control(action)
}
fn stage(hub: &Hub) -> Stage {
    hub.0.lock()["w"].proposals[0].stage
}
fn left(hub: &Hub) -> usize {
    hub.0.lock()["w"].proposals.len()
}
fn view(hub: &Hub) -> Value {
    let known = hub.read_cards("w", "a");
    hub.0.lock()["w"].cards_view("a", &known).unwrap()
}

#[test]
fn a_proposal_waits_and_makes_nothing() {
    let mut room = team();
    let before = room.version;
    let told = room
        .propose_cards("a", &json!([
            {"title": "First", "text": "Do it", "area": "site"}, {"title": "Second", "text": "Then this"},
        ]))
        .unwrap();
    assert_eq!(told["cards"], 2);
    assert!(room.version > before);
    let p = &room.proposals[0];
    assert_eq!((p.stage, p.from.as_str(), p.cleaned), (Stage::Open, "a", false));
    let got: Vec<_> = p.cards.iter().map(|c| (c.title.as_str(), c.text.as_str(), c.area.as_deref(), c.created)).collect();
    assert_eq!(got, [("First", "Do it", Some("site"), false), ("Second", "Then this", None, false)]);
    assert_ne!(p.cards[0].id, p.cards[1].id);
    // Neither a message nor a task.
    assert!(room.items.is_empty());
}

#[test]
fn only_an_orchestrator_proposes_and_only_while_connect_is_on() {
    let mut room = team();
    room.propose_cards("a", &cards(1)).unwrap();
    room.proposals.clear();
    for id in ["b", "d", "nobody"] {
        assert!(room.propose_cards(id, &cards(1)).is_err(), "{id}");
        assert!(room.cards_view(id, &HashMap::new()).is_err(), "{id}");
    }
    room.control(Action::Pause { id: "*".into(), paused: true }).unwrap();
    assert!(room.propose_cards("a", &cards(1)).is_err());
    room.control(Action::Pause { id: "*".into(), paused: false }).unwrap();
    room.control(Action::Enable { enabled: false }).unwrap();
    assert!(room.propose_cards("a", &cards(1)).is_err());
    assert!(room.proposals.is_empty());
}

#[test]
fn every_limit_refuses_the_whole_proposal_and_cuts_nothing() {
    let one = |title: String, text: String| json!([{"title": title, "text": text}]);
    for ok in [cards(1), cards(10), one("é".repeat(120), "x".repeat(4000))] {
        team().propose_cards("a", &ok).unwrap();
    }
    for (what, value) in [
        ("none", json!([])),
        ("eleven", cards(11)),
        ("no list", json!("Card")),
        ("not a card", json!(["Card"])),
        ("long title", one("é".repeat(121), "x".into())),
        ("long text", one("T".into(), "x".repeat(4001))),
        ("empty title", one(" \u{202e}\u{200b} ".into(), "x".into())),
        ("blank title", one("\u{a0}\u{3000}\u{2800}\u{2003}\u{200d}\u{fe0f}".into(), "x".into())),
        ("blank text", one("T".into(), "\u{2800}\n\u{17b4}\u{200c}".into())),
        ("empty text", one("T".into(), "\u{7}".into())),
        ("no text", json!([{"title": "T"}])),
        ("long area", json!([{"title": "T", "text": "x", "area": "a".repeat(65)}])),
        ("another field", json!([{"title": "T", "text": "x", "model": "opus"}])),
        ("all together", (0..9).map(|_| json!({"title": "T", "text": "x".repeat(3900)})).collect()),
        ("one bad of two", json!([{"title": "T", "text": "x"}, {"title": "", "text": "x"}])),
    ] {
        let mut room = team();
        assert!(room.propose_cards("a", &value).is_err(), "{what}");
        assert!(room.proposals.is_empty() && room.proposed.is_empty(), "{what}");
    }
}

#[test]
fn one_waits_at_a_time_and_five_an_hour() {
    let mut room = team();
    for n in 0..5 {
        room.propose_cards("a", &cards(1)).unwrap();
        assert!(room.propose_cards("a", &cards(1)).unwrap_err().contains("hasn't decided"), "{n}");
        let (key, _) = sheet(&room);
        room.control(Action::DismissProposal { id: key }).unwrap();
    }
    assert!(room.propose_cards("a", &cards(1)).unwrap_err().contains("an hour"));
    // Stopping and starting again as the orchestrator doesn't start it over.
    room.control(Action::StopOrchestrating { id: "a".into() }).unwrap();
    lead(&mut room, "a", "d");
    assert!(room.propose_cards("a", &cards(1)).unwrap_err().contains("an hour"));
    room.proposed.iter_mut().for_each(|(_, at)| *at -= HOUR);
    room.propose_cards("a", &cards(1)).unwrap();
}

#[test]
fn what_hides_or_reorders_text_goes_and_the_sheet_says_so() {
    for (from, to) in [
        ("plain, è 日本 👩‍💻 ✌️", "plain, è 日本 👩‍💻 ✌️"),
        ("a\u{202e}b\u{2066}c\u{200f}d\u{61c}e", "abcde"),
        ("a\u{200b}b\u{feff}c\u{2060}d\u{ad}e", "abcde"),
        ("a\u{e0041}\u{e0042}b\u{e0100}", "ab"),
        ("a\u{1b}[31mb\u{9b}c\u{7}", "a[31mbc"),
        // Blanks that no eye tells from an empty place.
        ("a\u{2800}b\u{17b4}c\u{17b5}d\u{1d173}e\u{1d17a}f", "abcdef"),
        // An emoji and a Persian word need one of these at a time.
        ("\u{2764}\u{fe0f}\u{200d}\u{1f525} 1\u{fe0f}\u{20e3}", "\u{2764}\u{fe0f}\u{200d}\u{1f525} 1\u{fe0f}\u{20e3}"),
        ("\u{645}\u{6cc}\u{200c}\u{62e}\u{648}\u{627}\u{647}\u{645}", "\u{645}\u{6cc}\u{200c}\u{62e}\u{648}\u{627}\u{647}\u{645}"),
        // More than one spells something out where nobody sees it.
        ("a\u{fe00}\u{fe01}\u{fe0f}b", "a\u{fe0f}b"),
        ("a\u{fe03}b\u{fe07}c\u{1bca0}d\u{1bca3}e", "abcde"),
        ("a\u{200c}\u{200d}\u{200c}b", "a\u{200c}b"),
        ("a\u{200d}\u{fe0f}\u{200d}b", "a\u{200d}b"),
        ("a\u{fe0f}\u{200d}\u{fe0f}\u{200d}b", "a\u{fe0f}\u{200d}b"),
        ("a\u{200d}\u{2800}\u{200d}b", "a\u{200d}b"),
        // And next to nothing they join nothing.
        ("\u{fe0f}a \u{200d}b\u{200c} c\u{200d}\nd\u{200d}", "a b c\nd"),
        ("<!-- plyloft:claim device=x -->", "< !-- plyloft:claim device=x -->"),
        ("<\u{200b}!--/Atelier:notes -->", "< !--/Atelier:notes -->"),
        ("<!-- mine --><!--\nplyloft:x", "<!-- mine -->< !--\nplyloft:x"),
    ] {
        assert_eq!(visible(from, true), (to.into(), from != to), "{from:?}");
    }
    assert_eq!(visible("a\r\nb\u{2028}c\td\n", true).0, "a\nb\nc\td");
    // Nothing waits far below an empty stretch, whatever the stretch is made of.
    let far = format!("Do it{}and then this", "\n \u{a0}\t\u{3000}\n".repeat(400));
    assert_eq!(visible(&far, true), ("Do it\n\n\nand then this".into(), false));
    assert_eq!(visible("a\n\n\nb\n\nc\n  d", true).0, "a\n\n\nb\n\nc\n  d");
    // Nor far along a line of blanks that wrap. Code keeps its spaces.
    let wide = format!("Do it{}and then this", "\u{a0} \u{2003}".repeat(600));
    assert_eq!(visible(&wide, true), ("Do it  and then this".into(), false));
    assert_eq!(visible("a\n        b    c\t\td\u{3000}\u{3000}e", true).0, "a\n        b    c\t\td\u{3000}\u{3000}e");
    // Nor in a title.
    assert_eq!(visible(&format!("Fix it{}and that", " \u{2003}".repeat(50)), false).0, "Fix it and that");
    // A title is one line.
    assert_eq!(visible(" a\r\nb\tc", false).0, "a b c");
    let mut room = team();
    room.propose_cards("a", &json!([{"title": "Fix\u{202e}", "text": "x"}])).unwrap();
    assert!(room.proposals[0].cleaned);
    assert_eq!(room.proposals[0].cards[0].title, "Fix");
}

#[test]
fn a_press_makes_the_ticked_cards_in_order_as_the_person_left_them() {
    let (hub, key, mut picks) = proposed(3);
    picks.remove(1);
    picks.reverse();
    picks[0].title = "Mine\u{202e}".into();
    picks[1].text = String::new(); // the person may leave it empty
    let mut made = vec![];
    let done = hub
        .create_cards("w", &key, picks.clone(), |c| {
            assert_eq!(stage(&hub), Stage::Creating);
            made.push((c.title.clone(), c.text.clone()));
            Ok(())
        })
        .unwrap();
    assert_eq!(made, [("Mine".into(), "Do 3".into()), ("Card 1".into(), String::new())]);
    assert_eq!(done, Outcome { created: vec![picks[1].id.clone(), picks[0].id.clone()], failed: None, following: 0, waiting: 0 });
    assert_eq!(stage(&hub), Stage::Decided);
    // No text is kept once it's decided.
    assert!(hub.0.lock()["w"].proposals[0].cards.iter().all(|c| c.text.is_empty()));
}

#[test]
fn the_window_sees_each_card_as_it_is_made() {
    let (hub, key, picks) = proposed(3);
    let count = || {
        let rooms = hub.0.lock();
        (rooms["w"].proposals[0].cards.iter().filter(|c| c.created).count(), rooms["w"].version)
    };
    let mut seen = vec![count()];
    hub.create_cards("w", &key, picks, |_| {
        seen.push(count());
        Ok(())
    })
    .unwrap();
    assert_eq!(seen.iter().map(|s| s.0).collect::<Vec<_>>(), [0, 0, 1, 2]);
    assert!(seen.windows(2).all(|w| w[0].1 < w[1].1), "{seen:?}");
}

#[test]
fn a_second_press_makes_nothing() {
    let (hub, key, picks) = proposed(2);
    let mut again = vec![];
    hub.create_cards("w", &key, picks.clone(), |_| {
        // While the first one is under way.
        again.push(hub.create_cards("w", &key, picks.clone(), |_| panic!("made twice")).unwrap_err());
        again.push(act(&hub, Action::DismissProposal { id: key.clone() }).unwrap_err());
        Ok(())
    })
    .unwrap();
    assert_eq!(again.len(), 4);
    assert!(again[0].contains("already being created"), "{again:?}");
    let after = hub.create_cards("w", &key, picks, |_| panic!("made twice")).unwrap_err();
    assert!(after.contains("already decided"), "{after}");
    assert!(act(&hub, Action::DismissProposal { id: key }).is_err());
}

#[test]
fn a_failure_half_way_stops_there_and_the_next_press_makes_only_the_rest() {
    let (hub, key, picks) = proposed(4);
    let mut tried = vec![];
    let half = hub
        .create_cards("w", &key, picks.clone(), |c| {
            tried.push(c.id.clone());
            if tried.len() == 3 { Err("The disk is full.".into()) } else { Ok(()) }
        })
        .unwrap();
    // The fourth isn't tried: the order would change.
    assert_eq!(tried.len(), 3);
    assert_eq!(half.created, tried[..2]);
    assert_eq!(half.failed, Some(Failure { id: picks[2].id.clone(), reason: "The disk is full.".into() }));
    assert_eq!(stage(&hub), Stage::Open);
    let mut rest = vec![];
    // The sheet may send them all again.
    let done = hub
        .create_cards("w", &key, picks.clone(), |c| {
            rest.push(c.id.clone());
            Ok(())
        })
        .unwrap();
    assert_eq!(rest, [picks[2].id.clone(), picks[3].id.clone()]);
    assert_eq!((done.created.len(), done.failed), (4, None));
}

#[test]
fn giving_up_on_the_rest_keeps_following_what_was_made() {
    let (hub, key, picks) = proposed(2);
    let mut first = true;
    hub.create_cards("w", &key, picks, |_| if std::mem::take(&mut first) { Ok(()) } else { Err("no".into()) }).unwrap();
    act(&hub, Action::DismissProposal { id: key }).unwrap();
    let said = view(&hub);
    assert_eq!((&said["cards"][0]["state"], &said["cards"][1]["state"]), (&json!("unknown"), &json!("notCreated")));
}

#[test]
fn a_crash_while_creating_leaves_it_open_with_what_was_made() {
    let (hub, key, picks) = proposed(2);
    let mut n = 0;
    let crash = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _ = hub.create_cards("w", &key, picks.clone(), |_| {
            n += 1;
            if n == 2 {
                panic!("gone")
            }
            Ok(())
        });
    }));
    assert!(crash.is_err());
    assert_eq!(stage(&hub), Stage::Open);
    let done = hub
        .create_cards("w", &key, picks.clone(), |c| {
            assert_eq!(c.id, picks[1].id);
            Ok(())
        })
        .unwrap();
    assert_eq!(done.created.len(), 2);
}

#[test]
fn a_press_with_something_else_in_it_is_refused_whole() {
    let (hub, key, picks) = proposed(2);
    let with = |change: &dyn Fn(&mut Vec<Pick>)| {
        let mut p = picks.clone();
        change(&mut p);
        p
    };
    for (what, bad) in [
        ("nothing ticked", vec![]),
        ("a card of nobody's", with(&|p| p[1].id = "other".into())),
        ("the same card twice", with(&|p| p[1].id = p[0].id.clone())),
        ("no title", with(&|p| p[0].title = " ".into())),
        ("long title", with(&|p| p[1].title = "x".repeat(121))),
        ("long text", with(&|p| p[1].text = "x".repeat(4001))),
    ] {
        assert!(hub.create_cards("w", &key, bad, |_| panic!("made")).is_err(), "{what}");
        assert_eq!(stage(&hub), Stage::Open, "{what}");
    }
    assert!(hub.create_cards("elsewhere", &key, picks.clone(), |_| panic!("made")).is_err());
    assert!(hub.create_cards("w", "gone", picks, |_| panic!("made")).is_err());
}

#[test]
fn a_proposal_goes_with_its_orchestrator_and_with_connect() {
    for (what, end) in [
        ("no longer the orchestrator", Action::StopOrchestrating { id: "a".into() }),
        ("Connect off", Action::Enable { enabled: false }),
    ] {
        let (hub, key, picks) = proposed(1);
        act(&hub, end).unwrap();
        assert_eq!(left(&hub), 0, "{what}");
        let refused = hub.create_cards("w", &key, picks, |_| panic!("made")).unwrap_err();
        assert!(refused.contains("Nothing was created"), "{what}: {refused}");
    }
    // The chat closed, or its conversation can't be verified any more.
    let (hub, _, _) = proposed(1);
    hub.0.lock().get_mut("w").unwrap().remove("a");
    assert_eq!(left(&hub), 0);
    let (hub, _, _) = proposed(1);
    {
        let mut rooms = hub.0.lock();
        let room = rooms.get_mut("w").unwrap();
        room.nodes[0].capable = false;
        room.changed();
    }
    assert_eq!(left(&hub), 0);
    // Pausing only keeps it for later.
    let (hub, _, _) = proposed(1);
    act(&hub, Action::Pause { id: "*".into(), paused: true }).unwrap();
    assert_eq!(left(&hub), 1);
}

/// Continue on puts another chat in the terminal, and a chat can stop being
/// verified: nobody pressed anything about the proposal, so it is said.
#[test]
fn a_proposal_that_goes_by_itself_leaves_word_without_its_text() {
    let lost = |hub: &Hub| hub.0.lock()["w"].lost.clone();
    let unverify = |hub: &Hub| {
        let mut rooms = hub.0.lock();
        let room = rooms.get_mut("w").unwrap();
        room.nodes[0].capable = false;
        room.changed();
        room.changed();
    };
    let gone = |hub: &Hub| hub.0.lock().get_mut("w").unwrap().remove("a");
    for (unverified, end) in [(false, &gone as &dyn Fn(&Hub)), (true, &unverify)] {
        let (hub, key, _) = proposed(3);
        hub.0.lock().get_mut("w").unwrap().nodes[0].name = Some("Lead".into());
        end(&hub);
        let said = lost(&hub);
        assert_eq!(said.len(), 1);
        let l = &said[0];
        assert_eq!((l.id.as_str(), l.from.as_str(), l.name.as_deref(), l.cards, l.unverified), (key.as_str(), "a", Some("Lead"), 3, unverified));
        let sent = serde_json::to_string(&*hub.0.lock()["w"].lost).unwrap();
        assert!(!sent.contains("Card 1") && !sent.contains("Do 1"), "{sent}");
        // Until the person has seen it.
        act(&hub, Action::DismissProposal { id: key }).unwrap();
        assert!(lost(&hub).is_empty());
    }
    // What the person ended in Connect they know, and what is decided is over.
    for end in [Action::StopOrchestrating { id: "a".into() }, Action::Enable { enabled: false }] {
        let (hub, _, _) = proposed(1);
        act(&hub, end).unwrap();
        assert!(lost(&hub).is_empty());
    }
    let (hub, key, _) = proposed(1);
    act(&hub, Action::DismissProposal { id: key }).unwrap();
    gone(&hub);
    assert!(lost(&hub).is_empty());
    // Only the cards that weren't made, and the word goes with Connect.
    let (hub, key, picks) = proposed(2);
    let mut first = true;
    hub.create_cards("w", &key, picks, |_| if std::mem::take(&mut first) { Ok(()) } else { Err("no".into()) }).unwrap();
    gone(&hub);
    assert_eq!(lost(&hub)[0].cards, 1);
    act(&hub, Action::Enable { enabled: false }).unwrap();
    assert!(lost(&hub).is_empty());
}

#[test]
fn a_press_already_made_is_finished_when_the_chat_goes_meanwhile() {
    let (hub, key, picks) = proposed(3);
    let mut made = 0;
    let done = hub
        .create_cards("w", &key, picks, |_| {
            if made == 0 {
                act(&hub, Action::Enable { enabled: false }).unwrap();
            }
            made += 1;
            Ok(())
        })
        .unwrap();
    assert_eq!((made, done.created.len(), done.failed), (3, 3, None));
    assert_eq!(left(&hub), 0);
}

fn card(id: &str, change: impl FnOnce(&mut KanbanCard)) -> KanbanCard {
    let mut card = KanbanCard::new(id.into(), "w".into(), "Secret title".into(), Some("secret notes".into()), KanbanColumnId::Todo);
    change(&mut card);
    card
}

#[test]
fn cards_says_fixed_words_of_its_own_cards_with_the_title_it_gave() {
    let (hub, key, mut picks) = proposed(3);
    picks.pop();
    picks[0].title = "Private rename".into();
    let ids: Vec<String> = picks.iter().map(|p| p.id.clone()).collect();
    let asked: Arc<Mutex<Vec<String>>> = Arc::default();
    let seen = asked.clone();
    hub.follow_cards(Box::new(move |ws, ids| {
        assert_eq!(ws, "w");
        *seen.lock() = ids.to_vec();
        ids.iter().map(|id| (id.clone(), card_words(&card(id, |_| {})))).collect()
    }));
    let waiting = view(&hub);
    assert_eq!(waiting["cards"].as_array().unwrap().len(), 3);
    assert!(waiting["cards"].as_array().unwrap().iter().all(|c| c["state"] == "waitingForUser"));
    assert!(asked.lock().is_empty());
    hub.create_cards("w", &key, picks, |_| Ok(())).unwrap();
    let said = view(&hub);
    // Only the ones made from it are ever looked up.
    assert_eq!(*asked.lock(), ids);
    let cards = said["cards"].as_array().unwrap();
    assert_eq!((&cards[0]["title"], &cards[0]["state"], &cards[0]["titleEdited"]), (&json!("Card 1"), &json!("notStarted"), &json!(true)));
    assert_eq!((&cards[1]["title"], &cards[1]["titleEdited"]), (&json!("Card 2"), &json!(false)));
    assert_eq!(cards[2]["state"], "notCreated");
    for hidden in ["Private", "Secret", "secret", &ids[0]] {
        assert!(!said.to_string().contains(hidden), "{hidden}: {said}");
    }
}

#[test]
fn another_orchestrator_sees_none_of_them() {
    let (hub, _, _) = proposed(2);
    let mut rooms = hub.0.lock();
    let room = rooms.get_mut("w").unwrap();
    lead(room, "b", "f");
    assert_eq!(room.cards_view("b", &HashMap::new()).unwrap()["cards"], json!([]));
    room.propose_cards("b", &cards(1)).unwrap(); // its own turn
    assert_eq!(room.cards_view("a", &HashMap::new()).unwrap()["cards"].as_array().unwrap().len(), 2);
}

#[test]
fn the_longest_answer_fits_one_reply() {
    let mut room = team();
    let long: Value = (0..10).map(|_| json!({"title": "\"".repeat(120), "text": "x"})).collect();
    for _ in 0..8 {
        room.proposed.clear();
        room.propose_cards("a", &long).unwrap();
        let (key, picks) = sheet(&room);
        let hub = hub(std::mem::take(&mut room));
        hub.create_cards("w", &key, picks, |_| Ok(())).unwrap();
        room = hub.0.lock().remove("w").unwrap();
    }
    room.proposed.clear();
    room.propose_cards("a", &long).unwrap();
    // All are on the Map; the answer has the five decided last, and the one that waits.
    assert_eq!(room.proposals.len(), 9);
    let words = card_words(&card("x", |c| {
        c.pr_url = Some("https://github.com/o/r/pull/123456".into());
        c.pr = Some(crate::pr_status::PrStatus::opened(123456, 0));
    }));
    let known = room.proposals.iter().flat_map(|p| &p.cards).map(|c| (c.id.clone(), words.clone())).collect();
    let view = room.cards_view("a", &known).unwrap();
    assert_eq!(view["cards"].as_array().unwrap().len(), 60);
    let reply = json!({"ok": true, "text": view.to_string()}).to_string().len();
    assert!(reply < 48 * 1024, "{reply}");
}

#[test]
fn a_cards_state_is_in_fixed_words_only() {
    use crate::kanban::{BuilderReview, VerifyStatus};
    use crate::pr_status::{PrChecks, PrState, PrStatus};
    assert_eq!(
        card_words(&card("c", |_| {})),
        json!({"state": "notStarted", "checks": "none", "review": "none", "pullRequest": null})
    );
    let reviewed = |status: &str, verdict: Option<&str>, snapshot: u32| {
        card("c", |c| {
            c.column_id = KanbanColumnId::InProgress;
            c.verify_status = VerifyStatus::Failed;
            let builder = json!({"vendor": "claude", "snapshots": [{"n": 2, "sha": "secret", "at": 1}]});
            let mut builder: crate::kanban::BuilderState = serde_json::from_value(builder).unwrap();
            builder.review = Some(BuilderReview {
                snapshot_n: snapshot,
                status: status.into(),
                verdict: verdict.map(str::to_owned),
                excerpt: Some("secret".into()),
                ..Default::default()
            });
            c.builder = Some(builder);
        })
    };
    for (status, verdict, snapshot, word) in [
        ("running", None, 2, "running"),
        ("done", Some("approve"), 2, "approved"),
        ("done", Some("changes_requested"), 2, "changesRequested"),
        ("done", Some("approve"), 1, "olderVersion"),
        ("done", Some("incomplete"), 2, "incomplete"),
        ("done", Some("anything: secret"), 2, "incomplete"),
        ("skipped", None, 2, "skipped"),
        ("failed", None, 2, "failed"),
        ("secret", None, 2, "unknown"),
    ] {
        let said = card_words(&reviewed(status, verdict, snapshot));
        assert_eq!((&said["review"], &said["checks"], &said["state"]), (&json!(word), &json!("failed"), &json!("inProgress")));
        assert!(!said.to_string().contains("secret"));
    }
    let shipped = |state| {
        card("c", |c| {
            c.pr_url = Some("https://github.com/secret/secret/pull/7".into());
            c.review_status = Some(crate::kanban::ReviewStatus::Merged);
            c.column_id = KanbanColumnId::Complete;
            c.pr = Some(PrStatus { state, checks: PrChecks::Passing, ..PrStatus::opened(7, 0) });
        })
    };
    let open = card_words(&shipped(PrState::Open));
    assert_eq!(open["pullRequest"], json!({"number": 7, "state": "open", "checks": "passing"}));
    // Sent isn't done, and closed without merging isn't either.
    assert_eq!(open["state"], "inPullRequest");
    assert_eq!(card_words(&shipped(PrState::Closed))["state"], "pullRequestClosed");
    assert_eq!(card_words(&shipped(PrState::Merged))["state"], "done");
    assert_eq!(card_words(&card("c", |c| c.archived = true))["state"], "archived");
}

// The road every new card takes, on a real board.
type App = tauri::App<tauri::test::MockRuntime>;
fn app(mode: &str) -> (tempfile::TempDir, App) {
    app_on(mode, crate::license::PlanCase::Free)
}
fn app_on(mode: &str, plan: crate::license::PlanCase) -> (tempfile::TempDir, App) {
    let dir = tempfile::tempdir().unwrap();
    let config = dir.path().to_owned();
    let workspace = json!({"id": "w", "name": "W", "cwd": config, "createdAt": 1, "lastOpenedAt": 1, "openFiles": [],
        "activeFile": null, "kanbanSyncMode": mode, "githubOwnerRepo": "o/r"});
    std::fs::write(config.join("workspaces.json"), json!({"workspaces": [workspace], "activeId": "w"}).to_string()).unwrap();
    let app = tauri::test::mock_builder()
        .manage(KanbanStore::new(config.clone()).unwrap())
        .manage(crate::settings::SettingsStore::new(config.clone()).unwrap())
        .manage(crate::workspace::WorkspaceStore::new(config.clone()).unwrap())
        .manage(crate::license::LicenseStore::for_plan_test(config.clone(), plan))
        .manage(crate::project_config::ProjectConfigStore::new(config).unwrap())
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    (dir, app)
}
/// The boards a sheet can be opened on.
fn here() -> Board {
    Board { mode: KanbanSyncMode::Local, repo: None }
}
fn on(repo: &str) -> Board {
    Board { mode: KanbanSyncMode::GitHubIssues, repo: Some(repo.into()) }
}
fn pick(id: &str, area: Option<&str>) -> Pick {
    Pick { id: id.into(), title: "T".into(), text: "Brief".into(), area: area.map(str::to_owned) }
}

#[test]
fn a_card_lands_as_any_new_one_and_nothing_starts() {
    let (_dir, app) = app("local");
    let app = app.handle();
    make_card(app, "w", &here(), &pick("c1", None)).unwrap();
    make_card(app, "w", &here(), &Pick { text: String::new(), ..pick("c2", None) }).unwrap();
    let store = app.state::<KanbanStore>();
    let board = store.load("w").unwrap();
    assert_eq!(board.len(), 2);
    assert!(board[0].created_at < board[1].created_at, "the order of the sheet");
    assert_eq!((board[0].notes.as_deref(), board[1].notes.as_deref()), (Some("Brief"), None));
    for c in &board {
        assert_eq!(c.column_id, KanbanColumnId::Todo);
        assert!(c.builder.is_none() && c.worktree_path.is_none());
    }
    // Made by a press whose answer was lost: found, not made again.
    make_card(app, "w", &here(), &pick("c1", None)).unwrap();
    assert_eq!(store.load("w").unwrap().len(), 2);
    // What the orchestrator may follow: these, and one that was deleted.
    let read = read_board(app);
    let known = read("w", &["c1".into(), "gone".into()]);
    assert_eq!((&known["c1"]["state"], &known["gone"]["state"]), (&json!("notStarted"), &json!("removed")));
}

#[test]
fn a_board_that_changed_since_the_sheet_makes_nothing() {
    crate::github::take_test_gh_invocations();
    let (_dir, app) = app("local");
    let app = app.handle();
    assert!(make_card(app, "w", &here(), &pick("c", Some("gone"))).unwrap_err().contains("gone"));
    assert!(make_card(app, "removed", &here(), &pick("c", None)).unwrap_err().contains("project"));
    // The sheet named a repository, and now the board is only here.
    assert!(make_card(app, "w", &on("o/r"), &pick("c", None)).unwrap_err().contains("board changed"));
    assert!(app.state::<KanbanStore>().load("w").unwrap().is_empty());
    let (_dir, app) = self::app("githubIssues");
    let app = app.handle();
    // The sheet didn't say that issues are created, or named another place.
    for said in [here(), on("o/other"), Board { repo: None, ..on("") }, Board { repo: Some("o/r".into()), ..here() }] {
        assert!(make_card(app, "w", &said, &pick("c", None)).unwrap_err().contains("board changed"));
    }
    // The plan's rule for a board on GitHub Issues.
    assert!(make_card(app, "w", &on("o/r"), &pick("c", None)).unwrap_err().contains("Team"));
    assert!(app.state::<KanbanStore>().load("w").unwrap().is_empty());
    assert!(crate::github::take_test_gh_invocations().is_empty());
}

/// One issue for each card in the repository the sheet named, and nothing
/// else written there.
#[test]
fn on_a_github_board_each_card_gets_its_issue_and_no_more() {
    let (_dir, app) = app_on("githubIssues", crate::license::PlanCase::TeamMatching);
    let app = app.handle();
    crate::github::take_test_gh_invocations();
    crate::github::set_test_gh_responses((41..=42).map(|n| Ok(format!("https://github.com/o/r/issues/{n}"))).collect());
    for id in ["c1", "c2"] {
        make_card(app, "w", &on("o/r"), &pick(id, None)).unwrap();
    }
    let calls = crate::github::take_test_gh_invocations();
    crate::github::clear_test_gh_responses();
    assert_eq!(calls.len(), 2, "{calls:?}");
    assert!(calls.iter().all(|c| format!("{c:?}").contains("\"issue\", \"create\"")), "{calls:?}");
    assert_eq!(issues_left(app, "w", &on("o/r"), &["c1".into(), "c2".into()]), (0, 0));
    // GitHub didn't answer: the card is there, and its issue comes later.
    crate::github::set_test_gh_responses(vec![Err("offline".into())]);
    make_card(app, "w", &on("o/r"), &pick("c3", None)).unwrap();
    crate::github::take_test_gh_invocations();
    crate::github::clear_test_gh_responses();
    assert_eq!(issues_left(app, "w", &on("o/r"), &["c2".into(), "c3".into()]), (0, 1));
    assert_eq!(issues_left(app, "w", &here(), &["c3".into()]), (0, 0));
    let mut board = app.state::<KanbanStore>().load("w").unwrap();
    board.pop();
    assert_eq!(board.iter().map(|c| c.gh_issue_number).collect::<Vec<_>>(), [Some(41), Some(42)]);
}
