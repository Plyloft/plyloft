// Codex 0.180.0 on Windows, the first time: it asks to set up its sandbox,
// sets it up, and leaves a notice over its empty box. Rows as read in the
// tile (2027-01-02, 92 columns); the texts are also in Codex's own source.
import { describe, expect, it } from "vitest";
import { deliveryGate, type TileFacts } from "../lib/compareView";
import { seenOf } from "../lib/teamRun";
import { codexBoxProof, codexScreenFacts, liveScreenFacts, type TileScreenNow } from "../lib/tileScreen";

const BANNER = [" ", "  >_ OpenAI Codex (v0.180.0)", "     C:\\ply-test\\giro-1193\\lab\\com.mbadv.ply.test\\…\\repo\\.plyloft-worktrees\\copy-51b6393f", " "];
const READY = ["• Sandbox ready", "  Codex can now safely edit files and execute commands in your computer"];
/** The same at 56 columns: the rest starts at the first column. */
const READY_56 = ["• Sandbox ready", "  Codex can now safely edit files and execute commands in", "your computer"];
const GAP = Array<string>(32).fill("");
const LOCAL = "  Local  ctrl+x b cycle";
const PAD = " ".repeat(92);
const FOOT = [PAD, "  GPT-6.3 Astra low · C:\\ply-test\\giro-1193\\lab\\com.mbadv.ply.test\\app-", "  tester\\rehearsal\\repo\\.plyloft-worktrees\\copy-51b6393f", "  ← for agents · ? for shortcuts"];
const BOX = [LOCAL, " ", PAD, "› Ask Codex to do anything".padEnd(92), ...FOOT];
const REAL = [...BANNER, ...READY, ...GAP, ...BOX];
const SETTING_UP = [
  ...BANNER, ...GAP, LOCAL, " ", "• Setting up sandbox... (0s)", "  └ Hang tight, this may take a few minutes", " ", PAD,
  "› Input disabled until setup completes.", PAD, "  GPT-6.3 Astra low · C:\\ply-test\\giro-1193\\lab",
];
const QUESTION = [
  ...BANNER, ...GAP, "  Set up the Codex agent sandbox to protect your files and control network access. Learn", "  more <https://developers.openai.com/codex/windows>", " ", " ",
  "› 1. Set up default sandbox (requires Administrator permissions)", "  2. Use non-admin sandbox (higher risk if prompt injected)", "  3. Quit", " ", "  enter select · esc back",
];
const FAILED = [
  ...BANNER, ...GAP, "  Couldn't set up your sandbox with Administrator permissions", " ",
  "  You can still use Codex in a non-admin sandbox. It carries greater risk if prompt", "  injected.", "  Learn more <https://developers.openai.com/codex/windows>", " ", " ",
  "› 1. Try setting up admin sandbox again", "  2. Use Codex with non-admin sandbox", "  3. Quit", " ", "  enter select · esc back",
];

const facts = (rows: readonly string[]) => codexScreenFacts(rows.length, (i) => rows[i]);
const read = (rows: readonly string[]) => liveScreenFacts("codex", rows, null);
const gate = (rows: readonly string[]) => {
  const s = read(rows);
  const f: TileFacts = {
    id: "t", vendor: "codex", label: "t", live: true, ended: false, question: s.decision, draft: s.draft, promptIdle: s.promptIdle,
    working: s.working, readyBox: s.readyBox, boxDrawn: s.boxDrawn, boxIdle: s.boxIdle, boxAsked: s.boxAsked,
  };
  return deliveryGate("codex", f, { vendor: "codex", conversation: "unstarted", turn: "none", cut: false }, "send");
};
const seen = (rows: readonly string[]) =>
  seenOf({ status: "running", ptyId: "p", promptBoxIdle: true, menuInView: false, pendingClose: false }, { ...read(rows), overlay: false, lastOutputAt: 0, lastInputAt: 0, holds: () => null } as TileScreenNow);

describe("Codex's sandbox on Windows", () => {
  it.each([
    ["the real screen", REAL],
    ["wrapped at 56 columns", [...BANNER, ...READY_56, ...GAP, ...BOX]],
    ["wrapped with an indent", [...BANNER, READY[0], "  Codex can now safely edit files and", "  execute commands in your computer", ...GAP, ...BOX]],
    ["without the Local hint", [...BANNER, ...READY, ...GAP, ...BOX.slice(1)]],
  ])("its notice over an empty box is the start screen: %s", (_, rows) => {
    expect(codexBoxProof(rows).ready).toBe(true);
    expect(gate(rows)).toBeNull();
    expect(facts(rows)).toEqual({ turn: false, start: true });
    expect(seen(rows)).toEqual({ at: "prompt" });
  });

  it.each([
    ["half of it", [...BANNER, READY[0], ...GAP, ...BOX]],
    ["its end is missing", [...BANNER, ...READY_56.slice(0, 2), ...GAP, ...BOX]],
    ["another word in it", [...BANNER, READY[0], READY[1].replace("safely ", ""), ...GAP, ...BOX]],
    ["more right under it", [...BANNER, ...READY, "  and more", ...GAP, ...BOX]],
    ["a row after it", [...BANNER, ...READY, " ", "• Explored", ...GAP, ...BOX]],
    ["something said before it", [...BANNER, "› Say ORANGE", " ", ...READY, ...GAP, ...BOX]],
    ["an error before it", [...BANNER, "■ Could not read Windows sandbox configuration", " ", ...READY, ...GAP, ...BOX]],
    ["the banner out of sight", [...READY, ...GAP, ...BOX]],
    ["a prompt just sent", [...BANNER, ...READY, " ", "› Review the changes", ...GAP, ...BOX]],
    ["a turn at work", [...BANNER, ...READY, ...GAP, "• Working (2s • esc to interrupt)", " ", ...BOX.slice(2)]],
  ])("anything else is no proof: %s", (_, rows) => {
    expect(codexBoxProof(rows).ready).toBe(false);
    expect(gate(rows)).not.toBeNull();
    expect(facts(rows).start).toBe(false);
  });

  it("text of the person in the box is never written over", () => {
    const typed = [...BANNER, ...READY, ...GAP, LOCAL, " ", PAD, "› fix the login", PAD, FOOT[1], FOOT[2]];
    expect(codexBoxProof(typed).ready).toBe(false);
    expect(gate(typed)).not.toBeNull();
    const under = [...BANNER, ...READY, ...GAP, LOCAL, " ", PAD, "›", "  fix the login", ...FOOT];
    expect(read(under).draft).toBe(true);
    expect(gate(under)).not.toBeNull();
  });

  it("nothing while it sets up: it works, and that is no turn of the conversation", () => {
    for (const rows of [SETTING_UP, [...BANNER, ...READY, ...SETTING_UP.slice(BANNER.length)]]) {
      expect(codexBoxProof(rows).ready).toBe(false);
      expect(codexBoxProof(rows).idleShape).toBe(false);
      expect(gate(rows)).not.toBeNull();
      // Seen as a turn, the start screen after it would read as a /new.
      expect(facts(rows)).toEqual({ turn: false, start: false });
      expect(seen(rows)).toEqual({ at: "working" });
    }
  });

  it.each([["the question", QUESTION], ["what it says when it failed", FAILED]])("nothing into %s", (_, rows) => {
    expect(read(rows).decision).toBe(true);
    expect(gate(rows)).not.toBeNull();
    expect(seen(rows).at).toBe("asks");
  });
});
