//! What a search compares: letters without case or accents, curly quotes as
//! straight ones, any run of space as one. `src/lib/conversationExcerpt.ts`
//! folds the same way to find the words again in a masked excerpt
//! (`src/test/fixtures/conversationFold.json`, read by both tests).

use unicode_normalization::UnicodeNormalization;

fn fold_char(c: char, mut push: impl FnMut(char)) {
    for d in std::iter::once(c).nfd() {
        if ('\u{300}'..='\u{36f}').contains(&d) {
            continue;
        }
        for l in d.to_lowercase() {
            push(match l {
                '\u{2018}' | '\u{2019}' => '\'',
                '\u{201c}' | '\u{201d}' => '"',
                // Letters whose stroke or dot is not a mark of its own.
                'ø' => 'o',
                'ł' => 'l',
                'đ' => 'd',
                'ħ' => 'h',
                'ı' => 'i',
                'ς' => 'σ',
                other => other,
            });
        }
    }
}

/// `text` as it is compared.
pub(super) fn fold(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut space = false;
    for c in text.chars() {
        if c.is_whitespace() {
            if !space {
                out.push(' ');
            }
            space = true;
            continue;
        }
        space = false;
        if c.is_ascii() {
            out.push(c.to_ascii_lowercase());
        } else {
            fold_char(c, |f| out.push(f));
        }
    }
    out
}

/// [`fold`], and for each of its bytes where in `text` it comes from.
fn fold_with_places(text: &str) -> (String, Vec<usize>) {
    let mut out = String::with_capacity(text.len());
    let mut places = Vec::with_capacity(text.len());
    let mut space = false;
    for (at, c) in text.char_indices() {
        if c.is_whitespace() {
            if !space {
                out.push(' ');
                places.push(at);
            }
            space = true;
            continue;
        }
        space = false;
        fold_char(c, |f| {
            out.push(f);
            places.resize(out.len(), at);
        });
    }
    (out, places)
}

/// One word looked for.
struct Term {
    folded: String,
    /// Letters and signs of it that a line of plain ASCII has as they are:
    /// the longest run without a sign JSON may escape. `None`: nothing to
    /// tell by.
    probe: Option<Vec<u8>>,
    /// It has a letter no line of plain ASCII can hold.
    beyond_ascii: bool,
}

/// What the person typed: every word has to be in one message.
pub(super) struct Query {
    terms: Vec<Term>,
}

/// Fewer than this and nothing is searched, as for the rest of History.
pub(super) const MIN_CHARS: usize = 2;
/// Words past this many are not looked at.
const MAX_TERMS: usize = 16;

impl Query {
    pub(super) fn new(typed: &str) -> Option<Self> {
        if typed.trim().chars().count() < MIN_CHARS {
            return None;
        }
        let folded = fold(typed);
        let terms: Vec<Term> = folded
            .split(' ')
            .filter(|t| !t.is_empty())
            .take(MAX_TERMS)
            .map(|t| Term {
                probe: t
                    .split(['"', '\\', '/'])
                    .max_by_key(|run| run.len())
                    .filter(|run| !run.is_empty())
                    .map(|run| run.as_bytes().to_vec()),
                beyond_ascii: !t.is_ascii(),
                folded: t.to_string(),
            })
            .collect();
        (!terms.is_empty()).then_some(Query { terms })
    }

    /// Whether a raw line of JSON may hold the words, without parsing it:
    /// `false` only when it surely doesn't.
    pub(super) fn may_be_in(&self, line: &[u8]) -> bool {
        // An accent, or a letter written `\u00e8`, can stand for any letter.
        if !line.is_ascii() || memchr::memmem::find(line, b"\\u").is_some() {
            return true;
        }
        self.terms.iter().all(|t| !t.beyond_ascii && t.probe.as_deref().is_none_or(|p| holds_ignoring_case(line, p)))
    }

    /// Every word is in `text`.
    pub(super) fn is_in(&self, text: &str) -> bool {
        let folded = fold(text);
        self.terms.iter().all(|t| folded.contains(&t.folded))
    }

    /// Where in `text` to look: the words as typed, else the longest one.
    fn place_in(&self, text: &str) -> usize {
        let (folded, places) = fold_with_places(text);
        let phrase = self.terms.iter().map(|t| t.folded.as_str()).collect::<Vec<_>>().join(" ");
        let longest = self.terms.iter().max_by_key(|t| t.folded.len()).map_or("", |t| t.folded.as_str());
        folded.find(&phrase).or_else(|| folded.find(longest)).and_then(|at| places.get(at).copied()).unwrap_or(0)
    }

