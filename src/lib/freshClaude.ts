/**
 * 1.186.0: Claude Code 2.1.358 animates its welcome screen for a while, and a
 * tile just opened read "Working · 30s" with nothing asked of it.
 *
 * Until something was sent to the conversation, what Claude draws above its
 * box is its own welcome, not work — but only while that box is proven empty
 * and no sign of a running turn is on the screen. A resumed conversation is
 * left to the ordinary rules. No glyph is filtered: the next welcome screen
 * may draw others.
 */
import { claudeBoxProof, liveScreenFacts } from "./tileScreen.ts";

export function welcomeOnly(tile: {
  kind: string;
  resumed: boolean;
  /** Something went in: a line of the person's, or text of Plyloft's. */
  sent: boolean;
  rows: readonly string[];
  /** The input row's cells: Claude's own faint suggestion is no draft. */
  cells: Parameters<typeof liveScreenFacts>[2];
}): boolean {
  if (tile.kind !== "claude" || tile.resumed || tile.sent) return false;
  const facts = liveScreenFacts("claude", tile.rows, tile.cells);
  return claudeBoxProof(tile.rows).ready && facts.draft === false && !facts.decision && facts.working !== true;
}
