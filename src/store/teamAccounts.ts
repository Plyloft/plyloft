import { useEffect, useMemo, useRef, useState } from "react";
import { accountIdOf } from "../lib/continueOn";
import { MAIN_ACCOUNT_ID } from "../lib/claudeAccountNames";
import { validUntil } from "../lib/claudeWeeklyUsage";
import { limitKey, type AccountLimit, type AccountLimits, type AccountRows } from "../lib/connectAccounts";
import { limitResetAt } from "../lib/limitReset";
import { reviewLimits } from "../lib/cardAccounts";
import { useBuilder } from "./builderStore";
import { useClaudeAccountRows, useClaudeAccounts, useWeeklyUsage } from "./claudeAccountsStore";
import { useKanban } from "./kanbanStore";
import { useTiles } from "./tileStore";
import { useUi } from "./uiStore";

/** Key, when it resets as it was said, when it was first seen. */
type Seen = [string, string | null, number];
const when = (at: number) => new Date(at).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });

/** The accounts a team can use and the limits seen on this computer: a chat
 *  or a Builder stopped by one, a card's last review, or a weekly reading of the last minutes. One that is over is left out.
 *  Whether each is signed in is read again when this opens, and when the
 *  person comes back from Settings. */
export function useTeamAccounts(on = true): { rows: AccountRows; limits: AccountLimits } {
  const rows = useClaudeAccountRows();
  const weekly = useWeeklyUsage();
  const settingsOpen = useUi((s) => s.settingsOverlayOpen);
  const read = useRef(false);
  useEffect(() => {
    if (!on || settingsOpen) return;
    // The first read of all is `useClaudeAccountRows`'.
    if (read.current || useClaudeAccounts.getState().rows) void useClaudeAccounts.getState().refresh();
    read.current = true;
  }, [on, settingsOpen]);
  const several = (rows?.length ?? 0) > 1;
  // In one string: the same limits draw nothing again. A terminal of which
  // it isn't known yet on which of several it runs says nothing.
  const tiles = useTiles((s) => JSON.stringify(Object.values(s.byWorkspace).flatMap((w) => w.tiles)
    .filter((t) => (t.kind === "claude" || t.kind === "codex") && t.question === "usageLimit" && (t.status === "running" || t.status === "pending") && !t.pendingClose)
    .filter((t) => t.kind === "codex" || !several || t.account !== undefined)
    .map((t): Seen => [limitKey(t.kind === "codex" ? "Codex" : "Claude", (t.kind === "claude" && accountIdOf(t.account)) || MAIN_ACCOUNT_ID), t.questionResetsAt ?? null, t.questionSeenAt ?? 0])));
  const builders = useBuilder((s) => JSON.stringify(Object.entries(s.sessionBlocks).filter(([, b]) => b.kind === "usageLimit")
    .map(([key, b]): Seen => [limitKey(b.vendor === "codex" ? "Codex" : "Claude", accountIdOf(b.account) ?? MAIN_ACCOUNT_ID), b.resetsAt, s.blockSeenAt[key] ?? 0])));
  const reviews = useKanban((s) => JSON.stringify(reviewLimits(Object.values(s.byWorkspace).flatMap((w) => w.cards.map((c) => c.builder?.review)))));
  const [now, setNow] = useState(() => Date.now());
  const limits = useMemo(() => {
    const at = Math.max(now, Date.now());
    const out = new Map<string, AccountLimit>();
    const add = (key: string, limit: AccountLimit) => {
      const was = out.get(key);
      if (!was || (limit.until ?? 0) > (was.until ?? 0)) out.set(key, limit);
    };
    for (const [id, u] of weekly) if (u.remaining <= 0 && at < validUntil(u)) add(limitKey("Claude", id), { resets: when(u.resetsAt), until: validUntil(u) });
    for (const [key, resets, seen] of [...JSON.parse(builders), ...JSON.parse(tiles)] as Seen[]) {
      const until = limitResetAt(resets, seen || at);
      if (until === null || until > at) add(key, { resets, until });
    }
    // No reset time is read there: it warns and stops nothing.
    for (const [id, until] of JSON.parse(reviews) as [string, number][]) if (until > at) add(limitKey("Claude", id), { resets: null, until: null });
    return out;
  }, [weekly, tiles, builders, reviews, now]);
  // Over while this is open, or while the computer slept.
  useEffect(() => {
    const ends = [...[...limits.values()].flatMap((l) => l.until ?? []), ...(JSON.parse(reviews) as [string, number][]).map(([, until]) => until).filter((until) => until > now)];
    if (!ends.length) return;
    const look = () => { if (Date.now() >= Math.min(...ends)) setNow(Date.now()); };
    const timer = setInterval(look, 30_000);
    window.addEventListener("focus", look);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", look);
    };
  }, [limits, reviews, now]);
  return { rows, limits };
}
