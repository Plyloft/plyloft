// The pretend GitHub, the pretend team and the small window of the rehearsal,
// in the normal gate (scripts/ppvp.sh). No app, no screen, no network.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createPublicKey, verify } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import * as windows from "./windows.mjs";
import { fileURLToPath } from "node:url";
import { alive, until } from "./app.mjs";
import * as lib from "./lib.mjs";
import { pretendPlan } from "./plan.mjs";
import { assign, connectServer, DONE, HAVE_IT_DONE, ORCHESTRATES, partOf, TAKES_TASKS, work } from "./pretend-connect.mjs";
import { answer, LOGIN, parseGh, readIssues, REPO } from "./pretend-gh.mjs";
import { AGAIN, BROKEN, CHECKS_FAILED, COMMIT, doReview, doWork, FAULTY, FINISHED, FOUND, playRun, REVIEWS, runPartOf, STARTED, TASK, UNFINISHED, WOKEN, WORK } from "./pretend-run.mjs";
import { FIRST_ISSUE, git, installPretendClis, settings, TEAM_REPO, verifyScript, workspaces } from "./sandbox.mjs";
import { SCENARIOS } from "./scenarios.mjs";
import { FINDINGS, LINE, owingFindings, ROW } from "./scenarios-kept.mjs";
import { SMALLEST } from "./scenarios-team.mjs";
import { Ui } from "./ui.mjs";

const SOURCE = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const source = (path) => readFileSync(join(SOURCE, path), "utf8");
const temp = (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "rehearsal-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { base: dir, bin: join(dir, "bin"), control: join(dir, "control"), home: dir };
};
const pretendEnv = (paths) => ({ PATH: "/usr/bin:/bin", PLYLOFT_PRETEND_CLI: "1", PLYLOFT_PRETEND_ROOT: paths.base });
const logOf = (paths) => (existsSync(join(paths.control, "log.jsonl")) ? lib.parseLog(readFileSync(join(paths.control, "log.jsonl"), "utf8")) : []);

// ── The pretend GitHub ──────────────────────────────────────────────────

test("gh: an issue is made, read, changed and closed as a board asks", () => {
  let issues = [];
  const gh = (args, input) => {
    const got = answer([...args, "--repo", REPO], { issues, input });
    assert.equal(got.error, undefined, args.join(" "));
    issues = got.issues;
    return got.out;
  };
  assert.equal(gh(["issue", "create", "--title", "One", "--body-file", "-"], "the brief"), `https://github.com/${REPO}/issues/1`);
  gh(["issue", "edit", "1", "--title", "Two"]);
  gh(["issue", "edit", "1", "--body-file", "-"], "another");
  gh(["issue", "edit", "1", "--add-label", "status:todo", "--add-label", "x"]);
  gh(["issue", "edit", "1", "--remove-label", "x", "--add-assignee", LOGIN]);
  const [listed] = JSON.parse(gh(["issue", "list", "--state", "open", "--limit", "10", "--json", "number"]));
  assert.deepEqual([listed.title, listed.body, listed.labels, listed.assignees, listed.state], ["Two", "another", [{ name: "status:todo" }], [{ login: LOGIN }], "OPEN"]);
  gh(["issue", "edit", "1", "--remove-assignee", "@me"]);
  gh(["issue", "close", "1"]);
  assert.deepEqual(JSON.parse(gh(["issue", "list", "--state", "open"])), []);
  const closed = JSON.parse(gh(["issue", "view", "1", "--json", "number"]));
  assert.deepEqual([closed.state, closed.assignees], ["CLOSED", []]);
  // As serde reads them (github.rs, GhIssue).
  for (const field of ["number", "title", "body", "assignees", "labels", "state", "stateReason", "updatedAt", "author", "createdAt"]) assert.ok(field in closed, field);
});

