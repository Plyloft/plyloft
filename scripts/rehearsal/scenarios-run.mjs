// The scenarios of what Plyloft starts by itself after one press: a team of
// four chats, and the cards of an orchestrator's proposal. The chats and the
// Builders are the pretend CLI: nobody's plan is used. scenarios.mjs has the
// rules.
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { execFileSync } from "node:child_process";
import { alive, sleep, until } from "./app.mjs";
import { receivedBy, sessionsOf, submittedBy } from "./lib.mjs";
import { ORCHESTRATES, PROPOSE, TAKES_TASKS } from "./pretend-connect.mjs";
import { AGAIN, BROKEN, FAULTY, FINISHED, REVIEWS, TASK, UNFINISHED, WORK, WOKEN } from "./pretend-run.mjs";
import { linkTwo, pressFirst, say, SMALLEST } from "./scenarios-team.mjs";
import { WORKSPACE } from "./sandbox.mjs";
import { check } from "./ui.mjs";
import { outOfSight, processes, WINDOWS } from "./windows.mjs";

const connectAnswers = (ui, tool, since = 0) => ui.log().filter((e) => e.event === "connectAnswer" && e.tool === tool && e.ok && e.at >= since);
const calls = (ui, tool, since = 0) => ui.log().filter((e) => e.event === "connect" && e.tool === tool && e.at >= since);
const json = (e) => { try { return JSON.parse(e.text); } catch { return {}; } };
/** The checks running now, by the name of their copy. */
const running = (ui, copy) => readFileIf(join(ui.paths.control, `checks-running-${copy}`)) !== null;
const readFileIf = (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };

/** One of the choices of a group on the sheet, by the group's name. */
async function choose(ui, group, choice) {
  const rows = (await ui.tree()).split("\n");
  const marked = refIn(rows.find((l) => l.includes(`run-value=${choice}`)));
  if (marked) return ui.app.call("ui.click", { ref: marked });
  const at = rows.findIndex((l) => l.includes(`group "${group}"`));
  const ref = /\[ref=(e\d+)\]/.exec(rows.slice(at + 1).find((l) => l.includes(`button "${choice}`)) ?? "")?.[1];
  if (at < 0 || !ref) throw new Error(`no “${choice}” under “${group}”`);
  return ui.app.call("ui.click", { ref });
}

/** Nothing opens and nothing is typed for `seconds`. */
async function nothingHappens(ui, since, seconds, why) {
  await sleep(seconds * 1000);
  const opened = sessionsOf(ui.log()).filter((e) => e.at >= since).length;
  const typed = ui.log().filter((e) => e.event === "submitted" && e.at >= since).length;
  check(opened === 0 && typed === 0, `${why}: ${opened} chats opened and ${typed} messages went in`);
  ui.say(`${why}: nothing opened and nothing was typed in ${seconds} s.`);
}

/** What a team's controls are called when they have no `data-run` (the first
 *  builds of 1.191.0). */
const LABELS = { start: "Start team", stop: "Stop", resume: "Resume team", goal: "What should the team do?" };
const refIn = (row) => /\[ref=(e\d+)\]/.exec(row ?? "")?.[1] ?? null;
const rowOf = async (ui, mark) => (await ui.tree()).split("\n").find((l) => new RegExp(`[(, ]${mark}[,)]`).test(l) && refIn(l)) ?? null;
/** Presses a control of the team by what it does. */
async function pressRun(ui, what) {
  await until(`the team's “${what}”`, 20, async () => {
    const ref = refIn(await rowOf(ui, `run=${what}`));
    return (ref ? ui.app.call("ui.click", { ref }) : ui.click(LABELS[what], "button")).then(() => true, () => false);
  }, 300);
}
/** What the page says of the team: by its mark, or by today's words. */
const SAYS = {
  "run-state=paused": "Paused: you stopped it",
  "run-state=ready": "Ready for you",
  "run=again": "Your team was working on",
  "run-why=trust": "Asks to trust the folder",
  "run-why=trial": "This version hasn’t been proved with this Plyloft",
  "run-what=noAnswer": "A task got no answer",
  "run=trial-Claude": "Use Claude Code 2.1.999 in this team",
};
const saysNow = async (ui, mark) => (await rowOf(ui, mark)) !== null;
async function says(ui, mark, seconds = 15) {
  await until(`the page to say ${mark}`, seconds, () => saysNow(ui, mark), 300).catch((e) => check(false, `${e.message} (“${SAYS[mark]}”)`));
  ui.say(`The page says ${mark}.`);
}

/** `None`, or the AI that reviews, as the person set it there. */
async function reviewedBy(ui, who) {
  const menu = () => rowOf(ui, "run-pick=reviewer");
  // Builds before 1.192.0 have a group of buttons.
  if (!(await menu())) return choose(ui, "Reviewer", who);
  if (who === "None") return pressRun(ui, "no-reviewer");
  await ui.app.call("ui.click", { ref: refIn(await menu()) });
  await ui.app.call("ui.click", { ref: refIn(await rowOf(ui, `run-model=${who}`)) });
  return ui.app.call("ui.click", { ref: refIn(await menu()) });
}

