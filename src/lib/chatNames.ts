/** Card 3.6: the files a chat of the Wall names in its conversation. What a
 *  name is, in plain text; whether it is a file is asked of the disk
 *  (`store/chatFiles.ts`). Pure: `chatNames.test.ts`. */
import { findPaths } from "./terminalLinks.ts";

export interface FileWord {
  /** The first letter in the text, and one past the last. */
  start: number;
  end: number;
  path: string;
  line?: number;
  col?: number;
}

/** What reads as something else than it is. */
const HIDDEN = /[\p{Cf}\p{Cc}]/u;
/** `App.tsx:42`, `:42:5`, `:42-60`, `(42,5)`, `#L42`, `#L42-L60`. */
const WHOLE = /^(.+?)(?::(\d+)(?::(\d+))?(?:-\d+)?|\((\d+)(?:,\s?(\d+))?\)|#L(\d+)(?:-L?\d+)?)?$/;
const LONGEST = 1000;
/** A longer text isn't read: some take as long as their length squared. */
const MOST = 4000;
/** Before a name, a path that has no ending yet: its folder has a space in
 *  it, and what follows is only the rest of it. */
const PATH_GOES_ON = /[\\/][^\s\\/.]*\s$/;

/** Not even looked up: a network path, and one that goes up a folder. */
function refused(path: string): boolean {
  return path.length > LONGEST || HIDDEN.test(path) || /^[\\/]{2}/.test(path) || path.split(/[\\/]/).includes("..");
}

const number = (...found: (string | undefined)[]) => Number(found.find((n) => n) ?? 0);

/** What a text is: a sentence, a piece of code that can be one name (with
 *  spaces, or letters a sentence doesn't show), or one file's path. */
export type TextIs = "sentence" | "code" | "path";
/** The names in `text`, the likelier first where two overlap. `before` and
 *  `after`: the letters around it, drawn in another way. */
export function fileWords(text: string, is: TextIs, windows: boolean, before = "", after = ""): FileWord[] {
  if (text.length > MOST) return [];
  const out: FileWord[] = [];
  const add = (start: number, end: number, path: string, line: number, col: number) => {
    // `src/**App.tsx**` isn't the App.tsx of the folder itself.
    const cut = (start === 0 && /[\w./\\@~-]$/.test(before)) || (end === text.length && /^[\w/\\-]/.test(after));
    if (!cut && !refused(path)) out.push({ start, end, path, ...(line > 0 ? { line } : {}), ...(col > 0 ? { col } : {}) });
  };
  const name = text.trim();
  const m = is !== "sentence" && name.length <= LONGEST && /[./\\]/.test(name) ? WHOLE.exec(name) : null;
  const at = text.indexOf(name);
  if (m) add(at, at + name.length, m[1], number(m[2], m[4], m[6]), number(m[3], m[5]));
  if (is === "path") return out;
  for (const p of findPaths(text, windows)) {
    if (PATH_GOES_ON.test(text.slice(0, p.start))) continue;
    const range = p.line ? (/^-\d+(?![\w.])/.exec(text.slice(p.end))?.[0].length ?? 0) : 0;
    if (!(m && p.path === m[1])) add(p.start, p.end + range, p.path, p.line ?? 0, p.col ?? 0);
  }
  return out;
}

/** The ones that are files, none over another, in the text's order. */
export function apart(words: readonly FileWord[]): FileWord[] {
  const kept: FileWord[] = [];
  for (const w of words) if (!kept.some((k) => w.start < k.end && k.start < w.end)) kept.push(w);
  return kept.sort((a, b) => a.start - b.start);
}

export const openWords = (w: Pick<FileWord, "path" | "line">): string =>
  `Open ${w.path.split(/[\\/]/).filter(Boolean).pop() ?? w.path}${w.line ? `, line ${w.line}` : ""}`;
export const FILE_GONE = "That file isn’t there any more";