test("gh: what isn't a board's question fails, and changes nothing", () => {
  const issues = [{ number: 1, title: "a", state: "OPEN", labels: [], assignees: [] }];
  for (const args of [["issue", "list", "--repo", "somebody/else"], ["issue", "create", "--title", "x"], ["issue", "delete", "1", "--repo", REPO], ["pr", "create", "--repo", REPO], ["repo", "clone", TEAM_REPO], ["repo", "create", "x"], ["api", "-X", "DELETE", `repos/${REPO}`], ["api", "graphql", "-f", "query=mutation{x}"]]) {
    const got = answer(args, { issues });
    assert.ok(got.error && !got.issues, args.join(" "));
  }
  // The words Plyloft knows a missing issue by (github.rs, is_issue_not_found).
  assert.match(answer(["issue", "view", "9", "--repo", REPO], { issues }).error, /Could not resolve to an issue/);
});

test("gh: who is signed in, the repository, and the origins of the issues", () => {
  const issues = [{ number: 3, state: "OPEN" }];
  const out = (...args) => answer(args, { issues }).out;
  assert.equal(out("api", "user", "--jq", ".login"), LOGIN);
  assert.equal(out("api", `repos/${REPO}`, "--jq", ".permissions.pull, .permissions.push"), "true\ntrue");
  assert.equal(JSON.parse(out("auth", "status", "--json", "hosts", "--active")).hosts["github.com"][0].state, "success");
  const asked = JSON.parse(out("api", "graphql", "-f", "query=query($owner:String!,$name:String!){repository(owner:$owner,name:$name){i3:issue(number:3){number authorAssociation editor{login}}}}", "-f", "owner=pretend", "-f", "name=board"));
  assert.equal(asked.data.repository.i3.authorAssociation, "OWNER");
  assert.deepEqual(parseGh(["issue", "edit", "1", "--add-label", "a", "--add-label", "b"]), { words: ["issue", "edit", "1"], options: { "--add-label": ["a", "b"] } });
});

test("gh as a program: refuses outside a rehearsal, waits while it is held, takes two at once", async (t) => {
  const paths = temp(t);
  installPretendClis(paths, { github: true });
  const gh = join(paths.bin, "gh");
  const bare = spawnSync(gh, ["--version"], { env: { PATH: "/usr/bin:/bin" }, encoding: "utf8" });
  assert.equal(bare.status, 97);
  assert.match(bare.stderr, /PRETEND gh refused/);
  writeFileSync(join(paths.control, "gh-hold"), "");
  const make = (title) => {
    const child = spawn(gh, ["issue", "create", "--repo", REPO, "--title", title, "--body-file", "-"], { env: pretendEnv(paths), stdio: ["pipe", "pipe", "inherit"] });
    child.stdin.end("brief");
    return new Promise((resolve) => child.on("close", resolve));
  };
  const both = Promise.all([make("a"), make("b")]);
  await until("both to be held", 20, () => logOf(paths).filter((e) => e.event === "ghHeld").length === 2);
  assert.deepEqual(readIssues(paths.control), []);
  rmSync(join(paths.control, "gh-hold"));
  assert.deepEqual(await both, [0, 0]);
  assert.deepEqual(readIssues(paths.control).map((i) => [i.number, i.body]), [[1, "brief"], [2, "brief"]]);
  assert.deepEqual(readIssues(paths.control).map((i) => i.title).sort(), ["a", "b"]);
  assert.equal(spawnSync(gh, ["pr", "list"], { env: pretendEnv(paths) }).status, 1);
  assert.equal(logOf(paths).at(-1).ok, false);
});

test("a real gh stops the run, and a missing pretend one only where it is needed", (t) => {
  const paths = temp(t);
  installPretendClis(paths);
  assert.deepEqual(lib.realCliProblems(paths.bin, paths.bin), []);
  assert.match(lib.realCliProblems(paths.bin, paths.bin, { github: true }).join(), /the pretend gh is missing/);
  installPretendClis(paths, { github: true });
  assert.deepEqual(lib.realCliProblems(paths.bin, paths.bin, { github: true }), []);
  const other = join(paths.base, "other");
  mkdirSync(other);
  writeFileSync(join(other, "gh"), "#!/bin/sh\n", { mode: 0o755 });
  assert.match(lib.realCliProblems(`${paths.bin}:${other}`, paths.bin).join(), /a real gh would be found/);
});