/** Presses Start a team…, fills the sheet and presses Start team. */
async function startTeam(ui, goal, { reviewer = "Claude", shot = false, before = null } = {}) {
  await openConnect(ui);
  // The first page asks for it; beside chats linked by hand it is a sheet.
  await until("where a team begins", 15, async () => (await rowOf(ui, "run=goal")) || pressFirst(ui, 'button "Start a team…').then(() => true, () => false), 300);
  const field = await until("the sheet of a new team", 15, async () => refIn(await rowOf(ui, "run=goal")) ?? ui.refOf(`textbox "${LABELS.goal}`), 300);
  await ui.app.call("ui.type", { ref: field, text: goal });
  if (await rowOf(ui, "run=change")) await pressRun(ui, "change");
  await reviewedBy(ui, reviewer);
  await before?.();
  if (shot) await ui.shot("foglio-start-a-team");
  const began = Date.now();
  await pressRun(ui, "start");
  return began;
}
/** What reached a chat's terminal, sent or not. */
const receivedText = (ui, pid, since) => receivedBy(ui.log(), pid, since).map((e) => e.text).join("");
const chatsSince = (ui, since) => sessionsOf(ui.log(), "claude").filter((e) => e.at >= since);
const toldOf = (ui, pid) => submittedBy(ui.log(), pid).filter((m) => !m.text.includes(WOKEN));
const wakesOf = (ui, pid) => submittedBy(ui.log(), pid).filter((m) => m.text.includes(WOKEN));
const partOf = (ui, { pid }) => {
  const text = toldOf(ui, pid)[0]?.text ?? "";
  return text.includes(ORCHESTRATES) ? "lead" : text.includes(REVIEWS) ? "reviewer" : text.includes(TAKES_TASKS) ? "worker" : null;
};
/** The chats once every one has its first message. */
async function opened(ui, began, count, seconds = 240) {
  await until(`${count} chats with their first message`, seconds, () => {
    const all = chatsSince(ui, began);
    return all.length >= count && all.every((s) => partOf(ui, s));
  }, 300);
  return chatsSince(ui, began).map((s) => ({ ...s, part: partOf(ui, s) }));
}
const named = (chats, part) => chats.filter((c) => c.part === part);
const reported = (ui, pid, stage) => calls(ui, "report").some((e) => e.pid === pid && e.given.stage === stage);
/** The checks' own processes. */
const checkers = () => WINDOWS ? processes({ fresh: true }).filter((p) => /(ba)?sh(\.exe)?"? .*verify\.sh/i.test(p.args)).map((p) => `${p.pid} ${p.args}`) : execFileSync("/bin/ps", ["-axo", "pid=,args="], { encoding: "utf8" }).split("\n").filter((l) => /^\s*\d+ (\/bin\/)?(ba)?sh .*verify\.sh/.test(l)).map((l) => l.trim());
/** Nobody was told anything twice in one message. */
function noDoubles(ui) {
  const twice = ui.log().filter((e) => e.event === "submitted" && [WOKEN, AGAIN, TAKES_TASKS, ORCHESTRATES].some((w) => e.text.split(w).length > 2));
  check(twice.length === 0, `a message went in doubled: ${twice[0]?.text.slice(0, 200)}`);
}
async function stopTeam(ui) {
  await openConnect(ui);
  await pressRun(ui, "stop");
  await says(ui, "run-state=paused");
}

/** Presses what a row of "Waits for you" offers. */
async function pressNeed(ui, label) {
  await openConnect(ui);
  await until(`“${label}”`, 60, () => pressFirst(ui, `button "${label}`).then(() => true, () => false), 500);
}
/** The terminals of a team that are open: one for each place, no more. */
function onePerPlace(ui, began, places) {
  const live = chatsSince(ui, began).filter((s) => alive(s.pid));
  ui.say(`${chatsSince(ui, began).length} terminals were started since, ${live.length} are open.`);
  check(live.length <= places, `${live.length} chats are open for ${places} places`);
  check(new Set(live.map((s) => s.session)).size === live.length, "one conversation is open twice");
  return live;
}
/** The window loads again, as after a crash of its page. */
async function reload(ui) {
  await ui.app.call("app.reload", {});
  await sleep(3000);
  await until("the window again", 60, () => ui.app.call("ui.mark", {}, 3000).then(() => true, () => false), 500);
  await ui.page("Terminals");
}

const openConnect = async (ui) => {
  await ui.page("Terminals");
  // Its button also goes back to the terminals.
  if (!(await ui.refOf('button "Back to grid"'))) await pressFirst(ui, 'button "Connect');
};

/** The boxes of Connect's map: name, words and the colour of the words. */
const boxesIn = (tree) => tree.split("\n").flatMap((l) => {
  const [, name, words, tone] = /group "([^"]*)".*map="([^"]*)", tone=(\w+)/.exec(l) ?? [];
  return tone ? [{ name, words, tone }] : [];
});
/** The map says what each chat does, and the Inbox agrees: it has a row for
 *  what `rows` names and no other, and orange on the map only “Waits for you”.
 *  `want`: how many boxes say each, as "tone words". */
async function mapSays(ui, moment, want, rows, shot) {
  await openConnect(ui);
  const boxes = async () => boxesIn(await ui.tree());
  if (!(await boxes()).length) await pressRun(ui, "map");
  const expected = Object.entries(want).flatMap(([says, n]) => Array(n).fill(says)).sort().join(" | ");
  const now = async () => (await boxes()).map((b) => `${b.tone} ${b.words}`).sort().join(" | ");
  await until("the map", 30, async () => (await now()) === expected, 300).catch(() => {});
  const said = await now();
  ui.say(`${moment}, the map: ${(await boxes()).map((b) => `${b.name}: ${b.words} (${b.tone})`).join(" · ")}.`);
  await ui.shot(`${shot}-mappa`);
  check(said === expected, `${moment} the map says “${said}”, not “${expected}”`);
  await pressRun(ui, "map");
  await sleep(500);
  await ui.shot(`${shot}-pagina`);
  await ui.page("Inbox");
  const inbox = async () => {
    const tree = await ui.tree();
    return { tree, count: tree.split("\n").filter((l) => l.includes('button "Open in Connect')).length };
  };
  const agrees = ({ tree, count }) => count === rows.length && rows.every((r) => tree.includes(r));
  await until("the Inbox", 15, async () => agrees(await inbox()), 300).catch(() => {});
  const { tree, count } = await inbox();
  await ui.shot(`${shot}-inbox`);
  check(agrees({ tree, count }), `${moment} the Inbox has ${count} rows of Connect, not ${rows.length ? `the one that says “${rows.join("”, “")}”` : "none"}`);
  ui.say(`${moment}, the Inbox: ${rows.join(", ") || "nothing of the team"}.`);
  await openConnect(ui);
}
/** The terminal of a chat on the grid: told by a status line only it has. */
async function terminalOf(ui, pid) {
  await openConnect(ui);
  await ui.press("Back to grid", "button");
  await ui.screen(pid, "plainstatus");
  const ref = await until("its terminal", 15, async () => {
    const rows = (await ui.tree()).split("\n");
    const at = rows.findIndex((l) => l.includes("app  main  42% context"));
    return at < 0 ? null : refIn(rows.slice(0, at).findLast((l) => l.includes('terminal "')));
  });
  await ui.screen(pid, "prompt");
  return ref;
}

/** A team whose window goes out of sight as soon as it is started. Only the
 *  pretend chats' log is read meanwhile: asking the page would wake it. */
const unseen = (how) => ({
  name: `run-${how}`,
  about: `The window is ${how} right after Start team, for more than five minutes: the chats open, are woken, checked, reviewed and fixed all the same, and at no point does a step wait for the window.`,
  connect: true,
  async run({ app, ui }) {
    ui.control("checks-pass", "");
    const began = await startTeam(ui, `${TASK} ${FAULTY} one\n${TASK} two`);
    const sight = outOfSight(app.pid, how);
    const hidden = Date.now();
    const at = () => `${Math.round((Date.now() - hidden) / 1000)} s`;
    try {
      await until("the second chat", 180, () => chatsSince(ui, began).length > 1).catch((e) => check(false, `out of sight, ${e.message}`));
      const slow = chatsSince(ui, began)[1];
      ui.control(`hold-work-${slow.pid}`, "");
      ui.say(`${sight.state()}`);
      const chats = await opened(ui, began, 4).catch((e) => check(false, `out of sight, ${e.message}`));
      ui.say(`The four chats had their first message after ${at()}.`);
      const [lead] = named(chats, "lead");
      const other = named(chats, "worker").find((c) => c.pid !== slow.pid);
      await until("the first task done", 180, () => reported(ui, other.pid, "completed")).catch((e) => check(false, `out of sight, ${e.message}`));
      ui.say(`The first task was reported after ${at()}.`);
      // Past the five minutes after which a page's timers are slowed.
      await sleep(Math.max(0, 330_000 - (Date.now() - hidden)));
      const late = Date.now();
      ui.forget(`hold-work-${slow.pid}`);
      const verdicts = () => calls(ui, "report").filter((e) => e.given.verdict).length;
      const told = () => connectAnswers(ui, "receive").filter((e) => e.pid === lead.pid && json(e).taskReport?.state === "completed").length;
      await until("both reports with the orchestrator", 420, () => told() === 2).catch((e) => check(false, `out of sight, ${e.message}`));
      ui.say(`${sight.state()} · all done after ${at()}, with ${verdicts()} reviews.`);
      // Each wake against the last thing anybody gave or reported: Plyloft's own
      // check of it, the 20 s a chat waits in `receive` and 15 s of patience
      // are in between, and are as long with the window in sight.
      const gaps = ui.log().filter((e) => e.event === "submitted" && e.at >= began && e.text.includes(WOKEN)).map((w) => {
        const cause = ui.log().filter((e) => e.at < w.at && e.event === "connect" && ["assign", "report"].includes(e.tool)).at(-1);
        return { after: Math.round((w.at - (cause?.at ?? began)) / 1000), late: w.at > late };
      });
      ui.say(`Seconds from the last task or report to each wake: ${gaps.filter((g) => !g.late).map((g) => g.after).join(", ")}; past five minutes: ${gaps.filter((g) => g.late).map((g) => g.after).join(", ")}.`);
      check(gaps.every((g) => g.after <= 60), `a wake came ${Math.max(...gaps.map((g) => g.after))} s after its reason`);
      noDoubles(ui);
    } finally {
      sight.back();
    }
    await sleep(1500);
    await says(ui, "run-state=ready", 120);
  },
});

/** Every chat's own status line has a clock that is written again and again. */
const clocks = ([name, every, how, whole, narrow]) => ({
  name,
  about: `${whole ? "Every chat draws its whole screen again" : "Under every chat's box a clock changes"} every ${every} ms${how ? `, with the window ${how}` : ""}${narrow ? ", above a mode line cut by a narrow terminal" : ""}: each message still goes in, once. Then without a pause: whatever Plyloft can't write is written once it is quiet, and never twice.`,
  connect: true,
  // The smallest window leaves 54 columns of the usual text on Windows.
  textSize: narrow && WINDOWS ? 18 : null,
  async run({ app, ui }) {
    ui.control("checks-pass", "");
    ui.control("print-ms", every);
    if (whole) ui.control("print-whole", "");
    if (narrow) {
      ui.control("clock-above", "");
      await app.call("app.resize", SMALLEST);
    }
    const began = await startTeam(ui, `${TASK} one\n${TASK} two`, { reviewer: "None" });
    const sight = how ? outOfSight(app.pid, how) : null;
    try {
      const chats = await opened(ui, began, 3).catch((e) => check(false, `with a clock every ${every} ms, ${e.message}`));
      ui.say(`A clock every ${every} ms: first messages ${chats.map((c) => Math.round((toldOf(ui, c.pid)[0].at - c.at) / 1000)).join(", ")} s after each start.`);
      if (narrow) {
        // Below 43 columns Claude drops its mode line's hint. The last of three
        // chats has a row of its own, and may be wide.
        const columns = chats.map((c) => ui.log().filter((e) => e.event === "size" && e.pid === c.pid && e.at <= toldOf(ui, c.pid)[0].at).at(-1)?.columns);
        check(columns.slice(0, 2).every((n) => n < 43), `the terminals were ${columns.join(", ")} columns wide: not the narrow screen`);
        ui.say(`The terminals were ${columns.join(", ")} columns wide.`);
        await ui.shot("chat-strette");
      }
      const given = await until("the tasks given", 60, () => calls(ui, "assign").at(-1));
      const workers = named(chats, "worker");
      const first = await until("the first wake", 120, () => workers.find((c) => wakesOf(ui, c.pid).length)).catch(() => check(false, `with a clock every ${every} ms a chat was never woken`));
      ui.say(`A clock every ${every} ms: woken ${Math.round((wakesOf(ui, first.pid)[0].at - given.at) / 1000)} s after its task.`);
      const [lead] = named(chats, "lead");
      await until("both tasks done", 180, () => workers.every((c) => reported(ui, c.pid, "completed"))).catch((e) => check(false, `with a clock every ${every} ms, ${e.message}`));
      if (how) await until("the planner's wake", 120, () => wakesOf(ui, lead.pid).length).catch(() => check(false, `with a clock every ${every} ms the chat that plans was never woken`));
      else if (!wakesOf(ui, lead.pid).length) {
        ui.control("print-ms", 5);
        const flood = Date.now();
        await sleep(90_000);
        const went = wakesOf(ui, lead.pid).length;
        ui.say(`Printing without a pause for 90 s: ${went ? `woken after ${Math.round((wakesOf(ui, lead.pid)[0].at - flood) / 1000)} s` : "not woken"}.`);
        await openConnect(ui);
        await ui.shot("stampa-senza-pausa");
        ui.say(`The page says: ${(await ui.tree()).split("\n").filter((l) => /run-state=|status "|can’t tell/.test(l)).map((l) => l.trim()).join(" / ")}.`);
      }
      ui.forget("print-ms");
      const quiet = Date.now();
      await until("the wake once it is quiet", 90, () => wakesOf(ui, lead.pid).length).catch(() => check(false, "the chat that printed without a pause was never woken, even once quiet"));
      ui.say(`Quiet again: the wake was there ${Math.max(0, Math.round((wakesOf(ui, lead.pid)[0].at - quiet) / 1000))} s later.`);
      noDoubles(ui);
    } finally {
      sight?.back();
    }
    await until("the team to be ready", 240, () => saysNow(ui, "run-state=ready")).catch(() => {});
    await says(ui, "run-state=ready", 1);
  },
});

export const RUN_SCENARIOS = [
  {
    name: "connect-run",
    about: "A team of four that Plyloft opens after one press: an orchestrator, two chats that do the work and a reviewer. A check fails, is fixed, the review finds something, it is fixed and approved. At work, paused, waiting for the person (text left in a chat's box) and at the end, the map says what each chat does and the Inbox has a row only for what waits. Meanwhile the team is stopped, Plyloft quits and opens again, and Resume goes on: no task is given or done twice.",
    connect: true,
    async run({ app, ui }) {
      const goal = `${TASK} ${FAULTY} one\n${TASK} two`;
      const began = await startTeam(ui, goal, { shot: true });

      const four = await until("the four chats", 180, () => {
        const open = sessionsOf(ui.log(), "claude").filter((e) => e.at >= began);
        return open.length >= 4 && open;
      });
      for (const s of four) ui.control(`hold-work-${s.pid}`, "");
      await ui.shot("squadra-aperta");
      const messages = (pid) => submittedBy(ui.log(), pid, began).filter((m) => !m.text.includes(WOKEN));
      await until("each chat's first message", 90, () => four.every((s) => messages(s.pid).length > 0));
      const role = ({ pid }) => { const [{ text }] = messages(pid); return text.includes(ORCHESTRATES) ? "lead" : text.includes(REVIEWS) ? "reviewer" : text.includes(TAKES_TASKS) ? "worker" : "unknown"; };
      const parts = Object.groupBy(four, role);
      check(parts.lead?.length === 1 && parts.worker?.length === 2 && parts.reviewer?.length === 1, `the chats are ${four.map(role).join(", ")}`);
      check(four.every((s) => messages(s.pid).length === 1), "a chat got its first message twice");
      check(new Set(four.map((s) => s.cwd)).size === 4, "two chats work in one folder");
      ui.say("Four chats in four folders, each told its part once.");

      await until("both at work", 120, () => parts.worker.every((s) => reported(ui, s.pid, "accepted")));
      await mapSays(ui, "At work", { "none Working: 0 of 2 tasks done": 1, "none Working on it": 2, "none Nothing to do now": 1 }, [], "1-al-lavoro");
      for (const s of four) ui.forget(`hold-work-${s.pid}`);

      // Both tasks are done, and the first check waits at the gate.
      const copies = parts.worker.map((s) => basename(s.cwd));
      await until("the first check", 120, () => copies.some((c) => running(ui, c)));
      await until("both reports", 90, () => calls(ui, "report").filter((e) => e.given.stage === "completed").length === 2);
      check(calls(ui, "assign").length === 2, `${calls(ui, "assign").length} tasks were given`);
      await ui.shot("controllo-in-corso");

      await stopTeam(ui);
      await ui.shot("fermata");
      await sleep(1500);
      await nothingHappens(ui, Date.now(), 8, "After Stop");
      await mapSays(ui, "Paused", { "none Paused by you": 1, "none Paused": 2, "none Nothing to do now": 1 }, [], "3-in-pausa");
      await app.quit();
      for (const copy of copies) ui.forget(`checks-running-${copy}`);
      const again = Date.now();
      await app.start();
      await ui.page("Terminals");
      await ui.shot("dopo-il-riavvio-terminali");
      await openConnect(ui);
      await says(ui, "run-state=paused");
      await ui.shot("dopo-il-riavvio");
      await nothingHappens(ui, again, 8, "After the restart");
      check(!copies.some((c) => running(ui, c)), "a check started by itself after the restart");

      await pressRun(ui, "resume");
      const back = await until("the four chats again", 180, () => {
        const open = sessionsOf(ui.log(), "claude").filter((e) => e.at >= again);
        return open.length >= 4 && open;
      });
      check(back.every((s) => s.resumed && four.some((f) => f.session === s.session && f.cwd === s.cwd)), "Resume opened another conversation, or one in another folder");

      // The person leaves half a sentence in the reviewer's box: its review
      // waits for them, and only that chat does.
      const reviewer = back.find((s) => s.session === parts.reviewer[0].session);
      await until("each chat told that the team goes on", 120, () => back.every((s) => submittedBy(ui.log(), s.pid).some((m) => m.text.includes(AGAIN))));
      const box = await terminalOf(ui, reviewer.pid);
      await app.call("ui.type", { ref: box, text: "half a sentence" });
      await until("the text in the reviewer's box", 10, () => receivedText(ui, reviewer.pid, again).includes("half a sentence"));
      ui.control("checks-pass", "");
      await openConnect(ui);
      await until("the review to wait", 180, async () => (await ui.tree()).includes("Something is typed in its box")).catch(() => check(false, "the review waits behind the text, and the page never says so"));
      check(wakesOf(ui, reviewer.pid).length === 0, "Plyloft typed over the person's text");
      const waits = async () => boxesIn(await ui.tree());
      await pressRun(ui, "map");
      const orange = await until("one orange box", 30, async () => (await waits()).filter((b) => b.tone === "attention").length === 1 && (await waits()), 300).catch(() => check(false, "the map has no orange box, or more than one, while one chat waits for the person"));
      await mapSays(ui, "With text left in the reviewer's box", Object.fromEntries(Object.entries(Object.groupBy(orange, (b) => `${b.tone} ${b.words}`)).map(([says, all]) => [says, all.length])), ["Something is typed in its box"], "2-aspetta-te");
      check(orange.find((b) => b.tone === "attention").words === "Waits for you", `the orange box says “${orange.find((b) => b.tone === "attention").words}”`);
      await ui.press("Back to grid", "button");
      await app.call("ui.type", { ref: box, text: "\x15" });
      await until("the review once the box is empty", 90, () => wakesOf(ui, reviewer.pid).length > 0).catch(() => check(false, "with the box empty again the reviewer was never woken"));

      await openConnect(ui);
      await until("the team to be ready", 420, () => saysNow(ui, "run-state=ready")).catch(() => {});
      await ui.shot("pronta");
      await says(ui, "run-state=ready", 1);
      await mapSays(ui, "At the end", { "ok Ready for you": 1, "ok Checked and reviewed": 2, "none Nothing to do now": 1 }, ["Team ready for you"], "4-finita");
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
    name: "quit-pdf",
    about: "Plyloft quits while it reads a PDF put in a card's chat: the reader ends with it. On Windows every program of the desktop is the same one as before.",
    async run({ app, ui }) {
      const board = await app.call("app.state", { kind: "board", workspace: WORKSPACE });
      const [card] = board.cards ?? board;
      const desktop = () => new Map(processes({ fresh: true }).filter((p) => p.start && !p.program.toLowerCase().startsWith(app.paths.base.toLowerCase())).map((p) => [`${p.pid} ${p.start}`, p.program]));
      const readers = () => WINDOWS ? processes({ fresh: true }).filter((p) => p.args.includes("--ply-extract-pdf")).map((p) => p.pid) : execFileSync("/bin/ps", ["-axo", "pid=,args="], { encoding: "utf8" }).split("\n").filter((l) => l.includes("--ply-extract-pdf")).map((l) => Number.parseInt(l, 10));
      const others = readers();
      const before = WINDOWS ? desktop() : null;
      await app.call("ui.slowPdf", { workspace: WORKSPACE, card: card.id });
      const [reader] = await until("the PDF to be read", 15, () => { const mine = readers().filter((p) => !others.includes(p)); return mine.length > 0 && mine; });
      await sleep(1000);
      check(alive(reader), "the PDF was read before the quit: nothing to look at");
      const seconds = await app.quit();
      await until("the reader to end", 10, () => !readers().includes(reader)).catch(() => check(false, `the PDF's reader ${reader} outlived Plyloft`));
      ui.say(`Plyloft quit in ${seconds.toFixed(1)} s in the middle of the PDF, and its reader ended.`);
      if (!before) return;
      const after = desktop();
      const own = /\\(explorer|sihost|shellhost|searchhost|startmenuexperiencehost|widgetboard|ctfmon|winlogon|dwm|svchost|services|prl_[a-z]+)\.exe$/i;
      const gone = [...before].filter(([key, program]) => own.test(program) && !after.has(key));
      const kept = [...before].filter(([, program]) => own.test(program)).length;
      // Windows ends services of its own when they have nothing to do.
      const ended = gone.filter(([, program]) => !/svchost/i.test(program));
      check(ended.length === 0, `programs of the desktop ended meanwhile: ${ended.map(([key, program]) => `${key} ${program}`).join("; ")}`);
      ui.say(`Of ${kept} programs of Windows' own, by number and start, ${gone.length} ended meanwhile${gone.length ? `: ${gone.map(([key, program]) => `${key} ${program}`).join("; ")}` : ""}.`);
    },
  },
  {
    name: "cards-late-work",
    about: "Two cards of three end their turn with nothing changed: Plyloft looks, starts no checks, and after a minute says that they need the person, with the way to the card. Work saved later is checked at the person's press.",
    connect: true,
    async run({ ui }) {
      const titles = ["First step", "Second step", "Third step"];
      const { lead, terminal } = await linkTwo(ui);
      await say(ui, terminal.lead, `${ORCHESTRATES} Use ply_connect peers once.`);
      await until("the orchestrator's first look", 30, () => ui.log().some((e) => e.event === "connectEnded" && e.pid === lead.pid));
      await say(ui, terminal.lead, `${PROPOSE} ${titles.join(" | ")}`);
      await until("the proposal", 30, () => connectAnswers(ui, "propose_cards").length === 1);
      await openConnect(ui);
      await pressFirst(ui, 'button "Team');
      await pressFirst(ui, 'button "Review');
      // At work for a while, as a real Builder: Plyloft doesn't take a turn
      // that ends within a second of the start for one.
      ui.control("turn-ms", 3000);
      const began = Date.now();
      await ui.press("Create and start", "button");
      const builders = () => sessionsOf(ui.log(), "claude").filter((e) => e.at >= began && submittedBy(ui.log(), e.pid, e.at).some((m) => titles.some((t) => m.text.includes(t))));
      await until("two Builders", 90, () => builders().length === 2);
      const [first] = builders();
      await openConnect(ui);
      const row = async () => (await ui.tree()).split("\n").find((l) => /status "Cards: .*need(s)? you/.test(l))?.trim();
      const said = await until("the row that says a card needs the person", 150, row).catch(() => check(false, "two Builders changed nothing and the page never said that a card needs the person"));
      ui.say(`${Math.round((Date.now() - began) / 1000)} s after the press the page says: ${said}.`);
      check(!ui.checksRunning(first), "checks began with nothing to check");
      await ui.shot("schede-senza-modifiche");
      await ui.press("Open the card", "button");
      await ui.expectText(titles[0]);
      ui.commit(first, "a pretend change");
      await ui.startChecks();
      await until("the checks after the person's press", 60, () => ui.checksRunning(first));
      await ui.shot("lavoro-tardivo-controllato");
      ui.say("“Open the card” led to the first card, and the late work was checked at the person's press.");
      ui.forget(`checks-running-${basename(first.cwd)}`);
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
      await ui.shot("foglio-create-and-start");
      // At work for a while, as a real Builder: Plyloft doesn't take a turn
      // that ends within a second of the start for one.
      ui.control("turn-ms", 3000);
      const began = Date.now();
      await ui.press("Create and start", "button");

      const builders = () => sessionsOf(ui.log(), "claude").filter((e) => e.at >= began).map((s) => ({ ...s, title: titles.find((t) => submittedBy(ui.log(), s.pid, s.at).some((m) => m.text.includes(t))) })); // from its start: Windows gives a number again
      await until("two Builders", 90, () => builders().filter((b) => b.title).length === 2);
      const [first, second] = builders();
      check(first.title === titles[0] && second.title === titles[1], `the cards started as ${first.title}, ${second.title}`);
      // One has work to check: nobody presses Finish and check.
      ui.commit(first, "a pretend change");
      await sleep(6000);
      check(builders().length === 2, "a third card started while two were at work");
      ui.say("The first two started in order; the third waits.");

      // Plyloft takes a turn for over only 1 s or more after the start.
      const card = basename(first.cwd);
      const cards = await app.call("app.state", { kind: "board", workspace: WORKSPACE });
      const { startedAt } = (cards.cards ?? cards).find((c) => c.id === card)?.builder ?? {};
      const turn = async () => {
        const { turnIdle, turnIdleAt } = (await app.call("ui.builders"))[card] ?? {};
        ui.say(`${Math.round((Date.now() - startedAt) / 1000)} s after the first Builder's start the window has ${turnIdleAt == null ? "seen no end of its turn" : `its turn's end at ${turnIdleAt - startedAt} ms`} (at its prompt: ${turnIdle}).`);
      };
      await turn();
      const checks = await until("the first card's checks", 120, () => ui.checksRunning(first)).then(() => true, () => false);
      await turn();
      check(checks, "the checks of the first card didn't begin by themselves");
      ui.say("The first card's checks began without a press.");

      await openConnect(ui);
      await ui.shot("card-in-corso");
      await ui.press("Stop", "button");
      await ui.expectText("Paused: you stopped it");
      await app.quit();
      for (const b of [first, second]) ui.forget(`checks-running-${basename(b.cwd)}`);
      const again = Date.now();
      await app.start();
      await openConnect(ui);
      await ui.expectText("Paused: you stopped it");
      await nothingHappens(ui, again, 8, "After the restart");
      await ui.shot("card-in-pausa-dopo-riavvio");
      await ui.press("Resume", "button");
      const third = await until("the third card", 90, () => builders().find((b) => b.at >= again && b.title));
      check(third.title === titles[2], `Resume started ${third.title}`);
      await sleep(5000);
      check(builders().filter((b) => b.at >= again).length === 1, "Resume opened a card that was half way");
      ui.say("Resume started the third card, and left the two others to the person.");
    },
  },
  {
    name: "run-held",
    about: "The chats of a team open one at a time. One asks to trust its folder: it is held alone, nothing is typed there, the others go on, and once the person answered it gets its message once.",
    connect: true,
    async run({ ui }) {
      const began = await startTeam(ui, `${TASK} two`, { reviewer: "None" });
      const [lead] = await until("the first chat", 90, () => chatsSince(ui, began).length > 0 && chatsSince(ui, began));
      ui.control("next-screen", "trust");
      const held = await until("the chat that asks", 120, () => ui.log().find((e) => e.event === "screen" && e.screen === "trust"));
      await openConnect(ui);
      await says(ui, "run-why=trust", 60);
      await ui.shot("una-chat-chiede-fiducia");
      const whys = [];
      for (let i = 0; i < 20; i += 1) {
        const why = /run-why=(\w+)/.exec(await ui.tree("run-why="))?.[1] ?? "none";
        if (whys.at(-1) !== why) whys.push(why);
        await sleep(500);
      }
      ui.say(`Why it is held, as the page says it over ten seconds: ${whys.join(" → ")}.`);
      check(whys.at(-1) === "trust", `the chat asks to trust its folder, and the page ends by saying: ${whys.at(-1)}`);
      await until("the other chat's report", 180, () => calls(ui, "report").some((e) => e.pid !== held.pid && e.given.stage === "completed"));
      const all = chatsSince(ui, began);
      check(all.length === 3 && all[0].pid === lead.pid, `${all.length} chats opened`);
      for (let i = 1; i < all.length; i += 1) {
        const before = ui.log().find((e) => e.pid === all[i - 1].pid && e.event === "screen" && e.screen !== "working");
        check(before && before.at < all[i].at, `chat ${i + 1} opened before chat ${i} was there`);
      }
      ui.say(`Opened at ${all.map((s) => new Date(s.at).toTimeString().slice(0, 8)).join(", ")}: one at a time.`);
      check(submittedBy(ui.log(), held.pid).length === 0, "a message went to the chat that asks");
      ui.nothingSince(held.pid, 0, "While it asks to trust the folder");
      ui.say("The task went to the other chat, was done and reported; the one that asks got nothing.");
      const answered = Date.now();
      await ui.screen(held.pid, "prompt");
      await ui.arrivesOnce(held.pid, answered, [TAKES_TASKS], { seconds: 90 });
      await until("the row to go", 60, async () => !(await saysNow(ui, "run-why=trust"))).catch(() => check(false, "the row about the folder stays after the answer"));
    },
  },
  {
    name: "run-stop-writing",
    about: "Stop as a chat comes to its prompt, its first message about to be written, and again as Plyloft wakes a chat. A message and its Enter are one write, so there is no half of one: it went in whole or not at all, and Resume sends each once, never doubled.",
    connect: true,
    async run({ ui }) {
      ui.control("checks-pass", "");
      ui.control("draw-ms", 2500);
      // At its prompt only once the page with Stop is open, however slow that is.
      ui.control("screen", "working");
      const began = await startTeam(ui, `${TASK} two`, { reviewer: "None" });
      const typed = (pid, words) => receivedText(ui, pid, began).includes(words);
      const first = await until("a chat that does the work", 180, () => chatsSince(ui, began)[1], 20);
      await openConnect(ui);
      ui.control("screen", "prompt");
      await stopTeam(ui);
      const stopped = chatsSince(ui, began).length;
      ui.say(`Paused at ${Date.now()}, with ${stopped} chats: started at ${chatsSince(ui, began).map((c) => c.at).join(", ")}.`);
      const before = toldOf(ui, first.pid).length;
      ui.say(before ? "Stop came right after the first message." : "Stop came before the first message.");
      await sleep(8000);
      check(toldOf(ui, first.pid).length <= 1, "after Stop the first message went in more than once");
      check(chatsSince(ui, began).length === stopped, "after Stop another chat opened");
      const halves = ui.log().filter((e) => e.event === "received" && e.text.includes("\x1b[200~") && !ui.log().some((m) => m.event === "submitted" && m.pid === e.pid && m.at >= e.at && m.at <= e.at + 1000));
      check(halves.length === 0, "a message is in a box without its Enter");
      await ui.shot("stop-mentre-scrive");
      await pressRun(ui, "resume");
      const chats = await opened(ui, began, 3);
      for (const c of chats) check(toldOf(ui, c.pid).length === 1, `a chat got ${toldOf(ui, c.pid).length} first messages`);
      noDoubles(ui);

      await openConnect(ui);
      const woken = await until("Plyloft to wake a chat", 120, () => chats.find((s) => typed(s.pid, WOKEN)), 50);
      await stopTeam(ui);
      ui.say(wakesOf(ui, woken.pid).length ? "Stop came right after the wake." : "Stop came before the wake was taken.");
      await sleep(8000);
      await pressRun(ui, "resume");
      await until("the task's report", 240, () => reported(ui, woken.pid, "completed")).catch(() => check(false, "after Resume the task was never done"));
      noDoubles(ui);
      ui.control("draw-ms", 0);
      await says(ui, "run-state=ready", 180);
      check(calls(ui, "report").filter((e) => e.given.stage === "completed").length === 1, "the task was done twice");
      ui.say(`The chat was woken with ${wakesOf(ui, woken.pid).length} messages, none doubled.`);
    },
  },
  {
    name: "run-quit-half",
    about: "Quit with one task half done and the report of the other still unread. After Resume the half task goes on in the same chat and is done once, and each report reaches the orchestrator once.",
    connect: true,
    async run({ app, ui }) {
      ui.control("checks-pass", "");
      const began = await startTeam(ui, `${TASK} one\n${TASK} two`, { reviewer: "None" });
      await until("the three chats", 180, () => chatsSince(ui, began).length === 3);
      const second = chatsSince(ui, began)[2];
      ui.control(`hold-work-${second.pid}`, "");
      const chats = await opened(ui, began, 3);
      const [lead] = named(chats, "lead");
      await until("both tasks given", 60, () => ui.log().some((e) => e.event === "connectEnded" && e.pid === lead.pid && e.part === "starts"));
      ui.control(`screen-${lead.pid}`, "working");
      const other = named(chats, "worker").find((c) => c.pid !== second.pid);
      await until("one task done", 180, () => reported(ui, other.pid, "completed"));
      await until("the other half way", 180, () => reported(ui, second.pid, "accepted"));
      await sleep(15000);
      check(!connectAnswers(ui, "receive").some((e) => json(e).taskReport), "the orchestrator had the report already");
      await openConnect(ui);
      await ui.shot("meta-compito-prima-di-chiudere");
      await app.quit();
      const again = Date.now();
      await app.start();
      await ui.page("Terminals");
      await says(ui, "run=again");
      await ui.shot("riga-dopo-il-riavvio");
      await nothingHappens(ui, again, 6, "After the restart");
      await pressRun(ui, "resume");
      await openConnect(ui);
      await until("the team to be ready", 420, () => saysNow(ui, "run-state=ready")).catch(() => {});
      await ui.shot("meta-compito-ripreso");
      await says(ui, "run-state=ready", 1);
      const reports = connectAnswers(ui, "receive").map(json).filter((m) => m.taskReport?.state === "completed").map((m) => m.taskReport.task);
      check(reports.length === 2 && new Set(reports).size === 2, `the orchestrator got ${reports.length} reports of ${new Set(reports).size} tasks`);
      check(calls(ui, "assign").length === 2, "a task was given again by the orchestrator");
      for (const c of named(chats, "worker")) check(ui.commitsOf(c.cwd, WORK).length === 1, `a task left ${ui.commitsOf(c.cwd, WORK).length} commits`);
      noDoubles(ui);
      ui.say("Two tasks, two commits, two reports read once each.");
    },
  },
  {
    name: "run-reopen",
    about: "After a restart the person puts the team off, reopens the sessions by hand and then presses Resume, and Try again for each: no conversation stands in two terminals, and the task is done once.",
    connect: true,
    async run({ app, ui }) {
      ui.control("checks-pass", "");
      const began = await startTeam(ui, `${TASK} two`, { reviewer: "None" });
      await until("the three chats", 180, () => {
        for (const s of chatsSince(ui, began).slice(1)) ui.control(`hold-work-${s.pid}`, "");
        return chatsSince(ui, began).length === 3;
      });
      const chats = await opened(ui, began, 3);
      await until("the task half way", 180, () => named(chats, "worker").some((c) => reported(ui, c.pid, "accepted")));
      await app.quit();
      const again = Date.now();
      await app.start();
      await ui.page("Terminals");
      await says(ui, "run=again");
      await pressFirst(ui, 'button "Not now');
      await pressFirst(ui, 'button "Reopen');
      await until("the sessions reopened", 120, () => chatsSince(ui, again).length === 3);
      await sleep(5000);
      await ui.shot("riaperte-a-mano");
      await openConnect(ui);
      await ui.shot("squadra-con-chat-riaperte-a-mano");
      await pressRun(ui, "resume");
      // Reopened by hand they are outside Connect: only the person's press
      // closes each and opens its conversation again.
      const byHand = chatsSince(ui, again);
      const pressed = Date.now();
      await until("the page to name them", 150, () => ui.refOf('button "Try again'), 1000);
      await ui.shot("aperte-senza-connect");
      check(chatsSince(ui, pressed).length === 0 && byHand.every((s) => alive(s.pid)), "a chat was closed or opened before the person pressed Try again");
      for (let i = 0; i < 3; i += 1) {
        await pressNeed(ui, "Try again");
        await until("a conversation back with Connect", 60, () => chatsSince(ui, pressed).length > i);
      }
      await until("the ones opened by hand to end", 20, () => byHand.every((s) => !alive(s.pid))).catch(() => check(false, "a chat opened by hand goes on beside the new one"));
      await until("the team to be ready", 240, () => saysNow(ui, "run-state=ready")).catch(() => {});
      await ui.shot("ripresa-dopo-riapertura-a-mano");
      const since = chatsSince(ui, again);
      const ended = (pid) => ui.log().find((e) => e.event === "ended" && e.pid === pid)?.at ?? Infinity;
      for (const s of since) {
        if (WINDOWS) ui.say(`${s.session.slice(0, 8)} in ${s.pid} at ${s.at}, beside: ${s.beside.join(", ") || "none"}.`);
        const twin = WINDOWS ? since.find((o) => o.beside.includes(s.pid)) : since.find((o) => o.pid !== s.pid && o.session === s.session && o.at >= s.at && o.at < ended(s.pid));
        check(!twin, `one conversation stands in two terminals (${s.pid} and ${twin?.pid})`);
      }
      ui.say(`${since.length} terminals opened after the restart for ${new Set(since.map((s) => s.session)).size} conversations, never two at once for one.`);
      await says(ui, "run-state=ready", 1);
      for (const c of named(chats, "worker")) check(ui.commitsOf(c.cwd, WORK).length <= 1, "a task was done twice");
    },
  },
  {
    name: "run-silent",
    about: "A chat that is woken and doesn't answer: Plyloft wakes it once more after three minutes, then says that the task got no answer.",
    connect: true,
    async run({ ui }) {
      const began = await startTeam(ui, `${TASK} two`, { reviewer: "None" });
      await until("the three chats", 180, () => {
        for (const s of chatsSince(ui, began).slice(1)) ui.control(`silent-${s.pid}`, "");
        return chatsSince(ui, began).length === 3;
      });
      const chats = await opened(ui, began, 3);
      const woken = await until("the first wake", 90, () => named(chats, "worker").find((c) => wakesOf(ui, c.pid).length === 1));
      const wakes = () => wakesOf(ui, woken.pid);
      await until("the second wake", 330, () => wakes().length === 2, 500).catch(() => check(false, "no second wake in five and a half minutes"));
      const wait = (wakes()[1].at - wakes()[0].at) / 1000;
      check(wait >= 170 && wait <= 240, `the second wake came after ${Math.round(wait)} s`);
      await openConnect(ui);
      await says(ui, "run-what=noAnswer", 330);
      await ui.shot("compito-senza-risposta");
      const told = (Date.now() - wakes()[1].at) / 1000;
      check(wakes().length === 2, `it was woken ${wakes().length} times`);
      ui.say(`Second wake after ${Math.round(wait)} s, “A task got no answer” ${Math.round(told)} s later; two wakes in all.`);
    },
  },
  {
    name: "run-versions",
    about: "A version of Claude not proved here: the team starts only once the person ticked it, and works with it. A chat that opens with a newer one than the ticked is held, gets no message and isn't woken.",
    connect: true,
    async run({ app, ui }) {
      await app.quit();
      ui.control("version-claude", "2.1.999");
      ui.control("checks-pass", "");
      await app.start();
      let waited = false;
      const began = await startTeam(ui, `${TASK} two`, { reviewer: "None", before: async () => {
        await says(ui, "run=trial-Claude");
        waited = /\(.*disabled/.test((await rowOf(ui, "run=start")) ?? (await ui.tree('button "Start team')));
        await ui.shot("versione-da-spuntare");
        const ref = refIn(await rowOf(ui, "run=trial-Claude")) ?? await ui.refOf('checkbox "Use Claude Code 2.1.999');
        await ui.app.call("ui.click", { ref });
      } });
      check(waited, "the sheet doesn't wait for the tick");
      await until("two chats", 180, () => chatsSince(ui, began).length === 2);
      await until("the second chat to be known", 60, () => submittedBy(ui.log(), chatsSince(ui, began)[1].pid).length > 0);
      ui.control("version-claude", "2.2.0");
      await until("the third chat", 180, () => chatsSince(ui, began).length === 3);
      const third = chatsSince(ui, began)[2];
      await until("the task done by the other chat", 240, () => calls(ui, "report").some((e) => e.given.stage === "completed"));
      check(!reported(ui, third.pid, "completed"), "the chat with the newer version did the task");
      await openConnect(ui);
      await says(ui, "run-why=trial", 60);
      await ui.shot("versione-nuova-trattenuta");
      check(submittedBy(ui.log(), third.pid).length === 0, "a message went to the chat with the newer version");
      ui.say("The ticked version worked and was woken; the newer one, not ticked, got nothing.");
    },
  },
  {
    name: "run-reload",
    about: "The window loads again while the team opens: no place gets a second chat, nobody is told twice, and the team still gets to its end.",
    connect: true,
    async run({ ui }) {
      ui.control("checks-pass", "");
      // The third opens once the second was told its part: not before the reload.
      ui.control("screen", "working");
      const began = await startTeam(ui, `${TASK} two`, { reviewer: "None" });
      await until("the second chat to start", 180, () => chatsSince(ui, began).length >= 2, 30);
      ui.say(`${chatsSince(ui, began).length} chats were open when the window loaded again.`);
      ui.control("screen", "prompt");
      await reload(ui);
      await ui.shot("dopo-il-ricaricamento");
      await sleep(60000);
      await openConnect(ui);
      await ui.shot("un-minuto-dopo-il-ricaricamento");
      const live = chatsSince(ui, began).filter((s) => alive(s.pid));
      ui.say(`${chatsSince(ui, began).length} chats were opened, ${live.length} are open: ${live.map((s) => partOf(ui, s) ?? "no message").join(", ")}.`);
      check(live.length <= 3, `${live.length} chats are open for three places`);
      for (const s of live) check(toldOf(ui, s.pid).length <= 1, "a chat was told its part twice");
      check(new Set(live.map((s) => s.session)).size === live.length, "one conversation is open twice");
      check(new Set(live.map((s) => s.cwd)).size === live.length, "two chats work in one folder");
      await until("the team to be ready", 240, () => saysNow(ui, "run-state=ready")).catch(() => check(false, "four minutes after the window was loaded again the team isn't ready"));
      check(calls(ui, "assign").length === 1, `the task was given ${calls(ui, "assign").length} times`);
    },
  },
  {
    name: "run-off-in-check",
    about: "Turn off while a task is being checked, then, in a new team, quit while one is: the check ends at once and no process stays.",
    connect: true,
    async run({ app, ui }) {
      const toCheck = async () => {
        const began = await startTeam(ui, `${TASK} two`, { reviewer: "None" });
        await until("the check", 300, () => chatsSince(ui, began).some((s) => partOf(ui, s) === "worker" && running(ui, basename(s.cwd))));
        check(checkers().length > 0, "the check has no process to look at");
        return began;
      };
      const began = await toCheck();
      await openConnect(ui);
      if (!(await ui.refOf('button "Turn off"'))) await pressRun(ui, "map");
      await ui.press("Turn off", "button");
      await ui.shot("spegnere-durante-un-controllo");
      const off = Date.now();
      await ui.press("Clear and turn off", "button");
      await until("the check to end", 15, () => checkers().length === 0).catch(() => check(false, `15 s after Turn off the check still runs: ${checkers().join("; ")}`));
      ui.say(`The check ended ${((Date.now() - off) / 1000).toFixed(1)} s after Turn off.`);
      await nothingHappens(ui, Date.now(), 5, "After Turn off");
      check(chatsSince(ui, began).every((s) => alive(s.pid)), "Turn off closed a chat");
      for (const s of chatsSince(ui, began)) ui.forget(`checks-running-${basename(s.cwd)}`);

      await toCheck();
      const seconds = await app.quit();
      await sleep(1500);
      check(checkers().length === 0, `a check outlived Plyloft: ${checkers().join("; ")}`);
      const left = app.leftovers();
      check(left.length === 0, `still running after the quit: ${left.map((p) => p.command).join("; ")}`);
      ui.say(`Quit in ${seconds.toFixed(1)} s in the middle of a check; nothing left.`);
    },
  },
  {
    name: "run-reload-working",
    about: "The window loads again while the team works: its line and Stop are there, a chat without a tile is named, and Open again ends its old terminal and opens the same conversation, which goes on with its task.",
    connect: true,
    async run({ ui }) {
      ui.control("checks-pass", "");
      const began = await startTeam(ui, `${TASK} two`, { reviewer: "None" });
      await until("the three chats", 180, () => {
        for (const s of chatsSince(ui, began).slice(1)) ui.control(`hold-work-${s.pid}`, "");
        return chatsSince(ui, began).length === 3;
      });
      const chats = await opened(ui, began, 3);
      const busy = await until("the task half way", 120, () => named(chats, "worker").find((c) => reported(ui, c.pid, "accepted")));
      await reload(ui);
      await openConnect(ui);
      await until("Stop after the reload", 30, async () => (await rowOf(ui, "run=stop")) || ui.refOf('button "Stop"')).catch(() => check(false, "after the reload the page has no Stop"));
      await ui.shot("ricaricata-mentre-lavora");
      const again = Date.now();
      for (let i = 0; i < 3; i += 1) {
        await pressNeed(ui, "Open again");
        await until("a conversation back", 120, () => chatsSince(ui, again).length > i);
      }
      const back = chatsSince(ui, again);
      check(back.every((s) => s.resumed && chats.some((c) => c.session === s.session && c.cwd === s.cwd)), "Open again opened another conversation");
      await until("the old terminals to end", 20, () => chats.every((c) => !alive(c.pid))).catch(() => check(false, "an old terminal goes on beside the new one"));
      onePerPlace(ui, began, 3);
      await until("the team to be ready", 420, () => saysNow(ui, "run-state=ready")).catch(() => {});
      await ui.shot("riaperte-e-pronta");
      await says(ui, "run-state=ready", 1);
      check(calls(ui, "assign").length === 1, "the task was given again");
      check(ui.commitsOf(busy.cwd, WORK).length === 1, `the task left ${ui.commitsOf(busy.cwd, WORK).length} commits`);
      noDoubles(ui);
    },
  },
  {
    name: "run-clear",
    about: "The person clears one of the team's chats, then Stop and Resume: the team's own conversation comes back in a new terminal, not the one the old tile went on to.",
    connect: true,
    async run({ ui }) {
      const began = await startTeam(ui, `${TASK} two`, { reviewer: "None" });
      await until("the three chats", 180, () => {
        for (const s of chatsSince(ui, began).slice(1)) ui.control(`hold-work-${s.pid}`, "");
        return chatsSince(ui, began).length === 3;
      });
      const chats = await opened(ui, began, 3);
      const busy = await until("the task half way", 120, () => named(chats, "worker").find((c) => reported(ui, c.pid, "accepted")));
      const idle = named(chats, "worker").find((c) => c !== busy);
      ui.control(`clear-${idle.pid}`, "");
      const cleared = await until("the cleared chat", 20, () => ui.log().find((e) => e.event === "cleared" && e.pid === idle.pid));
      await sleep(5000);
      await openConnect(ui);
      await ui.shot("dopo-clear");
      await stopTeam(ui);
      const again = Date.now();
      await pressRun(ui, "resume");
      const back = await until("the team's conversation", 120, () => chatsSince(ui, again).find((s) => s.session === idle.session)).catch(() => check(false, "the team's own conversation didn't come back"));
      check(back.resumed && back.pid !== idle.pid && back.cwd === idle.cwd, "it came back elsewhere, or in the cleared terminal");
      await sleep(8000);
      await ui.shot("dopo-clear-ripresa");
      check(chatsSince(ui, again).length === 1, `${chatsSince(ui, again).length} terminals were started`);
      check(!submittedBy(ui.log(), idle.pid).some((m) => m.at > cleared.at), "Plyloft typed into the cleared conversation");
      ui.say("The conversation of the place came back once; the cleared one was left alone.");
    },
  },
  {
    name: "run-slow",
    about: "A chat takes longer than Plyloft waits for it: it is held, and Try again takes that same terminal once it is there, never a second one.",
    connect: true,
    async run({ ui }) {
      const began = await startTeam(ui, `${TASK} two`, { reviewer: "None" });
      await until("the first chat", 90, () => chatsSince(ui, began).length > 0);
      ui.control("next-screen", "blank");
      const slow = await until("the slow chat", 120, () => ui.log().find((e) => e.event === "screen" && e.screen === "blank"));
      await openConnect(ui);
      // Its 90 s count only while the window is seen, and run slower behind others.
      await until("it to be held", 200, () => ui.refOf('button "Try again'), 1000).catch(async () => {
        await ui.shot("chat-lenta-pagina");
        await pressRun(ui, "map");
        await sleep(1500);
        await ui.shot("chat-lenta-mappa");
        const rows = (await ui.tree()).split("\n").filter((l) => /Waits for its turn|Opening|Getting Plyloft|working\. Plyloft|can.t tell|didn.t open|No task|At its prompt|Working|Starting/.test(l)).map((l) => l.trim());
        check(false, `the page never says that a chat hasn't drawn anything for ${Math.round((Date.now() - slow.at) / 1000)} s; the map says: ${rows.join(" | ")}`);
      });
      ui.say(`Held ${Math.round((Date.now() - slow.at) / 1000)} s after it started.`);
      await ui.shot("chat-lenta-trattenuta");
      await pressNeed(ui, "Try again");
      await sleep(6000);
      const place = () => chatsSince(ui, began).filter((s) => s.cwd === ui.log().find((e) => e.event === "started" && e.pid === slow.pid).cwd);
      check(place().length === 1, `${place().length} terminals for one place after Try again`);
      const ready = Date.now();
      await ui.screen(slow.pid, "prompt");
      await ui.arrivesOnce(slow.pid, ready, [TAKES_TASKS], { seconds: 90 });
      check(place().length === 1 && alive(slow.pid), "the slow chat was opened a second time");
      check(chatsSince(ui, began).length === 3, `${chatsSince(ui, began).length} terminals were started for three places`);
    },
  },
  {
    name: "cards-stop-at-start",
    about: "Create and start, then Stop in the moment a card starts: no Builder opens after it, and the card goes back to waiting.",
    connect: true,
    async run({ ui }) {
      const titles = ["First step", "Second step", "Third step"];
      const { lead, terminal } = await linkTwo(ui);
      await say(ui, terminal.lead, `${ORCHESTRATES} Use ply_connect peers once.`);
      await until("the orchestrator's first look", 30, () => ui.log().some((e) => e.event === "connectEnded" && e.pid === lead.pid));
      await say(ui, terminal.lead, `${PROPOSE} ${titles.join(" | ")}`);
      await until("the proposal", 30, () => connectAnswers(ui, "propose_cards").length === 1);
      await openConnect(ui);
      await pressFirst(ui, 'button "Team');
      await pressFirst(ui, 'button "Review');
      await ui.expectText("Create and start");
      const began = Date.now();
      await ui.press("Create and start", "button");
      await until("Stop", 20, () => ui.click("Stop", "button").then(() => true, () => false), 20);
      const pressed = Date.now();
      await ui.expectText("Paused: you stopped it");
      await ui.shot("card-fermate-all-avvio");
      await sleep(12000);
      const late = sessionsOf(ui.log(), "claude").filter((e) => e.at >= pressed + 1500);
      const all = sessionsOf(ui.log(), "claude").filter((e) => e.at >= began);
      ui.say(`Stop came ${pressed - began} ms after the press; ${all.length} Builders opened in all, ${late.length} well after Stop.`);
      check(late.length === 0, `${late.length} Builders opened after Stop`);
      await ui.press("Resume", "button");
      await until("two Builders at work", 90, () => sessionsOf(ui.log(), "claude").filter((e) => e.at >= began).length === 2).catch(() => check(false, "after Resume the cards don't start"));
    },
  },
  ...(WINDOWS ? ["minimised", "covered", "closed"].map(unseen) : []),
  ...[["run-clock", 1000], ["run-clock-fast", 150], ["run-printing", 150, null, true], ["run-narrow", 1000, null, false, true], ...(WINDOWS ? [["run-clock-closed", 1000, "closed"]] : [])].map(clocks),
];
