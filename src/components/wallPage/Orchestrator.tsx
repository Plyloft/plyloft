import { GrowingText } from "../connect/GrowingText";
import "./orchestrator.css";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { MAIN_ACCOUNT_ID } from "../../lib/claudeAccountNames";
import { accountsOf, accountTrouble } from "../../lib/connectAccounts";
import { asSetIn } from "../../lib/connectModels";
import { modelSuggestions } from "../../lib/modelCatalog";
import { chatOn, chatsItReads, consentWords, FROM_IT, limitReached, limitWords, isLeftOut, namedChats, notAgreed, openChats, ORCHESTRATOR, orchestratorChats, orchestratorProposalCheck, readsName, readsOf, UNKNOWN_IS_READ, type OrchestratorView, type Proposal } from "../../lib/orchestrator";
import { CHAT_COMMAND } from "../../lib/wallChat";
import { isCommand } from "../../lib/wallBoxWords";
import type { WallItem } from "../../lib/wallItems";
import { useNow } from "../../hooks/useNeedsYou";
import { useWallItems } from "../../hooks/useWallItems";
import { useClaudeAccountRows } from "../../store/claudeAccountsStore";
import { sendProposed } from "../../store/connectSend";
import { showTile } from "../../store/tileActions";
import { useTiles } from "../../store/tileStore";
import { pushToast } from "../../store/toastStore";
import { useDoctor } from "../../store/doctorStore";
import { useModelCatalog } from "../../store/modelCatalogStore";
import { answeredChats, askOrchestrator, draftProposal, leaveOut, letItRead, loadUsage, setLimit, showSheet, useOrchestratorUsage, useAskedChats, followOrchestrators, loadOrchestrator, noThanks, proposalDone, resumeOrchestrator, turnOffOrchestrator, turnOnOrchestrator, useOrchestrator, useOrchestratorOf } from "../../store/orchestrator";
import { openCenterMode } from "../../store/uiStore";
import { useTeamAccounts } from "../../store/teamAccounts";
import { useBox } from "../../store/wallBox";
import { CheckList, CheckRow, Icon, MoreMenu, Select, type MenuItem } from "../ux";
import { WallAside, WallButton, WallFold, WallLines, WallReceives, WallSheet, WallTile } from "../wall";
import { useTextSize } from "../../store/textZoomStore";
import { useWorkspaces } from "../../store/workspaceStore";
import { TEAM_READY, TeamProposal } from "./TeamProposal";

export const OFFER = "Ask what happened in your chats, and send one of them what it should know.";
export const TURN_ON = "Turn on the orchestrator…";
/** With nothing else to say of it: it was closed in this run. */
const IS_OFF = "Off.";
export const OFF_SINCE = "Off since Plyloft closed.";

/** What the Wall of a project knows of its orchestrator. */
export function useOrchestratorHere(workspaceId: string): OrchestratorView | undefined {
  useEffect(() => void loadOrchestrator(workspaceId), [workspaceId]);
  return useOrchestratorOf(workspaceId);
}

/** The last tile, so that it moves no other: the offer, once two chats are
 *  open and until "No thanks"; or the one that was on and has no tile. */
export function orchestratorTile(workspaceId: string, view: OrchestratorView | undefined, items: readonly WallItem[], claude: boolean, hasTile: boolean): ReactNode {
  if (!view || !claude || view.pty || hasTile) return null;
  if (!view.consent && (view.noThanks || openChats(items, view) < 2)) return null;
  return <WallAside key="orchestrator"><Aside workspaceId={workspaceId} on={!!view.consent && !!view.conversation} agreed={!!view.consent} /></WallAside>;
}

