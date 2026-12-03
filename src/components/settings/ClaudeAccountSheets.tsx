import { useEffect, useState } from "react";
import { CBtn, Group, Row, Sheet, StatusLine } from "../ux";
import type { ClaudeAccountRow } from "../../ipc";
import {
  aiAccountUseMain,
  safetyCopiesList,
  safetyCopyPutBack,
  type SafetyCopy,
} from "../../lib/claudeAccountsIpc";
import { pushToast } from "../../store/toastStore";
import {
  MENU,
  NO_COPIES,
  PUT_BACK_BODY,
  PUT_BACK_BUTTON,
  PUT_BACK_CONFIRM,
  SAFETY_TITLE,
  copyDate,
  copyLine,
  copyProject,
  putBackDone,
  putBackTitle,
  refusal,
  safetyIntro,
  useMainBody,
  useMainLabel,
  useMainTitle,
  useOwnBody,
  useOwnTitle,
} from "../../lib/claudeAccounts";

// 1.180.0 (E4): the sheets Settings › AI and models › Claude accounts opens
// for the primary and its secondaries (`ClaudeAccountsSection.tsx`): the
// switch to the primary's skills and settings and back (S30, S31), and the
// primary's Safety copies with their Put back (S39–S43, S47, S48). Each has
// one filled button; they are kept apart from the section so that stays
// true of every component (`onePrimary.test.ts`).

/** S30 or S31: a secondary uses the primary's skills and settings, or its
 *  own again. Rust's refusal (S33 while sessions run, S32, S46) stays in the
 *  sheet. */
export function UseMainSheet({
  row,
  on,
  main,
  onClose,
  onDone,
}: {
  row: ClaudeAccountRow & { id: string };
  on: boolean;
  main: string;
  onClose: () => void;
  onDone: (rows: ClaudeAccountRow[]) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await aiAccountUseMain(row.id, on));
    } catch (e) {
      setError(refusal(e));
      setBusy(false);
    }
  }

  return (
    <Sheet
      size="confirm"
      asIs
      title={on ? useMainTitle(row.name, main) : useOwnTitle(row.name)}
      lede={on ? useMainBody(row.name, main) : useOwnBody(row.name, main)}
      onClose={onClose}
      canDismiss={!busy}
      actions={
        <>
          <CBtn tone="quiet" onClick={onClose} disabled={busy}>
            Cancel
          </CBtn>
          <CBtn tone="accent" onClick={() => void go()} disabled={busy}>
            {on ? useMainLabel(main) : MENU.useOwn}
          </CBtn>
        </>
      }
    >
      {error && <StatusLine state="aborted">{<>{error}</>}</StatusLine>}
    </Sheet>
  );
}

/** S39: the primary's safety copies, newest first, each with Put back…. */
export function SafetyCopiesSheet({
  rows,
  main,
  onClose,
}: {
  rows: ClaudeAccountRow[] | null;
  main: string;
  onClose: () => void;
}) {
  const [copies, setCopies] = useState<SafetyCopy[] | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [readAgain, setReadAgain] = useState(0);
  const [asking, setAsking] = useState<SafetyCopy | null>(null);

  useEffect(() => {
    let live = true;
    safetyCopiesList()
      .then((list) => {
        if (!live) return;
        setReadError(null);
        setCopies(Array.isArray(list) ? list : []);
      })
      .catch((e) => {
        if (live) setReadError(refusal(e));
      });
    return () => {
      live = false;
    };
  }, [readAgain]);

  if (asking) {
    return (
      <PutBackSheet
        copy={asking}
        main={main}
        onCancel={() => setAsking(null)}
        onDone={() => {
          setAsking(null);
          setReadAgain((n) => n + 1);
        }}
      />
    );
  }

  return (
    <Sheet
      asIs
      title={SAFETY_TITLE}
      lede={safetyIntro(main)}
      onClose={onClose}
      canDismiss
      actions={<CBtn onClick={onClose}>Close</CBtn>}
    >
      {copies === null && readError === null && <StatusLine state="running">Looking…</StatusLine>}
      {readError !== null && <StatusLine state="aborted">{<>{readError}</>}</StatusLine>}
      {copies !== null && copies.length === 0 && <p className="ux-section-note">{NO_COPIES}</p>}
      {copies !== null && copies.length > 0 && (
        <Group label={SAFETY_TITLE}>
          {copies.map((copy) => {
            const copyRowLabel = copyLine(copy, rows);
            return (
              <Row
                key={copy.stamp}
                kind="item"
                label={copyRowLabel}
                action={<CBtn onClick={() => setAsking(copy)}>{PUT_BACK_BUTTON}</CBtn>}
              />
            );
          })}
        </Group>
      )}
    </Sheet>
  );
}

/** S42: put one copy back. What is there now is kept as a new copy first;
 *  S48 says it worked, Rust's words (S47, S33) say why not. */
function PutBackSheet({
  copy,
  main,
  onCancel,
  onDone,
}: {
  copy: SafetyCopy;
  main: string;
  onCancel: () => void;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const project = copyProject(copy);
  const date = copyDate(copy.madeAt);

  async function put() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await safetyCopyPutBack(copy.stamp);
      pushToast({ kind: "info", ...putBackDone(project, main, date) });
      onDone();
    } catch (e) {
      setError(refusal(e));
      setBusy(false);
    }
  }

  return (
    <Sheet
      size="confirm"
      asIs
      title={putBackTitle(project, main, date)}
      lede={PUT_BACK_BODY}
      onClose={onCancel}
      canDismiss={!busy}
      actions={
        <>
          <CBtn tone="quiet" onClick={onCancel} disabled={busy}>
            Cancel
          </CBtn>
          <CBtn tone="accent" onClick={() => void put()} disabled={busy}>
            {PUT_BACK_CONFIRM}
          </CBtn>
        </>
      }
    >
      {error && <StatusLine state="aborted">{<>{error}</>}</StatusLine>}
    </Sheet>
  );
}
