// Cards 3.1 to 3.3: a Claude or Codex terminal open on the Wall, drawn as a conversation
// over its own terminal. What it keeps, what it says of Claude's tools, when
// the terminal must show itself, and the lines being written. The words come
// from Claude's file, that something is asked only from the drawn screen.
// Pure: node-testable.
import { CLAUDE_BOX_RULE, CLAUDE_INPUT_LINE, CLAUDE_SPINNER, CLAUDE_TURN_DONE } from "./attention.ts";
import type { Reason } from "./heldReason.ts";
import type { TileScreenNow } from "./tileScreen.ts";
import { fileNameOf, fileTitle, withoutMarks, withoutPaths } from "./wallChatFiles.ts";

export type ChatAi = "claude" | "codex";
export const CHAT_AI: Record<ChatAi, string> = { claude: "Claude", codex: "Codex" };

export type ToolOutcome = "running" | "done" | "failed" | "denied";
export type WallChatItem =
  | { kind: "user"; id: string; text: string; pastedImages: number; /** Where the pictures were. */ pictures?: string[]; files: string[]; queued: boolean }
  | { kind: "assistant"; id: string; text: string; done: boolean; isError: boolean }
  | WallChatTool
  | { kind: "shell"; id: string; command: string; output: string }
  | { kind: "interrupted"; id: string };
export type WallChatTool = { kind: "tool"; id: string; name: string; detail: string; outcome: ToolOutcome };

/** `wall_chat.rs::WallChatRead`. */
export interface WallChatRead {
  /** Null: Plyloft can't tell which conversation it is. */
  conversation: string | null;
  /** The items are all it shows, not what changed. */
  whole: boolean;
  items: WallChatItem[];
  /** How many there are before them. */
  earlier: number;
  /** Codex has conversations here, and it can't be told which is this one. */
  unclear?: boolean;
}
export type Kept = Omit<WallChatRead, "whole">;
export const NOTHING_KEPT: Kept = { conversation: null, items: [], earlier: 0 };

/** The same object when nothing changed: the chat isn't drawn again. */
export function merged(was: Kept, got: WallChatRead): Kept {
  if (got.whole || got.conversation !== was.conversation) return { conversation: got.conversation, items: got.items, earlier: got.earlier, ...(got.unclear ? { unclear: true } : {}) };
  if (got.items.length === 0) return was;
  const at = new Map(was.items.map((i, n) => [i.id, n]));
  const items = [...was.items];
  for (const item of got.items) {
    const n = at.get(item.id);
    if (n === undefined) {
      at.set(item.id, items.length);
      items.push(item);
    } else items[n] = item;
  }
  return { ...was, items };
}

/** What the person said. A command of a skill is in the file as tags. */
export function saidWords(text: string): string {
  const name = /^\s*<command-(?:name|message)>/.test(text) ? /<command-name>([^<]+)<\/command-name>/.exec(text)?.[1].trim() : undefined;
  if (!name) return text;
  const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1].trim();
  return `${name.startsWith("/") ? "" : "/"}${name}${args ? ` ${args}` : ""}`;
}

// ── What Claude did, in one line ─────────────────────────────────────────

export type WallChatRow = Exclude<WallChatItem, WallChatTool> | { kind: "did"; id: string; tools: WallChatTool[] };

/** Tools one after the other are one line. */
export function chatRows(items: readonly WallChatItem[]): WallChatRow[] {
  const rows: WallChatRow[] = [];
  for (const item of items) {
    const last = rows[rows.length - 1];
    if (item.kind !== "tool") rows.push(item);
    else if (last?.kind === "did") last.tools.push(item);
    else rows.push({ kind: "did", id: item.id, tools: [item] });
  }
  return rows;
}

