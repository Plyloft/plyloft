import { useEffect, useRef, useState, type ReactNode } from "react";
import { centreRenderError } from "../lib/uxError";
import { nextFrameOrTimer } from "../lib/nextFrame";
import { wallOn } from "../lib/settingsShape";
import { GUARDED_SHEETS } from "../store/guardedSheets";
import { useSettings } from "../store/settingsStore";
import { dismissToast, useToasts } from "../store/toastStore";
import { useWorkspaces } from "../store/workspaceStore";
import { CentreErrorBoundary } from "./CentreErrorBoundary";
import { CBtn, ErrorBlock, Sheet } from "./ux";
import { WallButton, WallSheet } from "./wall";

/**
 * 1.193.0: what App draws over the page (Settings, ⌘K, each sheet) fails on
 * its own, as a page does: without this an error there took the whole window
 * with it, and its terminals. A sheet says so in its place and is put away
 * with Close; opened again, it is drawn again.
 *
 * `view` names it, and what closes it (`GUARDED_SHEETS`); `onClose` for one
 * that isn't in a store. Without `view` it draws
 * no sheet of its own (a tour's mark, a watcher): it is only left out, until
 * another project is opened.
 */
export function SheetGuard({ view, onClose, children }: { view?: keyof typeof GUARDED_SHEETS; onClose?: () => void; children: ReactNode }) {
  const project = useWorkspaces((s) => s.activeId);
  const inner = view === undefined ? children : (
    <CentreErrorBoundary view={view} resetKey={project} onAction={onClose ?? GUARDED_SHEETS[view]} instead={(error, close) => <Broken view={view} error={error} onClose={close} />}>
      {children}
    </CentreErrorBoundary>
  );
  // The sheet that says it can fail too.
  return <CentreErrorBoundary view={view ?? "Something over the page"} resetKey={project} instead={() => null}>{inner}</CentreErrorBoundary>;
}

/** A message that can't be drawn is put away, and the next one is shown. */
export function ToastGuard({ children }: { children: ReactNode }) {
  const id = useToasts((s) => s.toasts[0]?.id ?? null);
  return <CentreErrorBoundary view="A message" resetKey={id} instead={() => id && <PutAway key={id} id={id} />}>{children}</CentreErrorBoundary>;
}

function PutAway({ id }: { id: string }) {
  useEffect(() => dismissToast(id), [id]);
  return null;
}

function Broken({ view, error, onClose }: { view: string; error: Error; onClose: () => void }) {
  const wall = useSettings((s) => wallOn(s.settings));
  const close = useRef<HTMLButtonElement>(null);
  // What failed gives the keyboard back to where it was a frame later: only
  // then does this sheet take it, and gives it back there too.
  const [ready, setReady] = useState(false);
  useEffect(() => nextFrameOrTimer(() => setReady(true)), []);
  if (!ready) return null;
  const Box = wall ? WallSheet : Sheet;
  return (
    <Box
      title={view}
      size="confirm"
      onClose={onClose}
      initialFocusRef={close}
      actions={wall ? <WallButton ref={close} look="main" onClick={onClose}>Close</WallButton> : <CBtn ref={close} tone="strong" onClick={onClose}>Close</CBtn>}
    >
      <ErrorBlock density="dense" error={centreRenderError(view, error.message, error.stack ?? null, view.endsWith(" question") ? "question" : "sheet")} />
    </Box>
  );
}
