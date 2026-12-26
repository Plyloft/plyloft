/**
 * 1.188.0: the line of a past chat a search shows. What looks like a secret is
 * hidden first (the Inbox's own rule) in the whole message, the text is cut
 * after, around the words looked for. A very long message arrives already cut:
 * what is near that cut could be half a secret, and is never shown. Folds as `conversation_search/fold.rs` does
 * (`src/test/fixtures/conversationFold.json`, read by both tests). Pure.
 */
import { maskedText } from "./maskSecrets.ts";

export const EXCERPT_MAX = 150;
/** At most this much comes before the words: the row is one line, and at the
 *  smallest window it ends well before `EXCERPT_MAX`. */
const BEFORE_THE_WORDS = 30;

const PLAIN: Record<string, string> = {
  "\u2018": "'",
  "\u2019": "'",
  "\u201c": '"',
  "\u201d": '"',
  ø: "o",
  ł: "l",
  đ: "d",
  ħ: "h",
  ı: "i",
  ς: "σ",
};

/** The text as it is compared, and where each of its units comes from. */
function foldWithPlaces(text: string): { folded: string; places: number[] } {
  let folded = "";
  const places: number[] = [];
  let at = 0;
  for (const c of text) {
    if (c > " " && c < "\u007f") {
      folded += c.toLowerCase();
      places.push(at++);
      continue;
    }
    const out = /\s/u.test(c)
      ? folded.endsWith(" ") ? "" : " "
      : [...c.normalize("NFD").replace(/[\u0300-\u036f]/g, "")].map((d) => [...d.toLowerCase()].map((l) => PLAIN[l] ?? l).join("")).join("");
    folded += out;
    for (let i = 0; i < out.length; i++) places.push(at);
    at += c.length;
  }
  return { folded, places };
}

export function fold(text: string): string {
  return foldWithPlaces(text).folded;
}

/** Where the words are: as typed, else the longest one, else nowhere (a
 *  match that was itself hidden). */
function placeOf(text: string, query: string): number | null {
  const { folded, places } = foldWithPlaces(text);
  const phrase = fold(query).trim();
  const longest = phrase.split(" ").reduce((a, b) => (b.length > a.length ? b : a), "");
  for (const want of [phrase, longest]) {
    const i = want ? folded.indexOf(want) : -1;
    if (i >= 0) return places[i];
  }
  return null;
}

/** Next to a cut made before the mask, at least this much is not shown. */
const NEAR_A_CUT = 500;

/** The masked text, and the part of it that may be shown: next to a cut only
 *  what reads the same whether the mask sees the text by the cut or not. */
function shownPart(text: string, more: { before: boolean; after: boolean }): string {
  const line = maskedText(text);
  let from = 0;
  let to = line.length;
  if (more.before) {
    const space = text.slice(NEAR_A_CUT).search(/\s/u);
    const rest = space < 0 ? "" : maskedText(text.slice(NEAR_A_CUT + space));
    let same = 0;
    while (same < rest.length && rest[rest.length - 1 - same] === line[line.length - 1 - same]) same++;
    from = line.length - same;
  }
  if (more.after) {
    const until = text.slice(0, -NEAR_A_CUT);
    const rest = maskedText(until.slice(0, until.search(/\s\S*$/u) + 1));
    to = 0;
    while (to < rest.length && rest[to] === line[to]) to++;
  }
  // Half an emoji at either end is left out.
  return line.slice(from, Math.max(from, to)).replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, "");
}

/** About where in `line` the words are when they were hidden themselves. */
function hiddenPlace(text: string, query: string, line: string): number {
  return Math.min(line.length, maskedText(text.slice(0, placeOf(text, query) ?? 0)).length);
}

export function conversationExcerpt(
  text: string,
  query: string,
  more: { before: boolean; after: boolean },
  max = EXCERPT_MAX,
): string {
  const line = shownPart(text, more);
  if (!line) return "•••";
  const chars = [...line];
  const unit = placeOf(line, query) ?? hiddenPlace(text, query, line);
  const at = [...line.slice(0, unit)].length;
  let start = Math.max(0, at - BEFORE_THE_WORDS);
  // From the start of a word, when one begins before the match.
  if (start > 0) {
    const space = chars.slice(start, at).indexOf(" ");
    if (space >= 0) start += space + 1;
  }
  const end = Math.min(chars.length, start + max);
  const before = start > 0 || more.before ? "…" : "";
  const after = end < chars.length || more.after ? "…" : "";
  return `${before}${chars.slice(start, end).join("").trim()}${after}`;
}
