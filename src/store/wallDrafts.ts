/**
 * The texts written in the Wall's chats and not sent, kept with the box
 * (`wall_box.json`), so that a chat or a Plyloft closed meanwhile loses none. One for
 * each conversation: it is back in the field of the chat that has that
 * conversation, and nothing sends it but the person. Files aren't kept: how
 * many there were is, to say so.
 */
import { joined } from "../lib/wallBoxWords";
import { CHAT_UNSURE, filesNotKept } from "../lib/wallChat";
import type { PausedSession } from "./pausedStore";
import { useTiles, type Tile } from "./tileStore";
import { boxOf, keepDrafts, loadWallBox, type Draft } from "./wallBox";
import { chatViewOf, setChatView, useWallChatView } from "./wallChatView";

const keyOf = (d: { kind: string; conversation: string }) => `${d.kind}:${d.conversation}`;
/** The chats whose text is the one kept for that conversation. */
const held = new Map<string, { ws: string; key: string }>();
const asked = new Set<string>();
/** Of chats just closed, for when their conversation is open again. */
let closed: readonly { ws: string; draft: Draft }[] = [];

const views = () => useWallChatView.getState().byTile;
const wsOf = (id: string) => Object.entries(useTiles.getState().byWorkspace).find(([, its]) => its?.tiles.some((t) => t.id === id))?.[0];
const tilesOf = (ws: string) => useTiles.getState().byWorkspace[ws]?.tiles;

async function look(ws: string): Promise<void> {
  if (asked.has(ws)) return;
  asked.add(ws);
  await loadWallBox(ws);
  asked.delete(ws);
  let all = [...(boxOf(ws).drafts ?? [])];
  const without = (key: string) => (all = all.filter((d) => keyOf(d) !== key));
  const open = (tilesOf(ws) ?? []).flatMap((t) => {
    const view = views()[t.id];
    return view?.talk ? [{ id: t.id, kind: t.kind, talk: view.talk, key: keyOf({ kind: t.kind, conversation: view.talk }) }] : [];
  });
  for (const [id, its] of held) {
    if (its.ws !== ws || open.some((c) => c.id === id && c.key === its.key)) continue;
    held.delete(id);
    // A project put away takes its chats with it, and they come back paused.
    if (tilesOf(ws)) without(its.key);
  }
  const left = closed.filter((c) => c.ws === ws);
  closed = closed.filter((c) => c.ws !== ws);
  for (const { draft } of left) {
    // In two terminals at once it has the other's text.
    const key = keyOf(draft);
    if (open.some((c) => c.key === key)) continue;
    // One that was kept, and not in the field yet.
    const was = all.find((d) => keyOf(d) === key);
    without(key);
    all.push(was ? { ...draft, text: joined(was.text, draft.text), files: was.files + draft.files, pressed: was.pressed } : draft);
  }
  const taken = new Set([...held.values()].map((h) => h.key));
  for (const { id, key } of open) {
    if (held.has(id)) continue;
    const was = taken.has(key) ? undefined : all.find((d) => keyOf(d) === key);
    // What is on its way isn't changed: once it is over.
    if (was && views()[id].going !== "no") continue;
    held.set(id, { ws, key });
    taken.add(key);
    if (!was) continue;
    const says = [was.pressed ? CHAT_UNSURE : "", was.files ? filesNotKept(was.files) : ""].filter(Boolean).join(" ");
    setChatView(id, { draft: joined(was.text, views()[id].draft), ...(says ? { says } : {}),
      // Still not known after another close, until the person does something.
      ...(was.pressed ? { missed: { since: Date.now(), unsure: true, seen: true } } : {}) });
  }
  const now = new Map<string, Draft>();
  for (const { id, kind, talk, key } of open) {
    if (!held.has(id)) continue;
    without(key);
    const { draft, files, going, missed } = views()[id];
    if (!draft.trim() && !files.length) continue;
    const other = now.get(key);
    now.set(key, {
      kind, conversation: talk, text: joined(other?.text ?? "", draft) || draft, files: files.length + (other?.files ?? 0),
      pressed: going !== "no" || missed?.unsure === true || other?.pressed === true,
    });
  }
  keepDrafts(ws, [...all, ...now.values()]);
}

useWallChatView.subscribe(({ byTile }, { byTile: before }) => {
  if (byTile === before) return;
  const wss = new Set<string>();
  for (const id of new Set([...Object.keys(byTile), ...Object.keys(before)])) {
    const a = byTile[id], b = before[id];
    if (a === b || (a && b && a.draft === b.draft && a.files === b.files && a.talk === b.talk && a.going === b.going && a.missed === b.missed)) continue;
    const ws = held.get(id)?.ws ?? wsOf(id);
    if (ws) wss.add(ws);
  }
  for (const ws of wss) void look(ws);
});

/** A chat was closed with this in its field, and none of it on its way: it
 *  waits for the same conversation. Not when it can't be told which one that
 *  is: in another it would be in the wrong place. */
export function keepClosed(ws: string, tile: Pick<Tile, "kind" | "cliSessionId">, view: ReturnType<typeof chatViewOf>): void {
  const { talk, draft, files } = view;
  if (!talk || view.unclear || (view.carried && tile.cliSessionId !== talk)) return;
  closed = [...closed, { ws, draft: { kind: tile.kind, conversation: talk, text: draft, files: files.length, pressed: false } }];
  void look(ws);
}

/** Of conversations that can't be resumed any more. */
export async function dropDrafts(ws: string, rows: readonly Pick<PausedSession, "kind" | "cliSessionId">[]): Promise<void> {
  if (!rows.length) return;
  await loadWallBox(ws);
  const open = new Set([...held.values()].map((h) => h.key));
  const gone = new Set(rows.flatMap((r) => (r.cliSessionId ? [keyOf({ kind: r.kind, conversation: r.cliSessionId })] : [])).filter((k) => !open.has(k)));
  keepDrafts(ws, (boxOf(ws).drafts ?? []).filter((d) => !gone.has(keyOf(d))));
}

export const resetWallDraftsForTests = () => (held.clear(), asked.clear(), void (closed = []));
