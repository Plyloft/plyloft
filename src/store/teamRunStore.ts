/**
 * 1.191.0: the window's part of a Connect team that works by itself. The
 * backend decides (`connect/run.rs`) and lists one step at a time; this opens
 * that chat, in its copy once the copy is ready, and types Plyloft's constant
 * message at a prompt proven empty.
 *
 * - One chat at a time in the whole app (`takeTurn`).
 * - A step is claimed only when it can be done now. The terminal's id is told
 *   to the backend before the terminal starts, so a window loaded again never
 *   opens a second one.
 * - Whatever a chat asks holds that chat alone, with its reason, and is never
 *   answered here. The others go on.
 * - After Stop nothing is opened or typed. A terminal that was starting ends
 *   its start and joins the team; Resume goes on from there.
 */
import { useCallback, useEffect, useState } from "react";
import { copyCreate, copyList, ptyKill, terminalSessionsHistoryAll, type CopyView } from "../ipc";
import { connectControl, connectRunDisk, type ConnectState, type RunAction, type RunSlot, type RunTodo, type SlotState, type SlotWhy, type TeamRun } from "../lib/connectIpc";
import { resumeAccountOf } from "../lib/claudeAccountNames";
import { isAstray, lastRun } from "../lib/connectAccounts";
import { everyBeat } from "../lib/connectTick";
import { plainCopyError } from "../lib/copyWords";
import { newPtyId } from "../lib/earlyPtyEvents";
import { samePath } from "../lib/paths";
import { isWindows } from "../lib/platform";
import { chatNameOf, copyNameOf, copyWaits, kindOf, recordOf, runOn, seenOf, slotIn, type Seen } from "../lib/teamRun";
import { NO_TOOLS_NEXT, resumeMessage, runMessage } from "../lib/teamRunWords";
import { tileScreenNow } from "../lib/tileScreen";
import { promptFree, sendRunMessage, stillUnsent } from "./connectSend";
import { useCopies } from "./copiesStore";
import { useDoctor } from "./doctorStore";
import { openCodexTile } from "./openCodexTile";
import { isUp, takeTurn } from "./reopenAll";
import { holdReopen, settleReopen, useReopen } from "./reopenStore";
import { resumeConversation } from "./resumeConversation";
import { useTiles, type Tile } from "./tileStore";
import { useWorkspaces } from "./workspaceStore";

export interface TeamRunHandle {
  /** The state after it, or the backend's words as the rejection. */
  act: (action: RunAction) => Promise<ConnectState>;
  /** By place: why its copy or its chat couldn't be opened, in words. */
  said: Readonly<Record<string, string>>;
  /** Terminals of the team that no tile of this window shows. */
  hidden: readonly string[];
}

const BEAT_MS = 2000;
const LOOK_MS = 500;
/** Within the two minutes after which the backend gives a step back. */
const SPEAK_MS = 30_000;
/** A chat still without a prompt by then lets the others go on. */
const OPEN_MS = 90_000;
/** The same, for a prompt that isn't free for the message. */
const FREE_MS = 20_000;
/** What a chat asked is over for this long before its place says what else
 *  keeps Plyloft's message back. */
const OVER_MS = 6000;
/** What the chat itself keeps a place for. It can change while the place waits. */
const BY_ITS_CHAT: readonly (SlotWhy | null)[] = ["trust", "signIn", "permission", "question", "text", "busy", "unclear"];
/** One that prints so often that nothing could be written is tried this often
 *  once that was said. */
const AGAIN_MS = 10_000;
/** A chat that got the message calls Connect sooner than this. */
const ANSWER_MS = 15_000;
const COPY_MS = 5000;
/** A program gets 5 seconds to end by itself when its terminal is closed. */
const END_MS = 10_000;
const DISK_MS = 30_000;