    /// The message around the words: all of it, unless it is very long. The
    /// window hides what looks like a secret first and cuts after
    /// (`conversationExcerpt.ts`), so it has to see what comes before a
    /// value; it shows nothing near a cut made here.
    pub(super) fn around(&self, text: &str) -> Excerpt {
        if text.len() <= WHOLE_CHARS || text.chars().nth(WHOLE_CHARS).is_none() {
            return Excerpt { text: text.to_string(), more_before: false, more_after: false };
        }
        let at = self.place_in(text);
        let (start, mut part) = super::secret_open::cut(text, back(text, at, WHOLE_CHARS / 2));
        let end = forward(text, at, WHOLE_CHARS / 2);
        part.push_str(&text[start..end]);
        Excerpt { text: part, more_before: start > 0, more_after: end < text.len() }
    }
}

/// A message is given whole up to this long, and half of it on each side of
/// the words past that.
pub(super) const WHOLE_CHARS: usize = 20_000;

/// Never `Debug`: what was said doesn't reach a log.
pub(super) struct Excerpt {
    pub text: String,
    pub more_before: bool,
    pub more_after: bool,
}

fn back(text: &str, from: usize, chars: usize) -> usize {
    text[..from].char_indices().rev().take(chars).last().map_or(from, |(i, _)| i)
}

fn forward(text: &str, from: usize, chars: usize) -> usize {
    text[from..].char_indices().nth(chars).map_or(text.len(), |(i, _)| from + i)
}

/// `needle` (lower case, ASCII) somewhere in `line`, whatever the case.
fn holds_ignoring_case(line: &[u8], needle: &[u8]) -> bool {
    // The letter seen least often in text is looked for first.
    const COMMON: &[u8] = b"etaoinsrhldcumfpgwybvk\"/._-0123456789:,xjqz";
    let rare = |b: u8| COMMON.iter().position(|c| *c == b).unwrap_or(COMMON.len());
    let Some(at) = (0..needle.len()).max_by_key(|i| rare(needle[*i])) else { return true };
    let (low, up) = (needle[at], needle[at].to_ascii_uppercase());
    let mut from = 0;
    while let Some(found) = memchr::memchr2(low, up, &line[from..]) {
        let i = from + found;
        if i >= at && line.get(i - at..i - at + needle.len()).is_some_and(|w| w.eq_ignore_ascii_case(needle)) {
            return true;
        }
        from = i + 1;
    }
    false
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    #[test]
    fn folds_as_the_window_does() {
        let cases: Vec<(String, String)> =
            serde_json::from_str(include_str!("../../../src/test/fixtures/conversationFold.json")).unwrap();
        assert!(cases.len() > 5);
        for (text, want) in cases {
            assert_eq!(fold(&text), want, "{text}");
            assert_eq!(fold_with_places(&text).0, want, "{text}");
        }
    }

    #[test]
    fn a_line_is_ruled_out_only_when_it_surely_has_no_match() {
        let q = |s: &str| Query::new(s).unwrap();
        assert!(q("Login").may_be_in(br#"{"text":"the LOGIN page"}"#));
        assert!(!q("login").may_be_in(br#"{"text":"the log in page"}"#));
        assert!(!q("login page").may_be_in(br#"{"text":"the login"}"#));
        // An accent in the file, or written as an escape, for a plain letter.
        assert!(q("citta").may_be_in("{\"text\":\"città\"}".as_bytes()));
        assert!(q("citta").may_be_in(br#"{"text":"citt\u00e0"}"#));
        assert!(!q("日本").may_be_in(br#"{"text":"plain"}"#));
        // An accent typed for a plain letter.
        assert!(q("città").may_be_in(br#"{"text":"citta"}"#));
        // Quotes and slashes JSON escapes.
        assert!(q("say\"hi\"").may_be_in(br#"{"text":"say\"hi\""}"#));
        assert!(q("a/bcd").may_be_in(br#"{"text":"a\/bcd"}"#));
        assert!(q("\"\"").may_be_in(b"{}"));
    }

    #[test]
    fn a_word_or_two_letters_are_needed() {
        assert!(Query::new("  a ").is_none());
        assert!(Query::new("").is_none());
        assert!(Query::new("ab").is_some());
        assert!(Query::new("日本").is_some());
    }

    #[test]
    fn a_message_is_given_whole_unless_it_is_very_long() {
        let q = Query::new("citta VECCHIA").unwrap();
        let some = format!("{} Città vecchia {}", "è uno due ".repeat(200), "tre 🙂 è ".repeat(200));
        let e = q.around(&some);
        assert!(e.text == some && !e.more_before && !e.more_after);
        let long = format!("{} Città vecchia {}", "è uno due ".repeat(5_000), "tre 🙂 è ".repeat(5_000));
        let e = q.around(&long);
        assert!(e.text.contains("Città vecchia") && e.more_before && e.more_after);
        assert_eq!(e.text.chars().count(), WHOLE_CHARS);
    }
}
