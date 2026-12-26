// What Plyloft keeps for the person: the Reviewer's findings that were still
// to send at a quit, and a name typed while Settings opens. scenarios.mjs has
// the rules.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { alive, sleep, until } from "./app.mjs";
import { sessionsOf } from "./lib.mjs";
import { SECOND, WORKSPACE } from "./sandbox.mjs";
import { check } from "./ui.mjs";

export const FINDINGS = "ZETA-FINDINGS: the second line of notes.txt is wrong";
export const ROW = "A message to the Builder wasn't sent";
export const LINE = "Plyloft closed before the Reviewer's findings reached the Builder.";

/** The board as Plyloft leaves it when it closes after a review asked for
 *  changes and before its findings went in (`record_settled_review`,
 *  builder.rs). Only the review is made up: the real Reviewer runs behind
 *  Plyloft's own proof of a read-only sandbox, which a pretend CLI can't pass. */
export function owingFindings(board, title, at) {
  const next = structuredClone(board);
  const card = next.cards.find((c) => c.title === title);
  const builder = card?.builder;
  const snapshot = builder?.snapshots?.at(-1);
  if (!snapshot) throw new Error(`“${title}” has no build that was checked, so no review to add`);
  builder.review = {
    snapshotN: snapshot.n,
    provider: "codex",
    status: "done",
    verdict: "changes_requested",
    at,
    reviewedRevision: snapshot.sha,
    passCount: 1,
    fileCount: 1,
    findings: [],
    builderHandoff: `- ${FINDINGS}`,
  };
  builder.undeliveredVerdict = { snapshotN: snapshot.n, at };
  builder.firstReviewDone = true;
  builder.changesRequestedCount = 1;
  builder.lastReviewedRevision = snapshot.sha;
  card.reviewStatus = "changes_requested";
  return next;
}

const boardFile = (app) => join(app.paths.profile, "kanban", "workspaces", `${WORKSPACE}.json`);
const builderOf = async (app, title) => (await app.call("app.state", { kind: "board", workspace: WORKSPACE })).find((c) => c.title === title).builder;

/** Quits, and says that the sessions ended with it. */
async function quits(app, pids, what) {
  await app.quit();
  await sleep(1000);
  for (const pid of pids) check(!alive(pid), `${what}: the session ${pid} outlived the app`);
}

/** Starts with the second project in front, on the Inbox. No session opens,
 *  and the message's row is there, or isn't. */
async function reopens(app, ui, title, { row }) {
  const since = Date.now();
  await app.start();
  check(await ui.shows(`button "${SECOND.name}, switch workspace`), "the other project isn't the one in front");
  await ui.page("Inbox");
  if (row) {
    await ui.expectText(ROW);
    await ui.expectText(`In “${title}”`);
  }
  await sleep(5000);
  if (!row) check(!(await ui.shows(ROW)), "the Inbox asks again about a message that was discarded");
  check(!sessionsOf(ui.log()).some((s) => s.at >= since), "a session opened by itself after the restart");
  return since;
}

/** A card with a Builder and findings that never reached it, after a restart
 *  with another project in front, and the Builder resumed: it got nothing. */
async function leftFindings(app, ui, title) {
  const built = await ui.checkedCard(title);
  await ui.project(SECOND.name);
  await sleep(1500);
  await quits(app, [built.pid], "The quit");
  const file = boardFile(app);
  writeFileSync(file, `${JSON.stringify(owingFindings(JSON.parse(readFileSync(file, "utf8")), title, Date.now()), null, 2)}\n`);
  await reopens(app, ui, title, { row: true });
  await ui.press("Open card", "button", { index: 0 });
  await ui.waitText(`heading "${title}"`);
  ui.say("The Inbox's row opens the card, in its own project.");
  await ui.expectText(LINE);
  const session = await ui.newSession(() => ui.press("Resume", "button"));
  check(session.resumed && session.session === built.session, "Resume opened another conversation");
  await ui.staysSilent(session.pid, 0, 8, "The Builder resumed, its card open");
  await ui.expectText(LINE);
  return session;
}

