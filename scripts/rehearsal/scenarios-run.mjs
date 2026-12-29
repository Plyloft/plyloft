// The scenarios of what Plyloft starts by itself after one press: a team of
// four chats, and the cards of an orchestrator's proposal. The chats and the
// Builders are the pretend CLI: nobody's plan is used. scenarios.mjs has the
// rules.
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { sleep, until } from "./app.mjs";
import { sessionsOf, submittedBy } from "./lib.mjs";
import { ORCHESTRATES, PROPOSE, TAKES_TASKS } from "./pretend-connect.mjs";
import { AGAIN, BROKEN, FAULTY, FINISHED, REVIEWS, TASK, UNFINISHED, WORK, WOKEN } from "./pretend-run.mjs";
import { linkTwo, pressFirst, say } from "./scenarios-team.mjs";
import { check } from "./ui.mjs";

const connectAnswers = (ui, tool, since = 0) => ui.log().filter((e) => e.event === "connectAnswer" && e.tool === tool && e.ok && e.at >= since);
const calls = (ui, tool, since = 0) => ui.log().filter((e) => e.event === "connect" && e.tool === tool && e.at >= since);
const json = (e) => { try { return JSON.parse(e.text); } catch { return {}; } };
/** The checks running now, by the name of their copy. */
const running = (ui, copy) => readFileIf(join(ui.paths.control, `checks-running-${copy}`)) !== null;
const readFileIf = (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };

/** One of the choices of a group on the sheet, by the group's name. */
async function choose(ui, group, choice) {
  const rows = (await ui.tree()).split("\n");
  const at = rows.findIndex((l) => l.includes(`group "${group}"`));
  const ref = /\[ref=(e\d+)\]/.exec(rows.slice(at + 1).find((l) => l.includes(`button "${choice}`)) ?? "")?.[1];
  if (at < 0 || !ref) throw new Error(`no “${choice}” under “${group}”`);
  await ui.app.call("ui.click", { ref });
}

/** Nothing opens and nothing is typed for `seconds`. */
async function nothingHappens(ui, since, seconds, why) {
  await sleep(seconds * 1000);
  const opened = sessionsOf(ui.log()).filter((e) => e.at >= since).length;
  const typed = ui.log().filter((e) => e.event === "submitted" && e.at >= since).length;
  check(opened === 0 && typed === 0, `${why}: ${opened} chats opened and ${typed} messages went in`);
  ui.say(`${why}: nothing opened and nothing was typed in ${seconds} s.`);
}

const openConnect = async (ui) => {
  await ui.page("Terminals");
  await pressFirst(ui, 'button "Connect');
};

