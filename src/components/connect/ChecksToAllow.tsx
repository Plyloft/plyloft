import { useEffect, useRef, useState, type ReactNode } from "react";
import { changedSteps, checksListHeadings, stepWords, type CheckStep, type ChecksView } from "../../lib/checksConsent";
import { connectRunChecksAllow } from "../../lib/connectRunIpc";
import { plainFailure } from "../../lib/plainError";
import { machineWords } from "../../lib/platform";
import { useChecksConsent } from "../../store/checksConsentStore";
import { CBtn, Sheet } from "../ux";

/** The project's checks as this computer knows them. Null: not read yet. */
export function useProjectChecks(ws: string): ChecksView | null {
  const load = useChecksConsent((s) => s.load);
  useEffect(() => { void load(ws); }, [ws, load]);
  return useChecksConsent((s) => s.byWorkspace[ws]?.checks ?? null);
}
/** A team runs the scripts only: a step that is a Claude command isn't one. */
export const scriptsOf = (checks: ChecksView | null) => (checks?.current ?? []).filter((s) => !s.claude);
export const notScriptsOf = (checks: ChecksView | null) => (checks?.current ?? []).filter((s) => s.claude);

function Steps({ steps, marked }: { steps: readonly CheckStep[]; marked?: Set<number> }) {
  return <ol className="ux-connect-run-steps">{steps.map((s, i) => <li key={i}>{marked?.has(i + 1) ? <mark>{stepWords(s)}</mark> : stepWords(s)}</li>)}</ol>;
}

/** The checks to read, and Allow. The OK is only for the ones on screen.
 *  `press`: the button in the look of the page it is on. */
export function ChecksToAllow({ ws, checks, onAllowed, press }: { ws: string; checks: ChecksView; onAllowed?: () => void; press?: (its: { disabled: boolean; onClick: () => void; children: string }) => ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const headings = checksListHeadings(checks);
  const allow = async () => {
    setBusy(true);
    setError("");
    try {
      await connectRunChecksAllow(ws, checks.hash);
      await useChecksConsent.getState().load(ws);
      onAllowed?.();
    } catch (e) {
      setError(plainFailure(e).sentence);
      await useChecksConsent.getState().load(ws);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="ux-connect-run-checks" role="group" aria-label="The checks need your OK">
      {headings.approved && <><small>{machineWords(headings.approved)}</small><Steps steps={checks.approved} /></>}
      <small>{headings.current}</small>
      <Steps steps={checks.current} marked={changedSteps(checks)} />
      <span>
        {press ? press({ disabled: busy, onClick: () => void allow(), children: "Allow these checks" }) : <CBtn size="sm" disabled={busy} onClick={() => void allow()}>Allow these checks</CBtn>}
      </span>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

/** The same from a team already at work. */
export function ChecksSheet({ ws, onClose }: { ws: string; onClose: () => void }) {
  const checks = useProjectChecks(ws);
  const close = useRef<HTMLButtonElement>(null);
  return (
    <Sheet size="confirm" title="Allow the project’s checks?" onClose={onClose} initialFocusRef={close}
      lede="The team runs them after each task, on the project’s code as the chats changed it."
      actions={<CBtn ref={close} onClick={onClose}>Close</CBtn>}>
      {!checks ? <p>Reading the checks…</p> : checks.needsOk
        ? <ChecksToAllow ws={ws} checks={checks} onAllowed={onClose} />
        : <p>They are allowed. The team runs them from its next task on.</p>}
    </Sheet>
  );
}
