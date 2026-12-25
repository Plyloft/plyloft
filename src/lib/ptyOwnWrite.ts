import { invoke } from "@tauri-apps/api/core";

/** Plyloft's own words into a session (a Compare pass, a message for the
 *  Builder), sent right after a look at its screen: rejected, with nothing
 *  written, while anything typed before still waits there — queued behind it
 *  they would land on another screen (`pty_io.rs`, `PTY_BUSY`). Resolves only
 *  once written. What a person types goes through `ptyWrite`. */
export function ptyWriteOwn(id: string, data: Uint8Array) {
  return invoke<void>("pty_write", { id, data: Array.from(data), own: true });
}
