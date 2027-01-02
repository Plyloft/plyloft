import { useEffect, useId, useState, type ComponentProps, type ReactNode } from "react";
import { isOutstanding } from "../../lib/connectActivity";
import { linkPaused, type ConnectAction, type ConnectState, type Edge, type Item, type Requirement } from "../../lib/connectIpc";
import { COMPANY } from "../../lib/connectRunView";
import { between } from "../../lib/connectTeam";
import { isWindows } from "../../lib/platform";
import { linkWire, wireWords } from "../../lib/wallMap";
import { accountName, MAIN_ACCOUNT_ID } from "../../lib/claudeAccountNames";
import { useClaudeAccountRows } from "../../store/claudeAccountsStore";
import { hasRules, linePause } from "../../lib/wallLinks";
import { RuleEditor, describeRule, validRules } from "../connect/Prerequisites";
import { CheckLine, TextField, type MenuItem } from "../ux";
import { WallButton, WallChoice, WallRow, WallRows, WallSheet } from "../wall";
import { noCorrection } from "../../lib/noCorrection";

// What the Map asks when two chats are linked by hand, and the rules of that
// link, one at a time. The rules are Connect's own: every change makes the
// link again, as its panel does, so nothing here is allowed that isn't there.

interface LineProps {
  state: ConnectState;
  /** A chat as its tile says it. */
  name: (chat: string) => string;
  act: (action: ConnectAction) => Promise<boolean>;
  /** Why the last press didn't go through. */
  error?: ReactNode;
  busy: boolean;
  onClose: () => void;
}
type Way = "both" | "out" | "in";

const TOPIC_MAX = 180;

function Ways({ from, to, name, way, pick }: { from: string; to: string; way: Way; pick: (way: Way) => void } & Pick<LineProps, "name">) {
  const group = useId();
  return (
    <div role="radiogroup" aria-label="Who can write">
      <WallChoice name={group} label="Both" more="They can also ask each other for a review" checked={way === "both"} onPick={() => pick("both")} />
      <WallChoice name={group} label={`Only “${name(from)}”`} more={`“${name(to)}” gets its notes`} checked={way === "out"} onPick={() => pick("out")} />
      <WallChoice name={group} label={`Only “${name(to)}”`} more={`“${name(from)}” gets its notes`} checked={way === "in"} onPick={() => pick("in")} />
    </div>
  );
}

/** Who else reads what passes: the other chat's company, or the other account
 *  of the same one. Nothing where both are the same. */
function Reaches({ from, to, way, state, name }: { from: string; to: string; way: Way } & Pick<LineProps, "state" | "name">) {
  const rows = useClaudeAccountRows();
  const [a, b] = [from, to].map((id) => state.nodes.find((p) => p.id === id));
  if (!a || !b) return null;
  const [ca, cb] = [a, b].map((p) => COMPANY[p.provider as keyof typeof COMPANY] ?? p.provider);
  const id = (account: string | null) => (account === MAIN_ACCOUNT_ID ? null : account ?? null);
  if (ca === cb && id(a.account) === id(b.account)) return null;
  const its = (p: typeof a, company: string, other: string) => {
    if (company !== other) return company;
    const called = p.provider === "Claude" && accountName(rows, p.account);
    return called ? `the ${p.provider} account “${called}”` : `another ${p.provider} account`;
  };
  if (way === "both") return ca !== cb ? <p>What they write to each other reaches both {ca} and {cb}.</p>
    : <p>What “{name(from)}” writes reaches {its(b, cb, ca)}, and what “{name(to)}” writes reaches {its(a, ca, cb)}.</p>;
  const [who, other] = way === "out" ? [from, its(b, cb, ca)] : [to, its(a, ca, cb)];
  return <p>What “{name(who)}” writes to the other chat reaches {other}.</p>;
}

export const Alert = ({ error }: { error?: ReactNode }) => (error ? <div className="ux-sheet-alert" role="alert">{error}</div> : null);

/** A field with its question in sight: `TextField`'s own label is only read. */
export function Asked({ question, ...rest }: { question: string } & Omit<ComponentProps<typeof TextField>, "label" | "id" | "wide">) {
  const id = useId();
  return <div className="wall-line-asked"><p><label htmlFor={id}>{question}</label></p><TextField wide id={id} {...rest} /></div>;
}

