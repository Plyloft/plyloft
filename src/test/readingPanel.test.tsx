// 1.180.1 (a file beside the chat): the reading panel on the right of a
// workspace's Terminals tiles. A path a tile's link opened is shown there —
// Markdown formatted, any other text file as numbered read-only rows at the
// link's line — with Open in Code and ×; one file per workspace; the tiles
// stay mounted (hidden underneath in a narrow area); the width is clamped and
// remembered; the content follows the file on disk.
import { afterEach, describe, expect, it } from "vitest";
import { ReadingSplit } from "../components/ReadingPanel";
import { DEFAULT_SETTINGS, useSettings, type Settings } from "../store/settingsStore";
import { useUi } from "../store/uiStore";
import { act, fireEvent, renderUi, screen, tauri, waitFor, within } from "./render";

const CWD = "/w/lyra";
const MD = `${CWD}/design/lotto-3/ALLA-RIPRESA.md`;
const CODE = `${CWD}/src/pages/index.astro`;
const codeText = (tag = "line") =>
  Array.from({ length: 60 }, (_, i) => `${tag} ${i + 1}`).join("\n") + "\n";

let files: Record<string, string | Error> = {};

function setup(extra: Record<string, string | Error> = {}) {
  files = {
    [MD]: "# Alla ripresa\n\nStato **ok**.\n\n- uno\n- due\n\n<img src=\"https://x.dev/a.png\" alt=\"pic\">\n",
    [CODE]: codeText(),
    [`${CWD}/bin.dat`]: new Error("binary file"),
    [`${CWD}/big.txt`]: "a".repeat(1024 * 1024 + 1),
    [`${CWD}/gone.ts`]: new Error("stat: No such file or directory (os error 2)"),
    ...extra,
  };
  tauri().fixture("settings_set", ({ settings }: Record<string, unknown>) => settings);
  act(() => useSettings.setState({ settings: DEFAULT_SETTINGS, loaded: true }));
  return renderUi(
    <>
      <ReadingSplit workspaceId="w1" cwd={CWD}>
        <div className="tile-grid-body" data-testid="tiles-w1">
          tiles of w1
        </div>
      </ReadingSplit>
      <ReadingSplit workspaceId="w2" cwd="/w/other">
        <div className="tile-grid-body" data-testid="tiles-w2">
          tiles of w2
        </div>
      </ReadingSplit>
    </>,
    {
      fixtures: {
        fs_read_text_file: ({ path }: Record<string, unknown>) => {
          const f = files[String(path)];
          if (f === undefined) return Promise.reject("stat: No such file or directory (os error 2)");
          return f instanceof Error ? Promise.reject(f.message) : f;
        },
      },
    },
  );
}

const open = (path: string, line?: number, ws = "w1") =>
  act(() => useUi.getState().openReadingPanel(ws, path, line));
const panel = () => screen.queryByRole("complementary");
const reads = () => tauri().callsOf("fs_read_text_file").map((c) => c.args.path);

afterEach(() => {
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
});