const CHANGES = ["Edit", "MultiEdit", "Write", "NotebookEdit"];
const HELPERS = ["Task", "Agent"];
const SEARCHES = ["Grep", "Glob"];
const WEB = ["WebFetch", "WebSearch"];
/** The orchestrator's own (`orchestrator/channel.rs`). */
const NEWS = "mcp__plyloft__news";
const PROPOSES = "mcp__plyloft__propose_message";
const PROPOSES_TEAM = "mcp__plyloft__propose_team";
/** In words where it is Plyloft's own, in both the line and its details. */
const OWN: Readonly<Record<string, string>> = {
  [NEWS]: "Read what is new in your chats", [PROPOSES]: "Wrote a message for you to send", [PROPOSES_TEAM]: "Prepared a team",
};
export const toolName = (t: WallChatTool): string => OWN[t.name] ?? t.name;
const firstLine = (s: string, most = 60) => {
  const line = s.split("\n")[0].trim();
  return line.length > most || line.length < s.trim().length ? `${line.slice(0, most).trimEnd()}…` : line;
};

/** `Read 4 files · Changed 2 files · Ran npm test`, in the order they came. */
export function didWords(tools: readonly WallChatTool[]): string {
  const said = new Map<string, WallChatTool[]>();
  for (const t of tools) {
    const kind = CHANGES.includes(t.name) ? "change" : HELPERS.includes(t.name) ? "helper" : SEARCHES.includes(t.name) ? "search" : WEB.includes(t.name) ? "web" : t.name;
    said.set(kind, [...(said.get(kind) ?? []), t]);
  }
  const files = (all: WallChatTool[]) => {
    const n = new Set(all.map((t) => t.detail || t.id)).size;
    return n === 1 ? (all[0].detail ? fileNameOf(all[0].detail) : "a file") : `${n} files`;
  };
  const words = [...said].map(([kind, all]) => {
    if (kind === "Read") return `Read ${files(all)}`;
    if (kind === "change") return `Changed ${files(all)}`;
    if (kind === "Bash") return all.length === 1 && all[0].detail ? `Ran ${firstLine(all[0].detail)}` : all.length === 1 ? "Ran a command" : `Ran ${all.length} commands`;
    if (kind === "search") return "Searched the files";
    if (kind === "web") return "Looked on the web";
    if (kind === "helper") return all.length === 1 ? "Used a helper" : `Used ${all.length} helpers`;
    return OWN[kind] ?? `Used ${kind}`;
  });
  const failed = tools.filter((t) => t.outcome === "failed").length;
  const refused = tools.filter((t) => t.outcome === "denied").length;
  if (failed) words.push(`${failed} failed`);
  if (refused) words.push(`${refused} not allowed`);
  return words.join(" · ");
}

/** How one of them went, after its name and detail in the opened line. */
export const toolOutcome = (t: WallChatTool): string => ({ running: "", done: "", failed: " (failed)", denied: " (not allowed)" })[t.outcome];
/** Its detail is the path of the file it read or changed. */
export const ofFile = (t: WallChatTool): boolean => t.name === "Read" || CHANGES.includes(t.name);
/** The detail in the opened line. A command is said as it ran, whatever is in it. */
export const detailWords = (t: WallChatTool): string => (ofFile(t) ? fileTitle(t.detail) : t.detail);
/** The files in it can be pressed: not in the end of a path too long to keep
 *  whole, which would read as another path, nor where only a name is said. */
export const namesFiles = (t: WallChatTool): boolean => !t.detail.startsWith("…") && detailWords(t) === t.detail;

/** What it is doing now, while it writes nothing. */
export function doingWords(items: readonly WallChatItem[], who: string): string {
  const last = items[items.length - 1];
  if (last?.kind !== "tool" || last.outcome !== "running") return `${who} is working…`;
  if (last.name === "Read" && last.detail) return `${who} is reading ${fileNameOf(last.detail)}…`;
  if (CHANGES.includes(last.name) && last.detail) return `${who} is changing ${fileNameOf(last.detail)}…`;
  if (last.name === "Bash" && last.detail) return `${who} is running ${firstLine(last.detail)}`.replace(/…?$/, "…");
  if (HELPERS.includes(last.name)) return `A helper is working for ${who}…`;
  if (last.name === NEWS) return `${who} is reading what is new in your chats…`;
  return `${who} is working…`;
}

// ── Chat or terminal (3.3) ───────────────────────────────────────────────

/** Between two frames the box can be missing: this long is a screen. */
export const REST_MS = 400;
type Screen = (Pick<TileScreenNow, "decision" | "boxDrawn"> & Partial<Pick<TileScreenNow, "overlay">>) | null;

/** Whether what the terminal shows now can stay behind the chat: Claude's own
 *  box, with nothing asked. Anything else is the terminal's to show. */