/** After + and the other chat: one question, and the link is made. */
export function NewLinkSheet({ from, to, state, name, act, error, busy, onClose }: LineProps & { from: string; to: string }) {
  const [topic, setTopic] = useState("");
  const [way, setWay] = useState<Way>("both");
  const [changing, setChanging] = useState(false);
  const pair = state.nodes.filter((p) => p.id === from || p.id === to);
  const gone = pair.length < 2;
  const can = !gone && !busy && !!topic.trim();
  const link = async () => {
    if (!can) return;
    const [a, b] = way === "in" ? [to, from] : [from, to];
    if (await act({ op: "link", from: a, to: b, both: way === "both", topic: topic.trim(), delegate: null })) onClose();
  };
  return (
    <WallSheet title={`Link “${name(from)}” and “${name(to)}”`} size="confirm" canDismiss={!busy} onClose={onClose} agree={<Reaches from={from} to={to} way={way} state={state} name={name} />} actions={<>
      <WallButton disabled={busy} onClick={onClose}>Cancel</WallButton>
      <WallButton look="main" disabled={!can} onClick={() => void link()}>Link them</WallButton>
    </>}>
      <Asked question="What should they talk about?" autoFocus value={topic} maxLength={TOPIC_MAX} onChange={setTopic} onEnter={() => void link()} />
      {changing ? <Ways from={from} to={to} name={name} way={way} pick={setWay} /> : (
        <>
          <p>Both can write to each other, and you decide on reviews.</p>
          <div className="wall-line-more"><WallButton look="quiet" onClick={() => setChanging(true)}>Change who can write</WallButton></div>
        </>
      )}
      {pair.filter((p) => !p.capable && !p.launcher && (!p.version || state.trials?.[p.provider] === p.version)).map((p) => <p key={p.id}>“{name(p.id)}” was opened {p.version ? "before the trial of its version" : "without Connect"}, so it works by copy and paste. Better to close it when it is done and resume it before you link it: closing it later ends the link.</p>)}
      {pair.some((p) => p.identified === false || p.pending_resume) && <p>After a restart, Plyloft can offer this link again only if both chats have shown Tools ready.</p>}
      {gone && <p role="alert">One of these chats was closed.</p>}
      <Alert error={error} />
    </WallSheet>
  );
}

const onLine = (state: ConnectState, edge: Edge): Item[] =>
  state.items.filter((i) => isOutstanding(i) && i.to.some((to) => between(edge, i.from, to)));

/** What is on its way when a link is made again or removed is cancelled: the
 *  person ticks the ones they saw, and a new one asks again. */
function useCancels(state: ConnectState, edge: Edge) {
  const open = onLine(state, edge), scope = JSON.stringify(open.map((i) => i.id).sort());
  const [seen, setSeen] = useState<string | null>(null);
  const n = open.length, ok = !n || seen === scope;
  return {
    ok,
    line: n > 0 && <CheckLine checked={seen === scope} onChange={(on) => setSeen(on ? scope : null)}>{n === 1 ? "Cancel the message that is on its way" : `Cancel the ${n} messages that are on their way`}</CheckLine>,
  };
}

type Page = "topic" | "way" | "decides" | "github" | "wake" | "remove";

