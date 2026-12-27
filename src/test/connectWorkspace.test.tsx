import { afterEach, describe, expect, it, vi } from "vitest";
import { connectName } from "../components/connect/Workspace";
import { TileGrid } from "../components/TileGrid";
import { useTiles, type Tile } from "../store/tileStore";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { useUi } from "../store/uiStore";
import { useCompare } from "../store/compareStore";
import { useConnectRestores } from "../store/connectRestore";
import { useContinueOn } from "../store/continueOnActions";
import { workingNow } from "../store/quitGuardStore";
import { resetCopiesListenerForTests } from "../store/copiesStore";
import type { ConnectAction, ConnectState, Peer } from "../lib/connectIpc";
import type { ShellEnvInfo } from "../ipc";
import { act, fireEvent, renderUi, screen, waitFor, within } from "./render";

// Exercise the real grid and tile headers. A terminal's DOM identity stands
// for the xterm instance that would otherwise own its live PTY.
vi.mock("../components/Terminal", () => ({
  Terminal: () => <div data-testid="terminal" />,
}));
vi.mock("../components/CodexSession", () => ({
  CodexSession: () => <div data-testid="codex" />,
}));

const ws: Workspace = {
  id: "w-connect",
  name: "Orders",
  cwd: "/Users/someone/code/orders",
  createdAt: 1,
  lastOpenedAt: 1,
  openFiles: [],
  activeFile: null,
};
const env: ShellEnvInfo = {
  path: "/usr/bin",
  shell: "/bin/zsh",
  claudePath: "/usr/local/bin/claude",
  claudeVersion: "2.1.335",
  codexPath: "/usr/local/bin/codex",
  codexVersion: "0.50.0",
  codexHealthy: true,
  gitPath: "/usr/bin/git",
  gitVersion: "2.50.1",
  ghPath: null,
  ghVersion: null,
  supportsStreamJson: true,
  probeError: null,
};
const main = {
  id: null,
  name: "Main",
  signedIn: "unknown",
  isCurrent: true,
  folder: null,
  primary: true,
};
const work = {
  id: "acct0001",
  name: "Work",
  signedIn: "yes",
  isCurrent: false,
  folder: "/w",
  primary: false,
  continueOnExplained: true,
};
const checked = { conversationId: "conv-1", firstTime: false, from: null };
const tiles = () => useTiles.getState().byWorkspace[ws.id].tiles;
const tileEl = (tile: Tile) =>
  document.querySelector<HTMLElement>(`[data-tile-id="${tile.id}"]`)!;
const toolbarConnect = () =>
  screen.getByTitle("Coordinate terminal sessions in this workspace");
const graph = () => screen.getByRole("region", { name: "Session canvas" });

function ready(tile: Tile, pty: string) {
  useTiles.getState().setPtyId(tile.id, pty);
  useTiles.getState().markPromptBox(pty, true, true, false);
  useTiles.setState((s) => {
    const w = s.byWorkspace[ws.id];
    return {
      byWorkspace: {
        ...s.byWorkspace,
        [ws.id]: {
          ...w,
          tiles: w.tiles.map((t) =>
            t.id === tile.id
              ? {
                  ...t,
                  startedAt: 1,
                  lastOutputAt: 1,
                  readiness: {
                    lastOutputAt: 1,
                    matcherIdle: true,
                    leftReadyAt: 1,
                  },
                }
              : t,
          ),
        },
      },
    };
  });
}

function peer(
  id: string,
  pty: string,
  provider: string,
  account: string | null = null,
): Peer {
  return {
    id,
    pty,
    provider,
    account,
    cwd: ws.cwd,
    ready: true,
    capable: true,
    paused: false,
  };
}

function setup(extra: Record<string, unknown> = {}) {
  resetCopiesListenerForTests();
  useWorkspaces.setState({ workspaces: [ws], activeId: ws.id });
  useUi.getState().setCenterMode(ws.id, "terminals");
  const claude = useTiles.getState().addClaudeTile(ws.id, ws.cwd, {
    label: "Coordinator",
    labelSource: "user",
    cliSessionId: "conv-1",
    account: "main",
  });
  const codex = useTiles
    .getState()
    .addCodexTile(ws.id, ws.cwd, { label: "Reviewer", labelSource: "user" });
  const shell = useTiles.getState().addShellTile(ws.id, ws.cwd);
  ready(claude, "pty-ca");
  ready(codex, "pty-xa");
  useTiles.getState().setPtyId(shell.id, "pty-shell");

  let state: ConnectState = {
    enabled: false,
    paused: false,
    version: 0,
    nodes: [],
    edges: [],
    items: [],
  };
  const update = (patch: Partial<ConnectState>) => {
    state = { ...state, ...patch, version: state.version + 1 };
  };
  const r = renderUi(<TileGrid env={env} workspace={ws} />, {
    withToasts: true,
    fixtures: {
      terminal_conversations: [],
      ai_accounts_list: [main, work],
      continue_on_has_conversation: true,
      tile_screen_block: null,
      compare_tile_answer: ({ ptyId }: { ptyId: string }) => ({
        vendor: ptyId === "pty-ca" ? "claude" : "codex",
        conversation: "unstarted",
        turn: "none",
        cut: false,
      }),
      connect_control: ({
        workspaceId,
        action,
        version,
      }: {
        workspaceId: string;
        action: ConnectAction;
        version: number | null;
      }) => {
        expect(workspaceId).toBe(ws.id);
        switch (action.op) {
          case "view":
            return version === state.version ? null : state;
          case "enable":
            expect(version).toBe(state.version);
            update(
              action.enabled
                ? {
                    enabled: true,
                    nodes: [
                      peer("ca", "pty-ca", "Claude"),
                      peer("xa", "pty-xa", "Codex"),
                    ],
                  }
                : { enabled: false, nodes: [], edges: [], items: [] },
            );
            break;
          case "names":
            expect(version).toBe(state.version);
            update({ nodes: state.nodes.map(n => n.id in action.names
              ? { ...n, name: action.names[n.id] } : n) });
            break;
          case "link":
            expect(version).toBe(state.version);
            update({
              edges: [
                {
                  id: "ca-xa",
                  from: action.from,
                  to: action.to,
                  both: action.both,
                  topic: action.topic,
                  delegate: action.delegate,
                  paused: false,
                },
              ],
            });
            break;
          case "retireCodex":
            expect(version).toBe(state.version);
            expect(action).toEqual({ op: "retireCodex", id: "xa", pty: "pty-xa" });
            update({ nodes: state.nodes.filter((p) => p.id !== action.id), edges: [] });
            break;
          case "rememberLinks":
            expect(version).toBe(state.version);
            update({ restores: [{ id: "offer", source: "ca", links: [{ id: "ca-xa", counterpart: "xa", outgoing: true, both: true, topic: "Review the changes" }] }] });
            break;
          case "dismissRestore":
            expect(version).toBe(state.version);
            update({ restores: state.restores?.filter((offer) => offer.id !== action.id) });
            break;
          default:
            throw Error(`Unexpected Connect action ${action.op}`);
        }
        return state;
      },
      ...extra,
    },
  });
  r.tauri.allowUnhandled();
  return { ...r, claude, codex, shell, update };
}

