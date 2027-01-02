import { useId, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { CBtn } from "../ui/primitives";
import { Icon } from "../ux/Icon";
import type { ExchangeWait, summarizeWaits } from "../../lib/connectActivity";
import type { ChatState } from "../../lib/connectIpc";
import type { MapTone } from "../../lib/connectMapWords";

type Activity = ReturnType<typeof summarizeWaits>;
import "../ux/connectGraph.css";

export type GraphNode = {
  id: string;
  name: string;
  provider: string;
  sessionNumber?: number;
  account: string;
  status: string;
  detail: string;
  activity?: Activity;
  attention?: string;
  opening?: boolean;
  activityHint?: string;
  paused: boolean;
  ready: boolean;
  direction?: string;
  orchestrator?: boolean;
  /** The closed word the orchestrator reads too. */
  chat?: ChatState;
  /** Of a team that works to the end: `status` says what it is doing. */
  team?: boolean;
  /** `you`: it goes on only with the person. `ok`: done, and it went well. */
  tone?: MapTone;
};

export type GraphEdge = {
  id: string;
  from: string;
  to: string;
  both: boolean;
  topic: string;
  paused: boolean;
  waits: ExchangeWait[];
  activity?: Activity;
  activityHint?: string;
  lastFrom?: string;
};

export type LinkPreview = Pick<GraphEdge, "from" | "to" | "both">;

type Props = {
  preview?: LinkPreview | null;
  nodes: GraphNode[];
  /** Open chats that left Connect. */
  outside?: number;
  edges: GraphEdge[];
  selected: string | null;
  selectedEdge: string | null;
  onSelect: (id: string) => void;
  onEdge: (id: string) => void;
  onLink: (from: string, to: string) => void;
  onFocus: (ids: string[]) => void;
};

type Point = { x: number; y: number };
type Size = { width: number; height: number };
type Rect = Point & Size;
type View = Point & { scale: number };
type Drag = {
  mode: "node" | "pan" | "link";
  id?: string;
  start: Point;
  origin: Point;
  moved: boolean;
};

const OVERVIEW = { width: 248, height: 136 };
const COMPACT = { width: 218, height: 110 };
const EXPANDED = { width: 260, height: 152 };
const SLOTS: Point[] = [
  { x: 0, y: 0 },
  { x: -1, y: -1 },
  { x: 1, y: -1 },
  { x: -1, y: 1 },
  { x: 1, y: 1 },
  { x: -1, y: 0 },
  { x: 1, y: 0 },
  { x: 0, y: -1 },
  { x: 0, y: 1 },
  { x: -2, y: 0 },
  { x: 2, y: 0 },
  { x: -2, y: -1 },
  { x: 2, y: -1 },
  { x: -2, y: 1 },
  { x: 2, y: 1 },
];

/** Retain slots across status updates, selection, and sessions being opened or closed. */
function assignSlots(
  ids: string[],
  previous: Map<string, number>,
  preferred?: string | null,
) {
  const next = new Map([...previous].filter(([id]) => ids.includes(id)));
  const taken = new Set(next.values());
  const order =
    preferred && ids.includes(preferred)
      ? [preferred, ...ids.filter((id) => id !== preferred)]
      : ids;
  for (const id of order) {
    if (next.has(id)) continue;
    let index = 0;
    while (taken.has(index)) index++;
    next.set(id, index);
    taken.add(index);
  }
  return next;
}

function slotPosition(index: number): Point {
  const slot = SLOTS[index] ?? { x: index - SLOTS.length - 2, y: 2 };
  return { x: slot.x * 310, y: slot.y * 178 };
}

function rectAt(center: Point, size: Size): Rect {
  return {
    x: center.x - size.width / 2,
    y: center.y - size.height / 2,
    ...size,
  };
}

function centerOf(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

function fitView(centers: Point[], size: Size): View {
  if (!centers.length)
    return { x: size.width / 2, y: size.height / 2, scale: 1 };
  const left = Math.min(...centers.map((p) => p.x)) - EXPANDED.width / 2;
  const right = Math.max(...centers.map((p) => p.x)) + EXPANDED.width / 2;
  const top = Math.min(...centers.map((p) => p.y)) - EXPANDED.height / 2;
  const bottom = Math.max(...centers.map((p) => p.y)) + EXPANDED.height / 2;
  const scale = Math.max(
    0.12,
    Math.min(
      1.15,
      (size.width - 64) / (right - left),
      (size.height - 44) / (bottom - top),
    ),
  );
  return {
    x: (size.width - (left + right) * scale) / 2,
    y: (size.height - (top + bottom) * scale) / 2,
    scale,
  };
}

function zoomView(view: View, factor: number, anchor: Point): View {
  const scale = Math.min(
    2.4,
    Math.max(Math.min(0.2, view.scale), view.scale * factor),
  );
  return {
    scale,
    x: anchor.x - ((anchor.x - view.x) * scale) / view.scale,
    y: anchor.y - ((anchor.y - view.y) * scale) / view.scale,
  };
}

type Side = "left" | "right" | "top" | "bottom";
type Endpoint = { edge: string; peer: Point; side: Side; end: "from" | "to" };
const OPPOSITE: Record<Side, Side> = {
  left: "right",
  right: "left",
  top: "bottom",
  bottom: "top",
};
const VECTORS: Record<Side, Point> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
};

function sideOf(a: Rect, b: Rect): Side {
  const c = centerOf(a),
    d = centerOf(b);
  const dx = d.x - c.x,
    dy = d.y - c.y;
  // Prefer a gap between the facing sides, with the wider lane as a tie-break.
  const horizontal = Math.abs(dx) - (a.width + b.width) / 2;
  const vertical = Math.abs(dy) - (a.height + b.height) / 2;
  return horizontal > vertical
    ? dx >= 0
      ? "right"
      : "left"
    : dy >= 0
      ? "bottom"
      : "top";
}

type Anchor = { point: Point; side: Side };
type Wire = {
  edge: GraphEdge;
  start: Point;
  end: Point;
  path: string;
  midpoint: Point;
  tangent: Point;
};
function makeWires(edges: GraphEdge[], rects: Map<string, Rect>): Wire[] {
  const ends = new Map<string, Endpoint[]>();
  const valid = edges.filter(
    (e) => rects.has(e.from) && rects.has(e.to) && e.from !== e.to,
  );
  function insert(id: string, e: Endpoint) {
    const group = ends.get(id) ?? [];
    group.push(e);
    ends.set(id, group);
  }
  for (const edge of valid) {
    const a = rects.get(edge.from)!,
      b = rects.get(edge.to)!;
    const side = sideOf(a, b);
    insert(edge.from, { edge: edge.id, peer: centerOf(b), side, end: "from" });
    insert(edge.to, {
      edge: edge.id,
      peer: centerOf(a),
      side: OPPOSITE[side],
      end: "to",
    });
  }
  const from = new Map<string, Anchor>(),
    to = new Map<string, Anchor>();
  for (const [id, group] of ends) {
    const r = rects.get(id)!;
    for (const side of Object.keys(VECTORS) as Side[]) {
      const horizontal = side === "top" || side === "bottom";
      const line = group
        .filter((e) => e.side === side)
        .sort((a, b) =>
          horizontal ? a.peer.x - b.peer.x : a.peer.y - b.peer.y,
        );
      line.forEach((e, index) => {
        const offset = (index + 1) / (line.length + 1);
        const point = horizontal
          ? {
              x: r.x + 12 + (r.width - 24) * offset,
              y: r.y + (side === "bottom" ? r.height : 0),
            }
          : {
              x: r.x + (side === "right" ? r.width : 0),
              y: r.y + 12 + (r.height - 24) * offset,
            };
        // Leave the middle of the right edge clear for the 32px connector,
        // its halo and the arrowhead. Preserve the order of multiple wires.
        if (side === "right") {
          const middle = r.y + r.height / 2;
          const above = offset < 0.5 || (offset === 0.5 && e.peer.y <= middle);
          const clearance = 26;
          const span = r.height / 2 - 12 - clearance;
          const distance = clearance + Math.abs(offset - 0.5) * 2 * span;
          point.y = middle + (above ? -distance : distance);
        }
        (e.end === "from" ? from : to).set(e.edge, { point, side });
      });
    }
  }
  return valid.map((edge) => {
    const a = from.get(edge.id)!,
      b = to.get(edge.id)!;
    const start = a.point,
      end = b.point;
    const reach = Math.max(
      30,
      Math.min(180, Math.hypot(end.x - start.x, end.y - start.y) * 0.43),
    );
    const c = {
      x: start.x + VECTORS[a.side].x * reach,
      y: start.y + VECTORS[a.side].y * reach,
    };
    const d = {
      x: end.x + VECTORS[b.side].x * reach,
      y: end.y + VECTORS[b.side].y * reach,
    };
    const path = `M ${start.x} ${start.y} C ${c.x} ${c.y} ${d.x} ${d.y} ${end.x} ${end.y}`;
    const midpoint = {
      x: (start.x + 3 * c.x + 3 * d.x + end.x) / 8,
      y: (start.y + 3 * c.y + 3 * d.y + end.y) / 8,
    };
    const tangent = {
      x: end.x + d.x - start.x - c.x,
      y: end.y + d.y - start.y - c.y,
    };
    const obstacles = [...rects]
      .filter(([id]) => id !== edge.from && id !== edge.to)
      .map(([, r]) => r);
    // Long straight runs can otherwise place their selectable badges beneath
    // another session. Take a clear corridor along the ends of the intervening cards.
    const blocked = obstacles.some((r) => {
      for (let i = 1; i < 10; i++) {
        const t = i / 10,
          u = 1 - t;
        const x =
          u ** 3 * start.x +
          3 * u ** 2 * t * c.x +
          3 * u * t ** 2 * d.x +
          t ** 3 * end.x;
        const y =
          u ** 3 * start.y +
          3 * u ** 2 * t * c.y +
          3 * u * t ** 2 * d.y +
          t ** 3 * end.y;
        if (
          x > r.x - 6 &&
          x < r.x + r.width + 6 &&
          y > r.y - 6 &&
          y < r.y + r.height + 6
        )
          return true;
      }
      return false;
    });
    const detour = blocked ? bypass(start, end, a.side, obstacles) : null;
    return { edge, start, end, ...(detour ?? { path, midpoint, tangent }) };
  });
}

function bypass(
  start: Point,
  end: Point,
  side: Side,
  obstacles: Rect[],
): Pick<Wire, "path" | "midpoint" | "tangent"> | null {
  const horizontal = side === "left" || side === "right";
  const flip = (p: Point): Point => (horizontal ? p : { x: p.y, y: p.x });
  const a = flip(start),
    b = flip(end);
  const direction = side === "left" || side === "top" ? -1 : 1;
  if ((b.x - a.x) * direction < 40) return null;
  const approach = Math.min(20, Math.abs(b.x - a.x) / 4);
  const ax = a.x + direction * approach,
    bx = b.x - direction * approach;
  const between = obstacles
    .map((r) =>
      horizontal ? r : { x: r.y, y: r.x, width: r.height, height: r.width },
    )
    .filter((r) => r.x < Math.max(ax, bx) && r.x + r.width > Math.min(ax, bx));
  if (!between.length) return null;
  const lanes = between.flatMap((r) => [r.y - 18, r.y + r.height + 18]);
  const lane = lanes
    .filter((y) => between.every((r) => y < r.y - 8 || y > r.y + r.height + 8))
    .sort(
      (y, z) =>
        Math.abs(y - a.y) +
        Math.abs(y - b.y) -
        Math.abs(z - a.y) -
        Math.abs(z - b.y),
    )[0];
  if (lane === undefined) return null;
  const p = (x: number, y: number) => {
    const q = flip({ x, y });
    return `${q.x} ${q.y}`;
  };
  const path = `M ${p(a.x, a.y)} L ${p(ax, a.y)} L ${p(ax, lane)} L ${p(bx, lane)} L ${p(bx, b.y)} L ${p(b.x, b.y)}`;
  return {
    path,
    midpoint: flip({ x: (ax + bx) / 2, y: lane }),
    tangent: flip({ x: direction, y: 0 }),
  };
}

/** Waiting edges carry the actual requester. Show a linear dependency chain only
 * when that component really is a chain; cycles and branches keep explicit pairs. */
function waitingText(
  edges: GraphEdge[],
  active: string | null,
  names: Map<string, string>,
) {
  const pairs = edges.flatMap((edge) =>
    edge.paused
      ? []
      : edge.waits
          .filter((w) => w.phase === "pickup" || w.phase === "review")
          .map((w) => ({ requester: w.from, target: w.to })),
  );
  const waits = pairs.filter(
    (pair, index) =>
      pairs.findIndex(
        (other) =>
          pair.requester === other.requester && pair.target === other.target,
      ) === index,
  );
  const relevant = new Set(
    active ? [active] : waits.flatMap((w) => [w.requester, w.target]),
  );
  for (let i = 0; i < waits.length; i++) {
    for (const w of waits) {
      if (relevant.has(w.requester) || relevant.has(w.target)) {
        relevant.add(w.requester);
        relevant.add(w.target);
      }
    }
  }
  const connected = waits.filter((w) => relevant.has(w.requester));
  if (!connected.length) return null;
  const name = (id: string) => names.get(id) ?? id;
  const roots = connected.filter(
    (w) => !connected.some((p) => p.target === w.requester),
  );
  const chain: string[] = [];
  if (roots.length === 1) {
    let current = roots[0].requester;
    while (!chain.includes(current)) {
      chain.push(current);
      const outgoing = connected.filter((w) => w.requester === current);
      if (outgoing.length !== 1) break;
      current = outgoing[0].target;
    }
    if (chain.length === connected.length + 1)
      return chain.map(name).join(" → ");
  }
  return connected
    .map((w) => `${name(w.requester)} waits for ${name(w.target)}`)
    .join(" · ");
}

export function ConnectGraph({
  preview,
  nodes,
  outside,
  edges,
  selected,
  selectedEdge,
  onSelect,
  onEdge,
  onLink,
  onFocus,
}: Props) {
  const markerId = useId().replace(/:/g, "");
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  // Keep the visual stack and the drop destination in the same order.
  // Moving a card raises it without changing selection or opening its editor.
  const [raised, setRaised] = useState<string[]>([]);
  function raise(id: string) {
    setRaised((previous) => previous[previous.length - 1] === id
      ? previous : [...previous.filter((other) => other !== id), id]);
  }
  const [size, setSize] = useState<Size>({ width: 800, height: 500 });
  const ids = nodes.map((n) => n.id);
  const idKey = JSON.stringify(ids);
  const [slots, setSlots] = useState(() =>
    assignSlots(ids, new Map(), selected),
  );
  const [positions, setPositions] = useState<Map<string, Point>>(
    () => new Map(),
  );
  const [manualView, setManualView] = useState<View | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [compact, setCompact] = useState(false);
  const [linkMode, setLinkMode] = useState(false);
  const [linkFrom, setLinkFrom] = useState<string | null>(null);
  const [ghost, setGhost] = useState<Point | null>(null);
  const [hoverTarget, setHoverTarget] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [moving, setMoving] = useState<string | null>(null);
  // Paint peers in stacking order inside the isolated world. While dragging
  // lift only the moving card. Reordering it before release loses capture.
  const paintOrder = [...nodes].sort((a, b) => raised.indexOf(a.id) - raised.indexOf(b.id));

  // IDs, rather than the live status snapshots, determine the layout.
  useLayoutEffect(() => {
    const currentIds: string[] = JSON.parse(idKey);
    setSlots((previous) => assignSlots(currentIds, previous));
    setRaised((previous) => previous.filter((id) => currentIds.includes(id)));
    setPositions(
      (previous) =>
        new Map([...previous].filter(([id]) => currentIds.includes(id))),
    );
  }, [idKey]);
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        setSize({ width: el.clientWidth, height: el.clientHeight });
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (selected) raise(selected);
  }, [selected]);
  const allSlots = assignSlots(ids, slots);
  const centers = new Map(
    nodes.map((n) => [
      n.id,
      positions.get(n.id) ?? slotPosition(allSlots.get(n.id)!),
    ]),
  );
  const chosen = nodes.find((n) => n.id === selected);
  const chosenEdge = edges.find(
    (e) => e.id === selectedEdge && centers.has(e.from) && centers.has(e.to),
  );
  const names = new Map(nodes.map((n) => [n.id, n.name]));
  // Fit uses stable center points. Changing detail must never feed back into zoom.
  const view = manualView ?? fitView([...centers.values()], size);
  const overview = view.scale < 0.84;
  const rects = new Map(
    nodes.map((n) => [
      n.id,
      rectAt(
        centers.get(n.id)!,
        !compact && n.id === selected && !collapsed.has(n.id)
          ? EXPANDED
          : overview ? OVERVIEW : COMPACT,
      ),
    ]),
  );
  // Reserve the same attachment points that the saved link would use.
  // Never include a draft in counts, wait chains, actions or the live room.
  const proposal: GraphEdge | null = preview && !edges.some((edge) =>
    (edge.from === preview.from && edge.to === preview.to) ||
    (edge.to === preview.from && edge.from === preview.to),
  ) ? { ...preview, id: "draft", paused: false, topic: "", waits: [] } : null;
  const routes = makeWires(proposal ? [...edges, proposal] : edges, rects);
  const draftWire = routes.find((wire) => wire.edge === proposal);
  // SVG paints in document order. A later wire's transparent hit area
  // must never capture a click intended for another link's activity.
  const wireBadges: ReactNode[] = [];
  const wires = routes.filter((wire) => wire.edge !== proposal);
  const draftName = draftWire &&
    `${names.get(draftWire.edge.from)} ${draftWire.edge.both ? "↔" : "→"} ${names.get(draftWire.edge.to)}`;
  const fromId = linkFrom && centers.has(linkFrom) ? linkFrom : null;
  const waiting = waitingText(
    wires.map((w) => w.edge),
    chosenEdge?.from ?? chosen?.id ?? null,
    names,
  );
  const related = chosen
    ? wires.filter((w) => w.edge.from === chosen.id || w.edge.to === chosen.id)
    : [];
  const focusIds = chosenEdge
    ? [chosenEdge.from, chosenEdge.to]
    : chosen
      ? [chosen.id]
      : [];

  function localPoint(clientX: number, clientY: number): Point {
    const rect = stage.current?.getBoundingClientRect();
    return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) };
  }
  function worldPoint(clientX: number, clientY: number): Point {
    const p = localPoint(clientX, clientY);
    return { x: (p.x - view.x) / view.scale, y: (p.y - view.y) / view.scale };
  }
  function targetAt(p: Point, source: string): string | null {
    // Hit-test our own layout; pointer capture would otherwise hide the target.
    // Resolve the actual painted card, including a port protruding over
    // another session. Pointer capture only changes the event target.
    const el = stage.current;
    if (el && typeof document.elementFromPoint === "function") {
      const bounds = el.getBoundingClientRect();
      const hit = document.elementFromPoint(
        bounds.left + view.x + p.x * view.scale, bounds.top + view.y + p.y * view.scale,
      );
      if (!hit || !el.contains(hit)) return null;
      const visible = hit.closest<HTMLElement>("[data-connect-node]")?.dataset.connectNode;
      if (visible) return visible !== source && rects.has(visible) ? visible : null;
    }
    // Match stacking contexts, including ties in DOM order. Never link
    // through the source card to an obscured session behind it.
    const stack = [...paintOrder].reverse();
    const hit = (tolerance: number) => stack.find(({ id }) => {
      const r = rects.get(id)!;
      return p.x >= r.x - tolerance && p.x <= r.x + r.width + tolerance &&
        p.y >= r.y - tolerance && p.y <= r.y + r.height + tolerance;
    });
    const target = (hit(0) ?? hit(6))?.id;
    return target && target !== source ? target : null;
  }
  function cancelLink() {
    setLinkMode(false);
    setLinkFrom(null);
    setGhost(null);
    setHoverTarget(null);
  }
  function chooseLink(id: string) {
    if (!fromId) {
      setLinkMode(true);
      setLinkFrom(id);
    } else if (fromId !== id) {
      onLink(fromId, id);
      cancelLink();
    }
  }
  function selectNode(id: string) {
    if (suppressClick.current) return;
    if (linkMode || fromId) chooseLink(id);
    else {
      raise(id);
      onSelect(id);
    }
  }
  function centerOn(id: string, scale: number) {
    const p = centers.get(id);
    if (!p) return;
    setManualView({
      scale,
      x: size.width / 2 - p.x * scale,
      y: size.height / 2 - p.y * scale,
    });
  }
  function toggleExpanded(id: string) {
    onSelect(id);
    // A fitted graph with many sessions can be much smaller than the
    // inspector. Double-click must actually make the text readable.
    const zoomToRead = view.scale < 0.72;
    centerOn(id, zoomToRead ? 1 : view.scale);
    setCollapsed((previous) => {
      const next = new Set(previous);
      // The first click may already have selected the card. Only toggle
      // its details when the double-click is not zooming in to read them.
      if (!zoomToRead && id === selected && !previous.has(id)) next.add(id);
      else next.delete(id);
      return next;
    });
  }
  function startDrag(
    e: ReactPointerEvent<HTMLElement>,
    mode: Drag["mode"],
    id?: string,
  ) {
    if (e.button !== 0 || e.isPrimary === false || drag.current) return;
    e.stopPropagation();
    suppressClick.current = false;
    if (mode === "node" && (linkMode || fromId)) return;
    const origin =
      mode === "node" && id ? centers.get(id)! : { x: view.x, y: view.y };
    drag.current = {
      mode,
      id,
      start: localPoint(e.clientX, e.clientY),
      origin,
      moved: false,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function moveDrag(e: ReactPointerEvent<HTMLDivElement>) {
    const state = drag.current;
    if (!state) return;
    const p = localPoint(e.clientX, e.clientY),
      dx = p.x - state.start.x,
      dy = p.y - state.start.y;
    if (!state.moved && Math.hypot(dx, dy) < 4) return;
    if (!state.moved) {
      state.moved = true;
      if (state.mode === "node" && state.id) setMoving(state.id);
      setManualView(view);
      setDragging(true);
    }
    if (state.mode === "pan") {
      setManualView({
        scale: view.scale,
        x: state.origin.x + dx,
        y: state.origin.y + dy,
      });
    } else if (state.mode === "node" && state.id) {
      const id = state.id;
      setPositions((previous) =>
        new Map(previous).set(id, {
          x: state.origin.x + dx / view.scale,
          y: state.origin.y + dy / view.scale,
        }),
      );
    } else if (state.id) {
      setLinkMode(true);
      setLinkFrom(state.id);
      const world = worldPoint(e.clientX, e.clientY);
      setGhost(world);
      setHoverTarget(targetAt(world, state.id));
    }
  }
  function endDrag(e: ReactPointerEvent<HTMLDivElement>, cancelled = false) {
    const state = drag.current;
    if (!state) return;
    drag.current = null;
    setDragging(false);
    if (state.mode === "node") {
      setMoving(null);
      if (state.moved && state.id) raise(state.id);
    }
    if (state.moved) suppressClick.current = true;
    if (state.mode === "link" && (state.moved || cancelled)) {
      const target =
        state.id && !cancelled
          ? targetAt(worldPoint(e.clientX, e.clientY), state.id)
          : null;
      if (state.id && target) onLink(state.id, target);
      cancelLink();
    }
  }
  function changeZoom(
    factor: number,
    anchor = { x: size.width / 2, y: size.height / 2 },
  ) {
    setManualView(zoomView(view, factor, anchor));
  }
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    // The click following a drag can have detail 0 in a WebView. A fresh
    // press (pointer or keyboard) starts a separate interaction.
    if (e.key === "Enter" || e.key === " ") suppressClick.current = false;
    if (
      e.key === "Escape" &&
      (linkMode || fromId || drag.current?.mode === "link")
    ) {
      drag.current = null;
      setDragging(false);
      cancelLink();
      e.stopPropagation();
      e.preventDefault();
    } else if (
      e.target === stage.current &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey
    ) {
      const direction: Record<string, Point> = {
        ArrowLeft: { x: 40, y: 0 },
        ArrowRight: { x: -40, y: 0 },
        ArrowUp: { x: 0, y: 40 },
        ArrowDown: { x: 0, y: -40 },
      };
      if (direction[e.key]) {
        const p = direction[e.key];
        setManualView({ ...view, x: view.x + p.x, y: view.y + p.y });
      } else if (e.key === "+" || e.key === "=") changeZoom(1.2);
      else if (e.key === "-") changeZoom(1 / 1.2);
      else if (e.key === "0") setManualView(null);
      else return;
      e.preventDefault();
    }
  }

  // A native non-passive listener is needed to prevent page zoom on trackpads.
  const wheelZoom = useRef<(e: WheelEvent) => void>(() => {});
  wheelZoom.current = (e) => {
    e.preventDefault();
    changeZoom(
      Math.exp(
        -Math.max(-120, Math.min(120, e.deltaY)) * (e.ctrlKey ? 0.008 : 0.002),
      ),
      localPoint(e.clientX, e.clientY),
    );
  };
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => wheelZoom.current(e);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  const hint = fromId
    ? `Choose a session to connect from ${names.get(fromId)}. Esc cancels.`
    : linkMode
      ? "Choose a source session, then a destination."
      : "Drag titles to move · Drag + to connect · Scroll to zoom";

  return (
    <div className="ux-connect-graph" onKeyDown={onKey}>
      <div
        ref={stage}
        className="ux-connect-graph-stage"
        data-linking={linkMode}
        data-dragging={dragging}
        role="region"
        aria-label="Session canvas"
        tabIndex={0}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) startDrag(e, "pan");
        }}
        onPointerMove={moveDrag}
        onPointerUp={(e) => endDrag(e)}
        onPointerCancel={(e) => endDrag(e, true)}
        onLostPointerCapture={(e) => endDrag(e, true)}
        onDoubleClick={(e) => {
          if (e.target === e.currentTarget) setManualView(null);
        }}
      >
        <div className="ux-connect-graph-overview">
          <span>
            <Icon name="terminals" size="sm" /> {nodes.length}{" "}
            {nodes.length === 1 ? "session" : "sessions"}
          </span>
          <span>
            {wires.length} {wires.length === 1 ? "link" : "links"}
          </span>
        </div>
        <div
          className="ux-connect-graph-world"
          data-overview={overview || undefined}
          style={{
            "--map-type": Math.min(2, 1 / view.scale),
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
          } as CSSProperties}
        >
          <svg className="ux-connect-graph-wires" aria-label="Session links">
            <defs>
              <marker
                id={markerId}
                markerWidth="12"
                markerHeight="12"
                refX="11"
                refY="6"
                orient="auto-start-reverse"
                markerUnits="userSpaceOnUse"
              >
                <path className="ux-connect-graph-arrow" d="M 1 1 L 11 6 L 1 11 Z" />
              </marker>
            </defs>
            {wires.map(({ edge, start, end, path, midpoint, tangent }) => {
              const active = selectedEdge === edge.id;
              const arrow = `url(#${markerId})`;
              // Path geometry always runs from edge.from to edge.to. A pending
              // request can run either way, regardless of the cards' positions.
              const forward = !edge.paused && edge.waits.some(
                (w) => w.from === edge.from && w.to === edge.to,
              );
              const reverse = !edge.paused && edge.waits.some(
                (w) => w.from === edge.to && w.to === edge.from,
              );
              const flow = forward && reverse ? "alternate" : forward ? "forward" : reverse ? "reverse" : null;
              const from = names.get(edge.from),
                to = names.get(edge.to);
              const last =
                edge.lastFrom === edge.from || edge.lastFrom === edge.to;
              const directionPath = flow === "alternate"
                ? "M -6 0 H 6 M 2 -4 L 6 0 L 2 4 M -2 -4 L -6 0 L -2 4"
                : last && !edge.paused ? "M -6 0 H 5 M 1 -4 L 5 0 L 1 4" : null;
              const sign = edge.lastFrom === edge.to ? -1 : 1;
              const angle =
                (Math.atan2(tangent.y * sign, tangent.x * sign) * 180) /
                Math.PI;
              const activity = edge.paused ? undefined : edge.activity;
              const phaseNames = {
                check: "GitHub",
                pickup: "Unread",
                review: "Review",
                decision: "For you",
                receipt: "Receipt",
                message: "Message",
                task: "Task",
                woken: "Task",
                work: "Working",
              };
              const label = `${from} ${edge.both ? "↔" : "→"} ${to}${edge.paused ? ", paused" : activity ? `, ${activity.label.toLowerCase()} · ${activity.age}${activity.count === 1 ? " old" : ""}` : ""}`;
              const badge = edge.paused
                ? "Paused"
                : activity
                  ? activity.phases.length === 1
                    ? phaseNames[activity.phases[0]]
                    : activity.phases.includes("message")
                      ? "Msg + ask"
                      : "Mixed asks"
                  : active
                    ? "Link"
                    : null;
              // A full label covers a neighbour at laptop zoom. Keep the
              // direction and the accessible name.
              const compactBadge = overview && (last || activity || edge.paused);
              const badgeWidth = badge ? 76 : 24;
              const wireProps = {
                className: "ux-connect-graph-wire",
                "data-paused": edge.paused,
                "data-selected": active,
                "data-long": activity?.long || undefined,
                onClick: () => onEdge(edge.id),
                onDoubleClick: () => onFocus([edge.from, edge.to]),
              };
              const tooltip = (
                <title>
                  {label}
                  {edge.topic ? ` · ${edge.topic}` : ""}
                  {edge.activityHint ? ` · ${edge.activityHint}` : ""}
                  {last
                    ? ` · ${activity ? "Requested by" : "Last message from"} ${names.get(edge.lastFrom!)}`
                    : ""}
                </title>
              );
              if (badge || last) {
                wireBadges.push(
                  <g key={edge.id} {...wireProps} aria-hidden="true">
                    {tooltip}
                    {compactBadge ? (
                      <g className="ux-connect-graph-wire-badge" aria-hidden="true"
                        transform={`translate(${midpoint.x} ${midpoint.y}) scale(${Math.min(1.7, 1 / view.scale)})`}>
                        <rect x="-10" y="-10" width="20" height="20" rx="10" />
                        {directionPath ? (
                          <path className="ux-connect-graph-last-direction"
                            transform={`rotate(${angle})`} d={directionPath} />
                        ) : (
                          <text textAnchor="middle" y="4">{edge.paused ? "Ⅱ" : activity?.count}</text>
                        )}
                      </g>
                    ) : (
                      <g
                        className="ux-connect-graph-wire-badge"
                        transform={`translate(${midpoint.x} ${midpoint.y})`}
                      >
                        <rect
                          x={-badgeWidth / 2}
                          y={activity ? -17 : -11}
                          width={badgeWidth}
                          height={activity ? 34 : 22}
                          rx="8"
                        />
                        {directionPath && (
                          <path
                            className="ux-connect-graph-last-direction"
                            transform={`translate(${badge ? -27 : 0} ${activity ? -7 : 0}) rotate(${angle})`}
                            d={directionPath}
                          />
                        )}
                        {badge && (
                          <text
                            x={directionPath ? 6 : 0}
                            y={activity ? -4 : 4}
                            textAnchor="middle"
                          >
                            {badge}
                          </text>
                        )}
                        {activity && (
                          <text
                            className="ux-connect-wire-age"
                            x="0"
                            y="10"
                            textAnchor="middle"
                          >
                            {activity.age.replace("oldest ", "")}
                          </text>
                        )}
                      </g>
                    )}
                  </g>,
                );
              }
              return (
                <g
                  key={edge.id}
                  {...wireProps}
                  role="button"
                  tabIndex={0}
                  aria-label={`Link ${label}`}
                  aria-description={[
                    edge.both ? "Two-way link" : `One-way link from ${from} to ${to}`,
                    edge.activityHint,
                  ].filter(Boolean).join(". ")}
                  aria-pressed={active}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onEdge(edge.id);
                    }
                  }}
                >
                  {tooltip}
                  <path
                    className="ux-connect-graph-wire-line"
                    d={path}
                    markerEnd={arrow}
                    markerStart={edge.both ? arrow : undefined}
                  />
                  {flow && (
                    <g
                      className="ux-connect-graph-flow"
                      data-direction={flow}
                      aria-hidden="true"
                    >
                      <path d={path} pathLength="100" />
                      <path d={path} pathLength="100" />
                    </g>
                  )}
                  <path className="ux-connect-graph-wire-hit" d={path} />
                  <circle
                    className="ux-connect-graph-endpoint"
                    cx={start.x}
                    cy={start.y}
                    r="1.25"
                  />
                  <circle
                    className="ux-connect-graph-endpoint"
                    cx={end.x}
                    cy={end.y}
                    r="1.25"
                  />
                </g>
              );
            })}
            <g>{wireBadges}</g>
            {draftWire && !fromId && (
              <g className="ux-connect-graph-draft" role="img" aria-label={`Draft link ${draftName}`}>
                <path
                  className="ux-connect-graph-ghost"
                  d={draftWire.path}
                  markerEnd={`url(#${markerId})`}
                  markerStart={draftWire.edge.both ? `url(#${markerId})` : undefined}
                />
                <g transform={`translate(${draftWire.midpoint.x} ${draftWire.midpoint.y})`}>
                  <rect x="-24" y="-11" width="48" height="22" rx="8" />
                  <text textAnchor="middle" y="4">Draft</text>
                </g>
              </g>
            )}
            {ghost && fromId && (
              <path
                className="ux-connect-graph-ghost"
                d={`M ${rects.get(fromId)!.x + rects.get(fromId)!.width} ${centers.get(fromId)!.y} L ${ghost.x} ${ghost.y}`}
              />
            )}
          </svg>
          {paintOrder.map((node) => {
            const rect = rects.get(node.id)!;
            const expanded = rect.width === EXPANDED.width;
            const waitingFor = [
              ...new Set(
                wires.flatMap((w) =>
                  w.edge.waits
                    .filter(
                      (wait) =>
                        wait.from === node.id &&
                        (wait.phase === "pickup" || wait.phase === "review"),
                    )
                    .map((wait) => names.get(wait.to)),
                ),
              ),
            ];
            const waitLabel = waitingFor.length
              ? `Waiting for ${waitingFor.join(", ")}`
              : "";
            const active =
              selected === node.id ||
              chosenEdge?.from === node.id ||
              chosenEdge?.to === node.id;
            // The mark leaves no room for the rest of the line on a small card,
            // nor on the large one zoomed out, where the text grows instead.
            const lead = node.orchestrator && (!expanded || overview);
            const summary = overview || lead ? [node.name, node.orchestrator && "Orchestrator", node.provider, node.account,
              node.status, node.activityHint, waitLabel || (node.detail !== node.status && node.detail)]
              .filter(Boolean).join(" · ") : undefined;
            const classes = [
              "ux-connect-graph-node",
              active && "ux-connect-is-selected",
              moving === node.id && "ux-connect-is-moving",
              expanded && "ux-connect-is-expanded",
              fromId === node.id && "ux-connect-is-source",
              hoverTarget === node.id && "ux-connect-is-target",
              !fromId && (draftWire?.edge.from === node.id || draftWire?.edge.to === node.id) && "ux-connect-is-proposed",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <article
                key={node.id}
                className={classes}
                data-connect-node={node.id}
                title={summary}
                style={{
                  left: rect.x,
                  top: rect.y,
                  width: rect.width,
                  height: rect.height,
                }}
              >
                <div className="ux-connect-graph-node-head">
                  <CBtn
                    type="button"
                    className="ux-connect-graph-node-title"
                    title={`${summary ?? node.name} · Drag to move, double-click to resize`}
                    aria-label={`Select ${node.name}`}
                    aria-description={summary || [node.orchestrator && "Orchestrator", node.activityHint].filter(Boolean).join(" · ") || undefined}
                    aria-pressed={active}
                    onPointerDown={(e) => startDrag(e, "node", node.id)}
                    onClick={() => selectNode(node.id)}
                    onDoubleClick={() => {
                      if (!suppressClick.current && !linkMode && !fromId) toggleExpanded(node.id);
                    }}
                  >
                    <span className="ux-connect-graph-name">
                      <strong>{overview && node.attention && node.activity && (
                        <span className="ux-connect-graph-interrupt" aria-hidden="true">! </span>
                      )}{node.name}</strong>
                      <small>
                        {node.orchestrator && <span className="ux-connect-graph-lead">Orchestrator{!lead && " · "}</span>}
                        {!lead && node.provider}{node.sessionNumber != null && ` #${node.sessionNumber}`}
                        {!lead && node.account ? ` · ${node.account}` : ""}
                      </small>
                    </span>
                  </CBtn>
                  <CBtn
                    type="button"
                    className="ux-connect-graph-open"
                    aria-label={`Open ${node.name} in Focus`}
                    title="Open session in Focus"
                    onClick={() => onFocus([node.id])}
                  >
                    <Icon name="maximize" size="sm" />
                  </CBtn>
                </div>
                <div className="ux-connect-graph-node-body">
                  <div
                    className="ux-connect-graph-node-status"
                    data-long={node.activity?.long || undefined}
                    data-tone={
                      node.paused
                        ? "paused"
                        : node.attention || node.tone === "you" || node.activity?.phases.includes("decision")
                          ? "attention"
                          : node.tone ?? ""
                    }
                  >
                    <i aria-hidden="true" />
                    <span
                      aria-label={
                        node.activity
                          ? [!node.team && node.direction, node.status, node.activityHint].filter(Boolean).join(" · ")
                          : undefined
                      }
                      title={summary || node.activityHint || node.status}
                    >
                      {node.activity && node.direction && !node.team
                        ? node.activity.phases.length > 1
                          ? `${node.direction} · ${node.activity.count} open`
                          : `${node.direction} · ${node.activity.shortLabel}`
                        : node.status}
                    </span>
                    {node.activity && (
                      <small
                        className="ux-connect-age"
                        title="Time since request was posted"
                      >
                        {node.activity.age}
                      </small>
                    )}
                    {node.paused && <small>Connect paused</small>}
                  </div>
                  {(waitLabel || node.detail) && !(node.attention && !node.activity && !node.paused) && (
                    <div
                      className={`ux-connect-graph-node-detail${waitLabel ? " ux-connect-is-waiting" : ""}`}
                      title={[node.activityHint, waitLabel, node.detail]
                        .filter(Boolean)
                        .join(" · ")}
                    >
                      {node.attention || (node.activity && node.activity.phases.length > 1 ? node.activity.detail : waitLabel || node.detail)}
                    </div>
                  )}
                </div>
                {expanded && (
                  <div className="ux-connect-graph-node-footer">
                    <span>
                      {related.length} {related.length === 1 ? "link" : "links"}
                    </span>
                    <CBtn type="button" onClick={() => onFocus([node.id])}>
                      Open session <Icon name="opens" size="sm" />
                    </CBtn>
                  </div>
                )}
                {nodes.length > 1 && (
                  <CBtn
                    type="button"
                    className="ux-connect-graph-port"
                    title={`Drag to another card or click here, then click its title to connect from ${node.name}`}
                    aria-label={`Connect ${node.name}`}
                    aria-pressed={fromId === node.id}
                    onPointerDown={(e) => startDrag(e, "link", node.id)}
                    onClick={() => {
                      if (!suppressClick.current) chooseLink(node.id);
                    }}
                  >
                    <Icon name="add" size="sm" />
                  </CBtn>
                )}
              </article>
            );
          })}
        </div>
        {!nodes.length && (
          <div className="ux-connect-graph-empty">
            <Icon name="terminals" />
            <strong>{outside ? "No sessions in Connect" : "No sessions yet"}</strong>
            <span>{outside ? "The open ones are outside it: the line above says how to bring them back."
              : "Open a Claude or Codex session to start connecting."}</span>
          </div>
        )}
      </div>
      <div className="ux-connect-graph-bottom">
        <div className="ux-connect-graph-summary">
          <Icon name={waiting ? "blockedBy" : "status"} />
          <div className="ux-connect-graph-summary-text">
            <strong>
              {draftName ? `Draft · ${draftName}` : chosenEdge
                ? `${names.get(chosenEdge.from)} ${chosenEdge.both ? "↔" : "→"} ${names.get(chosenEdge.to)}`
                : chosen
                  ? chosen.name
                  : "Relationships"}
            </strong>
            {draftName && <span>Enter a topic and choose Create link to connect.</span>}
            {!draftName && chosenEdge && (
              <span title={chosenEdge.activityHint}>
                {chosenEdge.paused
                  ? "Paused · "
                  : chosenEdge.activity
                    ? `${chosenEdge.activity.label} · ${chosenEdge.activity.age}${chosenEdge.activity.count === 1 ? " old" : ""} · `
                    : ""}
                {chosenEdge.topic || "Session link"}

              </span>
            )}
            {waiting && (
              <span className="ux-connect-graph-waiting">
                Waiting chain · {waiting}
              </span>
            )}
            {chosen?.activity && !chosen.team && !chosenEdge && (
              <span className="ux-connect-graph-waiting" title={chosen.activityHint}>
                {chosen.activity.label} · {chosen.activity.age}{chosen.activity.count === 1 && " old"}
              </span>
            )}
            {!draftName && !chosenEdge && !waiting && (
              <span>
                {chosen
                  ? `${related.length} ${related.length === 1 ? "link" : "links"}${chosen.activity && !chosen.team ? "" : ` · ${chosen.status}`}`
                  : "Select a session or link to see its details."}
              </span>
            )}
          </div>
          {focusIds.length > 0 && (
            <CBtn type="button" size="sm" onClick={() => onFocus(focusIds)}>
              <Icon name="maximize" size="sm" />{" "}
              {chosenEdge ? "Focus pair" : "Focus session"}
            </CBtn>
          )}
        </div>
        <div className="ux-connect-graph-toolbar" aria-label="Canvas tools">
          <div className="ux-connect-graph-toolgroup">
            <CBtn
              type="button"
              title="Connect sessions"
              aria-pressed={linkMode}
              disabled={nodes.length < 2}
              className={linkMode ? "ux-connect-is-active" : ""}
              onClick={() => {
                if (linkMode) cancelLink();
                else setLinkMode(true);
              }}
            >
              <Icon name="blockedBy" /> Connect
            </CBtn>
            <CBtn
              type="button"
              title="Use compact nodes"
              aria-pressed={compact}
              className={compact ? "ux-connect-is-active" : ""}
              onClick={() => setCompact((v) => !v)}
            >
              <Icon name="restore" size="sm" /> Compact
            </CBtn>
          </div>
          <span className="ux-connect-graph-hint" role="status">
            {hint}
          </span>
          <div className="ux-connect-graph-toolgroup ux-connect-graph-zoom">
            <CBtn
              type="button"
              aria-label="Zoom out"
              title="Zoom out"
              onClick={() => changeZoom(1 / 1.2)}
            >
              −
            </CBtn>
            <CBtn
              type="button"
              className="ux-connect-graph-percent"
              title={chosen ? `Zoom to 100% on ${chosen.name}` : "Zoom to 100%"}
              aria-label="Zoom to 100%"
              onClick={() => chosen ? centerOn(chosen.id, 1) : changeZoom(1 / view.scale)}
            >
              {Math.round(view.scale * 100)}%
            </CBtn>
            <CBtn
              type="button"
              aria-label="Zoom in"
              title="Zoom in"
              onClick={() => changeZoom(1.2)}
            >
              +
            </CBtn>
            <CBtn
              type="button"
              aria-label="Fit canvas"
              title="Fit canvas · 0"
              onClick={() => setManualView(null)}
            >
              <Icon name="maximize" />
            </CBtn>
          </div>
        </div>
      </div>
    </div>
  );
}
