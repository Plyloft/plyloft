// UX-2.3: the one-scale primitives render what the Design System v2 drew.
//
//  - ScreenHeader: the last crumb is the page, never a link; earlier crumbs
//    with a handler are buttons.
//  - Properties: label and value pairs as a description list.
//  - Callout: a warning is announced; `now` shows its state dot.
//  - Timeline: events in order, a link runs its handler.
//  - Popover: opens under its trigger and closes on Escape.
//  - ListView: sorts from the header, groups with counts, selects rows.
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  Callout,
  ListView,
  Popover,
  Properties,
  ScreenHeader,
  Timeline,
  type ListSort,
} from "../components/ux";
import { CBtn } from "../components/ui/primitives";
import { act, fireEvent, renderUi, screen, waitFor, within } from "./render";

describe("ScreenHeader", () => {
  it("links every crumb but the page itself", async () => {
    const toWs = vi.fn();
    const r = renderUi(
      <ScreenHeader
        crumbs={[{ label: "Lark", onClick: toWs }, { label: "Board" }]}
        title="Board"
        actions={<button type="button">New card</button>}
      />,
    );
    const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
    await r.user.click(within(nav).getByRole("button", { name: "Lark" }));
    expect(toWs).toHaveBeenCalledOnce();
    expect(within(nav).queryByRole("button", { name: "Board" })).toBeNull();
    expect(within(nav).getByText("Board").getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("heading", { level: 1, name: "Board" })).toBeTruthy();
  });

  // 1.174.0 E3: a page below the last crumb (Terminals › Copies) — that crumb
  // leads back, with its ›, and nothing is marked the current page.
  it("links a parent last crumb", async () => {
    const back = vi.fn();
    const r = renderUi(
      <ScreenHeader crumbs={[{ label: "Lark" }, { label: "Terminals", onClick: back, parent: true }]} title="Copies" />,
    );
    const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
    await r.user.click(within(nav).getByRole("button", { name: "Terminals" }));
    expect(back).toHaveBeenCalledOnce();
    expect(nav.querySelector("[aria-current]")).toBeNull();
    expect(nav.querySelectorAll(".ux-crumb svg, .ux-crumb [data-icon]").length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { level: 1, name: "Copies" })).toBeTruthy();
  });
});

describe("Properties", () => {
  it("pairs each label with its value", () => {
    renderUi(<Properties items={[{ label: "Builder", value: "Claude" }, { icon: "blockedBy", label: "Blocked by", value: "#41" }]} />);
    const terms = screen.getAllByRole("term").map((t) => t.textContent);
    const defs = screen.getAllByRole("definition").map((d) => d.textContent);
    expect(terms).toEqual(["Builder", "Blocked by"]);
    expect(defs).toEqual(["Claude", "#41"]);
  });
});

describe("Callout", () => {
  it("announces a warning and draws the now state as a dot", () => {
    const r = renderUi(
      <div>
        <Callout kind="warn" title="Checks failed" text="2 of 14 tests failed." />
        <Callout kind="now" state="running" live title="Claude is building" />
      </div>,
    );
    expect(screen.getByRole("alert").textContent).toContain("Checks failed");
    const dot = r.container.querySelector(".ux-callout--now .ux-state-dot");
    expect(dot?.className).toBe("ux-state-dot ux-state-dot--running ux-state-dot--live");
  });
});

describe("Timeline", () => {
  it("lists events in order and runs a link", async () => {
    const open = vi.fn();
    const r = renderUi(
      <Timeline
        events={[
          { id: "a", state: "done", text: "Planned with Claude", when: "09:20" },
          { id: "b", state: "running", live: true, text: "Claude is fixing the tests", when: "now", link: { label: "Open session", onClick: open } },
        ]}
      />,
    );
    const items = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(items[0]).toContain("Planned with Claude");
    expect(items[1]).toContain("Claude is fixing the tests");
    await r.user.click(screen.getByRole("button", { name: "Open session" }));
    expect(open).toHaveBeenCalledOnce();
  });
});

describe("Popover", () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    return (
      <Popover
        label="Workspaces"
        open={open}
        onClose={() => setOpen(false)}
        trigger={<button type="button" onClick={() => setOpen((o) => !o)}>Lark</button>}
      >
        <p>atelier</p>
        <button type="button">Open atelier</button>
      </Popover>
    );
  }
  it("opens under its trigger and closes on Escape", async () => {
    const r = renderUi(<Harness />);
    await r.user.click(screen.getByRole("button", { name: "Lark" }));
    expect(screen.getByRole("dialog", { name: "Workspaces" })).toBeTruthy();
    await r.user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Workspaces" })).toBeNull();
  });
  // On a Mac a button pressed with the mouse takes no focus.
  it("closes on Escape with the focus on nothing, but not where its workspace isn't shown", async () => {
    const r = renderUi(<div data-testid="host"><Harness /></div>);
    await r.user.click(screen.getByRole("button", { name: "Lark" }));
    act(() => (document.activeElement as HTMLElement).blur());
    expect(document.activeElement).toBe(document.body);
    screen.getByTestId("host").style.visibility = "hidden";
    await r.user.keyboard("{Escape}");
    screen.getByTestId("host").style.visibility = "";
    expect(screen.getByRole("dialog", { name: "Workspaces" })).toBeTruthy();
    await r.user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Workspaces" })).toBeNull();
  });
  it("closes when Tab leaves it, not while Tab moves in it", async () => {
    const r = renderUi(<><Harness /><button type="button">After</button></>);
    const lark = screen.getByRole("button", { name: "Lark" });
    await r.user.click(lark);
    await r.user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open atelier" }));
    await r.user.tab({ shift: true });
    expect(document.activeElement).toBe(lark);
    await act(async () => { await new Promise((done) => setTimeout(done, 5)); });
    expect(screen.getByRole("dialog", { name: "Workspaces" })).toBeTruthy();
    await r.user.tab();
    await r.user.tab();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Workspaces" })).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "After" }));
  });
});

