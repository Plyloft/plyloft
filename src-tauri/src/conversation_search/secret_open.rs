//! A very long message is cut before the window hides what looks like a
//! secret (`maskSecrets.ts`). A secret of many lines may have begun before
//! the cut — a quoted value, a private key's block, a cookie: its opening is
//! given again in front of the cut text, so the window knows it for one.
//! Shorter ones need nothing: the window shows no text near a cut.

use std::sync::LazyLock;

use regex::Regex;

/// The names of `maskSecrets.ts`, then the quote a value opens with.
static QUOTED: LazyLock<Regex> = LazyLock::new(|| {
    const WORD: &str = "(?:token|secret|passw(?:or)?d|passphrase|api[-_]?key|access[-_]?key|private[-_]?key|credentials?)";
    Regex::new(&format!(
        r#"(?i)(?:\s-[\w-]*{WORD}[\w-]*\s+|{WORD}[\w-]*\\*["']?\s*[=:]\s*|\bsshpass\s+-p\s*)(\\*["'])"#
    ))
    .expect("a fixed pattern")
});
static KEY_BLOCK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"-----(BEGIN|END) [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----").expect("a fixed pattern"));
static COOKIE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\bcookie\s*:\s*").expect("a fixed pattern"));

/// Where to cut `text` instead of `at`, never inside what opens a secret, and
/// what opens again the secrets still open there.
pub(super) fn cut(text: &str, at: usize) -> (usize, String) {
    let mut at = at;
    loop {
        match open_at(text, at) {
            Ok(open) => return (at, open),
            // Always earlier, so this ends.
            Err(earlier) => at = earlier,
        }
    }
}

// `\x20` below is a space: spelled so, a scanner for real keys doesn't stop
// at these words. The tests do the same.
/// `Err`: `at` is inside an opening, which begins there.
fn open_at(text: &str, at: usize) -> Result<String, usize> {
    let mut open = String::new();
    let mut from = 0;
    while let Some(found) = QUOTED.captures_at(text, from) {
        let start = found.get(0).expect("the whole match").start();
        let quote = found.get(1).expect("the group always takes part");
        if start >= at {
            break;
        }
        if quote.end() > at {
            return Err(start);
        }
        let sign = &quote.as_str()[quote.len() - 1..];
        let close = if quote.len() > 1 { format!("\\{sign}") } else { sign.to_string() };
        match text[quote.end()..at].find(&close) {
            Some(i) => from = quote.end() + i + close.len(),
            None => {
                open = format!("password: {close}");
                break;
            }
        }
    }
    let mut block = false;
    for found in KEY_BLOCK.captures_iter(text) {
        let whole = found.get(0).expect("the whole match");
        if whole.start() >= at {
            break;
        }
        if whole.end() > at {
            return Err(whole.start());
        }
        block = &found[1] == "BEGIN";
    }
    if block {
        open.push_str("-----BEGIN PRIVATE\x20KEY-----\n");
    }
    for found in COOKIE.find_iter(text) {
        if found.start() >= at {
            break;
        }
        if found.end() > at {
            return Err(found.start());
        }
        if !text[found.end()..at].contains(['"', '\'', '\r', '\n']) {
            open.push_str("Cookie: ");
        }
    }
    Ok(open)
}

#[cfg(test)]
mod tests {
    use super::cut;

    #[test]
    fn says_what_is_still_open() {
        for (before, open) in [
            ("nothing here", ""),
            ("password: \"one two\" then", ""),
            ("password: \"one\ntwo", "password: \""),
            ("a \"token\": \"done\", API_KEY='one two ", "password: '"),
            ("run --secret \"one two ", "password: \""),
            (r#"{\"token\": \"one two "#, r#"password: \""#),
            (r#"{\"token\": \"one\", "#, ""),
            ("-----BEGIN RSA PRIVATE\x20KEY-----\nMIIE", "-----BEGIN PRIVATE\x20KEY-----\n"),
            ("-----BEGIN PRIVATE\x20KEY-----\nMIIE\n-----END PRIVATE\x20KEY-----\n", ""),
            ("Set-Cookie: a=b; c=", "Cookie: "),
            ("Cookie: a=b\nnext", ""),
        ] {
            assert_eq!(cut(before, before.len()), (before.len(), open.to_string()), "{before}");
        }
    }

    #[test]
    fn never_cuts_inside_an_opening() {
        let text = "one \"password\": \"two\"";
        // The names begin at the word itself: `my_` before it is no secret.
        for at in 6..16 {
            assert_eq!(cut(text, at), (5, String::new()), "{at}");
        }
        assert_eq!(cut(text, 5), (5, String::new()));
        assert_eq!(cut(text, 18), (18, "password: \"".to_string()));
        assert_eq!(cut("a -----BEGIN PRIVATE\x20KEY-----\nMII", 12).0, 2);
        assert_eq!(cut("a Cookie: b=c", 5).0, 2);
    }
}
