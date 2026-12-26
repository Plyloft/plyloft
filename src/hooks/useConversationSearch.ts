import { useCallback, useEffect, useRef, useState } from "react";
import type { HistoryScope } from "../ipc";
import {
  conversationSearchCancel,
  conversationSearchStart,
  onConversationHit,
  onConversationSearchDone,
  type ConversationSearchDone,
} from "../lib/conversationSearch";
import { foundChat, type FoundChat } from "../lib/foundChat";

export interface ConversationResults {
  hits: FoundChat[];
  state: "idle" | "running" | "done" | "failed";
  done: ConversationSearchDone | null;
}

const NOTHING: ConversationResults = { hits: [], state: "idle", done: null };

/** A higher number for every search, also across openings; from the clock, so
 *  one after the window is loaded again is still the newest. */
let lastSearch = 0;

/**
 * 1.188.0: the past chats a search finds, as they come, for as long as the
 * search is open: what was found goes with the component, and nothing else
 * keeps it (no store, no file, no log line).
 */
export function useConversationSearch(): ConversationResults & {
  start: (query: string, scope: HistoryScope) => void;
  stop: () => void;
} {
  const [results, setResults] = useState<ConversationResults>(NOTHING);
  /** The search whose results are shown (0: none) and its words. */
  const current = useRef({ id: 0, query: "" });
  /** The last one this component started. */
  const started = useRef(0);

  useEffect(() => {
    let live = true;
    const off: (() => void)[] = [];
    const keep = (un: () => void) => (live ? off.push(un) : un());
    onConversationHit((hit) => {
      if (hit.searchId !== current.current.id) return;
      const found = foundChat(hit, current.current.query);
      setResults((r) => ({ ...r, hits: [...r.hits, found] }));
    })
      .then(keep)
      .catch(() => {});
    onConversationSearchDone((done) => {
      if (done.searchId !== current.current.id) return;
      setResults((r) => ({ ...r, state: "done", done }));
    })
      .then(keep)
      .catch(() => {});
    return () => {
      live = false;
      current.current = { id: 0, query: "" };
      off.forEach((un) => un());
      if (started.current) conversationSearchCancel(started.current).catch(() => {});
    };
  }, []);

  const start = useCallback((query: string, scope: HistoryScope) => {
    const id = (lastSearch = Math.max(lastSearch + 1, Date.now()));
    current.current = { id, query };
    started.current = id;
    setResults({ hits: [], state: "running", done: null });
    conversationSearchStart(id, query, scope).catch(() => {
      if (current.current.id === id) setResults({ hits: [], state: "failed", done: null });
    });
  }, []);

  const stop = useCallback(() => {
    current.current = { id: 0, query: "" };
    setResults(NOTHING);
    if (started.current) conversationSearchCancel(started.current).catch(() => {});
  }, []);

  return { ...results, start, stop };
}
