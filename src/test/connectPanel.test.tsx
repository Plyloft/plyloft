import { describe, expect, it, vi } from "vitest";
import { ConnectPanel } from "../components/connect/Panel";
import type { GraphNode } from "../components/connect/Graph";
import type { ConnectState, Item } from "../lib/connectIpc";
import { setPlatformForTests } from "../lib/platform";
import { act, fireEvent, renderUi, screen, within } from "./render";

const nodes: GraphNode[] = [
  {
    id: "a",
    name: "Coordinator",
    provider: "claude",
    account: "Main",
    detail: "Project",
    status: "Your turn",
    paused: false,
    ready: true,
  },
  {
    id: "d",
    name: "Integration",
    provider: "codex",
    account: "Main",
    detail: "Project",
    status: "Your turn",
    paused: false,
    ready: true,
  },
  {
    id: "f",
    name: "Security",
    provider: "codex",
    account: "Main",
    detail: "Project",
    status: "Your turn",
    paused: false,
    ready: false,
  },
];
const state: ConnectState = {
  enabled: true,
  paused: false,
  version: 1,
  nodes: nodes.map((node) => ({
    id: node.id,
    provider: node.provider,
    pty: `pty-${node.id}`,
    cwd: "/project",
    account: null,
    ready: node.ready,
    capable: node.ready,
    paused: false,
  })),
  edges: [
    {
      id: "ad",
      from: "d",
      to: "a",
      topic: "Integration plan",
      paused: false,
      both: true,
      delegate: null,
    },
    {
      id: "df",
      from: "d",
      to: "f",
      topic: "Security review",
      paused: false,
      both: true,
      delegate: null,
    },
  ],
  items: [],
};
const request: Item = {
  id: "request",
  from: "d",
  to: ["a", "f"],
  text: "Review the changes",
  revision: "sha-123",
  kind: "ask",
  status: "waiting",
  reviews: [],
  received: ["a"],
  created: 1,
  delegated: false,
  held: false,
  origin: "member",
};
function props(
  overrides: Partial<React.ComponentProps<typeof ConnectPanel>> = {},
) {
  return {
    state,
    nodes,
    selected: "d",
    selectedEdge: null,
    draft: null,
    busy: false,
    act: vi.fn(async () => true),
    onSelect: vi.fn(),
    onEdge: vi.fn(),
    onDraft: vi.fn(),
    onFocus: vi.fn(),
    ...overrides,
  };
}

