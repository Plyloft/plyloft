import { create } from "zustand";
import type { Item } from "../lib/connectIpc";

/** A task its chat closed with a word of its own. */
export const reported = (item: Item) =>
  item.kind === "task" && (item.status === "completed" || item.status === "blocked" || item.status === "declined");

/** When the chat said it. */
export const reportedAt = (item: Item) => item.progress?.[item.progress.length - 1]?.at ?? item.created;

// Which reports the person has opened. In memory only, like the reports.
interface Reports {
  seen: ReadonlySet<string>;
  see: (ids: string[]) => void;
}

export const useConnectReports = create<Reports>((set) => ({
  seen: new Set(),
  see: (ids) => set((s) => (ids.every((id) => s.seen.has(id)) ? s : { seen: new Set([...s.seen, ...ids]) })),
}));