test("a GitHub board's profile: the repository, the team, and a plan only this run trusts", (t) => {
  const paths = temp(t);
  mkdirSync(paths.control);
  paths.repo = join(paths.base, "repo");
  const [project] = workspaces(paths, 1, { github: true }).workspaces;
  assert.deepEqual([project.kanbanSyncMode, project.githubOwnerRepo], ["githubIssues", REPO]);
  assert.equal(workspaces(paths, 1).workspaces[0].kanbanSyncMode, "local");
  assert.deepEqual(settings(paths, { github: true }).team, { workMode: "team", teamRepo: TEAM_REPO, account: LOGIN });
  assert.deepEqual(settings(paths).team, { workMode: "solo" });

  const plan = pretendPlan(paths);
  const device = "0123456789abcdef0123456789abcdef";
  const [payload, signature] = plan.token(device).replace(/^PLY2-/, "").split(".");
  const said = JSON.parse(Buffer.from(payload, "base64url"));
  assert.deepEqual([said.plan, said.teamRepo, said.login, said.deviceId], ["team", TEAM_REPO, LOGIN, device]);
  const raw = Buffer.from(plan.env.PLYLOFT_ENTITLEMENT_PUBKEY, "hex");
  assert.equal(raw.length, 32);
  const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: raw.toString("base64url") }, format: "jwk" });
  assert.ok(verify(null, Buffer.from(payload, "base64url"), key, Buffer.from(signature, "base64url")));
});

test("git reaches no GitHub from the run's home", (t) => {
  const paths = temp(t);
  const text = source("scripts/rehearsal/sandbox.mjs");
  const config = /`(\[url "file:.*?)`\)/s.exec(text)[1].replaceAll("${paths.base}", paths.base).replaceAll("\\n", "\n").replaceAll("\\t", "\t");
  writeFileSync(join(paths.home, ".gitconfig"), config);
  for (const url of ["https://github.com/pretend/team.git", "git@github.com:pretend/team.git", "ssh://git@github.com/pretend/team.git"]) {
    assert.throws(() => git(paths.base, ["ls-remote", url], paths), (error) => error.stderr.includes(`${paths.base}/no-github/pretend/team.git`), url);
  }
});

// ── The pretend team ────────────────────────────────────────────────────

/** Connect's tools for two chats, as far as a task and its report go. */
function room({ marked = true } = {}) {
  const calls = [];
  const inbox = { lead: [], worker: [] };
  const waiting = {};
  const post = (to, message) => (waiting[to] ? waiting[to](message) : inbox[to].push(message));
  const tasks = [];
  const tools = (me) => ({
    async call(tool, given = {}) {
      calls.push([me, tool, given]);
      if (tool === "peers") return { links: me === "lead" ? [{ id: "worker", takesTasks: true }, { id: "other" }] : [{ id: "lead", ...(marked && { assignsTasks: true }) }] };
      if (tool === "receive") return inbox[me].shift() ?? new Promise((resolve) => { waiting[me] = (m) => { waiting[me] = null; resolve(m); }; });
      if (tool === "assign") {
        tasks.push({ task: "t1", to: given.to, state: "sent" });
        post("worker", { kind: "task", request: "t1", from: "lead", untrustedText: given.text });
        return { tasks: [{ task: "t1" }] };
      }
      if (tool === "report") {
        tasks[0].state = given.stage;
        post("lead", { kind: "note", from: me, untrustedText: given.text, taskReport: { task: given.request, state: given.stage } });
        return { text: "recorded" };
      }
      return { tasks };
    },
  });
  return { calls, tools };
}

