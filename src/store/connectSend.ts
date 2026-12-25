import { tileScreenBlock } from "../ipc";
import { compareTileAnswer } from "../lib/compareIpc";
import { deliveryGate } from "../lib/compareView";
import { notReachedWords, targetAsksWords, targetEndedWords, targetUnknownWords, type CompareVendor } from "../lib/compareWords";
import { pasteIntoTile } from "../lib/pasteIntoTile";
import { isWindows } from "../lib/platform";
import { ptyWriteOwn } from "../lib/ptyOwnWrite";
import { tileScreenNow } from "../lib/tileScreen";
import { factsOfTile } from "./compareActions";
import { tileSwitching } from "./continueOnActions";
import { useTiles } from "./tileStore";

// Connect's two ways into a chat's box: the message of its role, on the
// person's press, and the wake they allowed. Both pass every guard of
// Compare's Send. Anything not known refuses.

type Free = { ok: true; vendor: CompareVendor; /** Right before the write, in the same tick. */ guard: () => string | null } | { ok: false; words: string };

/** Whether the chat in this terminal waits at an empty prompt with nothing
 *  asked, nothing typed and nothing running. */
export async function promptFree(pty: string, still: () => string | null, quiet = false): Promise<Free> {
  const tile = useTiles.getState().getTileByPtyId(pty);
  if (!tile || (tile.kind !== "claude" && tile.kind !== "codex")) return { ok: false, words: "This chat is no longer open." };
  const vendor = tile.kind;
  if (tile.status !== "running" || tile.pendingClose) return { ok: false, words: targetEndedWords(vendor) };
  const readAt = Date.now();
  try {
    // Which conversation it is in and whether a turn is open, by the CLI's
    // own file. The answer's text isn't looked at.
    const answer = await compareTileAnswer(pty, quiet);
    const screen = tileScreenNow(tile.id);
    if (!screen) return { ok: false, words: targetUnknownWords(vendor) };
    if ((await tileScreenBlock(screen.blockTail)) !== null) return { ok: false, words: targetAsksWords(vendor) };
    const guard = () => {
      const stopped = still();
      if (stopped) return stopped;
      const now = useTiles.getState().getTileByPtyId(pty);
      const live = tileScreenNow(tile.id);
      if (!now || now.id !== tile.id || now.pendingClose || tileSwitching(now.id) || !live || live.lastInputAt > readAt ||
        now.newConversation || now.connectResumePty === pty) return targetUnknownWords(vendor);
      return deliveryGate(vendor, factsOfTile(now, live), answer, "send");
    };
    const words = guard();
    return words ? { ok: false, words } : { ok: true, vendor, guard };
  } catch {
    return { ok: false, words: targetUnknownWords(vendor) };
  }
}

/** One of Plyloft's own messages, typed and sent. Null, or why it wasn't. */
export async function sendRoleMessage(pty: string, text: string, still: () => string | null): Promise<string | null> {
  const free = await promptFree(pty, still);
  if (!free.ok) return free.words;
  const id = useTiles.getState().getTileByPtyId(pty)?.id;
  if (!id) return notReachedWords(free.vendor);
  const sent = await pasteIntoTile(text, { vendor: free.vendor, windows: isWindows(), submit: true, guard: free.guard, stillWanted: () => still() === null }, {
    write: (bytes) => ptyWriteOwn(pty, bytes),
    screen: () => tileScreenNow(id),
    now: () => Date.now(),
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
  });
  return sent.ok ? null : sent.words;
}
