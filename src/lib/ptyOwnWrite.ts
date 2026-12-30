import { invoke } from "@tauri-apps/api/core";
import type { OnPermission } from "./codexPermission";
import { writeWhenDrawn } from "./ptyDrawn";

/** Plyloft's own words into a session (a Compare pass, a message for the
 *  Builder), sent right after a look at its screen: rejected, with nothing
 *  written, while anything typed before still waits there — queued behind it
 *  they would land on another screen (`pty_io.rs`, `PTY_BUSY`) — or while the
 *  session printed something the window hasn't drawn. `refuse` looks at the
 *  drawn screen right before each try. Resolves only once written. What a
 *  person types goes through `ptyWrite`. */
export function ptyWriteOwn(id: string, data: Uint8Array, refuse: () => string | null, sleep?: (ms: number) => Promise<void>) {
  return writeWhenDrawn(id, refuse, (drawn) => invoke<void>("pty_write", { id, data: Array.from(data), own: true, drawn }), sleep);
}

/** The tile's name typed for the member (`cliRename.ts`), the same way. */
export function ptyWriteRename(id: string, data: Uint8Array, refuse: () => string | null) {
  return writeWhenDrawn(id, refuse, (drawn) => invoke<void>("pty_write", { id, data: Array.from(data), automaticRename: true, drawn }));
}

/** A key the person pressed on Codex's own permission question. */
export function ptyWriteAnswer(id: string, data: Uint8Array, permission: OnPermission) {
  return invoke<void>("pty_write", { id, data: Array.from(data), permission });
}
