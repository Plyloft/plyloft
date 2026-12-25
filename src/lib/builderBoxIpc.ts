import { invoke } from "@tauri-apps/api/core";

// 1.184.2: the one way a message of Plyloft's goes into a Builder's terminal
// (`builder_box.rs`): its screen as the backend drew it this instant, and a
// write that happens only while that is still the screen. Out of `ipc.ts` for
// its line cap.

/** A Builder session's whole screen now (`BoxRead`). The person's screen:
 *  judged in memory, never logged or kept. */
export type BuilderBoxRead = {
  vendor: string;
  /** Top to bottom; the CLI's own grey text in its input row left out. */
  rows: string[];
  /** When its PTY last printed (ms); null if it never did. */
  lastOutputAt: number | null;
  /** The person typed text the screen doesn't show yet, or may not
   *  (`pty_typed.rs`): the box isn't known, however empty it looks. */
  typedUnseen?: boolean;
  /** The text in the box is the person's. */
  typed?: boolean;
  /** Its program hasn't read something yet: not known either. */
  unread?: boolean;
};

/** Null when the session isn't a live Builder's. */
export function builderBoxRead(ptyId: string) {
  return invoke<BuilderBoxRead | null>("builder_box_read", { ptyId });
}

/** True once written; false, with nothing written, when the screen is no
 *  longer the one `rows` shows. */
export function builderBoxWrite(ptyId: string, rows: string[], data: Uint8Array) {
  return invoke<boolean>("builder_box_write", { ptyId, rows, data: Array.from(data) });
}