/** The rules of a link the person made: a row each, with what it is set to. */
export function LineRulesSheet({ edge, now, ...props }: LineProps & { edge: Edge; now: number }) {
  const { state, name, act, error, busy, onClose } = props;
  const [page, setPage] = useState<Page | null>(null);
  const back = () => setPage(null);
  const pair = state.nodes.filter((p) => p.id === edge.from || p.id === edge.to);
  const trial = pair.some((p) => p.trial);
  const ready = edge.both && pair.length === 2 && pair.every((p) => p.ready && p.capable);
  const claude = pair.find((p) => p.provider === "Claude");
  const wakes = !isWindows() && !trial && ready && claude && pair.some((p) => p.provider === "Codex");
  const delegated = !trial && !!edge.delegate;
  const rules = edge.requirements ?? [];
  const who = `“${name(edge.from)}” and “${name(edge.to)}”`;
  if (page === "remove") return <Remove {...props} edge={edge} onClose={back} done={onClose} />;
  if (page === "wake" && claude) return (
    <WallSheet size="confirm" title="Wake Claude for reviews" canDismiss={!busy} onClose={back} actions={<>
      <WallButton disabled={busy} onClick={back}>Back</WallButton>
      <WallButton look="main" disabled={busy || (!edge.wake && linkPaused(state, edge))} onClick={() => void act({ op: "wake", id: edge.id, enabled: !edge.wake }).then((ok) => ok && back())}>{edge.wake ? "Stop waking it" : "Wake Claude for reviews"}</WallButton>
    </>}>
      <p>New Codex requests can start a turn in “{name(claude.id)}” and use your plan. Claude can ignore or decline a notice. A notice never approves a request.</p>
      <p>{edge.wake ? `On: ${edge.wake} left.` : "Up to six notices in 35 minutes."}</p>
      <Alert error={error} />
    </WallSheet>
  );
  if (page && page !== "wake") return <Change key={page} {...props} edge={edge} page={page} ready={ready} trial={trial} onClose={back} />;
  return (
    <WallSheet title="Rules of this line" lede={who} onClose={onClose} actions={<>
      <WallButton look="quiet" disabled={busy} onClick={() => setPage("remove")}>Remove the link…</WallButton>
      <WallButton onClick={onClose}>Close</WallButton>
    </>}>
      <WallRows label="Rules of this line">
        <WallRow label="They talk about" value={edge.topic} title={edge.topic} onPress={() => setPage("topic")} />
        <WallRow label="Who can write" value={edge.both ? "Both" : `Only “${name(edge.from)}”`} onPress={() => setPage("way")} />
        <WallRow label="Who decides on reviews" value={delegated ? `“${name(edge.to)}”, ${edge.remaining ?? 1} left · ${Math.max(0, Math.ceil(((edge.until ?? now) - now) / 60_000))} min` : "You"} onPress={() => setPage("decides")} />
        <WallRow label="Checks on GitHub first" value={rules.length ? String(rules.length) : "None"} title={rules.map(describeRule).join("\n") || undefined} onPress={() => setPage("github")} />
        {wakes && <WallRow label="Wake Claude for reviews" value={edge.wake ? `On, ${edge.wake} left` : "Off"} onPress={() => setPage("wake")} />}
      </WallRows>
      <Alert error={error} />
    </WallSheet>
  );
}

const TITLES = { topic: "They talk about", way: "Who can write", decides: "Who decides on reviews", github: "Checks on GitHub first" };

