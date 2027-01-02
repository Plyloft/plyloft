/// <reference lib="es2022.intl" />
/**
 * What a tile of the Wall says: from a `WallItem` to the props of `WallTile`,
 * so that a tile and a row say the same (`wallSentence(input) ??
 * wallStateLine(input)`, `components/wall/wallState.ts`).
 *
 * Who works says "Working · 4 min". Who waits or is done says one sentence:
 * the question, what stops it, or how its last answer begins. In doubt, the
 * plain state. Nothing here is saved or logged, and an answer's text goes no
 * further than the one sentence taken from it.
 *
 * Pure: `wallSentence.test.ts`. What it is told is read in
 * `hooks/useWallTiles.ts`.
 */
import type { ClaudeAccountRow } from "../ipc.ts";
import type { WallStateInput, WallTime } from "../components/wall/wallState.ts";
import type { WallTileProps } from "../components/wall/WallTile.tsx";
import type { CompareAnswer } from "./compareIpc.ts";
import type { CardPresentation } from "./cardPresentation.ts";
import type { Skipped, WallItem, WallMember, WallReason, WallStateKind } from "./wallItems.ts";
import { accountNamesShown, shownAccountName } from "./claudeAccountNames.ts";
import { SESSION_WORDS } from "./deliveryWords.ts";
import { limitResetAt } from "./limitReset.ts";
import { notSentWords } from "./notSent.ts";
import { maskedText } from "./maskSecrets.ts";
import { plainQuestion, type Permission } from "./questionText.ts";
import { claudePickerOpen, codexResumePickerOpen } from "./tileScreen.ts";
import { STARTING } from "./tileStatusLine.ts";
import { answersCount, whoSpeaks } from "./wallOrder.ts";

/** A chat whose terminal is opening: nothing was asked of it yet. */
export const OPENING = "Opening…";

/** How a finished turn's answer reads. `asks`: it asks the person, and `text`
 *  is the question; null: that can't be told, only that the turn is over.
 *  `text` null: no sentence of it stands alone. */
export type Answered = { text: string | null; asks: boolean | null };

/** What is known now of the one chat that speaks. */
export type SpeakerFacts = {
  /** The question on its screen (`questionTextOf`). */
  question?: string | null;
  /** What it asks to run or to write, when that is read whole (`permissionAsked`). */
  permission?: Permission | "own" | null;
  /** Claude's own question that waits in the Inbox: whole, so it comes first. */
  waiting?: string | null;
  /** How many it asks there at once. */
  questions?: number;
  /** The last rows of its screen, to know a menu by. */
  screen?: string;
  resetsAt?: string | null;
  /** When those words were first seen here (`limitResetAt`). */
  limitSeenAt?: number;
  /** Absent: not read yet. Null: read, and it says nothing of this turn. */
  answer?: Answered | null;
};

export type WallNow = {
  now: number;
  accounts: readonly ClaudeAccountRow[] | null;
  of: (chat: WallMember) => SpeakerFacts;
  /** What this tile said last: it stays at work while an answer is read. */
  last?: WallStateInput;
};

const AI = { claude: "Claude", codex: "Codex", shell: "Terminal" } as const;
const isChat = (m: WallMember) => m.ai !== "shell";

// ── What can be shown ──────────────────────────────────────────────────

const wordOf = (all: string) => String.raw`(?<![\p{L}\p{N}])(?:${all})(?![\p{L}\p{N}])`;
/** A password or a PIN, named at all: nothing tells it from the words around. */
const PASSWORD = new RegExp(wordOf("passw(?:or)?ds?|passcodes?|passphrases?|passwort|kennwort|contraseñas?|mots? de passe|senhas?|parola d’ordine|pins?"), "iu");
/** A key or a token with what may be its value: "is …", "set to …", quoted, or
 *  letters with a digit. "I need your Stripe key to go on." has none. */
