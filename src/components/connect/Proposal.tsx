import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { connectCardsCreate, type ConnectAction, type Proposal, type ProposalBoard, type ProposalOutcome, type ProposedCard, type Provider } from "../../lib/connectIpc";
import { pickerAreas } from "../../lib/areaPicker";
import { areaChoiceLabel } from "../../lib/cardArea";
import { AFTER_MERGE, AT_ONCE, AT_ONCE_DEFAULT, CREATE_AND_START, LINE_HOURS, LINE_HOURS_DEFAULT, lineOpen, ONE_LINE, START_FROM } from "../../lib/cardRun";
import { effectiveBuilderVendor } from "../../lib/cardPage";
import { cardsMoreWords, cardsReceive, cardsStartWords } from "../../lib/connectRunView";
import type { AgentVendor } from "../../lib/roleModels";
import { newCardBuilderVendor } from "../../lib/settingsShape";
import { otherVendor, vendorReadiness } from "../../lib/vendorReadiness";
import { githubCardWriteBlocked, TEAM_BOARD_READ_ONLY_MESSAGE } from "../../lib/teamGateCardWrites";
import { useTeamAllowed } from "../../store/accountStore";
import { currentAreaFor, useAreasFailure, useAreasView } from "../../store/areaStore";
import { startLine, useCardRun } from "../../store/cardRunStore";
import { useBuilder } from "../../store/builderStore";
import { useDoctor } from "../../store/doctorStore";
import { useKanban } from "../../store/kanbanStore";
import { pushToast } from "../../store/toastStore";
import { useSettings } from "../../store/settingsStore";
import { goToCenterMode } from "../../store/uiStore";
import { useWorkspaces, type Workspace } from "../../store/workspaceStore";
import { CheckLine, MoreMenu, Select } from "../ux";
import { WallButton, WallChoice, WallFold, WallLines, WallReceives, WallSheet } from "../wall";
import { useProjectChecks } from "./ChecksToAllow";
import { GrowingText } from "./GrowingText";

const AI: Record<AgentVendor, Provider> = { claude: "Claude", codex: "Codex" };
const MAX_TITLE = 120;
const MAX_TEXT = 4000;

/** `area` undefined: the person hasn't chosen one here. */
type Edit = { id: string; on: boolean; title: string; text: string; area?: string };
const cards = (n: number) => `${n} ${n === 1 ? "card" : "cards"}`;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// What the person changed, while the proposal waits: closing the sheet to
// look at something else loses nothing. In memory, like the proposal.
const kept = new Map<string, Edit[]>();

function wrongTitle(c: Edit): string | null {
  if (!c.title.trim()) return "Give it a title.";
  return [...c.title.trim()].length > MAX_TITLE ? `Shorten the title to ${MAX_TITLE} characters.` : null;
}
const wrongText = (c: Edit) =>
  new TextEncoder().encode(c.text.trim()).length > MAX_TEXT ? `Shorten the text to ${MAX_TEXT} bytes.` : null;
const wrong = (c: Edit) => wrongTitle(c) ?? wrongText(c);
/** What GitHub takes for somebody's name, not an address or an @ alone. */
const NAMES = /(^|[^\w@.+-])@[a-z\d]/i;

/** The cards are on the Board, and GitHub hears of some a little later. */
function issuesLater({ following, waiting, created }: ProposalOutcome): string {
  const say = (n: number, one: string, many: string) => {
    if (!n) return "";
    if (n >= created.length) return n === 1 ? `Its issue ${one}.` : `Their issues ${many}.`;
    return n === 1 ? `The issue of 1 of them ${one}.` : `The issues of ${n} of them ${many}.`;
  };
  return [
    say(following, "follows in a moment", "follow in a moment"),
    say(waiting, "arrives at the next Sync", "arrive at the next Sync"),
  ].filter(Boolean).join(" ");
}

/** Where new cards of a project go. */
function boardOf(ws: Workspace | undefined): ProposalBoard {
  const mode = ws?.kanbanSyncMode ?? "local";
  return { mode, repo: mode === "githubIssues" ? ws?.githubOwnerRepo ?? null : null };
}

