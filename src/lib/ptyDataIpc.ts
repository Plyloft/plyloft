// PTY output from the backend, through the window's one listener
// (`ptyDataHub.ts`). Its own module: `ipc.ts` doesn't grow.
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { createPtyDataHub, type PtyDataHandler, type PtyDataPayload } from "./ptyDataHub";

const ptyData = createPtyDataHub((onPacket) => listen<PtyDataPayload>("pty://data", (e) => onPacket(e.payload)));

/** Only for the ids `wants` takes (absent: all). Never write into the bytes. */
export function onPtyData(handler: PtyDataHandler, wants?: (id: string) => boolean): Promise<UnlistenFn> {
  return ptyData.subscribe(handler, wants);
}