test("a team by rote: the task goes only to who takes it, is reported twice, and is collected", async () => {
  const { calls, tools } = room();
  void work(tools("worker"));
  const end = await assign(tools("lead"), "do it");
  assert.equal(end.tasks[0].state, "completed");
  assert.deepEqual(calls.find(([, tool]) => tool === "assign")[2], { to: "worker", text: "do it" });
  assert.deepEqual(calls.filter(([, tool]) => tool === "report").map(([, , given]) => given.stage), ["accepted", "completed"]);
  assert.equal(calls.findLast(([, tool]) => tool === "report")[2].text, DONE);
});

test("a task from a chat that isn't marked to give them is declined", async () => {
  const { calls, tools } = room({ marked: false });
  void work(tools("worker"));
  const end = await assign(tools("lead"), "do it");
  assert.equal(end.tasks[0].state, "declined");
  assert.equal(calls.filter(([, tool]) => tool === "report").length, 1);
});

test("a chat takes its part from the app's own messages, and from nothing else", () => {
  const messages = source("src/lib/connectTeam.ts");
  assert.ok(messages.includes(TAKES_TASKS) && messages.includes(ORCHESTRATES), "the messages of src/lib/connectTeam.ts changed: change pretend-connect.mjs with them");
  assert.equal(partOf(`${TAKES_TASKS} Then wait.`), "worker");
  assert.equal(partOf(`${ORCHESTRATES} Go.`), "orchestrator");
  assert.equal(partOf(`${HAVE_IT_DONE} x`), "assigns");
  assert.equal(partOf("Use ply_connect peers once."), null);
});

test("only Plyloft's own Connect server is ever started from the arguments", () => {
  const args = (server) => ["--session-id", "s", "--mcp-config", JSON.stringify({ mcpServers: { ply: {}, ...(server && { ply_connect: server }) } })];
  const ours = { command: "/x/Plyloft Test.app/Contents/MacOS/ply-mcp", args: ["--connect", "/private/tmp/s/channel"] };
  assert.deepEqual(connectServer(args({ ...ours, timeout: 1 })), ours);
  for (const bad of [null, { ...ours, command: "/bin/sh" }, { ...ours, args: ["-c", "x"] }, { ...ours, args: [...ours.args, "more"] }]) assert.equal(connectServer(args(bad)), null);
  assert.equal(connectServer(["--resume", "s"]), null);
});

