import "./wallAsk.css";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { answeredAgainEditedWords, COMPARE_KEEP_EDIT, COMPARE_SHOW_NEW, compareVendorName, fromChatWords, questionLabelWords } from "../../lib/compareWords";
import { newSessionChoices } from "../../lib/claudeAccountNames";
import { ASK_ANOTHER, askWords, cutWords, goesWith, onWall, SEND_BACK, sendBackTo, startingWords } from "../../lib/wallAskWords";
import { whyWords } from "../../lib/wallBoxWords";
import { useClaudeAccountRows } from "../../store/claudeAccountsStore";
import { useDoctor } from "../../store/doctorStore";
import { useTiles, type Tile } from "../../store/tileStore";
import { askBlank, busyWords, cancelAsk, editAsk, openAsk, openChats, sendAsk, settleNewer, useWallAsk, type Ask, type AskTo } from "../../store/wallAsk";
import { chatShows, chatViewOf, useWallChatView } from "../../store/wallChatView";
import { addWallOpen } from "../../store/wallOpen";
import { focusChosen } from "../../store/tileActions";
import { whoOf } from "../../store/wallBox";
import { Icon, MoreMenu, type MenuItem } from "../ux";
import { useEscapeFirst } from "../ux/useEscapeFirst";
import { WallButton } from "../wall";
import { noCorrection } from "../../lib/noCorrection";

const useTile = (tileId: string | null): Tile | undefined =>
  useTiles((s) => (tileId ? Object.values(s.byWorkspace).flatMap((w) => w.tiles).find((t) => t.id === tileId) : undefined));

/** Under the last answer: the button, or the request it opened. */
export function WallAsk({ tileId }: { tileId: string }) {
  const ask = useWallAsk((s) => s.asks[tileId]);
  const offer = useWallAsk((s) => s.offers[tileId]);
  const said = useWallAsk((s) => s.said[tileId]);
  const back = useTile(offer?.back ?? null);
  const button = useRef<HTMLButtonElement | null>(null);
  const env = useDoctor((s) => s.env);
  // Closed by its Cancel or Esc: the keyboard is on the button it came from.
  const open = ask !== undefined;
  const was = useRef(open);
  useLayoutEffect(() => {
    if (was.current && !open && (!document.activeElement || document.activeElement === document.body)) button.current?.focus({ preventScroll: true });
    was.current = open;
  }, [open]);
  if (ask) return <li><Request tileId={tileId} ask={ask} /></li>;
  if (!offer && !said) return null;
  return (
    <li className="wall-ask-offer">
      {offer && (
        <WallButton ref={button} look="quiet" onClick={() => void openAsk(tileId, offer.back, env)}>
          {back ? sendBackTo(back.label) : ASK_ANOTHER}
        </WallButton>
      )}
      {said && <p role="status">{said}</p>}
    </li>
  );
}

/** For a plan that waits for the person's yes, in the terminal: it is in the
 *  chat's ⋯. Null: no plan waits. */
export function useAskPlan(tileId: string): MenuItem | null {
  const chat = useWallChatView((s) => chatShows(chatViewOf(s, tileId)));
  const plan = useWallAsk((s) => s.offers[tileId]?.of === "plan");
  const open = useWallAsk((s) => s.asks[tileId] !== undefined);
  const env = useDoctor((s) => s.env);
  if (!plan || chat) return null;
  return { label: ASK_ANOTHER, onSelect: () => { if (open) cancelAsk(tileId); else void openAsk(tileId, null, env); } };
}
/** And its request, between the header and the terminal: what Claude asks stays
 *  in sight under it. */
export function WallAskTop({ tileId }: { tileId: string }) {
  const chat = useWallChatView((s) => chatShows(chatViewOf(s, tileId)));
  const ask = useWallAsk((s) => s.asks[tileId]);
  const said = useWallAsk((s) => (s.offers[tileId]?.of === "plan" ? s.said[tileId] : undefined));
  if (chat || (!ask?.plan && !said)) return null;
  return <div className="wall wall-ask-top">{ask?.plan ? <Request tileId={tileId} ask={ask} /> : <p role="status">{said}</p>}</div>;
}

