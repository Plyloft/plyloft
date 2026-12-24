import { afterEach, describe, expect, it, vi } from "vitest";
import { acceptsAttr, TERMINAL_DROP_KINDS } from "../lib/dropGuard";
import { thumbnailReceiver } from "../lib/terminalThumbnail";

function packet(kind: number, x = 0.3, y = 0.7, length = kind === 3 ? 5 : 0) {
  const frame = new ArrayBuffer(17 + length);
  const view = new DataView(frame);
  view.setUint8(0, kind);
  view.setFloat64(1, x, true);
  view.setFloat64(9, y, true);
  return frame;
}
function setup() {
  const pane = document.createElement("section");
  pane.dataset.dropZone = "terminal";
  pane.dataset.dropAccepts = acceptsAttr(TERMINAL_DROP_KINDS);
  document.body.appendChild(pane);
  const target = { node: pane, id: "ws:A:pty:1", live: true };
  const at = vi.fn(() => target.node);
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: at });
  const accept = vi.fn(async (_file: File, _valid: () => boolean) => {});
  const hint = vi.fn();
  const receive = thumbnailReceiver(pane, { identity: () => target.id, accept, hint }, () => target.live);
  return { pane, target, receive, accept, hint, at };
}
afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(document, "elementFromPoint");
});

describe("Mac thumbnail receiver", () => {
  it("uses the topmost terminal and passes only the payload once", () => {
    const { receive, accept, at } = setup();
    receive(packet(1));
    receive(packet(3));
    receive(packet(3));
    expect(at).toHaveBeenCalledWith(innerWidth * 0.3, innerHeight * 0.7);
    expect(accept).toHaveBeenCalledTimes(1);
    expect(accept.mock.calls[0][0]).toMatchObject({ name: "Screenshot.png", type: "image/png", size: 5 });
  });

  it.each(["leave", "invalid", "no hover", "empty", "large", "nan", "outside"])("no write after %s", (source) => {
    const { receive, accept } = setup();
    if (source !== "no hover") receive(packet(1));
    if (source === "leave") receive(packet(2));
    if (source === "invalid") receive(packet(4));
    receive(packet(3, source === "nan" ? NaN : source === "outside" ? 1 : 0.6, 0.2,
      source === "empty" ? 0 : source === "large" ? 8 * 1024 * 1024 + 1 : 2));
    expect(accept).not.toHaveBeenCalled();
  });

  for (const change of ["reordered", "covered", "unmounted", "session changed", "old channel"]) {
    function mutate({ target, pane }: ReturnType<typeof setup>) {
      if (change === "reordered") target.node = document.createElement("div");
      if (change === "covered") target.node = pane.appendChild(document.createElement("input"));
      if (change === "unmounted") pane.remove();
      if (change === "session changed") target.id = "ws:A:pty:2";
      if (change === "old channel") target.live = false;
    }
    it("refuses on release if " + change, () => {
      const t = setup();
      t.receive(packet(1));
      mutate(t);
      t.receive(packet(3));
      expect(t.accept).not.toHaveBeenCalled();
    });
    it("refuses after saving if " + change, () => {
      const t = setup();
      t.receive(packet(1));
      t.receive(packet(3));
      const valid = t.accept.mock.calls[0][1];
      expect(valid()).toBe(true);
      mutate(t);
      expect(valid()).toBe(false);
    });
  }
});
