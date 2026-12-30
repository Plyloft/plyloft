// What the scenarios press and read, through the test bridge's DOM input: no
// real mouse, no real keys, no clipboard.
import { copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { alive, sleep, until } from "./app.mjs";
import { Bridge, CheckFailed } from "./bridge.mjs";
import { onceInOrder, outOfReach, receivedBy, sessionsOf, submittedBy, writtenTo } from "./lib.mjs";
import { git } from "./sandbox.mjs";
import { WINDOWS } from "./windows.mjs";

/** A label with its keys, as the page draws them here (formatKeys). */
const chord = (name) => (WINDOWS && name ? name.replace("⌘⇧", "Ctrl+Shift+").replace("⌘", "Ctrl+") : name);

export const check = (ok, message, more) => {
  if (!ok) throw new CheckFailed(message, more);
};

export class Ui {
  constructor(app, { say }) {
    this.app = app;
    this.paths = app.paths;
    this.say = say; // One line of evidence for the report.
  }

  /** A picture of the window, when the run was asked for them and the helper
   *  that may take them is open (tools/ply-test-helper). Never a step. */
  async shot(name) {
    const folder = process.env.PLY_REHEARSAL_SHOTS;
    const run = join(this.paths.testRoot, "run");
    if (!folder || !existsSync(join(run, "helper.sock"))) return;
    const helper = new Bridge({ socket: join(run, "helper.sock"), token: join(run, "helper.token") });
    try {
      await sleep(400);
      const at = new Date().toTimeString().slice(0, 8).replaceAll(":", "");
      const { files } = await helper.call("screenshot", { pid: this.app.pid, dir: join(this.paths.testRoot, "shots-tmp"), name: `${at}-${name}` });
      mkdirSync(folder, { recursive: true });
      for (const { path } of files) {
        copyFileSync(path, join(folder, basename(path)));
        unlinkSync(path);
      }
    } catch (error) {
      this.say(`No picture of ${name}: ${error.message}`);
    } finally {
      helper.close();
    }
  }

  // ── The page ──────────────────────────────────────────────────────────

  async click(name, role, index) {
    return this.app.call("ui.click", { name: chord(name), role, index });
  }

  /** Clicks once the control is there: a menu or a sheet still opening. */
  async press(name, role, { index, seconds = 20 } = {}) {
    let last = null;
    return until(`the ${role ?? "control"} “${name}”`, seconds, () => this.click(name, role, index).catch((error) => { last = error; return null; }))
      .catch((error) => { throw new Error(`${error.message}${last ? ` (${last.message})` : ""}`); });
  }

  async type(name, text, role = "textbox", more = {}) {
    return this.app.call("ui.type", { name, role, text, ...more });
  }

  async tree(filter) {
    return (await this.app.call("ui.snapshot", filter ? { filter } : {})).tree;
  }

  async shows(text) {
    return (await this.app.call("ui.check", { text: chord(text) })).present;
  }

  /** Something the scenario needs before it can go on. */
  async waitText(text, seconds = 15) {
    await until(`“${text}” on the page`, seconds, () => this.shows(text), 200);
  }

  /** Something Plyloft must say: its absence is a defect, not a broken run. */
  async expectText(text, seconds = 15) {
    await this.waitText(text, seconds).catch((error) => { throw new CheckFailed(error.message); });
    this.say(`The app says “${text}”.`);
  }

  /** In a window under 1000 points the sidebar is out of sight until its
   *  button is pressed, and goes again after a choice in it. */
  async openSidebar() {
    const toggle = (await this.tree("Toggle sidebar")).split("\n").find((l) => l.includes('button "Toggle sidebar') && l.includes("(collapsed)"));
    if (!toggle) return;
    await this.app.call("ui.click", { ref: /\[ref=(e\d+)\]/.exec(toggle)[1] });
    await sleep(300);
  }

  async page(name) {
    // An app just started shows no project for a moment, and none of its pages.
    await until(`${name} in the sidebar`, 15, async () => {
      await this.openSidebar();
      return this.shows(`button "${name}`);
    });
    await this.click(name, "button", 0);
    await sleep(300);
  }

  /** The first line of the page that has `start`, and `also` after it. */
  async refOf(start, also = "") {
    const row = (await this.tree(start)).split("\n").find((l) => l.includes(start) && l.includes(also) && /\[ref=e\d+\]/.test(l));
    return /\[ref=(e\d+)\]/.exec(row ?? "")?.[1] ?? null;
  }

  /** Where a control is, brought into view if a scroll can. */
  async locate(name, role, index) {
    return this.app.call("ui.locate", { name: chord(name), role, index });
  }

  /** A person could press it: whole, inside the window, nothing over it. */
  async reaches(name, role, index, where) {
    let why = "it isn't there";
    await until(`“${name}”`, 10, async () => {
      why = await this.locate(name, role, index).then(outOfReach, (error) => error.message);
      return why === null;
    }, 300).catch(() => check(false, `${where}: “${name}” can't be pressed: ${why}`));
  }

  /** The Board's list, from wherever the page is. */
  async board() {
    await until("the Board", 10, async () => {
      if (await this.shows('button "New card"')) return true;
      const boards = (await this.tree('button "Board"')).split("\n").filter((l) => l.includes('button "Board"')).length;
      if (boards === 0) {
        await this.openSidebar();
        return false;
      }
      await this.click("Board", "button", boards - 1);
      await sleep(400);
      return this.shows('button "New card"');
    });
  }

  /** Goes to another project, from the sidebar's list or the switcher. */
  async project(name) {
    await until(`the project “${name}”`, 10, async () => {
      const row = (await this.tree(name)).split("\n").find((l) => l.includes(`"${name}`) && /\[ref=e\d+\]/.test(l));
      if (row) {
        await this.app.call("ui.click", { ref: /\[ref=(e\d+)\]/.exec(row)[1] });
        return true;
      }
      await this.click("1 more workspace", "button").catch(() => {});
      return null;
    }, 400);
    await sleep(500);
  }

  async openCard(title) {
    await this.board();
    await until(`the card “${title}”`, 10, async () => {
      const row = (await this.tree(`button "${title}`)).split("\n").find((l) => l.includes(`button "${title}`));
      const ref = /\[ref=(e\d+)\]/.exec(row ?? "")?.[1];
      if (!ref) return null;
      await this.app.call("ui.click", { ref });
      return true;
    });
    await this.waitText(`heading "${title}"`);
  }

  /** A new Claude tile. */
  async newTile() {
    await this.page("Terminals");
    return this.newSession(async () => {
      if (await this.shows('button "Claude ⌘⇧T"')) return this.press("Claude ⌘⇧T", "button");
      await this.press("New", "button");
      return this.press("Claude ⌘⇧T", "menuitem");
    });
  }

  // ── The pretend sessions ──────────────────────────────────────────────

  log() {
    return this.app.log();
  }

  control(name, text) {
    writeFileSync(join(this.paths.control, name), String(text));
  }

  /** The session shows this screen now, and Plyloft had a moment to read it. */
  async screen(pid, name) {
    this.control(`screen-${pid}`, name);
    await until(`the pretend session ${pid} to show “${name}”`, 5, () => this.log().filter((e) => e.pid === pid && e.event === "screen").at(-1)?.screen === name);
    await sleep(700);
  }

  /** Runs `start` and returns the session it opened. */
  async newSession(start, { vendor = "claude", seconds = 30 } = {}) {
    const before = new Set(sessionsOf(this.log(), vendor).map((e) => e.pid));
    await start();
    const session = await until(`a new pretend ${vendor} session`, seconds, () => sessionsOf(this.log(), vendor).find((e) => !before.has(e.pid)));
    await until("its first screen", 5, () => this.log().some((e) => e.pid === session.pid && e.event === "screen" && e.screen !== "working"));
    await sleep(700);
    return session;
  }

  /** Nothing reaches this session for `seconds`. */
  async staysSilent(pid, since, seconds, why) {
    const end = Date.now() + seconds * 1000;
    while (Date.now() < end) {
      this.nothingSince(pid, since, why);
      await sleep(250);
    }
    check(alive(pid), `${why}: the session ended by itself`);
    this.say(`${why}: 0 bytes in ${seconds} s.`);
  }

  nothingSince(pid, since, why) {
    const got = receivedBy(this.log(), pid, since);
    check(got.length === 0, `${why}: ${got.reduce((n, e) => n + e.bytes, 0)} bytes reached the session: ${JSON.stringify(got.map((e) => e.text).join("").slice(0, 200))}`);
    const wrote = writtenTo(this.app.writes(), pid, since);
    check(wrote.length === 0, `${why}: Plyloft wrote ${wrote.reduce((n, e) => n + e.bytes, 0)} bytes into the session's terminal: ${wrote.map((e) => e.hex).join(" ").slice(0, 200)}`);
  }

  /** Each text goes in once, in this order, and nothing goes in twice later. */
  async arrivesOnce(pid, since, texts, { seconds = 25, settle = 4, ...more } = {}) {
    await until("the message", seconds, () => texts.every((t) => submittedBy(this.log(), pid, since).some((m) => m.text.includes(t)))).catch(() => {});
    await sleep(settle * 1000);
    const sent = submittedBy(this.log(), pid, since);
    try {
      onceInOrder(sent, texts);
    } catch (error) {
      // Only a message that never came is the known defect: not one that came
      // twice, or in the wrong place.
      const never = texts.every((t) => !sent.some((m) => m.text.includes(t)));
      throw new CheckFailed(error.message, { knownDefect: more.knownDefect === true && never });
    }
    this.say(`${texts.map((t) => `“${t}”`).join(", then ")} went in once${texts.length > 1 ? " each, in order" : ""}.`);
    return sent;
  }

  // ── Cards ─────────────────────────────────────────────────────────────

  copyOf(id) {
    return join(this.paths.repo, ".plyloft-worktrees", id);
  }

  /** Starts the card's Builder: the session. */
  async startBuild(title) {
    await this.openCard(title);
    const session = await this.newSession(() => this.press("Start build", "button"));
    return session;
  }

  /** A change in the card's copy, as its Builder would have left it. */
  commit(session, line) {
    const file = join(session.cwd, "notes.txt");
    writeFileSync(file, `${readFileSync(file, "utf8")}${line}\n`);
    git(session.cwd, ["commit", "-q", "-a", "-m", line], this.paths);
  }

  /** What the pretend chats of a team committed of one file, oldest first. */
  commitsOf(folder, file) {
    return git(folder, ["log", "--reverse", "--format=%s", "--", file], this.paths).split("\n").filter(Boolean).map((s) => s.replace("pretend: ", ""));
  }

  /** Presses “Finish and check”, the Reviewer left out: it needs an AI. */
  async startChecks() {
    await this.press("Other ways: Finish and check", "button", { seconds: 15 });
    await this.press("Check without the Reviewer", "menuitem");
    // Plyloft asks first when the session printed something moments ago.
    await until("the checks to be asked for", 20, async () => {
      if (await this.click("Finish now", "button").then(() => true, () => false)) return true;
      if (!(await this.shows("Checks waiting")) && !(await this.shows("Running checks"))) return false;
      // Those may be another card's words, in the sidebar: one more look.
      await sleep(500);
      await this.click("Finish now", "button").catch(() => {});
      return true;
    });
  }

  checksRunning(session) {
    return existsSync(join(this.paths.control, `checks-running-${basename(session.cwd)}`));
  }

  async checksStarted(session) {
    await until("the card's checks to start", 20, () => this.checksRunning(session));
  }

  async passChecks(session) {
    this.control(`checks-pass-${basename(session.cwd)}`, "");
    await until("the card's checks to end", 10, () => !this.checksRunning(session));
  }

  /** A card built, checked and told so: where most messages start from. */
  async checkedCard(title) {
    const session = await this.startBuild(title);
    this.commit(session, `work for ${title}`);
    const since = Date.now();
    await this.startChecks();
    await this.checksStarted(session);
    await this.passChecks(session);
    await until("the checks' result to go in", 20, () => submittedBy(this.log(), session.pid, since).some((m) => m.text.includes("Verification passed")));
    await this.waitText("Ready to ship");
    await sleep(700);
    return session;
  }

  async comment(line, text) {
    if (!(await this.shows('heading "The changes"'))) await this.press("See the changes", "button", { index: 0 });
    await this.press(line, "option");
    await until("the comment box", 5, () => this.type("Comment for the Builder", text).catch(() => null));
    await this.press("Add comment", "button");
    await this.press("Send to Builder", "button");
  }

  async notRight(text) {
    await this.press("Not right", "button");
    await until("the box for what's wrong", 5, () => this.type("What's wrong", text).catch(() => null));
    await this.press("Send it back", "button");
  }

  forget(name) {
    try {
      unlinkSync(join(this.paths.control, name));
    } catch {
      // Not there.
    }
  }
}