const NOT_THERE = "Its conversation isn’t in this project’s record any more.";
const ELSEWHERE = "Its conversation looks open somewhere else on this computer. Close it there first";
const NO_TOOLS = "Its chat is open without Connect. Try again closes it and opens the same conversation with Connect";
const NO_TOOLS_BUSY = "Its chat is open without Connect, and is busy. Try again when it has finished";
const NOT_ITS_ACCOUNT = "Its conversation can’t be opened on the account it last ran on. Press Stop, then Resume team: there you can choose another account";
const NO_START = "Its program can’t start on this computer now.";

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const words = (e: unknown) => (typeof e === "string" ? e : "Plyloft couldn’t do it.");
const allTiles = () => Object.values(useTiles.getState().byWorkspace).flatMap((w) => w.tiles);
const tileOf = (pty: string) => allTiles().find((t) => t.ptyId === pty || (!t.ptyId && t.wantedPty === pty));
const seen = (tile: Tile): Seen => seenOf(tile, tileScreenNow(tile.id));

class Driver {
  latest: ConnectState | null = null;
  said: Record<string, string> = {};
  hidden: string[] = [];
  /** How many hooks show it: none, and nothing new is begun. */
  shown = 0;
  changed: (() => void) | null = null;
  private running = false;
  /** The terminals this window knows. Any other is from before a reload. */
  private mine = new Set<string>();
  /** Places whose old terminal is being ended: not opened before that. */
  private ending = new Set<string>();
  /** By place: when its old terminal was ended here. */
  private endedAt = new Map<string, number>();
  /** By place: the tile of a chat without Connect the person was told of. */
  private toldOf = new Map<string, string>();
  /** Places that open a conversation of before, not a new chat. */
  private reopens = new Set<string>();
  /** The tile of a place that no chat has joined yet. */
  private tileBy = new Map<string, string>();
  private since = new Map<string, number>();
  private left = new Map<string, { text?: string; at: number; worked: boolean }>();

  constructor(readonly ws: string) {}

  opened(pty: string | null | undefined): boolean {
    return !!pty && this.mine.has(pty);
  }

  see(state: ConnectState): void {
    if (!this.latest || state.version >= this.latest.version) this.latest = state;
  }

  forget(): void {
    if (!this.running) this.latest = null;
  }

  /** In a tile again: at the person's press, or before its first message. */
  private async bringBack(slot: string): Promise<ConnectState> {
    const pty = this.latest?.run?.slots.find((s) => s.slot === slot)?.pty;
    this.ending.add(slot);
    try {
      const next = await this.send({ op: "bringBack", slot });
      if (pty) await ptyKill(pty).catch(() => {});
      this.endedAt.set(slot, Date.now());
      this.hide(this.hidden.filter((p) => p !== pty));
      return next;
    } finally {
      this.ending.delete(slot);
    }
  }
  private hide(next: string[]): void {
    this.hidden = next;
    this.changed?.();
  }

  act(action: RunAction): Promise<ConnectState> {
    return action.op === "bringBack" ? this.bringBack(action.slot) : this.send(action);
  }
  private async send(action: RunAction): Promise<ConnectState> {
    const next = await connectControl(this.ws, action, null);
    if (next) this.see(next);
    return next;
  }

  private async view(): Promise<void> {
    const next = await connectControl(this.ws, { op: "view" }, null).catch(() => null);
    if (next) this.see(next);
  }

  private run(id: string): TeamRun | null {
    return this.shown > 0 && this.latest?.run?.id === id ? this.latest.run : null;
  }
  private slot(run: string, slot: string): RunSlot | null {
    return this.latest ? slotIn(this.latest, run, slot) : null;
  }
  private goesOn = (id: string) => !!this.run(id) && runOn(this.latest!);

  /** False: the backend didn't take it. The place is no longer ours. */
  private async tell(slot: string, state: SlotState, why: SlotWhy | null = null, more: { pty?: string; copy?: string | null } = {}): Promise<boolean> {
    return this.act({ op: "slotState", slot, state, why, ...(more.pty ? { pty: more.pty } : {}), ...(more.copy ? { copy: more.copy } : {}) })
      .then(() => true, () => false);
  }
  private say(slot: string, text: string | null): void {
    if ((this.said[slot] ?? null) === text) return;
    const { [slot]: _, ...rest } = this.said;
    this.said = text ? { ...rest, [slot]: text } : rest;
    this.changed?.();
  }
  /** True once in `ms` for this key. */
  private due(key: string, ms: number): boolean {
    const now = Date.now();
    if (now - (this.since.get(key) ?? -Infinity) < ms) return false;
    this.since.set(key, now);
    return true;
  }

