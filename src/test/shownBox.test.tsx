// 1.184.2: with the card open, its terminal must show the free box too. It
// draws the CLI's grey suggestion, which the backend's rows never hold: under a
// footer Plyloft doesn't know, that text held every ordinary message.
import { describe, expect, it } from "vitest";
import { Terminal } from "@xterm/xterm";
import { shownBox } from "../lib/inputRow";
import { boxFree } from "../lib/writeAtFreeBox";

const RULE = "─".repeat(40);
const above = "✻ Worked for 3s · done 9:20 AM";

async function drawn(rows: string[]): Promise<Terminal> {
  const term = new Terminal({ cols: 60, rows: 20, allowProposedApi: true });
  await new Promise<void>((done) => term.write(rows.join("\r\n"), done));
  return term;
}
const claude = (input: string, footer: string[]) => [above, "", RULE, input, RULE, ...footer];
const free = async (vendor: "claude" | "codex", rows: string[], backend: string[]) =>
  boxFree({ vendor, rows: backend, lastOutputAt: null }, shownBox(await drawn(rows), vendor), 0);

const SUGGESTION = "❯ \x1b[7mF\x1b[27m\x1b[2mix the failing test\x1b[22m";
const STATUS = ["  app  main  42% context"];

describe("the box as the card's terminal shows it", () => {
  it("reads a grey suggestion as the empty box it is, over a status line of the person's own", async () => {
    expect(await free("claude", claude(SUGGESTION, STATUS), claude("❯", STATUS))).toBe(true);
    expect(await free("claude", claude("❯ \x1b[90mfix the failing test\x1b[39m", STATUS), claude("❯", STATUS))).toBe(true);
  });

  it("finds the box, not a prompt sign in that status line", async () => {
    const status = ["  ❯ node 24", "  ⏵⏵ auto mode on (shift+tab to cycle)"];
    expect(shownBox(await drawn(claude(SUGGESTION, status)), "claude")).toBe(claude("❯", status).join("\n"));
  });

  it("keeps what the person typed", async () => {
    for (const typed of ["❯ fix it", "❯ \x1b[7mf\x1b[27m", "❯ \x1b[7mf\x1b[27mix", "❯ fix\x1b[2m the failing test\x1b[22m"]) {
      expect(await free("claude", claude(typed, STATUS), claude("❯", STATUS)), JSON.stringify(typed)).toBe(false);
    }
  });

  it("reads Codex's own suggestion the same way", async () => {
    const codex = (input: string) => ["─ Worked for 3s • 11:22", "", input, "", "  GPT-6.3 Astra low · ~/code/app"];
    expect(await free("codex", codex("› \x1b[2mSummarize recent commits\x1b[22m"), codex("›"))).toBe(true);
    expect(await free("codex", codex("› Summarize recent commits"), codex("›"))).toBe(false);
  });
});
