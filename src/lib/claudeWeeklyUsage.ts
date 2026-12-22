/** A recent, local observation of Claude Code's own all-models weekly limit.
 *  No prompt, account address or terminal text survives the observation. */
export interface WeeklyUsage {
  remaining: number;
  observedAt: number;
  resetsAt: number;
}

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const DAY = 86_400_000;
const MAX_AGE = 15 * 60_000;

/** Claude prints the local civil time, sometimes without a date for today.
 *  Fail closed on a different zone or an impossible date, including DST gaps. */
function resetTime(line: string, now: number): number | null {
  const match = /^Resets (?:(\w{3}) (\d{1,2})(?:,| at)? )?(\d{1,2})(?::([0-5]\d))?\s*(am|pm) \(([^()]+)\)(?: · day [1-7] of 7)?$/i.exec(line);
  if (!match || match[6] !== Intl.DateTimeFormat().resolvedOptions().timeZone) return null;
  const date = new Date(now);
  const month = match[1] ? MONTHS.indexOf(match[1]) : date.getMonth();
  const day = match[2] ? Number(match[2]) : date.getDate();
  const hour = Number(match[3]);
  if (month < 0 || hour < 1 || hour > 12) return null;
  const hours = hour % 12 + (match[5].toLowerCase() === "pm" ? 12 : 0);
  const year = date.getFullYear() + Number(month === 0 && date.getMonth() === 11);
  const reset = new Date(year, month, day, hours, Number(match[4] ?? 0));
  const delta = reset.getTime() - now;
  if (reset.getMonth() !== month || reset.getDate() !== day || reset.getHours() !== hours ||
      delta <= 0 || delta > 7 * DAY + 3_600_000) return null;
  return reset.getTime();
}

export function validUntil(usage: WeeklyUsage): number {
  return Math.min(usage.observedAt + MAX_AGE, usage.resetsAt);
}

export function weeklyHint(usage: WeeklyUsage | undefined, now: number): string | undefined {
  if (!usage || now < usage.observedAt || now >= validUntil(usage)) return undefined;
  const when = new Date(usage.observedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return `${usage.remaining}% left this week · as of ${when}`;
}

/** A Claude startup hint can be drawn in a light, non-dim colour.
 * Only for classifying a subsequent verified /usage panel. Never evidence
 * that the composer can accept text. Look at the current input row only. */
export function usagePromptClear(
  draft: boolean | null,
  cells: readonly { ch: string }[] | null,
): boolean {
  if (draft === false) return true;
  if (draft !== true || !cells) return false;
  return /^❯\s+Try "[^"\[\]\r\n]+"$/u.test(cells.map(cell => cell.ch).join("").trim());
}

/** Only the dedicated /usage panel. Never search the transcript for a percent.
 *  In particular the five-hour, model-specific and paid overage rows are
 *  different quantities. A partial redraw is not a reading. */
export function readWeeklyUsage(rows: readonly string[], now: number): WeeklyUsage | null {
  const panel = rows.map((row) => row.trim().replace(/\s+/g, " ")).filter(Boolean);
  const last = panel[panel.length - 1] ?? "";
  const scrollable = panel.indexOf("Settings Status Config Usage Stats");
  const header = scrollable >= 0 ? scrollable :
    panel.findIndex((row) => /^(?:Settings: )?Status Config Usage\b/.test(row));
  // A scrollable panel can end with a down arrow instead of a key hint.
  if (!/^Esc to (cancel|close|exit)$/i.test(last) &&
      !(scrollable >= 0 && last.endsWith("↓"))) return null;
  const heading = "Current week (all models)";
  const week = panel.findIndex((line) => line.startsWith(heading));
  if (header < 0 || week <= header || panel.some((line, i) => i > week && line.startsWith(heading))) return null;

  const amount = panel[week + 1] ?? "";
  let used: string | undefined;
  let reset: string;
  // The current CLI may add a promotion to this heading. It changes
  // neither the meaning of the all-models row nor the arithmetic.
  const title = scrollable >= 0 && panel[week].startsWith(heading + " · Up to 2x")
    ? heading + " · Up to 2x" : heading;
  if (panel[week] === title) {
    used = /^[█▏▎▍▌▋▊▉░▒▓┃ ]*(\d{1,3}(?:\.\d+)?)% used$/.exec(amount)?.[1];
    reset = panel[week + 2] ?? "";
  } else {
    // In a narrow tile Claude wraps the zone and the pace bar onto
    // separate rows. Join only this block, never the next model or credits.
    if (scrollable < 0 || !panel[week].startsWith(title + " · Resets ")) return null;
    const block = panel.slice(week, week + 5).join(" ").slice(title.length + " · ".length);
    const compact = /^(Resets [^()]+ \([^()]+\)) [█▏▎▍▌▋▊▉░▒▓┃ ]+(\d{1,3}(?:\.\d+)?)% used · day [1-7] of 7(?: |$)/.exec(block);
    if (!compact) return null;
    [, reset, used] = compact;
  }
  if (!used || Number(used) > 100) return null;
  const resetsAt = resetTime(reset, now);
  return resetsAt ? { remaining: Math.floor(100 - Number(used)), observedAt: now, resetsAt } : null;
}

/** One watcher per mounted Claude terminal. Match only a literal command,
 *  retaining an offset, never the member's input. Require a recent submission
 *  and discard the observation if the tile's account changes while waiting. */
export function weeklyUsageWatcher() {
  const command = "/usage";
  let matched = 0;
  let request: { account: string; at: number } | null = null;
  // A slash command can also run over a busy turn. Only a command that
  // started at a proven idle prompt can clear a false working indication.
  let startedIdle = false;
  let openOn: string | undefined;
  const viewing = (rows: readonly string[], account: string | undefined, now: number) =>
    !!openOn && openOn === account && readWeeklyUsage(rows, now) !== null;
  return {
    watching: () => request !== null || openOn !== undefined,
    open: () => openOn !== undefined,
    viewing,
    input(data: string, account: string | undefined, now: number, idleAtStart?: () => boolean) {
      request = null;
      openOn = undefined;
      const text = data === "\x1b[200~/usage\x1b[201~" ? command : data;
      if (matched === 0) startedIdle = text.startsWith("/") && idleAtStart?.() === true;
      if (text === "\r" || text === "\n") {
        if (matched === command.length && account) request = { account, at: now };
        matched = 0;
      } else if (text === "\x1b" || text === "\x03") {
        matched = 0;
      } else if (text.endsWith("\r") || text.endsWith("\n")) {
        if (text.slice(0, -1) === command && matched === 0 && account) request = { account, at: now };
        matched = 0;
      } else {
        matched = matched >= 0 && command.startsWith(text, matched) ? matched + text.length : -1;
      }
    },
    observe(rows: readonly string[], account: string | undefined, now: number, busy = false) {
      if (busy) startedIdle = false;
      if (!request) {
        if (busy || !viewing(rows, account, now)) openOn = undefined;
        return null;
      }
      if (request.account !== account || now < request.at || now - request.at >= 20_000) {
        request = null;
        return null;
      }
      const usage = readWeeklyUsage(rows, now);
      if (usage) {
        if (startedIdle) openOn = account;
        request = null;
      }
      return usage;
    },
  };
}