export const chatCanCover = (s: Screen): boolean => s !== null && s.decision !== true && s.boxDrawn === true && s.overlay !== true;

export interface Cover {
  /** The terminal shows itself, whatever the person chose. */
  terminal: boolean;
  /** Since when the screen says otherwise. */
  since: number | null;
}
export const coverOf = (s: Screen): Cover => ({ terminal: !chatCanCover(s), since: null });

/** A question shows at once; the rest, and the way back, once it rests. */
export function nextCover(was: Cover, s: Screen, now: number): Cover {
  const wants = !chatCanCover(s);
  if (wants === was.terminal) return was.since === null ? was : { ...was, since: null };
  if (s?.decision === true) return { terminal: true, since: null };
  const since = was.since ?? now;
  return now - since >= REST_MS ? { terminal: wants, since: null } : { ...was, since };
}

/** Codex writes its conversation only once a message reached it. A chat the
 *  Wall's box opened has one on its way: it shows until then, this long. */
export const STARTING_MS = 8000;
/** Its message was taken and its file isn't found yet. */
export const TAKEN_MS = 1000;
/** Whether nothing can be asked behind it: nothing drawn yet, or Codex's box
 *  with no question. Any other screen is the terminal's to show. */
export function startingCovers(s: (NonNullable<Screen> & Pick<TileScreenNow, "tail">) | null, drawnBefore: boolean): boolean {
  if (!s) return !drawnBefore;
  if (s.tail.trim() === "") return s.decision !== true && s.overlay !== true;
  return s.decision === false && chatCanCover(s);
}

// ── The answer being written ─────────────────────────────────────────────

const SAID = /^⏺/;
const TOOL_ROW = /^⏺ (?:[\w-]+(?: - [\w-]+)?\(|.*\(ctrl\+o to )/;
/** What the chat shows of it. */
export const LIVE_ROWS = 12;

/** The answer's rows over Claude's box, as they stand. Null: there is none (a
 *  tool, what it printed, the person's message, a turn that is over). */
export function beingWritten(rows: readonly string[]): string[] | null {
  let box = -1;
  for (let i = rows.length - 1; i > 0; i -= 1) {
    if (CLAUDE_INPUT_LINE.test(`${rows[i]} `) && CLAUDE_BOX_RULE.test(rows[i - 1])) {
      box = i - 1;
      break;
    }
  }
  if (box < 0) return null;
  let from = 0;
  let end = box;
  for (let i = box - 1; i >= 0; i -= 1) {
    if (SAID.test(rows[i])) {
      from = i;
      break;
    }
    if (CLAUDE_INPUT_LINE.test(rows[i]) || CLAUDE_TURN_DONE.test(rows[i])) return null;
    if (CLAUDE_SPINNER.test(rows[i])) end = i;
  }
  const said = rows.slice(from, end).map((r) => r.replace(/^(?:⏺ ?| {2})/, "").trimEnd());
  if (TOOL_ROW.test(rows[from] ?? "") || said.some((r) => /^\s*⎿/.test(r))) return null;
  while (said.length && said[said.length - 1] === "") said.pop();
  while (said.length && said[0] === "") said.shift();
  return said.length ? said.slice(-LIVE_ROWS) : null;
}

const letters = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, "");

/** The conversation already has these rows, in this turn's answers. */
export function alreadySaid(items: readonly WallChatItem[], rows: readonly string[]): boolean {
  const end = letters(rows.join("")).slice(-40);
  if (!end) return true;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.kind === "user") return false;
    if (item.kind === "assistant" && letters(item.text).includes(end)) return true;
  }
  return false;
}

export interface Live {
  rows: readonly string[];
  seen: number;
}
/** Missing for a frame or two, as after a resize. */
export const LIVE_GAP_MS = 400;
/** The screen ends first, the file has it up to 1.6 s later (measured). */
export const LIVE_FILE_MS = 5000;