describe("Connect side panel", () => {
  const KEPT = "After a restart, Plyloft can offer this link again only if both chats have shown Tools ready.";
  const known = (on: boolean): ConnectState => ({ ...state, nodes: state.nodes.map((n) => (n.id === "f" ? { ...n, identified: on } : { ...n, identified: true })) });

  it("says of a link that it won't be offered after a restart while a chat isn't known yet", () => {
    const view = renderUi(<ConnectPanel {...props({ state: known(false), selectedEdge: "df" })} />);
    expect(screen.getByText(KEPT)).toBeTruthy();
    view.rerender(<ConnectPanel {...props({ state: known(false), selectedEdge: "ad" })} />);
    expect(screen.queryByText(KEPT)).toBeNull();
    view.rerender(<ConnectPanel {...props({ state: known(true), selectedEdge: "df" })} />);
    expect(screen.queryByText(KEPT)).toBeNull();
    view.rerender(<ConnectPanel {...props({ state: { ...known(false), edges: [] }, draft: { from: "d", to: "f" } })} />);
    expect(screen.getByText(KEPT)).toBeTruthy();
  });

  it.each(["blocked", "declined", "completed"] as const)("beside what a chat reported, its chat is one press away where it waits for an answer: %s", async (status) => {
    const task: Item = { ...request, id: "t1", kind: "task", from: "a", to: ["d"], text: "Write the page", status, received: ["d"], origin: "agent", progress: [{ stage: status, text: "Blue or green?", at: 2, note: "n1" }] };
    const p = props({ selected: null, state: { ...state, items: [task] }, messageSelection: 1, reveal: { request: "t1", n: 1 } });
    const { user } = renderUi(<ConnectPanel {...p} />);
    const its = within((await screen.findByText(/Blue or green\?/)).closest("article")!);
    const press = its.queryByRole("button", { name: "Open the chat: Integration" });
    expect(!!press).toBe(status !== "completed");
    if (!press) return;
    await user.click(press);
    expect(p.onFocus).toHaveBeenCalledWith(["d"]);
  });

  it("leads with navigation and keeps session counts after the current view", async () => {
    const p = props({ selected: null, state: { ...state, items: [request] } });
    const { user, rerender } = renderUi(<ConnectPanel {...p} />);
    const nav = screen.getByRole("group", { name: "Connect panels" });
    const status = screen.getByLabelText("Session status");
    expect(within(status).getByText("Tools ready · 2/3")).toBeTruthy();
    expect(within(nav).getByRole("button", { name: "Links 2" }).getAttribute("aria-pressed")).toBe("true");
    const messages = within(nav).getByRole("button", { name: "Messages 1" });
    await user.click(messages);
    expect(messages.getAttribute("aria-pressed")).toBe("true");
    const queue = screen.getByRole("region", { name: "Outstanding exchanges" });
    expect(nav.compareDocumentPosition(queue) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(queue.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    rerender(<ConnectPanel {...p} state={{ ...state, paused: true }} />);
    expect(screen.queryByLabelText("Session status")).toBeNull();
    expect(screen.getByText(/Workspace paused/)).toBeTruthy();
  });

  it("keeps the new link picker with connections and separate from sessions", async () => {
    const p = props({ selected: null });
    const { user } = renderUi(<ConnectPanel {...p} />);
    const links = within(screen.getByRole("region", { name: "Links" }));
    const sessions = within(screen.getByRole("region", { name: "Sessions" }));
    await user.click(links.getByRole("button", { name: "+ New link" }));
    expect(links.getByLabelText("From")).toBe(document.activeElement);
    expect(sessions.queryByLabelText("From")).toBeNull();
    await user.click(links.getByRole("button", { name: "Cancel" }));
    expect(links.queryByLabelText("From")).toBeNull();
    expect(p.act).not.toHaveBeenCalled();
  });

  it("guides setup only to available chats and prepares a draft without sending or linking", async () => {
    const eligible = state.nodes.map(n => n.id === "d" ? { ...n, ready: false } : n);
    const p = props({ selected: "a", state: { ...state, edges: [], nodes: eligible } });
    const { user, rerender } = renderUi(<ConnectPanel {...p} />);
    await user.click(screen.getByRole("button", { name: /Set up Integration/ }));
    expect(p.onSelect).toHaveBeenCalledWith("d");
    rerender(<ConnectPanel {...p} nodes={nodes.map(n => n.id === "d" ? { ...n, attention: "Question" } : n)} />);
    expect(screen.queryByRole("button", { name: /Set up Integration/ })).toBeNull();
    rerender(<ConnectPanel {...p} state={{ ...state, edges: [] }} />);
    expect(screen.getByText("Listening · 0")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Link with Integration/ }));
    expect(p.onDraft).toHaveBeenCalledWith({ from: "a", to: "d" });
    expect(p.act).not.toHaveBeenCalled();
    expect(p.onFocus).not.toHaveBeenCalled();
    rerender(<ConnectPanel {...p} state={{ ...state, listening: ["a", "f", "gone"], standby: {
      a: { started: true, waiting: true, remaining: 3, until: 9999, sources: ["d"] },
      d: { started: true, waiting: false, remaining: 2, until: 9999, sources: ["a"] },
    } }} />);
    expect(screen.getByText("Listening · 1")).toBeTruthy();
    rerender(<ConnectPanel {...p} state={{ ...state, paused: true, listening: ["a"] }} />);
    expect(screen.queryByText(/Listening ·/)).toBeNull();
  });

  it("puts the member decision first, then the oldest open exchange, preserving typed text on updates", async () => {
    const items = [
      { ...request, id: "latest", created: 34, text: "Later" },
      { ...request, id: "manual", created: 30, text: "Decide now", status: "manual" as const },
      { ...request, id: "first", created: 14, text: "Older" },
    ];
    const p = props({ state: { ...state, items } });
    const r = renderUi(<ConnectPanel {...p} />);
    await r.user.click(screen.getByRole("button", { name: "Messages 3" }));
    const cards = within(screen.getByRole("region", { name: "Outstanding exchanges" })).getAllByRole("article");
    expect(cards.map(c => c.querySelector(".ux-connect-message-text")?.textContent)).toEqual(["Decide now", "Older", "Later"]);
    const field = document.querySelector<HTMLTextAreaElement>("form textarea")!;
    expect(cards[0].compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await r.user.click(screen.getByRole("button", { name: "New message" }));
    expect(document.activeElement).toBe(screen.getByRole("group", { name: /Compose a message/ }));
    await r.user.type(field, "Unsent");
    r.rerender(<ConnectPanel {...p} state={{ ...state, items: items.slice(1) }} />);
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe("Unsent");
    expect(p.act).not.toHaveBeenCalled();
  });

  it("does not pick a target among several ready chats and numbers namesakes in a decision", async () => {
    const named = nodes.map((n, i) => ({ ...n, name: "Lab", sessionNumber: i + 1 }));
    const p = props({ nodes: named, state: { ...state, edges: [],
      nodes: state.nodes.map(n => ({ ...n, ready: true, capable: true })),
      items: [{ ...request, status: "manual" }],
    } });
    const r = renderUi(<ConnectPanel {...p} />);
    expect(screen.queryByRole("button", { name: /Link with/ })).toBeNull();
    await r.user.click(screen.getByRole("button", { name: "Messages 1" }));
    const route = screen.getByRole("article").querySelector(".ux-connect-pair-title")!;
    expect(route.textContent).toContain("#2 · Lab");
    expect(route.textContent).toContain("#1 · Lab, #3 · Lab");
  });

  it("explains manual sessions, offers a copy-only setup step, then removes it once ready", async () => {
    const peerState = (capable: boolean, ready: boolean) => ({
      ...state, edges: [],
      nodes: state.nodes.map(n => n.id === "d" ? { ...n, capable, ready } : n),
    });
    const p = props({ state: peerState(false, false) });
    const { user, rerender } = renderUi(<ConnectPanel {...p} />);
    const setup = () => screen.queryByRole("button", { name: "Copy setup message" });
    expect(screen.getByText(/This chat can only exchange messages manually/)).toBeTruthy();
    expect(setup()).toBeNull();
    rerender(<ConnectPanel {...p} state={peerState(true, false)} />);
    await user.click(setup()!);
    expect(await navigator.clipboard.readText()).toContain("ply_connect peers");
    expect(p.onFocus).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Open chat" }));
    expect(p.onFocus).toHaveBeenCalledWith(["d"]);
    expect(p.act).not.toHaveBeenCalled();
    rerender(<ConnectPanel {...p} state={{ ...peerState(true, false), paused: true }} />);
    expect(setup()).toBeNull();
    rerender(<ConnectPanel {...p} state={peerState(true, true)} />);
    expect(setup()).toBeNull();
    expect(screen.getByText("Tools ready · 2/3")).toBeTruthy();
  });

  it("offers a route to an unattended Codex without sending input or claiming pickup", async () => {
    const p = props({
      state: { ...state, items: [{ ...request, from: "a", to: ["d"], received: [] }] },
    });
    const { user, rerender } = renderUi(<ConnectPanel {...p} />);
    await user.click(screen.getByRole("button", { name: "Messages 1" }));
    const focus = () => screen.queryByRole("button", { name: "Open Integration" });
    await user.click(focus()!);
    expect(p.onFocus).toHaveBeenCalledWith(["d"]);
    expect(p.act).not.toHaveBeenCalled();
    rerender(<ConnectPanel {...p} state={{ ...p.state, listening: ["d"] }} />);
    expect(focus()).toBeNull();
    rerender(<ConnectPanel {...p} state={{ ...p.state, items: [{ ...p.state.items[0], received: ["d"] }] }} />);
    expect(focus()).toBeNull();
    expect(screen.getByText("Received · awaiting review")).toBeTruthy();
  });

  it("creates a two-session link, with a one-use revision grant only when explicitly selected", async () => {
    const p = props({
      draft: { from: "d", to: "a" },
      state: { ...state, edges: [] },
    });
    const { user } = renderUi(<ConnectPanel {...p} />);
    expect(
      (
        screen.getByRole("checkbox", {
          name: "Delegate advisory decisions",
        }) as HTMLInputElement
      ).checked,
    ).toBe(false);
    await user.type(
      screen.getByLabelText("What should these sessions discuss?"),
      "Review the build",
    );
    await user.click(
      screen.getByRole("checkbox", { name: "Delegate advisory decisions" }),
    );
    expect(
      (screen.getByRole("button", { name: "Create link" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    await user.selectOptions(screen.getByLabelText("Delegated reviewer"), "a");
    await user.type(
      screen.getByLabelText("Exact revision"),
      "0123456789abcdef0123456789abcdef01234567",
    );
    await user.click(screen.getByRole("button", { name: "Create link" }));
    expect(p.act).toHaveBeenCalledWith({
      op: "link",
      from: "d",
      to: "a",
      both: true,
      topic: "Review the build",
      delegate: "0123456789abcdef0123456789abcdef01234567",
    });
    expect(p.onDraft).toHaveBeenCalledWith(null);
  });

  it.each(["edit", "reopen", "unchanged", "failed"])("limits a late post result to the submitted draft (%s)", async (scenario) => {
    let finish!: (ok: boolean) => void;
    const pending = new Promise<boolean>((resolve) => { finish = resolve; });
    const post = vi.fn(() => pending);
    const p = props({ act: post });
    const { user, rerender } = renderUi(<ConnectPanel {...p} />);
    const messages = () => user.click(screen.getByRole("button", { name: "Messages 0" }));
    const field = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
    await messages();
    await user.click(screen.getByRole("checkbox", { name: /Coordinator/ }));
    fireEvent.change(field(), { target: { value: "First" } });
    await user.click(screen.getByRole("button", { name: "Post message" }));
    expect(post).toHaveBeenCalledTimes(1);
    rerender(<ConnectPanel {...p} busy />);
    if (scenario === "reopen") {
      await user.click(screen.getByRole("button", { name: /^Links/ }));
      await messages();
    }
    const edited = scenario === "edit" || scenario === "reopen";
    if (edited) fireEvent.change(field(), { target: { value: "Next" } });
    await act(async () => { finish(scenario !== "failed"); await pending; });
    rerender(<ConnectPanel {...p} />);
    expect(field().value).toBe(edited ? "Next" : scenario === "failed" ? "First" : "");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("requires a fresh replacement confirmation for a different exchange even at the same count", async () => {
    const p = props({ draft: { from: "d", to: "a" }, state: { ...state, items: [request] } });
    const { user, rerender } = renderUi(<ConnectPanel {...p} />);
    const consent = () => screen.getByRole("checkbox", { name: /Cancel 1 outstanding/ }) as HTMLInputElement;
    const save = () => screen.getByRole("button", { name: "Replace link" }) as HTMLButtonElement;
    const topic = screen.getByRole("textbox", { name: /What should these sessions discuss/ }) as HTMLTextAreaElement;
    fireEvent.change(topic, { target: { value: "New scope" } });
    await user.click(consent());
    expect(save().disabled).toBe(false);
    rerender(<ConnectPanel {...p} state={{ ...p.state, version: 2, items: [{ ...request, id: "another" }] }} />);
    expect(consent().checked).toBe(false);
    expect(save().disabled).toBe(true);
    expect(topic.value).toBe("New scope");
    await user.click(save());
    expect(p.act).not.toHaveBeenCalled();
  });

  it("dismisses disconnect confirmation when another request arrives on that link", async () => {
    const p = props({ selectedEdge: "ad" });
    const { user, rerender } = renderUi(<ConnectPanel {...p} />);
    await user.click(screen.getByText("Pause or disconnect"));
    await user.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(screen.getByRole("button", { name: "Confirm disconnect" })).toBeTruthy();
    rerender(<ConnectPanel {...p} state={{ ...state, version: 2, items: [request] }} />);
    expect(screen.queryByRole("button", { name: "Confirm disconnect" })).toBeNull();
    expect(p.act).not.toHaveBeenCalled();
  });

  it("does not close another pair's editor when a previous save finishes", async () => {
    let finish!: (ok: boolean) => void;
    const pending = new Promise<boolean>((resolve) => { finish = resolve; });
    const p = props({ draft: { from: "d", to: "a" }, act: vi.fn(() => pending) });
    const { user, rerender } = renderUi(<ConnectPanel {...p} />);
    await user.click(screen.getByRole("button", { name: "Replace link" }));
    expect(p.act).toHaveBeenCalledTimes(1);
    rerender(<ConnectPanel {...p} draft={{ from: "d", to: "f" }} />);
    await act(async () => { finish(true); await pending; });
    expect(p.onDraft).not.toHaveBeenCalled();
  });

  it("requests multiple reviews only along eligible two-way links", async () => {
    const p = props();
    const { user } = renderUi(<ConnectPanel {...p} />);
    await user.click(screen.getByRole("button", { name: "Messages 0" }));
    await user.click(screen.getByRole("button", { name: "Reviews" }));
    await user.click(screen.getByRole("checkbox", { name: /Coordinator/ }));
    await user.click(screen.getByRole("checkbox", { name: /Security/ }));
    await user.type(screen.getByLabelText("Exact revision"), "sha-123");
    await user.type(
      screen.getByLabelText("What needs review?"),
      "Review the changes",
    );
    await user.click(screen.getByRole("button", { name: "Request reviews" }));
    expect(p.act).toHaveBeenCalledWith({
      op: "post",
      from: "d",
      to: ["a", "f"],
      text: "Review the changes",
      revision: "sha-123",
      ask: true,
    });
  });

  it("shows each reviewer's pickup or outstanding opinion and the age of a multi-party request", async () => {
    const p = props({
      now: 601_000,
      state: { ...state, items: [{ ...request, created: 1_000 }] },
    });
    const { user, rerender } = renderUi(<ConnectPanel {...p} />);
    await user.click(screen.getByRole("button", { name: "Messages 1" }));
    const outstanding = screen.getByRole("region", {
      name: "Outstanding exchanges",
    });
    expect(within(outstanding).getByText("1 review · 1 queued request")).toBeTruthy();
    expect(
      within(outstanding).getByText("Received · awaiting review"),
    ).toBeTruthy();
    expect(within(outstanding).getByText("Request not yet received")).toBeTruthy();
    expect(
      within(outstanding).getByText("10m 0s old").getAttribute("data-long"),
    ).toBe("true");
    expect(
      within(outstanding).queryByText(/opinions · Your decision/),
    ).toBeNull();
    rerender(<ConnectPanel {...p} now={602_000} />);
    expect(within(outstanding).getByText("10m 1s old")).toBeTruthy();
  });

  it("keeps approval disabled while a reviewer is outstanding and records a legacy opinion explicitly", async () => {
    const p = props({
      state: {
        ...state,
        items: [
          {
            ...request,
            reviews: [{ by: "a", approve: true, text: "Looks good" }],
          },
        ],
      },
    });
    const { user } = renderUi(<ConnectPanel {...p} />);
    await user.click(screen.getByRole("button", { name: "Messages 1" }));
    expect(
      (screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(screen.getByRole("button", { name: "Copy message" })).toBeTruthy();
    await user.click(
      screen.getByRole("button", { name: "Record manual review" }),
    );
    await user.type(
      screen.getByLabelText("Review text"),
      "Security review passed",
    );
    await user.click(screen.getByRole("button", { name: "Save opinion" }));
    expect(p.act).toHaveBeenCalledWith({
      op: "review",
      id: "request",
      by: "f",
      approve: true,
      text: "Security review passed",
    });
  });

  it("allows a human decision only once the reviewers all agree", async () => {
    const p = props({
      state: {
        ...state,
        items: [
          {
            ...request,
            status: "manual",
            reviews: [
              { by: "a", approve: true, text: "OK" },
              { by: "f", approve: true, text: "OK too" },
            ],
          },
        ],
      },
    });
    const { user, rerender } = renderUi(<ConnectPanel {...p} />);
    await user.click(screen.getByRole("button", { name: "Messages 1" }));
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(p.act).toHaveBeenCalledWith({
      op: "decide",
      id: "request",
      approve: true,
    });
    rerender(
      <ConnectPanel
        {...p}
        state={{
          ...state,
          items: [
            {
              ...request,
              status: "rejected",
              reviews: [{ by: "f", approve: false, text: "Veto" }],
            },
          ],
        }}
      />,
    );
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByText(/opinions · Your decision/)).toBeNull();
    expect(
      within(
        screen.getByRole("region", { name: "Recent exchanges" }),
      ).getByText("Objection"),
    ).toBeTruthy();
  });

  it("keeps an approved held agent request outstanding until receipt, with takeover available", async () => {
    const item: Item = {
      ...request,
      to: ["a"],
      status: "approved",
      delegated: true,
      held: true,
      origin: "agent",
      reviews: [{ by: "a", approve: true, text: "OK" }],
    };
    const p = props({ state: { ...state, items: [item] } });
    const { user } = renderUi(<ConnectPanel {...p} />);
    await user.click(screen.getByRole("button", { name: "Messages 1" }));
    expect(screen.getByText("Approved · awaiting receipt")).toBeTruthy();
    await user.click(
      screen.getByRole("button", { name: "Take over decision" }),
    );
    expect(p.act).toHaveBeenCalledWith({ op: "takeover", id: "request" });
  });

  it("offers manual relay for a member-originated decision even when the requesting session has Connect tools", async () => {
    const item: Item = {
      ...request,
      status: "approved",
      relayable: true,
      origin: "member",
      reviews: [
        { by: "a", approve: true, text: "OK" },
        { by: "f", approve: true, text: "OK too" },
      ],
    };
    const p = props({ state: { ...state, items: [item] } });
    const { user, rerender } = renderUi(<ConnectPanel {...p} />);
    await user.click(screen.getByRole("button", { name: "Messages 0" }));
    expect(screen.getByText("Posted by you · Review request")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Copy decision" }));
    expect(p.act).toHaveBeenCalledWith({ op: "checkRelay", id: item.id });
    rerender(
      <ConnectPanel
        {...p}
        state={{ ...state, items: [{ ...item, relayable: false }] }}
      />,
    );
    expect(screen.queryByRole("button", { name: "Copy decision" })).toBeNull();
    expect(screen.getByText("Approved")).toBeTruthy();
    rerender(
      <ConnectPanel
        {...p}
        state={{ ...state, items: [{ ...item, origin: "agent" }] }}
      />,
    );
    expect(screen.queryByRole("button", { name: "Copy decision" })).toBeNull();
  });

  it("requires explicit confirmation to disconnect with outstanding exchanges", async () => {
    const p = props({
      selectedEdge: "ad",
      state: { ...state, items: [request] },
    });
    const { user } = renderUi(<ConnectPanel {...p} />);
    await user.click(screen.getByText("Pause or disconnect"));
    await user.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(p.act).not.toHaveBeenCalled();
    expect(
      screen.getByText(/This cancels 1 outstanding exchange/),
    ).toBeTruthy();
    await user.click(
      screen.getByRole("button", { name: "Confirm disconnect" }),
    );
    expect(p.act).toHaveBeenCalledWith({ op: "unlink", id: "ad" });
  });
});

it("offers notices only for an explicitly selected eligible link, separate from delegation", async () => {
  const p = props({ selectedEdge: "ad", state: { ...state, nodes: state.nodes.map((n) => ({
    ...n, provider: n.id === "a" ? "Claude" : "Codex",
  })) } });
  const { user, rerender } = renderUi(<ConnectPanel {...p} />);
  expect(p.act).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Wake Claude for reviews" }));
  expect(p.act).toHaveBeenCalledWith({ op: "wake", id: "ad", enabled: true });
  rerender(<ConnectPanel {...p} state={{ ...p.state, edges: [{ ...state.edges[0], wake: 5 }] }} />);
  await user.click(screen.getByRole("button", { name: /Stop wake notices/ }));
  expect(p.act).toHaveBeenCalledWith({ op: "wake", id: "ad", enabled: false });
  rerender(<ConnectPanel {...p} state={{ ...p.state, edges: [{ ...state.edges[0], both: false }] }} />);
  expect(screen.queryByRole("button", { name: /Wake Claude/ })).toBeNull();
});

describe("Timed Codex listening", () => {
  const window = { until: 2100000, remaining: 6, started: false, waiting: false, sources: ["a"] };
  it("only prepares a window and reports a listener on an actual receive call", async () => {
    // The clock can still show the last sample from before a long idle period.
    const p = props({ now: -180000 });
    const { user, rerender } = renderUi(<ConnectPanel {...p} />);
    expect(screen.getByText("From Coordinator")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Prepare timed listening" }));
    expect(p.act).toHaveBeenCalledWith({ op: "standby", id: "d", enabled: true });
    expect(p.onFocus).not.toHaveBeenCalled();
    const update = (patch: Partial<typeof window>) =>
      rerender(<ConnectPanel {...p} state={{ ...state, standby: { d: { ...window, ...patch } } }} />);
    update({});
    expect(screen.getByText("6 left · 35 min left")).toBeTruthy();
    expect(screen.getByText("Start in Codex")).toBeTruthy();
    expect(screen.queryByText("Listening now")).toBeNull();
    expect(screen.getByRole("button", { name: "Copy instructions" })).toBeTruthy();
    update({ started: true, waiting: true });
    expect(screen.getByText("Listening now")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copy instructions" })).toBeNull();
    update({ started: true, remaining: 5 });
    expect(screen.getByText("Between calls")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Stop timed listening" }));
    expect(p.act).toHaveBeenLastCalledWith({ op: "standby", id: "d", enabled: false });
    expect(p.act).toHaveBeenCalledTimes(2);
  });

  it("does not offer an outgoing-only, unverified, paused or Claude receiver", () => {
    const { rerender } = renderUi(<ConnectPanel {...props({ selected: "a" })} />);
    const button = () => screen.queryByRole("button", { name: "Prepare timed listening" });
    expect(button()).toBeNull();
    rerender(<ConnectPanel {...props({ selected: "f" })} />);
    expect(button()).toBeNull();
    rerender(<ConnectPanel {...props({ state: { ...state, paused: true } })} />);
    expect(button()).toBeNull();
    rerender(<ConnectPanel {...props({ state: { ...state, edges: [{ ...state.edges[0], both: false }] } })} />);
    expect(button()).toBeNull();
  });

  it("keeps an unrelated new sender visibly queued during timed listening", async () => {
    const p = props({ state: { ...state, standby: { d: { ...window, started: true, waiting: true } },
      items: [{ ...request, from: "f", to: ["d"], received: [] }] } });
    const { user } = renderUi(<ConnectPanel {...p} />);
    await user.click(screen.getByRole("button", { name: "Messages 1" }));
    expect(screen.getByText(/sender is outside timed listening/)).toBeTruthy();
  });
});

describe("Connect prerequisites", () => {
  const sha = "a".repeat(40);
  const rule = { kind: "ci" as const, sha, target: "", repo: "owner/lab" };
  it("only sends complete GitHub conditions and keeps delegation off", async () => {
    const p = props({ draft: { from: "d", to: "a" }, state: { ...state, edges: [] } });
    const { user } = renderUi(<ConnectPanel {...p} />);
    await user.type(screen.getByLabelText("What should these sessions discuss?"), "Review");
    await user.click(screen.getByRole("button", { name: "Add GitHub prerequisite" }));
    const create = screen.getByRole("button", { name: "Create link" }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    await user.type(screen.getByLabelText("Repository"), rule.repo);
    await user.type(screen.getByLabelText("Required commit 1"), rule.sha);
    expect(create.disabled).toBe(false);
    await user.click(screen.getByRole("button", { name: "Add GitHub prerequisite" }));
    expect(create.disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Remove prerequisite 2" }));
    await user.click(create);
    expect(p.act).toHaveBeenCalledWith(expect.objectContaining({requirements:[rule],delegate:null}));
  });

  it("keeps a completed review blocked until GitHub verifies the required commit", async () => {
    const item: Item = {...request, to:["a"], held:true, origin:"agent",
      evidence:[{rule, state:"different", checked:1}],
      reviews:[{by:"a",approve:true,origin:"agent",text:"Approved by peer"}]};
    const p=props({state:{...state, items:[item]}});
    const {user,rerender}=renderUi(<ConnectPanel {...p}/>);
    await user.click(screen.getByRole("button",{name:"Messages 1"}));
    expect(screen.getByText("Waiting for GitHub")).toBeTruthy();
    expect(screen.getByText("GitHub · Different commit")).toBeTruthy();
    expect(screen.getByText(/Required · Successful CI checks/)).toBeTruthy();
    const approve=()=>screen.getByRole("button",{name:"Approve"}) as HTMLButtonElement;
    expect(approve().disabled).toBe(true);
    rerender(<ConnectPanel {...p} state={{...state,items:[{...item,status:"manual",evidence:[{rule,state:"verified",checked:2}]}]}}/>);
    // A background CI update must not open a decision over the current view.
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    await user.click(screen.getByRole("button", { name: /Your decision.*Review the changes/ }));
    expect(approve().disabled).toBe(false);
    expect(p.act).not.toHaveBeenCalled();
    rerender(<ConnectPanel {...p} state={{...state,items:[{...item,status:"approved",held:false,
      progress:[{stage:"resumed",text:"Actual work",at:3,note:"report"}]}]}}/>);
    expect(screen.getByText("Agent report · resumed")).toBeTruthy();
    expect(screen.queryByText("Agent report · completed")).toBeNull();
  });
});

it("requires a fresh opt-in for three decisions and offers immediate revocation", async () => {
  const sha = "a".repeat(40);
  const p = props({ draft: { from: "d", to: "a" }, state: { ...state, edges: [] } });
  const { user, rerender } = renderUi(<ConnectPanel {...p} />);
  const grant = screen.getByRole("checkbox", { name: "Delegate advisory decisions" });
  await user.click(grant);
  const more = () => screen.getByRole("checkbox", { name: /Allow up to 3/ }) as HTMLInputElement;
  expect(more().checked).toBe(false);
  await user.click(more());
  await user.click(grant);
  await user.click(grant);
  expect(more().checked).toBe(false);
  await user.click(more());
  await user.type(screen.getByLabelText("What should these sessions discuss?"), "Check");
  await user.selectOptions(screen.getByLabelText("Delegated reviewer"), "a");
  await user.type(screen.getByLabelText("Exact revision"), sha);
  await user.click(screen.getByRole("button", { name: "Create link" }));
  expect(p.act).toHaveBeenCalledWith(expect.objectContaining({ delegate: sha, repeat: true }));
  const edge = { ...state.edges[0], delegate: sha, remaining: 2, until: 61_000 };
  rerender(<ConnectPanel {...p} now={1000} draft={null} state={{ ...state, edges: [edge] }} selectedEdge={edge.id} />);
  expect(screen.getByText(/2 left · 1 min left/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "End delegation" }));
  expect(p.act).toHaveBeenLastCalledWith({ op: "revoke", id: edge.id });
});

it("lets either endpoint review without redrawing the link and clears scope on change", async () => {
  const p = props({draft:{from:"d",to:"a"}});
  const {user}=renderUi(<ConnectPanel {...p}/>);
  await user.click(screen.getByRole("checkbox",{name:"Delegate advisory decisions"}));
  const field=screen.getByLabelText("Exact revision") as HTMLInputElement;
  const submit=screen.getByRole("button",{name:"Replace link"}) as HTMLButtonElement;
  await user.type(field, "a".repeat(40));
  expect(submit.disabled).toBe(true);
  await user.selectOptions(screen.getByLabelText("Delegated reviewer"), "d");
  expect(field.value).toBe("a".repeat(40));
  await user.selectOptions(screen.getByLabelText("Delegated reviewer"), "a");
  expect(field.value).toBe("");
  await user.selectOptions(screen.getByLabelText("Delegated reviewer"), "d");
  await user.type(field,"b".repeat(40));
  await user.click(submit);
  expect(p.act).toHaveBeenCalledWith(expect.objectContaining({op:"link",both:true,from:"a",to:"d",topic:"Integration plan",delegate:"b".repeat(40)}));
});

it("keeps the rejection draft private until confirmation and distinguishes topic from question", async () => {
  const item={...request,topic:"Release order"};
  const p=props({state:{...state,items:[item]}});
  const {user,rerender}=renderUi(<ConnectPanel {...p}/>);
  await user.click(screen.getByRole("button",{name:"Messages 1"}));
  expect(screen.getByText("Topic · Release order")).toBeTruthy();
  expect(screen.getByText(request.text)).toBeTruthy();
  const open=()=>user.click(screen.getByRole("button",{name:"Reject"}));
  await open();
  const reason=()=>screen.getByLabelText("Reason for Integration (optional)") as HTMLTextAreaElement;
  await user.type(reason(),"discard");
  await user.click(screen.getByRole("button",{name:"Back"}));
  expect(p.act).not.toHaveBeenCalled();
  await open();
  expect(reason().value).toBe("");
  fireEvent.change(reason(),{target:{value:"è".repeat(501)}});
  const confirmRejectionButton=()=>screen.getByRole("button",{name:"Confirm rejection"}) as HTMLButtonElement;
  expect(confirmRejectionButton().disabled).toBe(true);
  fireEvent.change(reason(),{target:{value:" Missing rollback "}});
  await user.click(confirmRejectionButton());
  expect(p.act).toHaveBeenCalledWith({op:"decide",id:"request",approve:false,reason:"Missing rollback"});
  rerender(<ConnectPanel {...p} state={{...state,items:[{...item,status:"rejected",reason:"Missing rollback"}]}}/>);
  expect(screen.getByText("Reason for rejection · Missing rollback")).toBeTruthy();
});

it("sets the role on a single launch and clears the draft on selection change", async () => {
  const p=props();
  const {user,rerender}=renderUi(<ConnectPanel {...p}/>);
  await user.click(screen.getByText("Set a role for this session"));
  await user.type(screen.getByLabelText("Session role"),"Reviewer");
  await user.click(screen.getByRole("button",{name:"Save role"}));
  expect(p.act).toHaveBeenCalledWith({op:"role",id:"d",role:"Reviewer"});
  rerender(<ConnectPanel {...p} selected="a"/>);
  expect((screen.getByLabelText("Session role") as HTMLInputElement).value).toBe("");
});

it("explains delivery at the decision and keeps the blank editor out of the way", async () => {
  const item: Item = { ...request, status: "manual", to: ["a"], origin: "agent", held: true,
    reviews: [{ by: "a", approve: true, origin: "agent", text: "Ready" }] };
  const p = props({state: {...state, items: [item]}});
  const { user, rerender } = renderUi(<ConnectPanel {...p} />);
  await user.click(screen.getByRole("button", { name: "Messages 1" }));
  expect(screen.queryByRole("group", { name: /Compose a message/ })).toBeNull();
  const approve = screen.getByRole("button", { name: "Approve" });
  expect(approve.getAttribute("aria-describedby")).toBe(screen.getByText(/queue your decision for Integration/).id);
  await user.click(screen.getByRole("button", { name: "Reject" }));
  expect(screen.getByLabelText(/Reason for Integration/)).toBe(document.activeElement);
  expect(screen.getByText(/Terminal permissions stay unchanged/)).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Reject this request?" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Cancel exchange" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Back" }));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Reject" }));
  rerender(<ConnectPanel {...p} state={{...state, items: [{ ...item, origin: "member", held: false }]}} />);
  expect(screen.getByText(/Share the decision with Integration yourself/)).toBeTruthy();
  expect(p.act).not.toHaveBeenCalled();
});

it("shows the decision only on its link, and distinguishes a paused link", () => {
  const item: Item = { ...request, status: "manual", to: ["a"], origin: "agent", held: true,
    reviews: [{ by: "a", approve: true, origin: "agent", text: "Ready" }] };
  const p = props({ selected: null, state: { ...state, items: [item],
    edges: [state.edges[0], { ...state.edges[1], paused: true }] } });
  const { rerender } = renderUi(<ConnectPanel {...p} />);
  const rows = within(screen.getByRole("region", { name: "Links" }));
  expect(rows.getByRole("button", { name: /Integration plan.*Your decision/ })).toBeTruthy();
  expect(rows.getByRole("button", { name: /Security review.*Paused/ }).textContent).toContain("Paused");
  rerender(<ConnectPanel {...p} state={{ ...p.state, items: [{ ...request, to: ["a"] }] }} />);
  expect(rows.getByRole("button", { name: /Integration plan.*1 open/ })).toBeTruthy();
  expect(rows.queryByText(/Your decision/)).toBeNull();
  expect(p.act).not.toHaveBeenCalled();
});

it("opens only the selected link's decision when another request is older", async () => {
  const item: Item = { ...request, status: "manual", to: ["a"], origin: "agent", held: true,
    reviews: [{ by: "a", approve: true, origin: "agent", text: "Ready" }] };
  const earlier = { ...item, id: "other", created: 0, to: ["f"], text: "Other question",
    reviews: [{ ...item.reviews[0], by: "f" }] };
  const p = props({ selectedEdge: "ad", state: { ...state, items: [earlier, item] } });
  const { user, rerender } = renderUi(<ConnectPanel {...p} />);
  await user.click(screen.getByRole("button", { name: "Review pending request" }));
  expect(screen.getByRole("heading", { name: item.text })).toBeTruthy();
  rerender(<ConnectPanel {...p} state={{ ...p.state, items: [earlier] }} />);
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  expect(p.act).not.toHaveBeenCalled();
});

it("shows a single link inspector until another link is requested", async () => {
  const p = props({ selectedEdge: "ad" });
  const { user } = renderUi(<ConnectPanel {...p} />);
  expect(screen.queryByLabelText("From")).toBeNull();
  await user.click(screen.getByRole("button", { name: "+ New link" }));
  expect(screen.getByLabelText("From")).toBe(document.activeElement);
  expect(screen.getByLabelText("To")).toBeTruthy();
  expect(p.act).not.toHaveBeenCalled();
});

it("keeps a rejection bound to its request as the queue changes and returns focus to its row", async () => {
  const item: Item = { ...request, status: "manual", to: ["a"], origin: "agent", held: true,
    reviews: [{ by: "a", approve: true, origin: "agent", text: "Ready" }] };
  const another = { ...item, id: "another", text: "Deploy now?" };
  const p = props({ state: { ...state, items: [item, another] } });
  const { user, rerender } = renderUi(<ConnectPanel {...p} />);
  const update = (items: Item[]) => rerender(<ConnectPanel {...p} state={{ ...state, items }} />);
  await user.click(screen.getByRole("button", { name: "Messages 2" }));
  const row = () => screen.getByRole("button", { name: /Your decision.*Review the changes/ });
  await user.click(row());
  await user.click(screen.getByRole("button", { name: "Reject" }));
  const reason = screen.getByLabelText(/Reason for Integration/);
  await user.type(reason, "Run the tests first");
  update([another, { ...another, id: "third", text: "New arrival" }, { ...item }]);
  expect(document.activeElement).toBe(reason);
  expect(screen.getByText("3 open")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Confirm rejection" }));
  expect(p.act).toHaveBeenCalledExactlyOnceWith({ op: "decide", id: item.id, approve: false, reason: "Run the tests first" });
  await user.click(screen.getByRole("button", { name: "Back" }));
  await user.click(screen.getByRole("button", { name: "Messages" }));
  expect(document.activeElement).toBe(row());
  await user.click(row());
  update([another]);
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  expect(screen.getByRole("button", { name: /Your decision.*Deploy now/ })).toBeTruthy();
});

describe("Connect version trials", () => {
  const manual = (version: string | null, trialAvailable = true) => ({
    ...state, nodes: state.nodes.map(n => n.id === "d"
      ? { ...n, provider: "Codex", ready: false, capable: false, version, trialAvailable } : n),
  });

  it("asks for exact-version consent and leaves the existing session manual after opt-in", async () => {
    const p = props({ state: manual("0.179.1") });
    const { user, rerender } = renderUi(<ConnectPanel {...p} />);
    expect(screen.getByText(/Connect has not been tested with Codex 0.179.1/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Try this version…" }));
    expect(screen.getByText("Try Codex 0.179.1?")).toBeTruthy();
    expect(screen.getByText(/until you turn Connect off or quit/)).toBeTruthy();
    expect(p.act).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Confirm trial" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Try this version…" }));
    // A changed launch/version cannot inherit an open confirmation.
    rerender(<ConnectPanel {...p} state={manual("0.179.2")} />);
    expect(screen.queryByRole("button", { name: "Confirm trial" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Try this version…" }));
    await user.click(screen.getByRole("button", { name: "Confirm trial" }));
    expect(p.act).toHaveBeenCalledExactlyOnceWith({ op: "trial", id: "d", version: "0.179.2" });
    rerender(<ConnectPanel {...p} state={{ ...manual("0.179.2", false), trials: { Codex: "0.179.2" } }} />);
    expect(screen.getByText(/Open a new chat with New to use the trial/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try this version…" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy setup message" })).toBeNull();
    expect(p.onFocus).not.toHaveBeenCalled();
  });

  it("on Windows offers the trial as on a Mac, and says which chats stay by hand", async () => {
    setPlatformForTests("windows");
    try {
      const p = props({ state: manual("2.1.358", true) });
      const { user, rerender } = renderUi(<ConnectPanel {...p} />);
      expect(screen.queryByText(/WSL/)).toBeNull(); // its version is known
      await user.click(screen.getByRole("button", { name: "Try this version…" }));
      await user.click(screen.getByRole("button", { name: "Confirm trial" }));
      expect(p.act).toHaveBeenCalledExactlyOnceWith({ op: "trial", id: "d", version: "2.1.358" });
      rerender(<ConnectPanel {...p} state={manual(null, false)} />);
      expect(screen.getByText(/opened without Connect\. Close it when ready, then choose New → Resume… to reopen it with Connect\./)).toBeTruthy();
      expect(screen.getByText(/Tools ready ·/)).toBeTruthy();
    } finally {
      setPlatformForTests(null);
    }
  });

  it("says only what is true of a chat that runs through another program: no remedy, no trial", () => {
    const through = (provider: string, version: string | null) => {
      const s = manual(version, true);
      return { ...s, trials: { [provider]: "2.1.358" }, nodes: s.nodes.map((n) => (n.id === "d" ? { ...n, provider, launcher: true } : n)) };
    };
    const { rerender } = renderUi(<ConnectPanel {...props({ state: through("Claude", "2.1.358") })} />);
    expect(screen.getByText("This chat works by copy and paste. It starts Claude through another program, so Plyloft can’t tell which version runs.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try this version…" })).toBeNull();
    rerender(<ConnectPanel {...props({ state: through("Codex", null) })} />);
    expect(screen.getByText("This chat works by copy and paste.")).toBeTruthy();
    expect(screen.queryByText(/with New|New →|without Connect/)).toBeNull();
  });

  it("on Windows never offers to wake Claude for reviews, and the Links help says so", async () => {
    setPlatformForTests("windows");
    try {
      const { user, rerender } = renderUi(<ConnectPanel {...props({ selected: null, state: { ...state, edges: [], items: [] } })} />);
      const links = screen.queryByRole("tab", { name: /Links/ }) ?? screen.queryByRole("button", { name: /^Links/ });
      if (links) await user.click(links);
      expect(screen.getByText(/Listening means.*Wake notices for reviews are on Mac only\./)).toBeTruthy();
      expect(screen.queryByText(/Wake Claude/)).toBeNull();
      rerender(<ConnectPanel {...props()} />);
      await user.click(screen.getByRole("button", { name: /^Messages/ }));
      expect(screen.getByText(/with their Connect tools/)).toBeTruthy();
    } finally {
      setPlatformForTests(null);
    }
  });

  it("explains unknown or ineligible versions and offers no trial for them", () => {
    const p = props({ state: manual(null, false) });
    const { rerender } = renderUi(<ConnectPanel {...p} />);
    expect(screen.getByText(/opened without Connect/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try this version…" })).toBeNull();
    rerender(<ConnectPanel {...p} state={manual("1.0.0", false)} />);
    expect(screen.getByText(/Connect tools are unavailable for this Codex 1.0.0 chat/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try this version…" })).toBeNull();
  });

  it("keeps review links and prerequisites available but omits delegation and wake notices on trials", async () => {
    const trialState = {
      ...state, nodes: state.nodes.map(n => ({ ...n, provider: n.id === "a" ? "Claude" : "Codex",
        ...(n.id === "d" ? { trial: true, version: "0.179.1" } : {}) })),
    };
    const p = props({ state: trialState });
    const { user, rerender } = renderUi(<ConnectPanel {...p} />);
    expect(screen.getByText("Trial · Tools ready")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Prepare timed listening" })).toBeTruthy();
    rerender(<ConnectPanel {...p} draft={{ from: "d", to: "a" }} state={{ ...trialState, edges: [] }} />);
    expect(screen.queryByRole("checkbox", { name: "Delegate advisory decisions" })).toBeNull();
    expect(screen.getByRole("button", { name: "Add GitHub prerequisite" })).toBeTruthy();
    await user.type(screen.getByLabelText("What should these sessions discuss?"), "Review");
    await user.click(screen.getByRole("button", { name: "Create link" }));
    expect(p.act).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ op: "link", delegate: null }));
    rerender(<ConnectPanel {...p} selectedEdge="ad" />);
    expect(screen.getByText(/Trial session · You decide after reviews/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Wake Claude for reviews" })).toBeNull();
  });
});
