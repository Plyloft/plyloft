import { useId, useRef, useState } from "react";
import { connectCardsCreate, type ConnectAction, type Proposal, type ProposalBoard, type ProposedCard } from "../../lib/connectIpc";
import { pickerAreas } from "../../lib/areaPicker";
import { areaChoiceLabel } from "../../lib/cardArea";
import { githubCardWriteBlocked, TEAM_BOARD_READ_ONLY_MESSAGE } from "../../lib/teamGateCardWrites";
import { useTeamAllowed } from "../../store/accountStore";
import { currentAreaFor, useAreasView } from "../../store/areaStore";
import { useKanban } from "../../store/kanbanStore";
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
function wrong(c: Edit): string | null {
  const title = wrongTitle(c);
  if (title) return title;
  if (new TextEncoder().encode(c.text.trim()).length > MAX_TEXT) return `Shorten the text to ${MAX_TEXT} bytes.`;
  return null;
}

/** Where new cards of a project go. */
function boardOf(ws: Workspace | undefined): ProposalBoard {
  const mode = ws?.kanbanSyncMode ?? "local";
  return { mode, repo: mode === "githubIssues" ? ws?.githubOwnerRepo ?? null : null };
}

/**
 * The cards an orchestrator proposes. Nothing exists until Create is pressed
 * here, and nothing starts then either. The text is shown as it is, in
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
  const [sending, setSending] = useState<string[] | null>(null);
  const lock = useRef(false);
  const field = useId();
  const workspace = useWorkspaces((s) => s.workspaces.find((w) => w.id === ws));
  const allowed = useTeamAllowed();
  const existing = useKanban((s) => s.byWorkspace[ws]?.cards);
  const areas = pickerAreas(useAreasView(ws));

  const proposed = new Map(first.cards.map((c) => [c.id, c]));
  const isMade = (id: string) => made.includes(id) || !!live?.cards.some((c) => c.id === id && c.created);
  const change = (id: string, next: Partial<Edit>) => setEdits((all) => {
    const now = all.map((c) => (c.id === id ? { ...c, ...next } : c));
    kept.set(first.id, now);
    return now;
  });
  const move = (at: number, by: number) => setEdits((all) => {
    const now = [...all];
    now.splice(at + by, 0, ...now.splice(at, 1));
    kept.set(first.id, now);
    return now;
  });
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
  const left = edits.filter((c) => !isMade(c.id));
  const chosen = left.filter((c) => c.on);
  const done = edits.length - left.length;
  const creating = sending !== null || live?.stage === "creating";
  const gone = !live && !creating;
  const step = sending ? sending.filter(isMade).length + 1 : 0;

  const close = (forget: boolean) => {
    if (forget) kept.delete(first.id);
    onClose();
  };
  const create = async () => {
    if (lock.current) return;
    lock.current = true;
    const send: ProposedCard[] = chosen.map((c) => ({ id: c.id, title: c.title.trim(), text: c.text.trim(), area: areaOf(c) || null }));
    setFailure("");
    setSending(send.map((c) => c.id));
    try {
      const result = await connectCardsCreate(ws, first.id, send, board);
      setMade(result.created);
      if (!result.failed) return close(true);
      const title = send.find((c) => c.id === result.failed!.id)?.title ?? "";
      setFailure(`${result.created.length} of ${cards(edits.length)} created. “${title}” wasn’t: ${result.failed.reason}`);
    } catch (e) {
      setFailure(typeof e === "string" ? e : "Plyloft couldn’t confirm it. Check the Board, then open the proposal again.");
    } finally {
      setSending(null);
      lock.current = false;
    }
  };

  const blocked = creating || gone || elsewhere || readOnly || !chosen.length || chosen.some(wrong);
  return (
    <Sheet
      asIs
      title={`${cards(first.cards.length)} proposed by ${who}`}
      lede="Written by a chat. Read them: each text becomes the instructions of whoever builds that card."
      onClose={() => close(false)}
      canDismiss={!creating}
      footNote={repo ? `Creates ${chosen.length} ${chosen.length === 1 ? "issue" : "issues"} in ${repo}. Anyone who can read ${repo} can read ${chosen.length === 1 ? "it" : "them"}.` : "They go to the Board. Nothing starts."}
      leadAction={!gone && (
        <CBtn disabled={creating} onClick={async () => { if (await act({ op: "dismissProposal", id: first.id })) close(true); }}>Dismiss</CBtn>
      )}
      actions={<>
        <CBtn disabled={creating} onClick={() => close(gone)}>Close</CBtn>
        <CBtn tone="strong" disabled={blocked} onClick={() => void create()}>
          {sending ? `Creating ${Math.min(step, sending.length)} of ${sending.length}…`
            : creating ? "Creating…"
            : done && chosen.length ? `Create the other ${cards(chosen.length)}`
            : `Create ${cards(chosen.length)}`}
        </CBtn>
      </>}
    >
      {gone && (
        <p role="status">
          The chat that proposed them has closed or isn’t the orchestrator here any more.{" "}
          {done ? `${cards(done)} created, the others weren’t.` : "Nothing was created."} You can still copy the text.
        </p>
      )}
      {elsewhere && !gone && !creating && <p role="alert">This project’s board changed. Close this and open the proposal again.</p>}
      {failure && <p role="alert">{failure}</p>}
      {readOnly && <p>{TEAM_BOARD_READ_ONLY_MESSAGE}</p>}
      {first.cleaned && <p>Hidden characters were removed from the text.</p>}
      <ol className="ux-connect-proposal">
        {edits.map((c, i) => {
          const n = i + 1;
          if (isMade(c.id)) {
            return <li key={c.id}><b>{c.title}</b><small>Created</small></li>;
          }
          const asked = proposed.get(c.id)?.area;
          const area = areaOf(c);
          const problem = c.on ? wrong(c) : null;
          return (
            <li key={c.id}>
              <div className="ux-connect-proposal-head">
                <CheckLine checked={c.on} disabled={creating || gone} label={`Create card ${n}`} onChange={(on) => change(c.id, { on })}>
                  Card {n}
                </CheckLine>
                <span>
                  <CBtn size="sm" tone="quiet" disabled={creating || i === 0} aria-label={`Move up card ${n}`} onClick={() => move(i, -1)}>Move up</CBtn>
                  <CBtn size="sm" tone="quiet" disabled={creating || n === edits.length} aria-label={`Move down card ${n}`} onClick={() => move(i, 1)}>Move down</CBtn>
                </span>
              </div>
              <GrowingText aria-label={`Title of card ${n}`} value={c.title} aria-invalid={(c.on && !!wrongTitle(c)) || undefined}
                disabled={creating} readOnly={gone} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
                onChange={(title) => change(c.id, { title: title.replace(/[\r\n]+/g, " ") })} />
              <GrowingText aria-label={`Text of card ${n}`} value={c.text}
                disabled={creating} readOnly={gone} onChange={(text) => change(c.id, { text })} />
              {areas.length > 0 && (
                <span className="ux-connect-proposal-area">
                  <label htmlFor={`${field}-${c.id}`}>Area</label>
                  <Select id={`${field}-${c.id}`} label={`Area of card ${n}`} value={area} disabled={creating || gone} onChange={(next) => change(c.id, { area: next })}
                    options={[{ value: "", label: "None yet" }, ...areas.map((a) => ({ value: a.id, label: areaChoiceLabel(a) }))]} />
                </span>
              )}
              {areas.length > 0 && !area && asked && c.area === undefined && <small>The chat wrote “{asked}”, which isn’t an area here.</small>}
              {existing?.some((b) => !b.archived && same(b.title, c.title)) && <small>The Board already has a card with this title.</small>}
              {problem && <small>{problem}</small>}
            </li>
          );
        })}
      </ol>
      <p className="ux-connect-panel-hint">
        {who} can then see how these cards are going, and nothing else on the Board. After Plyloft restarts the cards stay, but the orchestrator no longer follows them.
      </p>
    </Sheet>
  );
}
