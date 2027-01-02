import { afterEach, describe, expect, it, vi } from "vitest";
import { cardLineRow, connectReminders, withoutSaidLine, connectRows, currentConnectRows, useConnectAttention, CONNECT_DELAY } from "../store/connectAttention";
import { attentionCounts, waitingWords } from "../lib/needsYou";
import { useSettings } from "../store/settingsStore";
import { useWorkspaces, type Workspace } from "../store/workspaceStore";
import { createWaitingNotifier } from "../store/waitingNotifier";
import { gatedNotify } from "../store/notifyGate";
import type { Item, TeamRun } from "../lib/connectIpc";

vi.mock("../store/notifyGate", () => ({ gatedNotify: vi.fn() }));

const peers = new Map(["a", "d", "f"].map((p) => [p, { tileId: p, label: p.toUpperCase(), provider: "Codex" }]));
const item: Item = {
  id: "request", from: "a", to: ["d","f"], kind:"ask", status:"waiting", text:"sensitive",
  created: 100, held:true, delegated:false, received:["d"], reviews:[], revision:"secret",
};
const at = item.created + CONNECT_DELAY;
const rows = (items: Item[], now = at) => connectRows("lab", items, peers, now);

describe("Connect attention", () => {
  afterEach(() => {
    useConnectAttention.setState({ byWorkspace:{}, target:null });
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });
  it("counts a group once, includes decisions immediately and leaves out closed, stale or disconnected items", () => {
    expect(rows([item],at-1)).toEqual([]);
    const overdue = rows([item]);
    expect(attentionCounts(null,overdue).byWorkspace).toEqual({lab:1});
    expect(waitingWords(overdue[0]).detail).toBe("A → D, F");
    expect(JSON.stringify(overdue)).not.toMatch(/sensitive|secret/);
    const manual = rows([{...item,status:"manual"}],101);
    expect(waitingWords(manual[0]).title).toBe("Connect · Your decision");
    expect(rows([{...item,status:"cancelled"},{...item,to:["missing"]},{...item,deadline:at}])).toEqual([]);
    expect(currentConnectRows({lab:manual},item.created + 35*60000)).toEqual([]);
    expect(rows([{...item,kind:"note",status:"sent"}])[0].where).toBe("A → F");
  });
  it.each(["away","present","disabled"])("sends one anonymous reminder per burst, with no replay (%s)", (mode) => {
    const s = useSettings.getState().settings;
    const enable = (on:boolean) => useSettings.setState({settings:{...s,behavior:{...s.behavior, notifyOnSessionWaiting:on}}});
    enable(mode !== "disabled");
    useWorkspaces.setState({workspaces:[{id:"lab",name:"Private"} as Workspace],activeId:"lab"});
    const focus = vi.spyOn(document,"hasFocus").mockReturnValue(mode === "present");
    vi.spyOn(document,"hidden","get").mockReturnValue(false);
    const notify = createWaitingNotifier();
    useConnectAttention.getState().publish("lab",rows([{...item,status:"manual"}],101));
    notify(at-1);
    expect(gatedNotify).not.toHaveBeenCalled();
    useConnectAttention.getState().publish("lab",rows([item,{...item,id:"another"}]));
    notify(at);
    focus.mockReturnValue(false);
    enable(true);
    notify(at+1000);
    expect(gatedNotify).toHaveBeenCalledTimes(mode === "away" ? 1 : 0);
    if (mode === "away") {
      const n = vi.mocked(gatedNotify).mock.calls[0][0];
      expect(n.target).toEqual({kind:"inbox",workspaceId:"lab"});
      expect(n.title).toContain("2 exchanges");
      expect(n.title+n.body).not.toMatch(/Private|sensitive|secret/);
    }
    useSettings.setState({settings:s});
  });
});

it("a team that was over before Plyloft was closed keeps its row, and is not announced again", () => {
  const slot = { slot: "s", provider: "Claude", part: "lead", state: "on", chat: "a", pty: "p" };
  const run = { id: "r", state: "on", why: null, ready: true, look: [], after: [], slots: [slot], checks: true } as unknown as TeamRun;
  const of = (r: TeamRun) => connectRows("lab", [], peers, 0, new Set(), [], [], undefined, r);
  const shut = { ...run, state: "finished", slots: [{ ...slot, state: "toOpen", chat: null, pty: null }] } as TeamRun;
  expect(of(shut).map((x) => x.connect.label)).toEqual(of(run).map((x) => x.connect.label));
  expect(of(shut)).toHaveLength(1);
  const away = (r: TeamRun) => connectReminders()(of(r), CONNECT_DELAY + 1, null).size;
  expect([away(run), away(shut)]).toEqual([1, 0]);
});

