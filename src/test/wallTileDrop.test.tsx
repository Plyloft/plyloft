// Card 3.4: a file on a tile of the Wall goes in its chat's box, and nothing
// else on a tile does anything.
import { beforeEach, expect, it, vi } from "vitest";
import { WallBoard } from "../components/wallPage/WallBoard";
import type { WallItem } from "../lib/wallItems";
import { useTiles } from "../store/tileStore";
import { useWallChatView } from "../store/wallChatView";
import { loadWallPlaces } from "../store/wallPlaces";
import { act, fireEvent, renderUi, screen, waitFor } from "./render";

const showTile = vi.hoisted(() => vi.fn());
vi.mock("../store/tileActions", async (real) => ({ ...(await real<object>()), showTile }));
vi.mock("../components/wallPage/WallTileActions", () => ({ wallTileMenu: () => null, wallTileActions: () => null }));

beforeEach(() => act(() => { showTile.mockClear(); useWallChatView.setState({ byTile: {} }); useTiles.setState({ byWorkspace: {} }); }));

const item = (tileId: string, name: string) => ({
  id: name, viewKey: name, kind: "chat", workspaceId: "w", name, startedAt: 1, place: "project", cards: [], pr: null, checked: null, reason: null,
  state: { kind: "idle", since: null, by: tileId }, members: [{ id: tileId, tileId, state: { kind: "idle", since: null } }],
}) as unknown as WallItem;

async function show(ai: "claude" | "codex" = "claude") {
  const claude = (ai === "claude" ? useTiles.getState().addClaudeTile("w", "/p") : useTiles.getState().addCodexTile("w", "/p")).id;
  const shell = useTiles.getState().addShellTile("w", "/p").id;
  act(() => useTiles.setState((s) => ({ byWorkspace: { w: { ...s.byWorkspace.w, tiles: s.byWorkspace.w.tiles.map((t) => ({ ...t, status: "running" as const })) } } as never })));
  const tiles = [item(claude, "Its chat"), item(shell, "A shell")].map((i) => ({ item: i, spoken: i, tile: { name: i.name, state: "quiet" as const } }));
  const view = renderUi(<WallBoard label="Chats" tiles={tiles as never} onOpen={() => {}} />);
  view.tauri.allowUnhandled();
  await act(loadWallPlaces);
  const at = (name: string) => screen.getByText(name).closest<HTMLElement>(".wall-tile")!;
  return { claude, at };
}
const path = (p: string) => ({ types: ["application/x-atelier-path"], files: [], items: [], getData: (t: string) => (t === "application/x-atelier-path" ? p : "") });

it.each(["claude", "codex"] as const)("a file goes in the box of that %s chat, which opens on it", async (ai) => {
  const { claude, at } = await show(ai);
  fireEvent.dragOver(at("Its chat"), { dataTransfer: path("/p/a.md") });
  expect(at("Its chat").dataset.over).toBe("true");
  fireEvent.drop(at("Its chat"), { dataTransfer: path("/p/a.md") });
  await waitFor(() => expect(useWallChatView.getState().byTile[claude]?.files).toEqual([{ path: "/p/a.md", name: "a.md" }]));
  expect(useWallChatView.getState().byTile[claude].wanted).toBe("chat");
  expect(showTile).toHaveBeenCalledWith("w", claude);
  expect(at("Its chat").dataset.over).toBeUndefined();
});

it("words, or a tile with no chat, take nothing", async () => {
  const { at } = await show();
  fireEvent.drop(at("Its chat"), { dataTransfer: { types: ["text/plain"], files: [], items: [], getData: () => "words" } });
  expect(at("A shell").dataset.dropZone).toBeUndefined();
  fireEvent.drop(at("A shell"), { dataTransfer: path("/p/a.md") });
  expect(useWallChatView.getState().byTile).toEqual({});
  expect(showTile).not.toHaveBeenCalled();
});
