// What looks like a secret is hidden, in one pass whatever the text holds.
//   node --experimental-strip-types src/lib/maskSecrets.test.ts
import assert from "node:assert/strict";
import { maskedText } from "./maskSecrets.ts";

// The cases of a command are in questionText.test.ts.
for (const [text, want] of [
  ["DB password: hunter2\nthen deploy", "DB password: ••• deploy"],
  ["-----BEGIN RSA PRIVATE\x20KEY-----\nMIIEabc def\nghi\n-----END RSA PRIVATE\x20KEY-----\ndone", "••• done"],
  ["-----BEGIN PRIVATE\x20KEY-----\nMIIEabc def", "•••"],
  ["-----BEGIN PUBLIC KEY----- abc", "-----BEGIN PUBLIC KEY----- abc"],
  ["my_token_name = abc, x", "my_token_name = ••• x"],
  ["tokentoken and more", "tokentoken and more"],
] as const)
  assert.equal(maskedText(text), want, text);

// Twice the text takes about twice the time, on the texts that made a rule
// try again and again ("token" 200 times took 97 ms, 20 000 letters minutes).
const time = (text: string) => {
  let best = Infinity;
  for (let i = 0; i < 5; i++) {
    const from = performance.now();
    maskedText(text);
    best = Math.min(best, performance.now() - from);
  }
  return best;
};
for (const odd of ["token", "token ", "token:\\", " --password", "-", "password=\"", "://a:", "a1B2c3D4", "bearer ", "-----BEGIN PRIVATE\x20KEY-----"]) {
  const ms = time(odd.repeat(20_000 / odd.length));
  assert.ok(ms < 100, `${odd}: ${ms} ms`);
}
