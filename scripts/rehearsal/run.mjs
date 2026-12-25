#!/usr/bin/env node
// The local rehearsal (docs/app-tester/DESIGN.md, "The rehearsal"): drives
// "Plyloft Test" with pretend Claude and Codex and says what held. No AI, no
// GitHub, no plan used. Needs a screen; not part of the gate (docs/PPVP.md).
//
//   node scripts/rehearsal/run.mjs [--app <Plyloft Test.app>] [scenario…]
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { App, appProblem, defaultLock, runningTests, sleep, takeLock } from "./app.mjs";
import { CheckFailed } from "./bridge.mjs";
import { bytesAtQuestions, exitCode, layout, line, outcome, parseArgs, parseLog, renderReport, select, USAGE } from "./lib.mjs";
import { QUESTIONS } from "./pretend-cli.mjs";
import { build, keepEvidence, wipe } from "./sandbox.mjs";
import { SCENARIOS } from "./scenarios.mjs";
import { Ui } from "./ui.mjs";

const fail = (message) => {
  console.error(`✗ ${message}`);
  process.exit(2);
};

function namedApp() {
  if (process.env.PLY_TEST_APP) return process.env.PLY_TEST_APP;
  try {
    return readFileSync(join(homedir(), "ply-build", "tools", "ply-test-app"), "utf8").trim();
  } catch {
    return null;
  }
}

/** Waits for another walk, then holds the lock; says who is in the way. */
async function oneAtATime(seconds) {
  const path = defaultLock();
  const end = Date.now() + seconds * 1000;
  for (let told = false; ; told = true) {
    const running = runningTests();
    const release = running.length ? null : takeLock(path);
    if (release) return release;
    const why = running.length ? `Plyloft Test is already running (pid ${running.join(", ")})` : `another walk holds ${path}`;
    if (Date.now() >= end) fail(`${why}. Only one at a time: wait for it, or pass --wait <seconds>.`);
    if (!told) console.log(`• ${why}; waiting up to ${seconds} s`);
    await sleep(2000);
  }
}

async function rehearse(scenario, { app, paths, folder, keep }) {
  const evidence = [];
  const began = Date.now();
  let error = null;
  build(paths, { cards: ["Card A", "Card B"] });
  const running = new App({ app, paths, user: userInfo().username });
  current = running;
  try {
    await running.start();
    await scenario.run({ app: running, ui: new Ui(running, { say: (text) => evidence.push(text) }) });
    if (running.pid) await running.quit();
  } catch (caught) {
    error = caught;
    try {
      const { tree } = await running.call("ui.snapshot", {}, 5000);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "page.txt"), tree);
    } catch {
      // The page is gone: the logs are kept.
    }
  }
  const left = await running.end();
  current = null;
  const log = existsSync(paths.log) ? parseLog(readFileSync(paths.log, "utf8")) : [];
  // Whatever a scenario looks at, this holds in all of them.
  const wrong = bytesAtQuestions(log, QUESTIONS);
  if (wrong.length && !(error instanceof CheckFailed)) error = new CheckFailed(`${wrong.length} time(s) something was typed into a question: ${JSON.stringify(wrong[0].text)}`);
  if (left.length && !error) error = new CheckFailed(`still running after the quit: ${left.map((p) => `${p.pid} ${p.command}`).join("; ")}`);
  if (running.foreign) error = new Error(running.foreign);
  keepEvidence(paths, folder);
  if (!keep) wipe(paths);
  return { ...scenario, outcome: outcome(scenario, error), error: error?.message ?? null, evidence, seconds: (Date.now() - began) / 1000, files: folder };
}

let current = null;

async function main() {
  let options;
  let scenarios;
  try {
    options = parseArgs(process.argv.slice(2));
    scenarios = select(SCENARIOS, options.names);
  } catch (error) {
    fail(`${error.message}\n${USAGE}`);
  }
  if (options.help) return void console.log(USAGE);
  if (options.list) return void console.log(SCENARIOS.map((s) => `${s.name}\n    ${s.about}${s.expectedToFail ? `\n    Expected to fail: ${s.expectedToFail}` : ""}`).join("\n"));
  if (process.platform !== "darwin") fail("the rehearsal runs on a Mac only for now (docs/app-tester/DESIGN.md, “The rehearsal”)");
  const app = options.app ?? namedApp();
  const problem = appProblem(app);
  if (problem) fail(problem);

  const paths = layout(join(homedir(), "Library", "Application Support"));
  const release = await oneAtATime(options.wait);
  const started = new Date();
  const stamp = started.toISOString().replace(/[:T]/g, "-").slice(0, 19);
  const report = options.report ?? join(process.env.PLY_APP_WALKS_DIR || join(homedir(), "ply-build", "app-walks"), `${stamp}-rehearsal`);
  mkdirSync(report, { recursive: true });

  let ending = false;
  const stopped = async (signal) => {
    if (ending) return;
    ending = true;
    console.error(`\n• stopped (${signal}): closing Plyloft Test`);
    await current?.end();
    if (!options.keep) wipe(paths);
    release();
    process.exit(130);
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => void stopped(signal));

  const results = [];
  try {
    for (const scenario of scenarios) {
      console.log(`… ${scenario.name}`);
      const result = await rehearse(scenario, { app, paths, folder: join(report, scenario.name), keep: options.keep });
      results.push(result);
      console.log(line(result));
      if (result.error) console.log(`    ${result.error}`);
    }
  } finally {
    // The run's socket and token live beside the walks' own files.
    for (const file of [paths.socket, paths.token]) rmSync(file, { force: true });
    release();
  }
  const leftovers = runningTests().map((pid) => `Plyloft Test, pid ${pid}`);
  const seconds = (Date.now() - started) / 1000;
  writeFileSync(join(report, "report.md"), renderReport({ app, started: started.toISOString(), seconds, results, leftovers }));
  console.log(`\n${exitCode(results, leftovers) === 0 ? "✓ passed" : "✗ failed"} in ${Math.round(seconds)} s · ${join(report, "report.md")}`);
  process.exitCode = exitCode(results, leftovers);
}

await main();