test("the pretend CLI as a program of its own: one process, its Connect tools, and its end", { skip: process.platform !== "darwin" && "a Mac only" }, async (t) => {
  const paths = temp(t);
  installPretendClis(paths, { connect: true });
  const env = { ...pretendEnv(paths), CLAUDE_CONFIG_DIR: join(paths.base, "config") };
  mkdirSync(env.CLAUDE_CONFIG_DIR);
  const claude = join(paths.bin, "claude");
  // What Connect measures: these very words and nothing on the other pipe.
  const version = spawnSync(claude, ["--version"], { env, encoding: "utf8" });
  assert.deepEqual([version.status, version.stdout, version.stderr], [0, "2.1.358 (Claude Code)\n", ""]);

  // A Connect server that has no peers and never gives a task.
  const server = join(paths.base, "ply-mcp");
  writeFileSync(join(paths.base, "server.mjs"), `
    import { createInterface } from "node:readline";
    for await (const line of createInterface({ input: process.stdin })) {
      const { id, method, params } = JSON.parse(line);
      if (method === "initialize") console.log(JSON.stringify({ id, result: {} }));
      if (method === "tools/call" && params.name === "peers") console.log(JSON.stringify({ id, result: { content: [{ type: "text", text: '{"links":[]}' }], isError: false } }));
    }`);
  writeFileSync(server, `#!/bin/sh\nexec "${process.execPath}" "${paths.base}/server.mjs"\n`, { mode: 0o755 });
  const config = JSON.stringify({ mcpServers: { ply_connect: { command: server, args: ["--connect", join(paths.base, "channel")] } } });
  const child = spawn("/bin/sh", ["-c", 'cat | script -q /dev/null "$0" --session-id s --mcp-config "$1"', claude, config], { cwd: paths.base, env, stdio: ["pipe", "ignore", "ignore"] });
  t.after(() => child.kill());
  const { pid } = await until("the session", 20, () => logOf(paths).find((e) => e.event === "started"));
  // The tile's process is the file itself, as Connect asks.
  assert.equal(execFileSync("/bin/ps", ["-o", "comm=", "-p", String(pid)], { encoding: "utf8" }).trim(), claude);
  const file = join(env.CLAUDE_CONFIG_DIR, "sessions", `${pid}.json`);
  assert.deepEqual([JSON.parse(readFileSync(file)).pid, JSON.parse(readFileSync(file)).sessionId], [pid, "s"]);
  child.stdin.write(`${TAKES_TASKS}\r`);
  await until("it to listen", 20, () => logOf(paths).some((e) => e.event === "connect" && e.tool === "receive" && e.pid === pid));
  assert.equal(logOf(paths).filter((e) => e.event === "screen").at(-1).screen, "working");
  process.kill(pid, "SIGTERM");
  await until("its end", 10, () => !alive(pid));
  assert.equal(lib.endOf(logOf(paths), pid)?.signal, "SIGTERM");
  assert.equal(existsSync(file), false);
});

// ── A team Plyloft starts itself ────────────────────────────────────────

test("the parts of a team Plyloft starts come from its own messages", () => {
  const messages = source("src/lib/teamRunWords.ts");
  for (const words of [STARTED, REVIEWS, AGAIN, TAKES_TASKS, ORCHESTRATES, "ply_connect tasks"]) assert.ok(messages.includes(words), `src/lib/teamRunWords.ts no longer says “${words}”: change pretend-run.mjs with it`);
  assert.ok(source("src-tauri/src/connect/waking.rs").includes(WOKEN));
  assert.equal(partOf(`${ORCHESTRATES} ${STARTED}.\n\n${TASK} x`), "starts");
  assert.equal(partOf(`${TAKES_TASKS} ${STARTED}.`), "joins");
  assert.equal(partOf(`${WOKEN} Use it.`), "woken");
  assert.equal(partOf(`${AGAIN} Go on.`), "again");
  assert.equal(runPartOf(`${TAKES_TASKS} Use ply_connect peers once.`), null);
});

test("what Plyloft sends back to a chat of a team is still known", (t) => {
  const after = source("src-tauri/src/connect/run/after.rs");
  if (!after.includes("const FINDINGS")) return t.skip("the step after a report isn't in this copy yet");
  for (const words of [CHECKS_FAILED, FOUND, COMMIT, "git diff {base}..{commit}"]) assert.ok(after.includes(words), words);
  const page = ["RunPage", "RunSheet", "RunStatus", "Workspace"].map((f) => source(`src/components/connect/${f}.tsx`)).join("\n");
  for (const mark of ["goal", "start", "change", "reviewer", "stop", "resume", "map", "again"]) assert.ok(page.includes(`data-run="${mark}"`), mark);
  for (const mark of ["data-run-state=", "data-run-why=", "data-run-what=", "`trial-${"]) assert.ok(page.includes(mark), mark);
});

/** One chat of such a team: what waits for it, and what it said. */
function chat(waiting) {
  const calls = [];
  return { calls, async call(tool, given = {}) {
    calls.push([tool, given]);
    if (tool === "peers") return { links: [{ id: "lead", assignsTasks: true }, { id: "reviewer", takesTasks: true }, { id: "a", takesTasks: true }, { id: "b", takesTasks: true }] };
    if (tool === "assign" && given.to === "reviewer") throw new Error("One recipient only reviews: Plyloft gives it the finished work. Choose another chat.");
    return tool === "receive" ? waiting.shift() ?? { text: "Nothing waits for you. Finish your turn." } : {};
  } };
}
const reports = ({ calls }) => calls.filter(([tool]) => tool === "report").map(([, r]) => [r.stage, r.verdict].filter(Boolean).join(" "));

