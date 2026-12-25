// PRETEND GitHub CLI for the local rehearsal (docs/app-tester/DESIGN.md, "The
// rehearsal"). No network, no account: one repository of issues in a file of
// the rehearsal's own folder. Only what a GitHub Issues board asks is
// answered; anything else fails and is written down.
//
// In <root>/control:
//   gh-issues.json  the issues
//   gh-hold         while it exists, a new issue is being made: GitHub's slow
//                   answer, for as long as the scenario needs
//   log.jsonl       each call: event `gh`, `args`, `ok`
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { refusal } from "./pretend-cli.mjs";

export const LOGIN = "pretend-person";
export const REPO = "pretend/board";

const now = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");
const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** `--name value` pairs and the rest. A flag of `bare` takes no value. */
export function parseGh(args, bare = ["--force", "--active"]) {
  const words = [];
  const options = {};
  for (let i = 0; i < args.length; i += 1) {
    if (!args[i].startsWith("-")) words.push(args[i]);
    else if (bare.includes(args[i])) options[args[i]] = [true];
    else (options[args[i]] ??= []).push(args[(i += 1)] ?? "");
  }
  return { words, options };
}

/** Every open question a board asks by GraphQL: the asked issues, who wrote
 *  them, nobody's edits, assignments or pull requests. */
function graphql(fields, issues) {
  const query = fields.find((f) => f.startsWith("query="))?.slice(6) ?? "";
  const field = (name) => fields.find((f) => f.startsWith(`${name}=`))?.slice(name.length + 1);
  if (query.includes("mutation")) return null;
  if (`${field("owner")}/${field("name")}` !== REPO) return null;
  const facts = (number) => {
    const issue = issues.find((i) => i.number === number);
    return issue ? { number, state: issue.state, authorAssociation: "OWNER", editor: null, lastEditedAt: null, timelineItems: { nodes: [] }, closedByPullRequestsReferences: { nodes: [] } } : null;
  };
  const repository = { defaultBranchRef: { name: "main" } };
  for (const [, name, number] of query.matchAll(/(i\d+):issue\(number:(\d+)\)/g)) repository[name] = facts(Number(number));
  if (field("number")) repository.issue = facts(Number(field("number")));
  return { data: { repository } };
}

