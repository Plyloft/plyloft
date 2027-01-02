import { WallGrid, WallRow, WallRows, WallSurface, WallTile, wallSentence, wallStateLine, wallStateWords } from "../components/wall";
import type { ClaudeAccountRow } from "../ipc";
import type { WallItem, WallMember, WallReason, WallState } from "../lib/wallItems";
import { wallTileProps, type SpeakerFacts } from "../lib/wallSentence";

const MIN = 60_000;
export const NOW = 100 * MIN;
const none = () => {};
export const ACCOUNTS = [{ id: null, name: "Personal" }, { id: "work", name: "Work" }] as ClaudeAccountRow[];

export const state = (kind: WallState["kind"], question?: WallState["question"], ago = 4): WallState => ({ kind, since: NOW - ago * MIN, ...(question ? { question } : {}) });
export const chat = (id: string, ai: WallMember["ai"], its: WallState, over: Partial<WallMember> = {}): WallMember => ({
  id, role: "chat", ai, account: { known: true, id: "main" }, model: null, name: null, place: "project", state: its,
  tileId: id, ptyId: id, conversation: null, cardId: null, ...over,
});
export const item = (name: string, members: WallMember[], over: Partial<WallItem> = {}): WallItem => ({
  id: name, viewKey: name, kind: "chat", workspaceId: "w", name, startedAt: 1, place: "project",
  state: members[0] ? { ...members[0].state, by: members[0].id } : { kind: "yourTurn", since: null, by: null },
  members, cards: [], pr: null, checked: null, reason: null, ...over,
});
const by = (its: WallState, id: string | null) => ({ state: { ...its, by: id } });
export const why = (words: string, because: WallReason["why"]): WallReason => ({ why: because, words, member: null, cardId: null, more: 0 });
const work = { account: { known: true, id: "work" } } as const;
const limit = state("paused", "usageLimit");
const over = state("yourTurn");

/** What is known of each chat, and the item it is in: what the Wall gets. */
const CASES: [WallItem, SpeakerFacts?][] = [
  [item("Sign-in page", [chat("a", "claude", state("asks", "choice"), work)]), { waiting: "Should people stay signed in after they close the browser?" }],
  [item("Prices test", [chat("a", "codex", state("asks", "choice"))]), { question: "Would you like to run the following command? · $ npm test", permission: { does: "run", what: "npm test" } }],
  [item("Old files", [chat("a", "claude", state("asks", "choice"))]), { question: "Do you want to proceed? · Bash command · rm -rf build dist and…", permission: null }],
  [item("Calendar", [
    chat("l", "claude", state("idle"), { role: "lead" }), chat("p", "claude", state("working"), { role: "worker" }),
    chat("q", "codex", state("asks", "choice"), { role: "worker" }), chat("r", "codex", state("idle"), { role: "reviewer" }),
  ], { kind: "team", ...by(state("asks", "choice"), "q") }), { question: "Which day does the week start on?" }],
  [item("New folder", [chat("a", "codex", state("asks", "trust"))])],
  [item("Colours", [chat("a", "claude", over)]), { answer: { text: "Which blue do you want?", asks: true } }],
  [item("Export to PDF", [chat("a", "claude", over)], { kind: "card", checked: true, reason: why("Ready to ship", "ship") })],
  [item("Prices", [chat("a", "claude", state("asks", "choice"))]), { question: "Do you want to make this edit to prices.ts?", permission: { does: "change", what: "prices.ts" } }],
  [item("Search in notes", [chat("a", "codex", state("working"))])],
  [item("Print a note", [chat("a", "claude", over, work)], { kind: "card", checked: false, reason: why("Checks failed", "card") })],
  [item("Broken links", [chat("a", "claude", over)]), { answer: { text: "Two links are broken.", asks: false } }],
  [item("Dark mode", [chat("a", "claude", over)], { kind: "copy", checked: false }), { answer: { text: "The settings page now has a dark mode.", asks: false } }],
  [item("Side menu", [chat("builder:k", "claude", over, { role: "builder" })], { kind: "card", checked: false, reason: why("Your turn", "done") }), { answer: { text: "I added the menu.", asks: false } }],
  [item("Invoices", [chat("a", "codex", over)], { kind: "card", checked: false, reason: { ...why("Ready to ship", "ship"), skipped: "review" } })],
  [item("Keys", [chat("a", "claude", state("asks", "choice"))]), { permission: { does: "create", what: "../../.ssh/authorized_keys" } }],
  [item("Welcome email", [chat("a", "codex", over)]), { answer: { text: null, asks: false } }],
  [item("Help page", [chat("a", "claude", limit, work)]), { resetsAt: "3:30pm (Europe/Rome)" }],
  [item("News page", [chat("a", "claude", limit)])],
  [item("Footer", [chat("a", "claude", state("paused", undefined, 65), { account: { known: false } })])],
  [item("Menu", [chat("a", "codex", state("unknown"))])],
  [item("Stopped halfway", [chat("a", "codex", over)]), { answer: null }],
];

/** Real cases, through the same code as the app's Wall: for screenshots. */
export function WallSentences() {
  const tiles = CASES.map(([it, facts]) => wallTileProps(it, { now: NOW, accounts: ACCOUNTS, of: () => facts ?? {} }));
  return (
    <WallSurface style={{ height: "100vh", overflow: "auto", display: "grid", gridTemplateColumns: "minmax(0, 1fr) 300px" }}>
      <div style={{ borderRight: "1px solid var(--wall-line)" }}>
        <WallGrid label="What each tile says">
          {tiles.map((t) => (
            <WallTile key={t.name} {...t} onOpen={none} />
          ))}
        </WallGrid>
      </div>
      <WallRows label="The same in a list">
        {tiles.map((t) => (
          <WallRow key={t.name} label={t.name} detail={wallSentence(t) ?? wallStateLine(t)} mark={{ state: t.state, words: wallStateWords(t) }} onPress={none} />
        ))}
      </WallRows>
    </WallSurface>
  );
}
