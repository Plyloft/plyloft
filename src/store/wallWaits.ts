import { create } from "zustand";
import type { WallSaid } from "../lib/wallWaits";

/** What every tile of every project's Wall says, kept by `WallWatch` while the
 *  Wall is on, whatever page is open. Null: off, or not worked out yet. In
 *  memory, never in the log. */
export const useWallWaits = create<{
  all: readonly WallSaid[] | null;
  /** A project's cards or copies aren't known: what waits there is only what
   *  the Inbox says. */
  unread: boolean;
}>(() => ({ all: null, unread: false }));
