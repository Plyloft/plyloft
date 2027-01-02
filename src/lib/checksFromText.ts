import type { VerifyKind } from "../ipc";
import { verifyStepText } from "./repositoryPage.ts";

/** The steps are shown as `a → b`; what people type for an arrow counts too. */
const ARROW = /\s*→\s*|\s+[-=]>\s+/g;
/** What is in quotes is the command's own: the same length, with nothing in it. */
const unquoted = (text: string) => text.replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, (q) => "_".repeat(q.length));

function partsOf(line: string): string[] {
  const parts: string[] = [];
  let from = 0;
  for (const arrow of unquoted(line).matchAll(ARROW)) {
    parts.push(line.slice(from, arrow.index));
    from = arrow.index + arrow[0].length;
  }
  return [...parts, line.slice(from)].map((p) => p.trim());
}

/**
 * Card 6.4: the one line of "Checks before shipping" as steps. A check that
 * runs something else than what is written could pass without checking, so
 * what can't be read as steps is refused, in words.
 */
export function checksFromText(
  text: string,
  offered: readonly (readonly VerifyKind[])[],
): { steps: VerifyKind[] | null } | { refused: string } {
  const said = text.trim();
  if (!said) return { steps: null };
  const line = (steps: readonly VerifyKind[]) => steps.map(verifyStepText).join(" → ");
  const whole = offered.find((steps) => line(steps) === said);
  if (whole) return { steps: [...whole] };
  const known = new Map(offered.flat().map((step) => [verifyStepText(step), step]));
  const steps: VerifyKind[] = [];
  for (const part of partsOf(said)) {
    const same = known.get(part);
    if (same) steps.push(same);
    else if (!part) return { refused: "A step is missing beside the arrow." };
    else if (/^\/[\w:-]+(\s|$)/.test(part)) return { refused: `“${part}” is a command for Claude, and here only a terminal command works. Example: npm test` };
    else if (part.startsWith("#")) return { refused: "A line that starts with # runs nothing." };
    // Bash answers "fine" at once for what it leaves running.
    else if (/(^|[^&])&($|[^&>])/.test(unquoted(part).replace(/[<>]&/g, ""))) return { refused: "With a single & a command goes on by itself, and nobody sees how it ends. Use && instead." };
    // `a && b; c` ends well when a fails, also with `bash -e`.
    else if (/&&.*;\s*\S/.test(unquoted(part))) return { refused: "With a ; after && a command that fails can go unseen. Use && instead of the ;." };
    else steps.push({ kind: "script", path: part });
  }
  return { steps };
}
