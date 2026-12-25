import { useEffect, useMemo, useRef, useState } from "react";
import { usePageVisible } from "../hooks/usePageVisible";
import { busySign, everythingElseWords, loadWords, UNPLACED, type PartLoad } from "../lib/machineLoad";
import { openLoad, readMachineLoad, useMachineLoad, useNamedLoads } from "../store/machineLoadStore";
import { MachineCpu } from "./MachineCpu";
import { MachineBusy } from "./ux/MachineBusy";
import { MoreMenu, type MenuItem } from "./ux/MoreMenu";
import "./ux/machineCpu.css";

const ASK_EVERY = 5_000;
/** How long the figures are kept fresh after the list was opened. */
const WATCH_FOR = 60_000;
const SHOWN = 8;

/** A row that only says something. */
const told = (label: string, hint?: string): MenuItem => ({ label, hint, onSelect: () => {}, disabled: true });

/** *Computer CPU*, what each session uses behind its arrow, and one quiet
 *  line while the computer is really busy. It only tells: nothing here stops
 *  or slows a session. */
export function MachineLoadRows({ onNavigate }: { onNavigate?: () => void }) {
  const visible = usePageVisible();
  const load = useMachineLoad((s) => s.load);
  const named = useNamedLoads();
  const [openedAt, setOpenedAt] = useState(0);
  const busy = load?.busy === true;

  useEffect(() => {
    if (!visible) return;
    const ask = () => void readMachineLoad(busy || Date.now() - openedAt < WATCH_FOR);
    ask();
    const timer = window.setInterval(ask, ASK_EVERY);
    return () => window.clearInterval(timer);
  }, [visible, busy, openedAt]);

  const items = useMemo<MenuItem[]>(() => {
    if (!load || load.reading) return [told("Reading…")];
    if (named.length === 0) return [told("No session is open")];
    const others = everythingElseWords(load);
    const part = (label: string, uses: PartLoad | null) => (uses ? [told(label, loadWords(uses, load.cores))] : []);
    return [
      { heading: "What your sessions use" },
      ...named.slice(0, SHOWN).map((n): MenuItem => ({
        label: n.name,
        title: n.project ? `${n.name} (${n.project})` : n.name,
        profile: { id: n.id, detail: n.project },
        hint: loadWords(n, load.cores),
        disabled: !n.target,
        onSelect: () => {
          openLoad(n);
          onNavigate?.();
        },
      })),
      ...(named.length > SHOWN ? [told(`${named.length - SHOWN} more, not shown`)] : []),
      "divider",
      ...part(UNPLACED, load.unplaced),
      ...part("Plyloft itself", load.plyloft),
      ...(others ? [told("Everything else", others)] : []),
    ];
  }, [load, named, onNavigate]);

  const sign = busySign(load, named);
  const opens = sign?.opens;
  const go = () => {
    if (opens) openLoad(opens);
    onNavigate?.();
  };
  const foot = useRef<HTMLDivElement>(null);
  return (
    <>
      <div className="ux-machine-load" ref={foot}>
        <MachineCpu />
        <MoreMenu label="What your sessions use" icon="expand" items={items} onOpen={() => setOpenedAt(Date.now())} />
      </div>
      {sign && (
        <MachineBusy
          what={sign.what}
          who={sign.who}
          uses={sign.uses}
          title={sign.title}
          onOpen={opens ? go : undefined}
          onLost={() => foot.current?.querySelector("button")?.focus()}
        />
      )}
    </>
  );
}