describe("the reading panel beside the tiles", () => {
  it("shows a Markdown file formatted, its folders and name, with Open in Code and Close", async () => {
    setup();
    expect(panel()).toBeNull();
    open(MD);
    const p = await screen.findByRole("complementary", { name: "ALLA-RIPRESA.md" });
    await waitFor(() => expect(within(p).getByRole("heading", { name: "Alla ripresa" })).toBeTruthy());
    expect(within(p).getByText("ok").tagName).toBe("STRONG");
    expect(within(p).getAllByRole("listitem")).toHaveLength(2);
    // An agent wrote it: an image is its words, never fetched.
    expect(p.querySelector("img")).toBeNull();
    expect(within(p).getByText("design / lotto-3 /")).toBeTruthy();
    expect(within(p).getByRole("button", { name: "Open in Code" })).toBeTruthy();
    expect(within(p).getByRole("button", { name: "Close" })).toBeTruthy();
    // Formatted Markdown has no read-only line.
    expect(within(p).queryByText("Read only. Open in Code to edit.")).toBeNull();
    // Only workspace w1 has it.
    expect(document.querySelectorAll("[data-reading-panel]")).toHaveLength(1);
    expect(document.querySelector('[data-reading-panel="w1"]')).toBe(p);
  });

  it("shows a code file as read-only rows with the link's line marked", async () => {
    setup();
    open(CODE, 42);
    const p = await screen.findByRole("complementary", { name: "index.astro" });
    await waitFor(() => expect(within(p).getByText("line 42")).toBeTruthy());
    const marked = p.querySelectorAll(".ux-reading-row.ux-reading-row--at");
    expect(marked).toHaveLength(1);
    expect(marked[0].getAttribute("data-line")).toBe("42");
    expect(marked[0].getAttribute("aria-current")).toBe("true");
    expect(p.querySelectorAll(".ux-reading-row")).toHaveLength(60);
    expect(within(p).getByText("Read only. Open in Code to edit.")).toBeTruthy();
    // Plain DOM, never a second editor.
    expect(p.querySelector(".cm-editor, textarea, [contenteditable]")).toBeNull();
  });

  it.each([
    ["a binary file", `${CWD}/bin.dat`],
    ["a file over 1 MB", `${CWD}/big.txt`],
    ["a missing file", `${CWD}/gone.ts`],
    ["an image (not read at all)", `${CWD}/assets/logo.png`],
  ])("says it can't show %s, and keeps Open in Code", async (_what, path) => {
    setup();
    open(path, 3);
    const p = await screen.findByRole("complementary");
    await waitFor(() => expect(within(p).getByText("Plyloft can't show this file here.")).toBeTruthy());
    expect(within(p).getByRole("button", { name: "Open in Code" })).toBeTruthy();
    expect(within(p).queryByText("Read only. Open in Code to edit.")).toBeNull();
    if (path.endsWith(".png")) expect(reads()).not.toContain(path);
  });

  it("Open in Code opens the file in Code at the line, and the panel stays", async () => {
    setup();
    open(CODE, 42);
    const p = await screen.findByRole("complementary", { name: "index.astro" });
    await waitFor(() => expect(within(p).getByText("line 42")).toBeTruthy());
    const lines: unknown[] = [];
    const onGoto = (e: Event) => lines.push((e as CustomEvent).detail);
    window.addEventListener("atelier:goto-line", onGoto);
    fireEvent.click(within(p).getByRole("button", { name: "Open in Code" }));
    await waitFor(() => expect(useUi.getState().centerMode.w1).toBe("code"));
    await waitFor(() => expect(lines).toEqual([{ workspaceId: "w1", path: CODE, line: 42, col: undefined }]));
    window.removeEventListener("atelier:goto-line", onGoto);
    expect(useUi.getState().readingPanel.w1?.path).toBe(CODE);
  });

  it("closes on × and on Esc with the focus inside, and the Esc goes no further", async () => {
    setup();
    open(CODE, 2);
    let p = await screen.findByRole("complementary");
    fireEvent.click(within(p).getByRole("button", { name: "Close" }));
    expect(panel()).toBeNull();
    expect(useUi.getState().readingPanel.w1).toBeUndefined();

    open(CODE, 2);
    p = await screen.findByRole("complementary");
    const beyond: string[] = [];
    const onKey = (e: KeyboardEvent) => beyond.push(e.key);
    window.addEventListener("keydown", onKey);
    // Esc with the focus outside the panel is not the panel's.
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(panel()).not.toBeNull();
    const body = p.querySelector<HTMLElement>(".ux-reading-body")!;
    act(() => body.focus());
    fireEvent.keyDown(body, { key: "Escape" });
    expect(panel()).toBeNull();
    expect(beyond).toEqual(["Escape"]);
    window.removeEventListener("keydown", onKey);
  });

  it("a second file replaces the first: one panel, one file", async () => {
    setup();
    open(MD);
    await screen.findByRole("complementary", { name: "ALLA-RIPRESA.md" });
    open(CODE, 5);
    const p = await screen.findByRole("complementary", { name: "index.astro" });
    await waitFor(() => expect(within(p).getByText("line 5")).toBeTruthy());
    expect(screen.getAllByRole("complementary")).toHaveLength(1);
    expect(within(p).queryByRole("heading", { name: "Alla ripresa" })).toBeNull();
  });

  it("shows the new content when the file changes on disk, keeping the place", async () => {
    const t = setup();
    open(CODE, 30);
    const p = await screen.findByRole("complementary");
    await waitFor(() => expect(within(p).getByText("line 30")).toBeTruthy());
    const body = p.querySelector<HTMLElement>(".ux-reading-body")!;
    body.scrollTop = 123;
    await waitFor(() => expect(t.tauri.listeners("fs://changed")).toBeGreaterThan(0));
    files[CODE] = codeText("edited");
    // Another workspace's change, or another file, reads nothing.
    act(() => t.tauri.emit("fs://changed", { workspaceId: "w2", path: CODE, kind: "modified" }));
    act(() => t.tauri.emit("fs://changed", { workspaceId: "w1", path: `${CWD}/other.ts`, kind: "modified" }));
    expect(within(p).queryByText("edited 30")).toBeNull();
    act(() => t.tauri.emit("fs://changed", { workspaceId: "w1", path: CODE, kind: "modified" }));
    await waitFor(() => expect(within(p).getByText("edited 30")).toBeTruthy());
    expect(body.scrollTop).toBe(123);
    // Removed: it can't be shown; written again: back.
    act(() => t.tauri.emit("fs://changed", { workspaceId: "w1", path: CODE, kind: "removed" }));
    await waitFor(() => expect(within(p).getByText("Plyloft can't show this file here.")).toBeTruthy());
    act(() => t.tauri.emit("fs://changed", { workspaceId: "w1", path: CODE, kind: "created" }));
    await waitFor(() => expect(within(p).getByText("edited 30")).toBeTruthy());
  });

  it("in a narrow area takes the whole area, the tiles mounted and hidden underneath", async () => {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get() {
        return (this as HTMLElement).classList.contains("ux-reading-split") ? 700 : 0;
      },
    });
    setup();
    const tiles = screen.getByTestId("tiles-w1");
    open(CODE, 1);
    const p = await screen.findByRole("complementary");
    await waitFor(() => expect(p.classList.contains("ux-reading-panel--whole")).toBe(true));
    // The same element, still in the document: never unmounted.
    expect(screen.getByTestId("tiles-w1")).toBe(tiles);
    expect(tiles.parentElement!.classList.contains("ux-reading-split-main--under")).toBe(true);
    expect(tiles.parentElement!.getAttribute("aria-hidden")).toBe("true");
    expect(screen.queryByRole("separator", { name: "Panel width" })).toBeNull();

    fireEvent.click(within(p).getByRole("button", { name: "Close" }));
    expect(screen.getByTestId("tiles-w1")).toBe(tiles);
    expect(tiles.parentElement!.classList.contains("ux-reading-split-main--under")).toBe(false);
  });

  it("beside the tiles opens at 45%, and the width drag is clamped and remembered", async () => {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get() {
        return (this as HTMLElement).classList.contains("ux-reading-split") ? 1200 : 0;
      },
    });
    const t = setup();
    const tiles = screen.getByTestId("tiles-w1");
    open(CODE, 1);
    const p = await screen.findByRole("complementary");
    const grip = await screen.findByRole("separator", { name: "Panel width" });
    await waitFor(() => expect(grip.getAttribute("aria-valuenow")).toBe("540"));
    expect(p.style.width).toBe("540px");
    expect(screen.getByTestId("tiles-w1")).toBe(tiles);

    const saved = () =>
      t.tauri.callsOf("settings_set").map((c) => (c.args.settings as Settings).windows.readingPanelWidth);
    // Narrower than 280 is refused.
    for (let i = 0; i < 30; i += 1) {
      await act(async () => {
        fireEvent.keyDown(grip, { key: "ArrowRight" });
      });
    }
    expect(grip.getAttribute("aria-valuenow")).toBe("280");
    expect(saved()[saved().length - 1]).toBe(280);
    // Wider than the tiles' 320 px allow is refused.
    for (let i = 0; i < 60; i += 1) {
      await act(async () => {
        fireEvent.keyDown(grip, { key: "ArrowLeft" });
      });
    }
    expect(grip.getAttribute("aria-valuenow")).toBe(String(1200 - 320 - 5));
    expect(saved()[saved().length - 1]).toBe(1200 - 320 - 5);

    // By the pointer: dragged left 100 px from 280 is 380, saved on release.
    for (let i = 0; i < 40; i += 1) {
      await act(async () => {
        fireEvent.keyDown(grip, { key: "ArrowRight" });
      });
    }
    fireEvent.pointerDown(grip, { clientX: 500, pointerId: 1 });
    fireEvent.pointerMove(grip, { clientX: 400, pointerId: 1 });
    await act(async () => {
      fireEvent.pointerUp(grip, { clientX: 400, pointerId: 1 });
    });
    expect(saved()[saved().length - 1]).toBe(380);
  });

  it("is per workspace, and kept while its host is hidden", async () => {
    setup();
    open(CODE, 3, "w1");
    open(MD, undefined, "w2");
    await waitFor(() => expect(document.querySelectorAll("[data-reading-panel]")).toHaveLength(2));
    expect(document.querySelector('[data-reading-panel="w1"]')!.getAttribute("aria-label")).toBe("index.astro");
    expect(document.querySelector('[data-reading-panel="w2"]')!.getAttribute("aria-label")).toBe("ALLA-RIPRESA.md");
    act(() => useUi.getState().closeReadingPanel("w2"));
    expect(document.querySelector('[data-reading-panel="w2"]')).toBeNull();
    expect(useUi.getState().readingPanel.w1).toMatchObject({ path: CODE, line: 3 });
    // A mode switch doesn't touch it: it lives in the session's UI store.
    act(() => useUi.getState().setCenterMode("w1", "code"));
    expect(useUi.getState().readingPanel.w1).toMatchObject({ path: CODE, line: 3 });
  });
});
