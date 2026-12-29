// The scenarios beside the sessions' own: a team through Connect, a GitHub
// Issues board, and the smallest window. scenarios.mjs has the rules.
import { sleep, until } from "./app.mjs";
import { DONE, HAVE_IT_DONE, ORCHESTRATES, TAKES_TASKS } from "./pretend-connect.mjs";
import { readIssues } from "./pretend-gh.mjs";
import { FIRST_ISSUE, WORKSPACE } from "./sandbox.mjs";
import { check } from "./ui.mjs";

/** The smallest window Plyloft allows (minWidth and minHeight, tauri.conf.json). */
export const SMALLEST = { width: 900, height: 600 };

const answers = (ui, pid, tool) => ui.log().filter((e) => e.event === "connectAnswer" && e.pid === pid && e.tool === tool && e.ok).map((e) => JSON.parse(e.text));

/** Sends a message in this terminal as the person would. A chat's name can
 *  change once something is said in it, its terminal doesn't. */
export async function say(ui, ref, text) {
  await ui.app.call("ui.type", { ref, text, submit: true });
}

/** Presses the first control whose line starts so: its words carry a count. */
export async function pressFirst(ui, start) {
  await until(`the control ${start}…`, 15, async () => {
    const ref = await ui.refOf(start);
    return ref && ui.app.call("ui.click", { ref }).then(() => true, () => false);
  });
}

const boardTitles = async (app) => (await app.call("app.state", { kind: "board", workspace: WORKSPACE })).filter((c) => !c.archived).map((c) => c.title);

/** Connect turned on, and two chats: the first is made the orchestrator and
 *  the second takes its tasks. Nothing is typed. */
export async function linkTwo(ui) {
  await ui.page("Terminals");
  await pressFirst(ui, 'button "Connect');
  // Under a heading of its own, closed, once the page begins with a team.
  if (await ui.refOf('"Link chats yourself"')) await pressFirst(ui, '"Link chats yourself"');
  await ui.press("Enable Connect here", "button");
  await ui.press("Back to grid", "button");
  const lead = await ui.newTile();
  const worker = await ui.newTile();
  const terminal = { lead: await ui.refOf('terminal "claude 1"'), worker: await ui.refOf('terminal "claude 2"') };
  check(terminal.lead && terminal.worker, "the two chats aren't both on the page");

  // The roles, on the canvas.
  await pressFirst(ui, 'button "Connect');
  await ui.press("Select claude 1", "button");
  await ui.press("Make this the orchestrator", "button");
  await until("the other chat's line", 15, async () => {
    const ref = await ui.refOf('checkbox "', "claude 2");
    return ref && ui.app.call("ui.click", { ref }).then(() => true, () => false);
  });
  await ui.press("Make orchestrator and create 1 link", "button");
  await ui.expectText("Takes tasks:");
  await ui.press("Back to grid", "button");
  return { lead, worker, terminal };
}

