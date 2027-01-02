// Run with Node 22+: node --experimental-strip-types src/lib/wallBoxWords.test.ts
import assert from "node:assert/strict";
import { firstWords, goneWords, isCommand, joined, messageOf, WAITS, whyWords, type Why } from "./wallBoxWords.ts";

const file = { path: "/tmp/a b.png", name: "a b.png" };
assert.equal(messageOf("  Look at\nthis \n", []), "Look at\nthis");
assert.equal(messageOf("Look", [file, { path: "/tmp/c.md", name: "c.md" }]), "Look\n'/tmp/a b.png' '/tmp/c.md'");
assert.equal(messageOf(" ", [file]), "'/tmp/a b.png'");
assert.equal(joined("a ", " b"), "a\n\nb");
assert.equal(joined("", "b"), "b");
assert.equal(firstWords("One\nTwo", []), "One");
assert.equal(firstWords("", [file]), "a b.png");
assert.equal(firstWords("x".repeat(90), []).length, 60);

// Each says where the message is, and none that waits says it is back.
const all: Why[] = ["trust", "signIn", "question", "text", "slow", "left", "unsure", "limit", "ended", "endedSent", "part", "closed", "cleared", "begun", "notInstalled", "notStarted", "signedOut"];
for (const why of all) {
  const said = whyWords(why, "Claude · Work");
  assert.equal(/back here|still here/.test(said), !WAITS.includes(why), said);
  assert.ok(said.endsWith("."), said);
}
// At its limit the chat may have it already: said, or it would be sent twice.
assert.ok(!/its chat has it/i.test(whyWords("limit", "Claude")));
assert.match(whyWords("limit", "Claude", true), /Its chat has your message, and it is back here too\.$/);
// What can't be seen isn't a message.
assert.equal(messageOf("\u200b\x1b", []), "");
assert.equal(messageOf("a\x1b[201~\rb", []), "a[201~\nb");
assert.deepEqual(["/clear", " !ls", "/", "/tmp/a is empty", "a /b", ""].map(isCommand), [true, true, true, false, false, false]);
assert.match(goneWords(["a.png"]), /^a\.png isn’t/);
assert.match(goneWords(["a.png", "b.md"]), /^a\.png and b\.md aren’t/);
console.log("wallBoxWords: ok");
