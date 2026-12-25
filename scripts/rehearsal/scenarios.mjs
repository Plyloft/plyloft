// The rehearsal's scenarios, by priority. Each starts from a profile and a
// repository of its own and can be run alone by name. `run` gets the app and
// the page (ui.mjs); what must hold is a `check`, anything else that goes
// wrong is a broken rehearsal, not a defect.
import { alive, sleep, until } from "./app.mjs";
import { endOf, sessionsOf, submittedBy } from "./lib.mjs";
import { SECOND } from "./sandbox.mjs";
import { check } from "./ui.mjs";

const SCREENS = ["permission", "trust", "prompt"];

async function gone(ui, pid, seconds, what) {
  const began = Date.now();
  await until(`${what} to end`, seconds, () => !alive(pid), 50).catch(() => check(false, `${what} (pid ${pid}) still runs ${seconds} s later`));
  return (Date.now() - began) / 1000;
}

/** It ended by a hangup, having read all it was sent up to then: only so is
 *  its silence a proof. */
function readToTheEnd(ui, pid, what) {
  check(endOf(ui.log(), pid), `${what}: the session was killed, so what it was sent last isn't known`);
}

/** Closes a session on each screen: not a byte, and the process ends. */
async function closesSilently(ui, { open, close, what }) {
  for (const screen of SCREENS) {
    const session = await open();
    await ui.screen(session.pid, screen);
    check(alive(session.pid), `the session ended by itself on “${screen}”`);
    const since = Date.now();
    await close(screen, session);
    await gone(ui, session.pid, 15, "the session");
    readToTheEnd(ui, session.pid, `${what} on “${screen}”`);
    ui.nothingSince(session.pid, since, `${what} on “${screen}”`);
    ui.say(`${what} on “${screen}”: 0 bytes, the process ended.`);
    await sleep(500);
  }
}

async function newTile(ui) {
  await ui.page("Terminals");
  return ui.newSession(async () => {
    if (await ui.shows('button "Claude ⌘⇧T"')) return ui.press("Claude ⌘⇧T", "button");
    await ui.press("New", "button");
    return ui.press("Claude ⌘⇧T", "menuitem");
  });
}

async function quits(app, ui, pids, what) {
  for (const pid of pids) check(alive(pid), `${what}: the session ${pid} had already ended`);
  await app.noteProcesses();
  const seconds = await app.quit();
  await sleep(1000);
  const left = app.leftovers();
  check(left.length === 0, `${what}: still running after the quit: ${left.map((p) => `${p.pid} ${p.command}`).join("; ")}`);
  for (const pid of pids) {
    check(!alive(pid), `${what}: the session ${pid} outlived the app`);
    readToTheEnd(ui, pid, what);
  }
  check(seconds <= 15, `${what}: the app took ${seconds.toFixed(1)} s to quit`);
  return seconds;
}

/** What the page does while a CLI is stopped: each within a second. */
async function answersQuickly(ui, title) {
  const timed = async (what, act) => {
    const measure = async () => {
      const began = Date.now();
      await act();
      return Date.now() - began;
    };
    let ms = await measure();
    // A busy computer can be slow once; an app held by the CLI is every time.
    if (ms >= 1000) ms = await measure();
    check(ms < 1000, `with the CLI stopped, ${what} took ${ms} ms`);
    return `${what} ${ms} ms`;
  };
  const seen = [];
  seen.push(await timed("another page", async () => {
    await ui.click("Terminals", "button", 0);
    await until("Terminals", 5, () => ui.shows('heading "Terminals"'), 20);
  }));
  const word = `alive${Date.now() % 100000}`;
  const shell = await until("a shell", 10, async () => /terminal "(shell \d+)"/.exec(await ui.tree('terminal "shell'))?.[1]);
  seen.push(await timed("a line in a shell", async () => {
    await ui.app.call("ui.type", { name: shell, role: "terminal", text: `echo ${word}-$((40+2))\r` });
    await until("the shell's answer", 5, async () => (await ui.app.call("ui.terminal", { name: shell, role: "terminal" })).lines.some((l) => l.includes(`${word}-42`)), 20);
  }));
  seen.push(await timed("back to the card", async () => {
    await ui.click("Board", "button", 0);
    await until("the card", 5, () => ui.shows(`heading "${title}"`), 20);
  }));
  ui.say(`With the CLI stopped: ${seen.join(", ")}.`);
}