export const RUN_SCENARIOS = [
  {
    name: "connect-run",
    about: "A team of four that Plyloft opens after one press: an orchestrator, two chats that do the work and a reviewer. A check fails, is fixed, the review finds something, it is fixed and approved. Meanwhile the team is stopped, Plyloft quits and opens again, and Resume goes on: no task is given or done twice.",
    connect: true,
    async run({ app, ui }) {
      const goal = `${TASK} ${FAULTY} one\n${TASK} two`;
      await openConnect(ui);
      await pressFirst(ui, 'button "Start a team…');
      await ui.waitText('dialog "Start a team"');
      await ui.type("What should the team do?", goal);
      await choose(ui, "Reviewer", "Claude");
      const began = Date.now();
      await ui.press("Start team", "button");

      const four = await until("the four chats", 180, () => {
        const open = sessionsOf(ui.log(), "claude").filter((e) => e.at >= began);
        return open.length >= 4 && open;
      });
      const messages = (pid) => submittedBy(ui.log(), pid, began).filter((m) => !m.text.includes(WOKEN));
      await until("each chat's first message", 90, () => four.every((s) => messages(s.pid).length > 0));
      const partOf = ({ pid }) => { const [{ text }] = messages(pid); return text.includes(ORCHESTRATES) ? "lead" : text.includes(REVIEWS) ? "reviewer" : text.includes(TAKES_TASKS) ? "worker" : "unknown"; };
      const parts = Object.groupBy(four, partOf);
      check(parts.lead?.length === 1 && parts.worker?.length === 2 && parts.reviewer?.length === 1, `the chats are ${four.map(partOf).join(", ")}`);
      check(four.every((s) => messages(s.pid).length === 1), "a chat got its first message twice");
      check(new Set(four.map((s) => s.cwd)).size === 4, "two chats work in one folder");
      ui.say("Four chats in four folders, each told its part once.");

      // Both tasks are done, and the first check waits at the gate.
      const copies = parts.worker.map((s) => basename(s.cwd));
      await until("the first check", 120, () => copies.some((c) => running(ui, c)));
      await until("both reports", 90, () => calls(ui, "report").filter((e) => e.given.stage === "completed").length === 2);
      check(calls(ui, "assign").length === 2, `${calls(ui, "assign").length} tasks were given`);

      await ui.press("Stop", "button");
      await ui.expectText("Paused: you stopped it");
      await sleep(1500);
      await nothingHappens(ui, Date.now(), 8, "After Stop");
      await app.quit();
      for (const copy of copies) ui.forget(`checks-running-${copy}`);
      const again = Date.now();
      await app.start();
      await ui.page("Terminals");
      await ui.expectText("Your team was working on");
      await nothingHappens(ui, again, 8, "After the restart");
      check(!copies.some((c) => running(ui, c)), "a check started by itself after the restart");

      ui.control("checks-pass", "");
      await ui.press("Resume team", "button");
      const back = await until("the four chats again", 180, () => {
        const open = sessionsOf(ui.log(), "claude").filter((e) => e.at >= again);
        return open.length >= 4 && open;
      });
      check(back.every((s) => s.resumed && four.some((f) => f.session === s.session && f.cwd === s.cwd)), "Resume opened another conversation, or one in another folder");

      await openConnect(ui);
      await until("the team to be ready", 300, () => ui.shows("Ready for you")).catch(() => {});
      await ui.expectText("Ready for you", 1);
      const failed = ui.log().find((e) => e.event === "connectEnded" && e.error);
      check(!failed, `a chat's turn ended with: ${failed?.error}`);
      check(sessionsOf(ui.log(), "claude").filter((e) => e.at >= again).length === 4, "a chat was opened twice");
      check(calls(ui, "assign").length === 2, "a task was given again after the restart");
      for (const s of back) {
        const told = submittedBy(ui.log(), s.pid).filter((m) => m.text.includes(AGAIN)).length;
        check(told === 1, `a chat was told ${told} times that the team goes on`);
      }

      // What the reviewer said, and what the orchestrator was told.
      const verdicts = calls(ui, "report").map((e) => e.given.verdict).filter(Boolean).sort();
      check(verdicts.join() === "approve,approve,changes", `the reviews ended with ${verdicts.join(", ")}`);
      const reports = connectAnswers(ui, "receive").map(json).filter((m) => m.taskReport?.state === "completed");
      check(reports.length === 2 && new Set(reports.map((m) => m.taskReport.task)).size === 2, `the orchestrator got ${reports.length} reports`);
      check(reports.every((m) => m.plyloftAfter), "a report came without what Plyloft did after it");
      ui.say(`Plyloft's own words with the two reports: ${reports.map((m) => JSON.stringify(m.plyloftAfter)).join(" · ")}`);
      const told = parts.worker.map((s) => ui.commitsOf(s.cwd, WORK));
      check(told.some((c) => c.join() === [BROKEN, UNFINISHED, FINISHED].join()) && told.some((c) => c.join() === FINISHED), `the copies' work went ${told.map((c) => c.join(" → ")).join(" and ")}`);
      ui.say(`One task went ${BROKEN} → ${UNFINISHED} → ${FINISHED}: a failed check, a fix, a finding, a fix, an approval. The other was right at once.`);
      check(ui.commitsOf(ui.paths.repo, WORK).length === 0, "the work reached the project folder without the person");
    },
  },
  {
    name: "cards-start",
    about: "An orchestrator proposes three cards and the person presses Create and start: they start in their order, two at a time, the checks of the first begin by themselves, and Stop holds the third. After a restart nothing starts until Resume.",
    connect: true,
    async run({ app, ui }) {
      const titles = ["First step", "Second step", "Third step"];
      const { lead, terminal } = await linkTwo(ui);
      await say(ui, terminal.lead, `${ORCHESTRATES} Use ply_connect peers once.`);
      await until("the orchestrator's first look", 30, () => ui.log().some((e) => e.event === "connectEnded" && e.pid === lead.pid));
      await say(ui, terminal.lead, `${PROPOSE} ${titles.join(" | ")}`);
      await until("the proposal", 30, () => connectAnswers(ui, "propose_cards").length === 1);
      await openConnect(ui);
      await pressFirst(ui, 'button "Team');
      await pressFirst(ui, 'button "Review');
      await ui.expectText("3 Builder sessions start, 2 at a time");
      const began = Date.now();
      await ui.press("Create and start", "button");

      const builders = () => sessionsOf(ui.log(), "claude").filter((e) => e.at >= began).map((s) => ({ ...s, title: titles.find((t) => submittedBy(ui.log(), s.pid).some((m) => m.text.includes(t))) }));
      await until("two Builders", 90, () => builders().filter((b) => b.title).length === 2);
      const [first, second] = builders();
      check(first.title === titles[0] && second.title === titles[1], `the cards started as ${first.title}, ${second.title}`);
      await sleep(6000);
      check(builders().length === 2, "a third card started while two were at work");
      ui.say("The first two started in order; the third waits.");

      // One has work to check: nobody presses Finish and check.
      ui.commit(first, "a pretend change");
      await until("the first card's checks", 120, () => ui.checksRunning(first)).catch(() => check(false, "the checks of the first card didn't begin by themselves"));
      ui.say("The first card's checks began without a press.");

      await openConnect(ui);
      await ui.press("Stop", "button");
      await ui.expectText("Paused: you stopped it");
      await app.quit();
      for (const b of [first, second]) ui.forget(`checks-running-${basename(b.cwd)}`);
      const again = Date.now();
      await app.start();
      await openConnect(ui);
      await ui.expectText("Paused: you stopped it");
      await nothingHappens(ui, again, 8, "After the restart");
      await ui.press("Resume", "button");
      const third = await until("the third card", 90, () => builders().find((b) => b.at >= again && b.title));
      check(third.title === titles[2], `Resume started ${third.title}`);
      await sleep(5000);
      check(builders().filter((b) => b.at >= again).length === 1, "Resume opened a card that was half way");
      ui.say("Resume started the third card, and left the two others to the person.");
    },
  },
];
