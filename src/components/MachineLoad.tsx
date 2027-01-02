import { useEffect, useMemo, useRef, useState } from "react";
import { usePageVisible } from "../hooks/usePageVisible";
import { busySign, isShort, loadPanel, slows, verdict, type LoadRow } from "../lib/machineLoad";
import { openLoad, readMachineLoad, useLoadList, useMachineLoad, useNamedLoads } from "../store/machineLoadStore";
import { MachineCpu } from "./MachineCpu";
import { MachineBusy } from "./ux/MachineBusy";
import { MoreMenu, type MenuItem } from "./ux/MoreMenu";
import "./ux/machineCpu.css";

const ASK_EVERY = 5_000;
/** While the list is open: as often as the backend looks then. */
const ASK_WHILE_OPEN = 3_000;
/** Its first looks after it opened (`AT_ONCE`), each a moment later. */
const ASK_AFTER = [400, 1_300, 2_300];

/** A row that only says something. */
const told = (label: string, hint?: string): MenuItem => ({ label, hint, onSelect: () => {}, disabled: true });

/** *Computer CPU*, what uses the computer behind its arrow, and one quiet
 *  line while the computer is really busy. It only tells: nothing here stops
 *  or slows a session. `onlySlow`: nothing of it while the computer keeps up,
 *  unless its list was asked for (`useLoadList`). */
export function MachineLoadRows({ onNavigate, onlySlow = false }: { onNavigate?: () => void; onlySlow?: boolean }) {
  const visible = usePageVisible();
  const load = useMachineLoad((s) => s.load);
  const named = useNamedLoads();
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const ask = () => void readMachineLoad(open);
    ask();
    const soon = open ? ASK_AFTER.map((ms) => window.setTimeout(ask, ms)) : [];
    const timer = window.setInterval(ask, open ? ASK_WHILE_OPEN : ASK_EVERY);
    return () => {
      soon.forEach((id) => window.clearTimeout(id));
      window.clearInterval(timer);
    };
  }, [visible, open]);

  const items = useMemo<MenuItem[]>(() => {
    // From before it opened, or with nothing to be compared with: what each
    // row says would be of other seconds than the next.
    if (!open || !load?.live || load.reading || load.busyCores == null) return [told("Reading…")];
    const panel = loadPanel(load, named, details);
    const row = ({ key, name, value, lines, session }: LoadRow): MenuItem => ({
      label: name,
      value: value ?? undefined,
      hint: lines.length > 0 ? lines.join("\n") : undefined,
      // Names of apps and sessions stay as they are written.
      profile: session || key.startsWith("app:") ? { id: key, detail: session?.project ?? "" } : undefined,
      title: session ? (session.project ? `${name} (${session.project})` : name) : undefined,
      disabled: !session?.target,
      onSelect: () => {
        if (!session) return;
        openLoad(session);
        onNavigate?.();
      },
    });
    return [
      panel.verdict ? told(panel.verdict.says, panel.verdict.trend ?? undefined) : told("Reading…"),
      { heading: panel.measure },
      ...panel.mine.map(row),
      ...(panel.outside.length > 0 ? [{ heading: "Everything else" }, ...panel.outside.map(row)] : []),
      "divider",
      { label: isShort(load) ? "Show CPU and programs" : "Show memory and programs", checked: details, toggle: true, onSelect: () => setDetails(!details) },
    ];
  }, [open, load, named, details, onNavigate]);

  const sign = busySign(load, named);
  const opens = sign?.opens;
  const go = () => {
    if (opens) openLoad(opens);
    onNavigate?.();
  };
  const foot = useRef<HTMLDivElement>(null);
  const now = open && load?.busyCores != null ? Math.min(100, Math.round((load.busyCores / load.cores) * 100)) : null;
  const asked = useLoadList((s) => s.asked) && onlySlow;
  useEffect(() => {
    if (asked) foot.current?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"][aria-expanded="false"]')?.click();
  }, [asked]);
  // Not while its list is being read.
  if (onlySlow && !open && !asked && !slows(load)) return null;
  const short = onlySlow && !sign && load && isShort(load) ? verdict(load)?.says : null;
  return (
    <>
      <div className="ux-machine-load" ref={foot}>
        <MachineCpu beside={now} />
        <MoreMenu label="What uses this computer" icon="expand" items={items} onOpenChange={(is) => {
          setOpen(is);
          if (!is) useLoadList.setState({ asked: false });
        }} />
      </div>
      {short && <MachineBusy what={short} title="The arrow above lists what uses it." onLost={() => {}} />}
      {sign && (
        <MachineBusy
          what={sign.what}
          who={sign.who}
          title={sign.title}
          onOpen={opens ? go : undefined}
          onLost={() => foot.current?.querySelector("button")?.focus()}
        />
      )}
    </>
  );
}
