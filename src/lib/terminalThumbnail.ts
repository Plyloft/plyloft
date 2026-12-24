import { Channel, invoke } from "@tauri-apps/api/core";
import { isWindows } from "./platform";
import { pushToast } from "../store/toastStore";
import { insideFileZone } from "./dropGuard";

type Bounds = [number, number, number, number];
type Receiver = {
  identity: () => string | null;
  hint: (visible: boolean) => void;
  accept: (file: File, current: () => boolean) => Promise<void>;
};

function bounds(node: HTMLElement): Bounds | null {
  if (!node.isConnected || getComputedStyle(node).visibility !== "visible") return null;
  const { left, top, right, bottom } = node.getBoundingClientRect();
  const x = Math.max(0, left / innerWidth), y = Math.max(0, top / innerHeight);
  const r = Math.min(1, right / innerWidth), b = Math.min(1, bottom / innerHeight);
  return x < r && y < b ? [x, y, r, b] : null;
}

function refused() {
  pushToast({
    kind: "warn", title: "Screenshot not added",
    body: "Check the terminal and drag the saved screenshot from Finder.",
  });
}

// Binary channel from one Mac view. Hover / leave never carry image data.
// Even if the native frame is a layout behind, accept only the topmost
// terminal at release and the same conversation after the async file save.
export function thumbnailReceiver(node: HTMLElement, receiver: Receiver, live: () => boolean) {
  let hover: string | null = null;
  return (frame: ArrayBuffer) => {
    if (!live() || frame.byteLength < 17) return;
    const view = new DataView(frame);
    const kind = view.getUint8(0);
    const x = view.getFloat64(1, true) * innerWidth, y = view.getFloat64(9, true) * innerHeight;
    const current = () => {
      if (!live() || !node.isConnected || !(x >= 0 && x < innerWidth && y >= 0 && y < innerHeight)) return false;
      const at = document.elementFromPoint(x, y);
      return at?.closest("[data-drop-zone]") === node && insideFileZone(at)
        && !at.closest("input,textarea,button,[contenteditable=true]");
    };
    if (kind === 1) {
      if (hover === null && current()) hover = receiver.identity();
      receiver.hint(!!hover && current());
      return;
    }
    const original = hover;
    hover = null;
    receiver.hint(false);
    if (kind === 2) return;
    const valid = () => !!original && current() && receiver.identity() === original;
    if (kind !== 3 || !valid() || frame.byteLength <= 17 || frame.byteLength > 17 + 8 * 1024 * 1024) {
      refused();
      return;
    }
    const file = new File([new Uint8Array(frame, 17)], "Screenshot.png", { type: "image/png" });
    void receiver.accept(file, valid).catch(refused);
  };
}

let nextKey = 0;
export function watchTerminalThumbnail(node: HTMLElement, receiver: Receiver) {
  if (isWindows() || !("__TAURI_INTERNALS__" in window) || typeof IntersectionObserver === "undefined") return;
  const key = ++nextKey;
  let previous = "";
  let revision = 0;
  let raf = 0;
  let flush = Promise.resolve();
  function update(rect: Bounds | null) {
    const next = rect?.join(",") ?? "";
    if (previous === next) return;
    previous = next;
    const generation = ++revision;
    receiver.hint(false);
    flush = flush.then(async () => {
      if (revision !== generation) return;
      const events = new Channel<ArrayBuffer>(thumbnailReceiver(node, receiver, () => revision === generation));
      await invoke("terminal_thumbnail_zone", { key, rect, events });
    }).catch(() => {
      // Unsupported host or a closing window. HTML drop is still available.
      if (generation === revision) previous = "";
    });
  }
  function measure() {
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; update(bounds(node)); });
  }
  const size = new ResizeObserver(measure);
  const visible = new IntersectionObserver(measure);
  // A grid reorder can move a pane without changing its size. Watch only
  // the containing layout, never terminal text, cursor or screen updates.
  const layout = new MutationObserver(measure);
  for (let ancestor = node.parentElement; ancestor; ancestor = ancestor.parentElement) {
    layout.observe(ancestor, { childList: true, attributeFilter: ["style", "class", "hidden"] });
  }
  function scroll(e: Event) {
    if (e.target instanceof Element && e.target.contains(node)) measure();
  }
  size.observe(node);
  visible.observe(node);
  window.addEventListener("scroll", scroll, true);
  window.addEventListener("resize", measure);
  measure();
  return () => {
    size.disconnect();
    visible.disconnect();
    layout.disconnect();
    window.removeEventListener("scroll", scroll, true);
    window.removeEventListener("resize", measure);
    cancelAnimationFrame(raf);
    update(null);
  };
}
