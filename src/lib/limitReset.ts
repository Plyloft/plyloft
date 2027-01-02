/** When a usage limit is over, from the words Claude gave ("3pm", "Oct 21, 1pm
 *  (Europe/Rome)", "Mon 9am") and when they were first seen here. Null: they
 *  can't be told, also for another time zone: never a guess. They stay on the
 *  screen after it is over, and "first seen" is new after a reload: an hour
 *  with no day is less than six hours away, before or after. One further away
 *  can be either, and isn't told. */
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const NEAR_MS = 6 * 3_600_000;
const SAID = /^(?:([a-z]{3})[a-z]*\.?(?: (\d{1,2}))?(?:,| at)? )?(\d{1,2})(?::([0-5]\d))?\s*(am|pm)(?: \(([^)]+)\))?\.?$/i;

export function limitResetAt(words: string | null | undefined, seenAt: number): number | null {
  const said = SAID.exec(words?.trim().replace(/\s+/g, " ") ?? "");
  if (!said) return null;
  const [, name, date, h, minutes, half, zone] = said;
  if (zone && zone !== Intl.DateTimeFormat().resolvedOptions().timeZone) return null;
  const hour = Number(h);
  if (hour < 1 || hour > 12) return null;
  const seen = new Date(seenAt);
  const at = (year: number, month: number, day: number) =>
    new Date(year, month, day, (hour % 12) + (half.toLowerCase() === "pm" ? 12 : 0), Number(minutes ?? 0));
  const today = (more: number) => at(seen.getFullYear(), seen.getMonth(), seen.getDate() + more).getTime();
  if (!name) return [today(1), today(0), today(-1)].find((t) => t - seenAt <= NEAR_MS && seenAt - t < NEAR_MS) ?? null;
  if (date) {
    const month = MONTHS.indexOf(name.toLowerCase());
    const then = at(seen.getFullYear() + Number(month === 0 && seen.getMonth() === 11), month, Number(date));
    return month >= 0 && then.getMonth() === month && then.getDate() === Number(date) ? then.getTime() : null;
  }
  const day = DAYS.indexOf(name.toLowerCase());
  if (day < 0) return null;
  const ahead = (day - seen.getDay() + 7) % 7;
  // Its hour passed today: over, or a week away.
  return today(ahead) > seenAt ? today(ahead) : null;
}
