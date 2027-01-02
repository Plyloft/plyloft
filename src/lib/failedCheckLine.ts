/**
 * What failed in a card's checks, in one line: the first failing test's name,
 * or the first error of the compiler. Read from what the checks' last run left
 * on the card (`VerifyStepResult.reason`, the end of its output), nothing else.
 *
 * Only a form known for sure is read, and all else gives null: then "Checks
 * failed" stands alone. The file, the row and the error's code are left out,
 * and a line with what may be a secret, an address or a path outside the
 * project isn't shown at all, not even in part.
 *
 * Pure: `failedCheckLine.test.ts`. For the Wall's tile and the card's Checks.
 */
import type { KanbanCard } from "../ipc.ts";
import { failingSteps, plainTail } from "./checksFix.ts";
import { maskedText } from "./maskSecrets.ts";
import { holdsSecret } from "./wallSentence.ts";

type Read = { test: string } | { error: string };

/** The end of a name in jest's "group › name" and the like. */
const lastOf = (names: string, between: string) => names.slice(names.lastIndexOf(between) + between.length);
const words = (name: string) => name.replace(/_+/g, " ");
const ofCargo = (x: string): Read => ({ test: words(lastOf(`::${x}`, "::")) });

const FORMS: readonly [RegExp, (found: string, output: string) => Read][] = [
  // vitest " FAIL  file > group > name". A name can hold " > " too: its list
  // of the same run says where it begins, else it is said with its groups.
  [/^\s*FAIL {1,2}[^>]+\.[cm]?[jt]sx? > (.+)$/, (x, output) => ({ test: listed(x, output) ?? x })],
  // jest "  ● group › name"
  [/^\s*● (.+ › .+)$/u, (x) => ({ test: lastOf(x, " › ") })],
  // cargo "test group::name ... FAILED"
  [/^test ([\w:]+)(?: - should panic)? \.\.\. FAILED$/, ofCargo],
  // pytest "FAILED file::Class::test_name[values] - why"
  [/^(?:FAILED|ERROR) [^:]+\.py::([\w:]+)(?:\[.*)?(?: - .*)?$/, (x) => ({ test: words(lastOf(`::${x}`, "::").replace(/^test_(?=.)/, "")) })],
  // go "--- FAIL: TestName (0.00s)"
  [/^\s*--- FAIL: (Test\w*)(?:\/.*)? \([\d.]+s\)$/, (x) => ({ test: x })],
  // tsc "file(1,7): error TS2322: why", in colour "file:1:7 - error TS2322: why"
  [/^[^…].*(?:\(\d+,\d+\): |:\d+:\d+ - )error TS\d+: (.+)$/u, (x) => ({ error: x })],
  // rustc "error[E0308]: why"
  [/^error\[E\d+\]: (.+)$/, (x) => ({ error: x })],
];
/** Cargo names in the same way what passed: only under its "failures:". */
const UNDER_FAILURES = /^(?:---- ([\w:]+) stdout ----| {4}([\w:]+))$/;

/** vitest's "   × name 3ms", for a name whose end is the same. */
function listed(names: string, output: string): string | null {
  const all = [...output.matchAll(/^\s*× (.+) \d+m?s$/gmu)].map((m) => m[1]).filter((x) => names === x || names.endsWith(` > ${x}`));
  return all.sort((a, b) => b.length - a.length)[0] ?? null;
}

// ── What is never shown ────────────────────────────────────────────────

/** A path that isn't one of the project's own, a variable that holds one, a
 *  link, a server or an email address. */
const ELSEWHERE = new RegExp([
  String.raw`(?:^|[^\p{L}\p{N}_./\\])(?:[/\\]\S|~[\w/\\]|[a-z]:[/\\])|\.\.[/\\]|/(?:users|home|private|var|tmp|volumes)/`,
  String.raw`\$[\w{]|%\w+%`,
  String.raw`\b[a-z][a-z+.-]*://|\bwww\.|\S@\S|\blocalhost\b|[a-z][\w.-]*:\d{2,5}\b|\d+\.\d+\.\d+\.\d+`,
  String.raw`\w\.(?:com|net|org|io|dev|app|cloud|corp|internal|local|lan|it|eu|co)\b`,
].join("|"), "iu");
/** What `maskedText` and `holdsSecret` tell only in free text: a password's
 *  name grown together with another word, a key inside a name, letters and
 *  digits that are no word, a number of somebody's, a value in quotes. */
const PRIVATE = new RegExp([
  "passw(?:or)?d|passcode|passphrase|api_?key",
  String.raw`(?:^|[^a-z0-9])(?:sk|rk|pk|whsec|gh[pousr]|github_pat|glpat|xox[a-z]|npm|hf|shpat|dop|sntrys)[-_]\w{8,}|(?:AKIA|ASIA|AIza|eyJ)\w{8,}`,
  String.raw`(?=[a-z]*\d)(?=(?:[a-z]*\d){3})(?=(?:\d*[a-z]){3})[a-z\d]{6,}`,
  String.raw`(?:\d[ .-]?){7,}`,
  '["“”]',
].join("|"), "iu");
/** "TestHTTPTokenAbc1" in its words. */
const apart = (text: string) => text.replace(/_/g, " ").replace(/(?<=[\p{Ll}\p{N}])(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})|(?<=\p{L})(?=\p{N})/gu, " ");
const kept = (text: string) => ELSEWHERE.test(text) || PRIVATE.test(text) || [text, apart(text)].some((x) => holdsSecret(x) || holdsSecret(maskedText(x)));

const LONGEST = 90;
const cut = (text: string) => (text.length > LONGEST ? `${text.slice(0, LONGEST).trimEnd()}…` : text);

/** What failed, from the end of a check's output; null when it isn't sure. */
export function failureLine(output: string): string | null {
  const plain = plainTail(output, 200, 8_000);
  let failures = false;
  for (const whole of plain.split("\n")) {
    const row = whole.trimEnd();
    if (row === "failures:" || row === "successes:") failures = row === "failures:";
    if (row.length > 1_000) continue;
    const under = failures ? UNDER_FAILURES.exec(row) : null;
    if (under) return said(under[1] ?? under[2], ofCargo(under[1] ?? under[2]));
    for (const [form, read] of FORMS) {
      const found = form.exec(row)?.[1];
      if (found) return said(found, read(found, plain));
    }
  }
  return null;
}

/** The first one found decides: when it can't be shown, no other is. What it
 *  was found in is looked at too, whole: a group's name can tell what the
 *  test's own holds. */
function said(found: string, what: Read): string | null {
  const text = maskedText("test" in what ? what.test : what.error);
  if (!/\p{L}/u.test(text) || kept(found) || kept(text)) return null;
  if ("test" in what) return `“${cut(text)}” didn’t pass`;
  const why = text.replace(/`([^`]*)`/g, "“$1”").replace(/\.$/, "");
  return cut(why[0].toUpperCase() + why.slice(1));
}

/** What an AI wrote of a check is not a tool's own output. */
const BY_AN_AI = /^(?:slash:|claude-qa)/;

/** The line of a card whose checks failed, for under "Checks failed". */
export function failedCheckLine(card: Pick<KanbanCard, "verifyStatus" | "verifyHistory">): string | null {
  if (card.verifyStatus !== "failed") return null;
  const [first] = failingSteps(card, null);
  return first?.reason && !BY_AN_AI.test(first.kind) ? failureLine(first.reason) : null;
}