  private forgetOver(over: string): void {
    for (const key of [...this.since.keys()]) if (key.startsWith(over)) this.since.delete(key);
  }

  async go(): Promise<void> {
    const id = this.latest?.run?.id;
    if (this.running || !id || !this.run(id)) return;
    this.running = true;
    try {
      await this.recover(id);
      if (this.goesOn(id)) await this.lookAtHeld(id);
      let last = "";
      while (this.goesOn(id)) {
        const todo: RunTodo | undefined = this.latest!.run!.todo[0];
        const key = todo && `${todo.slot} ${todo.do}`;
        if (!todo || key === last || this.ending.has(todo.slot)) break;
        last = key;
        const message = todo.do === "message" || todo.do === "resume";
        if (!(await (message ? this.message(id, todo) : this.open(id, todo)))) break;
      }
    } finally {
      this.running = false;
    }
  }

  /** A terminal without a tile was started before this window was loaded
   *  again: nobody can see it or answer it. One that got no message yet is
   *  ended before its place is opened again, so there are never two. */
  private async recover(id: string): Promise<void> {
    for (const { slot, pty, state, chat, copyId } of this.run(id)?.slots ?? []) {
      if (!pty || this.mine.has(pty)) continue;
      this.mine.add(pty);
      if (tileOf(pty) || state === "gone") continue;
      if (state === "on" || state === "messaging" || (chat && state !== "toMessage")) {
        this.hide([...this.hidden, pty]);
        continue;
      }
      // One that had joined leaves the team first: its end would read as
      // closed by the person, and the orchestrator's pauses the team.
      if (chat) {
        await this.bringBack(slot).catch(() => this.hide([...this.hidden, pty]));
        continue;
      }
      await ptyKill(pty).catch(() => {});
      await this.tell(slot, "toOpen", null, { copy: copyId });
    }
  }

  // ── Opening ───────────────────────────────────────────────────────

  private async open(id: string, todo: RunTodo): Promise<boolean> {
    const project = useWorkspaces.getState().workspaces.find((w) => w.id === this.ws);
    // Also in a window nobody sees: `connectTick.ts` keeps the page going.
    if (!project || !useDoctor.getState().env) return false;
    if (todo.provider === "Codex" && this.codexStarts(todo.place === "project" ? project.cwd : null)) return false;
    const turn = takeTurn();
    if (!turn) return false;
    try {
      await this.act({ op: "claimSlot", slot: todo.slot });
    } catch {
      turn();
      return false;
    }
    this.say(todo.slot, null);
    if (todo.do === "reopen") this.reopens.add(todo.slot);
    else this.reopens.delete(todo.slot);
    const told: { pty?: string; copy?: string | null } = { copy: todo.copyId };
    const speak = setInterval(() => void this.tell(todo.slot, "opening", null, told), SPEAK_MS);
    // Its own tiles don't put away what is offered to reopen here.
    const offered = (useReopen.getState().byWorkspace[this.ws] ?? []).find((r) => todo.conversation && r.cliSessionId === todo.conversation);
    const settled = new Map<string, string | null>();
    holdReopen(this.ws);
    try {
      const tile = await this.start(id, todo, project.cwd, told);
      if (tile) {
        if (offered) settled.set(offered.id, tile.id);
        await this.join(id, todo, tile.id, told);
      }
    } catch (e) {
      this.say(todo.slot, words(e));
      await this.tell(todo.slot, "held", "failed", told);
    } finally {
      clearInterval(speak);
      settleReopen(this.ws, settled);
      turn();
    }
    return true;
  }

