// The line of a Create and start, over the tiles: what Stop would do is said
// as that, not as how things are.
import { afterEach, expect, it } from "vitest";
import { useCardLineNotice } from "../hooks/useCardLineNotice";
import { resetCardRunForTests, useCardRun } from "../store/cardRunStore";
import { renderHook } from "@testing-library/react";

afterEach(() => resetCardRunForTests());

it("while cards start, says what Stop does as what a press would do", () => {
  useCardRun.setState({ lines: { w: { version: 1, run: { proposal: "x", cards: [{ id: "a", step: "working" }, { id: "b", step: "waiting" }], atOnce: 1, afterMerge: false, hours: 4, ms: 0, until: null, why: null } } } } as never);
  const { result } = renderHook(() => useCardLineNotice("w"));
  expect(result.current?.choices.map((c) => c.label)).toEqual(["Stop"]);
  expect(result.current?.text).toBe("If you press Stop, no other card starts. The Builders already at work go on.");
});
