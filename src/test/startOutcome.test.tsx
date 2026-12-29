// 1.191.0: a Start build says how it went, and one that nobody pressed for
// asks nothing: it answers "asked" and leaves the card as it was.
import { beforeEach, describe, expect, it } from "vitest";
import { useBuilder } from "../store/builderStore";
import { useCardArea } from "../store/cardAreaStore";
import { useDoctor } from "../store/doctorStore";
import { useWorkspaces } from "../store/workspaceStore";
import { BOARD_WS, boardCard, seedBoard } from "./boardFixtures";
import { tauri } from "./tauri";

const start = (byItself: boolean) => useBuilder.getState().start(BOARD_WS, "c1", undefined, undefined, { byItself });
const project = (over: Record<string, unknown> = {}) => useWorkspaces.setState({
  workspaces: [{ id: BOARD_WS, name: "Shop", cwd: "/tmp/shop", createdAt: 1, lastOpenedAt: 1, openFiles: [], activeFile: null, ...over } as never],
  activeId: BOARD_WS,
});
const wrote = () => tauri().callsOf("builder_start").length;

beforeEach(() => {
  project();
  useDoctor.setState({ env: null } as never);
  useCardArea.setState({ byCard: {}, asked: {} });
  useBuilder.setState({ byCard: {}, vendorPref: {}, startBusy: {}, errorByCard: {} });
  const card = boardCard("c1", { title: "Login" });
  seedBoard([card]);
  const t = tauri();
  t.allowUnhandled();
  t.fixture("kanban_load", () => [card]);
  t.fixture("worktree_env_proposal", []);
  t.fixture("card_area", { kind: "none", areas: [], area: null, sentence: null, suggested: null, editable: false, fits: [] });
  t.fixture("builder_start", () => ({}));
});

describe("how a start went", () => {
  it.each([[true], [false]])("started (by itself: %s)", async (byItself) => {
    expect(await start(byItself)).toBe("started");
    expect(wrote()).toBe(1);
    expect(useBuilder.getState().startBusy.c1).toBeFalsy();
  });

  it("a refusal of the backend still rejects, as for every press", async () => {
    tauri().fixture("builder_start", () => { throw "no"; });
    await expect(start(true)).rejects.toBeTruthy();
  });

  it("a second start of the same card is refused", async () => {
    useBuilder.setState({ startBusy: { c1: true } });
    expect(await start(true)).toBe("refused");
    expect(wrote()).toBe(0);
  });

  it("files the project keeps to itself: by itself it asks nothing and starts nothing", async () => {
    tauri().fixture("worktree_env_proposal", [".env"]);
    expect(await start(true)).toBe("asked");
    expect(wrote()).toBe(0);
    expect(useBuilder.getState().startBusy.c1).toBeFalsy();
  });

  it.each([["others", null], ["mine", { device: "x" }]])("an issue held elsewhere (%s) is asked, not taken", async (kind, ghClaim) => {
    project({ kanbanSyncMode: "githubIssues", githubOwnerRepo: "a/b" });
    tauri().fixture("kanban_card_claim_state", () => ({ claimed: true, holder: { kind, logins: ["x"] }, card: { ghClaim, ghClaimHere: false } }));
    expect(await start(true)).toBe("asked");
    expect(tauri().callsOf("kanban_card_claim")).toHaveLength(0);
    expect(wrote()).toBe(0);
  });
});
