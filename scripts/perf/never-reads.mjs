#!/usr/bin/env node
// A program in raw mode that never reads what is typed or pasted: what a
// frozen TUI does to the terminal. For the load walk's last step: paste 64 KB
// into its tile, then see whether the rest of the app still answers.
// Ends by itself after --minutes (default 10), or when its terminal closes.
//
//   node scripts/perf/never-reads.mjs [--minutes 10]
const at = process.argv.indexOf("--minutes");
const minutes = at < 0 ? 10 : Number(process.argv[at + 1]);
if (!process.stdin.isTTY || !(minutes > 0 && minutes <= 60)) {
  console.error("usage: never-reads.mjs [--minutes 1-60], in a terminal");
  process.exit(2);
}
// Raw, and never read: no listener on stdin, so node takes nothing from it.
process.stdin.setRawMode(true);
process.stdout.write(`never-reads ${process.pid}: raw mode, reading nothing for ${minutes} min\r\n`);
setTimeout(() => {
  process.stdin.setRawMode(false);
  process.exit(0);
}, minutes * 60_000);
