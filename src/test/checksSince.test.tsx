import { expect, it } from "vitest";
import { checksSinceNext } from "../store/verifyStore";
import type { VerifyJobStatus } from "../ipc";

const job = (state: VerifyJobStatus["state"]): VerifyJobStatus => ({ verifyRunId: "r", workspaceId: "w", cardId: "c", steps: [], state });

it("checks in line and checks running each count from their own start", () => {
  let since = checksSinceNext({}, [job({ kind: "queued", position: 1 })], 100);
  since = checksSinceNext(since, [job({ kind: "queued", position: 0 })], 200);
  // Its turn came and it waits for memory: still the same wait.
  since = checksSinceNext(since, [job({ kind: "queued", position: 0, memory: true })], 250);
  expect(since.r).toEqual({ phase: "queued", at: 100 });
  since = checksSinceNext(since, [job({ kind: "running", step: "lint", startedAt: 300 })], 310);
  // The next step has a start of its own; the run doesn't begin again.
  since = checksSinceNext(since, [job({ kind: "running", step: "test", startedAt: 400 })], 410);
  expect(since.r).toEqual({ phase: "running", at: 300 });
  expect(checksSinceNext(since, [job({ kind: "passed" })], 500)).toEqual({});
});
