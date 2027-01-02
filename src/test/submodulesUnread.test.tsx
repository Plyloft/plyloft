// Ship anyway: asked once when Plyloft couldn't tell about a submodule, then
// the ship goes on; a no leaves it as it was.
import { beforeEach, describe, expect, it } from "vitest";
import { cardPrPushUpdate, cardShip, shipBatch } from "../ipc";
import { SHIP_ANYWAY, submodulesLines } from "../lib/submodulesUnread";
import { answerConfirm, registerConfirmHost, useConfirmSheet } from "../store/confirmStore";
import { tauri, waitFor } from "./render";

const refusal = (card: string, asked = "x1") => `PLY_SUBMODULES_UNREAD_V1:{"asked":"${asked}","card":"${card}","workspace":"ws"}\nPlyloft couldn't tell whether the submodule in web has changes that aren't committed.`;

/** Refused until each of `cards` has its answer. */
function ship(command: string, cards: string[]) {
  const yes = new Set<string>();
  tauri().fixture("card_submodules_ship_anyway", (args: unknown) => void yes.add((args as { cardId: string }).cardId));
  tauri().fixture(command, () => {
    const next = cards.find((c) => !yes.has(c));
    return next ? Promise.reject(refusal(next)) : { kind: "pr", merged: false };
  });
}

async function answer(ok: boolean) {
  await waitFor(() => expect(useConfirmSheet.getState().queue).toHaveLength(1));
  const [asked] = useConfirmSheet.getState().queue;
  expect(asked.confirmLabel).toBe(SHIP_ANYWAY);
  expect(asked.body).not.toContain("PLY_");
  answerConfirm(asked.id, ok);
}

beforeEach(() => {
  registerConfirmHost();
});

describe("a submodule Plyloft couldn't read", () => {
  it("is asked about, then the ship goes on", async () => {
    ship("card_ship", ["a"]);
    const done = cardShip("ws", "a", "pr");
    await answer(true);
    expect((await done).kind).toBe("pr");
    expect(tauri().callsOf("card_submodules_ship_anyway").map((c) => c.args)).toEqual([{ workspaceId: "ws", cardId: "a", asked: "x1" }]);
  });

  it("asks again when something else is there by then", async () => {
    let there = 1;
    let yes = "";
    tauri().fixture("card_submodules_ship_anyway", (args: unknown) => {
      // The first answer is for what isn't there any more.
      if (there === 1) there = 2;
      else yes = (args as { asked: string }).asked;
    });
    tauri().fixture("card_ship", () => (yes === "x2" ? { kind: "pr", merged: false } : Promise.reject(refusal("a", `x${there}`))));
    const done = cardShip("ws", "a", "pr");
    await answer(true);
    await answer(true);
    expect((await done).kind).toBe("pr");
  });

  it("says on the receipt what shipped, as the pull request does", () => {
    expect(submodulesLines(null)).toEqual([]);
    expect(submodulesLines({ paths: ["web"] })).toEqual(["Shipped without knowing whether the submodule in web had changes not committed."]);
    expect(submodulesLines({ paths: ["a", "b"], onlyHere: ["web"] })).toEqual([
      "Shipped without knowing whether the submodules in a, b had changes not committed.",
      "The submodule in web is on a commit that may not have been pushed. Until it is, others can't get it.",
    ]);
    expect(submodulesLines({ paths: [], onlyHere: ["a", "b"] })).toEqual([
      "The submodules in a, b are on commits that may not have been pushed. Until they are, others can't get them.",
    ]);
  });

  it("asks for each card of a batch", async () => {
    ship("ship_batch", ["a", "b"]);
    const done = shipBatch({ workspaceId: "ws", cardIds: ["a", "b"] } as never);
    await answer(true);
    await answer(true);
    await done;
  });

  it("leaves it on a no, and never asks when nobody pressed", async () => {
    ship("card_ship", ["a"]);
    const done = cardShip("ws", "a", "pr").catch((e) => String(e));
    await answer(false);
    expect(await done).toContain("couldn't tell");
    expect(tauri().callsOf("card_submodules_ship_anyway")).toHaveLength(0);
    ship("card_pr_push_update", ["a"]);
    await expect(cardPrPushUpdate("ws", "a", true)).rejects.toContain("couldn't tell");
    expect(useConfirmSheet.getState().queue).toHaveLength(0);
  });
});