function Change({ edge, page, ready, trial, state, name, act, error, busy, onClose }: LineProps & { edge: Edge; page: Exclude<Page, "remove" | "wake">; ready: boolean; trial: boolean }) {
  const [topic, setTopic] = useState(edge.topic);
  const [way, setWay] = useState<Way>(edge.both ? "both" : "out");
  const [rules, setRules] = useState<Requirement[]>(edge.requirements ?? []);
  // Undefined: as it is now, while a chat decides.
  const [judge, setJudge] = useState<string | null | undefined>(edge.delegate && !trial ? undefined : null);
  const [commit, setCommit] = useState("");
  const [repeat, setRepeat] = useState(false);
  const cancels = useCancels(state, edge);
  const group = useId();
  const canJudge = ready && !trial;
  const both = way === "both";
  // The one who decides is the end a request goes to.
  const turned = way === "in" || judge === edge.from;
  const [from, to] = turned ? [edge.to, edge.from] : [edge.from, edge.to];
  const same = page === "topic" ? topic.trim() === edge.topic : page === "way" ? way === (edge.both ? "both" : "out")
    : page === "github" ? JSON.stringify(rules) === JSON.stringify(edge.requirements ?? []) : judge === undefined || (judge === null && !edge.delegate);
  const held = state.paused || state.nodes.some((p) => p.paused && (p.id === edge.from || p.id === edge.to));
  const blocked = !both && rules.length > 0;
  const valid = !held && !!topic.trim() && !blocked && (!rules.length || (ready && validRules(rules))) && (!judge || (canJudge && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(commit.trim())));
  const save = async () => {
    if (same || !valid || busy || !cancels.ok) return;
    // Back to the person: the link stays, and what is on it too.
    const done = page === "decides" && !judge ? await act({ op: "revoke", id: edge.id })
      : await act({ op: "link", ...(rules.length ? { requirements: rules } : {}), from, to, both, topic: topic.trim(), delegate: judge ? commit.trim() : null, ...(judge && repeat ? { repeat: true } : {}) });
    if (done) onClose();
  };
  const remakes = !same && !(page === "decides" && !judge);
  const ends = [remakes && edge.delegate && !judge && "you decide on reviews again", remakes && !!edge.wake && "Claude isn’t woken any more", remakes && edge.paused && "the line is on again"].filter(Boolean).join(" and ");
  return (
    <WallSheet size={page === "github" || judge ? undefined : "confirm"} title={TITLES[page]} canDismiss={!busy} onClose={onClose} agree={page === "way" && <Reaches from={edge.from} to={edge.to} way={way} state={state} name={name} />} actions={<>
      <WallButton disabled={busy} onClick={onClose}>Back</WallButton>
      <WallButton look="main" disabled={same || !valid || busy || (remakes && !cancels.ok)} onClick={() => void save()}>Save</WallButton>
    </>}>
      {page === "topic" && <Asked question="What should they talk about?" autoFocus value={topic} maxLength={TOPIC_MAX} onChange={setTopic} onEnter={() => void save()} />}
      {page === "way" && <Ways from={edge.from} to={edge.to} name={name} way={way} pick={setWay} />}
      {page === "way" && blocked && <p role="alert">With checks on GitHub both have to write. Take the checks away first.</p>}
      {page === "github" && <><p>A request waits until these are true on GitHub.</p><div><RuleEditor rules={rules} change={setRules} ready={ready} /></div></>}
      {page === "github" && !ready && <p>Both chats have to be ready, and both able to write.</p>}
      {page === "decides" && <>
        {judge === undefined && <p>Now “{name(edge.to)}” decides on this link, for one commit: {edge.delegate}</p>}
        <div role="radiogroup" aria-label="Who decides on reviews">
          <WallChoice name={group} label="You" more="Plyloft asks you after each review" checked={judge === null} onPick={() => setJudge(null)} />
          {canJudge && [edge.to, edge.from].map((id) => <WallChoice key={id} name={group} label={`“${name(id)}”`} more="For one commit, for 35 minutes" checked={judge === id} onPick={() => { setJudge(id); setCommit(""); setRepeat(false); }} />)}
        </div>
        {trial ? <p>In a trial session you decide on every review.</p> : !canJudge && <p>A chat can decide only when both are ready and both can write.</p>}
        {judge && <>
          <Asked question={`The commit “${name(from)}” is on, in full`} value={commit} maxLength={128} onChange={setCommit} />
          <CheckLine checked={repeat} onChange={setRepeat} hint={repeat ? "One shared deadline" : "One request only"}>Allow up to 3 requests in 35 minutes</CheckLine>
          <p>“{name(to)}” can approve {repeat ? "up to three requests" : "one request"} from “{name(from)}” within 35 minutes. Use the exact link topic and the requester’s checked-out commit. The question can differ from the topic. An objection, cancellation or takeover ends the delegation. Group reviews need your decision. Terminal permissions still apply.</p>
        </>}
      </>}
      {held && <p role="alert">Resume the messages of both chats first.</p>}
      {page !== "github" && !blocked && rules.length > 0 && !ready && <p role="alert">This line has checks on GitHub, so both chats have to be ready first.</p>}
      {ends && <p>After this change {ends}.</p>}
      {remakes && cancels.line}
      <Alert error={error} />
    </WallSheet>
  );
}