function Aside({ workspaceId, on, agreed }: { workspaceId: string; on: boolean; agreed: boolean }) {
  const env = useDoctor((s) => s.env);
  if (agreed) {
    return (
      <WallTile name={ORCHESTRATOR} state="quiet" stateWords={IS_OFF} menu={<OrchestratorMenu workspaceId={workspaceId} />} actions={
        on
          ? <WallButton disabled={!env} onClick={(e) => { if (e.detail <= 1) void resumeOrchestrator(workspaceId, env); }}>Resume</WallButton>
          : <WallButton onClick={() => askOrchestrator(workspaceId)}>Turn on…</WallButton>
      } />
    );
  }
  return (
    <WallTile name={ORCHESTRATOR} state="quiet" stateWords={OFFER} actions={
      <>
        <WallButton onClick={() => askOrchestrator(workspaceId)}>Turn on…</WallButton>
        <WallButton look="quiet" title={`It stays in the project’s menu: ${TURN_ON}`} onClick={() => void noThanks(workspaceId)}>No thanks</WallButton>
      </>
    } />
  );
}

export const offItem = (workspaceId: string) => ({ label: "Turn off", title: "Closes its chat. You can still read it in History.", onSelect: () => void turnOffOrchestrator(workspaceId) });

/** What its ⋯ has, on its tile and over its chat. */
export const orchestratorItems = (workspaceId: string): MenuItem[] => [
  { label: `${CHATS_IT_READS}…`, onSelect: () => showSheet({ workspaceId, of: "chats" }) },
  { label: `${WHAT_IT_USED}…`, onSelect: () => showSheet({ workspaceId, of: "used" }) },
  offItem(workspaceId),
];
export function OrchestratorMenu({ workspaceId }: { workspaceId: string }) {
  return (
    <MoreMenu items={orchestratorItems(workspaceId)} trigger={({ ref, props, icon }) => (
      <WallButton look="quiet" ref={ref} aria-label={`More for ${ORCHESTRATOR}`} {...props}><Icon name={icon} /></WallButton>
    )} />
  );
}

export const CHATS_IT_READS = "Chats it reads";
const NONE_CLOSED = {};

export const WHAT_IT_USED = "What it used";
const LIMITS = [10, 20, 50, 100];

/** Questions and tokens, never money: a plan isn't paid by the token. */
function UsedSheet({ workspaceId, onClose }: { workspaceId: string; onClose: () => void }) {
  const rows = useClaudeAccountRows();
  const used = useOrchestratorUsage((s) => s.byWorkspace[workspaceId]);
  useEffect(() => void loadUsage(workspaceId), [workspaceId]);
  const n = (v: number) => v.toLocaleString("en-US");
  return (
    <WallSheet title={WHAT_IT_USED} lede="In this project. Tokens Claude read again from its cache aren’t counted." size="confirm" onClose={onClose} actions={<WallButton onClick={onClose}>Close</WallButton>}>
      {used && (
        <>
          {used.accounts.length === 0 ? <p>Nothing yet.</p> : (
            <table className="wall-orchestrator-used">
              <thead><tr><td /><th scope="col">Questions</th><th scope="col">Tokens</th></tr></thead>
              {used.accounts.map((a) => (
                <tbody key={a.account}>
                  <tr><th scope="rowgroup" colSpan={3}>{readsName(rows, { provider: "claude", account: a.account })}</th></tr>
                  <tr><th scope="row">Today</th><td>{n(a.today.questions)}</td><td>{n(a.today.tokens)}</td></tr>
                  <tr><th scope="row">Last 7 days</th><td>{n(a.week.questions)}</td><td>{n(a.week.tokens)}</td></tr>
                </tbody>
              ))}
            </table>
          )}
          <div className="wall-orchestrator-set">
            <label><span>Questions a day</span>
              <Select label="Questions a day" value={String(used.limit)} onChange={(v) => void setLimit(workspaceId, Number(v))}
                options={[...new Set([...LIMITS, used.limit])].sort((a, b) => a - b).map((l) => ({ value: String(l), label: String(l) }))} />
            </label>
          </div>
        </>
      )}
    </WallSheet>
  );
}

/** Under its box, only when the day's questions are nearly used. `asked`: how
 *  many its chat shows, to count again after each. */
export function OrchestratorLimit({ workspaceId, asked }: { workspaceId: string; asked: number }) {
  const used = useOrchestratorUsage((s) => s.byWorkspace[workspaceId]);
  // Counted again as a day begins.
  const day = new Date(useNow()).toDateString();
  useEffect(() => void loadUsage(workspaceId), [workspaceId, asked, day]);
  const words = limitWords(used);
  if (!words) return null;
  return (
    <div className="wall-orchestrator-note" data-under="">
      <p role="status">{words}</p>
      {limitReached(used) && <WallButton onClick={() => void setLimit(workspaceId, null)}>Go on today</WallButton>}
    </div>
  );
}