const neverSent = (ui) => check(!ui.log().some((e) => String(e.text ?? "").includes("ZETA-FINDINGS")), "the findings went to a session");

export const KEPT_SCENARIOS = [
  {
    name: "findings-send",
    about: "The Reviewer's findings were still to send when Plyloft closed. After a restart with another project in front the Inbox names the card, the Builder gets nothing by itself, and Send puts them in once.",
    secondProject: true,
    async run({ app, ui }) {
      const { pid } = await leftFindings(app, ui, "Card A");
      const since = Date.now();
      await ui.press("Send", "button");
      await ui.arrivesOnce(pid, since, ["ZETA-FINDINGS"], { settle: 8 });
      check(!(await ui.shows(LINE)), "the card still says the findings didn't reach the Builder");
      check(!(await builderOf(app, "Card A")).undeliveredVerdict, "the board still has the findings as not delivered");
      await ui.project(SECOND.name);
      await quits(app, [pid], "The second quit");
      const again = await reopens(app, ui, "Card A", { row: false });
      check(!ui.log().some((e) => e.event === "submitted" && e.at >= again), "something was sent after the second restart");
      ui.say("After another restart nothing is asked or sent again.");
    },
  },
  {
    name: "findings-discard",
    about: "The same findings, discarded: nothing is sent, and after another restart neither the Inbox nor the card asks about them, and the Builder still gets nothing.",
    secondProject: true,
    async run({ app, ui }) {
      const { pid } = await leftFindings(app, ui, "Card A");
      const since = Date.now();
      await ui.press("Discard", "button");
      await until("the board to say so", 10, async () => {
        const b = await builderOf(app, "Card A");
        return b.discardedVerdict && b.discardedVerdict === b.review.at;
      });
      await ui.staysSilent(pid, since, 3, "After Discard");
      check(!(await ui.shows(LINE)), "the card still shows the discarded findings");
      await ui.project(SECOND.name);
      await quits(app, [pid], "The second quit");
      await reopens(app, ui, "Card A", { row: false });
      await ui.project("rehearsal");
      await ui.openCard("Card A");
      await ui.press("Open the Builder", "button", { index: 0 });
      const back = await ui.newSession(() => ui.press("Resume", "button", { index: 0 }));
      await ui.staysSilent(back.pid, 0, 8, "The Builder resumed after another restart");
      check(!(await ui.shows(LINE)), "the card asks again about the discarded findings");
      neverSent(ui);
    },
  },
  {
    name: "settings-name",
    about: "A name typed the moment the project's Settings page draws its field is kept: when the page has finished reading, and after the page is opened again.",
    async run({ ui }) {
      const typed = "Typed at once";
      const value = async () => /value="([^"]*)"/.exec((await ui.tree('textbox "Name"')).split("\n").find((l) => l.includes('textbox "Name"')) ?? "")?.[1] ?? null;
      const open = () => ui.press("Settings", "button", { index: 0 });
      await open();
      // No pause: the first moment the field exists is the one that matters.
      await until("the Name field", 15, () => ui.type("Name", typed).then(() => true, () => false), 5);
      const end = Date.now() + 4000;
      while (Date.now() < end) {
        const now = await value();
        check(now === typed, `the name typed at once became “${now}”`);
        await sleep(100);
      }
      ui.say("4 s after typing the field still has the typed name.");
      await ui.app.call("ui.key", { name: "Name", role: "textbox", keys: "enter" });
      await sleep(1000);
      await ui.press("Close settings", "button");
      await until("Settings to close", 5, async () => (await value()) === null);
      await open();
      await until("the Name field again", 15, async () => (await value()) !== null);
      await sleep(1500);
      check((await value()) === typed, `opened again, the page has “${await value()}”`);
      ui.say("Settings closed and opened again: the name is still there.");
    },
  },
];
