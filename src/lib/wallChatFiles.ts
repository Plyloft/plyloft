// Card 3.4: the files of a message of a chat, as the chat shows them:
// by name, a picture as a picture, never the path they went with.
// Pure: `wallChatFiles.test.ts`.
import { pasteClean, plainForKeys } from "./builderInject.ts";
import { shellQuote } from "./shellQuote.ts";
import { messageOf, type BoxFile } from "./wallBoxWords.ts";

/** `path` null: the AI has the picture, and where it was isn't known. */
export type SaidFile = { path: string | null; name: string; picture: boolean };

const QUOTED = "'(?:[^']|'\\\\'')*'";
const ONLY_QUOTED = new RegExp(`^${QUOTED}(?: ${QUOTED})*$`);
const EACH = new RegExp(QUOTED, "g");
const INSIDE = new RegExp(`(^|\\s)(${QUOTED})(?=$|[\\s.,;:!?)])`, "g");
const FULL = /^(?:\/|[A-Za-z]:[\\/]|\\\\)/;
/** What Claude and Codex make a picture of. */
const PICTURE = /\.(?:png|jpe?g|gif|webp)$/i;
/** Plyloft's own copy of a dropped file. */
const KEPT_COPY = /[\\/]dropped[\\/](?:open-)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}[-\\/]([^\\/]+)$/i;
/** Codex's own copy of a picture: the name it had is nowhere in it. */
const CODEX_COPY = /[\\/]codex-clipboard-[^\\/]+$/;
/** The longest text Codex looks at as a picture's path. */
const CODEX_PATH_MAX = 1000;

const unquoted = (s: string) => s.slice(1, -1).replace(/'\\''/g, "'");

/** The name the person knows it by: a kept copy's has an id before it. */
export const fileNameOf = (path: string): string => CODEX_COPY.test(path) ? "Picture" : KEPT_COPY.exec(path)?.[1] ?? path.split(/[\\/]/).filter(Boolean).pop() ?? path;
/** What its name says when pointed at: where it is, unless that is only a copy. */
export const fileTitle = (path: string): string => (KEPT_COPY.test(path) || CODEX_COPY.test(path) ? fileNameOf(path) : path);
export const isPicture = (path: string): boolean => PICTURE.test(path);

/** A message as Codex takes it: a picture only from a path that is all of one
 *  paste (`paste_input.rs`, 0.180.0), any other file as a path among the words.
 *  On Windows a paste reaches it as keys: a path those change stays a word. */
export function codexMessage(words: string, files: readonly BoxFile[], windows: boolean): { pictures: string[]; text: string } {
  const pasted = (path: string) => (windows ? path : shellQuote(path));
  const alone = (path: string) => {
    const as = pasted(path);
    return isPicture(path) && as.length <= CODEX_PATH_MAX && pasteClean(as) === as && !as.includes("\n") && (!windows || plainForKeys(as) === as);
  };
  return { pictures: files.filter((f) => alone(f.path)).map((f) => pasted(f.path)), text: messageOf(words, files.filter((f) => !alone(f.path))) };
}

/** A text without the paths Claude made pictures of, or null when one of them
 *  isn't in it: then they are another message's. */
export function withoutPaths(text: string, paths: readonly string[]): string | null {
  // An accent is one sign or two: the same name either way.
  let rest = text.normalize("NFC");
  for (const path of paths.map((p) => p.normalize("NFC"))) {
    // As the box writes it, as a terminal takes a dragged one, or as it is.
    const as = [shellQuote(path), `"${path}"`, path.replace(/ /g, "\\ "), path].find((x) => rest.includes(x));
    if (!as) return null;
    rest = rest.replace(as, () => "");
  }
  return rest;
}
export const withoutMarks = (text: string): string => text.replace(/\[Image #\d+\]/g, "");

/** What was said, and the files that went with it. `from`: where the pictures
 *  Claude shows as "[Image #1]" were, in their order; `count`: how many it has. */
export function saidFiles(text: string, from: readonly string[], count: number): { words: string; files: SaidFile[] } {
  const files: SaidFile[] = [];
  const add = (path: string) => {
    if (!files.some((f) => f.path === path)) files.push({ path, name: fileNameOf(path), picture: isPicture(path) });
  };
  for (const path of from) add(path);
  for (let n = from.length; n < count; n += 1) files.push({ path: null, name: "", picture: true });
  const plain = count > 0 ? text.replace(/\[Image #\d+\] ?/g, "").trim() : text;
  const at = plain.lastIndexOf("\n") + 1;
  const last = plain.slice(at).trim();
  const paths = ONLY_QUOTED.test(last) ? (last.match(EACH) ?? []).map(unquoted) : [];
  const alone = paths.length > 0 && paths.every((p) => FULL.test(p));
  if (alone) paths.forEach(add);
  // One dropped in the terminal stands among the words. Any other path there is
  // the person's own words, and stays.
  const words = (alone ? plain.slice(0, at).trimEnd() : plain).replace(INSIDE, (all, before: string, quoted: string) => {
    const path = unquoted(quoted);
    if (!KEPT_COPY.test(path)) return all;
    add(path);
    return `${before}${fileNameOf(path)}`;
  });
  return { words, files };
}

/** One more file is there once. */
export const withFiles = (files: readonly BoxFile[], more: readonly BoxFile[]): BoxFile[] => [...files, ...more.filter((m, n) => !files.some((f) => f.path === m.path) && more.findIndex((x) => x.path === m.path) === n)];

export const pictureGone = (name: string): string => `${name} isn’t there any more`;
export const pictureUnread = (name: string): string => `${name || "A picture"} can’t be shown here`;
export const pictureComing = (name: string): string => `Opening ${name}…`;
