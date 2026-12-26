//! A secret in a message never shows in a result, wherever the words looked
//! for are: the real cut (`fold.rs`), then the window's real mask and cut
//! (`src/test/conversationShown.ts`, run with Node).

use super::fold::{Query, WHOLE_CHARS};
use std::io::Write;
use std::path::Path;
use std::process::Stdio;

/// What the window shows of each message for `query`.
fn shown(messages: &[String], query: &str) -> Vec<String> {
    let cut: Vec<_> = messages
        .iter()
        .map(|m| {
            let e = Query::new(query).unwrap().around(m);
            (e.text, query, e.more_before, e.more_after)
        })
        .collect();
    let mut node = crate::platform::new_command("node")
        .args(["--experimental-strip-types", "--no-warnings", "src/test/conversationShown.ts"])
        .current_dir(Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("this test needs Node");
    node.stdin.take().unwrap().write_all(&serde_json::to_vec(&cut).unwrap()).unwrap();
    let out = node.wait_with_output().unwrap();
    assert!(out.status.success());
    let shown: Vec<String> = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(shown.len(), messages.len());
    shown
}

/// Any six characters in a row of `secret` in `line`.
fn part_of<'a>(line: &str, secret: &'a str) -> Option<&'a str> {
    let at: Vec<usize> = secret.char_indices().map(|(i, _)| i).chain([secret.len()]).collect();
    at.windows(7).map(|w| &secret[w[0]..w[6]]).find(|part| line.contains(part))
}

#[test]
fn a_secret_whose_name_is_far_from_the_words_stays_hidden() {
    let key = format!("sk-ant-{}", "a1B2c3D4".repeat(40));
    let cookie = format!("{}; theme=dark; sid=ab12cd34; pin=998877", "a=1234; ".repeat(60));
    let pem: String = (0..60).map(|i| format!("MIIEabcdefgh{i:02}ijklmnop\n")).collect();
    let phrase = "correct horse battery staple ".repeat(30);
    let cases: Vec<(String, Vec<&str>)> = vec![
        (format!("curl https://x.test -H 'Cookie: {cookie}' --compressed deploy"), vec!["ab12cd34", "998877"]),
        (format!("DB password: hunter2\n{}deploy", "x      \n        ".repeat(40)), vec!["hunter2"]),
        (format!("DB password: hunter2 {}{key} deploy", "a ".repeat(20)), vec!["hunter2", &key]),
        (format!("password: \"{phrase}\" deploy"), vec!["correct horse"]),
        (format!("password: \"{}\" deploy", phrase.replace(' ', "\n")), vec!["battery"]),
        (format!("-----BEGIN RSA PRIVATE\x20KEY-----\n{pem}-----END RSA PRIVATE\x20KEY-----\ndeploy"), vec!["ijklmnop"]),
        (format!("deploy to postgres://admin:{}@db.test/x", "pw7-".repeat(120)), vec!["pw7-pw7-"]),
        // Longer than what is ever sent whole.
        (format!("password: \"{}\" deploy {}", phrase.repeat(30), "word ".repeat(9000)), vec!["correct horse"]),
        (format!("{} -----BEGIN PRIVATE\x20KEY-----\n{}\n-----END PRIVATE\x20KEY----- deploy", "word ".repeat(5000), pem.repeat(20)), vec!["ijklmnop"]),
        (format!("Cookie: {}\ndeploy {}", cookie.repeat(40), "word ".repeat(5000)), vec!["ab12cd34"]),
        (format!("Cookie: {} deploy {}", cookie.repeat(40), "word ".repeat(5000)), vec!["ab12cd34"]),
    ];
    let lines = shown(&cases.iter().map(|(m, _)| m.clone()).collect::<Vec<_>>(), "deploy");
    let leaks: Vec<_> = cases
        .iter()
        .zip(&lines)
        .enumerate()
        .filter_map(|(i, ((_, secrets), line))| secrets.iter().find_map(|s| part_of(line, s)).map(|part| (i, part, line)))
        .collect();
    assert!(leaks.is_empty(), "{leaks:#?}");
    // Hiding everything would pass too: the words themselves are there.
    for i in (0..cases.len()).filter(|i| *i != 10) {
        assert!(lines[i].contains("deploy"), "{i}: {}", lines[i]);
    }
}

