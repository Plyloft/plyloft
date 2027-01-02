/**
 * 1.186.0 (Inbox): the question on an AI's screen, in its own words.
 *
 * The state of a session says *that* it asks (`sessionState.ts`); this reads
 * *what*, from the rows of the same screen, for the Inbox's row. Read only:
 * the answer is given in the session. The text is returned, never kept: no
 * store, file, log line or notification holds it (`store/questionReaders.ts`
 * reads it again each time a row is drawn).
 *
 * In doubt it is null and the row says "asks you something" alone: when the
 * question's start or its first choice is not in view, when the rows over
 * the choices are no question, on any screen the matchers of `attention.ts`
 * don't call a decision or a menu. Pure.
 */
import { maskedText } from "./maskSecrets.ts";
import { choiceMenuInView, codexStatusPanel, decisionMatcherFor, settledTail } from "./attention.ts";

export const QUESTION_TEXT_MAX = 200;
/** The settled rows looked at: a menu, its question and what it is about. */
const ROWS = 40;
/** How far above the marked choice the first one may be (wrapped choices). */
const FIRST_CHOICE_ABOVE = 14;
/** How far above the first choice the question, or its subject, may be. */
const QUESTION_ABOVE = 24;

const RULE = /^\s*[╭╰┌└]?[─━╌╍┄┅]{8,}/;
const FIRST_CHOICE = /^(?:[›❯]\s*)?1\.\s/;
/** Claude's own question: its topic between a rule and the question. */
const TOPIC = /^(?:←\s*)?[☐☒☑✔]\s*\S/;
const CODEX_ASKS = /^would you like to\b/i;
/** Questions that say nothing without what they are about. */
const BARE = /^do you want to proceed\?$/i;
const READY = /^ready to submit your answers\?$/i;

/** One plain line: no control, direction or invisible characters, what looks
 *  like a secret masked, runs of space as one, at most `QUESTION_TEXT_MAX`
 *  characters. Null when empty. */
export function plainQuestion(text: string): string | null {
  const flat = maskedText(text);
  if (!flat) return null;
  const chars = [...flat];
  if (chars.length <= QUESTION_TEXT_MAX) return flat;
  return `${chars.slice(0, QUESTION_TEXT_MAX - 1).join("").trimEnd()}…`;
}

/** A row without the box drawn around it. */
function inner(row: string): string {
  return row.replace(/^[\s│┃|]+/, "").replace(/[\s│┃]+$/, "");
}

/** The rows of the paragraph that ends at `end`, or null when it is not
 *  closed above by a blank row or a rule: its start may be out of view. */
function paragraphUpTo(rows: readonly string[], end: number): string[] | null {
  let start = end;
  while (start >= 0 && inner(rows[start]) !== "" && !RULE.test(rows[start])) start--;
  if (start < 0 || start === end) return null;
  return rows.slice(start + 1, end + 1).map(inner);
}

function lastTextRow(rows: readonly string[], from: number): number {
  let i = from;
  while (i >= 0 && inner(rows[i]) === "") i--;
  return i;
}

function claudeQuestion(rows: readonly string[], firstChoice: number): string | null {
  const end = lastTextRow(rows, firstChoice - 1);
  if (end < 0) return null;
  for (let i = end; i > 0 && i >= firstChoice - QUESTION_ABOVE && !RULE.test(rows[i]); i--) {
    if (!TOPIC.test(inner(rows[i])) || !RULE.test(rows[i - 1])) continue;
    return topicQuestion(rows, i + 1, end);
  }
  const text = paragraphUpTo(rows, end)?.join(" ").trim();
  if (!text || !text.endsWith("?")) return null;
  return BARE.test(text) ? [text, ...claudeSubject(rows, end)].join(" · ") : text;
}

const CONNECT_TOOL = /^ply_connect — \S.{0,40} Tool: \(MCP\)$/;
/** Claude asks whether it may use one of Connect's own tools: its title right
 *  under the rule of the question that is in view. In doubt, no. */
export function asksConnectTool(rows: readonly string[]): boolean {
  const ends = rows.map(inner);
  let question = ends.length - 1;
  while (question >= 0 && !BARE.test(ends[question])) question--;
  if (question < 0 || !ends.slice(question + 1).some((row) => /^(?:❯\s*)?2\. Yes, and don.t ask again/.test(row))) return false;
  let rule = question - 1;
  while (rule >= 0 && !RULE.test(rows[rule])) rule--;
  const [kind, title] = rule < 0 ? [] : ends.slice(rule + 1, question).filter(Boolean);
  return kind === "Tool use" && CONNECT_TOOL.test(title ?? "");
}

