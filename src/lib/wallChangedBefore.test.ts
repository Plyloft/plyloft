// Card 6.4: a choice made before, whose row is gone on the Wall, is still in
// force and can be put back; nothing else is listed.
import assert from "node:assert/strict";
import test from "node:test";
import { fieldById } from "./settingsFields.ts";
import { DEFAULT_SETTINGS, type Settings } from "./settingsShape.ts";
import { changedBefore } from "./wallChangedBefore.ts";

test("nothing is listed on a new computer, nor for the colour or a choice that kept its row", () => {
  assert.deepEqual(changedBefore(DEFAULT_SETTINGS), []);
  const s: Settings = {
    ...DEFAULT_SETTINGS,
    appearance: { ...DEFAULT_SETTINGS.appearance, accent: "violet" as never, theme: "dark" },
  };
  assert.deepEqual(changedBefore(s), []);
});

test("each changed choice is listed in words, and putting it back takes it off", () => {
  const s: Settings = {
    ...DEFAULT_SETTINGS,
    editor: { ...DEFAULT_SETTINGS.editor, lineNumbers: !DEFAULT_SETTINGS.editor.lineNumbers },
    terminals: { ...DEFAULT_SETTINGS.terminals, newTileKind: "codex" },
    behavior: { ...DEFAULT_SETTINGS.behavior, checkFixRoundsByItself: !DEFAULT_SETTINGS.behavior.checkFixRoundsByItself },
  };
  const list = changedBefore(s);
  assert.deepEqual(list.map((c) => c.id).sort(), ["behavior.checkFixRoundsByItself", "editor.lineNumbers", "terminals.defaultNewPaneKind"]);
  for (const c of list) assert.ok(c.label && c.now && c.now !== "undefined" && c.why, c.id);
  let back = s;
  for (const c of list) back = fieldById(c.id)!.write(back, c.original as never);
  assert.deepEqual(changedBefore(back), []);
});
