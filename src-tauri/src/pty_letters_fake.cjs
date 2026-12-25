// A stand-in for Claude's prompt box, for pty_letters_tests (no AI): one row
// between two rules. `node pty_letters_fake.cjs <log> <ms>`: it shows what it
// read only <ms> later, and until then draws its screen as it was, as a
// status line does. Each message sent goes to <log>, one JSON string a line.
"use strict";
const fs = require("fs");
const [log, ms] = [process.argv[2], Number(process.argv[3])];
let [box, shown, pasting] = ["", "", false];
const rule = "─".repeat(60);
const draw = () => process.stdout.write(`\x1b[2J\x1b[H${["PRETEND claude", "", rule, `❯ ${shown}`, rule, "  ⏵⏵ auto mode on (shift+tab to cycle)"].join("\r\n")}`);
process.stdin.setRawMode(true);
process.stdin.on("data", (data) => {
  for (const part of data.toString("utf8").split(/(\x1b\[20[01]~|\r|\x7f|\x15)/)) {
    if (part === "\x1b[200~") pasting = true;
    else if (part === "\x1b[201~") pasting = false;
    else if (part === "\r" && !pasting) {
      if (box) fs.appendFileSync(log, `${JSON.stringify(box)}\n`);
      box = "";
    } else if (part === "\x7f") box = box.slice(0, -1);
    else if (part === "\x15") box = "";
    else box += part;
  }
  draw();
  setTimeout(() => { shown = box; draw(); }, ms);
});
draw();
