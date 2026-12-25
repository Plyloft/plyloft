//! 1.186.0: what a terminal answers by itself (a mouse click, the focus, the
//! cursor's place, a paste's marks) is not something the person typed.

use serde::{Deserialize, Deserializer};

/// `text` without a terminal's reports. A mouse report is also taken out
/// where its escape is already gone (`<0;47;16M`), as boards before 1.186.0
/// kept it, and one cut by the length limit after others.
pub fn without_reports(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    let mut mouse = false;
    while let Some(c) = rest.chars().next() {
        let len = match c {
            '\u{1b}' => escape_len(rest),
            '<' => mouse_len(rest, mouse),
            _ => None,
        };
        match len {
            Some(len) => {
                mouse |= c == '<' || rest.starts_with("\u{1b}[<");
                rest = &rest[len..];
            }
            None => {
                out.push(c);
                rest = &rest[c.len_utf8()..];
            }
        }
    }
    out.trim().to_string()
}

/// `<button;column;row` and `M` or `m`.
fn mouse_len(s: &str, after_another: bool) -> Option<usize> {
    let end = s[1..].find(|c: char| !c.is_ascii_digit() && c != ';')? + 1;
    let numbers = s[1..end].split(';');
    let whole = s[end..].starts_with(['M', 'm'])
        && numbers.clone().count() == 3
        && numbers.clone().all(|n| !n.is_empty());
    if whole {
        return Some(end + 1);
    }
    (after_another && &s[end..] == "…").then_some(s.len())
}

/// The escape sequence `s` starts with.
fn escape_len(s: &str) -> Option<usize> {
    let body = &s[1..];
    let Some(kind) = body.chars().next() else { return Some(1) };
    match kind {
        '[' if body.starts_with("[M") => {
            Some(3 + body[2..].chars().take(3).map(char::len_utf8).sum::<usize>())
        }
        '[' => Some(
            body[1..].find(|c: char| ('@'..='~').contains(&c)).map_or(s.len(), |at| 2 + at + 1),
        ),
        ']' | 'P' => {
            let bell = body.find('\u{7}').map(|at| 1 + at + 1);
            let end = body.find("\u{1b}\\").map(|at| 1 + at + 2);
            Some([bell, end].into_iter().flatten().min().unwrap_or(s.len()))
        }
        _ => Some(1 + kind.len_utf8()),
    }
}

/// A list of typed words, cleaned as it is read; one that held only reports
/// is left out.
pub fn clean_list<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<String>, D::Error> {
    let kept = Vec::<String>::deserialize(d)?;
    Ok(kept.iter().map(|t| without_reports(t)).filter(|t| !t.is_empty() && t != "…").collect())
}