function Remove({ edge, state, name, act, error, busy, onClose, done }: LineProps & { edge: Edge; done: () => void }) {
  const cancels = useCancels(state, edge);
  return (
    <WallSheet size="confirm" title="Remove the link?" lede={`“${name(edge.from)}” and “${name(edge.to)}” can’t write to each other any more. What they are doing goes on.`} canDismiss={!busy} onClose={onClose} actions={<>
      <WallButton disabled={busy} onClick={onClose}>Back</WallButton>
      <WallButton disabled={busy || !cancels.ok} onClick={() => void act({ op: "unlink", id: edge.id }).then((ok) => ok && done())}>Remove the link</WallButton>
    </>}>
      {cancels.line}
      <Alert error={error} />
    </WallSheet>
  );
}

/** What is half written on a line, and from which chat, until it is sent: a
 *  press outside the sheet, or a chat opened meanwhile, loses none of it. By
 *  project and pair. */
const drafts = new Map<string, { text: string; from: string }>();
const TEXT_MAX = 4000;

/** A message on a line, from one of its chats to the other: what today's
 *  panel posts. It is read with Connect's tools, never typed into a chat. */
export function WriteLineSheet({ ws, edge, state, name, act, error, busy, onClose }: LineProps & { ws: string; edge: Edge }) {
  // A team's own line goes out from who plans.
  const starts = edge.tasksTo ? [edge.tasksTo === edge.to ? edge.from : edge.to] : edge.both ? [edge.from, edge.to] : [edge.from];
  const key = JSON.stringify([ws, ...[edge.from, edge.to].sort()]);
  // Never to the other chat: what was meant for one that can't get it any
  // more isn't shown.
  const [kept] = useState(() => { const d = drafts.get(key); return d && starts.includes(d.from) ? d : undefined; });
  const [from, setFrom] = useState(kept?.from ?? starts[0]);
  const to = from === edge.from ? edge.to : edge.from;
  const [text, setText] = useState(kept?.text ?? "");
  useEffect(() => { if (text) drafts.set(key, { text, from }); else if (drafts.get(key)?.from === from) drafts.delete(key); }, [key, text, from]);
  const group = useId(), field = useId();
  const held = linkPaused(state, edge);
  const can = !held && !busy && starts.includes(from) && !!text.trim();
  const send = async () => {
    if (!can) return;
    if (await act({ op: "post", from, to: [to], text: text.trim(), revision: "", ask: false })) { setText(""); drafts.delete(key); onClose(); }
  };
  return (
    <WallSheet title={starts.length > 1 ? `Write to “${name(edge.from)}” or “${name(edge.to)}”` : `Write to “${name(to)}”`} canDismiss={!busy} onClose={onClose} actions={<>
      <WallButton disabled={busy} onClick={onClose}>Cancel</WallButton>
      <WallButton look="main" disabled={!can} onClick={() => void send()}>Send</WallButton>
    </>}>
      {starts.length > 1 && (
        <div role="radiogroup" aria-label="Who gets it">
          {[edge.from, edge.to].map((id) => <WallChoice key={id} name={group} label={`“${name(id)}”`} checked={to === id} onPick={() => setFrom(id === edge.from ? edge.to : edge.from)} />)}
        </div>
      )}
      <div>
        <p><label htmlFor={field}>Message</label></p>
        <textarea {...noCorrection} id={field} className="wall-line-text" autoFocus={starts.length === 1} rows={5} maxLength={TEXT_MAX} value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      <p>“{name(to)}” sees it as coming from “{name(from)}”. If it isn’t working now, this doesn’t start it: the message waits up to 35 minutes.</p>
      {held && <p role="alert">This line is paused. Resume it to write.</p>}
      <Alert error={error} />
    </WallSheet>
  );
}

type Ask = { what: "write" | "pause" | "rules"; from: string; to: string } | { what: "link"; from: string; to: string };

/** Connect keeps one error for everything: a sheet says only the one of a
 *  press made in it. */
export function usePressed({ act, error }: Pick<LineProps, "act" | "error">) {
  const [pressed, setPressed] = useState(false);
  return { act: (action: ConnectAction) => { setPressed(true); return act(action); }, error: pressed ? error : undefined, fresh: () => setPressed(false) };
}

/** What a line offers, wherever it is pressed, and the one sheet that is open
 *  for it. By its two chats: a rule that changes makes the link again. */