/** The paragraph right under the topic: below it there can be a list, a
 *  preview or the person's own answers (`→`), which are never shown. */
function topicQuestion(rows: readonly string[], from: number, end: number): string | null {
  let start = from;
  while (start <= end && inner(rows[start]) === "") start++;
  const text = untilBlank(rows, start, end + 1);
  if (/^review your answers/i.test(text)) return READY.test(inner(rows[end])) ? inner(rows[end]) : null;
  return text === "" || /(^|\n)\s*→/.test(text) ? null : text;
}

/** What a bare "Do you want to proceed?" is about: the title under the
 *  menu's rule and the paragraph after it ("Bash command", the command).
 *  Nothing when the rule is not in view. */
function claudeSubject(rows: readonly string[], question: number): string[] {
  let rule = question - 1;
  while (rule >= 0 && rule >= question - QUESTION_ABOVE && !RULE.test(rows[rule])) rule--;
  if (rule < 0 || !RULE.test(rows[rule])) return [];
  const parts: string[][] = [];
  let open = false;
  for (const row of rows.slice(rule + 1, question).map(inner)) {
    if (row === "") open = false;
    else if (open) parts[parts.length - 1].push(row);
    else {
      parts.push([row]);
      open = true;
    }
  }
  // More below an empty line belongs to it too: said, not hidden.
  return parts.slice(0, 2).map((p, i) => p.join("\n") + (i === 1 && parts.length > 2 ? "…" : ""));
}

function codexQuestion(rows: readonly string[], firstChoice: number): string | null {
  for (let i = firstChoice - 1; i >= 0 && i >= firstChoice - QUESTION_ABOVE; i--) {
    if (!CODEX_ASKS.test(inner(rows[i])) || (i > 0 && inner(rows[i - 1]) !== "")) continue;
    const question = untilBlank(rows, i, firstChoice);
    if (!question.endsWith("?")) return null;
    for (let j = i + 1; j < firstChoice; j++) {
      if (!/^\$\s/.test(inner(rows[j]))) continue;
      let after = j;
      while (after < firstChoice && inner(rows[after]) !== "") after++;
      const more = rows.slice(after, firstChoice).some((r) => inner(r) !== "");
      return `${question} · ${untilBlank(rows, j, firstChoice)}${more ? "…" : ""}`;
    }
    return question;
  }
  return null;
}

function untilBlank(rows: readonly string[], from: number, to: number): string {
  const out: string[] = [];
  for (let i = from; i < to && inner(rows[i]) !== ""; i++) out.push(inner(rows[i]));
  return out.join("\n");
}

/** The Inbox detail of a session's row: the question, then where it is. */
export function askedInWords(question: string, where: string): string {
  return `“${question}” · in “${where}”`;
}

/** A card's row whose Builder asks: the card's own words, then the question
 *  ("Asks you something: “…”", "Checks failed · Asks you something: “…”"). */
export function askedOnCard(detail: string | null, asks: string, question: string): string {
  const lead = !detail || detail === asks ? asks : `${detail} · ${asks}`;
  return `${lead}: “${question}”`;
}

/** The rows with a question's choices in view, and where the first one is. */
function choicesInView(vendor: "claude" | "codex", screen: readonly string[]): { rows: string[]; first: number } | null {
  const tail = settledTail(screen, 20).join("\n");
  // On a narrow tile the words the decision matcher reads wrap: the menu
  // itself is enough then, as the tile's "a menu is open" reads it.
  if (codexStatusPanel(tail) || !(decisionMatcherFor(vendor)(tail) || choiceMenuInView(vendor, tail))) return null;
  const rows = settledTail(screen, ROWS);
  const chevron = vendor === "codex" ? "›" : "❯";
  let marked = rows.length - 1;
  while (marked >= 0 && !inner(rows[marked]).startsWith(chevron)) marked--;
  let first = marked;
  while (first >= 0 && first >= marked - FIRST_CHOICE_ABOVE && !FIRST_CHOICE.test(inner(rows[first]))) first--;
  return first < 0 || !FIRST_CHOICE.test(inner(rows[first])) ? null : { rows, first };
}

