// 1.177.0 Compare: a tile-keyed twin of the Builder's `writePaste`
// (`builderStore.ts`, keyed by card). Text into a Claude or Codex tile's PTY:
// the bracketed paste, then — for Send — its Enter (Codex on Windows takes
// the Enter apart, `builderInject.submitsSeparately`); for Put it in its box,
// the paste alone. Pure over its deps, so node tests it:
//
//     node --experimental-strip-types src/lib/pasteIntoTile.test.ts
//
// `guard` runs synchronously right before the first write and refuses with
// its words: nothing is written unless every guard holds right then. There
// is no hold-and-retry. The text is never logged or kept here, and an error
// names the situation, never the content.
import {
  PASTE_END,
  PASTE_START,
  composerSafe,
  codexScreenHelp,
  pasteBodyBytes,
  pasteBytes,
  pasteClean,
  plainForKeys,
  writePasteThenSubmit,
} from "./builderInject.ts";
import { notReachedWords, reachedNotSentWords, type CompareVendor } from "./compareWords.ts";
import { boxShowsPartOfPaste, boxShowsWholePaste } from "./promptBoxState.ts";
import { HeldBack } from "./ptyDrawn.ts";
import type { TileScreenNow } from "./tileScreen.ts";

export interface PasteTileDeps {
  /** `refuse`: what to ask of the screen once it is up to date, right before
   *  the bytes go (`ptyDrawn.ts`). */
  write(bytes: Uint8Array, refuse: () => string | null): Promise<void>;
  /** The tile's screen now (`lib/tileScreen`), or null. */
  screen(): TileScreenNow | null;
  now(): number;
  sleep(ms: number): Promise<void>;
}

export interface PasteTileOptions {
  /** The target tile's vendor. */
  vendor: CompareVendor;
  windows: boolean;
  /** Send (paste, then Enter) or Put it in its box (the paste alone). */
  submit: boolean;
  /** Why the tile can't take text right now, or null. Read synchronously
   *  just before the first write. */
  guard(): string | null;
  /** Windows Codex Send: false before an Enter means the pass is no longer
   *  wanted (cancelled, off, the pair changed). The member's own typing in
   *  the tile since the paste is checked here as well. */
  stillWanted?(): boolean;
  /** Windows Codex Send: true ends the wait for its box at once (stopped,
   *  cancelled). Not whether the box shows the text: that is waited for. */
  ended?(): boolean;
  /** `PasteSubmitDeps.readMaxMs`. */
  readMaxMs?: number;
  /** With a first part of the text in the box, all of `readMaxMs` is waited,
   *  also while Codex draws nothing (`PasteSubmitDeps.pastePartShown`). */
  patient?: boolean;
  /** Codex, Send: the paths of pictures, each a paste of its own before the
   *  text, as it makes a picture of no other (`codexMessage`). */
  pictures?: readonly string[];
}

export type PasteTileResult =
  | { ok: true }
  /** A guard held it back: nothing was written. */
  | { ok: false; written: false; words: string }
  /** The first write failed: nothing reached the tile. */
  | { ok: false; written: false; words: string; failed: true }
  /** Something reached the tile's box and the rest failed. `part`: pictures of
   *  it, and never its words: an Enter there would send only those. */
  | { ok: false; written: true; words: string; part?: true };

const encoder = new TextEncoder();
/** Codex copies a picture before it shows it. */
const PICTURE_MAX_MS = 15_000;
const PICTURE_LOOK_MS = 150;
/** Keys of a paste are over, and an Enter isn't one of them. */
const PICTURE_REST_MS = 500;

/** In one write, so that nothing comes between them. */
function withPictures(pictures: readonly string[], text: string): Uint8Array {
  const pastes = [...pictures, ...(text ? [` ${text}`] : [])];
  return encoder.encode(`${pastes.map((p) => PASTE_START + p + PASTE_END).join("")}\r`);
}