test("a team of four by rote: a failed check, a finding, their fixes, and the reviewer's word on each", async (t) => {
  const paths = temp(t);
  const repo = join(paths.base, "copy");
  mkdirSync(repo);
  mkdirSync(paths.control);
  writeFileSync(join(paths.home, ".gitconfig"), "[user]\n\tname = P\n\temail = p@example.invalid\n");
  const run = (...args) => git(repo, args, paths).trim();
  run("init", "-q", "-b", "main");
  run("config", "user.name", "P");
  run("config", "user.email", "p@example.invalid");
  writeFileSync(join(repo, "verify.sh"), verifyScript(paths.control));
  writeFileSync(join(paths.control, "checks-pass"), "");
  run("add", "-A");
  run("commit", "-q", "-m", "start");
  const base = run("rev-parse", "HEAD");
  const passes = () => spawnSync("/bin/sh", ["verify.sh"], { cwd: repo }).status === 0;

  const lead = chat([]);
  await playRun("starts", lead, `${ORCHESTRATES} ${STARTED}\n\n${TASK} ${FAULTY} one\n${TASK} two`, { cwd: repo });
  assert.deepEqual(lead.calls.filter(([tool]) => tool === "assign").map(([, g]) => g), [{ to: "reviewer", text: `${FAULTY} one` }, { to: "a", text: `${FAULTY} one` }, { to: "b", text: "two" }]);

  const turn = async (text, review) => {
    const one = chat([{ kind: "task", request: "r", from: "lead", untrustedText: text, ...(review && { review }) }]);
    await playRun("woken", one, WOKEN, { cwd: repo });
    return reports(one);
  };
  const review = () => turn(`Only read.\nThe changes: git diff ${base}..${run("rev-parse", "HEAD")}`, "Plyloft asks for this review.");
  assert.deepEqual(await turn(`${FAULTY} one`), ["accepted", "completed"]);
  assert.equal(passes(), false);
  assert.deepEqual(await turn(`${CHECKS_FAILED} Fix it.`), ["accepted", "completed"]);
  assert.equal(passes(), true);
  assert.deepEqual(await review(), ["accepted", "completed changes"]);
  assert.deepEqual(await turn(`${FOUND} Fix it.`), ["accepted", "completed"]);
  assert.deepEqual(await review(), ["accepted", "completed approve"]);
  assert.equal(run("log", "--reverse", "--format=%s", "--", WORK), [BROKEN, UNFINISHED, FINISHED].map((w) => `pretend: ${w}`).join("\n"));
  assert.equal(run("status", "--porcelain"), "");

  // Given again after a restart, it isn't done twice; what was left out of a
  // commit goes in; and a review without commits is refused.
  assert.match(doWork("two", repo), /already/);
  writeFileSync(join(repo, WORK), "left\n");
  doWork(`Your last task isn't finished: ${COMMIT}.`, repo);
  assert.equal(run("status", "--porcelain"), "");
  assert.equal(doReview("nothing named", repo).stage, "blocked");
});

test("a chat of a team declines who isn't its orchestrator, and ends its turn when nothing waits", async () => {
  const one = chat([{ kind: "task", request: "r", from: "other", untrustedText: "x" }, { kind: "note", request: "n", from: "a" }]);
  await playRun("woken", one, WOKEN);
  assert.deepEqual(reports(one), ["declined"]);
  assert.equal(one.calls.filter(([tool]) => tool === "receive").length, 3);
  const again = chat([]);
  await playRun("again", again, `${AGAIN} Then use ply_connect tasks before anything else.`);
  assert.deepEqual(again.calls.map(([tool]) => tool), ["peers", "tasks"]);
});