/** The question the AI's screen asks, or null when it can't be read surely. */
export function screenQuestion(vendor: string, screen: readonly string[]): string | null {
  if (vendor !== "claude" && vendor !== "codex") return null;
  const at = choicesInView(vendor, screen);
  if (!at) return null;
  const { rows, first } = at;
  const text = vendor === "codex" ? codexQuestion(rows, first) : claudeQuestion(rows, first);
  return text ? plainQuestion(text) : null;
}

export type Permission = { does: "run" | "change" | "create" | "overwrite"; what: string };
const CLAUDE_PERMISSION = /^do you want to (?:proceed|(make this edit to|create|overwrite) (.+))\?$/i;
const SOLID = /^\s*[╭┌]?[─━]{8,}/;
/** What Claude draws over and under a command, or a change to a file. */
const DASHED = /^\s*[╌╍┄┅]{8,}\s*$/;

/** What the AI on this screen asks to run or to write: only when that is
 *  exactly one row, as it is written. A second row can be the rest of it or
 *  what the AI says of it, and only colour tells them apart. "own": a question
 *  of the AI's own, no permission. Null: can't be told. */
export function permissionAsked(vendor: string, screen: readonly string[]): Permission | "own" | null {
  if (vendor === "claude") return claudePermission(settledTail(screen, 80));
  const at = vendor === "codex" ? choicesInView("codex", screen) : null;
  return at && whole("run", /^would you like to run [^?]*\? · \$ (.+)$/is.exec(codexQuestion(at.rows, at.first) ?? "")?.[1]);
}

/** The first choices right under the question, and nothing after them but the
 *  person's box: one further up is over. A draft leaves none marked, and the
 *  marked one can be without its number. */
function asksNow(below: readonly string[]): boolean {
  const end = below.findIndex((r) => SOLID.test(r));
  const choices = (end < 0 ? below : below.slice(0, end)).map(inner).filter(Boolean);
  if (!/^(?:❯\s*)?(?:1\.\s*)?Yes\b/.test(choices[0] ?? "") || !choices.some((r) => /^(?:❯\s*)?(?:\d\.\s*)?No\b/.test(r)) || choices.some((r) => /^[⏺●]/.test(r))) return false;
  const box = end < 0 ? [] : below.slice(end + 1).filter((r) => inner(r) !== "");
  return box.length === 0 || /^\s*❯/.test(box[0]);
}

function claudePermission(rows: readonly string[]): Permission | "own" | null {
  let end = rows.length - 1;
  while (end >= 0 && !CLAUDE_PERMISSION.test(inner(rows[end]))) end--;
  let top = end - 1;
  while (top >= 0 && !SOLID.test(rows[top])) top--;
  if (end < 0 || top < 0 || !asksNow(rows.slice(end + 1))) return null;
  const head = rows.slice(top + 1, end);
  if (head.some((r) => TOPIC.test(inner(r)))) return "own";
  const [, verb, name] = CLAUDE_PERMISSION.exec(inner(rows[end]))!;
  const title = head.findIndex((r) => inner(r) !== "");
  const dashes = head.flatMap((r, i) => (DASHED.test(r) ? [i] : []));
  if (name) {
    // The question has the file's bare name: its folder is under the title.
    const [path, ...more] = untilBlank(head, title + 1, dashes[0] ?? head.length).split("\n");
    if (title < 0 || more.length || !path || (path !== name && !path.endsWith(`/${name}`) && !path.endsWith(`\\${name}`))) return null;
    return whole(/^make/i.test(verb) ? "change" : (verb.toLowerCase() as "create" | "overwrite"), path);
  }
  if (title < 0 || !/^\S+ command(?:$|\s+·|\s{2,})/i.test(inner(head[title]))) return null;
  // Between its two rules it is the command and nothing else. Without them
  // it is under an empty row, and must be all there is.
  if (dashes.length !== 2 && (dashes.length > 0 || inner(head[title + 1] ?? "") !== "")) return null;
  const its = (dashes.length ? head.slice(dashes[0] + 1, dashes[1]) : head.slice(title + 1)).map(inner).filter(Boolean);
  return its.length === 1 ? whole("run", its[0]) : null;
}

/** Nothing in it cut, masked or on a second row (`maskedText` gives one line). */
function whole(does: Permission["does"], what: string | undefined): Permission | null {
  return what && !what.includes("…") && maskedText(what) === what ? { does, what } : null;
}
