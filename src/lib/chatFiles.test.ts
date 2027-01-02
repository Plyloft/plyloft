import assert from "node:assert/strict";
import { filesWhere, inChatFolder } from "./chatFiles.ts";

const P = "/w/notes";
const COPY = `${P}/.plyloft-worktrees/copy-a`;
assert.equal(inChatFolder(`${P}/src/a.ts`, P, false), true);
assert.equal(inChatFolder(P, P, false), false);
assert.equal(inChatFolder("/w/notes-old/a.ts", P, false), false);
assert.equal(inChatFolder(`${COPY}/src/a.ts`, P, false), false, "the same name in a copy is another file");
assert.equal(inChatFolder(`${P}/.atelier-worktrees/c/a.ts`, P, false), false);
assert.equal(inChatFolder(`${COPY}/src/a.ts`, COPY, false), true);
assert.equal(inChatFolder(`${P}/src/a.ts`, COPY, false), false);
assert.equal(inChatFolder("c:/W/Notes/.plyloft-worktrees/x/a.ts", "C:\\w\\notes", true), false);
assert.equal(inChatFolder("c:/W/Notes/a.ts", "C:\\w\\notes", true), true);

assert.equal(filesWhere(P, P, false), "Files in this project");
assert.equal(filesWhere(`${P}/`, P, false), "Files in this project");
assert.equal(filesWhere(`${P}/site`, P, false), "Files in this project");
assert.equal(filesWhere(COPY, P, false), "Files in this copy");
assert.equal(filesWhere(`${P}/.plyloft-worktrees/c1`, P, false), "Files in this card");
assert.equal(filesWhere("/elsewhere", P, false), null);
console.log("chatFiles: ok");
