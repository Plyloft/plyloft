import { describe, expect, it } from "vitest";
import type { Item } from "../lib/connectIpc";
import {
  activityDetail,
  nextStep,
  outstanding,
  directionLabel,
  exchangeWaits,
  summarizeWaits,
} from "../lib/connectActivity";

const request: Item = {
  id: "ask",
  from: "a",
  to: ["b", "c", "d"],
  text: "Review this revision",
  revision: "sha",
  kind: "ask",
  status: "waiting",
  created: 1_000,
  reviews: [{ by: "d", approve: true, text: "OK", origin: "member" }],
  received: ["b"],
  delegated: false,
};

describe("Connect exchange visibility", () => {
  it("counts a group once and names only reviewers who still owe a reply", () => {
    const source = [
      { ...request, status: "cancelled" as const },
      request,
      { ...request, id: "human", created: 2000, status: "manual" as const },
      { ...request, id: "receipt", created: 500, status: "approved" as const, held: true },
      { ...request, status: "approved" as const, held: false },
    ];
    const queue = outstanding(source);
    expect(queue.map(i => i.id)).toEqual(["human", "receipt", "ask"]);
    expect(source[0].status).toBe("cancelled");
    expect(queue.map(i => nextStep(i, id => id))).toEqual([
      "Your decision for a", "Decision queued for a", "a needs reviews from b + 1",
    ]);
  });

  it("distinguishes pickup from an outstanding opinion and excludes a recorded manual opinion", () => {
    const waits = exchangeWaits(request);
    expect(waits.map((w) => [w.to, w.phase])).toEqual([
      ["b", "review"],
      ["c", "pickup"],
    ]);
    const now = 601_000;
    expect(summarizeWaits(waits, now)).toMatchObject({
      label: "1 review · 1 queued request",
      age: "10m 0s",
      compactAge: "10m",
      long: true,
    });
    expect(activityDetail(waits, (id) => id, now)).toContain(
      "b to return opinion",
    );
    expect(activityDetail(waits, (id) => id, now)).toContain(
      "c to receive the request",
    );
    expect(summarizeWaits(waits, now - 1)?.long).toBe(false);
  });

  it("shows notes in both directions alongside questions without marking them as reviews", () => {
    const message = {
      ...request,
      id: "note",
      kind: "note",
      status: "sent",
      from: "b",
      to: ["a", "c"],
      received: ["c"],
      created: 500,
    } as const;
    const waits = [
      ...exchangeWaits(request),
      ...exchangeWaits({
        ...message,
        to: [...message.to],
        received: [...message.received],
      }),
    ];
    const note = waits.find(w => w.phase === "message")!;
    expect(summarizeWaits([note, { ...note, requestId: "another" }], 6_500)?.shortLabel).toBe("2 messages");
    expect(directionLabel(waits, "a")).toBe("In/Out");
    expect(summarizeWaits(waits, 6_500)).toMatchObject({
      label: "1 review · 1 queued request · 1 message",
      age: "oldest 6s",
      compactAge: "6s",
    });
    expect(activityDetail(waits, (id) => id, 6_500)).toContain(
      "a to receive message",
    );
  });

  it("counts one human decision across multiple reviewers and ceases timing closed items", () => {
    const waits = exchangeWaits({ ...request, status: "manual" });
    expect(summarizeWaits(waits, 2_000)).toMatchObject({
      label: "Your decision",
      age: "1s",
    });
    expect(
      exchangeWaits({ ...request, status: "approved", held: false }),
    ).toEqual([]);
    expect(
      summarizeWaits(
        exchangeWaits({ ...request, status: "approved", held: true }),
        2_000,
      )?.label,
    ).toBe("Decision not yet received");
    for (const status of [
      "rejected",
      "expired",
      "cancelled",
      "uncertain",
    ] as const)
      expect(exchangeWaits({ ...request, status })).toEqual([]);
  });
});