  /** Windows can't tell apart two Codex that begin together in one folder:
   *  one the person opened there comes up first. */
  private codexStarts(folder: string | null): boolean {
    return isWindows() && !!folder && allTiles().some((t) => t.kind === "codex" && samePath(t.cwd, folder) && !isUp(t) && Date.now() - t.startedAt < OPEN_MS);
  }

  private async hold(slot: string, why: SlotWhy, told: { pty?: string; copy?: string | null }, text: string | null = null): Promise<null> {
    this.say(slot, text);
    await this.tell(slot, "held", why, told);
    return null;
  }

  /** The tile of this place, or null once the backend heard why not. */
  private async start(id: string, todo: RunTodo, project: string, told: { pty?: string; copy?: string | null }): Promise<Tile | null> {
    const { slot } = todo;
    // One that took too long before may still be there: it is that chat.
    const before = allTiles().find((t) => t.id === this.tileBy.get(slot));
    // Named before it starts: one that has not started yet is there too.
    const there = before?.ptyId ?? before?.wantedPty;
    // The press that follows the words saying that it is closed.
    if (before && !before.pendingClose && before.status === "running" && this.toldOf.get(slot) === before.id) {
      const why = await this.closeWithoutTools(slot, before.id);
      if (why) {
        await this.hold(slot, "noTools", told);
        const now = allTiles().find((t) => t.id === before.id);
        if (now) this.sayWithoutTools(slot, now);
        return null;
      }
      this.tileBy.delete(slot);
    } else if (before && !before.pendingClose && before.status === "running" && there) {
      told.pty = there;
      return (await this.tell(slot, "opening", null, told)) ? before : null;
    }
    /** Right before a terminal: named to the backend, and Stop looked at
     *  once more. Null: nothing is opened, the copy stays its place's. */
    const name = async (): Promise<string | null> => {
      const pty = newPtyId();
      if (!this.goesOn(id)) {
        await this.tell(slot, "toOpen", null, told);
        return null;
      }
      told.pty = pty;
      if (!(await this.tell(slot, "opening", null, told))) return null;
      if (this.goesOn(id)) {
        this.mine.add(pty);
        return pty;
      }
      delete told.pty;
      await this.tell(slot, "toOpen", null, told);
      return null;
    };
    const env = useDoctor.getState().env;
    const kind = kindOf(todo.provider);
    if (todo.do === "reopen") return this.reopen(id, todo, told, name);
    let cwd = project;
    if (todo.place === "copies") {
      const copy = await this.copy(id, todo, project, told);
      if (!copy) return null;
      cwd = copy.path;
    }
    const pty = await name();
    if (!pty) return null;
    const run = this.run(id);
    const opts = { pty, plain: run ? chatNameOf(run, slot) : undefined };
    // None chosen: the one new chats start on, as in New.
    const on = todo.account ? { account: todo.account } : {};
    const tile = kind === "claude" ? useTiles.getState().addClaudeTile(this.ws, cwd, { ...opts, ...on }) : openCodexTile(this.ws, cwd, env, "codex", opts);
    if (!tile) return this.hold(slot, "failed", told, NO_START);
    this.tileBy.set(slot, tile.id);
    return tile;
  }

