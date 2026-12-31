//! What a chat or a person may write in Connect: the line ends of Windows are
//! taken as any other, and a refusal says what to correct.
use super::tests::{fixture, link};
use super::*;

/// As PowerShell prints them; a progress line ends in `\r` alone. All of it
/// can come from a command, tabs, a BOM and a last line end included.
const SAID: &str = "\u{feff}one\r\ntwo\rthree\t3\r\n\r\n";
const KEPT: &str = "\u{feff}one\ntwo\nthree\t3";

fn lead(r: &mut Room, topic: &str) -> Result<()> {
    let links = vec![team::Member { id: "d".into(), tasks: true }];
    r.control(Action::Orchestrate { id: "a".into(), topic: topic.into(), links })
}
fn led() -> Room {
    let mut r = fixture();
    lead(&mut r, "Team work").unwrap();
    r
}
fn task(r: &mut Room) -> String {
    let key = r.assign("a", vec!["d".into()], "Fix it").unwrap()[0].0.clone();
    Room::task_received(r.items.iter_mut().find(|x| x.id == key).unwrap());
    r.report_task("d", &key, "accepted", "Mine", None).unwrap();
    key
}
fn linked() -> Room {
    let mut r = fixture();
    link(&mut r, "d", "a", None);
    r
}
fn asked(r: &mut Room, text: &str, revision: &str) -> Result<String> {
    r.post("d".into(), vec!["a".into()], text.into(), revision.into(), true, true)
}

/// Every way in, with what the room then holds.
fn ways(text: &str) -> Vec<(&'static str, Result<String>)> {
    let mut all = vec![];
    let mut r = led();
    let key = task(&mut r);
    all.push(("report on a task", r.report_task("d", &key, "completed", text, None).map(|()| {
        let task = r.items.iter().find(|x| x.id == key).unwrap();
        assert_eq!((task.status, r.items[0].text.ends_with(KEPT)), ("completed", true), "the note to the orchestrator");
        task.progress.last().unwrap().text.clone()
    })));
    let mut r = led();
    all.push(("assign", r.assign("a", vec!["d".into()], text).map(|_| r.items[0].text.clone())));
    let mut r = linked();
    all.push(("send", r.post("d".into(), vec!["a".into()], text.into(), String::new(), false, true).map(|_| r.items[0].text.clone())));
    let mut r = linked();
    all.push(("ask", asked(&mut r, text, "task-1").map(|_| r.items[0].text.clone())));
    let mut r = linked();
    let key = asked(&mut r, "Question", "task-1").unwrap();
    r.items[0].received.push("a".into());
    all.push(("reply", r.review(&key, "a".into(), true, text.into(), true).map(|()| r.items[0].reviews[0].text.clone())));
    let mut r = linked();
    let key = asked(&mut r, "Question", "task-1").unwrap();
    (r.items[0].status, r.items[0].held, r.items[0].reportable) = ("approved", false, true);
    all.push(("report on a request", r.report("d", &key, "resumed".into(), text.into()).map(|_| r.items.last().unwrap().progress[0].text.clone())));
    let mut r = Room::default();
    let consent = serde_json::json!({"goal": text, "lead": {"provider": "Claude"}, "workers": [{"provider": "Claude"}], "reviewer": null,
        "place": "copies", "limits": {"extra": 0, "wakes": 20, "hours": 4, "rounds": 2}, "checks": true});
    let start = Action::StartRun { consent: serde_json::from_value(consent).unwrap() };
    all.push(("goal", r.control(start).map(|()| r.run.as_ref().unwrap().goal.clone())));
    all
}

#[test]
fn a_text_with_the_line_ends_of_windows_is_taken_and_kept_without_them() {
    for (way, kept) in ways(SAID) {
        assert_eq!(kept.as_deref(), Ok(KEPT), "{way}");
    }
}

#[test]
fn the_line_ends_of_windows_do_not_count_against_the_limit() {
    let mut r = led();
    let key = task(&mut r);
    let rows = |n: usize| vec!["é"; n].join("\r\n");
    assert_eq!((rows(667).len(), rows(667).replace('\r', "").len()), (2666, 2000));
    let long = r.report_task("d", &key, "completed", &rows(668), None).unwrap_err();
    assert_eq!(long, "The text has 2003 bytes and can have at most 2000. Shorten it and try again.");
    r.report_task("d", &key, "completed", &rows(667), None).unwrap();
}

#[test]
fn a_refused_text_says_what_to_correct_and_the_next_try_is_taken() {
    for (text, said) in [
        ("one\r\n\x1b[31mred", "Terminal control characters can’t be in the text (U+001B, line 2). Remove them and try again."),
        ("a\u{9b}2J", "Terminal control characters can’t be in the text (U+009B, line 1). Remove them and try again."),
        ("bell\u{7}", "Terminal control characters can’t be in the text (U+0007, line 1). Remove them and try again."),
        ("ab\u{8}c", "Terminal control characters can’t be in the text (U+0008, line 1). Remove them and try again."),
        (" \r\n", "The text is empty. Write it and try again."),
    ] {
        for (way, kept) in ways(text) {
            let said = if way == "goal" { said.replace("the text", "the goal").replace("The text", "The goal") } else { said.to_owned() };
            assert_eq!(kept.unwrap_err(), said, "{way}, {text:?}");
        }
    }
    let mut r = led();
    let key = task(&mut r);
    let before = r.version;
    r.report_task("d", &key, "completed", "\x1b[2J", None).unwrap_err();
    assert_eq!(r.version, before);
    r.report_task("d", &key, "completed", "done", None).unwrap();
}

#[test]
fn a_refusal_names_what_it_is_about() {
    let mut r = linked();
    assert!(asked(&mut r, "Question", " ").unwrap_err().starts_with("The revision is empty."));
    let topic = r.post_scoped("d".into(), vec!["a".into()], "Q".into(), "r".into(), true, true, Some("\x1b"));
    assert!(topic.unwrap_err().contains("can’t be in the topic"));
    // These are one line, and stay one.
    assert!(lead(&mut fixture(), "Team\r\nwork").unwrap_err().contains("single-line topic"));
    let role = |role: &str| fixture().control(Action::Role { id: "a".into(), role: Some(role.into()) }).unwrap_err();
    assert!(role("One\rtwo").contains("single-line role"));
    assert!(role(&"x".repeat(181)).starts_with("The role has 181 bytes"));
    let name = fixture().control(Action::Names { names: [("a".to_string(), Some("\u{7}".to_string()))].into() });
    assert!(name.unwrap_err().contains("can’t be in the name"));
}
