/** What a tile of the Wall can take the answer to. Pure: `wallQuestion.test.ts`. */
import type { AskedNow } from "./inboxQuestionsIpc.ts";
import { maskSecrets } from "./maskSecrets.ts";

/** Letters in one line of the narrowest tile, and the lines a question and its
 *  options may take: with more, a small window would show only a part. */
const LINE = 36;
const LINES = 18;

/** As wide as it is drawn: a Chinese or Japanese letter takes two places. */
const width = (text: string) => [...text].reduce((sum, c) => sum + (c.codePointAt(0)! >= 0x1100 ? 2 : 1), 0);
const lines = (text: string) => (text ? text.split("\n").reduce((sum, row) => sum + Math.max(1, Math.ceil(width(row) / LINE)), 0) : 0);

/** One question with one choice to make, all of it in view at once. Any other
 *  is answered in the chat. `written`: the person's own words for it so far,
 *  which a tile has no field for. */
export function answeredOnTile({ questions }: Pick<AskedNow, "questions">, written?: string | null): boolean {
  const [q] = questions;
  if (questions.length !== 1 || q.multiSelect || written?.trim()) return false;
  const all = [q.question, ...q.options.flatMap((o) => [o.label, o.description])];
  return all.reduce((sum, text) => sum + lines(maskSecrets(text)), 0) <= LINES;
}