export function useLines({ ws, links, now, ...all }: Omit<LineProps, "onClose"> & { ws: string; links: readonly Edge[]; now: number }) {
  const { fresh, ...own } = usePressed(all);
  const its = { ...all, ...own };
  const { state, name, act, busy } = its;
  const [ask, open] = useState<Ask | null>(null);
  const setAsk = (next: Ask | null) => { fresh(); open(next); };
  const edge = ask && links.find((e) => between(e, ask.from, ask.to));
  const onClose = () => setAsk(null);
  const at = (what: "write" | "pause" | "rules", e: Edge) => () => setAsk({ what, from: e.from, to: e.to });
  const pause = (e: Edge) => {
    const words = linePause(state, e, name);
    return { label: words.label, press: words.ask ? at("pause", e) : () => void act({ op: "pause", id: e.id, paused: false }) };
  };
  const stop = edge && linePause(state, edge, name).ask;
  // Settled elsewhere meanwhile: it doesn't come back by itself later.
  const over = !!ask && ask.what !== "link" && (!edge || (ask.what === "pause" && !stop) || (ask.what === "rules" && !hasRules(edge)));
  useEffect(() => { if (over) open(null); }, [over]);
  return {
    link: (from: string, to: string) => setAsk({ what: "link", from, to }),
    /** Its buttons, under what passed on it. */
    acts: (e: Edge, then = () => {}) => {
      const p = pause(e), on = (press: () => void) => () => { then(); press(); };
      return <>
        {!linkPaused(state, e) && <WallButton onClick={on(at("write", e))}>Write…</WallButton>}
        <WallButton disabled={busy} onClick={on(p.press)}>{p.label}</WallButton>
        {hasRules(e) && <WallButton look="quiet" onClick={on(at("rules", e))}>Rules</WallButton>}
      </>;
    },
    /** The same for a team's own line, in the menu of the tile it reaches. */
    menu: (e: Edge): MenuItem[] => {
      const p = pause(e);
      return [...(linkPaused(state, e) ? [] : [{ label: "Write to it…", onSelect: at("write", e) }]), { label: p.label, onSelect: p.press }];
    },
    sheet: ask?.what === "link" ? <NewLinkSheet {...its} from={ask.from} to={ask.to} onClose={onClose} />
      : ask && edge && !over && (ask.what === "write" ? <WriteLineSheet key={`${ask.from} ${ask.to}`} {...its} ws={ws} edge={edge} onClose={onClose} />
        : ask.what === "rules" ? <LineRulesSheet {...its} edge={edge} now={now} onClose={onClose} />
          : stop && (
            <WallSheet size="confirm" title={stop.title} onClose={onClose} actions={<>
              <WallButton onClick={onClose}>Cancel</WallButton>
              <WallButton disabled={busy} onClick={() => void act({ op: "pause", id: edge.id, paused: true }).then((ok) => ok && onClose())}>{stop.press}</WallButton>
            </>}>
              <p>{stop.body}</p>
              <Alert error={its.error} />
            </WallSheet>
          )),
  };
}

/** What passes on a link now, in words, and the text of it: who said it, then
 *  what, apart from what Plyloft says. */
export function LineNow({ state, edge, now, name }: Pick<LineProps, "state" | "name"> & { edge: Edge; now: number }) {
  const wire = linkWire(state, edge, edge.from);
  const item = state.items.find((i) => i.id === wire.item);
  const said = !item ? [] : wire.say === "answer" ? item.reviews.filter((r) => r.text) : [{ by: item.from, text: item.text, origin: item.origin }];
  return (
    <>
      <p>{wireWords(wire, name(edge.from), name(edge.to), now)}</p>
      {said.map((s) => (
        <figure key={s.by} className="wall-line-said">
          <figcaption>{s.origin === "member" ? `You, for “${name(s.by)}”` : name(s.by)}</figcaption>
          <blockquote className="wall-map-text" dir="auto">{s.text}</blockquote>
        </figure>
      ))}
    </>
  );
}

/** The text a line shows: of an answer, what was answered. */
export function wireText(state: Pick<ConnectState, "items">, wire: { item: string | null; say: string }) {
  const item = state.items.find((i) => i.id === wire.item);
  return wire.say === "answer" ? item?.reviews.map((r) => r.text).filter(Boolean).join("\n\n") : item?.text;
}
