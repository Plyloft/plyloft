import { useEffect } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { create } from "zustand";
import type { ClaudeAccountRow } from "../ipc";
import { aiAccountsList, continueOnMarkExplained } from "../lib/claudeAccountsIpc";

/**
 * 1.179.0 (C2): the window's copy of the Claude accounts (`ai_accounts_list`,
 * Main first), for the surfaces that name the account a session runs on
 * (`lib/claudeAccountNames.ts`). Read once when the first of them is drawn;
 * Settings › AI and models › Claude accounts puts its own rows here after
 * every change it makes, so a name shows up, changes or goes with it. Until
 * the list is read (or when it can't be), nothing is named: as with Main alone.
 * 1.180.0 (E4): a change of the accounts made anywhere else (the launch
 * pass, another window) is followed too: `settings://changed` reads the list
 * again, only when the payload's `aiAccounts` changed.
 */
interface ClaudeAccountsState {
  rows: ClaudeAccountRow[] | null;
  /** The read was started (kept in the store so a test's reset clears it). */
  asked: boolean;
  /** Read the list (again). */
  load: () => Promise<void>;
  /** The rows Settings just read or got back from a change. */
  setRows: (rows: ClaudeAccountRow[]) => void;
  /** Counts the changes of the accounts heard from `settings://changed`, so
   *  Settings › Claude accounts reads its own rows again. */
  changes: number;
  /** 1.180.1: the secondaries whose Continue on first-time sheet was
   *  confirmed since launch, so the next press skips it even before the
   *  rows read the saved flag (or when its save failed). */
  explainedHere: string[];
}

export const useClaudeAccounts = create<ClaudeAccountsState>((set) => ({
  rows: null,
  asked: false,
  load: async () => {
    set({ asked: true });
    try {
      const list = await aiAccountsList();
      if (Array.isArray(list)) set({ rows: list });
    } catch {
      // Nothing named until a later read: never a guess.
    }
  },
  setRows: (rows) => set({ rows }),
  changes: 0,
  explainedHere: [],
}));

let listening: Promise<UnlistenFn> | null = null;
let followers = 0;
/** The payload's `aiAccounts` last heard, so other settings writes read nothing. */
let lastAccounts: string | null = null;

function heard(payload: unknown) {
  const accounts = JSON.stringify((payload as { aiAccounts?: unknown } | null)?.aiAccounts ?? null);
  if (accounts === lastAccounts) return;
  lastAccounts = accounts;
  useClaudeAccounts.setState((s) => ({ changes: s.changes + 1 }));
  const s = useClaudeAccounts.getState();
  if (s.asked) void s.load();
}

/** Follow `settings://changed` while a surface that shows the accounts is
 *  drawn; gives back the function that stops following. */
export function followAccountChanges(): () => void {
  followers += 1;
  if (!listening) listening = listen("settings://changed", (e) => heard(e.payload));
  return () => {
    followers -= 1;
    if (followers > 0 || !listening) return;
    const stop = listening;
    listening = null;
    lastAccounts = null;
    void stop.then((off) => off());
  };
}

/** The accounts, read the first time a surface asks. */
export function useClaudeAccountRows(): ClaudeAccountRow[] | null {
  const rows = useClaudeAccounts((s) => s.rows);
  useEffect(() => {
    const s = useClaudeAccounts.getState();
    if (!s.asked) void s.load();
    return followAccountChanges();
  }, []);
  return rows;
}

/** 1.180.1: the person confirmed Continue on's first-time sheet for these
 *  secondaries: kept for this run (`explainedHere`) and saved
 *  (`continue_on_mark_explained`), the rows it gives back kept. Never awaited
 *  by the move, and a failure only logs: the sheet then shows once more after
 *  the next launch. */
export function markContinueOnExplained(ids: readonly string[]): void {
  if (ids.length === 0) return;
  useClaudeAccounts.setState((s) => ({ explainedHere: [...new Set([...s.explainedHere, ...ids])] }));
  void continueOnMarkExplained([...ids])
    .then((rows) => {
      if (Array.isArray(rows)) useClaudeAccounts.getState().setRows(rows);
    })
    .catch((e) => console.warn("continue on: the first-time sheet wasn't recorded", e));
}
