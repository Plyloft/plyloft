// For each text size and box width: the grid while the DOM renderer draws,
// by the fit addon and by the app's `gpuGrid`, against the one once WebGL is
// loaded. A difference is a size a program hears for a moment.
const frame = () => new Promise((r) => requestAnimationFrame(r));
async function main() {
  const box = document.getElementById("box");
  const screen = devicePixelRatio;
  const out = {};
  for (const dpr of [1, 1.5, 2]) {
    // What xterm asks the window for: the formula at other densities too.
    Object.defineProperty(window, "devicePixelRatio", { value: dpr, configurable: true });
    const all = { boxes: 0, addonDiffers: 0, gpuGridDiffers: 0 };
    const cells = {};
    for (const fontSize of [10, 11, 12, 13, 14, 16, 18]) {
      const term = new Terminal({ fontSize, fontFamily: "Menlo, monospace", allowProposedApi: true });
      const fit = new FitAddon.FitAddon();
      term.loadAddon(fit);
      term.open(box);
      await frame();
      const widths = Array.from({ length: 60 }, (_, i) => 260 + i * 17);
      const same = (a, b) => a.cols === b.cols && a.rows === b.rows;
      const at = (grid) => widths.map((w) => ((box.style.width = `${w}px`), (box.style.height = `${w}px`), grid()));
      const cell = () => term._core._renderService.dimensions.css.cell.width;
      const addon = at(() => fit.proposeDimensions());
      const ours = at(() => window.GpuGrid.gridFor(term, fit, true));
      const dom = cell();
      term.loadAddon(new WebglAddon.WebglAddon());
      await frame();
      const final = at(() => fit.proposeDimensions());
      cells[fontSize] = [dom, cell()].map((x) => Math.round(x * 1000) / 1000);
      all.boxes += widths.length;
      all.addonDiffers += final.filter((g, i) => !same(g, addon[i])).length;
      all.gpuGridDiffers += final.filter((g, i) => !same(g, ours[i])).length;
      term.dispose();
    }
    out[dpr] = { ...all, cellsDomWebgl: cells };
  }
  window.webkit.messageHandlers.perf.postMessage(JSON.stringify({ name: "rendererGrid", screen, byDensity: out }));
}
main().catch((e) => window.webkit.messageHandlers.perf.postMessage(JSON.stringify({ name: "rendererGrid", error: String(e) })));
