import { describe, expect, it, vi } from "vitest";
import {
  ConnectGraph,
  type GraphNode,
  type GraphEdge,
} from "../components/connect/Graph";
import { fireEvent, renderUi, screen } from "./render";
import { summarizeWaits, type ExchangeWait } from "../lib/connectActivity";

const node = (id: string, name: string): GraphNode => ({
  id,
  name,
  provider: id === "a" ? "Claude" : "Codex",
  account: "Main",
  status: "Your turn",
  detail: "Project folder",
  paused: false,
  ready: true,
});
const nodes = [
  node("a", "Coordinator"),
  node("b", "Builder"),
  node("c", "Checks"),
];
const link = (
  id: string,
  from: string,
  to: string,
  lastFrom?: string,
): GraphEdge => {
  const waits: ExchangeWait[] = lastFrom
    ? [
        {
          requestId: id,
          from: lastFrom,
          to: lastFrom === from ? to : from,
          phase: "pickup",
          created: 1000,
        },
      ]
    : [];
  return {
    id,
    from,
    to,
    both: true,
    topic: "Integration",
    paused: false,
    waits,
    activity: summarizeWaits(waits, 2000),
    lastFrom,
  };
};
function props() {
  return {
    nodes,
    edges: [link("ab", "a", "b", "b"), link("ac", "a", "c", "a")],
    selected: "b",
    selectedEdge: null,
    onSelect: vi.fn(),
    onEdge: vi.fn(),
    onLink: vi.fn(),
    onFocus: vi.fn(),
  };
}

