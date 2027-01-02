// QoL 1.168 S1-1 + E4: ⌘W never closes a hidden editor tab; ⌘S and ⌘⌥S
// save only in Code.
import assert from "node:assert/strict";
import { closeTabAction, saveKeyAction } from "./editorKeys.ts";

const place = { settingsOpen: false, modalOpen: false };
const w = (mode: string, extra: Partial<Parameters<typeof closeTabAction>[0]> = {}) =>
  closeTabAction({ ...place, mode, expandedTile: false, activeFile: true, ...extra });

assert.equal(w("code"), "closeFile");
assert.equal(w("code", { activeFile: false }), "nothing");
// From the Board, the Inbox or Terminals the hidden editor tab is left alone.
assert.equal(w("board"), "nothing");
assert.equal(w("inbox"), "nothing");
assert.equal(w("terminals"), "nothing");
assert.equal(w("terminals", { expandedTile: true }), "collapseTile");
assert.equal(w("wall"), "nothing");
assert.equal(w("wall", { wallChat: true }), "backToWall");
assert.equal(w("wall", { wallChat: true, modalOpen: true }), "nothing");
assert.equal(w("board", { wallChat: true }), "nothing");
// Beside a chat of the Wall the key acts on what the keyboard is in.
assert.equal(w("wall", { wallChat: true, inCodeBeside: true }), "closeFile");
assert.equal(w("wall", { wallChat: true, inFiles: true }), "closeFiles");
assert.equal(w("wall", { wallChat: true, inCodeBeside: true, modalOpen: true }), "nothing");
assert.equal(w("board", { inCodeBeside: true, inFiles: true }), "nothing");
// An expanded tile in the hidden Terminals doesn't win over the file in Code.
assert.equal(w("code", { expandedTile: true }), "closeFile");
// Settings or a sheet over Code: nothing.
assert.equal(w("code", { settingsOpen: true }), "nothing");
assert.equal(w("code", { modalOpen: true }), "nothing");
assert.equal(w("terminals", { expandedTile: true, modalOpen: true }), "nothing");

const s = (id: "save" | "saveAll", mode: string, inEditorText = false, extra = {}) =>
  saveKeyAction(id, { ...place, mode, inEditorText, ...extra });
assert.equal(s("save", "code", true), "editor", "the editor's own ⌘S");
assert.equal(s("save", "code"), "saveActive");
assert.equal(s("saveAll", "code"), "saveAll");
assert.equal(s("saveAll", "code", true), "saveAll");
assert.equal(s("save", "board"), "ignore");
assert.equal(s("save", "wall"), "ignore", "a chat's own key");
assert.equal(s("save", "wall", false, { inCodeBeside: true }), "saveActive");
assert.equal(s("saveAll", "terminals"), "ignore");
assert.equal(s("save", "code", false, { modalOpen: true }), "ignore");

console.log("editorKeys.test.ts: ok");
