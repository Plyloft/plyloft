// What the pretend CLI does in a team Plyloft started itself: an
// orchestrator, the chats that do the work and a reviewer, by rote. No AI.
// Unlike the chats of pretend-connect.mjs they end their turn, and go on when
// Plyloft wakes them. Each works in the copy it was opened in.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GIT } from "./windows.mjs";

/** Words of the messages Plyloft types (src/lib/teamRunWords.ts, waking.rs). */
export const STARTED = "I started this team in Plyloft, with limits I chose";
export const REVIEWS = "this chat reviews the others' work";
export const AGAIN = "Plyloft opened my team again after a pause.";
export const WOKEN = "Plyloft woke this chat because something waits for it in Connect.";
/** Words of what Plyloft sends back to a chat (connect/run/after.rs). */
export const CHECKS_FAILED = "The project's checks fail on the work of your last task.";
export const FOUND = "Another chat of this team reviewed the work of your last task and found something to fix.";
export const COMMIT = "some of your changes aren't in a commit";

/** One line of the goal for each task. One with FAULTY goes wrong twice: the
 *  checks fail on it, then the reviewer finds it isn't finished. */
export const TASK = "PRETEND RUN TASK:";
export const FAULTY = "FAULTY";
export const WORK = "work.txt";
/** What the work says; scripts/verify.sh of the sandbox fails on the first. */
export const [BROKEN, UNFINISHED, FINISHED] = ["BROKEN", "UNFINISHED", "FINISHED"];

/** What a message is in such a team, or null. */
export function runPartOf(text) {
  if (text.includes(WOKEN)) return "woken";
  if (text.includes(AGAIN)) return "again";
  if (!text.includes(STARTED)) return null;
  return text.includes("You are the orchestrator of my chats in Plyloft.") ? "starts" : "joins";
}

const git = (cwd, ...args) => execFileSync(GIT, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** Leaves the work as the task asks, in one commit of its own. */
export function doWork(text, cwd) {
  const file = join(cwd, WORK);
  if (!text.includes(COMMIT)) {
    const next = text.includes(CHECKS_FAILED) ? UNFINISHED : text.includes(FOUND) || !text.includes(FAULTY) ? FINISHED : BROKEN;
    const now = `${next}\n`;
    // Given once more after a restart: what is there already isn't done twice.
    if (existsSync(file) && readFileSync(file, "utf8") === now) return `PRETEND report: ${next} was there already.`;
    writeFileSync(file, now);
  }
  git(cwd, "add", "--", WORK);
  git(cwd, "commit", "-q", "-m", `pretend: ${readFileSync(file, "utf8").trim()}`);
  return `PRETEND report: ${readFileSync(file, "utf8").trim()}.`;
}

/** Reads the changes the review names, and nothing else. */
export function doReview(text, cwd) {
  const range = /git diff ([0-9a-f]{7,64})\.\.([0-9a-f]{7,64})\b/.exec(text);
  if (!range) return { stage: "blocked", text: "PRETEND report: no commits to read." };
  const added = git(cwd, "diff", `${range[1]}..${range[2]}`).split("\n").filter((l) => /^\+[^+]/.test(l));
  return added.some((l) => l.includes(UNFINISHED))
    ? { stage: "completed", verdict: "changes", text: `PRETEND finding: ${WORK} says ${UNFINISHED}.` }
    : { stage: "completed", verdict: "approve", text: "PRETEND report: nothing to fix." };
}

/** Collects what waits, then ends the turn: `receive` says when nothing does. */
async function collect(tools, cwd, told) {
  const { links } = await tools.call("peers");
  for (let i = 0; i < 20; i += 1) {
    const got = await tools.call("receive");
    if (!got.request) return;
    if (got.kind !== "task") continue; // A report: read, as an orchestrator does.
    const { request, untrustedText: text } = got;
    if (!links.some((l) => l.id === got.from && l.assignsTasks === true)) {
      await tools.call("report", { request, stage: "declined", text: "PRETEND report: not from my orchestrator." });
      continue;
    }
    await tools.call("report", { request, stage: "accepted", text: "PRETEND report: starting." });
    while (told("hold-work")) await new Promise((resolve) => setTimeout(resolve, 200));
    const end = got.review ? doReview(text, cwd) : { stage: "completed", text: doWork(text, cwd) };
    await tools.call("report", { request, ...end });
  }
  throw new Error("something new waited twenty times in one turn");
}

/** One task each, in order. Who only reviews refuses, and the next is asked. */
async function giveOut(tools, goal) {
  const { links } = await tools.call("peers");
  // One that waits for the person gets nothing, as the message says.
  const free = links.filter((l) => l.takesTasks === true && !["asksPerson", "usageLimit"].includes(l.state)).map((l) => l.id);
  const tasks = goal.split("\n").filter((l) => l.startsWith(TASK)).map((l) => l.slice(TASK.length).trim());
  for (const text of tasks) {
    let given = false;
    while (!given && free.length) {
      const to = free.shift();
      given = await tools.call("assign", { to, text }).then(() => true, (error) => {
        if (/only reviews/.test(error.message)) return false;
        throw error;
      });
    }
    if (!given) throw new Error(`no chat took “${text}”`);
  }
}

/** Plays one turn of such a team. Ends when the turn would. */
export async function playRun(part, tools, text, { cwd = process.cwd(), told = () => false } = {}) {
  if (part === "starts") return giveOut(tools, text);
  if (part === "woken") return told("silent") ? undefined : collect(tools, cwd, told);
  await tools.call("peers");
  // Opened again: an orchestrator reads its tasks first and assigns none twice.
  if (part === "again" && text.includes("ply_connect tasks")) await tools.call("tasks");
  return undefined;
}