/** The lines to show until the conversation has them: never both. */
export function nextLive(was: Live | null, rows: readonly string[] | null, working: boolean, items: readonly WallChatItem[], now: number): Live | null {
  if (working && rows) {
    if (alreadySaid(items, rows)) return null;
    return was && was.rows.length === rows.length && was.rows.every((r, i) => r === rows[i]) ? { rows: was.rows, seen: now } : { rows, seen: now };
  }
  if (!was || alreadySaid(items, was.rows) || items[items.length - 1]?.kind === "interrupted") return null;
  return now - was.seen < (working ? LIVE_GAP_MS : LIVE_FILE_MS) ? was : null;
}

// ── A message that waits ─────────────────────────────────────────────────

export const WAIT_MS = 15_000;
/** Plyloft can't tell yet, and may in a moment. A question, a permission, a
 *  plan, the person's own text, work in progress or an end are known: those
 *  hold the message at once. */
const NOT_YET: readonly Reason[] = ["notOpen", "conversation", "turnOpen", "workingBefore", "noBox", "justTyped", "boxBefore", "questionUnread", "typedUnread", "noProof", "notDrawn", "moved", "typedUnseen", "unknown"];
export const waitsBy = (why: Reason): boolean => NOT_YET.includes(why);

/** A message of the person's, as the conversation has it. */
export interface Said { text: string; pastedImages: number; /** Where they were. */ pictures?: string[] }
/** Among what was said after it was written, this message is there: all its
 *  words; or, as Claude makes "[Image #1]" of a picture's path and puts it
 *  where it likes, its own paths and exactly the other words. Claude writes
 *  where the pictures were right after: until then nothing is proven.
 *  `pictures`: the paths Codex got one by one. It writes where its own copies
 *  are, so they are told by how many and of what kind. */
export function hasMessage(said: readonly Said[], text: string, pictures: readonly string[] = []): boolean {
  // Only to compare: what goes to Claude stays as it is.
  const same = (s: string) => letters(s.normalize("NFC"));
  const plain = (s: string) => same(s) || s.trim();
  if (pictures.length > 0) return said.some((s) => {
    // One it couldn't read is still a path there.
    let rest = s.text;
    const taken = pictures.filter((p) => !rest.includes(p) || ((rest = rest.replace(p, () => "")), false));
    const kind = (path: string) => /\.(\w+)'?$/.exec(path)?.[1].toLowerCase();
    return s.pastedImages === taken.length && plain(withoutMarks(rest)) === plain(withoutMarks(text)) && (s.pictures ?? []).every((p, n) => kind(p) === kind(taken[n] ?? ""));
  });
  return said.some((s) => {
    if (plain(s.text) === plain(text)) return true;
    const from = s.pictures ?? [];
    const rest = from.length > 0 && from.length === s.pastedImages ? withoutPaths(text, from) : null;
    return rest !== null && same(withoutMarks(rest)) === same(withoutMarks(s.text));
  });
}
/** The words before the first path: a picture's is "[Image #1]" in Claude's box. */
export const beforePath = (text: string): string => text.split(/(?:^|\s)['"]?(?:~?\/|[A-Za-z]:\\)/)[0].trim();
/** Only what was sent goes: a file dropped meanwhile stays. */
export const withoutSent = (draft: string, sent: string): string => (draft.startsWith(sent) ? draft.slice(sent.length).trimStart() : draft);

/** What is said of a message, by the AI's name. */
export const chatSays = (who: string) => ({
  working: `${who} is working. You can send this when it’s done.`,
  notReady: `Not sent: Plyloft couldn’t tell if ${who} was ready. Look at its terminal.`,
  left: `Not sent yet: your message is in ${who}’s box. Press Enter there.`,
  part: `Not sent: only part of your message is in ${who}’s box. Clear it in the terminal, then send it again.`,
  ended: `${who} closed before Plyloft saw this message arrive.`,
  notWorking: `${who} isn’t working now.`,
});
export const CHAT_CANCELLED = "Not sent.";
export const CHAT_HELD = "Not sent. Press Send when you’re ready.";
export const CHAT_UNSURE = "Plyloft can’t tell if this arrived.";
/** Back in its chat after Plyloft was closed, without what was attached. */
export const filesNotKept = (n: number) => (n > 1 ? "The files you added weren’t kept. Add them again." : "The file you added wasn’t kept. Add it again.");
export const CHAT_COMMAND = "Commands run in the terminal.";
export const CHAT_UNCLEAR = "Plyloft can’t tell which conversation this is. Go on in this terminal, or open a new chat.";