/// The cut of a very long message falls on every character of what opens a
/// secret, and just before and after it.
#[test]
fn a_cut_inside_what_opens_a_secret_hides_it_too() {
    let value = "Qz7kfm2w ".repeat(1_400);
    let mut messages = Vec::new();
    for (open, close) in [
        ("-----BEGIN EC PRIVATE\x20KEY-----\n", "\n-----END EC PRIVATE\x20KEY-----\n"),
        ("\"my_password\" : \"", "\", "),
        ("run --api-key  '", "' "),
        ("{\\\"token\\\": \\\"", "\\\"} "),
        ("Set-Cookie: ", "\n"),
        ("sshpass -p \"", "\" "),
    ] {
        for into in 0..open.len() + 6 {
            // The value is longer than half a message, so with this many
            // characters of it the cut is `into` characters in the opening.
            let kept = WHOLE_CHARS / 2 + into - open.len() - close.len();
            messages.push(format!("{}{open}{}{close}deploy {}", "word ".repeat(100), &value[..kept], "word ".repeat(5_000)));
        }
    }
    let lines = shown(&messages, "deploy");
    let leaks: Vec<_> = lines.iter().enumerate().filter(|(_, l)| part_of(l, "Qz7kfm2w").is_some()).collect();
    assert!(leaks.is_empty(), "{leaks:#?}");
    assert!(lines.iter().all(|l| l.contains("deploy")));
}

/// Numbers that look random and are the same at every run.
struct Dice(u64);
impl Dice {
    fn to(&mut self, n: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % n as u64) as usize
    }
    fn of<'a>(&mut self, all: &[&'a str]) -> &'a str {
        all[self.to(all.len())]
    }
    /// Six letters or digits at least, never part of the text around.
    fn value(&mut self, len: usize) -> String {
        (0..len).map(|i| if i % 6 == 0 { 'Q' } else { b"abcdefghjkmnpqrstuvwxyz23456789"[self.to(31)] as char }).collect()
    }
}

/// Text with a secret in it, and the secret.
fn a_secret(dice: &mut Dice, long: bool) -> (String, String) {
    let size = if long { 2_000 + dice.to(14_000) } else { 8 + dice.to(700) };
    let short = 8 + dice.to(30);
    let kind = dice.to(9);
    let v = dice.value(if kind < 4 { size } else { short });
    let words = |sep: &str| v.as_bytes().chunks(9).map(|c| std::str::from_utf8(c).unwrap()).collect::<Vec<_>>().join(sep);
    match kind {
        0 => { let v = words("; k="); (format!("Cookie: k={v}\n"), v) }
        1 => { let v = words(" "); (format!("\"password\": \"{v}\", "), v) }
        2 => { let v = words("\n"); (format!("API_SECRET='{v}' "), v) }
        3 => { let v = words("\n"); (format!("-----BEGIN EC PRIVATE\x20KEY-----\n{v}\n-----END EC PRIVATE\x20KEY-----\n"), v) }
        4 => (format!("DB password: {v} "), v),
        5 => (format!("run --token {v} "), v),
        6 => (format!("Authorization: Bearer {v} "), v),
        7 => (format!("https://me:{v}@host.test/ "), v),
        _ => (format!("{{\\\"token\\\": \\\"{v}\\\"}} "), v),
    }
}

#[test]
fn a_secret_stays_hidden_wherever_the_words_are() {
    let mut dice = Dice(0x5eed_1188);
    let filler = ["word ", "è già ", "a      ", "\n", "\n\n   ", "the build 🙂 ", "x\t", "· ", "one-two "];
    let (mut messages, mut secrets) = (Vec::new(), Vec::new());
    for i in 0..1_500 {
        let long = i % 5 == 0;
        let mut parts: Vec<String> = Vec::new();
        let mut hidden = Vec::new();
        for _ in 0..2 + dice.to(4) {
            let words = if long { dice.to(2_500) } else { dice.to(90) };
            parts.push((0..words).map(|_| dice.of(&filler)).collect());
            let (text, value) = a_secret(&mut dice, long);
            parts.push(text);
            hidden.push(value);
        }
        parts.push((0..dice.to(60)).map(|_| dice.of(&filler)).collect());
        parts.insert(dice.to(parts.len() + 1), " deploy ".into());
        messages.push(parts.concat());
        secrets.push(hidden);
    }
    assert!(messages.iter().filter(|m| m.chars().count() > 20_000).count() > 100);
    let lines = shown(&messages, "deploy");
    let leaks: Vec<_> = lines
        .iter()
        .zip(&secrets)
        .enumerate()
        .filter_map(|(i, (line, s))| s.iter().find_map(|s| part_of(line, s)).map(|part| (i, part, line)))
        .collect();
    assert!(leaks.is_empty(), "{} of {}: {:#?}", leaks.len(), lines.len(), &leaks[..leaks.len().min(6)]);
    let found = lines.iter().filter(|l| l.contains("deploy")).count();
    assert!(found * 100 >= lines.len() * 95, "the words are in {found} of {}", lines.len());
}