async function newShell(ui) {
  await ui.page("Terminals");
  await ui.press("Shell ⌘T", "button");
  await until("the shell's prompt", 15, async () => (await ui.app.call("ui.terminal", { name: "shell 1", role: "terminal" }).catch(() => ({ lines: [] }))).lines.some((l) => l.includes("rehearsal %")));
}

async function openBuilder(ui) {
  await ui.press("Open the Builder", "button", { index: 0 });
  await ui.waitText('region "Claude session"');
  await sleep(500);
}

/** Types “abc” into a stopped Builder, has Plyloft send it a message, and
 *  lets it read again. */
async function typesUnread(ui, pid, message) {
  stop(pid);
  const since = Date.now();
  try {
    await ui.type("terminal", "abc", "terminal");
    await sleep(500);
    await message();
    await ui.expectText("A Plyloft message is waiting", 20);
  } finally {
    go(pid);
  }
  await until("the letters to be read", 5, () => ui.log().some((e) => e.pid === pid && e.event === "received" && e.at >= since));
  return since;
}

/** With “abc” drawn, `text` waits; once it is cleared, it goes in alone. */
async function lettersHold(ui, pid, since, text) {
  await sleep(6000);
  const early = submittedBy(ui.log(), pid, since);
  check(early.length === 0, `the message didn't wait for the person's letters: ${JSON.stringify(early[0]?.text.slice(0, 60))} went in`);
  if (!(await ui.shows('region "Claude session"'))) await openBuilder(ui);
  await until("the letters in the terminal", 10, async () => (await ui.app.call("ui.terminal", { name: "terminal", role: "terminal" })).lines.some((l) => /^❯ abc\s*$/.test(l)));
  await sleep(2000);
  check(submittedBy(ui.log(), pid, since).length === 0, "the message went in when the terminal was opened again");
  ui.say("The terminal shows the letters and the message still waits.");
  for (let i = 0; i < 3; i += 1) await ui.app.call("ui.key", { name: "terminal", role: "terminal", keys: "backspace" });
  const [sent] = await ui.arrivesOnce(pid, since, [text], { seconds: 30 });
  check(!sent.text.startsWith("abc"), "the message went in behind the person's letters");
}

const stop = (pid) => process.kill(pid, "SIGSTOP");
const go = (pid) => process.kill(pid, "SIGCONT");

