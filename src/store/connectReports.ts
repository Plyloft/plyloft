import { create } from "zustand";
import type { Item, Peer } from "../lib/connectIpc";

/** A task its chat closed with a word of its own. */
export const reported = (item: Item) =>
  item.kind === "task" && (item.status === "completed" || item.status === "blocked" || item.status === "declined");

/** When the chat said it. */
export const reportedAt = (item: Item) => item.progress?.[item.progress.length - 1]?.at ?? item.created;

/** The one rule for what counts as a report to read, in the Inbox and in
 *  every count: not opened yet, and a chat of its two is still here. */
export const unreadReports = (items: Item[], peers: Pick<Peer, "id">[], seen: ReadonlySet<string>) =>
  items.filter((i) => reported(i) && !seen.has(i.id) && peers.some((p) => p.id === i.from || p.id === i.to[0]));

// Which reports the person has opened. In memory only, like the reports.
interface Reports {
  seen: ReadonlySet<string>;
  see: (ids: string[]) => void;
}

export const useConnectReports = create<Reports>((set) => ({
  seen: new Set(),
  see: (ids) => set((s) => (ids.every((id) => s.seen.has(id)) ? s : { seen: new Set([...s.seen, ...ids]) })),
}));