  private async reopen(id: string, todo: RunTodo, told: { pty?: string; copy?: string | null }, name: () => Promise<string | null>): Promise<Tile | null> {
    const { slot } = todo;
    const all = await terminalSessionsHistoryAll().catch(() => null);
    const row = all && todo.conversation ? recordOf(all.sessions, this.ws, todo.provider, todo.conversation) : undefined;
    if (!row?.cliSessionId) return this.hold(slot, "failed", told, NOT_THERE);
    const { cliSessionId } = row;
    if (!this.goesOn(id)) {
      await this.tell(slot, "toOpen", null, told);
      return null;
    }
    // It would go on with another account, and nobody chose that.
    if (row.kind === "claude" && isAstray(lastRun(all!.sessions, cliSessionId))) return this.hold(slot, "failed", told, NOT_ITS_ACCOUNT);
    const again = () => resumeConversation({
      workspaceId: this.ws, cwd: row.cwd, kind: row.kind, cliSessionId,
      // The planner's title speaks of the goal. Any other's comes from Plyloft's
      // message, much the same for each: only the person's own name is kept.
      ...(todo.part === "lead" || row.titleSource === "user" ? { title: row.title ?? null, titleSource: row.titleSource ?? null } : { title: null, titleSource: null }), account: resumeAccountOf(row),
      plain: this.latest?.run ? chatNameOf(this.latest.run, slot) : undefined,
    }, useDoctor.getState().env, { show: false, start: name });
    let out = await again();
    // The one that has it open may be the program Plyloft just ended there.
    const until = (this.endedAt.get(slot) ?? 0) + END_MS;
    while (out.kind === "failed" && out.busy && Date.now() < until && this.run(id)) {
      await sleep(LOOK_MS);
      out = await again();
    }
    if (out.kind === "failed" && out.busy) return this.hold(slot, "failed", told, ELSEWHERE);
    if (out.kind === "shown" && (await this.lacksTools(out.tileId))) {
      const why = await this.closeWithoutTools(slot, out.tileId);
      return why ? this.hold(slot, "failed", told, why) : this.reopen(id, todo, told, name);
    }
    if (out.kind === "failed") return out.stopped ? null : this.hold(slot, out.folderGone && todo.place === "copies" ? "noCopy" : "failed", told, out.message);
    this.tileBy.set(slot, out.tileId);
    return allTiles().find((t) => t.id === out.tileId) ?? null;
  }

  /** The person opened it while Connect was off: it can't join a team. */
  private async lacksTools(tileId: string): Promise<boolean> {
    for (let waited = 0; waited < OPEN_MS; waited += LOOK_MS) {
      const tile = allTiles().find((t) => t.id === tileId);
      if (!tile || seen(tile).at === "ended") return false;
      if (tile.ptyId && seen(tile).at !== "starting") {
        await this.view();
        const node = this.latest?.nodes.find((n) => n.pty === tile.ptyId);
        return !!node && !node.capable && !node.trialAvailable;
      }
      await sleep(LOOK_MS);
    }
    return false;
  }

  /** What Try again would do now. Only the words that say it closes the chat
   *  let the next press do that: after any other it is looked at again. */
  private sayWithoutTools(slot: string, tile: Tile): void {
    const { at } = seen(tile);
    if (at === "prompt") this.toldOf.set(slot, tile.id);
    else this.toldOf.delete(slot);
    this.say(slot, NO_TOOLS_NEXT[at === "prompt" ? (this.reopens.has(slot) ? "same" : "fresh") : at === "text" || at === "asks" ? at : "notFree"]);
  }

  /** Null: it was closed. Only at the press that follows the words saying so,
   *  and only at a prompt with nothing in it. */
  private async closeWithoutTools(slot: string, tileId: string): Promise<string | null> {
    const tile = allTiles().find((t) => t.id === tileId);
    if (this.toldOf.get(slot) !== tileId) {
      this.toldOf.set(slot, tileId);
      return NO_TOOLS;
    }
    // Whatever comes of it, the next words have to say it again first.
    this.toldOf.delete(slot);
    if (!tile || seen(tile).at !== "prompt") return NO_TOOLS_BUSY;
    await useTiles.getState().closeTile(tileId);
    for (let waited = 0; waited < END_MS && allTiles().some((t) => t.id === tileId); waited += LOOK_MS) await sleep(LOOK_MS);
    this.endedAt.set(slot, Date.now());
    return allTiles().some((t) => t.id === tileId) ? NO_TOOLS_BUSY : null;
  }

