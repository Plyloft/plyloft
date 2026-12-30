// Claude Code 2.1.358 asks before its first call of Plyloft's own tool. The
// rows are the ones a real team showed, wide and narrow.
import { expect, it } from "vitest";
import { asksConnectTool } from "../lib/questionText";

const RULE = "─".repeat(60);
const ask = (title: string, first = " ❯ 1. Yes") => ["⏺ Calling ply_connect… (ctrl+o to expand)", RULE, " Tool use", "", ` ${title}`, "", " About the tool:",
  " │ List the currently connected peers with launch IDs,", " (ctrl+o to expand description)", "", " Do you want to proceed?", first,
  "   2. Yes, and don't ask again for this tool in this project", "   3. No", "", " tab to amend · esc to cancel"];
const PEERS = "ply_connect — Peers Tool: (MCP)";

it("knows the question about Plyloft's own tool, wherever the mark is", () => {
  expect(asksConnectTool(ask(PEERS))).toBe(true);
  expect(asksConnectTool(ask(PEERS, " ❯    Yes"))).toBe(true);
  expect(asksConnectTool(ask(PEERS).filter(Boolean))).toBe(true);
  expect(asksConnectTool(ask("ply_connect — Receive Tool: (MCP)"))).toBe(true);
});

it("and no other: another tool, a command, words of the chat, a screen cut above", () => {
  expect(asksConnectTool(ask("github — Peers Tool: (MCP)"))).toBe(false);
  expect(asksConnectTool(ask(PEERS).map((r) => (r === " Tool use" ? " Bash command" : r)))).toBe(false);
  expect(asksConnectTool([PEERS, ...ask("npm test")])).toBe(false);
  expect(asksConnectTool(ask(PEERS).slice(2))).toBe(false);
  expect(asksConnectTool([...ask(PEERS).slice(0, 10), "❯ ", RULE])).toBe(false);
  expect(asksConnectTool([])).toBe(false);
});