/** Every open chat of the project, each in or out. */
function ChatsSheet({ workspaceId, onClose }: { workspaceId: string; onClose: () => void }) {
  const view = useOrchestratorOf(workspaceId);
  const rows = useClaudeAccountRows();
  const chats = namedChats(useWallItems(useNow(), NONE_CLOSED, workspaceId), view);
  return (
    <WallSheet title={CHATS_IT_READS} lede="Only when you ask. One you leave out isn’t named to it either." size="confirm" onClose={onClose} actions={<WallButton onClick={onClose}>Close</WallButton>}>
      {chats.length === 0 && <p>No other chats are open.</p>}
      <CheckList label={CHATS_IT_READS}>
        {chats.map((c) => (
          <CheckRow key={c.pty} checked={!isLeftOut(view, c)} onChange={(reads) => void leaveOut(workspaceId, c, !reads)} note={chatOn(rows, c)}>
            <span dir="auto">{c.name}</span>
          </CheckRow>
        ))}
      </CheckList>
    </WallSheet>
  );
}

/** In the whole app, for the whole run, with its two sheets. Asked once for each question: answered from what the window has, and gone. */
export function OrchestratorChats() {
  const asked = useAskedChats((s) => s.asked);
  useEffect(followOrchestrators, []);
  const sheet = useOrchestrator((s) => s.sheet);
  const Shown = sheet && { chats: ChatsSheet, used: UsedSheet }[sheet.of];
  return (
    <>
      {asked.map((a) => <Roster key={a.request} {...a} />)}
      {Shown && <Shown workspaceId={sheet.workspaceId} onClose={() => showSheet(null)} />}
    </>
  );
}
function Roster({ request, workspaceId }: { request: string; workspaceId: string }) {
  const view = useOrchestratorOf(workspaceId);
  const chats = chatsItReads(useWallItems(useNow(), NONE_CLOSED, workspaceId), view);
  const first = useRef(chats);
  useEffect(() => {
    const said = first.current.map(({ name, pty, state, team }) => ({ name, pty, state, ...(team ? { team } : {}) }));
    void orchestratorChats(request, said).catch(() => undefined).finally(() => answeredChats(request));
  }, [request]);
  return null;
}

const IN_ITS_BOX = (name: string) => `It’s in ${name}’s box, not sent. Press Enter there.`;

/** The one message it proposes: whole, the person's to change, and sent only
 *  by this button. Its words are never drawn as anything but text. */
