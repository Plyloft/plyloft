import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { connectCardsCreate, type ConnectAction, type Proposal, type ProposalBoard, type ProposalOutcome, type ProposedCard } from "../../lib/connectIpc";
import { pickerAreas } from "../../lib/areaPicker";
import { areaChoiceLabel } from "../../lib/cardArea";
import { AFTER_MERGE, AT_ONCE, AT_ONCE_DEFAULT, CREATE_AND_START, LINE_HOURS, LINE_HOURS_DEFAULT, lineOpen, ONE_LINE, sessionsWords, START_FROM } from "../../lib/cardRun";
import { githubCardWriteBlocked, TEAM_BOARD_READ_ONLY_MESSAGE } from "../../lib/teamGateCardWrites";
import { useTeamAllowed } from "../../store/accountStore";
import { currentAreaFor, useAreasFailure, useAreasView } from "../../store/areaStore";
import { startLine, useCardRun } from "../../store/cardRunStore";
import { useKanban } from "../../store/kanbanStore";
import { pushToast } from "../../store/toastStore";
import { useSettings } from "../../store/settingsStore";
import { goToCenterMode } from "../../store/uiStore";
import { useWorkspaces, type Workspace } from "../../store/workspaceStore";
import { CBtn, CheckLine, Select, Sheet } from "../ux";
import { GrowingText } from "./GrowingText";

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
  const [atOnce, setAtOnce] = useState(AT_ONCE_DEFAULT);
  const [hours, setHours] = useState(LINE_HOURS_DEFAULT);
  const [afterMerge, setAfterMerge] = useState(false);
  // Made by a Create and start that failed half way: the next one starts them.
  const toStart = useRef<string[]>([]);
  const taken = useCardRun((s) => lineOpen(s.lines[ws]?.run));
  const byItself = useSettings((s) => s.settings.behavior.checkFixRoundsByItself !== false);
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
  const moved = useRef<{ id: string; by: number } | null>(null);

  const proposed = new Map(first.cards.map((c) => [c.id, c]));
  const isMade = (id: string) => made.includes(id) || !!live?.cards.some((c) => c.id === id && c.created);
  const change = (id: string, next: Partial<Edit>) => setEdits((all) => {
    const now = all.map((c) => (c.id === id ? { ...c, ...next } : c));
    kept.set(first.id, now);
    return now;
  });
  const move = (at: number, by: number) => {
    moved.current = { id: edits[at].id, by };
    setEdits((all) => {
      const now = [...all];
      now.splice(at + by, 0, ...now.splice(at, 1));
      kept.set(first.id, now);
      return now;
    });
  };
  // The card took its buttons along. At either end the other one is left.
  useLayoutEffect(() => {
    const last = moved.current;
    moved.current = null;
    if (!last) return;
    const buttons = [...list.current?.querySelectorAll<HTMLButtonElement>(`[data-move="${last.id}"] button`) ?? []];
    const [up, down] = buttons;
    const next = last.by < 0 ? up : down;
    (next?.disabled ? (next === up ? down : up) : next)?.focus();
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
  const creating = sending !== null || live?.stage === "creating";
  const gone = !live && !creating && !over;
  const step = sending ? sending.filter(isMade).length + 1 : 0;

  const close = (forget: boolean) => {
    if (forget) kept.delete(first.id);
    onClose();
  };
  const create = async (start: boolean) => {
    if (lock.current) return;
    lock.current = true;
    const send: ProposedCard[] = chosen.map((c) => ({ id: c.id, title: c.title.trim(), text: c.text.trim(), area: areaOf(c) || null }));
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
          pushToast({ kind: "info", title: `${cards(result.created.length)} created${start ? ", starting" : ""}`, action: { label: "Open the Board", onClick: () => goToCenterMode(ws, "board") } });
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
  const blocked = creating || gone || elsewhere || waitAreas || readOnly || !chosen.length || chosen.some(wrong);
  return (
    <Sheet
      asIs
      title={`${cards(first.cards.length)} proposed by ${who}`}
      lede="Written by a chat. Read them: each text becomes the instructions of whoever builds that card."
      onClose={() => close(false)}
      canDismiss={!creating}
      leadAction={!gone && !over && (
        <CBtn disabled={creating} onClick={async () => { if (await act({ op: "dismissProposal", id: first.id })) close(true); }}>Dismiss</CBtn>
      )}
      actions={<>
        <CBtn disabled={creating} onClick={() => close(gone || !!over)}>Close</CBtn>
        {over && <CBtn onClick={() => { close(true); goToCenterMode(ws, "board"); }}>Open the Board</CBtn>}
        {!over && <CBtn disabled={blocked || taken} aria-describedby={`${field}-start`} onClick={() => void create(true)}>{CREATE_AND_START}</CBtn>}
        {!over && (
          <CBtn tone="strong" disabled={blocked} onClick={() => void create(false)}>
            {progress || (done && chosen.length ? `Create the other ${cards(chosen.length)}` : `Create ${cards(chosen.length)}`)}
          </CBtn>
        )}
      </>}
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
          const area = areaOf(c);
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
                <span data-move={c.id}>
                  <CBtn size="sm" tone="quiet" disabled={creating || i === 0} aria-label={`Move up card ${n}`} onClick={() => move(i, -1)}>Move up</CBtn>
                  <CBtn size="sm" tone="quiet" disabled={creating || n === edits.length} aria-label={`Move down card ${n}`} onClick={() => move(i, 1)}>Move down</CBtn>
                </span>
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
      {!over && !gone && (
        <p className="ux-connect-panel-hint">
          <b>Create {cards(chosen.length)}.</b>{" "}
          {repo ? `Creates ${chosen.length} ${chosen.length === 1 ? "issue" : "issues"} in ${repo}. Anyone who can read ${repo} can read ${chosen.length === 1 ? "it" : "them"}.` : "They go to the Board. Nothing starts."}
        </p>
      )}
      {!over && !gone && <section aria-label={CREATE_AND_START}>
        <p id={`${field}-start`} className="ux-connect-panel-hint">
          <b>{CREATE_AND_START}.</b>{" "}
          {taken ? ONE_LINE : <>{sessionsWords(chosen.length || 1, afterMerge ? 1 : atOnce, byItself)} {START_FROM}{repo && " Your name goes on each issue as its card starts."}</>}
        </p>
        {!taken && <>
          <span className="ux-connect-proposal-area">
            <label htmlFor={`${field}-many`}>At a time</label>
            <Select id={`${field}-many`} label="Cards at a time" value={String(afterMerge ? 1 : atOnce)} disabled={creating || afterMerge}
              onChange={(n) => setAtOnce(Number(n))} options={AT_ONCE.map((n) => ({ value: String(n), label: String(n) }))} />
            <label htmlFor={`${field}-hours`}>For</label>
            <Select id={`${field}-hours`} label="Hours it may start cards" value={String(hours)} disabled={creating}
              onChange={(n) => setHours(Number(n))} options={LINE_HOURS.map((n) => ({ value: String(n), label: `${n} hours` }))} />
          </span>
          <CheckLine checked={afterMerge} disabled={creating} onChange={setAfterMerge}>{AFTER_MERGE}</CheckLine>
        </>}
      </section>}
      {!over && <p className="ux-connect-panel-hint">
        {who} can then see how these cards are going, and nothing else on the Board. After a restart it sees them again once the same conversation is open and is the orchestrator.
      </p>}
    </Sheet>
  );
}