test("a chat of a team can be told to stay silent", async () => {
  const one = chat([{ kind: "task", request: "r", from: "lead", untrustedText: "x" }]);
  await playRun("woken", one, WOKEN, { told: (name) => name === "silent" });
  assert.deepEqual(one.calls, []);
});

// ── The small window, and the words the scenarios press ─────────────────

test("out of reach: cut by the window, covered, or without a size", () => {
  const viewport = { width: 900, height: 600 };
  const at = (x, y, width = 100, height = 20) => ({ rect: { x, y, width, height }, viewport, unobscured: true });
  assert.equal(lib.outOfReach(at(0, 0)), null);
  assert.equal(lib.outOfReach(at(800, 580)), null);
  assert.match(lib.outOfReach(at(850, 0)), /cut by the window/);
  assert.match(lib.outOfReach(at(-20, 0)), /cut by the window/);
  assert.match(lib.outOfReach(at(0, 590)), /cut by the window/);
  assert.match(lib.outOfReach(at(0, 0, 0)), /no size/);
  assert.match(lib.outOfReach({ ...at(0, 0), unobscured: false, obscuredBy: "div toast" }), /covered by div toast/);
});

test("the small window is the app's own smallest", () => {
  const { minWidth, minHeight } = JSON.parse(source("src-tauri/tauri.conf.json")).app.windows[0];
  assert.deepEqual(SMALLEST, { width: minWidth, height: minHeight });
});