function ProposalBox({ workspaceId, proposal }: { workspaceId: string; proposal: Proposal }) {
  const view = useOrchestratorOf(workspaceId);
  const rows = useClaudeAccountRows();
  const to = chatsItReads(useWallItems(useNow(), NONE_CLOSED, workspaceId), view).find((c) => c.pty === proposal.pty);
  const draft = useOrchestrator((s) => s.drafts[proposal.id]);
  const px = useTextSize("terminals");
  const text = draft?.text ?? `${FROM_IT}\n${proposal.text}`;
  const [sending, setSending] = useState(false);
  const [says, setSays] = useState<string | null>(draft?.left ? IN_ITS_BOX(to?.name ?? "") : null);
  /** In its box, not sent: another press would write it twice. */
  const left = draft?.left ?? false;
  const name = to?.name ?? "";
  const moved = `${name} is in another conversation now.`;
  const gone = !to ? "That chat is no longer open." : to.conversation && to.conversation !== proposal.conversation ? moved : null;
  const press = async () => {
    if (sending || !to?.pty || gone) return;
    if (isCommand(text)) return setSays(CHAT_COMMAND);
    setSending(true);
    setSays(null);
    // The backend looks again which conversation it is in. While the message
    // waits for the chat's box, the tile says if it moves on.
    const why = await orchestratorProposalCheck(workspaceId, proposal.id).then(() => null, (e) => String(e instanceof Error ? e.message : e));
    if (why) {
      setSending(false);
      return setSays(why);
    }
    const { pty } = to;
    const now = () => useTiles.getState().getTileByPtyId(pty)?.cliSessionId;
    const sent = await sendProposed(pty, text, () => (now() && now() !== proposal.conversation ? moved : null)).catch(() => null);
    setSending(false);
    if (sent?.sent) {
      pushToast({ kind: "info", title: `Sent to ${name}`, body: "" });
      return void proposalDone(workspaceId, proposal.id);
    }
    draftProposal(proposal.id, { left: !!sent?.left });
    setSays(!sent ? "Plyloft couldn’t send it. Nothing was sent." : sent.left ? IN_ITS_BOX(name) : sent.words);
  };
  const show = () => {
    const tile = useTiles.getState().getTileByPtyId(proposal.pty);
    if (tile) showTile(workspaceId, tile.id);
  };
  return (
    <section className="wall-orchestrator-says" aria-label={`Message to ${name || "a chat"}`}>
      {to && <p>To {to.name}{to.reads && <small>{readsName(rows, to.reads)}</small>}</p>}
      <GrowingText className="" textSize={px} aria-label="Message" value={text} readOnly={sending || left} onChange={(text) => { draftProposal(proposal.id, { text }); setSays(null); }} />
      {(gone ?? says) && <p role="status">{gone ?? says}</p>}
      <div>
        <WallButton disabled={sending} onClick={() => void proposalDone(workspaceId, proposal.id)}>{left ? "Done" : "Dismiss"}</WallButton>
        {(left || !gone) && (
          <WallButton look="main" disabled={!left && (sending || text.trim() === "")} onClick={(e) => { if (left) show(); else if (e.detail <= 1) void press(); }}>
            {left ? `Show ${name}` : sending ? "Sending…" : `Send to ${name}`}
          </WallButton>
        )}
      </div>
    </section>
  );
}

/** Over its box: the message it proposes, or who it doesn't read yet, until the person says so. */
export function OrchestratorNotes({ workspaceId }: { workspaceId: string }) {
  const view = useOrchestratorOf(workspaceId);
  const rows = useClaudeAccountRows();
  const proposal = view?.proposal;
  const missed = notAgreed(useWallItems(useNow(), NONE_CLOSED, workspaceId), view)[0];
  if (proposal) return <ProposalBox key={proposal.id} workspaceId={workspaceId} proposal={proposal} />;
  if (view?.team) return <TeamProposal key={view.team.id} workspaceId={workspaceId} team={view.team} rows={rows} />;
  if (!missed?.reads) return null;
  const on = readsName(rows, missed.reads);
  return (
    <div className="wall-orchestrator-note">
      <p role="status">It doesn’t read {missed.name} yet: that chat runs on {on}. If you let it, Anthropic receives the name, state and last answer of your chats on {on}, when you ask.</p>
      <WallButton onClick={() => void letItRead(workspaceId, missed.reads!)}>Let it read</WallButton>
    </div>
  );
}

/** Its own tile's words: the name is always the same, and after a restart why
 *  it is off. */
export const orchestratorSays = (item: WallItem, view: OrchestratorView | undefined): { name: string; stateWords?: string; say?: string } =>
  ({ name: ORCHESTRATOR, ...(view?.team ? { say: TEAM_READY } : {}), ...(item.state.kind === "paused" && !item.members.some((m) => m.ptyId) ? { stateWords: OFF_SINCE, say: undefined } : {}) });

/** The line in the project's own menu: always there, with one chat too. */
export function orchestratorMenuItem(workspaceId: string, view: OrchestratorView | undefined, claude: boolean): MenuItem[] {
  if (!view || !claude) return [];
  return [view.consent ? { ...offItem(workspaceId), label: "Turn off the orchestrator" } : { label: TURN_ON, onSelect: () => { openCenterMode(workspaceId, "wall"); askOrchestrator(workspaceId); } }];
}

