import assert from "node:assert/strict";
import { createPtyDataHub, type PtyDataPayload } from "./ptyDataHub.ts";

/** The backend's side: listeners by number, each live until its unlisten. */
function backend() {
  const live = new Map<number, (p: PtyDataPayload) => void>();
  const answers: Array<() => void> = [];
  let next = 0;
  let asked = 0;
  let held = false;
  let refuse: Error | null = null;
  return {
    live,
    asked: () => asked,
    hold: (on: boolean) => (held = on),
    refuse: (error: Error | null) => (refuse = error),
    answer: () => answers.splice(0).forEach((go) => go()),
    emit: (id: string, data: number[], offset?: number) => [...live.values()].forEach((f) => f({ id, data, offset })),
    listen: (f: (p: PtyDataPayload) => void) => {
      asked += 1;
      const n = ++next;
      const failure = refuse;
      return new Promise<() => void>((resolve, reject) => {
        const go = () => {
          if (failure) return reject(failure);
          live.set(n, f);
          resolve(() => live.delete(n));
        };
        if (held) answers.push(go);
        else go();
      });
    },
  };
}
const errors: unknown[] = [];
const report = (e: unknown) => errors.push(e);
/** A packet that counts how often it is turned into bytes. */
function packet(...bytes: number[]) {
  let made = 0;
  const data = bytes.slice();
  Object.defineProperty(data, Symbol.iterator, { get: () => (made++, Array.prototype[Symbol.iterator]) });
  return { data, made: () => made };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

// One listener whatever the readers; each packet only to those it is for,
// converted once — and not at all when nobody wants it.
{
  const b = backend();
  const hub = createPtyDataHub(b.listen, report);
  const got: string[] = [];
  const read = (name: string) => (id: string, data: Uint8Array, offset?: number) => got.push(`${name}:${id}:${[...data]}@${offset}`);
  const offs = [
    await hub.subscribe(read("a"), (id) => id === "1"),
    await hub.subscribe(read("b"), (id) => id === "2"),
    await hub.subscribe(read("a2"), (id) => id === "1"),
    await hub.subscribe(read("all")),
  ];
  assert.equal(b.asked(), 1);
  const one = packet(7, 8);
  b.emit("1", one.data, 5);
  assert.deepEqual(got, ["a:1:7,8@5", "a2:1:7,8@5", "all:1:7,8@5"]);
  assert.equal(one.made(), 1);
  offs[3]();
  const nobody = packet(9);
  b.emit("3", nobody.data);
  assert.equal(nobody.made(), 0);
  // The last reader gone, the listener goes too; each unlisten counts once.
  offs[0]();
  offs[0]();
  offs[2]();
  assert.equal(b.live.size, 1);
  offs[1]();
  await tick();
  assert.equal(b.live.size, 0);
}

// The id a reader wants may change between two packets (wanted, then returned).
{
  const b = backend();
  const hub = createPtyDataHub(b.listen, report);
  let mine = "wanted";
  const got: number[] = [];
  await hub.subscribe((_id, d) => got.push(d[0]), (id) => id === mine);
  b.emit("wanted", [1]);
  mine = "returned";
  b.emit("wanted", [2]);
  b.emit("returned", [3]);
  assert.deepEqual(got, [1, 3]);
}

// A reader that throws, in its handler or its choice, doesn't stop the others.
{
  const b = backend();
  const hub = createPtyDataHub(b.listen, report);
  const got: number[] = [];
  await hub.subscribe(() => { throw new Error("handler"); });
  await hub.subscribe(() => {}, () => { throw new Error("wants"); });
  await hub.subscribe((_id, d) => got.push(d[0]));
  b.emit("1", [4]);
  assert.deepEqual(got, [4]);
  assert.deepEqual(errors.splice(0).map((e) => (e as Error).message), ["handler", "wants"]);
}

// A reader dropped by another during a packet isn't handed it; one added
// during it starts with the next.
{
  const b = backend();
  const hub = createPtyDataHub(b.listen, report);
  const got: string[] = [];
  let offSecond = () => {};
  await hub.subscribe((_id, d) => {
    got.push(`first:${d[0]}`);
    offSecond();
    if (d[0] === 1) void hub.subscribe((_i, e) => got.push(`late:${e[0]}`));
  });
  offSecond = await hub.subscribe((_id, d) => got.push(`second:${d[0]}`));
  b.emit("1", [1]);
  b.emit("1", [2]);
  assert.deepEqual(got, ["first:1", "first:2", "late:2"]);
}

// Closed while the listener is still coming up: nothing is left behind, and a
// reader that arrives meanwhile gets a listener of its own, each packet once
// even while the old one is still registered.
{
  const b = backend();
  const hub = createPtyDataHub(b.listen, report);
  b.hold(true);
  const first = hub.subscribe(() => assert.fail("closed before it was up"));
  b.answer();
  (await first)();
  const got: number[] = [];
  const second = hub.subscribe((_id, d) => got.push(d[0]));
  b.answer();
  await second;
  await tick();
  assert.equal(b.live.size, 1);
  b.emit("1", [6]);
  assert.deepEqual(got, [6]);
}
{
  const b = backend();
  let unlistenSlowly: (() => void) | null = null;
  const hub = createPtyDataHub(async (f) => {
    const off = await b.listen(f);
    return () => (unlistenSlowly ??= off);
  }, report);
  (await hub.subscribe(() => {}))();
  const got: number[] = [];
  await hub.subscribe((_id, d) => got.push(d[0]));
  assert.equal(b.live.size, 2);
  b.emit("1", [5]);
  assert.deepEqual(got, [5]);
}

// A listener that couldn't be registered is told to its readers and asked for
// again by the next one.
{
  const b = backend();
  const hub = createPtyDataHub(b.listen, report);
  b.refuse(new Error("no backend"));
  await assert.rejects(hub.subscribe(() => {}), /no backend/);
  b.refuse(null);
  const got: number[] = [];
  const off = await hub.subscribe((_id, d) => got.push(d[0]));
  b.emit("1", [3]);
  assert.deepEqual(got, [3]);
  off();
  await tick();
  assert.equal(b.live.size, 0);
}
assert.deepEqual(errors, []);
console.log("ptyDataHub: ok");