  /** Its copy, ready to work in: the one it has, the one a window loaded
   *  again was making for it, or a new one. */
  private async copy(id: string, todo: RunTodo, project: string, told: { copy?: string | null }): Promise<CopyView | null> {
    const { slot } = todo;
    const name = copyNameOf(this.latest!.run!, slot);
    const rows = await copyList(this.ws);
    let copy = rows.find((r) => r.state === "active" && r.present && (r.id === todo.copyId || r.name === name));
    if (!copy) {
      const disk = await connectRunDisk(project).catch(() => null);
      if (disk && !disk.enough) return this.hold(slot, "disk", {});
      if (!this.goesOn(id)) {
        await this.tell(slot, "toOpen");
        return null;
      }
      try {
        copy = await copyCreate(this.ws, name, kindOf(todo.provider));
      } catch (e) {
        return this.hold(slot, "noCopy", {}, plainCopyError(e).body);
      }
      useCopies.getState().upsert(this.ws, copy);
    }
    told.copy = copy.id;
    const why = copyWaits(copy);
    return why ? this.hold(slot, why, told) : copy;
  }

  /** Until it is at its prompt, asks something, or ended. Stop doesn't cut
   *  it short: a terminal that has started is seen through. */
  private async join(id: string, todo: RunTodo, tileId: string, told: { pty?: string; copy?: string | null }): Promise<void> {
    const { slot } = todo;
    let shown = 0;
    for (;;) {
      // The team ended: the chat stays, as any other.
      if (!this.run(id)) return;
      const tile = allTiles().find((t) => t.id === tileId);
      if (!tile || tile.pendingClose) {
        if (todo.part === "lead") await this.tell(slot, "held", "failed", told);
        else await this.tell(slot, "gone", "skipped", told);
        return;
      }
      if (tile.ptyId && told.pty !== tile.ptyId) {
        told.pty = tile.ptyId;
        this.mine.add(tile.ptyId);
        if (!(await this.tell(slot, "opening", null, told))) return;
      }
      const at = seen(tile);
      if (at.at === "ended" || shown >= OPEN_MS) return void (await this.hold(slot, "failed", told));
      if (at.at === "asks") return void (await this.hold(slot, at.why, told));
      if (at.at !== "starting" && (await this.joined(slot, tile.ptyId!, told.copy))) return;
      await sleep(LOOK_MS);
      shown += LOOK_MS;
    }
  }

  private async joined(slot: string, pty: string, copy?: string | null): Promise<boolean> {
    try {
      const next = await this.act({ op: "joinRun", slot, pty, copy: copy ?? null });
      this.say(slot, null);
      const tile = tileOf(pty);
      if (tile && next?.run?.slots.find((s) => s.slot === slot)?.why === "noTools") {
        this.tileBy.set(slot, tile.id);
        this.sayWithoutTools(slot, tile);
        return true;
      }
      // From here its terminal can go on to another conversation: the place
      // is opened again by its own, never by this tile.
      this.tileBy.delete(slot);
      return true;
    } catch (e) {
      this.say(slot, words(e));
      return false;
    }
  }

  // ── The message ───────────────────────────────────────────────────

  private async message(id: string, todo: RunTodo): Promise<boolean> {
    const { slot, pty } = todo;
    const tile = pty ? tileOf(pty) : undefined;
    if (!pty || !tile) return false;
    const key = `free ${slot} ${pty}`;
    const still = () => {
      const now = this.slot(id, slot);
      return this.goesOn(id) && now?.pty === pty && (now.state === "toMessage" || now.state === "messaging") ? null : "The team was stopped.";
    };
    // Proven before the step is taken: each message costs a wake.
    const free = await promptFree(pty, still, true);
    if (!free.ok) {
      if (still()) return false;
      const at = seen(tile);
      if (!this.since.has(key)) this.since.set(key, Date.now());
      const late = Date.now() - this.since.get(key)! >= FREE_MS;
      // The backend pauses the team at a usage limit, and sees an end.
      if (at.at === "limit" || at.at === "ended") return false;
      const why: SlotWhy | null = at.at === "asks" ? at.why : at.at === "text" ? "text" : !late ? null : at.at === "working" ? "busy" : "unclear";
      if (!why) return false;
      this.since.delete(key);
      return this.tell(slot, "held", why);
    }
    this.since.delete(key);
    await this.view();
    if (still()) return false;
    try {
      await this.act({ op: "claimSlot", slot });
    } catch {
      return false;
    }
    const run = this.run(id);
    const text = run && (todo.do === "message" ? runMessage(todo.part, run.goal) : resumeMessage(todo.part));
    const speak = setInterval(() => void this.tell(slot, "messaging"), SPEAK_MS);
    try {
      const out = text ? await sendRunMessage(pty, text, still) : { sent: false as const, left: false };
      const refused = `refused ${slot} ${pty}`;
      if (out.sent || out.left) this.since.delete(refused);
      else if (!still() && !this.since.has(refused)) this.since.set(refused, Date.now());
      if (out.sent) await this.tell(slot, "on");
      else if (out.left) {
        this.left.set(slot, { text: text!, at: Date.now(), worked: false });
        await this.tell(slot, "held", "sentence");
      } else if (!still() && Date.now() - this.since.get(refused)! >= FREE_MS) {
        // Its prompt reads free each time, and each time the write is refused.
        this.since.set(`again ${slot}`, Date.now());
        await this.tell(slot, "held", "unclear");
      } else await this.tell(slot, "toMessage");
    } finally {
      clearInterval(speak);
    }
    return true;
  }

