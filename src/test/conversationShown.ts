// What the window shows of the excerpts `conversation_search` cut: a Rust
// test (`shown_tests.rs`) pipes them here, so a secret goes through the real
// cut and then the real mask.
//   stdin: [[excerpt, query, moreBefore, moreAfter], …]   stdout: [shown, …]
import { readFileSync } from "node:fs";
import { conversationExcerpt } from "../lib/conversationExcerpt.ts";

const cases = JSON.parse(readFileSync(0, "utf8")) as [string, string, boolean, boolean][];
process.stdout.write(
  JSON.stringify(cases.map(([text, query, before, after]) => conversationExcerpt(text, query, { before, after }))),
);