function Request({ tileId, ask }: { tileId: string; ask: Ask }) {
  const root = useRef<HTMLElement | null>(null);
  const field = useRef<HTMLTextAreaElement | null>(null);
  const title = useId();
  const env = useDoctor((s) => s.env);
  const rows = useClaudeAccountRows();
  const target = useTile(ask.to.kind === "open" ? ask.to.tileId : null);
  const source = useTile(tileId);
  const idle = ask.going === "no";
  useEscapeFirst(ask.going !== "sending", root, () => cancelAsk(tileId));
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  // All of it in sight, as it opens and as more of it shows.
  useEffect(() => root.current?.scrollIntoView?.({ block: "nearest" }), [ask.open, ask.says, ask.going]);
  const provider = ask.to.kind === "new" ? ask.to.pick.provider : target?.kind === "codex" ? "codex" : "claude";
  const ai = compareVendorName(provider);
  const name = ask.back ? sendBackTo(target?.label ?? ai) : ASK_ANOTHER;

  if (ask.going === "opening" || ask.going === "left") {
    const its = ask.tileId;
    return (
      <section ref={(el) => { root.current = el; }} className="wall-ask wall-ask--waits" aria-label={name}>
        <p role="status">{ask.why ? whyWords(ask.why, ask.who ?? ai) : startingWords(ask.who ?? ai)}</p>
        <div className="wall-ask-acts">
          {its && ask.why && <WallButton onClick={() => { addWallOpen(ask.ws, its); focusChosen(its); }}>Open its chat</WallButton>}
          <WallButton look="quiet" onClick={() => cancelAsk(tileId)}>{ask.going === "left" ? "Close" : "Cancel"}</WallButton>
        </div>
      </section>
    );
  }
  const cut = cutWords(ask.preview, ask.cut);
  const question = ask.question !== null && ask.question.text.trim() !== "" && ask.preview?.questionLeftOut !== true;
  const send = () => void sendAsk(tileId, env, rows);
  return (
    <section
      ref={(el) => { root.current = el; }}
      className="wall-ask"
      aria-labelledby={title}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.metaKey || e.ctrlKey) {
          e.preventDefault();
          if (!e.repeat) send();
        } else if (e.repeat && e.target instanceof HTMLTextAreaElement) e.preventDefault();
      }}
    >
      <h4 id={title}>{name}</h4>
      <textarea {...noCorrection} ref={field} aria-label="What you ask" value={ask.lead} readOnly={!idle} rows={2} onChange={(e) => editAsk(tileId, { lead: e.target.value })} />
      <div className="wall-ask-with">
        <p>{goesWith(ask.from, question)}</p>
        <WallButton look="quiet" aria-expanded={ask.open} onClick={() => editAsk(tileId, { open: !ask.open })}>{ask.open ? "Hide" : "Show"}</WallButton>
      </div>
      {ask.open && ask.question && (
        <Part label={questionLabelWords(ask.from)}>
          {(id) => <textarea {...noCorrection} id={id} value={ask.question!.text} readOnly={!idle} onChange={(e) => editAsk(tileId, { question: { ...ask.question!, text: e.target.value } })} />}
        </Part>
      )}
      {ask.open && (
        <Part label={fromChatWords(ask.from, source?.label ?? "")}>
          {(id) => <textarea {...noCorrection} id={id} value={ask.edited ?? ask.answer} readOnly={!idle || !!ask.newer} onChange={(e) => editAsk(tileId, { edited: e.target.value === ask.answer ? undefined : e.target.value })} />}
        </Part>
      )}
      {cut && <p>{cut}</p>}
      {ask.says && <p role="status" className="wall-ask-says">{ask.says}</p>}
      {ask.newer && (
        <div className="wall-ask-with">
          <p role="status" className="wall-ask-says">{onWall(answeredAgainEditedWords(ask.from))}</p>
          <WallButton onClick={() => settleNewer(tileId, true)}>{COMPARE_KEEP_EDIT}</WallButton>
          <WallButton onClick={() => settleNewer(tileId, false)}>{COMPARE_SHOW_NEW}</WallButton>
        </div>
      )}
      <div className="wall-ask-acts">
        {!ask.back && source && <Who from={source} to={ask.to} disabled={!idle} onPick={(to) => editAsk(tileId, { to })} />}
        <WallButton disabled={!idle} onClick={() => cancelAsk(tileId)}>Cancel</WallButton>
        <WallButton look="main" disabled={!idle || !!ask.newer || askBlank(ask)} onClick={send}>{ask.back ? SEND_BACK : askWords(provider)}</WallButton>
      </div>
    </section>
  );
}

