/** What the messages page of a project's Map had when it was last there: its
 *  tab, and the message half written in it. The page goes with the Map, and
 *  the person comes back to it. In memory only: never on disk, never sent by
 *  itself. */
export interface ConnectDraft { from: string; to: string[]; ask: boolean; text: string; revision: string }
type View = "links" | "messages" | "team";

const views = new Map<string, View>();
const drafts = new Map<string, ConnectDraft>();

export const keptView = (ws: string): View | undefined => views.get(ws);
export const keepView = (ws: string, view: View): void => void views.set(ws, view);
export const keptDraft = (ws: string): ConnectDraft | undefined => drafts.get(ws);
export const keepDraft = (ws: string, draft: ConnectDraft): void => void drafts.set(ws, draft);
export const dropDraft = (ws: string): void => void drafts.delete(ws);
/** Connect was turned off here: its links and messages are cleared. */
export const forgetConnectPage = (ws: string): void => {
  views.delete(ws);
  drafts.delete(ws);
};