test("a control out of reach is Plyloft's defect, not a broken run", async () => {
  const ui = new Ui({ call: async () => ({ rect: { x: 890, y: 0, width: 100, height: 20 }, viewport: SMALLEST, unobscured: true }) }, { say: () => {} });
  ui.locate = () => ui.app.call();
  const real = Date.now;
  let now = real();
  Date.now = () => (now += 6000); // `until` gives up at its second look.
  try {
    await assert.rejects(ui.reaches("Ship it", "button", 0, "A card"), (error) => error.name === "CheckFailed" && /A card: “Ship it” can't be pressed: it is cut/.test(error.message));
  } finally {
    Date.now = real;
  }
});

test("the first control whose line starts so", async () => {
  const tree = '- button "Connect · 1 report" [ref=e4]\n- checkbox "#1 claude 1" [ref=e5]\n- checkbox "#2 claude 2" [ref=e6]';
  const ui = new Ui({ call: async (_, { filter }) => ({ tree: tree.split("\n").filter((l) => l.includes(filter)).join("\n") }) }, { say: () => {} });
  assert.equal(await ui.refOf('button "Connect'), "e4");
  assert.equal(await ui.refOf('checkbox "', "claude 2"), "e6");
  assert.equal(await ui.refOf('button "Team'), null);
});

test("the words these scenarios press are still the app's", () => {
  const app = ["connect/Workspace.tsx", "connect/Orchestrator.tsx", "connect/Panel.tsx", "connect/Team.tsx", "connect/Graph.tsx", "KanbanBoard.tsx", "CardDetailPanel.tsx", "CardDeleteDialog.tsx"].map((f) => source(`src/components/${f}`)).join("\n");
  for (const words of ["Enable Connect here", "Back to grid", "Select ${node.name}", "Make this the orchestrator", "Make orchestrator${makes}", "Takes tasks:", "Reported completed", "Listening", "Review", "New card title", "More for the Board", "Sync with GitHub", "More for this card", "Delete card…", "Delete card?", "backed by GitHub issue"]) assert.ok(app.includes(words), words);
  assert.ok(source("src/store/kanbanStore.ts").includes("The card wasn't deleted"));
  assert.ok(FIRST_ISSUE && SCENARIOS.filter((s) => s.github).length === 1 && SCENARIOS.filter((s) => s.connect).length >= 3);
});

// ── The Reviewer's findings, written as Plyloft leaves them ─────────────

test("findings still to send are written in the board's own fields, on the checked build", () => {
  const board = { version: 8, cards: [{ title: "Card A", builder: { snapshots: [{ n: 1, sha: "aaa" }, { n: 2, sha: "bbb" }] } }, { title: "Card B" }] };
  const next = owingFindings(board, "Card A", 9);
  const { builder, reviewStatus } = next.cards[0];
  assert.deepEqual(builder.undeliveredVerdict, { snapshotN: 2, at: 9 });
  assert.deepEqual([builder.review.snapshotN, builder.review.at, builder.review.reviewedRevision], [2, 9, "bbb"]);
  assert.ok(builder.review.builderHandoff.includes(FINDINGS));
  assert.equal(reviewStatus, "changes_requested");
  assert.equal(board.cards[0].builder.review, undefined, "the board given is left as it was");
  // A field Plyloft no longer has would be ignored, and the scenario with it.
  const fields = source("src-tauri/src/kanban.rs");
  const known = (key) => assert.ok(fields.includes(`pub ${key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}:`), key);
  for (const key of [...Object.keys(builder), ...Object.keys(builder.review), ...Object.keys(builder.undeliveredVerdict), "reviewStatus"]) known(key);
  assert.throws(() => owingFindings(board, "Card B", 9), /no build that was checked/);
});

test("the words of what was kept are still the app's", () => {
  const words = source("src/lib/heldOrigins.ts");
  assert.ok(words.includes(ROW));
  for (const part of ["Plyloft closed", "the Reviewer's findings", "reached the Builder."]) assert.ok(LINE.includes(part) && words.includes(part), part);
  assert.ok(source("src/components/SettingsOverlay.tsx").includes("Close settings"));
});

// ── Windows ─────────────────────────────────────────────────────────────

test("on Windows a run borrows the walks' profile and gives it back, also after a crash", (t) => {
  const profile = join(temp(t).base, "profile");
  mkdirSync(profile);
  writeFileSync(join(profile, "settings.json"), "the walks' own");
  const theirs = () => existsSync(join(profile, "settings.json"));
  windows.wipeProfile(profile);
  assert.ok(theirs(), "one that isn't the rehearsal's is never removed");
  windows.borrowProfile(profile);
  assert.equal(theirs(), false);
  windows.borrowProfile(profile); // The run before never gave it back.
  assert.equal(theirs(), false);
  windows.giveProfileBack(profile);
  assert.ok(theirs());
  windows.giveProfileBack(profile);
  assert.ok(theirs());
});

test("on Windows the app gets nothing of the person's own, and its processes are told", () => {
  const paths = windows.layout("C:\\r", { APPDATA: "C:\\a", LOCALAPPDATA: "C:\\l" });
  assert.equal(paths.socket, "C:\\r\\com.mbadv.ply.test\\app-tester\\run\\bridge.port");
  assert.equal(paths.profile, "C:\\a\\com.mbadv.ply.test");
  assert.deepEqual(windows.systemEnv({ systemroot: "C:\\Windows", ANTHROPIC_API_KEY: "x", Path: "C:\\npm" }), { SystemRoot: "C:\\Windows" });
  assert.ok(!/npm|local|GitHub/i.test(windows.programFolders("C:\\r\\bin")));
  const one = windows.readProcesses('{"ProcessId":7,"ParentProcessId":1,"Name":"atelier.exe","ExecutablePath":"C:\\\\b\\\\debug\\\\atelier.exe","CommandLine":null,"Born":5}');
  assert.deepEqual(one, [{ pid: 7, ppid: 1, start: "5", program: "C:\\b\\debug\\atelier.exe", args: "C:\\b\\debug\\atelier.exe" }]);
  assert.deepEqual(windows.runningTests([...one, { pid: 8, program: "C:\\Users\\p\\AppData\\Local\\Plyloft\\atelier.exe" }]), [7]);
});