describe("Connect session map", () => {
  it("keeps stable session positions when live statuses and selection change", () => {
    const p = props();
    const { container, rerender } = renderUi(<ConnectGraph {...p} />);
    const center = (id: string) => {
      const s = container.querySelector<HTMLElement>(
        `[data-connect-node="${id}"]`,
      )!.style;
      return [
        parseFloat(s.left) + parseFloat(s.width) / 2,
        parseFloat(s.top) + parseFloat(s.height) / 2,
      ];
    };
    const original = center("b");
    rerender(
      <ConnectGraph
        {...p}
        selected="a"
        nodes={[
          { ...nodes[1], status: "Working", ready: false },
          nodes[0],
          nodes[2],
        ]}
      />,
    );
    expect(center("b")).toEqual(original);
    expect(screen.getByText("Working")).toBeTruthy();
  });

  it("traces pending requests independently of the allowed directions and last reply", () => {
    const p = props();
    const [back, out] = p.edges;
    const { container, rerender } = renderUi(<ConnectGraph {...p} />);
    const flows = () => [...container.querySelectorAll(".ux-connect-graph-flow")];
    expect(flows().map((g) => g.getAttribute("data-direction"))).toEqual(["reverse", "forward"]);
    for (const flow of flows()) {
      const route = flow.parentElement!.querySelector(".ux-connect-graph-wire-line")!;
      expect(route.getAttribute("marker-start")).toBe(route.getAttribute("marker-end"));
      expect(flow.getAttribute("aria-hidden")).toBe("true");
      for (const trace of flow.querySelectorAll("path")) {
        expect(trace.getAttribute("d")).toBe(route.getAttribute("d"));
      }
    }

    const both = [...back.waits, ...link("ba", "a", "b", "a").waits];
    rerender(<ConnectGraph {...p} edges={[
      { ...back, waits: both, activity: summarizeWaits(both, 2000), lastFrom: undefined },
      { ...out, paused: true },
    ]} />);
    expect(flows()).toHaveLength(1);
    expect(flows()[0].getAttribute("data-direction")).toBe("alternate");
    // Requests in both directions keep a static cue. The paused link has none.
    expect(container.querySelectorAll(".ux-connect-graph-last-direction")).toHaveLength(1);

    rerender(<ConnectGraph {...p} edges={[
      { ...link("ab", "a", "b"), lastFrom: "b" },
      { ...link("ac", "a", "c"), both: false },
    ]} />);
    expect(flows()).toHaveLength(0);
    expect(container.querySelectorAll(".ux-connect-graph-last-direction")).toHaveLength(1);
    const oneWay = container.querySelectorAll(".ux-connect-graph-wire-line")[1];
    expect(oneWay.hasAttribute("marker-start")).toBe(false);
    expect(oneWay.hasAttribute("marker-end")).toBe(true);
  });

  it("paints activity above all wire targets without duplicating keyboard stops", async () => {
    const p = props();
    const { user, container } = renderUi(<ConnectGraph {...p} />);
    const hits = container.querySelectorAll(".ux-connect-graph-wire-hit");
    const badges = container.querySelectorAll(".ux-connect-graph-wire-badge");
    expect(hits).toHaveLength(2);
    expect(badges).toHaveLength(2);
    expect(hits[1].compareDocumentPosition(badges[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const buttons = screen.getAllByRole("button", { name: /^Link / });
    expect(buttons).toHaveLength(2);
    await user.click(badges[0]);
    expect(p.onEdge).toHaveBeenCalledExactlyOnceWith("ab");
    await user.dblClick(badges[1]);
    expect(p.onFocus).toHaveBeenCalledExactlyOnceWith(["a", "c"]);
    buttons[0].focus();
    await user.keyboard("{Enter}");
    expect(p.onEdge).toHaveBeenLastCalledWith("ab");
  });

  it("leaves space for the plus button at either end of a two-way link", () => {
    const p = props();
    // With b selected, a sits above and left of b, and c above and right.
    const { container } = renderUi(<ConnectGraph {...p} edges={[
      link("ac", "a", "c"), link("cb", "c", "b"),
    ]} />);
    const ends = [...container.querySelectorAll(".ux-connect-graph-endpoint")];
    expect(ends).toHaveLength(4);
    for (const [id, index] of [["a", 0], ["b", 3]] as const) {
      const s = container.querySelector<HTMLElement>(`[data-connect-node="${id}"]`)!.style;
      const middle = parseFloat(s.top) + parseFloat(s.height) / 2;
      expect(Number(ends[index].getAttribute("cx"))).toBe(parseFloat(s.left) + parseFloat(s.width));
      expect(Math.abs(Number(ends[index].getAttribute("cy")) - middle)).toBeGreaterThanOrEqual(26);
    }
  });

  it("shows the recorded dependency chain and opens a selected pair in Focus", async () => {
    const p = props();
    const { user, rerender } = renderUi(<ConnectGraph {...p} />);
    expect(
      screen.getByText("Waiting chain · Builder → Coordinator → Checks"),
    ).toBeTruthy();
    await user.click(
      screen.getByRole("button", {
        name: "Link Coordinator ↔ Builder, review request queued · 1s old",
      }),
    );
    expect(p.onEdge).toHaveBeenCalledWith("ab");
    rerender(<ConnectGraph {...p} selectedEdge="ab" />);
    await user.click(screen.getByRole("button", { name: "Focus pair" }));
    expect(p.onFocus).toHaveBeenCalledWith(["a", "b"]);
  });

  it("creates a link between arbitrary sessions using keyboard controls, and cancels with Escape", async () => {
    const p = props();
    const { user } = renderUi(<ConnectGraph {...p} />);
    const builder = screen.getByRole("button", { name: "Connect Builder" });
    builder.focus();
    await user.keyboard("{Enter}");
    expect(
      screen.getByText(/Choose a session to connect from Builder/),
    ).toBeTruthy();
    const checks = screen.getByRole("button", { name: "Select Checks" });
    checks.focus();
    await user.keyboard("{Enter}");
    expect(p.onLink).toHaveBeenCalledWith("b", "c");
    builder.focus();
    await user.keyboard("{Enter}{Escape}");
    checks.focus();
    await user.keyboard("{Enter}");
    expect(p.onLink).toHaveBeenCalledTimes(1);
    expect(p.onSelect).toHaveBeenCalledWith("c");
  });

  it("drags titles and connectors without selecting or linking on cancelled drops", () => {
    const p = props();
    const { container } = renderUi(<ConnectGraph {...p} />);
    const stage = screen.getByRole("region", { name: "Session canvas" });
    const world = container.querySelector<HTMLElement>(
      ".ux-connect-graph-world",
    )!;
    function screenPoint(id: string) {
      const s = container.querySelector<HTMLElement>(
        `[data-connect-node="${id}"]`,
      )!.style;
      const m = world.style.transform.match(
        /translate\(([-.\d]+)px, ([-.\d]+)px\) scale\(([-.\d]+)\)/,
      )!;
      const scale = Number(m[3]);
      return {
        clientX:
          Number(m[1]) + (parseFloat(s.left) + parseFloat(s.width) / 2) * scale,
        clientY:
          Number(m[2]) + (parseFloat(s.top) + parseFloat(s.height) / 2) * scale,
      };
    }
    function pointer(
      target: Element,
      type: string,
      point: { clientX: number; clientY: number },
    ) {
      // jsdom does not implement pointer capture. Dispatch bubbling mouse-shaped
      // pointer events with the same coordinates the captured event supplies.
      fireEvent(
        target,
        new MouseEvent(type, { bubbles: true, button: 0, ...point }),
      );
    }
    const before = screenPoint("b");
    const title = screen.getByRole("button", { name: "Select Builder" });
    const moved = {
      clientX: before.clientX + 80,
      clientY: before.clientY + 35,
    };
    pointer(title, "pointerdown", before);
    pointer(stage, "pointermove", moved);
    pointer(stage, "pointerup", moved);
    expect(screenPoint("b").clientX).toBeCloseTo(moved.clientX);
    expect(screenPoint("b").clientY).toBeCloseTo(moved.clientY);
    fireEvent.click(title, { detail: 0 });
    fireEvent.doubleClick(title);
    expect(p.onSelect).not.toHaveBeenCalled();
    const port = screen.getByRole("button", { name: "Connect Builder" });
    // Our DOM shim always returns null. Simulate an in-canvas drop first.
    const painted = vi.spyOn(document, "elementFromPoint").mockReturnValue(stage);
    pointer(port, "pointerdown", moved);
    pointer(stage, "pointermove", screenPoint("c"));
    pointer(stage, "pointerup", screenPoint("c"));
    expect(p.onLink).toHaveBeenCalledWith("b", "c");
    // A follow-up click with zero detail can also come from a pointer.
    fireEvent.click(port, { detail: 0 });
    expect(screen.queryByText(/Choose a session to connect from/)).toBeNull();
    expect(p.onLink).toHaveBeenCalledTimes(1);
    pointer(port, "pointerdown", moved);
    pointer(stage, "pointermove", screenPoint("a"));
    pointer(stage, "pointercancel", screenPoint("a"));
    expect(p.onLink).toHaveBeenCalledTimes(1);
    // A front card's protruding button wins even over the body of "c".
    const front = screen.getByRole("button", { name: "Connect Coordinator" });
    painted.mockReturnValue(front);
    try {
      pointer(port, "pointerdown", moved);
      pointer(stage, "pointermove", screenPoint("c"));
      pointer(stage, "pointerup", screenPoint("c"));
      expect(p.onLink).toHaveBeenLastCalledWith("b", "a");
      painted.mockReturnValue(port);
      pointer(port, "pointerdown", moved);
      pointer(stage, "pointermove", screenPoint("c"));
      pointer(stage, "pointerup", screenPoint("c"));
      expect(p.onLink).toHaveBeenCalledTimes(2);
      // Outside the viewport even a captured pointer can have no target.
      painted.mockReturnValue(null);
      pointer(port, "pointerdown", moved);
      pointer(stage, "pointermove", screenPoint("c"));
      pointer(stage, "pointerup", screenPoint("c"));
      expect(p.onLink).toHaveBeenCalledTimes(2);
    } finally {
      painted.mockRestore();
    }
    fireEvent.keyDown(port, { key: "Enter" });
    fireEvent.click(port, { detail: 0 });
    expect(screen.getByText(/Choose a session to connect from Builder/)).toBeTruthy();
  });

  it("can focus one live session, resize its summary, zoom, and fit", async () => {
    const p = props();
    const { user, container } = renderUi(<ConnectGraph {...p} />);
    const builder = container.querySelector("[data-connect-node=b]")!;
    expect(builder.classList.contains("ux-connect-is-expanded")).toBe(true);
    fireEvent.doubleClick(
      screen.getByRole("button", { name: "Select Builder" }),
    );
    expect(builder.classList.contains("ux-connect-is-expanded")).toBe(false);
    fireEvent.doubleClick(
      screen.getByRole("button", { name: "Select Builder" }),
    );
    expect(builder.classList.contains("ux-connect-is-expanded")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Compact" }));
    expect(builder.classList.contains("ux-connect-is-expanded")).toBe(false);
    await user.click(
      screen.getByRole("button", { name: "Open Builder in Focus" }),
    );
    expect(p.onFocus).toHaveBeenCalledWith(["b"]);
    const percent = screen.getByRole("button", { name: "Zoom to 100%" });
    const fit = percent.textContent;
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(percent.textContent).not.toBe(fit);
    await user.click(screen.getByRole("button", { name: "Fit canvas" }));
    expect(percent.textContent).toBe(fit);
  });

  it("keeps a readable map and the same keyboard target while zooming out", async () => {
    const p = props();
    const { user, container } = renderUi(<ConnectGraph {...p} />);
    const card = container.querySelector<HTMLElement>("[data-connect-node=a]")!;
    const title = screen.getByRole("button", { name: "Select Coordinator" });
    const plus = screen.getByRole("button", { name: "Connect Coordinator" });
    const zoomOut = screen.getByRole("button", { name: "Zoom out" });
    for (let i = 0; i < 3; i++) await user.click(zoomOut);
    expect(card.closest("[data-overview=true]")).toBeTruthy();
    expect(card.title).toContain("Claude");
    expect(card.title).toContain("Main");
    expect(card.title).toContain("Your turn");
    expect(screen.getByRole("button", { name: "Select Coordinator" })).toBe(title);
    await user.click(plus);
    await user.click(screen.getByRole("button", { name: "Select Checks" }));
    expect(p.onLink).toHaveBeenCalledWith("a", "c");
    await user.click(screen.getByRole("button", { name: "Zoom to 100%" }));
    expect(card.closest("[data-overview=true]")).toBeNull();
    expect(screen.getByRole("button", { name: "Connect Coordinator" })).toBe(plus);
  });

  it("makes a distant session readable without changing links or opening Focus", async () => {
    const p = props();
    const nodes = Array.from({ length: 15 }, (_, i) => ({ ...p.nodes[0], id: String(i), name: "Lab " + i }));
    const { user, container } = renderUi(<ConnectGraph {...p} nodes={nodes} selected="14" edges={[]} />);
    const percent = screen.getByRole("button", { name: "Zoom to 100%" });
    const fit = percent.textContent;
    expect(parseInt(fit!)).toBeLessThan(72);
    await user.dblClick(screen.getByRole("button", { name: "Select Lab 14" }));
    expect(percent.textContent).toBe("100%");
    expect(container.querySelector('[data-connect-node="14"]')?.classList.contains("ux-connect-is-expanded")).toBe(true);
    expect(p.onSelect).toHaveBeenCalledWith("14");
    expect(p.onLink).not.toHaveBeenCalled();
    expect(p.onFocus).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Fit canvas" }));
    expect(percent.textContent).toBe(fit);
    expect(container.querySelectorAll("[data-connect-node]")).toHaveLength(15);
  });

  it("renders all 15 sessions and ignores stale links to closed sessions", () => {
    const p = props();
    const many = Array.from({ length: 15 }, (_, i) =>
      node(`node-${i}`, `Agent ${i + 1}`),
    );
    renderUi(
      <ConnectGraph
        {...p}
        nodes={many}
        edges={[
          link("valid", "node-0", "node-14"),
          link("closed", "node-1", "gone"),
        ]}
      />,
    );
    expect(
      screen.getAllByRole("button", { name: /^Select Agent / }),
    ).toHaveLength(15);
    expect(
      screen.getByRole("button", { name: "Link Agent 1 ↔ Agent 15" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /gone/ })).toBeNull();
  });
});