function Part({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return <div className="wall-ask-part"><label htmlFor={id}>{label}</label>{children(id)}</div>;
}

/** Who answers: a new chat on any AI and account, or a chat open here. */
function Who({ from, to, disabled, onPick }: { from: Tile; to: AskTo; disabled: boolean; onPick: (to: AskTo) => void }) {
  const env = useDoctor((s) => s.env);
  const codexOut = useDoctor((s) => s.report?.tools.find((t) => t.id === "codex")?.auth?.signedIn === false);
  const rows = useClaudeAccountRows();
  const accounts = newSessionChoices(rows);
  useTiles((s) => s.byWorkspace[from.workspaceId]?.tiles);
  // What the open chats do is on their screens.
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  const chats = openChats(from);
  const chosen = to.kind === "open" ? chats.find((t) => t.id === to.tileId) : undefined;
  const who = (t: Tile) => (t.kind === "codex" ? "Codex" : whoOf({ provider: "claude", account: t.account ?? "main" }, rows));
  const now = to.kind === "new" ? `New chat · ${whoOf(to.pick, rows)}` : chosen ? `${chosen.label} · ${who(chosen)}` : "Choose who";
  const fresh = (label: string, pick: Extract<AskTo, { kind: "new" }>["pick"], out: boolean): MenuItem => ({
    label, disabled: out, value: out ? "Signed out" : undefined,
    checked: to.kind === "new" && whoOf(to.pick, rows) === label, onSelect: () => onPick({ kind: "new", pick }),
  });
  const ofClaude = !env?.claudePath ? [] : accounts.length === 0 ? [fresh("Claude", { provider: "claude" }, false)]
    : accounts.map((a) => fresh(`Claude · ${a.label}`, { provider: "claude", account: a.account }, a.signedOut));
  const ofCodex = env?.codexPath ? [fresh("Codex", { provider: "codex" }, codexOut)] : [];
  const items: MenuItem[] = [
    { heading: "New chat" },
    ...(from.kind === "codex" ? [...ofClaude, ...ofCodex] : [...ofCodex, ...ofClaude]),
    ...(chats.length ? [
      { heading: "Open chats" },
      ...chats.map((t): MenuItem => {
        const busy = busyWords(t);
        return { label: t.label, title: t.label, value: busy ?? who(t), disabled: busy !== null, checked: chosen?.id === t.id, onSelect: () => onPick({ kind: "open", tileId: t.id }) };
      }),
    ] : []),
  ];
  return (
    <span className="wall-ask-who">
      <MoreMenu
        label="Who answers"
        items={items}
        wide
        trigger={({ ref, props }) => (
          <span className="wall-ask-pick">
            <WallButton look="quiet" ref={ref} {...props} disabled={disabled} aria-label={`${now}. Change who answers`}>
              <span>{now}</span>
              <Icon name="expand" size="sm" />
            </WallButton>
          </span>
        )}
      />
    </span>
  );
}
