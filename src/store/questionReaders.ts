/**
 * 1.186.0 (Inbox): the question a session is asking, read again from its
 * screen each time a row is drawn (`lib/questionText.ts`).
 *
 * Holds functions, never the text: a session's terminal registers how to
 * read its screen while it is mounted, and a Builder no terminal shows is
 * read from the backend's last look at it (`builderScreenOf`). Nothing here
 * is saved, logged, sent or notified. Keys are the Inbox row's:
 * `tile:<tile id>`, `builder:<session key>`.
 */
import { plainQuestion, screenQuestion } from "../lib/questionText";
import { builderScreenOf, isBuilderObserved } from "./builderStore";

const readers = new Map<string, () => string | null>();

/** The newest reader of a key answers; returns how to take it away. */
export function registerQuestionReader(id: string, read: () => string | null): () => void {
  readers.set(id, read);
  return () => {
    if (readers.get(id) === read) readers.delete(id);
  };
}

/** The question in view in this session now, or null when it can't be read
 *  surely. Only ask it of a session whose state is a question. */
export function questionTextOf(id: string): string | null {
  const read = readers.get(id);
  if (read) return safely(read);
  if (!id.startsWith("builder:")) return null;
  const key = id.slice("builder:".length);
  if (isBuilderObserved(key)) return null;
  const screen = builderScreenOf(key);
  if (!screen || screen.exited) return null;
  return safely(() => screenQuestion(screen.vendor, screen.rows ?? []));
}

function safely(read: () => string | null): string | null {
  try {
    const text = read();
    return text == null ? null : plainQuestion(text);
  } catch {
    return null; // a terminal being taken down: no text, never an error
  }
}
