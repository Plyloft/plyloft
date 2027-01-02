/**
 * What each project's tile says on Projects: who waits for the person and the
 * first one's sentence, else that it works, else that nothing runs. From the
 * same tiles as each project's Wall, so the two never say different things.
 *
 * Pure: `wallProjects.test.ts`.
 */
import type { WallTileProps } from "../components/wall/WallTile.tsx";
import { wallSentence, wallStateWords } from "../components/wall/wallState.ts";
import type { WallItem } from "./wallItems.ts";
import { pausedChats } from "./wallOrder.ts";
import { wallFlow, wallSort, type Place, type Sortable } from "./wallSort.ts";

export type ProjectChat = Sortable & { item: Pick<WallItem, "workspaceId" | "name" | "members" | "kind" | "state"> & Partial<Pick<WallItem, "cards">>; tile: WallTileProps };
export interface ProjectTile {
  id: string;
  tile: WallTileProps;
}

/** The cards of a Create and start that wait for the person, which no tile
 *  says but the one of the card they wait for (`card`). */
export type CardLine = { say: string; card?: string };

/** `waiting`: its cards aren't read yet. `failed`: they couldn't be. */
export type ProjectReading = "read" | "waiting" | "failed";

/** Longer than this, a chat's name would leave its sentence no room. */
const NAME_MAX = 60;

const count = (its: readonly ProjectChat[], kind: "working" | "unknown" | "starting") => its.flatMap((x) => x.item.members.filter((m) => m.state.kind === kind)).length;
const chatsOf = (n: number) => `${n} ${n === 1 ? "chat" : "chats"}`;

/** The chat's name first: the tile's own is the project's. */
function saysOf({ item, tile }: ProjectChat): string {
  const name = item.name.length > NAME_MAX ? `${item.name.slice(0, NAME_MAX - 1).trimEnd()}…` : item.name;
  return `${name}: ${wallSentence(tile) ?? wallStateWords(tile)}`;
}

function tileOf(name: string, its: readonly ProjectChat[], reading: ProjectReading, line?: CardLine): WallTileProps {
  const waits = its.filter((x) => x.tile.state === "needs-you");
  const more = line && !waits.some((x) => x.item.cards?.some((c) => c.id === line.card)) ? 1 : 0;
  const n = waits.length + more;
  if (n) return { name, state: "needs-you", ai: n === 1 ? "1 needs you" : `${n} need you`, say: waits.length ? saysOf(waits[0]) : line!.say };
  const works = its.filter((x) => x.tile.state === "working");
  if (works.length) {
    // A card whose checks run works with no chat at work.
    const chats = count(works, "working");
    return { name, state: "working", stateWords: chats ? `Working · ${chatsOf(chats)}` : "Working" };
  }
  // Nothing is said of a project before its cards are known.
  if (reading !== "read") return { name, state: "quiet", stateWords: reading === "failed" ? "Couldn’t be read" : "Not read yet" };
  const ready = its.find((x) => x.tile.state === "ready");
  if (ready) return { name, state: "ready", say: saysOf(ready) };
  // A chat whose state can't be read may be running; one that opens soon is.
  const unread = count(its, "unknown") + count(its, "starting");
  if (unread) return { name, state: "quiet", stateWords: `${chatsOf(unread)} open` };
  const paused = its.reduce((n, x) => n + pausedChats(x.item).length, 0);
  return { name, state: "quiet", stateWords: paused ? `${paused} paused` : "Nothing running" };
}

/** The projects where somebody waits first, the longest wait first; the others
 *  in the order they were added; one the person moved is where they put it,
 *  waiting or not. `held`: the order on the screen, kept while the person is
 *  about to press. */
export function projectTiles(projects: readonly { id: string; name: string; projectsPlace?: Place | null }[], all: readonly ProjectChat[], held: readonly string[] | null = null, reading: (id: string) => ProjectReading = () => "read", lines: ReadonlyMap<string, CardLine> = new Map()): ProjectTile[] {
  const sorted = wallSort(all);
  const waiting = [...new Set(sorted.filter((x) => x.tile.state === "needs-you").map((x) => x.item.workspaceId).concat([...lines.keys()]))];
  const order = held ?? waiting;
  const at = ({ id }: { id: string }) => (order.includes(id) ? order.indexOf(id) : order.length);
  return wallFlow([...projects].sort((a, b) => at(a) - at(b)), (p) => p.projectsPlace ?? null).map(({ id, name }) => ({ id, tile: tileOf(name, sorted.filter((x) => x.item.workspaceId === id), reading(id), lines.get(id)) }));
}