export function OrchestratorSheet({ workspaceId, items }: { workspaceId: string; items: readonly WallItem[] }) {
  const open = useOrchestrator((s) => s.asking === workspaceId);
  return open ? <Sheet workspaceId={workspaceId} items={items} /> : null;
}

/** What is agreed to, before anything starts. */
function Sheet({ workspaceId, items }: { workspaceId: string; items: readonly WallItem[] }) {
  const view = useOrchestratorOf(workspaceId);
  const { rows, limits } = useTeamAccounts();
  const catalog = useModelCatalog();
  const pick = useBox(workspaceId).pick;
  const accounts = accountsOf(rows, "Claude");
  // The Claude account a new chat was last opened with here.
  const last = (pick?.provider === "claude" && accounts.find((a) => a.id === pick.account)?.id) || (accounts.find((a) => a.current)?.id ?? MAIN_ACCOUNT_ID);
  const [chosen, setChosen] = useState<string | null>(null);
  const account = chosen ?? last;
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [details, setDetails] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const reads = useMemo(() => readsOf(items, view, account), [items, view, account]);
  const named = useMemo(() => namedChats(items, view), [items, view]);
  const chats = named.filter((c) => !isLeftOut(view, c));
  const project = useWorkspaces((s) => s.workspaces.find((w) => w.id === workspaceId)?.name);
  const trouble = accountTrouble(rows, limits, { provider: "Claude", account }, "the orchestrator", null);
  const { receives, says, more } = consentWords(rows, { account, reads });
  const close = () => askOrchestrator(null);
  const press = async () => {
    setBusy(true);
    setFailed(null);
    // What was on the screen is what is agreed to.
    const why = await turnOnOrchestrator(workspaceId, { account, ...(model ? { model } : {}), reads });
    if (why) {
      setFailed(why);
      setBusy(false);
    }
  };
  return (
    <WallSheet
      title="Turn on the orchestrator"
      lede="Ask what happened in this project’s chats. It answers only when you ask."
      canDismiss={!busy}
      onClose={close}
      initialFocusRef={cancel}
      actions={
        <>
          <WallButton ref={cancel} disabled={busy} onClick={close}>Cancel</WallButton>
          <WallButton look="main" disabled={busy || !rows || trouble?.why === "removed" || trouble?.why === "signedOut"} onClick={() => void press()}>{busy ? "Turning on…" : "Turn on"}</WallButton>
        </>
      }
    >
      <div className="wall-orchestrator-set">
        <div><span>Project</span><b>{project}</b></div>
        {accounts.length > 1 ? (
          <label><span>Runs on</span>
            <Select label="Runs on" value={account} disabled={busy} onChange={setChosen}
              options={accounts.map((a) => ({ value: a.id, label: `Claude · ${a.name}${a.signedOut ? " (not signed in)" : ""}` }))} />
          </label>
        ) : <div><span>Runs on</span><b>{readsName(rows, { provider: "claude", account }, true)}</b></div>}
        <label><span>Model</span>
          <Select label="Model" value={model} disabled={busy} onChange={setModel}
            options={[{ value: "", label: asSetIn("Claude") }, ...modelSuggestions(catalog, "claude").map((m) => ({ value: m.value, label: m.hint ?? m.value }))]} />
        </label>
        <div><span>{CHATS_IT_READS}</span>
          {chats.length === 0 ? <b>{named.length ? "None: you left them out" : "No chats yet"}</b> : (
            <ul aria-label={CHATS_IT_READS}>{chats.map((c) => <li key={c.pty}><b>{c.name}</b><small>{chatOn(rows, c, true)}</small></li>)}</ul>
          )}
        </div>
      </div>
      {(failed || trouble) && <p role="alert" className="wall-orchestrator-stop">{failed ?? trouble?.words}</p>}
      <div className="wall-orchestrator-agree">
        <WallReceives rows={receives} />
        {[...(chats.some((c) => !c.reads) ? [UNKNOWN_IS_READ] : []), ...says].map((p) => <p key={p}>{p}</p>)}
        <div>
          <WallFold label="Details" open={details} onToggle={() => setDetails(!details)} />
          {details && <WallLines lines={more} />}
        </div>
      </div>
    </WallSheet>
  );
}
