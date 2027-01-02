// A page of the Map that is put away is out of sight, whatever else sets its
// display: jsdom reads no style sheet, so the sheets are read here.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";

const sheets = readdirSync("src", { recursive: true }).map(String).filter((f) => f.endsWith(".css"));
const rules = sheets.flatMap((f) =>
  [...readFileSync(`src/${f}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selectors, body]) => {
    const display = /(?:^|[;\s])display:\s*([^;]+)/.exec(body)?.[1].trim();
    return display ? selectors.split(",").map((s) => ({ selector: s.trim(), display })) : [];
  }));
const weight = (selector: string) => (selector.match(/\.[\w-]|\[|(?<!:):(?!:|not\(|is\(|has\()/g) ?? []).length;

const PAGES = {
  Map: "wall-map",
  Details: "wall-map-page wall-team",
  Copies: "wall-map-page wall-sheet wall-copies",
  Messages: "wall-map-page wall-sheet wall-map-messages ux-connect-inspector",
  "What changed": "wall-map-page wall-map-changes",
};

describe("the Map's pages", () => {
  it.each(Object.entries(PAGES))("%s is out of sight when hidden", (_, look) => {
    const place = document.createElement("div");
    place.className = "wall-map-place";
    place.innerHTML = `<div hidden class="${look}"></div>`;
    const page = place.firstElementChild!;
    const hits = rules.filter((r) => { try { return page.matches(r.selector); } catch { return false; } });
    const hides = Math.max(...hits.filter((r) => r.display === "none").map((r) => weight(r.selector)));
    // Heavier, not only later: the sheets' order in the app isn't this one's.
    expect(hits.filter((r) => r.display !== "none" && weight(r.selector) >= hides).map((r) => r.selector)).toEqual([]);
  });
  it("names the pages as they are drawn", () => {
    const drawn = readFileSync("src/components/wallPage/TeamMapPage.tsx", "utf8");
    for (const look of Object.values(PAGES).slice(1)) expect(drawn).toContain(`"${look}"`);
  });
});