export const SCENARIOS = [
  {
    name: "close-session",
    about: "A card's Builder is closed while it asks for a permission, asks to trust the folder, or waits at an empty prompt: not a byte reaches it and its process ends.",
    async run({ ui }) {
      let first = true;
      await closesSilently(ui, {
        what: "Close session",
        open: async () => {
          if (first) {
            first = false;
            return ui.startBuild("Card A");
          }
          return ui.newSession(() => ui.press("Resume", "button"));
        },
        close: async () => {
          await ui.press("More for this card", "button");
          await ui.press("Close the Builder session", "menuitem");
          await ui.press("Close session", "button");
          await ui.waitText("Session closed");
        },
      });
    },
  },
  {
    name: "close-tile",
    about: "A Claude tile is closed on the same three screens: not a byte, and its process ends.",
    async run({ ui }) {
      await closesSilently(ui, {
        what: "Close tile",
        open: () => newTile(ui),
        close: async (screen, { pid }) => {
          await ui.press("Close tile", "button");
          // At a prompt it asks only while it still takes the tile for busy.
          await until("the tile to close or ask", 20, async () => (await ui.click("Stop and close", "button").then(() => true, () => false)) || (screen === "prompt" && !alive(pid)));
        },
      });
    },
  },
  {
    name: "quit",
    about: "Plyloft quits with a card's Builder and a Claude tile open on the same three screens: not a byte, and no process is left.",
    async run({ app, ui }) {
      for (const screen of SCREENS) {
        if (screen !== SCREENS[0]) await app.start();
        const tile = await newTile(ui);
        let card;
        if (screen === SCREENS[0]) card = await ui.startBuild("Card A");
        else {
          await ui.openCard("Card A");
          card = await ui.newSession(() => ui.press("Resume", "button"));
        }
        await ui.screen(tile.pid, screen);
        await ui.screen(card.pid, screen);
        const since = Date.now();
        const seconds = await quits(app, ui, [tile.pid, card.pid], `Quit on “${screen}”`);
        for (const s of [tile, card]) ui.nothingSince(s.pid, since, `Quit on “${screen}”`);
        ui.say(`Quit on “${screen}”: 0 bytes in the card's session and in the tile, nothing left running, ${seconds.toFixed(1)} s.`);
      }
    },
  },
  {
    name: "message-at-question",
    about: "Two messages for a Builder that asks something wait, and go in once each, in the order they were sent, when its prompt is back.",
    async run({ ui }) {
      const { pid } = await ui.checkedCard("Card A");
      await ui.screen(pid, "permission");
      const since = Date.now();
      await ui.comment("notes.txt, added line 2", "FIRST-MESSAGE");
      await ui.notRight("SECOND-MESSAGE");
      await ui.expectText("2 messages waiting for its prompt");
      await ui.staysSilent(pid, since, 6, "While it asks");
      await ui.screen(pid, "prompt");
      await ui.arrivesOnce(pid, since, ["FIRST-MESSAGE", "SECOND-MESSAGE"]);
    },
  },
  {
    name: "letters-not-drawn",
    about: "The person types into a Builder that isn't reading, so the letters aren't on the screen yet, and the checks end: the result waits for the letters to be sent or cleared, and never joins them.",
    async run({ ui }) {
      const session = await ui.startBuild("Card A");
      const { pid } = session;
      ui.commit(session, "work for Card A");
      await ui.startChecks();
      await ui.checksStarted(session);
      await until("the snapshot's message", 15, () => submittedBy(ui.log(), pid).some((m) => m.text.includes("Finish and check: snapshot")));
      await sleep(1000);
      await openBuilder(ui);
      const since = await typesUnread(ui, pid, () => ui.passChecks(session));
      await lettersHold(ui, pid, since, "Verification passed");
    },
  },
  {
    name: "letters-terminal-closed",
    about: "The same letters, but the Builder's terminal is closed before they are drawn, and the message is a comment on the changes: it waits all the same.",
    async run({ ui }) {
      const { pid } = await ui.checkedCard("Card A");
      await openBuilder(ui);
      const since = await typesUnread(ui, pid, () => ui.comment("notes.txt, added line 2", "HELD-MESSAGE"));
      await lettersHold(ui, pid, since, "HELD-MESSAGE");
    },
  },
  {
    name: "result-card-closed",
    about: "A card's checks end while another page is open: the Builder is told the result, once.",
    async run({ ui }) {
      const session = await ui.startBuild("Card A");
      ui.commit(session, "work for Card A");
      await ui.startChecks();
      await ui.checksStarted(session);
      await until("the snapshot's message", 15, () => submittedBy(ui.log(), session.pid).some((m) => m.text.includes("Finish and check: snapshot")));
      await ui.openCard("Card B");
      await sleep(1000);
      const since = Date.now();
      await ui.passChecks(session);
      await ui.arrivesOnce(session.pid, since, ["Verification passed"], { seconds: 15 });
    },
  },
  {
    name: "stopped-cli",
    about: "Claude stops reading in a card's chat. The app keeps answering within a second, and after 45 seconds the session is closed, the message is marked and can be sent again, once.",
    async run({ ui }) {
      await newShell(ui);
      await ui.openCard("Card A");
      const { pid } = await ui.newSession(async () => {
        await ui.press("Ask about this card", "button");
        await until("the chat's box", 10, () => ui.type("Message to Claude", "hello there").catch(() => null));
        await ui.press("Send", "button");
      });
      await ui.waitText("PRETEND claude answer 1");
      await sleep(1000);
      stop(pid);
      const long = `LONG-MESSAGE ${"x".repeat(16_000)}`;
      await ui.type("Message to Claude", long);
      const sent = Date.now();
      await ui.press("Send", "button");
      await answersQuickly(ui, "Card A");
      await until("the 45 seconds", 80, () => ui.shows("so Plyloft closed its session before all of this message went in"), 250).catch(() => check(false, "80 s later the stopped session isn't closed"));
      const seconds = (Date.now() - sent) / 1000;
      check(seconds >= 43 && seconds <= 70, `the stopped session was closed after ${seconds.toFixed(0)} s, not about 45`);
      await gone(ui, pid, 15, "the stopped session");
      ui.say(`Closed ${seconds.toFixed(0)} s after the message, and the process ended.`);
      const again = await ui.newSession(async () => {
        await ui.type("Message to Claude", "SENT-AGAIN");
        await ui.press("Send", "button");
      });
      await ui.arrivesOnce(again.pid, 0, ["SENT-AGAIN"]);
      check(!submittedBy(ui.log(), pid).some((m) => m.text.includes("LONG-MESSAGE")), "the stopped session took the message after all");
    },
  },
  {
    name: "plan-retry",
    about: "In Plan with two AIs, Claude stops reading before Codex's critique reaches it. After 45 seconds the plan pauses; Retry opens a new session, never a resumed one, with the whole story in one message.",
    async run({ ui }) {
      ui.control("codex-ms", 6000);
      await ui.openCard("Card A");
      const first = await ui.newSession(async () => {
        await ui.press("Plan it first", "button");
        await ui.press("Plan with two AIs", "menuitem");
        await until("the plan's form", 10, () => ui.type("What should the plan cover?", "ZETA-REQUEST").catch(() => null));
        await ui.press("Start", "button");
      });
      await until("Codex's turn", 30, () => ui.log().some((e) => e.event === "appServer" && e.method === "turn/start"));
      await sleep(500);
      stop(first.pid);
      await until("Codex's answer", 20, () => ui.log().some((e) => e.event === "appServer" && e.method === "answered"));
      const answered = Date.now();
      await until("the pause", 80, () => ui.shows("so Plyloft closed its session. Press Retry this turn"), 250).catch(() => check(false, "80 s later the plan isn't paused"));
      const seconds = (Date.now() - answered) / 1000;
      check(seconds >= 43 && seconds <= 70, `the plan paused after ${seconds.toFixed(0)} s, not about 45`);
      check(!(await ui.shows("It may still arrive")), "the plan says the message may still arrive");
      await gone(ui, first.pid, 15, "the stopped session");
      ui.say(`Paused ${seconds.toFixed(0)} s after Codex answered; Claude's process ended.`);
      const next = await ui.newSession(() => ui.press("Retry this turn", "button"));
      check(!next.resumed && next.session !== first.session, "Retry resumed the closed session instead of opening a new one");
      const [message] = await ui.arrivesOnce(next.pid, 0, ["Plyloft restarted this conversation"]);
      for (const part of ["ZETA-REQUEST", "PRETEND claude answer 1", "PRETEND codex answer 1"]) check(message.text.includes(part), `the message to the new session leaves out “${part}”`);
      ui.say("One message to a new session, with the request, the plan and the critique.");
    },
  },
  {
    name: "queue-quit",
    about: "Two cards in the checks queue: one runs, one waits. Plyloft quits and opens again: nothing is left running, neither card says its checks run or passed, and the checks can be run again.",
    async run({ app, ui }) {
      const cards = [];
      for (const title of ["Card A", "Card B"]) {
        const session = await ui.startBuild(title);
        ui.commit(session, `work for ${title}`);
        cards.push({ title, session });
      }
      const [a, b] = cards;
      await ui.openCard("Card A");
      await ui.startChecks();
      await ui.checksStarted(a.session);
      await ui.openCard("Card B");
      await ui.startChecks();
      await ui.expectText("Checks waiting");
      check(!ui.checksRunning(b.session), "the second card's checks didn't wait their turn");
      const seconds = await quits(app, ui, cards.map((c) => c.session.pid), "Quit with a queue");
      ui.say(`Quit in ${seconds.toFixed(1)} s with one running and one waiting; nothing left.`);
      for (const c of cards) ui.forget(`checks-running-${c.session.cwd.split("/").at(-1)}`);
      const since = Date.now();
      await app.start();
      for (const { title, session } of cards) {
        await ui.openCard(title);
        await ui.expectText("The checks didn't finish");
        check(!ui.checksRunning(session), `${title}'s checks started by themselves`);
        for (const words of ["Running checks", "Checks waiting", "Checks passed", "Ready to ship"]) check(!(await ui.shows(words)), `${title} says “${words}” after the restart`);
      }
      check(sessionsOf(ui.log()).every((s) => s.at < since), "a session opened by itself after the restart");
      await ui.press("Run the checks", "button");
      await ui.checksStarted(b.session);
      await ui.passChecks(b.session);
      await ui.expectText("Checks passed");
    },
  },
  {
    name: "relaunch",
    about: "Plyloft opens again after a quit with a tile and a Builder open: nothing starts or is typed by itself, and Reopen and Resume bring back the same conversations.",
    async run({ app, ui }) {
      const card = await ui.startBuild("Card A");
      const tile = await newTile(ui);
      // A conversation with nothing said isn't one to bring back.
      await ui.type("claude 1", "hello there", "terminal", { submit: true });
      await until("the pretend answer", 10, () => submittedBy(ui.log(), tile.pid).length === 1);
      await sleep(1500);
      await quits(app, ui, [card.pid, tile.pid], "Quit");
      const since = Date.now();
      await app.start();
      await ui.page("Terminals");
      await sleep(4000);
      check(!sessionsOf(ui.log()).some((s) => s.at >= since), "a session opened by itself after the restart");
      ui.say("Nothing opened by itself.");
      const back = async (what, before, press) => {
        const session = await ui.newSession(press);
        check(session.resumed && session.session === before.session, `${what} opened another conversation (${session.session}, not ${before.session})`);
        await ui.staysSilent(session.pid, 0, 3, `${what}, the same conversation`);
      };
      await back("Reopen", tile, () => ui.press("Reopen it", "button"));
      await ui.openCard("Card A");
      await back("Resume", card, () => ui.press("Resume", "button"));
    },
  },
  {
    name: "reopen-all",
    about: "Three sessions in two projects, a quit, and the Inbox's Reopen all: stopped after the first, nothing else starts; the rest is offered then and after another quit, the page stays where it is, and nothing opens by itself.",
    secondProject: true,
    async run({ app, ui }) {
      const said = ["ALPHA-WORDS", "BETA-WORDS", "GAMMA-WORDS"];
      const tiles = [];
      const talk = async (tile, words) => {
        const session = await newTile(ui);
        await ui.type(tile, words, "terminal", { submit: true });
        await until("the pretend answer", 10, () => submittedBy(ui.log(), session.pid).length === 1);
        tiles.push(session);
      };
      await talk("claude 1", said[0]);
      await talk("claude 2", said[1]);
      await ui.project(SECOND.name);
      await talk("claude 1", said[2]);
      const ids = tiles.map((t) => t.session);
      await sleep(1500);

      const openedSince = (since) => sessionsOf(ui.log()).filter((s) => s.at >= since);
      /** Quits, opens again and looks at the Inbox: all three, none started. */
      const again = async (pids, what) => {
        await quits(app, ui, pids, what);
        const since = Date.now();
        await app.start();
        await ui.click("Inbox", "button", 0);
        await ui.expectText('heading "Open when Plyloft quit"');
        await ui.expectText('button "Reopen all 3"');
        await sleep(5000);
        check(openedSince(since).length === 0, `${what}: a session opened by itself after the restart`);
        ui.say("Nothing opened by itself.");
      };
      /** Still the Inbox, still in the second project: the sidebar lists the
       *  first one among the others. */
      const samePage = async (when) => {
        check(await ui.shows('heading "Inbox"'), `${when}: the page is no longer the Inbox`);
        check(!(await ui.shows('heading "Terminals"')), `${when}: Terminals opened`);
        check((await ui.tree("rehearsal,")).includes('button "rehearsal,'), `${when}: the project changed`);
      };

      await again(tiles.map((t) => t.pid), "The first quit");
      await samePage("After the restart");
      // The first one stays busy, so Stop comes while it starts.
      ui.control("screen", "working");
      let since = Date.now();
      await ui.press("Reopen all 3", "button");
      const first = await until("the first session", 30, () => openedSince(since)[0]);
      await ui.press("Stop", "button");
      await ui.expectText("Stopping…");
      check(first.resumed && ids.includes(first.session), `the first one opened another conversation (${first.session})`);
      ui.control("screen", "prompt");
      // Longer than a session that isn't up holds the line (20 s).
      await sleep(24_000);
      const extra = openedSince(since).length - 1;
      check(extra === 0, `${extra} more session(s) opened after Stop`);
      ui.say("Stop after the first: nothing else opened in 24 s.");
      await ui.expectText('button "Reopen all 2"');
      await samePage("After Stop");
      await ui.staysSilent(first.pid, 0, 1, "The reopened session");

      await again([first.pid], "The second quit");
      await samePage("After the second restart");
      since = Date.now();
      await ui.press("Reopen all 3", "button");
      await until("the three sessions", 90, () => openedSince(since).length >= 3);
      await sleep(3000);
      const back = openedSince(since);
      check(back.every((s) => s.resumed) && back.map((s) => s.session).sort().join() === [...ids].sort().join(), `Reopen all opened ${back.map((s) => s.session).join(", ")}, not the same three conversations`);
      for (const s of back) ui.nothingSince(s.pid, 0, "Reopen all");
      for (let i = 1; i < back.length; i += 1) {
        check(ui.log().some((e) => e.pid === back[i - 1].pid && e.event === "screen" && e.at <= back[i].at), "two sessions opened together");
      }
      check(!(await ui.shows('heading "Open when Plyloft quit"')), "the offer is still there with all three back");
      await samePage("After Reopen all");
      ui.say("Reopen all: the same three conversations, one at a time, 0 bytes in them.");
    },
  },
];
