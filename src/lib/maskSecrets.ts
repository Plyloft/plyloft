/**
 * 1.186.0 (Inbox): what looks like a secret in a command is shown as "•••"
 * on the Inbox's row. The rest of the command stays; the session's own
 * terminal shows it whole. A guess by shape: it can hide a harmless value,
 * and a secret of no known shape stays readable. Pure.
 *
 * A line break in the text is a row of the screen: a value that reaches the
 * end of its row may go on in the next one, so that row's first word goes
 * with it.
 */
const MASK = "•••";

const RUN = String.raw`[^\s"'&;|]+(?:\n[^\s"'&;|]+)*`;
/** A value: quoted (also with the quotes escaped, or never closed) or not. */
const VALUE = String.raw`(?:\\+"[\s\S]*?(?:\\+"|$)|"[^"]*(?:"|$)|'[^']*(?:'|$)|${RUN})`;
const NAME = String.raw`[\w-]*(?:token|secret|passw(?:or)?d|passphrase|api[-_]?key|access[-_]?key|private[-_]?key|credentials?)[\w-]*`;

const RULES: readonly [RegExp, string][] = [
  // Authorization: Bearer x, Authorization: x, Cookie: a=b; c=d
  [/(\bauthorization\\*["']?\s*[:=]\s*\\*["']?)((?:(?:bearer|basic|token|digest)\s+)?)[^\s"'\\]+(?:\n[^\s"'\\]+)*/giu, `$1$2${MASK}`],
  [/(\bcookie\s*:\s*)[^"'\n]+/giu, `$1${MASK}`],
  [/(\bbearer\s+)[\w.~+/=-]{8,}(?:\n[\w.~+/=-]+)*/giu, `$1${MASK}`],
  // --password x, sshpass -p x, -u name:x, https://name:x@host
  [new RegExp(String.raw`(\s--?${NAME}\s+)(?!-)${VALUE}`, "giu"), `$1${MASK}`],
  [new RegExp(String.raw`(\bsshpass\s+-p\s*)${VALUE}`, "giu"), `$1${MASK}`],
  [new RegExp(String.raw`(\s(?:-u|--user)[\s=]*["']?[^\s"':]+:)${RUN}`, "gu"), `$1${MASK}`],
  [/(:\/\/[^\s/@:]*:)[^\s/@]+(?=@)/gu, `$1${MASK}`],
  // TOKEN=x, "password": "x", X-Api-Key: x
  [new RegExp(String.raw`(${NAME}\\*["']?\s*[=:]\s*)${VALUE}`, "giu"), `$1${MASK}`],
  // Keys known by how they begin.
  [
    /\b(?:sk|rk|pk|whsec)[-_][\w-]{10,}(?:\n[\w-]+)*|\b(?:gh[pousr]_|github_pat_|glpat-|xox[a-z]-|npm_|hf_|shpat_|dop_v1_|sntrys_|AIza|ya29\.|SG\.|eyJ)[\w.+/=-]{8,}(?:\n[\w.+/=-]+)*|\b(?:AKIA|ASIA)[A-Z0-9]{12,}/gu,
    MASK,
  ],
];

/** Letters and digits that change kind all the time: a key, not a word. */
function random(run: string): boolean {
  if (run.length < 20 || !/\d/.test(run) || !/[a-z]/i.test(run)) return false;
  const kind = (c: string) => (/\d/.test(c) ? 1 : /[a-z]/.test(c) ? 2 : /[A-Z]/.test(c) ? 3 : 0);
  let turns = 0;
  for (let i = 1; i < run.length; i++) {
    const [a, b] = [kind(run[i - 1]), kind(run[i])];
    if (a !== 0 && b !== 0 && a !== b) turns++;
  }
  return turns / run.length >= 0.2;
}

export function maskSecrets(text: string): string {
  let out = text;
  for (const [rule, to] of RULES) out = out.replace(rule, to);
  return out.replace(/[\w+/=.-]{20,}(?:\n[\w+/=.-]+)*/g, (run) => {
    const whole = run.replace(/\n/g, "");
    if (random(whole)) return MASK;
    return run
      .split(/([/.\n])/)
      .map((part) => (random(part) ? MASK : part))
      .join("");
  });
}
