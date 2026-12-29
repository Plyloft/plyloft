// The fixed word kept for a chat nothing was written to: each refusal of the
// gate has one that tells it from the others.
import { expect, it } from "vitest";
import type { CompareAnswer } from "../lib/compareIpc";
import { deliveryGate, type TileFacts } from "../lib/compareView";
import { gateReason, REASONS, type Reason } from "../lib/heldReason";

const FREE: TileFacts = { id: "t", vendor: "claude", label: "", live: true, ended: false, question: false, draft: false, promptIdle: true, working: false, draftNow: false, boxDrawn: true, readyBox: true, inputQuietMs: 60_000 };
const DONE = { conversation: "known", turn: "done" } as CompareAnswer;
const OPEN = { conversation: "known", turn: "open" } as CompareAnswer;
const LIVE = { promptIdle: true, working: false };

it("names each refusal in its own word", () => {
  const cases: [Reason, Partial<TileFacts>, CompareAnswer?, Partial<typeof LIVE>?][] = [
    ["ended", { ended: true }],
    ["notOpen", { live: false }],
    ["asks", { question: true }],
    ["plan", { question: true }, { ...OPEN, planPending: true } as CompareAnswer],
    ["conversation", {}, { conversation: "ambiguous" } as CompareAnswer],
    ["conversation", {}, { conversation: "none" } as CompareAnswer],
    ["working", { working: true }, DONE, { working: true }],
    ["workingBefore", { working: true }],
    ["turnOpen", { readyBox: false }, OPEN],
    ["search", { overlay: true }],
    ["noBox", { boxDrawn: false }],
    ["typed", { draft: true, draftNow: true }],
    ["boxBefore", { draft: true }],
    ["justTyped", { inputQuietMs: 10 }],
    ["questionUnread", { question: null }],
    ["typedUnread", { draft: null }],
    ["boxBefore", { promptIdle: false }],
    ["noProof", { promptIdle: false }, DONE, { promptIdle: false }],
    ["noProof", { readyBox: false }],
  ];
  expect(deliveryGate("claude", FREE, DONE, "send")).toBeNull();
  for (const [reason, facts, answer = DONE, live] of cases) {
    const f = { ...FREE, ...facts };
    const words = deliveryGate("claude", f, answer, "send");
    expect(words, reason).not.toBeNull();
    expect(gateReason("claude", words!, f, answer, { ...LIVE, ...live }), JSON.stringify(facts)).toBe(reason);
  }
  expect(new Set(REASONS).size).toBe(REASONS.length);
});
