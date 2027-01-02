// A field has no correction bubble: it takes the first click after a word, and
// a press on the button beside it was lost.
// Run with Node 22+:  node --experimental-strip-types src/lib/noCorrection.test.ts
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { noCorrection } from "./noCorrection.ts";

assert.deepEqual(noCorrection, { autoCorrect: "off", autoCapitalize: "off" }, "and the underline of a misspelt word stays");

const DIR = fileURLToPath(new URL("../components", import.meta.url));
const source = (file: string) => readFileSync(join(DIR, file), "utf8");

// Every long field, with no exception.
const without = (readdirSync(DIR, { recursive: true }) as string[])
  .filter((file) => file.endsWith(".tsx") && /<textarea\b(?!\s+\{\.\.\.noCorrection\})/.test(source(file)));
assert.deepEqual(without, [], "a <textarea> starts with {...noCorrection}");

// The one-line fields: the app's own, a card's title, new or changed, and a pull request's.
const TEXT_FIELD = source("ux/controls.tsx").split("export function TextField(")[1].split("\nexport function ")[0];
for (const [name, text] of [["TextField", TEXT_FIELD], ["InlineTitle", source("ux/InlineTitle.tsx")], ["KanbanBoard", source("KanbanBoard.tsx")], ["PrEditSheet", source("PrEditSheet.tsx")]])
  assert.match(text, /<input\s+\{\.\.\.noCorrection\}/, `${name} starts with {...noCorrection}`);

console.log("noCorrection: no field's correction bubble takes a press");
