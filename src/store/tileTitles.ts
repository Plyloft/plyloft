import { terminalTileRename, terminalTileTitle } from "../ipc";
import { useTiles, type Tile } from "./tileStore";

/**
 * Terminals block P2 (owner, 2026-10-21): a Claude or Codex tile takes its
 * name from its conversation — first the opening words of the member's first
 * message, then the CLI's own title (Claude Code's), read by the backend from
 * the CLI's files on this computer (`terminal_tile_title`). A name the member
 * gives always wins. A tile with no title yet is looked at often; one with a
 * title, now and then (a `/clear` moves it to a new conversation).
 */
const SOON_MS = 8_000;
const LATER_MS = 30_000;

const lastLook = new Map<string, number>();
/** 1.181.0 (owner, 2026-12-09): tiles Continue on just moved to another
 *  account, by tile id, whose name is passed to Claude's copy of the
 *  conversation even when the conversation gave it (so Claude's own
 *  `/resume` list shows it). In memory only; taken at the tile's next
 *  follow. */
const movedByContinueOn = new Set<string>();

/** Continue on restarted the tile `tileId` on another account. */
export function passNameAfterContinueOn(tileId: string): void {
  movedByContinueOn.add(tileId);
}
let timer: ReturnType<typeof setInterval> | null = null;
let busy = false;

function named(tile: Tile): boolean {
  return (tile.kind === "claude" || tile.kind === "codex") && tile.ptyId != null && tile.status === "running";
}

async function look(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    const now = Date.now();
    const all = Object.values(useTiles.getState().byWorkspace).flatMap((ws) => ws.tiles);
    const tiles = all.filter(named);
    // A moved tile that is gone (closed, restarted again) passes nothing.
    for (const id of [...movedByContinueOn]) if (!all.some((t) => t.id === id && t.status === "running")) movedByContinueOn.delete(id);
    // An ended PTY is never looked at again.
    const running = new Set(tiles.map((t) => t.ptyId!));
    for (const ptyId of [...lastLook.keys()]) if (!running.has(ptyId)) lastLook.delete(ptyId);
    for (const tile of tiles) {
      const ptyId = tile.ptyId!;
      const every = tile.labelSource ? LATER_MS : SOON_MS;
      if (now - (lastLook.get(ptyId) ?? 0) < every) continue;
      lastLook.set(ptyId, now);
      const got = await terminalTileTitle(ptyId, tile.codexChange).catch(() => null);
      if (!got) continue;
      const store = useTiles.getState();
      const current = store.getTileByPtyId(ptyId);
      if (!current || !named(current) || current.id !== tile.id || current.codexChange !== tile.codexChange) continue;
      if (got.cliSessionId) store.setCliSession(current.id, got.cliSessionId);
      // 1.179.0 (C2): the account the backend spawned it on (absent: Main).
      if (current.kind === "claude") store.setTileAccount(current.id, got.account ?? null);
      const name = current.labelSource === "user" ? current.userName : undefined;
      if (name) {
        if (got.followed && !got.continued && got.conversationNamed && current.pendingCliRename && tile.userName === current.userName) {
          // A delayed pencil command belongs to the old conversation, not
          // to a different named chat selected in the CLI.
          queueCliRename(current.id, undefined);
        } else if (got.followed && !got.conversationNamed) {
          // P2 walk: after a `/clear` the tile is in a new conversation with
          // no name of its own; the member's goes to it (`/rename` again, once
          // idle). A `/resume`d one keeps its own.
          store.markUserLabel(current.id, name);
        } else if (got.titleSource !== "user") {
          // Challenger round 1: a restarted tile's new row takes the member's
          // name too.
          void terminalTileRename(ptyId, name, current.codexChange?.generation).catch(() => {});
        }
      }
      if (got.followed && movedByContinueOn.has(current.id)) {
        // 1.181.0 (owner, 2026-12-09): after Continue on, Claude goes on in a
        // copy of the conversation; the name it had (one the conversation
        // gave too) is typed into it as `/rename`, through the same guarded
        // path (`Terminal`: idle prompt, nothing the member typed). Only
        // into that copy: a `/clear` meanwhile passes nothing.
        movedByContinueOn.delete(current.id);
        const kept = got.title?.trim();
        if (got.continued && !got.conversationNamed && !name && kept && current.labelSource === "auto") {
          queueCliRename(current.id, kept);
        }
      } else if (got.followed && !got.continued && !name && current.pendingCliRename) {
        // Review S3-10: the automatic name waited (the member was typing)
        // and Claude moved to a conversation that isn't the copy (`/clear`):
        // it never goes there.
        queueCliRename(current.id, undefined);
      }
      // A lookup started before the pencil edit (or "Use the automatic name")
      // may still return the old user title. Keep its identity updates only.
      if (!got.title || tile.userName !== current.userName) continue;
      // Renamed inside the CLI (`/rename`): the member's name too.
      useTiles.getState().setTitleLabel(tile.id, got.title, got.titleSource === "user" ? "user" : "auto");
    }
  } finally {
    busy = false;
  }
}

/** 1.181.0: `name` to be passed to tile `tileId`'s CLI (`/rename`, once
 *  idle; `undefined`: none any more) — its label and where it came from
 *  stay as they are. */
function queueCliRename(tileId: string, name: string | undefined): void {
  useTiles.setState((s) => {
    for (const [wsId, ws] of Object.entries(s.byWorkspace)) {
      const idx = ws.tiles.findIndex((t) => t.id === tileId);
      if (idx < 0) continue;
      const tiles = [...ws.tiles];
      tiles[idx] = { ...tiles[idx], pendingCliRename: name };
      return { byWorkspace: { ...s.byWorkspace, [wsId]: { ...ws, tiles } } };
    }
    return s;
  });
}

/** The name a tile still has to pass to its CLI (`/rename`), by PTY. */
export function pendingCliRenameOf(byWorkspace: Record<string, { tiles: Tile[] }>, ptyId: string): string | null {
  for (const ws of Object.values(byWorkspace)) {
    const tile = ws.tiles.find((t) => t.ptyId === ptyId);
    if (tile) return tile.pendingCliRename ?? null;
  }
  return null;
}

/** Look at this tile at the next pass ("Use the automatic name"). */
export function lookSoon(ptyId: string): void {
  lastLook.delete(ptyId);
}

/** Retire first. The next normal poll retries a failed notification and
 * checks for a verified writer after Codex has processed the selection. */
export function notifyCodexChange(ptyId: string): void {
  const change = useTiles.getState().getTileByPtyId(ptyId)?.codexChange;
  if (!change) return;
  lookSoon(ptyId);
  void terminalTileTitle(ptyId, change, true).catch(() => lookSoon(ptyId));
}

/** App start, beside the other tile subscriptions. Idempotent. */
export function startTileTitles(): void {
  if (timer) return;
  timer = setInterval(() => void look(), 4_000);
}

/** Tests: stop and forget. */
export function stopTileTitlesForTests(): void {
  if (timer) clearInterval(timer);
  timer = null;
  lastLook.clear();
  movedByContinueOn.clear();
  busy = false;
}

/** Tests: one look now. */
export const lookForTileTitles = look;
