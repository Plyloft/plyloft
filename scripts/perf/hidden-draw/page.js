const post = (m) => window.webkit.messageHandlers.perf.postMessage(JSON.stringify(m));
const frame = () => new Promise((r) => requestAnimationFrame(r));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (term) => [...term.element.querySelectorAll(".xterm-rows > div")].map((d) => d.textContent).join("\n");

async function main() {
  const hosts = ["a", "b"].map((id) => {
    const el = document.getElementById(id);
    const term = new Terminal({ cols: 80, rows: 24, scrollback: 10000, allowProposedApi: true });
    const fit = new FitAddon.FitAddon();
    term.loadAddon(fit);
    term.open(el.firstElementChild);
    window.HiddenDraw?.holdHiddenDraws(term);
    const host = { el, term, fit, rows: 0, observed: 0 };
    // Every row the renderer draws, whoever asked: `onRender` says nothing of
    // the selection's repaints, which draw all the rows at each scroll.
    const renderer = term._core._renderService._renderer.value;
    const draw = renderer.renderRows;
    renderer.renderRows = function (start, end) {
      host.rows += end - start + 1;
      return draw.call(this, start, end);
    };
    new ResizeObserver(() => (host.observed += 1)).observe(el.firstElementChild);
    return host;
  });
  const [a, b] = hosts;
  b.el.classList.add("hidden");
  await wait(300);
  hosts.forEach((h) => h.fit.fit());
  await wait(100);

  /** Lines that scroll (a build), or a screen redrawn in place (an AI's). */
  const prints = {
    scrolling: (i) => `\x1b[3${i % 8}mline ${i} the quick brown fox\x1b[0m\r\n`,
    inPlace: (i) => `\x1b[H${Array.from({ length: 12 }, (_, r) => `row ${r} step ${i}\x1b[K`).join("\r\n")}`,
  };
  /** Both terminals print once a frame for `frames` frames: rows drawn. */
  const run = async (kind, frames) => {
    const from = hosts.map((h) => h.rows);
    for (let i = 0; i < frames; i++) {
      hosts.forEach((h) => h.term.write(prints[kind](i)));
      await frame();
    }
    await wait(50);
    return { shown: a.rows - from[0], hidden: b.rows - from[1] };
  };
  const rowsDrawn = { frames: 120, scrolling: [], inPlace: [] };
  for (const kind of ["scrolling", "inPlace"]) for (let i = 0; i < 3; i++) rowsDrawn[kind].push(await run(kind, 120));

  // The switch: frames painted before the terminal shows what was printed
  // while it was hidden (0: the very frame that shows it).
  const staleFrames = { scrolling: [], inPlace: [] };
  const sizes = [];
  for (let i = 0; i < 12; i++) {
    const kind = i % 4 < 2 ? "scrolling" : "inPlace";
    const [out, into] = i % 2 ? [b, a] : [a, b];
    const mark = `MARK-${i}`;
    await new Promise((r) => into.term.write(prints[kind](i) + mark + (kind === "scrolling" ? "\r\n" : ""), r));
    await wait(100);
    const dims = () => JSON.stringify([into.term.cols, into.term.rows, into.el.offsetWidth, into.el.offsetHeight, into.observed]);
    const before = dims();
    await frame();
    out.el.classList.add("hidden");
    into.el.classList.remove("hidden");
    window.HiddenDraw?.drawShown(into.term);
    const painted = () => new Promise((r) => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }));
    let late = 0;
    while (late < 60 && !text(into.term).includes(mark)) { late += 1; await painted(); }
    staleFrames[kind].push(late);
    into.fit.fit();
    await wait(50);
    sizes.push(before === dims());
  }

  // The renderer WebGL's dispose leaves behind, made while the Terminals are
  // `display: none` (another workspace opened on its Board): how wide a row
  // is when they come back, against one drawn in view.
  const rowWidth = (term) => {
    const range = document.createRange();
    range.selectNodeContents([...term.element.querySelectorAll(".xterm-rows > div")].find((d) => d.textContent.includes("WIDE")));
    return Math.round(range.getBoundingClientRect().width);
  };
  const [shown, away] = a.el.classList.contains("hidden") ? [b, a] : [a, b];
  await new Promise((r) => shown.term.write("\x1b[H\x1b[2JWIDE ".padEnd(60, "x"), r));
  await wait(100);
  const stage = document.querySelector(".stage");
  const letters = { inView: rowWidth(shown.term) };
  shown.el.classList.add("hidden");
  away.el.classList.remove("hidden");
  stage.style.display = "none";
  shown.term._core._renderService.setRenderer(shown.term._core._createRenderer());
  await wait(200);
  stage.style.display = "";
  away.el.classList.add("hidden");
  shown.el.classList.remove("hidden");
  window.HiddenDraw?.drawShown(shown.term);
  letters.back = rowWidth(shown.term);

  // A pane that changes size at every task: how many times the size observer
  // answers per frame (at most once: nothing to coalesce).
  const pane = shown.el.firstElementChild;
  const seen = shown.observed;
  let frames = 0, steps = 0, on = true;
  const count = () => { frames += 1; if (on) requestAnimationFrame(count); };
  requestAnimationFrame(count);
  const end = performance.now() + 1000;
  while (performance.now() < end) { steps += 1; pane.style.marginRight = `${steps % 97}px`; await wait(1); }
  on = false;

  post({ name: "hiddenDraw", rowsDrawn, staleFrames, sameSizeAfterSwitch: sizes.every(Boolean), rowWidth: letters, sizeObserver: { steps, frames, calls: shown.observed - seen } });
}
main().catch((e) => post({ name: "hiddenDraw", error: String(e && e.stack || e) }));
