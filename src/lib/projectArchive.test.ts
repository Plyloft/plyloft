// Run with Node 22+: node --experimental-strip-types src/lib/projectArchive.test.ts
import assert from "node:assert/strict";
import { archivedOn, archivedSays, archiveLines, archivePress, KEPT, type ArchiveStops } from "./projectArchive.ts";

const none: ArchiveStops = { held: null, working: 0, waiting: 0, answering: 0, terminals: 0, shells: 0, team: false, starting: 0, merges: 0, files: 0, open: 3 };
// Idle chats are nothing to ask about.
assert.deepEqual(archiveLines(none), []);
assert.equal(archivePress(none), "Archive");
assert.equal(archivedSays(2, 1), `2 chats are paused, 1 terminal is closed. ${KEPT}`);
assert.equal(archivedSays(0, 2), `2 terminals are closed. ${KEPT}`);
assert.equal(archivedSays(3, 0), `3 chats are paused. ${KEPT}`);
assert.equal(archivedSays(1, 0), `1 chat is paused. ${KEPT}`);
assert.equal(archivedSays(0, 0), KEPT);

const all = { ...none, working: 1, waiting: 2, answering: 1, terminals: 1, team: true, merges: 1, files: 2 };
assert.equal(archiveLines(all).length, 7);
assert.equal(archiveLines({ ...none, working: 1 })[0], "1 chat is working. It stops, and you can resume it later.");
// The button says that something stops, and that files are saved.
assert.equal(archivePress(all), "Stop and archive");
assert.equal(archivePress({ ...none, files: 1 }), "Save and archive");
assert.equal(archivePress({ ...none, team: true }), "Archive");
assert.deepEqual(archiveLines({ ...none, starting: 2 }), ["2 cards are waiting to start. They don’t start until you bring the project back and press Resume."]);
assert.equal(archiveLines({ ...none, starting: 1 })[0], "1 card is waiting to start. It doesn’t start until you bring the project back and press Resume.");
assert.equal(archivedOn(new Date(2026, 11, 31).getTime()), "Archived on 31 Dec 2026");
assert.equal(archivedOn(undefined), "Archived");
console.log("projectArchive ok");