const KEY = new RegExp(wordOf("tokens?|secrets?|credentials?|(?:(?:api|access|private|secret)[ _-]?)?keys?|chiavi?|claves?|clés?|schlüssel") + String.raw`(?=(?:\s+(?:for|of|di|de|per|para|für)\s+\S+)?\s*(?:[:=]|(?:is|are|was|è|es|est|ist|é)\s)|.*["“«'‘\x60]\S|.*(?=\S*\d)\S{3,})`, "iu");
/** "I rotated the key to swordfish", not "I moved the key to the page". */
const SET_EN = "rotated?|changed?|set|reset|updated?|switch(?:ed)?|replaced?";
const SET_IT = "(?:cambiat|impostat|sostituit|aggiornat)[oaie]";
const KEYS = wordOf("tokens?|secrets?|credentials?|keys?|chiavi?|chiave");
const A_THING = String.raw`(?!(?:the|an?|your|its|my|our|this|that|il|lo|la|un|una)\s)\S`;
const KEY_SET = new RegExp(String.raw`(?=.*${wordOf(SET_EN)}).*${KEYS}.*?\s(?:to|with)\s+${A_THING}|(?=.*${wordOf(SET_IT)}).*${KEYS}.*?\s(?:in|a|su|con)\s+${A_THING}`, "iu");
export const holdsSecret = (text: string) => text.includes("•••") || PASSWORD.test(text) || KEY.test(text) || KEY_SET.test(text);

// ── The last answer ────────────────────────────────────────────────────

