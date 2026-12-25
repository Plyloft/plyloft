#!/usr/bin/env node
// Prints numbered lines at a fixed rate, for the load walk: one run per shell
// tile of Plyloft Test, then `app_perf` (action lines) says whether every
// line reached its terminal in order (`expected`: how many were started). No AI, nothing written to disk.
//
//   node scripts/perf/lines.mjs --id A1 [--rate 200] [--seconds 60]
//
// Keep rate × seconds under Settings › Scrollback, or the first lines leave
// the terminal before they can be checked, and the check fails.
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at < 0 ? fallback : args[at + 1];
};
const id = option("id", "run");
const rate = Number(option("rate", "200"));
const seconds = Number(option("seconds", "60"));
if (!/^[\w.-]{1,16}$/.test(id) || !(rate > 0 && rate <= 20_000) || !(seconds > 0 && seconds <= 3600)) {
  console.error("usage: lines.mjs --id <letters and digits> [--rate 1-20000] [--seconds 1-3600]");
  process.exit(2);
}
const total = Math.round(rate * seconds);
const started = performance.now();
let n = 0;
const step = () => {
  const due = Math.min(total, Math.floor(((performance.now() - started) / 1000) * rate));
  let out = "";
  while (n < due) {
    n += 1;
    out += `PLYPERF ${id} ${n}\n`;
  }
  if (n >= total) out += `PLYPERF ${id} end ${total}\n`;
  // The next step waits until the terminal took this one: a slow terminal
  // slows the printing, it never piles up here.
  const next = n >= total ? () => {} : () => setTimeout(step, 10);
  if (out) process.stdout.write(out, next);
  else next();
};
step();
