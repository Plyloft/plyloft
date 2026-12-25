// One `pty://data` listener for the whole window, handing each packet to the
// terminals it is for.
//
// A packet arrives as a plain array of numbers. Every mounted terminal used
// to listen on its own and turn every packet into bytes, its own or not: with
// N terminals printing, N conversions a packet, N² in all. Here a reader says
// which ids it wants, and a packet is turned into bytes once, only when a
// reader wants it; readers of the same PTY share those bytes (nobody writes
// into them).
//
// What a reader could count on when it had a listener of its own still holds:
//  - once `subscribe` has resolved, nothing printed later is missed (the
//    listener is registered in the backend by then), so a tile still listens
//    before its spawn;
//  - packets come in order and synchronously, so a `pty://exit` handler runs
//    after the bytes that came before the exit;
//  - after its unlisten is called, a reader is handed nothing more;
//  - a reader that throws doesn't keep the packet from the others.
//
// Pure — the listener is passed in — so node runs its test.

export type PtyDataHandler = (id: string, data: Uint8Array, offset?: number) => void;
export type PtyDataPayload = { id: string; data: number[]; offset?: number };
type Unlisten = () => void;

export interface PtyDataHub {
  /** `wants`: the ids this reader takes, asked at each packet (a tile's id
   *  is the one it asked for until the spawn returns); absent: every id. */
  subscribe(handler: PtyDataHandler, wants?: (id: string) => boolean): Promise<Unlisten>;
}

/** The error of one reader, said as an uncaught one is, after the others ran. */
const reportLater = (error: unknown) => {
  queueMicrotask(() => {
    throw error;
  });
};

export function createPtyDataHub(
  listen: (onPacket: (payload: PtyDataPayload) => void) => Promise<Unlisten>,
  report: (error: unknown) => void = reportLater,
): PtyDataHub {
  type Reader = { handler: PtyDataHandler; wants?: (id: string) => boolean };
  const readers = new Set<Reader>();
  // The listener now in use: made for the first reader, let go with the last.
  type Listener = { ready: Promise<Unlisten>; unlisten: Unlisten | null };
  let current: Listener | null = null;

  const deliver = ({ id, data, offset }: PtyDataPayload) => {
    let bytes: Uint8Array | null = null;
    // A copy: a handler may add or drop readers. One added now starts with
    // the next packet, one dropped now is skipped.
    for (const reader of [...readers]) {
      if (!readers.has(reader)) continue;
      try {
        if (reader.wants && !reader.wants(id)) continue;
        bytes ??= new Uint8Array(data);
        // `offset`: where this batch's first byte sits in the session's
        // output (`lib/builderAttach.ts` lines a replayed capture up with it).
        reader.handler(id, bytes, offset);
      } catch (error) {
        report(error);
      }
    }
  };

  const attach = () => {
    // A listener let go of can still fire until the backend has dropped it,
    // beside the one that replaced it: only the current one delivers.
    const mine = { unlisten: null } as Listener;
    mine.ready = listen((payload) => {
      if (current === mine) deliver(payload);
    }).then((unlisten) => (mine.unlisten = unlisten));
    return mine;
  };

  const release = () => {
    if (readers.size > 0 || !current) return;
    const old = current;
    current = null;
    if (old.unlisten) old.unlisten();
    // Asked for but not up yet: let go as soon as it is.
    else void old.ready.then((unlisten) => unlisten(), () => {});
  };

  return {
    async subscribe(handler, wants) {
      const reader: Reader = { handler, wants };
      readers.add(reader);
      const used = (current ??= attach());
      try {
        await used.ready;
      } catch (error) {
        // The next reader asks again; this one is told, as before.
        readers.delete(reader);
        if (current === used) current = null;
        throw error;
      }
      return () => {
        if (readers.delete(reader)) release();
      };
    },
  };
}
