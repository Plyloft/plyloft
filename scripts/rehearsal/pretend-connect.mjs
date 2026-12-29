// What the pretend CLI does with Connect's tools: the two parts of a team, by
// rote. It talks to the tool server Plyloft gave this launch as the real CLIs
// do, one call at a time, and writes down each call and its answer. No AI: a
// chat takes its part only from the message the person sends it.
import { spawn } from "node:child_process";
import { basename } from "node:path";
import { playRun, runPartOf } from "./pretend-run.mjs";

/** The words of the person's two messages (src/lib/connectTeam.ts) that give a
 *  chat its part, and the one that gives the orchestrator work. */
export const TAKES_TASKS = "I allow this chat to take tasks from my orchestrator in Plyloft.";
export const ORCHESTRATES = "You are the orchestrator of my chats in Plyloft.";
export const HAVE_IT_DONE = "PRETEND TASK:";
/** The one that has it propose cards: a title a line. */
export const PROPOSE = "PRETEND CARDS:";
export const DONE = "PRETEND report: the task is done.";

/** The part a message gives, or null. */
export function partOf(text) {
  // A team Plyloft started: its messages also hold the words below.
  const run = runPartOf(text);
  if (run) return run;
  if (text.includes(TAKES_TASKS)) return "worker";
  if (text.includes(ORCHESTRATES)) return "orchestrator";
  if (text.includes(PROPOSE)) return "proposes";
  return text.includes(HAVE_IT_DONE) ? "assigns" : null;
}

/** Plyloft's Connect server among Claude's arguments, or null. Nothing else
 *  is ever started from them. */
export function connectServer(args) {
  try {
    const { mcpServers } = JSON.parse(args[args.lastIndexOf("--mcp-config") + 1]);
    const { command, args: given } = mcpServers.ply_connect;
    return basename(command).replace(/\.exe$/i, "") === "ply-mcp" && given[0] === "--connect" && given.length === 2 ? { command, args: given } : null;
  } catch {
    return null;
  }
}

/** The tool server of one launch. `call` answers what the tool said. */
export function openTools(server, { log = () => {}, start = spawn } = {}) {
  const child = start(server.command, server.args, { stdio: ["pipe", "pipe", "ignore"] });
  const waiting = new Map();
  let held = "";
  let ids = 0;
  let over = false;
  const end = () => {
    over = true;
    for (const { reject } of waiting.values()) reject(new Error("the Connect server ended"));
    waiting.clear();
  };
  child.on("error", end);
  child.on("exit", end);
  child.stdin.on("error", () => {});
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    const lines = (held + chunk).split("\n");
    held = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      const m = JSON.parse(line);
      const asked = waiting.get(m.id);
      if (!asked) continue; // Its progress, while a call waits.
      waiting.delete(m.id);
      if (m.error) asked.reject(new Error(m.error.message));
      else asked.resolve(m.result);
    }
  });
  const say = (m) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
  const ask = (method, params) => new Promise((resolve, reject) => {
    if (over) return reject(new Error("the Connect server ended"));
    const id = (ids += 1);
    waiting.set(id, { resolve, reject });
    return say({ id, method, params });
  });
  const ready = ask("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "pretend", version: "1" } }).then(() => say({ method: "notifications/initialized" }));
  ready.catch(() => {});
  return {
    async call(tool, given = {}) {
      await ready;
      log("connect", { tool, given });
      const result = await ask("tools/call", { name: tool, arguments: given });
      const text = result.content?.[0]?.text ?? "";
      log("connectAnswer", { tool, ok: !result.isError, text: text.slice(0, 4000) });
      if (result.isError) throw new Error(text);
      try {
        return JSON.parse(text);
      } catch {
        return { text };
      }
    },
    close: () => child.stdin.end(),
  };
}

/** Takes tasks until the tools say stop: only from a chat marked to give them. */
export async function work(tools) {
  const { links } = await tools.call("peers");
  for (;;) {
    const got = await tools.call("receive");
    if (got.kind !== "task") continue;
    const allowed = links.some((l) => l.id === got.from && l.assignsTasks === true);
    await tools.call("report", { request: got.request, stage: allowed ? "accepted" : "declined", text: allowed ? "PRETEND report: starting." : "PRETEND report: not from my orchestrator." });
    if (allowed) await tools.call("report", { request: got.request, stage: "completed", text: DONE });
  }
}

/** Gives `task` to every chat that takes tasks and collects each end. */
export async function assign(tools, task) {
  const { links } = await tools.call("peers");
  const to = links.filter((l) => l.takesTasks === true).map((l) => l.id);
  if (!to.length) throw new Error("no chat takes tasks");
  const { tasks } = await tools.call("assign", { to: to.join(","), text: task });
  const open = new Set(tasks.map((t) => t.task));
  while (open.size) {
    const { taskReport } = await tools.call("receive");
    if (taskReport && taskReport.state !== "accepted") open.delete(taskReport.task);
  }
  return tools.call("tasks");
}

/** Plays `part`; `text` is the person's message, `told(name)` whether the
 *  scenario asked this chat for something. Ends when the turn would. */
export async function play(part, tools, text, told = () => false) {
  if (part === "worker") return work(tools);
  if (part === "orchestrator") return tools.call("peers");
  if (part === "proposes") {
    const titles = text.slice(text.indexOf(PROPOSE) + PROPOSE.length).split("|").map((t) => t.trim());
    return tools.call("propose_cards", { cards: titles.map((title) => ({ title, text: `A pretend card: ${title}.` })) });
  }
  if (part !== "assigns") return playRun(part, tools, text, { told });
  return assign(tools, text.slice(text.indexOf(HAVE_IT_DONE) + HAVE_IT_DONE.length).trim());
}
