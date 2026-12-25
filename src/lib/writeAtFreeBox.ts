// 1.184.2: Plyloft answers no screen of an AI. Every message Plyloft writes
// into a Builder's session by itself goes through here: the screen is read
// right then, and the bytes are written only if it is the CLI's free prompt
// box and is still the same screen at the write (`builder_box_write`).
// Pure over its deps.
import { settledTail, turnRunningMatcherFor } from "./attention.ts";
import { promptBoxState } from "./promptBoxState.ts";
import type { BuilderBoxRead } from "./builderBoxIpc.ts";

/** Nothing was typed: the session isn't at its empty prompt. Whoever sent the
 *  message keeps it. */
export const BOX_NOT_FREE_ERROR = "The Builder's session isn't at its prompt, so nothing was typed.";
export function isBoxNotFree(error: unknown): boolean {
  return (error instanceof Error ? error.message : error) === BOX_NOT_FREE_ERROR;
}

export interface FreeBoxDeps {
  /** The screen as the backend draws it now; null when it can't be read. */
  read(): Promise<BuilderBoxRead | null>;
  /** The same screen as the card's own terminal shows it; null when no
   *  terminal shows it. */
  shown(): string | null;
  /** The person is typing there. */
  held(): boolean;
  /** False when the screen changed since `rows`: nothing was written. */
  write(rows: string[], data: Uint8Array): Promise<boolean>;
  now(): number;
  sleep(ms: number): Promise<void>;
}

/** Codex moves its dots, and a turn's end repaints: read again. */
const TRIES = 6;
const AGAIN_MS = 60;
/** With nothing printed for this long the card's terminal has drawn all the
 *  session wrote, so it may prove the box where the backend's grid, resized
 *  since, can't be read. */
const SHOWN_SETTLED_MS = 1_000;

export function boxFree(seen: BuilderBoxRead, shown: string | null, now: number): boolean {
  if (seen.typedUnseen || seen.unread) return false;
  const own = promptBoxState(seen.vendor, seen.rows);
  if (own === "asking") return false;
  const live = shown === null || shown.trim() === "" ? null : promptBoxState(seen.vendor, shown.split("\n"));
  // The card's own terminal shows something else: that is no proof.
  if (own === "free") return live === null || live === "free";
  return live === "free" && (seen.lastOutputAt === null || now - seen.lastOutputAt >= SHOWN_SETTLED_MS);
}

/** No free box, though nothing says why: no question, no turn running, no
 *  keys of the person's on their way there. */
export function boxUnproven(seen: BuilderBoxRead, shown: string | null, now: number): boolean {
  if (seen.typedUnseen || boxFree(seen, shown, now)) return false;
  return [seen.rows, ...(shown ? [shown.split("\n")] : [])].every(
    (rows) => promptBoxState(seen.vendor, rows) !== "asking" && !turnRunningMatcherFor(seen.vendor)(settledTail(rows, 20).join("\n")),
  );
}

/** Write `data` once `ok` says the screen takes it. False: nothing written. */
export async function writeWhen(
  deps: FreeBoxDeps,
  data: Uint8Array,
  ok: (seen: BuilderBoxRead, shown: string | null) => boolean = (seen, shown) => boxFree(seen, shown, deps.now()),
): Promise<boolean> {
  for (let i = 0; i < TRIES; i++) {
    if (i > 0) await deps.sleep(AGAIN_MS);
    const seen = await deps.read();
    if (!seen || seen.typedUnseen || seen.unread || deps.held() || !ok(seen, deps.shown())) return false;
    if (await deps.write(seen.rows, data)) return true;
  }
  return false;
}
