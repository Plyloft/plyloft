import assert from "node:assert/strict";
import { checksFromText } from "./checksFromText.ts";
import type { VerifyKind } from "../ipc";

const script = (path: string): VerifyKind => ({ kind: "script", path });
const slash: VerifyKind = { kind: "slash_command", name: "ppvp", args: ["fast"] };
const now = [script("npm run lint"), slash];
const read = (text: string) => checksFromText(text, [now, [script("scripts/check.sh")]]);

assert.deepEqual(read("  "), { steps: null });
assert.deepEqual(read(" npm test "), { steps: [script("npm test")] });
assert.deepEqual(read("npm run lint → /ppvp fast"), { steps: now });
// Edited: every step stays a step of its own, and a known one stays what it is.
assert.deepEqual(read("npm run lint → /ppvp fast → npm test"), { steps: [...now, script("npm test")] });
for (const arrow of ["→", " → ", " -> ", " => "]) assert.deepEqual(read(`a b${arrow}c d`), { steps: [script("a b"), script("c d")] });
for (const text of ["/ppvp", "/ppvp slow", "npm test → /other", "npm test →", "→ npm test", "# npm test", "npm test &", "npm test & echo ok", "a && b; echo done"])
  assert.ok("refused" in read(text), text);
for (const text of ["a && b", "npm test 2>&1", "npm test &> log", "echo 'a & b'", "/usr/bin/make test", 'node -e "a => b"', "echo 'x → y'", "a; b && c", "echo 'a && b; c'"]) assert.deepEqual(read(text), { steps: [script(text)] });
console.log("checksFromText.test.ts ok");
