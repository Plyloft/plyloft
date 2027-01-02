import assert from "node:assert/strict";
import type { FileDiff, KanbanCard } from "../ipc.ts";
import { addsTo, changedFilesOf, changeOf, checksRowWords, pullRequestRowWords, stepNow } from "./cardSimple.ts";

const last = { n: 2, sha: "s2", at: 2 };
const card = (over: object) => ({ id: "c", workspaceId: "w", ...over }) as unknown as KanbanCard;
const calm = { checks: undefined, state: "ready-to-ship", rule: "base" } as never;
const review = { snapshotN: 2, status: "done", verdict: "approve" };
const words = (over: object, said: object | null = null, shown: object = {}) => checksRowWords(card(over), { ...(calm as object), ...shown } as never, said as never);

// Skipped and old are always said, in the sentence's words when it has some.
assert.equal(words({ verifyStatus: "passed", builder: { snapshots: [last], review } }, { checked: true }), "Passed, and approved");
assert.equal(words({ verifyStatus: "skipped", builder: { snapshots: [last] } }, { checked: false, skipped: "both" }), "Checks and review skipped");
assert.equal(words({ verifyStatus: "passed", builder: { snapshots: [last] } }, { checked: false, skipped: "review" }), "Passed · review skipped");
assert.equal(words({ verifyStatus: "passed", builder: { snapshots: [last], review: { ...review, snapshotN: 1 } } }, { checked: false, skipped: "later" }), "Changed after its review");
assert.equal(words({ verifyStatus: "passed", builder: { snapshots: [last], review: { ...review, snapshotN: 1 } } }), "Passed · review out of date");
assert.equal(words({ verifyStatus: "passed", builder: { snapshots: [last], review: { ...review, status: "failed" } } }), "Passed · review didn’t finish");
assert.equal(words({ verifyStatus: "passed", builder: { snapshots: [last], review: { ...review, verdict: "changes_requested" } } }), "Passed · changes requested");
assert.equal(words({ verifyStatus: "passed", builder: { snapshots: [last] } }), "Passed · not reviewed");
assert.equal(words({ verifyStatus: "failed" }), "Failed");
// None are set up: a recorded pass ran nothing.
const none = { verifyStatus: "passed", verifyHistory: [{ status: "passed", steps: [] }], builder: { snapshots: [last], review } };
assert.equal(words(none, { checked: false, skipped: "noChecks" }), "None set up · approved");
assert.equal(words(none, { checked: false, skipped: "review" }), "None set up · review skipped");
assert.equal(words({ ...none, builder: { snapshots: [last], review: { ...review, status: "failed" } } }), "None set up · review didn’t finish");
assert.equal(words({}), "Not run yet");
assert.equal(words({ verifyStatus: "passed" }, null, { state: "checking" }), "Running…");
assert.equal(words({ verifyStatus: "failed" }, null, { rule: "finishing" }), "Next");
assert.equal(words({ verifyStatus: "failed" }, null, { rule: "finishing", checks: "running" }), "Running…");
assert.equal(words({ verifyStatus: "queued" }, null, { state: "checking" }), "Next");
assert.equal(words({ verifyStatus: "passed" }, null, { state: "challenger-reviewing", checks: "queued" }), "Next");
assert.equal(words({ verifyStatus: "none" }, null, { rule: "checks-unfinished" }), "Didn’t finish");

const pr = (state: string) => ({ prUrl: "https://github.com/o/r/pull/5", pr: { number: 5, state } });
assert.equal(pullRequestRowWords(card({})), "None yet");
assert.equal(pullRequestRowWords(card(pr("merged"))), "#5 · Merged");
assert.equal(pullRequestRowWords(card(pr("closed"))), "#5 · Closed");

assert.equal(addsTo("Checks failed", "The checks failed."), "");
assert.equal(addsTo("Checks failed", "The checks failed at tests."), "The checks failed at tests.");

const files = [
  { path: "a.ts", kind: "renamed", hunks: [] },
  { path: "b.ts", kind: "added", hunks: [{ body: "+x" }] },
] as unknown as FileDiff[];
assert.deepEqual(changedFilesOf(files), [{ path: "a.ts", kind: "modified" }, { path: "b.ts", kind: "added" }]);
assert.deepEqual([changeOf(files, "a.ts").kind, changeOf(files, "b.ts").kind, changeOf(files, "gone").kind], ["notText", "lines", "same"]);
console.log("cardSimple ok");

// While Plyloft checks the work: one line, only for the step it knows.
{
  const at = (over: object, shown: object, live: object = {}, noReview = false) =>
    stepNow({ verifyStatus: "failed", builder: { vendor: "claude", snapshots: [], review: { provider: "codex", status: "running" } }, ...over } as never, { state: "running", rule: "finishing", actionId: "finish-and-check", ...shown } as never, live as never, noReview);
  const tells = " Plyloft tells you when it's done.";
  assert.equal(at({}, {}, { session: { selfCheck: { since: 1, delivered: true } } }), `Claude is re-reading its work.${tells}`);
  assert.equal(at({}, {}, { session: { selfCheck: { since: 1, delivered: false } } }), `Claude re-reads its work once it's done with what it's doing.${tells}`);
  assert.equal(at({}, {}, { session: { selfCheck: null, withoutReview: true } }), `Saving this version, without a review this time.${tells}`);
  assert.equal(at({}, { actionId: "inspect-run" }), null);
  const checking = { state: "checking", rule: "base", actionId: "inspect-checks" };
  assert.equal(at({}, checking, { checks: "running" }), `Running your checks.${tells}`);
  assert.equal(at({ verifyStatus: "running" }, checking, {}, true), `Running your checks, without a review this time.${tells}`);
  assert.equal(at({}, checking, { checks: "queued" }), null);
  const reviewing = { state: "challenger-reviewing", rule: "base", actionId: "inspect-run" };
  assert.equal(at({}, reviewing), `Codex is reviewing it.${tells}`);
  assert.equal(at({}, reviewing, { checks: "running" }), `Codex is reviewing it, and your checks are running.${tells}`);
  assert.equal(at({}, { ...reviewing, rule: "setup" }), null);
}