const LONGEST = 120;
/** A title, a list, code, a quote or a table: its first row is no sentence. */
const BLOCK = /^(?:#{1,6}(?:\s|$)|```|~~~|>|\||(?:[-+*]|\d+[.)])(?:\s|$)|\*\*[^*\n]+\*\*[ \t]*(?:\r?\n|$)|[^\n]+\n[ \t]*(?:=+|-+)[ \t]*(?:\r?\n|$))/;
const ITEM = /^\s*(?:[-+*•]|\d+[.)])\s+/;
const QUOTED = /^\s*(?:[>|#])/;
/** A full stop after one of these ends no sentence. */
const SHORT = /(?:^|[\s(])(?:(?:\p{L}\.)+|(?:vs|etc|approx|ca|cf|fig|no|nr|art|pag|p|pp|dr|mr|mrs|ms|st|sig|ecc|es|bzw|usw|inkl|ej|max|min)\.)$/iu;
/** What comes next takes back some of what was said. */
const YET = /^\W*(?:but|except|however|though|although|unless|apart from|other than|not|still|yet|unfortunately|ma|però|tranne|eccetto|salvo|tuttavia|purtroppo|non|pero|excepto|sin embargo|mais|sauf|cependant|toutefois|aber|außer|allerdings|jedoch|leider|mas|porém|exceto)(?![\p{L}])/iu;

/** "Only the header changed." takes nothing back, "Only Windows fails." does. */
const ONLY = /^\W*only(?![\p{L}])/iu;
const CHANGED = /\b(?:changed?|touched|edited|updated|added|moved|renamed)\b/i;
const TROUBLE = /\b(?:fail\w*|errors?|broken?|breaks|miss\w*|skipped|left|remains?|remaining|pending|pass(?:es|ed)?|works?|not|never|without)\b|n['’]t\b/i;

/** Its sentences, each with the marks that close it. */
function segments(text: string): string[] {
  const all: string[] = [];
  for (const { segment } of new Intl.Segmenter("en", { granularity: "sentence" }).segment(text)) {
    if (all.length && !/[\p{L}\p{N}]/u.test(segment)) all[all.length - 1] += segment;
    else all.push(segment);
  }
  return all.map((x) => x.trim()).filter(Boolean);
}
const count = (text: string, what: RegExp) => text.match(what)?.length ?? 0;

/** Its marks taken off; null when what is left isn't surely the text. */
function plain(markdown: string): string | null {
  if (/~~|!\[|<\/?[a-z!][^>]*>/i.test(markdown) || count(markdown, /`/g) % 2 || count(markdown, /\*\*/g) % 2) return null;
  const text = markdown
    .replace(/\[([^\]]+)\]\([^)\s]*\)/g, "$1")
    .replace(/\*\*|`/g, "")
    .replace(/(?<![\p{L}\p{N}*])\*(?=\S)([^*]*\S)\*(?![\p{L}\p{N}*])/gu, "$1")
    .replace(/(?<![\p{L}\p{N}_])_(?=\S)([^_]*\S)_(?![\p{L}\p{N}_])/gu, "$1")
    .trim();
  return !text || text.includes("*") || text.includes("](") || count(text, /\(/g) !== count(text, /\)/g) || count(text, /"/g) % 2 ? null : text;
}
/** All of it, or null: too long, or not to be shown. */
function shownWhole(markdown: string): string | null {
  const text = plain(maskedText(markdown));
  return text && text.length <= LONGEST && !holdsSecret(text) ? text : null;
}

/** Whether a sentence surely ends between these two. */
const cutHere = (before: string, after: string) => (!SHORT.test(before) || (/^no\.$/i.test(before) && /^\p{L}/u.test(after))) && !/^\W*\p{Ll}/u.test(after);

/** What to show of an answer that asks nothing: its first sentence, or the one
 *  after "Done!". `text` null: nothing in it can be shown for sure, which says
 *  nothing of whether it asks. `takenBack`: what follows changes what it said. */
function opening(markdown: string): { text: string | null; takenBack?: true } {
  const none = { text: null };
  // Checked before masking joins the lines. A title, a list or code is no sentence.
  if (/^(?: {4}|\t)/.test(markdown) || BLOCK.test(markdown.trimStart())) return none;
  // The opening paragraph: a list under it is no part of its sentence.
  const [paragraph] = markdown.split(/\n[ \t]*(?:\r?\n|[-+*|>] |\d+[.)] |```|~~~)/, 1);
  const rest = markdown.slice(paragraph.length).replace(/^(?:[ \t]*\n)+/, "");
  const all = segments(maskedText(paragraph));
  for (const [i, one] of all.entries()) {
    const next = all[i + 1] ?? segments(maskedText(rest))[0];
    const only = !!next && ONLY.test(next);
    if (one.includes("~~") || (next && (YET.test(next) || (only && TROUBLE.test(next))))) return { ...none, takenBack: true };
    // "It works. Only on a Mac." is less than its first half says.
    if (only && !CHANGED.test(next)) return none;
    // "Here is what I changed:" only introduces the rest.
    if (one.endsWith(":") || (all[i + 1] && !cutHere(one, all[i + 1]))) return none;
    // One word, or "Sure thing!", is about what comes after it.
    const words = one.match(/\p{L}[\p{L}\p{N}'’.-]*/gu)?.length ?? 0;
    const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(one);
    if (!next || !((!cjk && words < 2) || (words < 4 && /!$/.test(one)))) return { text: shownWhole(one) };
    // "Step 1." is the name of what follows.
    if (/\p{N}/u.test(one)) return none;
  }
  return rest ? opening(rest) : none;
}

const ASKS = String.raw`[?？؟]!*["”'’»)\]*_~]*`;
const QUOTES = /"[^"\n]*"|“[^”\n]*”|«[^»\n]*»|„[^“”\n]*[“”]|‘[^’\n]*[?？؟]’|(?<![\p{L}\p{N}])'[^'\n]*[?？؟]'(?![\p{L}\p{N}])/gu;
/** Without its links, addresses, code and quotes: a "?" there asks nothing. */
const spoken = (row: string) => row.replace(/!?\[[^\]]*\]\([^)]*\)/g, "x").replace(/`[^`]*`/g, "x").replace(/(?:\b[a-z][a-z+.-]*:\/\/|\bwww\.)\S+/gi, "x").replace(QUOTES, "x");
const asked = (row: string) => (QUOTED.test(row) ? 0 : count(spoken(row), new RegExp(String.raw`[?؟]!*["”'’»)\]*_~]*(?=\s|$)|？`, "g")));
const endsAsking = (row: string) => new RegExp(`${ASKS}\\s*$`).test(spoken(row));

/** The question of a row: alone when it is the row's last sentence and the
 *  only one that asks, else with the whole row. */
function questionIn(row: string): string | null {
  const text = row.replace(ITEM, "");
  if (endsAsking(text) && asked(text) === 1) {
    const all = segments(maskedText(text));
    const [before, last] = all.slice(-2);
    if (last && cutHere(before, last)) return shownWhole(last);
  }
  return shownWhole(text);
}

/** Said to the person, where a sentence begins or after "please", "so"…. */
const TELL = String.raw`(?:^|[,;:—–]\s*|(?<![\p{L}\p{N}])(?:please|just|then|and|so|or|per favore|poi|e|o|quindi)\s+)`;
/** What a request says when it has no question mark. */
const REQUEST = new RegExp([
  String.raw`${TELL}(?:tell me|let me know|confirm|fammi sapere|fatemi sapere|dimmi|ditemi|conferm(?:a|i|ami|ate|atemi))(?![\p{L}\p{N}])`,
  wordOf(String.raw`which (?:ones?|of (?:them|these|those|the \p{L}+)) .*you|a?waiting (?:for|on) you(?:r)?|await(?:ing)? your|(?:aspetto|attendo|in attesa di|in attesa del(?:la)?) (?:(?:il|la|le|i|un|una) )?tu[oaei]?i?|quale (?:dei due|delle due|preferisci|vuoi|scegli)`),
].join("|"), "iu");
/** "Let me know if you need anything else": said at the end of anything. */
const COURTESY = /(?:let me know|tell me) if (?:(?:you|there)(?:\s+(?:need|have|want|would like|run into|see|notice|find|spot|hit|are)|(?:'|’)(?:d like|s|re))\s+)?(?:any\p{L}*|something|more|further|help|issues|problems|questions|changes)(?!\p{L})|(?:fammi|fatemi) sapere se .*\b(?:altro|qualcosa|qualcos(?:'|’)altro|domande|dubbi|problemi|aiuto)\b|(?:dimmi|ditemi) se .*\b(?:altro|qualcosa|qualcos(?:'|’)altro|domande|dubbi|problemi|aiuto)\b/iu;
const requests = (row: string) => !QUOTED.test(row) && segments(spoken(row.replace(ITEM, "")).replace(/\*\*/g, "")).some((x) => REQUEST.test(x) && !COURTESY.test(x));

/** What to say of a chat's last answer, or null when it isn't surely the one
 *  of the turn that just ended. `since`: what ended before is of another. */
export function answerSays(answer: CompareAnswer, ai: WallMember["ai"], since: number): Answered | null {
  if (answer.vendor !== ai || answer.conversation !== "known" || answer.turn !== "done" || answer.fromEarlierTurn !== false) return null;
  if (answer.answerKind !== "text" || !answer.answer?.trim() || !((answer.finishedAtMs ?? 0) >= since)) return null;
  // What it ended with is cut away.
  if (answer.cut) return { text: null, asks: null };
  const text = answer.answer.replace(/\r/g, "").replace(/^(?:[ \t]*\n)+/, "");
  const parts = text.replace(/^[ \t]*(```|~~~)[\s\S]*?(?:\n[ \t]*\1[`~]*[ \t]*(?=\n|$)|$(?![\s\S]))/gm, "\n\n").split(/\n[ \t]*\n/).filter((x) => x.trim());
  const rowsOf = (part: string) => part.split("\n").filter((x) => x.trim());
  // The last paragraph, and the one that introduces a list at the end.
  let last = parts.length - 1;
  while (last > 0 && rowsOf(parts[last]).every((x) => ITEM.test(x) || /^\s{2,}/.test(x))) last--;
  const ending = parts.slice(Math.max(0, last)).flatMap(rowsOf);
  const questions = ending.filter((x) => asked(x) > 0);
  if (questions.length) {
    const one = questionIn(questions[0]);
    if (one) return { text: questions.length > 1 ? `${one} (1 of ${questions.length})` : one, asks: true };
    return { text: null, asks: endsAsking(questions[0]) ? true : null };
  }
  // Asked with no question mark, or further up and perhaps answered there.
  if (ending.some(requests) || parts.some((part) => rowsOf(part).some((x) => asked(x) > 0))) return { text: null, asks: null };
  const first = opening(text);
  return first.takenBack ? { text: null, asks: null } : { text: first.text, asks: false };
}

// ── Who speaks ─────────────────────────────────────────────────────────

/** The chat a tile's state comes from. */
const speakerOf = (item: WallItem): WallMember | null => item.members.find((m) => m.id === item.state.by) ?? null;

/** The chats whose last answer decides what a tile says: every one whose turn
 *  ended, and one seen since when it speaks. */
export function answersOf(item: WallItem): WallMember[] {
  if (!answersCount(item)) return [];
  return item.members.filter((m) => m.ptyId && (m.ai === "claude" || m.ai === "codex") && (m.state.kind === "yourTurn" || (item.state.kind === "idle" && m.id === item.state.by)));
}
const endedAs = ({ answer }: SpeakerFacts) => (answer?.asks == null ? null : answer.asks ? "asks" as const : "done" as const);

/** Its name inside a sentence; `tag` in front of its own words, when the tile
 *  has more than one chat. */
function nameOf(m: WallMember, item: WallItem): { name: string; tag: string } {
  const ai = m.ai ? AI[m.ai] : "The AI";
  const chats = item.members.filter(isChat);
  if (chats.length < 2) return { name: ai, tag: "" };
  const alike = chats.filter((x) => x.role === m.role);
  if (m.role === "worker" && alike.length > 1) {
    const name = `Worker ${alike.indexOf(m) + 1}`;
    return { name, tag: `${name}: ` };
  }
  const role = m.role === "lead" ? "planner" : m.role === "worker" || m.role === "reviewer" ? m.role : null;
  if (role) return { name: `The ${role}`, tag: `The ${role}: ` };
  const same = m.role === "builder" && m.model && alike.some((x) => x !== m && x.ai === m.ai);
  const name = m.name ?? (same ? `${ai} (${m.model})` : ai);
  return { name, tag: `${name}: ` };
}

/** Whose question it is, when the tile has more than one chat. */
export function askerOf(item: WallItem): string | null {
  const speaker = speakerOf(item);
  const its = speaker && nameOf(speaker, item);
  return its?.tag ? its.name : null;
}

// ── The sentence ───────────────────────────────────────────────────────

/** Surely whole in a tile: a command is never read in part. */
const SURELY_WHOLE = 100;

/** The CLIs' own permission questions, as far as their words tell. */
const PERMISSION = /^(?:would you like to (?:run|make the following|grant)\b|do you want to (?:proceed\?|make this edit\b|(?:create|overwrite) .*[./\\]\S*\?$))/i;

/** "Asks to run npm test"; with several chats, "Worker 2 asks to run…". */
function saysOf(name: string, tag: string, does: string): string {
  return tag ? `${name} ${does}` : does[0].toUpperCase() + does.slice(1);
}

/** Its plan's limit: nothing to answer until it resets, so it calls nobody.
 *  Over, it doesn't go on by itself: that is said, and still calls nobody. */
function atLimit(m: WallMember, item: WallItem, facts: SpeakerFacts, now: number): WallStateInput {
  const { name, tag } = nameOf(m, item);
  const over = facts.limitSeenAt === undefined ? null : limitResetAt(facts.resetsAt, facts.limitSeenAt);
  if (over !== null && now >= over) return { state: "quiet", stateWords: "Paused", alone: true, say: `${tag}Your plan’s limit has reset. Open it to go on.` };
  const at = facts.resetsAt?.trim().replace(/\s*\([^)]*\)\s*$/, "");
  const until = at ? ` until ${at}.` : ".";
  return { state: "quiet", stateWords: "Paused", alone: true, say: tag ? `${name} is paused by its plan’s limit${until}` : `Paused by your plan’s limit${until}` };
}

function asks(m: WallMember, item: WallItem, facts: SpeakerFacts, time: WallTime | undefined): WallStateInput {
  const { name, tag } = nameOf(m, item);
  const says = (does: string): WallStateInput => ({ state: "needs-you", say: saysOf(name, tag, does) });
  const asked = m.state.question;
  // A chat of a team that couldn't open: no session asks anything.
  if (!asked) return tag ? says("needs you") : { state: "needs-you", time };
  if (asked === "notSent") return { state: "needs-you", say: tag + notSentWords(m.state.notSent!) };
  if (asked === "trust") return says("asks if you trust this folder");
  if (asked === "bypass") return says("asks to work without asking you");
  const something: WallStateInput = tag ? says("asks you something") : { state: "needs-you", stateWords: SESSION_WORDS.asks, time };
  const ask = (question: string, of = ""): WallStateInput => (holdsSecret(question) ? something : { state: "needs-you", say: tag + question + of });
  const own = m.ai === "claude" && facts.waiting ? plainQuestion(facts.waiting) : null;
  if (own) return ask(own, (facts.questions ?? 1) > 1 ? ` (1 of ${facts.questions})` : "");
  const p = facts.permission === "own" ? null : facts.permission;
  if (p || (facts.permission !== "own" && facts.question && PERMISSION.test(facts.question))) {
    const what = p && !holdsSecret(p.what) ? `asks to ${p.does} ${p.what}` : "";
    return says(what && name.length + what.length <= SURELY_WHOLE ? what : "asks for your permission. Open it to read what for.");
  }
  if (facts.question) return ask(facts.question);
  const rows = (facts.screen ?? "").split("\n");
  if (m.ai === "codex" && codexResumePickerOpen(rows)) return { state: "needs-you", say: `${tag}Choose a session to resume` };
  if (m.ai === "claude" && claudePickerOpen(rows)) return says("has a menu open. Open it to choose.");
  return something;
}

const NOT_CHECKED = "Not checked yet";
const CANT_TELL: WallStateInput = { state: "quiet", stateWords: "Unknown", alone: true, say: "Open it to see where it is." };
/** All that an ended turn tells of a chat with nothing to check. */
const OVER = "Turn ended";

/** A chat whose turn is over. `seen`: the person looked at it since. */
function stopped(m: WallMember, item: WallItem, answer: Answered | null | undefined, seen: boolean, time: WallTime | undefined, last: WallStateInput | undefined): WallStateInput {
  const { name, tag } = nameOf(m, item);
  const built = item.reason?.why === "done";
  // Read in a moment: until then nothing new is said, nor an answer of before.
  // Never still at work on a card: its page says by then that it's done.
  if (answer === undefined && !seen) return last?.state === "working" && !built ? { state: "working", stateWords: last.stateWords, time: last.time } : { state: "quiet", stateWords: OVER };
  if (!answer || answer.asks === null) {
    if (seen) return { state: "quiet", stateWords: "Idle", time };
    return tag || built ? { state: "needs-you", say: `${name} stopped. ${SESSION_WORDS.yourTurn}.` } : { state: "needs-you", stateWords: SESSION_WORDS.yourTurn, time };
  }
  const { text } = answer;
  if (!answer.asks) {
    const say = text && !built ? tag + text : `${name} says it’s done.`;
    // Only where there is work of its own to check.
    return built || item.checked === false ? { state: "quiet", stateWords: NOT_CHECKED, say } : { state: "quiet", stateWords: OVER, alone: true, say };
  }
  if (seen) return { state: "quiet", stateWords: "Not answered yet", say: text ? tag + text : `${name} asks you something` };
  if (text) return { state: "needs-you", say: tag + text };
  return tag ? { state: "needs-you", say: `${name} asks you something` } : { state: "needs-you", stateWords: SESSION_WORDS.asks, time };
}

/** Still so: "4 min", not "4 min ago". */
const ONGOING: readonly WallStateKind[] = ["asks", "working", "open", "yourTurn", "idle"];

const SKIPPED: Record<Skipped, string> = {
  checks: "Its checks were skipped.",
  review: "Its review was skipped.",
  both: "Its checks and review were skipped.",
  later: "It changed after its review.",
  noChecks: "No checks are set up.",
};

/** Why a team or a card waits, in the words its own page has. */
function because(item: WallItem, { why, words, member, cardId, skipped, failed, reviewed }: WallReason): WallStateInput {
  // What its page says. Not green: its copy may have changed since.
  if (why === "finished" && reviewed) return { state: "quiet", stateWords: "Finished", alone: true, say: "The team has finished. Its review found no problems." };
  // Whether it was checked can't be told now: only what its page says.
  if ((why === "ship" || why === "finished") && item.checked === null) return { state: "quiet", stateWords: words ?? NOT_CHECKED };
  if (why === "ship") return skipped ? { state: "quiet", stateWords: "Not checked", alone: true, say: `Can ship. ${SKIPPED[skipped]}` } : { state: "quiet", stateWords: words ?? NOT_CHECKED };
  if (why === "finished") return { state: "quiet", stateWords: NOT_CHECKED, say: "The team says it’s done." };
  // On hold: nobody is called.
  if (item.state.kind !== "yourTurn") return { state: "quiet", stateWords: words ?? (item.state.kind === "paused" ? "Paused" : "On hold") };
  const its = item.members.find((m) => m.id === member);
  const card = item.kind === "team" ? item.cards.find((c) => c.id === cardId) : undefined;
  if (card) return { state: "needs-you", say: words ? `${card.title}: ${words}` : `${card.title} needs you` };
  if (words) return { state: "needs-you", say: (its ? nameOf(its, item).tag : "") + words, ...(failed ? { more: failed } : {}) };
  return why === "message" ? { state: "needs-you", say: "A message between its chats waits for you" } : { state: "needs-you" };
}

/** A card with no tile, in the words of its page: not started, on GitHub, or
 *  over. Orange only where the Board has it wait for the person. */
export function cardPageSays({ headline, column, inbox }: Pick<CardPresentation, "headline" | "column" | "inbox">): WallStateInput {
  if (column === "needs-you" || inbox.group === "needs_you") return { state: "needs-you", say: headline };
  if (column === "working" || inbox.group === "running") return { state: "working", stateWords: headline };
  return { state: "quiet", stateWords: headline, alone: true, say: headline };
}

function stateOf(item: WallItem, { now, of, last }: WallNow): WallStateInput {
  const { kind, since } = item.state;
  const time: WallTime | undefined = since === null ? undefined : ONGOING.includes(kind) ? { forMs: now - since } : { agoMs: now - since };
  const speaker = speakerOf(item);
  const { reason } = item;
  if (speaker?.state.question === "usageLimit" && kind === "paused") return atLimit(speaker, item, of(speaker), now);
  if (kind === "asks") {
    if (!speaker) return { state: "needs-you", time };
    // A chat of a team that can't go on: the team knows why.
    if (!speaker.state.question && reason?.words) return { state: "needs-you", say: nameOf(speaker, item).tag + reason.words };
    return asks(speaker, item, of(speaker), time);
  }
  if (kind === "working") return { state: "working", time };
  if (kind === "starting") return item.kind === "team" ? { state: "working", stateWords: STARTING } : { state: "quiet", stateWords: OPENING };
  // Said of a chat that can't be read, whatever its card says.
  if (kind === "unknown" && (speaker || !reason)) return CANT_TELL;
  if (item.checked === true) {
    if (item.kind === "team") return { state: "ready", say: "All its checks passed." };
    const words = reason?.words ?? "Ready";
    return { state: "ready", stateWords: words, say: `${words}. Checks and review passed.` };
  }
  if (reason && (reason.why !== "done" || !speaker)) return because(item, reason);
  if (kind === "yourTurn" || kind === "idle") {
    if (speaker && item.kind !== "team") return stopped(speaker, item, speaker.ptyId ? of(speaker).answer : null, kind === "idle", time, last);
    if (kind === "idle") return { state: "quiet", stateWords: "Idle", time };
    return { state: "needs-you" };
  }
  if (kind === "open") return { state: "quiet", stateWords: "Open", time };
  if (kind === "paused") return { state: "quiet", stateWords: "Paused", time };
  if (item.pr !== null) return { state: "quiet", stateWords: "Pull request open" };
  if (item.kind === "copy" && !speaker) return { state: "quiet", stateWords: "No chat open" };
  return { state: "quiet", stateWords: "Ended", time };
}

// ── Who works on it ────────────────────────────────────────────────────

function workedBy(item: WallItem, accounts: WallNow["accounts"]): Pick<WallTileProps, "ai" | "account"> {
  const chats = item.members.filter(isChat);
  if (item.kind === "team") return { ai: `Team of ${chats.length}` };
  if (!chats.length) return item.members.length ? { ai: AI.shell } : {};
  const ais = (["claude", "codex"] as const).filter((ai) => chats.some((m) => m.ai === ai));
  const ai = ais.map((x) => AI[x]).join(" and ") || undefined;
  // The names are Claude's accounts; Codex has one.
  if (ais.length !== 1 || ais[0] !== "claude" || !accountNamesShown(accounts)) return { ai };
  const names = chats.filter((m) => m.ai === "claude").map((m) => (m.account?.known ? shownAccountName(accounts, m.account.id) : null));
  return { ai, account: names.includes(null) ? null : [...new Set(names)].join(" and ") };
}

/** The item as its tile says it: its state is that of the chat it speaks for,
 *  which is also the one a press opens. */
export const wallSpoken = (item: WallItem, now: Pick<WallNow, "of">): WallItem => ({ ...item, state: whoSpeaks(item, (m) => endedAs(now.of(m))) });

/** What the open chat's own header says: as its tile, or, where the tile
 *  speaks for several, that chat by itself. */
export function chatSaid(item: WallItem, m: WallMember, now: WallNow): WallStateInput {
  const alone: WallItem = item.members.length === 1 ? item : { ...item, kind: "chat", name: m.name ?? "", members: [m], state: { ...m.state, by: m.id }, reason: null, checked: null, cards: [], pr: null };
  return stateOf(wallSpoken(alone, now), now);
}

export function wallTileProps(item: WallItem, now: WallNow): WallTileProps {
  const who = workedBy(item, now.accounts);
  const spoken = wallSpoken(item, now);
  return { name: item.name || who.ai || "Chat", ...who, ...stateOf(spoken, now) };
}