/** Write the text, cleaned (`pasteClean`), into the tile's PTY. */
export async function pasteIntoTile(
  raw: string,
  options: PasteTileOptions,
  deps: PasteTileDeps,
): Promise<PasteTileResult> {
  const text = pasteClean(raw);
  const pictures = options.pictures ?? [];
  // What Codex's box shows of them, before the text.
  let before = "";
  // Codex puts a space after a picture, and none after a path.
  const gap = () => (before && !before.endsWith("] ") ? " " : "");
  const refused = options.guard();
  if (refused) return { ok: false, written: false, words: refused };
  let wrote = false;
  let part = false;
  let pasteStart = 0;
  let odd = 0;
  // No Enter if the member typed into the tile since the paste began: it would
  // submit their keys with ours (ConPTY interleaves them). 1.184.2: nor when a
  // question came since: that Enter would answer it.
  const whole = (s: TileScreenNow | null) => boxShowsWholePaste((s?.blockTail ?? "").split("\n"), before + gap() + composerSafe(plainForKeys(text)));
  const enterWanted = () => {
    const s = deps.screen();
    // A box of more than 20 rows reads as none, and `holds` sees its end only:
    // all of the text there, and no more, is the proof of it as well.
    if (!s || s.decision || (s.boxDrawn === false && s.holds(before + plainForKeys(text)) !== true && !whole(s))) return false;
    return s.lastInputAt <= pasteStart && (options.stillWanted?.() ?? true);
  };
  const write = async (bytes: Uint8Array) => {
    // The first bytes need a free box, the Enter one that holds them.
    await deps.write(bytes, wrote ? () => (enterWanted() ? null : reachedNotSentWords(options.vendor)) : options.guard);
    wrote = true;
  };
  const interrupted = () => {
    if (options.ended?.()) return true;
    const s = deps.screen();
    if (s && s.lastInputAt > pasteStart) return true;
    // One look may be at a frame half drawn.
    odd = !s || s.decision === true ? odd + 1 : 0;
    return odd > 1;
  };
  const pictureTaken = async (path: string, mark: string) => {
    const apart = gap();
    await write(pasteBodyBytes(apart + path));
    part = true;
    odd = 0;
    for (const since = deps.now(); deps.now() - since < PICTURE_MAX_MS; ) {
      await deps.sleep(PICTURE_LOOK_MS);
      if (interrupted()) break;
      if (!enterWanted()) continue;
      const rows = (deps.screen()?.blockTail ?? "").split("\n");
      const shown = [mark, path].find((as) => boxShowsWholePaste(rows, before + as));
      if (!shown) continue;
      before += shown === mark ? `${mark} ` : apart + path;
      return shown === mark;
    }
    throw new Error("The picture isn't in the box.");
  };
  try {
    if (options.vendor === "codex" && options.windows) {
      // ConPTY replays a paste to Codex as keys: plain keys, and the Enter
      // once the paste settled (`writePasteThenSubmit`).
      if (!options.submit) {
        await write(pasteBodyBytes(text));
      } else {
        pasteStart = deps.now();
        let taken = 0;
        for (const path of pictures) taken += Number(await pictureTaken(path, `[Image #${taken + 1}]`));
        if (pictures.length > 0 && text === "") {
          await deps.sleep(PICTURE_REST_MS);
          part = false;
          await write(encoder.encode("\r"));
          return { ok: true };
        }
        odd = 0;
        await writePasteThenSubmit(gap() + text, {
          write: async (bytes) => {
            await write(bytes);
            part = false;
          },
          lastOutputAt: async () => deps.screen()?.lastOutputAt ?? null,
          composerHoldsPaste: () => deps.screen()?.holds(before + plainForKeys(text)) ?? null,
          overlayOpen: () => {
            const s = deps.screen();
            return s ? s.overlay : null;
          },
          pasteShown: () => whole(deps.screen()),
          pastePartShown: options.patient ? () => boxShowsPartOfPaste((deps.screen()?.blockTail ?? "").split("\n"), before + gap() + composerSafe(plainForKeys(text))) : undefined,
          readMaxMs: options.readMaxMs,
          interrupted,
          stillWanted: enterWanted,
          now: deps.now,
          sleep: deps.sleep,
        });
      }
    } else {
      await write(
        options.submit ? (pictures.length > 0 ? withPictures(pictures, text) : pasteBytes(text)) : encoder.encode(`${PASTE_START}${composerSafe(text)}${PASTE_END}`),
      );
    }
    return { ok: true };
  } catch (e) {
    if (!wrote && e instanceof HeldBack) return { ok: false, written: false, words: e.message };
    const message = e instanceof Error ? e.message : "";
    const help = codexScreenHelp(message, false);
    if (wrote) return { ok: false, written: true, words: help ?? reachedNotSentWords(options.vendor), ...(part ? { part } : {}) };
    return { ok: false, written: false, failed: true, words: help ?? notReachedWords(options.vendor) };
  }
}
