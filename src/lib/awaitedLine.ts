// The tiles Plyloft is about to type one line into (`runInTile.ts`:
// Diagnostics' `gh auth login`, a card's Try it). Until that line is sent the
// person's keys go nowhere: sent before it they would join it on the shell's
// line, and kept until after it they could answer a question nobody has seen.

const awaited = new Set<string>();

export function awaitLine(tileId: string): void {
  awaited.add(tileId);
}

/** The line was sent, or won't be: the keys are the person's again. */
export function lineSettled(tileId: string): void {
  awaited.delete(tileId);
}

export function awaitsLine(tileId: string | undefined): boolean {
  return tileId !== undefined && awaited.has(tileId);
}