/** One call: its answer and the issues after it, or an error. */
export function answer(args, { issues, input = "" }) {
  const { words, options } = parseGh(args);
  const one = (name) => options[name]?.at(-1);
  const all = (name) => (options[name] ?? []).flatMap((v) => v.split(","));
  const no = (error) => ({ error });
  const said = (out, after = issues) => ({ out, issues: after });
  const [what, how, which] = words;

  if (args[0] === "--version") return said("gh version 2.90.0 (2026-01-01) PRETEND");
  if (what === "auth" && how === "status") return said(JSON.stringify({ hosts: { "github.com": [{ state: "success", active: true, host: "github.com", login: LOGIN, tokenSource: "pretend", scopes: "repo, read:org", gitProtocol: "https" }] } }));
  if (what === "api" && how === "user") return said(one("--jq") === ".login" ? LOGIN : JSON.stringify({ login: LOGIN, id: 1, name: "Pretend Person" }));
  if (what === "api" && how === `users/${LOGIN}`) return said("1");
  if (what === "api" && how === "graphql") {
    const found = graphql([...(options["-f"] ?? []), ...(options["-F"] ?? [])], issues);
    return found ? said(JSON.stringify(found)) : no("not a question the pretend GitHub answers");
  }
  if (what === "api" && how === `repos/${REPO}` && !options["-X"] && !options["--method"]) {
    const repo = { full_name: REPO, private: true, default_branch: "main", permissions: { admin: true, push: true, pull: true } };
    const asked = one("--jq");
    if (!asked) return said(JSON.stringify(repo));
    // The paths Plyloft asks for, one a line as jq prints them.
    const values = asked.split(",").map((path) => path.trim().split(".").filter(Boolean).reduce((v, key) => v?.[key], repo));
    return values.some((v) => v === undefined || typeof v === "object") ? no("a jq filter the pretend GitHub doesn't know") : said(values.join("\n"));
  }
  if (!["issue", "label"].includes(what) || one("--repo") !== REPO) return no("not a repository or a command the pretend GitHub knows");
  if (what === "label") return how === "create" ? said("") : no("only labels are created");

  if (how === "list") {
    const state = (one("--state") ?? "open").toUpperCase();
    return said(JSON.stringify(issues.filter((i) => state === "ALL" || i.state === state).sort((a, b) => b.number - a.number).slice(0, Number(one("--limit") ?? 30))));
  }
  if (how === "create") {
    const at = now();
    const number = issues.length + 1;
    const issue = { number, title: one("--title") ?? "", body: input, assignees: [], labels: all("--label").map((name) => ({ name })), state: "OPEN", stateReason: "", updatedAt: at, createdAt: at, author: { login: LOGIN } };
    return said(`https://github.com/${REPO}/issues/${number}`, [...issues, issue]);
  }
  const issue = issues.find((i) => i.number === Number(which));
  if (!issue) return no(`GraphQL: Could not resolve to an issue or pull request with the number of ${which}. (repository.issue)`);
  const changed = (more) => said("", issues.map((i) => (i === issue ? { ...i, ...more, updatedAt: now() } : i)));
  if (how === "view") return said(JSON.stringify(issue));
  if (how === "close") return changed({ state: "CLOSED", stateReason: "COMPLETED" });
  if (how === "comment") return said("");
  if (how === "edit") {
    const swap = (list, key, add, remove) => [...list.filter((x) => !remove.includes(x[key]) && !add.includes(x[key])), ...add.map((v) => ({ [key]: v }))];
    const me = (logins) => logins.map((l) => (l === "@me" ? LOGIN : l));
    return changed({
      title: one("--title") ?? issue.title,
      body: options["--body-file"] ? input : issue.body,
      labels: swap(issue.labels, "name", all("--add-label"), all("--remove-label")),
      assignees: swap(issue.assignees, "login", me(all("--add-assignee")), me(all("--remove-assignee"))),
    });
  }
  return no(`the pretend GitHub has no "issue ${how}"`);
}

export function readIssues(control) {
  try {
    return JSON.parse(readFileSync(join(control, "gh-issues.json"), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

/** One call at a time over the file: two of Plyloft's may come together. */
function alone(control, act) {
  const turn = join(control, "gh-turn");
  for (let tries = 0; ; tries += 1) {
    try {
      mkdirSync(turn);
      break;
    } catch (error) {
      if (error.code !== "EEXIST" || tries > 500) throw error;
      wait(20);
    }
  }
  try {
    return act();
  } finally {
    rmdirSync(turn);
  }
}

function main() {
  const args = process.argv.slice(2);
  const why = refusal(process.env);
  if (why) {
    process.stderr.write(`PRETEND gh refused: ${why}. It is only for scripts/rehearsal.\n`);
    process.exit(97);
  }
  const control = join(process.env.PLYLOFT_PRETEND_ROOT, "control");
  const input = args.some((a, i) => a === "--body-file" && args[i + 1] === "-") ? readFileSync(0, "utf8") : "";
  const log = (event, more = {}) => appendFileSync(join(control, "log.jsonl"), `${JSON.stringify({ at: Date.now(), vendor: "gh", pid: process.pid, event, args: args.map((a) => a.slice(0, 300)), ...more })}\n`);
  if (args[0] === "issue" && args[1] === "create" && existsSync(join(control, "gh-hold"))) {
    log("ghHeld");
    while (existsSync(join(control, "gh-hold"))) wait(50);
  }
  const { out, issues, error } = alone(control, () => {
    const before = readIssues(control);
    const answered = answer(args, { issues: before, input });
    if (answered.issues && answered.issues !== before) {
      const file = join(control, "gh-issues.json");
      writeFileSync(`${file}.new`, JSON.stringify(answered.issues, null, 2));
      renameSync(`${file}.new`, file);
    }
    return answered;
  });
  log("gh", { ok: !error });
  if (error) {
    process.stderr.write(`PRETEND gh: ${error}\n`);
    process.exit(1);
  }
  if (out) console.log(out);
}

if (basename(process.argv[1] ?? "") === "pretend-gh.mjs") main();