describe("ListView", () => {
  type Row = { id: string; title: string; status: string };
  const rows: Row[] = [
    { id: "1", title: "Fix login redirect", status: "Ready to ship" },
    { id: "2", title: "Rate-limit search", status: "Checks failed" },
  ];
  function Harness() {
    const [sort, setSort] = useState<ListSort>({ key: "title", dir: "asc" });
    const [sel, setSel] = useState<Set<string>>(new Set());
    const sorted = [...rows].sort((a, b) =>
      sort.dir === "asc" ? a.title.localeCompare(b.title) : b.title.localeCompare(a.title),
    );
    return (
      <ListView<Row>
        label="Cards"
        columns={[
          { key: "title", label: "Title", primary: true, sortable: true, cell: (r) => r.title },
          { key: "status", label: "Status", cell: (r) => r.status },
        ]}
        groups={[{ key: "needs", label: "Needs you", rows: sorted }]}
        sort={sort}
        onSort={setSort}
        selected={sel}
        onSelect={(id, on) => setSel((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; })}
      />
    );
  }
  it("sorts, groups with a count and selects", async () => {
    const r = renderUi(<Harness />);
    const table = screen.getByRole("table", { name: "Cards" });
    expect(within(table).getByText("Needs you · 2")).toBeTruthy();
    const titles = () => Array.from(table.querySelectorAll(".ux-list-td--primary")).map((c) => c.textContent);
    expect(titles()).toEqual(["Fix login redirect", "Rate-limit search"]);
    await r.user.click(within(table).getByRole("button", { name: "Title" }));
    expect(titles()).toEqual(["Rate-limit search", "Fix login redirect"]);
    const boxes = within(table).getAllByRole("checkbox", { name: "Select row" });
    await r.user.click(boxes[0]);
    expect(table.querySelectorAll(".ux-list-row--selected")).toHaveLength(1);
  });
});

// 1.181.0 (Compare item 2): a disabled button's reason is placed from the
// button's place in the window when it is shown, so it stays inside it.
describe("CBtn reason placement", () => {
  const rect = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
  const withWindow = (w: number, h: number, run: () => void) => {
    const iw = window.innerWidth;
    const ih = window.innerHeight;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: h });
    try {
      run();
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: iw });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: ih });
    }
  };
  const wrapOf = (c: HTMLElement) => c.querySelector(".cbtn-wrap") as HTMLElement;
  const v = (el: HTMLElement, name: string) => el.style.getPropertyValue(name);

  it("opens above and from the right edge for a button at the window's bottom right", () => {
    const r = renderUi(
      <CBtn disabled reason="Claude is working.">
        Send
      </CBtn>,
    );
    const wrap = wrapOf(r.container);
    wrap.getBoundingClientRect = () => rect(900, 730, 100, 26);
    withWindow(1024, 768, () => fireEvent.mouseEnter(wrap));
    expect(wrap.hasAttribute("data-reason-placed")).toBe(true);
    expect(wrap.hasAttribute("data-reason-up")).toBe(true);
    expect(v(wrap, "--reason-bottom")).toBe("30px");
    expect(v(wrap, "--reason-top")).toBe("auto");
    expect(v(wrap, "--reason-right")).toBe("0px");
    expect(v(wrap, "--reason-left")).toBe("auto");
    expect(v(wrap, "--reason-max-w")).toBe("260px");
  });

  it("opens below from the left edge, never past the window, never wider than it", () => {
    const r = renderUi(
      <CBtn disabled reason="Nothing to pass yet.">
        Put
      </CBtn>,
    );
    const wrap = wrapOf(r.container);
    wrap.getBoundingClientRect = () => rect(2, 10, 60, 26);
    withWindow(200, 600, () => fireEvent.mouseEnter(wrap));
    expect(wrap.hasAttribute("data-reason-up")).toBe(false);
    expect(v(wrap, "--reason-top")).toBe("30px");
    expect(v(wrap, "--reason-left")).toBe("6px");
    expect(v(wrap, "--reason-right")).toBe("auto");
    expect(v(wrap, "--reason-max-w")).toBe("184px");
  });

  it("pulls the right edge in when the button leaves the window, and places on keyboard focus too", () => {
    const r = renderUi(
      <CBtn disabled reason="Claude is working.">
        Send
      </CBtn>,
    );
    const wrap = wrapOf(r.container);
    wrap.getBoundingClientRect = () => rect(700, 100, 120, 26);
    withWindow(800, 600, () => fireEvent.focus(r.container.querySelector(".cbtn-reason") as HTMLElement));
    expect(v(wrap, "--reason-right")).toBe("28px");
    expect(v(wrap, "--reason-max-w")).toBe("260px");
    expect(v(wrap, "--reason-top")).toBe("30px");
  });

  it("opens to the button's left in the composer's column, growing up near the bottom", () => {
    const r = renderUi(
      <div className="ux-relay-buttons">
        <CBtn disabled reason="Claude is working.">
          Send
        </CBtn>
      </div>,
    );
    const wrap = wrapOf(r.container);
    wrap.getBoundingClientRect = () => rect(150, 700, 100, 26);
    withWindow(1024, 768, () => fireEvent.mouseEnter(wrap));
    expect(v(wrap, "--reason-right")).toBe("104px");
    expect(v(wrap, "--reason-left")).toBe("auto");
    expect(v(wrap, "--reason-bottom")).toBe("0px");
    expect(v(wrap, "--reason-top")).toBe("auto");
    expect(v(wrap, "--reason-max-w")).toBe("138px");
  });
});