it("routes another workspace's sidebar exchange to Connect without expanding or typing into a tile", async () => {
  const { stackItems } = await import("../lib/workspaceStack");
  const { openStackItem } = await import("../components/WorkspaceStack");
  const { useTiles } = await import("../store/tileStore");
  const { tauri } = await import("./render");
  tauri().allowUnhandled();
  const waiting = rows([{...item, created: Date.now()-CONNECT_DELAY-100}], Date.now());
  const [entry] = stackItems({events:[],waiting,tiles:[],cards:[],now:Date.now()});
  expect(entry.target).toEqual({kind:"connect",request:"request"});
  useWorkspaces.setState({workspaces:[{id:"lab",name:"Lab"} as Workspace],activeId:"other"});
  useConnectAttention.getState().publish("lab",waiting);
  openStackItem("lab",entry);
  expect(useWorkspaces.getState().activeId).toBe("lab");
  expect(useConnectAttention.getState().target).toEqual({ws:"lab",request:"request"});
  expect(useTiles.getState().byWorkspace.lab?.expandedTileId).toBeFalsy();
  useConnectAttention.getState().publish("lab",[]);
  useWorkspaces.setState({activeId:"other"});
  openStackItem("lab",entry);
  expect(useWorkspaces.getState().activeId).toBe("other");
  expect(useConnectAttention.getState().target).toBeNull();
  expect(tauri().callsOf("pty_write")).toHaveLength(0);
});

it("shows a single sidebar row for several reviewers, beside the independent running session", async () => {
  const { WorkspaceSidebar } = await import("../components/WorkspaceSidebar");
  const { useTiles } = await import("../store/tileStore");
  const { renderUi,screen,tauri,within } = await import("./render");
  const now = Date.now();
  const waiting = rows([{...item,created:now-CONNECT_DELAY-10}],now);
  useConnectAttention.getState().publish("lab",waiting);
  const projects = ["home","lab"].map((id)=>({id,name:id,cwd:"/tmp/"+id,createdAt:1,lastOpenedAt:1,openFiles:[],activeFile:null}));
  useWorkspaces.setState({workspaces:projects,activeId:"home"});
  useTiles.setState({byWorkspace:{lab:{tiles:[{id:"a",workspaceId:"lab",kind:"codex",ptyId:"pty-a",
    label:"A",cwd:"/tmp/lab",status:"running",startedAt:now-10_000,lastOutputAt:now,pendingClose:false,expanded:false}],
    expandedTileId:null,detailTileId:null}}});
  tauri().allowUnhandled();
  tauri().fixture("drain_status", { draining: false, startedAt: null });
  tauri().fixture("ship_pending_count", 0);
  tauri().fixture("ship_pending_cards", null);
  tauri().fixture("ship_unverified_count", 0);
  const r = renderUi(<WorkspaceSidebar env={null}/>);
  const stack = within(await screen.findByRole("region",{name:"Other workspaces"}));
  expect(stack.getByRole("button",{name:"lab, 1 needs you, 1 working"})).toBeTruthy();
  await r.user.click(stack.getByRole("button",{name:"Show what is going on in lab"}));
  await r.user.click(stack.getByRole("button",{name:/A → D, F, Connect/}));
  expect(useWorkspaces.getState().activeId).toBe("lab");
  expect(useConnectAttention.getState().target).toEqual({ws:"lab",request:"request"});
  expect(useTiles.getState().byWorkspace.lab.expandedTileId).toBeNull();
  r.unmount();
  useConnectAttention.setState({byWorkspace:{},target:null});
});

it("counts a decision newer than the paused sidebar clock, once, and removes it when withdrawn", async () => {
  const { renderHook, act } = await import("@testing-library/react");
  const { useNeedsYou } = await import("../hooks/useNeedsYou");
  const now = Date.now();
  const decision = { ...item, created: now - 100, status: "manual" as const };
  const publish = useConnectAttention.getState().publish;
  const sidebar = renderHook(({ clock }) => useNeedsYou(clock), {
    initialProps: { clock: now - 60_000 },
  });
  try {
    act(() => publish("lab", rows([decision], now)));
    expect(sidebar.result.current.byWorkspace.lab).toBe(1);
    expect(sidebar.result.current.waiting.filter((r) => r.connect)).toHaveLength(1);
    sidebar.rerender({ clock: now });
    expect(sidebar.result.current.byWorkspace.lab).toBe(1);
    sidebar.rerender({ clock: decision.created + 35 * 60_000 });
    expect(sidebar.result.current.byWorkspace.lab).toBeUndefined();
    act(() => publish("lab", []));
    sidebar.rerender({ clock: now });
    expect(sidebar.result.current.byWorkspace.lab).toBeUndefined();
  } finally {
    sidebar.unmount();
    publish("lab", []);
  }
});

it("the cards of a Create and start say their own words, send no reminder of an exchange, and count once with their card", () => {
  const line = cardLineRow("lab", { words: "Cards: 2 to start", paused: "Paused: the time is over", card: "k" }, 1);
  expect(waitingWords(line)).toEqual({ title: "Cards: 2 to start", detail: "Paused: the time is over" });
  expect(connectReminders()([line], 1 + CONNECT_DELAY, null).size).toBe(0);
  const event = { kind: "verify_failed", group: "needs_you", workspaceId: "lab", cardId: "k", seenEligible: true };
  expect(withoutSaidLine([line], [], { events: [event] } as never)).toEqual([]);
  expect(withoutSaidLine([line], [], { events: [{ ...event, cardId: "other" }] } as never)).toEqual([line]);
});
