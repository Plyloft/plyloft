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
    const host = { el, term, fit, renders: 0, observed: 0 };
    term.onRender(() => (host.renders += 1));
    new ResizeObserver(() => (host.observed += 1)).observe(el.firstElementChild);
    return host;
  });
  const [a, b] = hosts;
  b.el.classList.add("hidden");
  await wait(300);
  hosts.forEach((h) => h.fit.fit());
  await wait(100);

  /** Both terminals print one line a frame for `frames` frames. */
  const run = async (frames) => {
    const from = hosts.map((h) => h.renders);
    const started = performance.now();
    for (let i = 0; i < frames; i++) {
      hosts.forEach((h) => h.term.write(`\x1b[3${i % 8}mline ${i} the quick brown fox\x1b[0m\r\n`));
      await frame();
    }
    await wait(50);
    return { frames, ms: Math.round(performance.now() - started), shown: a.renders - from[0], hidden: b.renders - from[1] };
  };
  const rounds = [];
  for (let i = 0; i < 3; i++) rounds.push(await run(120));

  // The first frame after a switch: what the terminal's rows say when the
  // frame that shows it is painted (0: that very frame), printed while hidden.
  const switches = [];
  const sizes = [];
  for (let i = 0; i < 5; i++) {
    const [out, into] = i % 2 ? [b, a] : [a, b];
    const mark = `MARK-${i}`;
    await new Promise((r) => into.term.write(`${mark}\r\n`, r));
    await wait(100);
    const dims = [into.term.cols, into.term.rows, into.el.offsetWidth, into.el.offsetHeight, into.observed];
    await frame();
    out.el.classList.add("hidden");
    into.el.classList.remove("hidden");
    if (window.drawNow) window.drawNow(into.term);
    let late = 0;
    // After this frame's paint: a task queued from its rAF.
    const painted = () => new Promise((r) => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }));
    const now = text(into.term).includes(mark);
    if (!now) for (late = 1; late < 60; late++) { await painted(); if (text(into.term).includes(mark)) break; }
    switches.push(late);
    into.fit.fit();
    await wait(50);
    sizes.push(JSON.stringify(dims) === JSON.stringify([into.term.cols, into.term.rows, into.el.offsetWidth, into.el.offsetHeight, into.observed]));
  }

  // A pane that changes size at every task: how many times the size observer
  // answers per frame (at most once: nothing to coalesce).
  const pane = a.el.firstElementChild;
  const seen = a.observed;
  let frames = 0, steps = 0, on = true;
  const count = () => { frames += 1; if (on) requestAnimationFrame(count); };
  requestAnimationFrame(count);
  const end = performance.now() + 1000;
  while (performance.now() < end) { steps += 1; pane.style.marginRight = `${steps % 97}px`; await wait(1); }
  on = false;

  post({ name: "hiddenDraw", rounds, staleFramesOnSwitch: switches, sameSizeAfterSwitch: sizes.every(Boolean), sizeObserver: { steps, frames, calls: a.observed - seen } });
}
main().catch((e) => post({ name: "hiddenDraw", error: String(e && e.stack || e) }));