export const TEAM_SCENARIOS = [
  {
    name: "connect-team",
    about: "Two chats in Connect: one is made the orchestrator, the other takes its tasks. A task reaches it once, its report comes back once, the team says so, and Plyloft types nothing into either chat.",
    connect: true,
    async run({ ui }) {
      const { lead, worker, terminal } = await linkTwo(ui);

      // Nothing starts before the person's own messages.
      await sleep(3000);
      check(!ui.log().some((e) => e.event === "connect"), "a chat used Connect before it was told to");
      await say(ui, terminal.worker, `${TAKES_TASKS} Use ply_connect peers once.`);
      await until("the chat that takes tasks to listen", 30, () => ui.log().some((e) => e.event === "connect" && e.pid === worker.pid && e.tool === "receive"));
      await pressFirst(ui, 'button "Connect');
      await ui.expectText("Listening");
      await ui.press("Back to grid", "button");

      await say(ui, terminal.lead, `${ORCHESTRATES} Use ply_connect peers once.`);
      await until("the orchestrator's first look", 30, () => ui.log().some((e) => e.event === "connectEnded" && e.pid === lead.pid));
      await say(ui, terminal.lead, `${HAVE_IT_DONE} ZETA-TASK, nothing to change`);
      await until("the message to go in", 15, () => ui.log().some((e) => e.event === "submitted" && e.pid === lead.pid && e.text.includes("ZETA-TASK")));
      const since = Date.now();
      await until("the report to come back", 60, () => ui.log().some((e) => e.event === "connectEnded" && e.pid === lead.pid && e.part === "assigns")).catch(() => check(false, "60 s later the task's report hasn't come back to the orchestrator"));
      const failed = ui.log().find((e) => e.event === "connectEnded" && e.error);
      check(!failed, `a chat's part ended with: ${failed?.error}`);

      const taken = answers(ui, worker.pid, "receive").filter((m) => m.kind === "task");
      check(taken.length === 1 && taken[0].untrustedText.includes("ZETA-TASK"), `the task reached the other chat ${taken.length} times`);
      const reports = answers(ui, lead.pid, "receive").filter((m) => m.taskReport?.state === "completed");
      check(reports.length === 1 && reports[0].taskReport.task === taken[0].request, `the orchestrator got ${reports.length} reports of it`);
      check(reports[0].untrustedText.includes(DONE), `the report isn't the chat's own words: ${reports[0].untrustedText.slice(0, 200)}`);
      const [last] = answers(ui, lead.pid, "tasks").at(-1).tasks;
      check(last.state === "completed", `the orchestrator reads its task as ${last.state}`);
      ui.say("One task, taken once; one report, collected once, in the chat's own words.");

      await pressFirst(ui, 'button "Connect');
      await pressFirst(ui, 'button "Team');
      await ui.expectText("Reported completed");
      await sleep(3000);
      for (const [who, pid] of [["the orchestrator", lead.pid], ["the other chat", worker.pid]]) ui.nothingSince(pid, since, `After the task, in ${who}`);
      ui.say("Plyloft typed nothing into either chat.");
    },
  },
  {
    name: "github-delete-at-once",
    about: "On a GitHub Issues board a new card is deleted before its issue has a number, and the number comes in the Undo time: the card stays deleted, after a Sync and a restart too, and its one issue is closed.",
    github: true,
    async run({ app, ui }) {
      // Not a word of the sheet's own buttons: "Delete" would find this card.
      const TITLE = "Gone at once";
      const issues = () => readIssues(ui.paths.control);
      const mine = () => issues().filter((i) => i.title === TITLE);
      const listed = (since) => ui.log().some((e) => e.event === "gh" && e.at >= since && e.args[1] === "list");
      await ui.board();
      await ui.waitText(FIRST_ISSUE, 30);

      ui.control("gh-hold", "");
      await ui.press("New card", "button", { index: 0 });
      await ui.waitText('textbox "New card title"');
      await ui.type("New card title", TITLE, "textbox", { submit: true });
      await until("its issue to be asked for", 20, () => ui.log().some((e) => e.event === "ghHeld"));
      await ui.openCard(TITLE);
      await ui.press("More for this card", "button");
      await ui.press("Delete card…", "menuitem");
      await ui.waitText('dialog "Delete card?"');
      check(!(await ui.shows("backed by GitHub issue")), "the card has an issue before GitHub gave it one");
      await ui.press("Delete", "button");
      // GitHub answers now, well inside the six seconds of Undo.
      ui.forget("gh-hold");
      await until("the issue to be made", 5, () => mine().length > 0);

      const stays = async (when) => {
        const titles = await boardTitles(app);
        check(!titles.includes(TITLE), `${when}: the card is back`);
        check(titles.includes(FIRST_ISSUE), `${when}: the card of the other issue is gone`);
        check(mine().length === 1, `${when}: ${mine().length} issues for one card`);
        check(mine()[0].state === "CLOSED", `${when}: its issue is still open`);
        const first = issues().find((i) => i.number === 1);
        check(first.state === "OPEN" && first.title === FIRST_ISSUE, `${when}: the other issue changed`);
        ui.say(`${when}: the card is gone and its one issue is closed.`);
      };
      await until("the card and its issue to go", 30, async () => mine()[0].state === "CLOSED" && !(await boardTitles(app)).includes(TITLE)).catch(() => {});
      await stays("After Undo's time");
      check(!(await ui.shows("The card wasn't deleted")), "Plyloft says the card wasn't deleted");

      const syncs = async (act) => {
        const since = Date.now();
        await act();
        await until("the issues to be read again", 30, () => listed(since));
        await sleep(4000);
      };
      await ui.board();
      await syncs(async () => {
        await ui.press("More for the Board", "button");
        await ui.press("Sync with GitHub", "menuitem");
      });
      await stays("After a Sync");
      await app.quit();
      await syncs(async () => {
        await app.start();
        await ui.board();
      });
      await stays("After a restart");
    },
  },
  {
    name: "narrow-window",
    about: "The smallest window Plyloft allows, 900 by 600: what the Board, a card with its Builder, a sheet, Terminals and the Inbox need is on screen, whole and not covered.",
    async run({ app, ui }) {
      await app.call("app.resize", SMALLEST);
      await until("the small window", 10, async () => {
        const { viewport } = await ui.locate("Toggle sidebar", "button");
        return viewport.width === SMALLEST.width && viewport.height === SMALLEST.height;
      });
      const reach = async (where, controls) => {
        for (const [name, role = "button", index] of controls) await ui.reaches(name, role, index, where);
        ui.say(`${where}: ${controls.map(([name]) => `“${name}”`).join(", ")} can be pressed.`);
      };
      await ui.board();
      await reach("The Board", [["New card", "button", 0], ["More for the Board"], ["Toggle sidebar"]]);
      await ui.openSidebar();
      await reach("The sidebar, over the page", [["Board", "button", 0], ["Terminals", "button", 0], ["Inbox", "button", 0]]);
      await ui.click("Board", "button", 0);
      await ui.startBuild("Card A");
      await reach("A card with its Builder", [["Other ways: Finish and check"], ["More for this card"], ["Open the Builder", "button", 0]]);
      await ui.press("More for this card", "button");
      await reach("The card's menu", [["Delete card…", "menuitem"]]);
      await ui.press("Delete card…", "menuitem");
      await ui.waitText('dialog "Delete card?"');
      await reach("A sheet", [["Cancel"]]);
      await ui.press("Cancel", "button");
      await ui.press("Open the Builder", "button", { index: 0 });
      await ui.waitText('region "Claude session"');
      await reach("The Builder's session", [["terminal", "terminal"]]);
      const tile = await ui.newTile();
      // A tile's own buttons show under the pointer or with the focus, and a
      // window that isn't in front (macOS asks something, say) has neither. A
      // tile over the whole grid always shows them, in the same row (it is
      // the only tile here).
      await ui.press("Expand tile", "button");
      await reach("Terminals", [["New"], ["Close tile"]]);
      await ui.press("Restore tile", "button");
      await ui.press("New", "button");
      await reach("The New menu", [["Claude ⌘⇧T", "menuitem"]]);
      await ui.app.call("ui.key", { keys: "escape" });
      await ui.page("Inbox");
      check(await ui.shows('heading "Inbox"'), "the Inbox didn't open");
      await ui.staysSilent(tile.pid, 0, 1, "The tile meanwhile");
    },
  },
];