/**
 * The cards an orchestrator proposes. Nothing exists until Create is pressed
 * here, and nothing starts unless the person pressed Create and start. The text is shown as it is, in
 * fields, never drawn. `live` is the proposal now: when it goes away the
 * person's text stays readable, and nothing can be created from it.
 */
export function ProposalSheet({ ws, first, live, who, act, onClose }: {
  ws: string;
  first: Proposal;
  live: Proposal | undefined;
  who: string;
  act: (action: ConnectAction) => Promise<boolean>;
  onClose: () => void;
}) {
  const [edits, setEdits] = useState<Edit[]>(() => kept.get(first.id) ??
    first.cards.map((c) => ({ id: c.id, on: true, title: c.title, text: c.text })));
  const [made, setMade] = useState<string[]>([]);
  const [failure, setFailure] = useState("");
  // Everything asked for is made, and there is something left to say.
  const [over, setOver] = useState("");
  const [sending, setSending] = useState<string[] | null>(null);
  const lock = useRef(false);
  // The safe one first: nothing starts unless it is chosen.
  const [start, setStart] = useState(false);
  const [details, setDetails] = useState(false);
  const [atOnce, setAtOnce] = useState(AT_ONCE_DEFAULT);
  const [hours, setHours] = useState(LINE_HOURS_DEFAULT);
  const [afterMerge, setAfterMerge] = useState(false);
  // For every card that has none: one without an area doesn't start.
  const [forAll, setForAll] = useState("");
  // Made by a Create and start that failed half way: the next one starts them.
  const toStart = useRef<string[]>([]);
  const taken = useCardRun((s) => lineOpen(s.lines[ws]?.run));
  const byItself = useSettings((s) => s.settings.behavior.checkFixRoundsByItself !== false);
  const behavior = useSettings((s) => s.settings.behavior);
  const picks = useBuilder((s) => s.vendorPref);
  const tools = vendorReadiness(useDoctor((s) => s.report));
  const checks = useProjectChecks(ws);
  const field = useId();
  const workspace = useWorkspaces((s) => s.workspaces.find((w) => w.id === ws));
  const allowed = useTeamAllowed();
  const existing = useKanban((s) => s.byWorkspace[ws]?.cards);
  // A Board not opened yet has no titles to compare with.
  useEffect(() => { void useKanban.getState().loadFromDisk(ws); }, [ws]);
  const view = useAreasView(ws);
  const noAreas = useAreasFailure(ws) !== undefined;
  const areas = pickerAreas(view);
  const list = useRef<HTMLOListElement>(null);
  const moved = useRef<string | null>(null);
  // What is agreed grows with it and takes room: the choice stays in sight, with its limits.
  const limits = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => { if (start) limits.current?.scrollIntoView?.({ block: "nearest" }); }, [start]);

  const proposed = new Map(first.cards.map((c) => [c.id, c]));
  const isMade = (id: string) => made.includes(id) || !!live?.cards.some((c) => c.id === id && c.created);
  const change = (id: string, next: Partial<Edit>) => setEdits((all) => {
    const now = all.map((c) => (c.id === id ? { ...c, ...next } : c));
    kept.set(first.id, now);
    return now;
  });
  const move = (at: number, by: number) => {
    moved.current = edits[at].id;
    setEdits((all) => {
      const now = [...all];
      now.splice(at + by, 0, ...now.splice(at, 1));
      kept.set(first.id, now);
      return now;
    });
  };
  // The card took its menu along.
  useLayoutEffect(() => {
    const last = moved.current;
    moved.current = null;
    if (!last) return;
    list.current?.querySelector<HTMLButtonElement>(`[data-move="${last}"] button`)?.focus();
  }, [edits]);
  /** The one chosen here, the one the chat named, or where new cards go. */
  const areaOf = (c: Edit): string => {
    if (!areas.length) return "";
    if (c.area !== undefined) return c.area;
    const asked = proposed.get(c.id)?.area;
    if (!asked) return currentAreaFor(ws) ?? "";
    return areas.find((a) => same(a.id, asked) || same(a.name, asked))?.id ?? "";
  };

  // The board the person read about when this opened. Nothing goes anywhere
  // else: on another one the sheet is opened again.
  const now = boardOf(workspace);
  const [board] = useState(now);
  const { repo } = board;
  const elsewhere = now.mode !== board.mode || now.repo !== repo;
  const readOnly = !!workspace && githubCardWriteBlocked(workspace.kanbanSyncMode ?? "local", allowed, true);
  const waitAreas = !view && !noAreas;
  const left = over ? [] : edits.filter((c) => !isMade(c.id));
  const chosen = left.filter((c) => c.on);
  const done = edits.length - left.length;
  // Those a first press made and didn't start go with them, each on the
  // Builder its card has by now.
  const starts = over ? [] : edits.filter((c) => (isMade(c.id) ? toStart.current.includes(c.id) : c.on));
  const sides = starts.map((c) => {
    const card = isMade(c.id) ? existing?.find((b) => b.id === c.id) : undefined;
    const builds = card ? effectiveBuilderVendor(picks[card.id], card, behavior.builderVendor) : newCardBuilderVendor(behavior);
    // As `choose_challenger`: the same AI only where the other isn't here.
    const other = otherVendor(builds);
    return { builds: AI[builds], reviews: AI[tools[other].installed ? other : builds] };
  });
  const asks = start && !taken && areas.length > 0 ? chosen.filter((c) => !areaOf(c)) : [];
  const goesTo = (c: Edit): string => areaOf(c) || (asks.includes(c) ? forAll : "");
  const creating = sending !== null || live?.stage === "creating";
  const gone = !live && !creating && !over;
  const step = sending ? sending.filter(isMade).length + 1 : 0;

  const close = (forget: boolean) => {
    if (forget) kept.delete(first.id);
    onClose();
  };
  const create = async () => {
    if (lock.current) return;
    lock.current = true;
    const send: ProposedCard[] = chosen.map((c) => ({ id: c.id, title: c.title.trim(), text: c.text.trim(), area: goesTo(c) || null }));
    if (start) toStart.current = edits.map((c) => c.id).filter((id) => toStart.current.includes(id) || send.some((c) => c.id === id));
    setFailure("");
    setSending(send.map((c) => c.id));
    try {
      const result = await connectCardsCreate(ws, first.id, send, board);
      setMade(result.created);
      const later = issuesLater(result);
      if (!result.failed) {
        let held = "";
        if (start) {
          const ids = toStart.current.filter((id) => result.created.includes(id));
          try {
            await startLine(ws, { proposal: first.id, ids, atOnce: afterMerge ? 1 : atOnce, afterMerge, hours });
          } catch (e) {
            held = ` ${ids.length === 1 ? "It wasn’t" : "They weren’t"} started: ${typeof e === "string" ? e : "Plyloft couldn’t confirm it. Start them from the Board."}`;
          }
        }
        if (!later && !held) {
          pushToast({ kind: "info", title: `${cards(result.created.length)} created${start ? ", starting" : ""}`, ttlMs: 6_000, action: { label: "Open the Board", onClick: () => goToCenterMode(ws, "board") } });
          return close(true);
        }
        kept.delete(first.id);
        setOver(`${cards(result.created.length)} created.${later && ` ${later}`}${held}`);
        return;
      }
      const title = send.find((c) => c.id === result.failed!.id)?.title ?? "";
      setFailure(`${result.created.length} of ${cards(edits.length)} created. “${title}” wasn’t: ${result.failed.reason}${later && ` ${later}`}${start ? " None was started." : ""}`);
    } catch (e) {
      setFailure(typeof e === "string" ? e : "Plyloft couldn’t confirm it. Check the Board, then open the proposal again.");
    } finally {
      setSending(null);
      lock.current = false;
    }
  };

  const progress = sending ? `Creating ${Math.min(step, sending.length)} of ${sending.length}…` : creating ? "Creating…" : "";
  const blocked = creating || gone || elsewhere || waitAreas || readOnly || !chosen.length || chosen.some(wrong) || (asks.length > 0 && !forAll);
  const pace = afterMerge ? 1 : atOnce;
  const steps = checks?.current ?? null;
  const seen = `${who} sees nothing else on the Board. After a restart it sees these cards again once the same conversation is open and is the orchestrator.`;
  const press = start ? `${CREATE_AND_START}${starts.length ? ` ${starts.length}` : ""}` : done && chosen.length ? `Create the other ${cards(chosen.length)}` : `Create ${cards(chosen.length)}`;
  return (
    <WallSheet
      asIs
      cross
      title={`${cards(first.cards.length)} proposed by ${who}`}
      lede="Written by a chat. Read them: each text becomes the instructions of whoever builds that card."
      onClose={() => close(gone || !!over)}
      canDismiss={!creating}
      leadAction={!gone && !over && (
        <WallButton look="quiet" disabled={creating} onClick={async () => { if (await act({ op: "dismissProposal", id: first.id })) close(true); }}>Dismiss</WallButton>
      )}
      agree={!over && !gone && <div className="ux-connect-proposal-told" id={`${field}-told`}>
        {repo && <p>
          {`Creates ${chosen.length} ${chosen.length === 1 ? "issue" : "issues"} in ${repo}. Anyone who can read ${repo} can read ${chosen.length === 1 ? "it" : "them"}.`}
          {start && " Your name goes on each issue as its card starts."}
        </p>}
        {start && !taken && sides.length > 0 && <WallReceives rows={cardsReceive(sides, steps)} />}
        <p>{`${who} can then see how these cards are going.`}</p>
      </div>}
      actions={over ? <WallButton look="main" onClick={() => { close(true); goToCenterMode(ws, "board"); }}>Open the Board</WallButton>
        : !gone && <WallButton look="main" disabled={blocked || (start && taken)} aria-describedby={`${field}-does ${field}-told`} onClick={() => void create()}>{progress || press}</WallButton>}
    >
      <span className="ux-sr-only" role="status">{progress}</span>
      {over && <p role="status">{over}</p>}
      {gone && (
        <p role="status">
          The chat that proposed them has closed or isn’t the orchestrator here any more.{" "}
          {done ? `${cards(done)} created, the others weren’t.` : "Nothing was created."} You can still copy the text.
        </p>
      )}
      {elsewhere && !gone && !creating && !over && <p role="alert">This project’s board changed. Close this and open the proposal again.</p>}
      {failure && <p role="alert">{failure}</p>}
      {readOnly && !over && <p>{TEAM_BOARD_READ_ONLY_MESSAGE}</p>}
      {first.cleaned && <p>Hidden characters were removed from the text.</p>}
      {waitAreas && !gone && !over && <p className="ux-connect-panel-hint">Reading this project’s areas…</p>}
      {noAreas && !view && !gone && !over && <p className="ux-connect-panel-hint">Plyloft couldn’t read this project’s areas, so these cards get none.</p>}
      <ol ref={list} className="ux-connect-proposal">
        {(over ? edits.filter((c) => isMade(c.id)) : edits).map((c, i) => {
          const n = i + 1;
          if (isMade(c.id)) {
            return <li key={c.id}><b>{c.title}</b><small>Created</small></li>;
          }
          const asked = proposed.get(c.id)?.area;
          const area = goesTo(c);
          const badTitle = c.on ? wrongTitle(c) : null;
          const badText = c.on ? wrongText(c) : null;
          const twice = !!existing?.some((b) => !b.archived && same(b.title, c.title));
          const named = !!repo && c.on && (NAMES.test(c.title) || NAMES.test(c.text));
          const at = `${field}-${c.id}`;
          const lost = areas.length > 0 && !area && !!asked && c.area === undefined;
          const about = (...ids: (string | false)[]) => ids.filter(Boolean).map((x) => `${at}-${x}`).join(" ") || undefined;
          return (
            <li key={c.id}>
              <div className="ux-connect-proposal-head">
                <CheckLine checked={c.on} disabled={creating || gone} label={`Create card ${n}`} onChange={(on) => change(c.id, { on })}>
                  Card {n}
                </CheckLine>
                {edits.length > 1 && <span data-move={c.id}>
                  <MoreMenu label={`Order of card ${n}`} disabled={creating} items={[
                    { label: "Move up", disabled: i === 0, onSelect: () => move(i, -1) },
                    { label: "Move down", disabled: n === edits.length, onSelect: () => move(i, 1) },
                  ]} />
                </span>}
              </div>
              <GrowingText aria-label={`Title of card ${n}`} value={c.title} aria-invalid={!!badTitle || undefined}
                aria-describedby={about(!!badTitle && "title", twice && "twice")}
                disabled={creating} readOnly={gone} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
                onChange={(title) => change(c.id, { title: title.replace(/[\r\n]+/g, " ") })} />
              {badTitle && <small id={`${at}-title`}>{badTitle}</small>}
              {twice && <small id={`${at}-twice`}>The Board already has a card with this title.</small>}
              <GrowingText aria-label={`Text of card ${n}`} value={c.text} aria-invalid={!!badText || undefined}
                aria-describedby={about(!!badText && "text", named && "named")}
                disabled={creating} readOnly={gone} onChange={(text) => change(c.id, { text })} />
              {badText && <small id={`${at}-text`}>{badText}</small>}
              {named && <small id={`${at}-named`}>On GitHub, a name written with @ tells that person.</small>}
              {areas.length > 0 && (
                <span className="ux-connect-proposal-area">
                  <label htmlFor={at}>Area</label>
                  <Select id={at} aria-describedby={about(lost && "area")} label={`Area of card ${n}`} value={area} disabled={creating || gone} onChange={(next) => change(c.id, { area: next })}
                    options={[{ value: "", label: "None yet" }, ...areas.map((a) => ({ value: a.id, label: areaChoiceLabel(a) }))]} />
                </span>
              )}
              {lost && <small id={`${at}-area`}>The chat wrote “{asked}”, which isn’t an area here.</small>}
            </li>
          );
        })}
      </ol>
      {!over && !gone && <div className="ux-connect-proposal-does" id={`${field}-does`}>
        <div role="radiogroup" aria-label="What happens to them">
          <WallChoice name={`${field}-do`} label="Only create them" more={repo ? "Nothing starts." : "They go to the Board. Nothing starts."} checked={!start} disabled={creating} onPick={() => setStart(false)} />
          <WallChoice name={`${field}-do`} label={CREATE_AND_START} more={taken ? ONE_LINE : sides.length ? cardsStartWords(sides, pace) : "Tick a card first."} checked={start} disabled={creating || (taken && !start)} onPick={() => setStart(true)} />
        </div>
        {start && !taken && <>
          {asks.length > 0 && <span className="ux-connect-proposal-area">
            <label htmlFor={`${field}-all`}>{asks.length === 1 ? "Area of the card that has none" : `Area of the ${asks.length} cards that have none`}</label>
            <Select id={`${field}-all`} label="Area of the cards that have none" value={forAll} disabled={creating} onChange={setForAll}
              options={[{ value: "", label: "Choose one to start" }, ...areas.map((a) => ({ value: a.id, label: areaChoiceLabel(a) }))]} />
          </span>}
          <span ref={limits} className="ux-connect-proposal-area ux-connect-proposal-limits">
            <label htmlFor={`${field}-many`}>At a time</label>
            <Select id={`${field}-many`} label="Cards at a time" value={String(pace)} disabled={creating || afterMerge}
              onChange={(n) => setAtOnce(Number(n))} options={AT_ONCE.map((n) => ({ value: String(n), label: String(n) }))} />
            <label htmlFor={`${field}-hours`}>For</label>
            <Select id={`${field}-hours`} label="Hours it may start cards" value={String(hours)} disabled={creating}
              onChange={(n) => setHours(Number(n))} options={LINE_HOURS.map((n) => ({ value: String(n), label: `${n} hours` }))} />
          </span>
          <CheckLine checked={afterMerge} disabled={creating} onChange={setAfterMerge}>{AFTER_MERGE}</CheckLine>
        </>}
        <div>
          <WallFold label="Details" open={details} onToggle={() => setDetails(!details)} />
          {details && <WallLines lines={[...(start && !taken && sides.length ? [...cardsMoreWords(sides, steps, byItself), START_FROM] : []), seen]} />}
        </div>
      </div>}
    </WallSheet>
  );
}
