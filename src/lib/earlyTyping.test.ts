import { strict as assert } from "node:assert";
import { EARLY_MAX_CHARS, EARLY_WAIT_MS, earlyTyping } from "./earlyTyping.ts";

const typed = (e: ReturnType<typeof earlyTyping>, text: string) => {
  for (const c of text) e.before(c);
};

// A shell gets everything, in order, once.
{
  const e = earlyTyping("shell");
  typed(e, "echo hi\r");
  assert.equal(e.started(0), "echo hi\r");
  assert.equal(e.waiting(), false);
  assert.equal(e.key("x", "blank", 1), "x");
  assert.equal(e.drawn("prompt", 1), "");
}
// Too much: none of it, never the first half.
{
  const e = earlyTyping("shell");
  e.before("a".repeat(EARLY_MAX_CHARS));
  e.before("b");
  e.before("\r");
  assert.equal(e.started(0), "");
}
// An agent: nothing at the start; its text at the empty prompt, once, and no Enter.
{
  const e = earlyTyping("agent");
  typed(e, "helo\x7flo 1\r2");
  assert.equal(e.started(0), "");
  assert.equal(e.drawn("blank", 1), "");
  assert.equal(e.drawn("other", 1), "");
  assert.equal(e.drawn("prompt", 2), "hello 1");
  assert.equal(e.drawn("prompt", 3), "");
  assert.equal(e.key("\r", "prompt", 4), "\r");
}
// Typing goes on across the start: one text, in order.
{
  const e = earlyTyping("agent");
  typed(e, "he");
  e.started(0);
  assert.equal(e.key("l", "blank", 1), "");
  assert.equal(e.key("l", "other", 2), "");
  assert.equal(e.key("o", "prompt", 3), "hello");
  assert.equal(e.key("!", "prompt", 4), "!");
}
// A question first: the text is gone, before and after it is answered.
{
  const e = earlyTyping("agent");
  typed(e, "yes 1");
  e.started(0);
  assert.equal(e.drawn("question", 1), "");
  assert.equal(e.key("1", "question", 2), "1");
  assert.equal(e.drawn("prompt", 3), "");
}
// The question is there at the key itself: only that key goes.
{
  const e = earlyTyping("agent");
  typed(e, "y");
  e.started(0);
  assert.equal(e.key("2", "question", 1), "2");
  assert.equal(e.drawn("prompt", 2), "");
}
// Enter on a blank screen answers nothing; on one the person sees it is theirs.
{
  const e = earlyTyping("agent");
  typed(e, "hi");
  e.started(0);
  assert.equal(e.key("\r", "blank", 1), "");
  assert.equal(e.drawn("prompt", 2), "hi");
  const f = earlyTyping("agent");
  typed(f, "hi");
  f.started(0);
  assert.equal(f.key("\r", "other", 1), "\r");
  assert.equal(f.drawn("prompt", 2), "");
}
// Ctrl+C reaches the program; a pasted code too; a prompt that never comes ends the wait.
{
  for (const [key, screen] of [["\x03", "blank"], ["code-abc", "other"], ["1", "other"]] as const) {
    const e = earlyTyping("agent");
    typed(e, "hi");
    e.started(0);
    assert.equal(e.key(key, screen, 1), key);
    assert.equal(e.waiting(), false);
  }
  const e = earlyTyping("agent");
  typed(e, "hi");
  e.started(0);
  assert.equal(e.key("x", "blank", EARLY_WAIT_MS + 1), "x");
  const f = earlyTyping("agent");
  typed(f, "hi");
  f.started(0);
  assert.equal(f.drawn("prompt", EARLY_WAIT_MS + 1), "");
}
// Nothing typed early: every key goes as before. Closed: nothing is sent.
{
  const e = earlyTyping("agent");
  e.started(0);
  assert.equal(e.key("a", "blank", 1), "a");
  const s = earlyTyping("shell");
  typed(s, "ls\r");
  s.drop();
  assert.equal(s.started(0), "");
  const n = earlyTyping("none");
  typed(n, "y\r");
  assert.equal(n.started(0), "");
  assert.equal(n.key("y", "blank", 1), "y");
}
console.log("earlyTyping: ok");
