// Card 6.4: nothing of today's Settings is lost when the Wall is on. Every row
// and page of the index has a place, every link lands, and a search by an old
// name says where the row went.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { SETTINGS_INDEX } from "./settingsIndex.ts";
import { ALL_ENTRIES } from "./settingsNav.ts";
import { rowToken } from "./settingsSearch.ts";
import {
  REMEMBERED,
  WALL_MOVES,
  WALL_NAV,
  WALL_PAGES,
  WALL_SUBS,
  searchWall,
  wallLink,
  wallMoveOf,
  wallParent,
  wallPath,
  wallPlaced,
  wallReopen,
  wallWords,
} from "./wallSettings.ts";
import { checkingHint, lookAgainHint, probeFailedError } from "./diagnostics.ts";
import { setPlaceWords } from "./platform.ts";
import { closeQuestion } from "./tileClose.ts";

test("every row and page of today's Settings has a place, and no place is for a row that is gone", () => {
  const lost = SETTINGS_INDEX.filter((e) => !wallPlaced(e)).map((e) => `${e.page} › ${rowToken(e)}`);
  assert.deepEqual(lost, []);
  const rows = new Set(SETTINGS_INDEX.filter((e) => e.kind === "setting").map((e) => `${e.page} › ${rowToken(e)}`));
  assert.deepEqual(Object.keys(WALL_MOVES).filter((k) => !rows.has(k)), []);
});

test("a sub-page is on its parent's page, and the way up ends at the page", () => {
  for (const [id, sub] of Object.entries(WALL_SUBS)) {
    if (sub.parent) assert.equal(WALL_SUBS[sub.parent].page, sub.page, id);
  }
  assert.deepEqual(wallParent({ page: "project", sub: "version-files" }), { page: "project", sub: "releases" });
  assert.deepEqual(wallParent({ page: "project", sub: "releases" }), { page: "project" });
  assert.equal(wallParent({ page: "ai" }), null);
  assert.deepEqual(wallPath({ page: "project", sub: "checklist" }, "Notes app"), ["Notes app", "Project settings", "Review", "Checklist classes"]);
  assert.deepEqual(wallPath({ page: "ai" }), ["Settings", "AI"]);
});

test("every row lands by a link with its old words", () => {
  for (const e of SETTINGS_INDEX) {
    if (e.kind === "setting") assert.deepEqual(wallLink(e.page, rowToken(e)), wallMoveOf(e), `${e.page} › ${rowToken(e)}`);
    else assert.ok(wallLink(e.page), e.page);
  }
});

test("the links the app opens land where their row is", () => {
  const at = (id: string, row?: string) => {
    const m = wallLink(id, row);
    return m && "here" in m ? [m.here.page, m.here.sub ?? null, m.here.row ?? null] : m;
  };
  assert.deepEqual(at("claude-codex", "Work"), ["ai", null, "Work"], "an account's own row");
  assert.deepEqual(at("editor-terminals", "Program folders"), ["advanced", "terminal", "Program folders"]);
  assert.deepEqual(at("terminals-shell"), ["advanced", "terminal", null]);
  assert.deepEqual(at("shell"), ["advanced", "terminal", "Tile shell"]);
  assert.deepEqual(at("board"), ["project", "sharing", null]);
  assert.deepEqual(at("board-repo"), ["project", "sharing", null]);
  assert.deepEqual(at("general"), ["project", null, null]);
  assert.deepEqual(at("shipping", "Delete card branches when their trash expires"), ["project", "copies", "Delete card branches when their trash expires"]);
  assert.deepEqual(at("build-release", "Integration branch"), ["project", null, "Cards go to"], "a name from before 1.174");
  assert.deepEqual(at("setup", "GitHub accounts"), ["account", null, "GitHub accounts"]);
  assert.deepEqual(at("setup", "Work with a team"), ["team", null, null]);
  assert.deepEqual(at("diagnostics"), ["advanced", "broken", null]);
  assert.deepEqual(at("licence"), ["account", null, null]);
  assert.equal((wallLink("worktrees") as { opens?: string }).opens, "copies");
  assert.equal(wallLink("no-such-page"), null);
});

test("the page remembered is one that Settings has with the Wall off too", () => {
  for (const page of WALL_NAV) {
    assert.ok(ALL_ENTRIES.some((e) => e.id === REMEMBERED[page]), page);
    assert.equal(wallReopen(REMEMBERED[page]), page);
  }
  assert.equal(wallReopen("shipping"), "look", "a project's page is not reopened");
  assert.equal(wallReopen("nothing"), "look");
  assert.equal(wallReopen(null), "look");
});

test("a search finds a row by its new and by its old name, once", () => {
  const all = (q: string) => searchWall(q, SETTINGS_INDEX).flatMap((g) => g.results);
  const size = all("text size").filter((r) => r.label === "Text size");
  assert.equal(size.length, 1);
  assert.equal(size[0].trail, "Settings › Look and sound");
  const asks = all("session is waiting")[0];
  assert.deepEqual([asks.label, asks.was], ["When a chat answers or asks", "Tell me when a session is waiting for me"]);
  assert.equal(all("when a chat answers")[0].was, null);
  const lines = all("line numbers")[0];
  assert.ok("gone" in lines.move);
  assert.equal(lines.trail, "Files always show their line numbers.");
  assert.equal(all("integration branch")[0].was, "Integration branch");
  assert.equal(all("checks before shipping")[0].trail, "Project settings");
});

/** The app's own source, its tests left out. */
function sources(dir: URL): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
    f.isDirectory()
      ? sources(new URL(`${f.name}/`, dir))
      : /\.(ts|tsx|rs)$/.test(f.name) && !/test/.test(f.name) && f.name !== "wallSettings.ts"
        ? [readFileSync(new URL(f.name, dir), "utf8")]
        : [],
  );
}

test("a sentence that names a page of Settings names one the Wall has", () => {
  const now = new Set([...Object.values(WALL_PAGES), ...Object.values(WALL_SUBS)].map((p) => p.label));
  const old: string[] = [];
  for (const dir of ["../", "../../src-tauri/src/"]) {
    for (const text of sources(new URL(dir, import.meta.url))) {
      const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "").replace(/\s*\n\s*/g, " ");
      for (const m of code.matchAll(/Settings › [^"`$]+/g)) {
        const said = wallWords(m[0]);
        const page = /Settings › ([^›.,;:)”]*)/.exec(said)?.[1];
        if (page && ![...now].some((label) => page.startsWith(label))) old.push(m[0]);
      }
    }
  }
  assert.deepEqual(old, []);
  assert.equal(wallWords("No page is named."), "No page is named.");
});

test("a sentence names the places as the Wall has them", () => {
  const said = (text: string) => { const now = wallWords(text); assert.equal(wallWords(now), now); return now; };
  for (const kind of ["claude", "codex"] as const) assert.match(said(closeQuestion(kind, "it").body), /pick it up again from History › Sessions\.$/);
  assert.equal(said("Its copies stay in Terminals › Copies."), "Its copies stay in the project’s Copies.");
  assert.equal(said("for 7 days. Terminals › Copies can bring it back"), "for 7 days. The project’s Copies can bring it back");
  assert.equal(said("Close it, then choose New → Resume… to reopen it"), "Close it, then go to History › Sessions to reopen it");
  setPlaceWords(wallWords);
  try {
    const failed = probeFailedError("x", false, false);
    for (const text of [lookAgainHint(true, false), checkingHint(true, false), probeFailedError("x", true, false).happened, failed.todo]) assert.match(text!, /in Settings › Advanced › Terminal/);
  } finally {
    setPlaceWords(null);
  }
});
