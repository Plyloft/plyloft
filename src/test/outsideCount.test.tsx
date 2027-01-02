// Card 4.4: how many things wait, where it is seen with the window closed: one
// number, the Inbox's, and the menu bar's only while the Wall is on.
import { afterEach, describe, expect, it } from "vitest";
import { AppearancePage } from "../components/settings/ThisMacPages";
import { useNeedsYou } from "../hooks/useNeedsYou";
import { howManyWaitLabel, waitingNumberOn } from "../lib/settingsShape";
import { useBranchCleanup } from "../store/branchCleanupStore";
import { needsYouNow } from "../store/needsYouNow";
import { howManyWait, outsideCount } from "../store/outsideCount";
import { DEFAULT_SETTINGS, useSettings } from "../store/settingsStore";
import { useTiles } from "../store/tileStore";
import { act, renderUi, screen, tauri, waitFor } from "./render";

const withWall = (wall: boolean, showHowManyWait?: boolean) =>
  ({ ...DEFAULT_SETTINGS, behavior: { ...DEFAULT_SETTINGS.behavior, wall, ...(showHowManyWait === undefined ? {} : { showHowManyWait }) } });
const sent = () => tauri().callsOf("window_set_attention").map((c) => c.args);

afterEach(() => act(() => {
  useTiles.setState({ byWorkspace: {} });
  useBranchCleanup.setState({ pending: [] });
}));

it("the number needs the Wall, and its setting, on unless turned off", () => {
  expect([withWall(false), withWall(true), withWall(true, false), withWall(false, true)].map(waitingNumberOn)).toEqual([false, true, false, false]);
});

it("says a count once, and how it is to be shown", () => {
  tauri().allowUnhandled();
  const say = outsideCount(true);
  [2, 2, 0, 0, 3].forEach(say);
  // Turned off with something waiting: said again, for the icon to go.
  outsideCount(false)(3);
  expect(sent()).toEqual([
    { count: 2, numbered: true }, { count: 0, numbered: true }, { count: 3, numbered: true }, { count: 3, numbered: false },
  ]);
});

it("is the Inbox's number, of every project, with what it alone lists", () => {
  tauri().allowUnhandled();
  act(() => {
    for (const ws of ["a", "b"]) useTiles.getState().addClaudeTile(ws, "/x", { label: ws });
    useTiles.setState((s) => ({ byWorkspace: Object.fromEntries(Object.entries(s.byWorkspace).map(([k, v]) => [k, { ...v!, tiles: v!.tiles.map((t) => ({ ...t, ptyId: `p-${k}`, status: "running" as const, question: "decision" as const })) }])) }) as never);
    useBranchCleanup.setState({ pending: [{ workspaceId: "a", asks: [{}], backlog: [] }] } as never);
  });
  const now = Date.now();
  let inbox = -1;
  function Inbox() {
    inbox = useNeedsYou(now).total;
    return null;
  }
  renderUi(<Inbox />);
  const { feed, rows } = needsYouNow(now);
  expect([howManyWait(feed, rows), inbox]).toEqual([3, 3]);
});

describe("its setting", () => {
  it("is under the Wall while that is on, and is saved", async () => {
    tauri().fixture("settings_set", ({ settings }: Record<string, unknown>) => settings);
    act(() => useSettings.setState({ settings: withWall(false), loaded: true }));
    const { user } = renderUi(<AppearancePage scope="this-mac" />);
    const row = () => screen.queryByRole("switch", { name: "Show how many wait in the menu bar" });
    expect(row()).toBeNull();
    act(() => useSettings.setState({ settings: withWall(true) }));
    expect(row()!.getAttribute("aria-checked")).toBe("true");
    await user.click(row()!);
    await waitFor(() => expect(useSettings.getState().settings.behavior.showHowManyWait).toBe(false));
    expect(howManyWaitLabel(true)).toBe("Show how many wait beside the clock");
  });
});