  /** The sentence of a wake stands in that chat's box, without its Enter. */
  async sentenceLeft(chat: string): Promise<void> {
    const slot = this.latest?.run?.slots.find((s) => s.chat === chat)?.slot;
    if (!slot) return;
    this.left.set(slot, { at: Date.now(), worked: false });
    await this.tell(slot, "held", "sentence");
  }

  // ── What waits for the person ─────────────────────────────────────

  /** Looks whether what held a place is over. Nothing is answered. */
  private async lookAtHeld(id: string): Promise<void> {
    for (const s of (this.run(id)?.slots ?? []).filter((x) => x.state === "held")) {
      if (!this.goesOn(id)) return;
      if (!s.pty) await this.lookAtFolder(s);
      else if (s.why === "sentence") await this.lookAtSentence(s, s.pty);
      else await this.lookAtChat(s, s.pty);
    }
  }

  private async lookAtFolder(s: RunSlot): Promise<void> {
    if (s.why === "disk") {
      const project = useWorkspaces.getState().workspaces.find((w) => w.id === this.ws);
      if (!project || !this.due(`disk ${s.slot}`, DISK_MS)) return;
      const disk = await connectRunDisk(project.cwd).catch(() => null);
      if (disk?.enough) await this.tell(s.slot, "toOpen");
      return;
    }
    if (s.why !== "settingUp" && s.why !== "setupFailed") return;
    if (!this.due(`copy ${s.slot}`, COPY_MS)) return;
    const rows = await copyList(this.ws).catch(() => null);
    if (!rows) return;
    const copy = rows.find((r) => r.id === s.copyId && r.state === "active" && r.present);
    const why = copy ? copyWaits(copy) : "noCopy";
    if (!why) await this.tell(s.slot, "toOpen", null, { copy: s.copyId });
    else if (why !== s.why) await this.tell(s.slot, "held", why, { copy: s.copyId });
  }

