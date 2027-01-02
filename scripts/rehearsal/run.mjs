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
import { bytesAtQuestions, exitCode, layout, line, outcome, parseArgs, parseLog, renderReport, select, USAGE, verdict } from "./lib.mjs";
import { pretendPlan } from "./plan.mjs";
import { QUESTIONS } from "./pretend-cli.mjs";
import { build, keepEvidence, wipe } from "./sandbox.mjs";
import { SCENARIOS } from "./scenarios.mjs";
import { Ui } from "./ui.mjs";
import { layout as windowsLayout, WINDOWS } from "./windows.mjs";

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
  if (stopping) return new Promise(() => {}); // stopped() ends the run.
  const github = scenario.github === true;
  // A GitHub board's cards are its issues: none kept here only.
  const cards = github ? [] : ["Card A", "Card B"];
  let running;
  try {
    build(paths, { cards, second: scenario.secondProject === true, github, connect: scenario.connect === true, textSize: scenario.textSize });
    running = new App({ app, paths, user: userInfo().username, plan: github ? pretendPlan(paths) : null });
  } catch (caught) {
    return { ...scenario, outcome: outcome(scenario, caught), error: caught.message, evidence, seconds: (Date.now() - began) / 1000, files: null };
  }
  current = running;
  try {
    await running.start();
    await scenario.run({ app: running, ui: new Ui(running, { say: (text) => evidence.push(text) }) });
    if (running.pid) await running.quit();
  } catch (caught) {
    error = caught;
    if (stopping) return new Promise(() => {});
    try {
      const { tree } = await running.call("ui.snapshot", {}, 5000);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "page.txt"), tree);
    } catch {
      // The page is gone: the logs are kept.
    }
  }
  if (stopping) return new Promise(() => {});
  const left = await running.end();
  if (stopping) return new Promise(() => {});
  current = null;
  const unproven = running.unproven();
  if (unproven.length) evidence.push(`Not proven to come from the app, left alone: ${unproven.map((p) => `${p.pid} ${p.program || p.args}`).join("; ")}.`);
  const log = existsSync(paths.log) ? parseLog(readFileSync(paths.log, "utf8")) : [];
  // Whatever a scenario looks at, this holds in all of them.
  error = verdict(error, { foreign: running.foreign, paused: running.paused, atQuestions: bytesAtQuestions(log, QUESTIONS), left });
  keepEvidence(paths, folder);
  if (!keep) wipe(paths);
  return { ...scenario, outcome: outcome(scenario, error), error: error?.message ?? null, evidence, seconds: (Date.now() - began) / 1000, files: folder };
}

let current = null;
let stopping = false;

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
  if (!WINDOWS && process.platform !== "darwin") fail("the rehearsal runs on a Mac and on Windows (docs/app-tester/DESIGN.md, “The rehearsal”)");
  const app = options.app ?? namedApp();
  const problem = appProblem(app);
  if (problem) fail(problem);

  const root = process.env.PLY_REHEARSAL_ROOT;
  if (WINDOWS && !root) fail("PLY_REHEARSAL_ROOT isn't set: the folder of its own for this run");
  const paths = WINDOWS ? windowsLayout(root) : layout(join(homedir(), "Library", "Application Support"));
  const release = await oneAtATime(options.wait);
  const started = new Date();
  const stamp = started.toISOString().replace(/[:T]/g, "-").slice(0, 19);
  const report = options.report ?? join(process.env.PLY_APP_WALKS_DIR || join(homedir(), "ply-build", "app-walks"), `${stamp}-rehearsal`);
  mkdirSync(report, { recursive: true });

  const stopped = async (signal) => {
    if (stopping) return;
    stopping = true;
    console.error(`\n• stopped (${signal}): closing Plyloft Test`);
    const left = (await current?.end()) ?? [];
    for (const p of left) console.error(`  still running: ${p.pid} ${p.command}`);
    if (!options.keep) wipe(paths);
    for (const file of [paths.socket, paths.token]) rmSync(file, { force: true });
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