afterEach(() => {
  window.dispatchEvent(new Event("blur"));
  useContinueOn.setState({ byTile: {} });
  useConnectRestores.setState({ byTile: {} });
});

async function openAndLink(r: ReturnType<typeof setup>) {
  await r.user.click(toolbarConnect());
  await r.user.click(
    await screen.findByRole("button", { name: "Enable Connect here" }),
  );
  await r.user.click(
    await screen.findByRole("button", { name: "Connect Coordinator" }),
  );
  await r.user.click(screen.getByRole("button", { name: "Select Reviewer" }));
  await r.user.type(
    screen.getByLabelText("What should these sessions discuss?"),
    "Review the changes",
  );
  await r.user.click(screen.getByRole("button", { name: "Create link" }));
  return within(graph()).findByRole("button", {
    name: "Link Coordinator ↔ Reviewer",
  });
}

describe("Connect in the Terminals workspace", () => {
  it("previews the proposed direction until creation without opening a route", async () => {
    const r = setup();
    await r.user.click(toolbarConnect());
    await r.user.click(await screen.findByRole("button", { name: "Enable Connect here" }));
    const propose = async () => {
      await r.user.click(screen.getByRole("button", { name: "Connect Coordinator" }));
      await r.user.click(screen.getByRole("button", { name: "Select Reviewer" }));
    };
    await propose();
    const draft = () => within(graph()).queryByRole("img", { name: /^Draft link / });
    expect(draft()?.getAttribute("aria-label")).toBe("Draft link Coordinator ↔ Reviewer");
    expect(within(graph()).queryByRole("button", { name: /^Link / })).toBeNull();
    await r.user.selectOptions(screen.getByLabelText("Direction"), "in");
    expect(draft()?.getAttribute("aria-label")).toBe("Draft link Reviewer → Coordinator");
    await r.user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(draft()).toBeNull();
    const links = () => r.tauri.callsOf("connect_control").filter(c => (c.args.action as ConnectAction).op === "link");
    expect(links()).toHaveLength(0);
    await propose();
    await r.user.type(screen.getByLabelText("What should these sessions discuss?"), "Check");
    await r.user.click(screen.getByRole("button", { name: "Create link" }));
    expect(await within(graph()).findByRole("button", { name: "Link Coordinator ↔ Reviewer" })).toBeTruthy();
    expect(draft()).toBeNull();
    expect(links()).toHaveLength(1);
    expect(r.tauri.callsOf("pty_write")).toHaveLength(0);
  });

  it("revokes a reset Codex launch without closing either original terminal", async () => {
    const r = setup();
    await openAndLink(r);
    const original = within(tileEl(r.codex)).getByTestId("terminal");
    act(() => {
      useTiles.getState().markCodexScreen("pty-xa", true, false);
      useTiles.getState().markCodexScreen("pty-xa", false, true);
    });
    const hint = await screen.findByText(/Codex changed conversations in codex 1/);
    expect(hint.textContent).toContain("New → Resume…");
    expect(hint.textContent).toContain("Send a first message in the new conversation");
    act(() => useTiles.getState().setCliSession(r.codex.id, "verified"));
    expect(hint.textContent).toContain("The conversation is identified");
    await waitFor(() => {
      expect(r.tauri.callsOf("connect_control").filter((call) =>
        (call.args.action as ConnectAction).op === "retireCodex")).toHaveLength(1);
    });
    expect(within(graph()).queryByRole("button", { name: "Select Reviewer" })).toBeNull();
    expect(within(graph()).getByRole("button", { name: "Select Coordinator" })).toBeTruthy();
    expect(within(tileEl(r.codex)).getByTestId("terminal")).toBe(original);
    expect(r.tauri.callsOf("pty_write")).toHaveLength(0);
    expect(r.tauri.callsOf("pty_kill")).toHaveLength(0);
  });

  it("keeps a Codex picker cancellable, but retires the exact launch on a resume selection", async () => {
    const r = setup();
    await openAndLink(r);
    const original = within(tileEl(r.codex)).getByTestId("terminal");
    const retirements = () => r.tauri.callsOf("connect_control").filter(
      (call) => (call.args.action as ConnectAction).op === "retireCodex");
    act(() => useTiles.getState().markMenu("pty-xa", true));
    expect(await screen.findByRole("button", { name: /Check terminal menu · Reviewer/ })).toBeTruthy();
    act(() => {
      useTiles.getState().markMenu("pty-xa", false);
      useTiles.getState().markSubmitted("pty-xa");
      useTiles.getState().markSubmitted("stale-pty", true);
    });
    expect(retirements()).toHaveLength(0);
    act(() => useTiles.getState().markSubmitted("pty-xa", true));
    expect(await screen.findByText(/Codex resume selected in codex 1/)).toBeTruthy();
    await waitFor(() => expect(retirements()).toHaveLength(1));
    expect(within(graph()).queryByRole("button", { name: "Select Reviewer" })).toBeNull();
    expect(within(graph()).getByRole("button", { name: "Select Coordinator" })).toBeTruthy();
    expect(within(tileEl(r.codex)).getByTestId("terminal")).toBe(original);
    expect(r.tauri.callsOf("pty_write")).toHaveLength(0);
    expect(r.tauri.callsOf("pty_kill")).toHaveLength(0);
  });

  it("only counts an open timed receive at quit and never writes to the terminal", async () => {
    const r = setup();
    await openAndLink(r);
    const original = within(tileEl(r.codex)).getByTestId("terminal");
    const standby = { until: Date.now() + 2100000, remaining: 6, sources: ["ca"] };
    r.update({ standby: { xa: { ...standby, started: false, waiting: false } } });
    await r.user.click(toolbarConnect());
    await within(tileEl(r.codex)).findByRole("button", { name: "Start in Codex" });
    expect(workingNow().waiting ?? 0).toBe(0);
    r.update({ standby: { xa: { ...standby, started: true, waiting: true } } });
    await r.user.click(toolbarConnect());
    await within(graph()).findByText("Listening");
    expect(workingNow().waiting).toBe(1);
    r.update({ standby: { xa: { ...standby, started: true, waiting: false, remaining: 5 } } });
    await r.user.click(toolbarConnect());
    await within(tileEl(r.codex)).findByRole("button", { name: "Between calls" });
    expect(workingNow().waiting ?? 0).toBe(0);
    expect(within(tileEl(r.codex)).getByTestId("terminal")).toBe(original);
    expect(r.tauri.callsOf("pty_write")).toHaveLength(0);
    expect(r.tauri.callsOf("pty_kill")).toHaveLength(0);
  });

  // What the quit reads was set a moment after the words were drawn: the test
  // above failed once in between.
  it("counts a receive from the very moment it shows, and no longer than it shows", async () => {
    const r = setup();
    await openAndLink(r);
    const standby = { until: Date.now() + 2100000, remaining: 6, sources: ["ca"], started: true };
    const seen: [string, number][] = [];
    const watch = new MutationObserver(() => {
      const words = /Listening|Between calls/.exec(tileEl(r.codex).textContent ?? "")?.[0];
      if (words && seen[seen.length - 1]?.[0] !== words) seen.push([words, workingNow().waiting ?? 0]);
    });
    r.update({ standby: { xa: { ...standby, waiting: true } } });
    await r.user.click(toolbarConnect());
    watch.observe(document.body, { subtree: true, childList: true, characterData: true });
    await within(tileEl(r.codex)).findByRole("button", { name: "Listening" });
    r.update({ standby: { xa: { ...standby, waiting: false, remaining: 5 } } });
    await within(tileEl(r.codex)).findByRole("button", { name: "Between calls" });
    watch.disconnect();
    expect(seen).toEqual([["Listening", 1], ["Between calls", 0]]);
  });

  it("shows a verified waiting receiver separately from a connected terminal", async () => {
    const r = setup();
    await openAndLink(r);
    r.update({ listening: ["xa"] });
    await r.user.click(toolbarConnect());
    await within(tileEl(r.codex)).findByRole("button", { name: "Listening" });
    expect(within(tileEl(r.claude)).queryByText("Listening")).toBeNull();
    await r.user.click(toolbarConnect());
    expect(within(graph()).getAllByText("Listening")).toHaveLength(1);
    r.update({ listening: [] });
    await r.user.click(toolbarConnect());
    await within(tileEl(r.codex)).findByRole("button", { name: "1 link" });
    expect(within(tileEl(r.codex)).queryByText("Listening")).toBeNull();
  });

  it("distinguishes paused links from an active connection on the map and in the grid", async () => {
    const r = setup();
    await openAndLink(r);
    r.update({
      edges: [
        {
          id: "ca-xa",
          from: "ca",
          to: "xa",
          both: true,
          paused: true,
          delegate: null,
          topic: "Paused topic",
        },
      ],
    });
    await r.user.click(toolbarConnect());
    await r.user.click(toolbarConnect());
    await waitFor(() => {
      expect(within(graph()).queryByText("Paused topic")).toBeNull();
      expect(within(graph()).getAllByText("Links paused")).toHaveLength(2);
    });
    await r.user.click(toolbarConnect());
    expect(
      within(tileEl(r.claude)).getByRole("button", { name: "Links paused" }),
    ).toBeTruthy();
  });

  it("shows mixed incoming and outgoing exchanges, and advances their age without a state update", async () => {
    const r = setup();
    await openAndLink(r);
    const created = Date.now() - 10 * 60 * 1000;
    r.update({
      items: [
        {
          id: "ask",
          from: "ca",
          to: ["xa"],
          kind: "ask",
          text: "Review this revision",
          revision: "sha",
          status: "waiting",
          reviews: [],
          received: ["xa"],
          created,
          delegated: false,
          held: true,
        },
        {
          id: "note",
          from: "xa",
          to: ["ca"],
          kind: "note",
          text: "New information",
          revision: "",
          status: "sent",
          reviews: [],
          received: [],
          created: created + 100_000,
          delegated: false,
        },
      ],
    });
    await r.user.click(toolbarConnect());
    await r.user.click(toolbarConnect());
    const edge = await within(graph()).findByRole("button", {
      name: /Link Coordinator ↔ Reviewer, 1 review · 1 message/,
    });
    expect(edge.getAttribute("data-long")).toBe("true");
    expect(edge.getAttribute("aria-description")).toContain(
      "Reviewer to return opinion",
    );
    expect(edge.getAttribute("aria-description")).toContain(
      "Coordinator to receive message",
    );
    // The single activity label sits above all link paths so another
    // path cannot steal its click. Check it and the keyboard target together.
    const ages = graph().querySelectorAll(".ux-connect-wire-age");
    expect(ages).toHaveLength(1);
    const age = ages[0];
    const before = age.textContent;
    expect(before).toBeTruthy();
    expect(edge.getAttribute("aria-label")).toContain(before);
    await waitFor(() => {
      expect(age.textContent).not.toBe(before);
      expect(edge.getAttribute("aria-label")).toContain(age.textContent);
    }, { timeout: 2200 });
    await r.user.click(screen.getByRole("button", { name: "Back to grid" }));
    const badge = within(tileEl(r.claude)).getByRole("button", {
      name: /In\/Out · 1 review · 1 message · oldest/,
    });
    expect(badge.textContent).toMatch(/In\/Out · 2 open · \d+m/);
    expect(badge.getAttribute("title")).toContain("1 review · 1 message · oldest");
    expect(badge.getAttribute("data-long")).toBe("true");
    expect(
      within(tileEl(r.codex)).getByRole("button", {
        name: /In\/Out · 1 review · 1 message · oldest/,
      }),
    ).toBeTruthy();
  });

  it("opens the map, focuses the linked pair and returns to the grid with Compare and all terminals retained", async () => {
    const r = setup();
    const originals = tiles().map((t) =>
      within(tileEl(t)).getByTestId("terminal"),
    );
    await r.user.click(screen.getByRole("button", { name: "Compare" }));
    const compare = await screen.findByRole("region", { name: "Compare" });
    const link = await openAndLink(r);
    expect(screen.getByText("2 sessions · 1 link")).toBeTruthy();
    expect(within(graph()).queryByText("1 links")).toBeNull();
    expect(toolbarConnect().getAttribute("aria-pressed")).toBe("true");
    expect(
      tileEl(r.claude).closest(".tile-grid")?.getAttribute("aria-hidden"),
    ).toBe("true");
    expect(
      r.tauri
        .callsOf("connect_control")
        .find((c) => (c.args.action as ConnectAction).op === "link")?.args
        .action,
    ).toEqual({
      op: "link",
      from: "ca",
      to: "xa",
      both: true,
      topic: "Review the changes",
      delegate: null,
    });

    await r.user.click(link);
    await r.user.click(
      within(graph().parentElement!).getByRole("button", {
        name: "Focus pair",
      }),
    );
    expect(tileEl(r.claude).style.display).not.toBe("none");
    expect(tileEl(r.codex).style.display).not.toBe("none");
    expect(tileEl(r.shell).style.display).toBe("none");
    expect(screen.getByRole("region", { name: "Compare" })).toBe(compare);

    await r.user.click(screen.getByRole("button", { name: "Back to canvas" }));
    await within(graph()).findByRole("button", {
      name: "Link Coordinator ↔ Reviewer",
    });
    await r.user.click(toolbarConnect());
    expect(screen.queryByRole("region", { name: "Session canvas" })).toBeNull();
    expect(tileEl(r.shell).style.display).not.toBe("none");
    expect(screen.getByRole("region", { name: "Compare" })).toBe(compare);
    expect(useCompare.getState().byWorkspace[ws.id].on).toBe(true);
    for (const [i, t] of tiles().entries())
      expect(within(tileEl(t)).getByTestId("terminal")).toBe(originals[i]);

    await r.user.click(toolbarConnect());
    await r.user.click(screen.getByRole("button", { name: "Turn off" }));
    await r.user.click(
      screen.getByRole("button", { name: "Clear and turn off" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Session canvas" }),
      ).toBeNull(),
    );
    expect(useCompare.getState().byWorkspace[ws.id].on).toBe(true);
    for (const [i, t] of tiles().entries())
      expect(within(tileEl(t)).getByTestId("terminal")).toBe(originals[i]);
    expect(r.tauri.callsOf("pty_write")).toHaveLength(0);
    expect(r.tauri.callsOf("pty_kill")).toHaveLength(0);
  });

  it(
    "does not give a new Claude PTY the former session's links or outstanding review on Continue on",
    { timeout: 10000 },
    async () => {
      let release: (value: unknown) => void = () => {};
      const r = setup({
        continue_on_check: checked,
        continue_on_close: () => new Promise((resolve) => (release = resolve)),
        continue_on_link: null,
      });
      const otherTerminal = within(tileEl(r.codex)).getByTestId("terminal");
      await openAndLink(r);
      r.update({
        items: [
          {
            id: "ask-1",
            from: "ca",
            to: ["xa"],
            kind: "ask",
            text: "Review current revision",
            revision: "sha-1",
            status: "waiting",
            reviews: [],
            received: [],
            created: Date.now(),
            delegated: false,
            held: true,
            origin: "agent",
          },
        ],
      });
      await within(graph()).findByRole(
        "button",
        { name: /Link Coordinator ↔ Reviewer, review request queued/ },
        { timeout: 3000 },
      );
      await r.user.click(screen.getByRole("button", { name: "Back to grid" }));
      expect(
        within(tileEl(r.claude)).getByRole("button", {
          name: /Out · queued request · /,
        }),
      ).toBeTruthy();
      expect(workingNow().waiting).toBe(1);

      // Press the actual account menu. Keep the stub's old backend state until
      // after the new tile and PTY exist to exercise a delayed Connect refresh.
      const chip = tileEl(r.claude).querySelector<HTMLButtonElement>(
        "[data-ply-tile-account]",
      )!;
      fireEvent.click(chip);
      const menu = await screen.findByRole("menu");
      const move = within(menu).getByRole("menuitem", {
        name: "Continue on Work",
      }) as HTMLButtonElement;
      await waitFor(() => expect(move.disabled).toBe(false));
      fireEvent.click(move);
      await waitFor(() => {
        const sheet = screen.queryByText(
          "Claude is still working. Continue on Work now?",
        );
        if (sheet)
          fireEvent.click(
            screen.getByRole("button", { name: "Continue on Work" }),
          );
        expect(document.body.textContent).toContain(
          "Closing the session on Main…",
        );
      });
      expect(
        r.tauri.callsOf("continue_on_close")[0].args.request,
      ).toMatchObject({ ptyId: "pty-ca" });
      act(() => {
        useTiles.getState().markExited(r.claude.id, 0);
        release(checked);
      });
      await waitFor(() =>
        expect(tiles().find((t) => t.kind === "claude")?.account).toBe(
          "acct0001",
        ),
      );
      const moved = tiles().find((t) => t.kind === "claude")!;
      expect(moved.id).not.toBe(r.claude.id);
      expect(moved.cliSessionId).toBe("conv-1");
      act(() => ready(moved, "pty-new"));
      expect(tileEl(r.claude)).toBeNull();
      expect(tileEl(moved).querySelector(".ux-connect-tile-mark")).toBeNull();
      expect(workingNow().waiting ?? 0).toBe(0);
      expect(within(tileEl(r.codex)).getByTestId("terminal")).toBe(
        otherTerminal,
      );

      await r.user.click(toolbarConnect());
      expect(
        within(graph()).queryByRole("button", { name: "Select Coordinator" }),
      ).toBeNull();
      expect(
        within(graph()).queryByRole("button", { name: /Link Coordinator/ }),
      ).toBeNull();
      expect(
        within(graph()).getByRole("button", { name: "Select Reviewer" }),
      ).toBeTruthy();

      r.update({
        nodes: [
          peer("ca", "pty-ca", "Claude"),
          peer("xa", "pty-xa", "Codex"),
          peer("ca-new", "pty-new", "Claude", "acct0001"),
        ],
      });
      await within(graph()).findByRole(
        "button",
        { name: "Select Coordinator" },
        { timeout: 3000 },
      );
      expect(
        within(graph()).queryByRole("button", { name: /Link Coordinator/ }),
      ).toBeNull();
      await r.user.click(
        within(graph()).getByRole("button", {
          name: "Open Coordinator in Focus",
        }),
      );
      expect(tileEl(moved).style.display).not.toBe("none");
      expect(tileEl(r.codex).style.display).toBe("none");
      expect(tileEl(moved).querySelector(".ux-connect-tile-mark")).toBeNull();
      expect(workingNow().waiting ?? 0).toBe(0);
      expect(within(tileEl(r.codex)).getByTestId("terminal")).toBe(
        otherTerminal,
      );
    },
  );
});

it("keeps a native question visible while another agent needs a reply", async () => {
  const r = setup();
  await openAndLink(r);
  r.update({ items: [{
    id: "waiting", from: "xa", to: ["ca"], kind: "ask", text: "Check this", revision: "rev",
    status: "waiting", reviews: [], received: ["ca"], created: Date.now(), delegated: false, held: true,
  }] });
  await r.user.click(toolbarConnect());
  act(() => useTiles.getState().markQuestion("pty-ca", "trust"));
  await r.user.click(toolbarConnect());
  expect(await within(graph()).findByText("Claude asks to trust the folder")).toBeTruthy();
  expect(within(graph()).getByText("In · review")).toBeTruthy();
  const go = within(screen.getByRole("group", { name: "Needs attention" }))
    .getByRole("button", { name: /Claude asks to trust the folder · Coordinator/ });
  await r.user.click(go);
  expect(screen.getByRole("button", { name: "Back to canvas" })).toBeTruthy();
  expect(r.tauri.callsOf("pty_write")).toHaveLength(0);
});


describe("Connect recovery after a failed account switch", () => {
  it.each([
    { disconnected: false, disabled: false },
    { disconnected: true, disabled: false },
    { disconnected: true, disabled: true },
  ])("abandons the preview after a close failure ($disconnected, Connect off $disabled)", async ({ disconnected, disabled }) => {
    const words = "Plyloft couldn't close the session on Main, so nothing changed. It is still running here.";
    const r = setup({
      continue_on_check: checked,
      continue_on_close: () => {
        if (disconnected) r.update({ enabled: !disabled, nodes: [peer("xa", "pty-xa", "Codex")], edges: [] });
        return Promise.reject(words);
      },
    });
    await openAndLink(r);
    await r.user.click(screen.getByRole("button", { name: "Back to grid" }));
    const original = within(tileEl(r.claude)).getByTestId("terminal");
    fireEvent.click(tileEl(r.claude).querySelector<HTMLButtonElement>("[data-ply-tile-account]")!);
    const move = within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Continue on Work" });
    await waitFor(() => expect((move as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(move);
    await waitFor(() => {
      const sheet = screen.queryByText("Claude is still working. Continue on Work now?");
      if (sheet) fireEvent.click(screen.getByRole("button", { name: "Continue on Work" }));
      expect(r.tauri.callsOf("connect_control").some((c) => (c.args.action as ConnectAction).op === "dismissRestore")).toBe(true);
    });
    expect(r.tauri.callsOf("continue_on_link")).toHaveLength(0);
    expect(within(tileEl(r.claude)).getByTestId("terminal")).toBe(original);
    expect(tiles().find((tile) => tile.id === r.claude.id)?.account).toBe("main");
    expect(useConnectRestores.getState().byTile).toEqual({});
    await waitFor(() => {
      expect(document.body.textContent?.includes("Connect disconnected this session.")).toBe(disconnected);
    });
    await r.user.click(toolbarConnect());
    if (disabled) {
      expect(useContinueOn.getState().byTile[r.claude.id]?.closeFailed).toBe("detached");
    } else if (disconnected) {
      expect(await screen.findByText(/Coordinator is outside Connect after the account switch failed/)).toBeTruthy();
      await r.user.click(screen.getByRole("button", { name: "Back to grid" }));
      expect(within(tileEl(r.claude)).getByTestId("terminal")).toBe(original);
    } else {
      expect(within(graph()).getByRole("button", { name: "Link Coordinator ↔ Reviewer" })).toBeTruthy();
      expect(screen.queryByText(/outside Connect after the account switch failed/)).toBeNull();
    }
    expect(r.tauri.callsOf("pty_write")).toHaveLength(0);
    expect(r.tauri.callsOf("pty_kill")).toHaveLength(0);
  });

  it.each(["link", "stopped", "early exit"])("keeps recovery explicit after %s", async (failure) => {
    const r = setup({
      continue_on_check: checked,
      continue_on_resume_check: { reachable: true },
      continue_on_close: () => {
        act(() => useTiles.getState().markExited(r.claude.id, 0));
        r.update({ nodes: [peer("xa", "pty-xa", "Codex")], edges: [] });
        return failure === "stopped" ? { ...checked, stopped: "This conversation is open in another session. Close it there first." } : checked;
      },
      continue_on_link: () => failure === "link" ? Promise.reject("Sharing failed.") : null,
    });
    await openAndLink(r);
    await r.user.click(screen.getByRole("button", { name: "Back to grid" }));
    const other = within(tileEl(r.codex)).getByTestId("terminal");
    fireEvent.click(tileEl(r.claude).querySelector<HTMLButtonElement>("[data-ply-tile-account]")!);
    const move = within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Continue on Work" });
    await waitFor(() => expect((move as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(move);
    await waitFor(() => {
      const sheet = screen.queryByText("Claude is still working. Continue on Work now?");
      if (sheet) fireEvent.click(screen.getByRole("button", { name: "Continue on Work" }));
      expect(r.tauri.callsOf("continue_on_close")).toHaveLength(1);
    });
    if (failure === "early exit") {
      await waitFor(() => expect(tiles().find((tile) => tile.kind === "claude")?.account).toBe("acct0001"));
      const target = tiles().find((tile) => tile.kind === "claude")!;
      act(() => ready(target, "pty-new"));
      expect(useConnectRestores.getState().byTile[target.id]?.offerId).toBe("offer");
      act(() => useTiles.getState().markExited(target.id, 1));
    }
    await waitFor(() => {
      expect(r.tauri.callsOf("connect_control").some((c) => (c.args.action as ConnectAction).op === "dismissRestore")).toBe(true);
      expect(document.querySelector('[data-ply-continue-on="failed"]')).toBeTruthy();
    });
    const failed = tiles().find((tile) => tile.kind === "claude")!;
    expect(failed.status === "done" || failed.status === "crashed").toBe(true);
    expect(useConnectRestores.getState().byTile).toEqual({});
    await r.user.click(toolbarConnect());
    expect(screen.getByText(/the account switch failed. Return to the grid for the account recovery options/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Restore links" })).toBeNull();
    expect(r.tauri.callsOf("continue_on_close")).toHaveLength(1);
    await r.user.click(screen.getByRole("button", { name: "Back to grid" }));
    const line = document.querySelector<HTMLElement>('[data-ply-continue-on="failed"]')!;
    expect(within(line).getByRole("button", { name: "Continue on Main" })).toBeTruthy();
    if (failure !== "early exit") {
      // The person's explicit way back resumes on the original account.
      fireEvent.click(within(line).getByRole("button", { name: "Continue on Main" }));
      await waitFor(() => expect(tiles().find((tile) => tile.kind === "claude")?.id).not.toBe(failed.id));
      const recovered = tiles().find((tile) => tile.kind === "claude")!;
      act(() => ready(recovered, "pty-recovered"));
      expect(recovered.args).toEqual(["--resume", "conv-1"]);
      r.update({ nodes: [peer("recovered", "pty-recovered", "Claude"), peer("xa", "pty-xa", "Codex")] });
      await r.user.click(toolbarConnect());
      expect(await within(graph()).findByRole("button", { name: "Select Coordinator" })).toBeTruthy();
      expect(screen.queryByText(/the account switch failed/)).toBeNull();
      expect(screen.queryByRole("button", { name: "Restore links" })).toBeNull();
      expect(within(graph()).queryByRole("button", { name: /Link Coordinator/ })).toBeNull();
    }
    expect(within(tileEl(r.codex)).getByTestId("terminal")).toBe(other);
    expect(r.tauri.callsOf("pty_write")).toHaveLength(0);
    expect(r.tauri.callsOf("pty_kill")).toHaveLength(0);
  });

});

it("opens only the Inbox request in its canvas and retires it with the original session", async () => {
  const { useConnectAttention } = await import("../store/connectAttention");
  const { openWaitingSession } = await import("../store/openWaitingSession");
  const r = setup();
  await openAndLink(r);
  const original = within(tileEl(r.claude)).getByTestId("terminal");
  r.update({ items: ["first", "second"].map((id) => ({
    id, from: "xa", to: ["ca"], kind: "ask", text: "Check " + id, revision: "rev",
    status: "manual", reviews: [{by:"ca", approve:true, text:"OK"}], received: ["ca"], created: Date.now()-2000, delegated: false, held: true,
  })) });
  await r.user.click(toolbarConnect());
  await r.user.click(toolbarConnect());
  const rows = () => useConnectAttention.getState().byWorkspace[ws.id];
  await waitFor(() => expect(rows()?.length).toBe(2));
  await r.user.click(toolbarConnect());
  const target = rows()[1];
  act(() => {
    useWorkspaces.setState({ activeId: "other" });
    openWaitingSession(target);
  });
  expect(useWorkspaces.getState().activeId).toBe(ws.id);
  await waitFor(() => expect(document.activeElement?.textContent).toContain("Check second"));
  expect(document.activeElement?.textContent).not.toContain("Check first");
  expect(within(tileEl(r.claude)).getByTestId("terminal")).toBe(original);
  act(() => useTiles.getState().setPtyId(r.claude.id, "replacement"));
  await waitFor(() => expect(rows()).toBeUndefined());
  act(() => { useWorkspaces.setState({ activeId: "other" }); openWaitingSession(target); });
  expect(useWorkspaces.getState().activeId).toBe("other");
  expect(r.tauri.callsOf("pty_write")).toHaveLength(0);
});

it("shows each group opinion on its own link and describes direction in words", async () => {
  const r = setup();
  act(() => {
    const other = useTiles.getState().addCodexTile(ws.id, ws.cwd, {
      label: "Security", labelSource: "user",
    });
    ready(other, "pty-f");
  });
  await openAndLink(r);
  const edge = { from: "ca", both: true, paused: false, topic: "Review", delegate: null };
  r.update({
    nodes: [peer("ca", "pty-ca", "Claude"), peer("xa", "pty-xa", "Codex"), peer("f", "pty-f", "Codex")],
    edges: [{ ...edge, id: "ca-xa", to: "xa" }, { ...edge, id: "ca-f", to: "f" }],
    items: [{
      id: "group", from: "ca", to: ["xa", "f"], status: "approved", kind: "ask",
      text: "Group", created: Date.now(), revision: "sha", delegated: false,
      received: ["xa", "f"], reviews: ["xa", "f"].map((by) => ({ by, approve: true, text: "Yes" })),
    }],
  });
  await r.user.click(toolbarConnect());
  await r.user.click(toolbarConnect());
  for (const name of ["Reviewer", "Security"]) {
    const wire = await within(graph()).findByRole("button", { name: "Link Coordinator ↔ " + name });
    expect(wire.querySelector("title")?.textContent).toContain("Last message from " + name);
    expect(wire.getAttribute("aria-description")).toContain("Two-way link");
  }
});

it("opens the outstanding exchange shown on a tile badge, prioritizing a decision then the oldest wait", async () => {
  const r = setup();
  await openAndLink(r);
  const created = Date.now() - 70_000;
  const note = {
    from: "ca", to: ["xa"], kind: "note" as const, revision: "", status: "sent" as const,
    reviews: [], received: [], delegated: false,
  };
  r.update({ items: [
    { ...note, id: "latest", text: "A new message", created: created + 1000 },
    { ...note, id: "manual", text: "Review to decide", from: "xa", to: ["ca"],
      kind: "ask", revision: "rev", status: "manual", received: ["ca"],
      reviews: [{ by: "ca", approve: true, text: "OK" }], created },
    { ...note, id: "oldest", text: "An earlier message", created: created - 1000 },
  ] });
  await r.user.click(toolbarConnect());
  // A poll publishes the badge. Only a deliberate click after it appears
  // should take focus, never the arrival of the request itself.
  await r.user.click(await screen.findByRole("button", { name: /Connect .*1 for you/ }, { timeout: 3500 }));
  await waitFor(() => expect(document.activeElement?.closest("article")?.textContent).toContain("Review to decide"));
  await r.user.click(screen.getByRole("button", { name: /Your decision for .*Reviewer/ }));
  expect(document.activeElement?.closest("article")?.textContent).toContain("Review to decide");
  for (const [tile, text] of [[r.codex, "Review to decide"], [r.claude, "An earlier message"]] as const) {
    await r.user.click(screen.getByRole("button", { name: "Back to grid" }));
    await r.user.click(tileEl(tile).querySelector(".ux-connect-tile-mark")!);
    await waitFor(() => expect(document.activeElement?.closest("article")?.textContent).toContain(text));
  }
  expect(r.tauri.callsOf("pty_write")).toHaveLength(0);
});

describe("Connect session identity and manual comparison", () => {
  it("announces a menu in the grid, keeps a specific question first and clears it on dismiss", async () => {
    const r = setup();
    await openAndLink(r);
    await r.user.click(screen.getByRole("button", { name: "Back to grid" }));
    const header = within(tileEl(r.codex));
    act(() => useTiles.getState().markMenu("pty-xa", true));
    expect(header.getByTitle("Check terminal menu")).toBeTruthy();
    act(() => useTiles.getState().markQuestion("pty-xa", "trust"));
    expect(header.queryByTitle("Check terminal menu")).toBeNull();
    expect(header.getByTitle(/trust the folder/i)).toBeTruthy();
    act(() => {
      useTiles.getState().markMenu("pty-xa", false);
      useTiles.getState().markQuestion("pty-xa", null);
    });
    expect(header.queryByTitle("Check terminal menu")).toBeNull();
    expect(r.tauri.callsOf("pty_write")).toHaveLength(0);
  });

  it("keeps the same number in the grid and on the canvas after renaming or reordering", async () => {
    const r = setup();
    await openAndLink(r);
    const number = (tile: Tile) => tileEl(tile).querySelector(".ux-connect-number")?.textContent;
    const first = number(r.claude);
    const second = number(r.codex);
    expect(first).toMatch(/^#\d+$/);
    expect(second).toMatch(/^#\d+$/);
    expect(first).not.toBe(second);
    expect(number(r.shell)).toBeUndefined();
    act(() => {
      const w = useTiles.getState().byWorkspace[ws.id];
      useTiles.setState({ byWorkspace: { [ws.id]: { ...w, tiles: [...w.tiles].reverse().map(t =>
        t.id === r.codex.id ? {...t, label:"Changes for release 1"} :
        t.id === r.claude.id ? {...t, label:"Changes for release 2"} : t) } } });
    });
    expect(number(r.codex)).toBe(second);
    expect(number(r.claude)).toBe(first);
    expect(within(graph()).getByText("Codex " + second)).toBeTruthy();
    expect(within(graph()).getByText("Claude " + first + " · Main")).toBeTruthy();
    await r.user.click(screen.getByRole("button", { name: "+ New link" }));
    expect(screen.getByLabelText("From").textContent).toContain(second);
  });

  it("opens the excluded terminal without recreating a link or sending input", async () => {
    const r = setup();
    await openAndLink(r);
    const original = within(tileEl(r.codex)).getByTestId("terminal");
    act(() => {
      useTiles.getState().markCodexScreen("pty-xa", true, false);
      useTiles.getState().markCodexScreen("pty-xa", false, true);
    });
    const details = await screen.findByText(/1 Codex session outside Connect/);
    await r.user.click(details);
    await r.user.click(screen.getByRole("button", {name: /Show terminal.*codex 1/}));
    expect(useTiles.getState().byWorkspace[ws.id].expandedTileId).toBe(r.codex.id);
    expect(within(tileEl(r.codex)).getByTestId("terminal")).toBe(original);
    expect(r.tauri.callsOf("connect_control").filter(c => (c.args.action as ConnectAction).op==="link")).toHaveLength(1);
    expect(r.tauri.callsOf("pty_write")).toHaveLength(0);
    expect(r.tauri.callsOf("pty_kill")).toHaveLength(0);
  });

  it("names a Claude that changed conversation, with its way back", async () => {
    const r = setup();
    await openAndLink(r);
    r.update({ nodes: [peer("xa", "pty-xa", "Codex")], edges: [], left: ["pty-ca", "pty-gone"] });
    const details = await screen.findByText("1 Claude session outside Connect", undefined, { timeout: 4000 });
    expect(details.parentElement!.textContent).toContain("Coordinator");
    await r.user.click(details);
    expect(screen.getByText(/Claude changed conversations in Coordinator\. The previous links are closed\. To reconnect, close this terminal when ready, then choose New → Resume… and create new links\. If nothing was said in the new conversation yet, open another chat with New\./)).toBeTruthy();
    expect(screen.queryByText("No sessions in Connect")).toBeNull();
    act(() => {
      useTiles.getState().markCodexScreen("pty-xa", true, false);
      useTiles.getState().markCodexScreen("pty-xa", false, true);
    });
    expect(await screen.findByText("2 sessions outside Connect", undefined, { timeout: 4000 })).toBeTruthy();
    expect(await screen.findByText("No sessions in Connect")).toBeTruthy();
    expect(screen.queryByText("No sessions yet")).toBeNull();
    await r.user.click(screen.getByRole("button", { name: /Show terminal.*Coordinator/ }));
    expect(useTiles.getState().byWorkspace[ws.id].expandedTileId).toBe(r.claude.id);
    expect(r.tauri.callsOf("pty_write")).toHaveLength(0);
  });

  it("returns from the canvas to the existing manual bar without toggling it off", async () => {
    const r = setup();
    await r.user.click(screen.getByRole("button", { name: "Compare" }));
    const bar = await screen.findByRole("region", {name: "Compare"});
    await openAndLink(r);
    await r.user.click(screen.getByRole("button", {name:"Back to Compare"}));
    expect(screen.queryByRole("region", {name:"Session canvas"})).toBeNull();
    expect(screen.getByRole("region", {name: "Compare"})).toBe(bar);
    expect(useCompare.getState().byWorkspace[ws.id].on).toBe(true);
    expect(r.tauri.callsOf("pty_write")).toHaveLength(0);
  });
});

it("shares only explicit safe labels, never an automatic prompt title", () => {
  expect(connectName({labelSource:"user",label:" D · MCP "})).toBe("D · MCP");
  expect(connectName({labelSource:"auto",label:"private prompt"})).toBeNull();
  expect(connectName({label:"fallback"})).toBeNull();
  expect(connectName({labelSource:"user",label:"two\nlines"})).toBeNull();
  expect(connectName({labelSource:"user",label:"è".repeat(129)})).toBeNull();
});

it("projects pencil changes to the matching launch and removes them on reset", async () => {
  const r = setup();
  await openAndLink(r);
  const names = () => r.tauri.callsOf("connect_control")
    .map(c => c.args.action as ConnectAction).filter(a => a.op === "names");
  act(() => {
    useTiles.getState().renameTile(ws.id, r.codex.id, "D · MCP");
    useTiles.getState().markUserLabel(r.codex.id, "D · MCP");
  });
  await waitFor(() => expect(names().slice(-1)[0]).toEqual({op:"names",names:{xa:"D · MCP"}}));
  act(() => useTiles.getState().dropUserLabel(r.codex.id));
  await waitFor(() => expect(names().slice(-1)[0]).toEqual({op:"names",names:{xa:null}}));
  expect(r.tauri.callsOf("pty_write")).toHaveLength(0);
});

it("shows the trial on the canvas and existing tile without changing the terminal", async () => {
  const r = setup();
  const terminal = within(tileEl(r.codex)).getByTestId("terminal");
  await r.user.click(toolbarConnect());
  await r.user.click(await screen.findByRole("button", { name: "Enable Connect here" }));
  r.update({ nodes: [peer("ca", "pty-ca", "Claude"), {
    ...peer("xa", "pty-xa", "Codex"), trial: true, version: "0.179.1",
  }] });
  await waitFor(() => expect(within(graph()).getByText(/Codex \(Trial\)/)).toBeTruthy(), { timeout: 5000 });
  await r.user.click(within(graph()).getByRole("button", { name: "Select Reviewer" }));
  expect(screen.getByRole("complementary", { name: "Connect coordination" }).textContent).toContain("Trial · Tools ready");
  await r.user.click(toolbarConnect());
  expect(within(tileEl(r.codex)).getByTitle(/Trial · Ready to link · Show this session in Connect/)).toBeTruthy();
  expect(within(tileEl(r.codex)).getByTestId("terminal")).toBe(terminal);
  expect(r.tauri.callsOf("pty_write")).toHaveLength(0);
  expect(r.tauri.callsOf("pty_kill")).toHaveLength(0);
});

it("names the chats of last time as Terminals does, with Connect off", async () => {
  const chat = (key: string, name?: string) => ({ id: null, key, provider: "Claude", name, role: null, orchestrator: false, state: "missing" as const });
  const r = setup({ connect_team_titles: { k1: "Marmalade kiosk", k3: "Not asked for" } });
  r.update({ team: { chats: [chat("k1"), chat("k2"), chat("k3", "Lead")], links: [
    { from: 0, to: 1, both: true, topic: "Resume check", tasksTo: null, state: "waiting" },
    { from: 2, to: 0, both: false, topic: "Plan", tasksTo: null, state: "waiting" },
  ] } });
  await r.user.click(toolbarConnect());
  const band = await screen.findByRole("region", { name: "Links from last time" });
  expect(await within(band).findByText("Marmalade kiosk ↔ Claude chat")).toBeTruthy();
  expect(within(band).getByText("Lead → Marmalade kiosk")).toBeTruthy();
  expect(within(band).queryByText(/Not asked for/)).toBeNull();
  expect(r.tauri.callsOf("connect_team_titles").map((c) => c.args)).toEqual([{ workspaceId: ws.id }]);
});