  private async lookAtChat(s: RunSlot, pty: string): Promise<void> {
    const tile = tileOf(pty);
    if (!tile) return;
    const peer = this.latest?.nodes.find((n) => n.pty === pty);
    // By hand until it is opened again.
    if (s.why === "noTools" && !peer?.capable) return this.sayWithoutTools(s.slot, tile);
    if (s.why === "trial" && !peer?.capable) return;
    // The backend's own reason, until the chat answers it.
    if (s.why === "noAnswer") return;
    const at = seen(tile);
    const over = `over ${s.slot} `;
    if (at.at === "asks") {
      this.forgetOver(over);
      if (at.why !== s.why) await this.tell(s.slot, "held", at.why);
      return;
    }
    if (at.at === "ended" || at.at === "limit") return;
    // Going on comes first, below: this only corrects what the place says.
    // All that the screen reader doesn't know reads as work, also a sign-in
    // that goes on in the browser: it works only over its own box.
    const box = tileScreenNow(tile.id)?.boxDrawn === true;
    if (at.at === "working" && !box && s.why === "signIn") return this.forgetOver(over);
    const now: SlotWhy = at.at === "text" ? "text" : at.at === "working" && box ? "busy" : "unclear";
    if (now === s.why || !BY_ITS_CHAT.includes(s.why)) this.forgetOver(over);
    else {
      if (!this.since.has(over + now)) {
        this.forgetOver(over);
        this.since.set(over + now, Date.now());
      }
      const free = at.at === "prompt" && !!s.chat && (await promptFree(pty, () => null, true)).ok;
      if (!free && Date.now() - this.since.get(over + now)! >= (at.at === "starting" || !box ? FREE_MS : OVER_MS)) {
        this.forgetOver(over);
        await this.tell(s.slot, "held", now);
        return;
      }
    }
    if (at.at === "starting") return;
    if (!s.chat) {
      if (this.due(`join ${s.slot}`, COPY_MS)) await this.joined(s.slot, pty, s.copyId);
      return;
    }
    if (this.since.has(`refused ${s.slot} ${pty}`) && !this.due(`again ${s.slot}`, AGAIN_MS)) return;
    if (at.at === "prompt" && (await promptFree(pty, () => null, true)).ok) await this.tell(s.slot, "toMessage");
  }

  /** Its box is empty again: the person sent what stood there, or took it
   *  away. A role message taken away is written again, a wake isn't. */
  private async lookAtSentence(s: RunSlot, pty: string): Promise<void> {
    const left = this.left.get(s.slot);
    const tile = tileOf(pty);
    if (!tile) return;
    if (seen(tile).at === "working" && left) left.worked = true;
    if (stillUnsent(pty, left?.text)) return;
    const done = async (state: "on" | "toMessage") => {
      if (await this.tell(s.slot, state)) this.left.delete(s.slot);
    };
    if (!left?.text) return done("on");
    const sent = left.worked || (tile.submittedAt ?? 0) > left.at;
    if (sent && this.latest?.nodes.find((n) => n.pty === pty)?.ready) return done("on");
    if (sent && Date.now() - left.at < ANSWER_MS) return;
    if ((await promptFree(pty, () => null, true)).ok) return done("toMessage");
  }
}

const drivers = new Map<string, Driver>();
const driverOf = (ws: string) => {
  let d = drivers.get(ws);
  if (!d) drivers.set(ws, (d = new Driver(ws)));
  return d;
};

/** A terminal the team opened, not the person: it never takes them off the page they are on. */
export const teamOpened = (ws: string, tile: Pick<Tile, "ptyId" | "wantedPty">) => !!drivers.get(ws)?.opened(tile.ptyId ?? tile.wantedPty);

export function sentenceLeft(ws: string, chat: string): void {
  void drivers.get(ws)?.sentenceLeft(chat);
}

/** Does the steps the backend lists for a run, one at a time. */
export function useTeamRun(ws: string, state: ConnectState, _tiles: readonly Tile[]): TeamRunHandle {
  const [said, setSaid] = useState<Record<string, string>>({});
  const [hidden, setHidden] = useState<readonly string[]>([]);
  useEffect(() => {
    const d = driverOf(ws);
    // A workspace opened again counts its versions from the start.
    if (!d.shown) d.forget();
    d.shown += 1;
    d.changed = () => {
      setSaid(d.said);
      setHidden(d.hidden);
    };
    d.changed();
    return () => {
      d.shown -= 1;
      if (!d.shown) d.changed = null;
    };
  }, [ws]);
  const run = state.run?.id;
  useEffect(() => {
    const d = driverOf(ws);
    d.see(state);
    if (run) void d.go();
  }, [ws, state, run]);
  useEffect(() => {
    if (!run) return;
    return everyBeat(BEAT_MS, () => void driverOf(ws).go());
  }, [ws, run]);
  const act = useCallback((action: RunAction) => driverOf(ws).act(action), [ws]);
  return { act, said, hidden };
}

export function resetTeamRunForTests(): void {
  drivers.clear();
}
