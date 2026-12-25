import { describe, expect, it } from "vitest";
import { BuildsRunsPage } from "../components/settings/BuildsRunsPage";
import { CardChecksLine } from "../components/CardChecksLine";
import { CARD_CHECKS_HINT, cardChecksChoices, cardChecksLine, queuedWords } from "../lib/checkQueue";
import { useSettings } from "../store/settingsStore";
import { DEFAULT_SETTINGS } from "../lib/settingsShape";
import { STILL_SENDING_TITLE, startCardGithubWaiting } from "../lib/cardGithubWaiting";
import { useToasts } from "../store/toastStore";
import { act, renderUi, screen, tauri, waitFor } from "./render";

const names = (id: string) => ({ w1: "Atelier", w2: "Lyra" })[id];

describe("a press that waits for a card's edits to reach GitHub", () => {
  it("says so", async () => {
    await startCardGithubWaiting();
    act(() => tauri().emit("card-github://waiting", "w1"));
    expect(useToasts.getState().toasts.map((t) => t.title)).toContain(STILL_SENDING_TITLE);
  });
});

describe("card checks at once", () => {
  it("says what runs and how many wait, and nothing when idle", () => {
    expect(cardChecksLine(null, names)).toBeNull();
    expect(cardChecksLine({ running: [], waiting: 0 }, names)).toBeNull();
    expect(cardChecksLine({ running: ["w1"], waiting: 0 }, names)).toMatchObject({
      running: "Card checks in Atelier",
      waiting: null,
    });
    expect(cardChecksLine({ running: ["w1", "w2"], waiting: 3 }, names)).toEqual({
      running: "Card checks in 2 workspaces",
      waiting: "3 waiting",
      title: "Running now: Atelier, Lyra. Settings › Cards › AI and models sets how many run at once.",
    });
    // A workspace removed meanwhile has no name to say.
    expect(cardChecksLine({ running: ["gone"], waiting: 1 }, names)?.running).toBe("Card checks");
  });

  it("says what a card waits for: the checks that use its folder, or its turn", () => {
    expect(queuedWords({ position: 1, workspace: "w1" }, names)).toBe(" · waiting for the checks in Atelier");
    expect(queuedWords({ position: 1, workspace: "gone" }, names)).toBe(" (number 1 in line)");
    expect(queuedWords({ position: 2 }, names)).toBe(" (number 2 in line)");
    expect(queuedWords({ position: 0 }, names)).toBe("");
  });

  it("says when memory is what they wait for", () => {
    expect(queuedWords({ position: 1, memory: true }, names)).toBe(" · waiting for memory");
    const line = cardChecksLine({ running: ["w1"], waiting: 2, held: 1 }, names);
    expect(line?.waiting).toBe("2 waiting, 1 for memory");
    expect(cardChecksLine({ running: ["w1"], waiting: 2, held: 2 }, names)?.waiting).toBe("2 waiting for memory");
    expect(line?.title).toBe(
      "Running now: Atelier. This computer is short of memory, so new checks wait. Settings › Cards › AI and models sets how many run at once.",
    );
  });

  it("follows the line in the sidebar", async () => {
    const { tauri, container } = renderUi(<CardChecksLine />, {
      fixtures: { check_queue_status: { running: ["gone"], waiting: 2 } },
    });
    expect(await screen.findByText("Card checks")).toBeTruthy();
    expect(screen.getByText("2 waiting")).toBeTruthy();
    act(() => tauri.emit("check-queue://changed", { running: [], waiting: 0 }));
    expect(container.textContent).toBe("");
    act(() => tauri.emit("check-queue://changed", { running: ["gone"], waiting: 0 }));
    expect(screen.getByText("Card checks")).toBeTruthy();
    expect(screen.queryByText(/waiting/)).toBeNull();
  });

  it("offers one to four, keeps a higher number, and promises nothing for the AIs' own commands", () => {
    expect(cardChecksChoices(1).map((c) => c.value)).toEqual(["1", "2", "3", "4"]);
    expect(cardChecksChoices(6).map((c) => c.value)).toEqual(["1", "2", "3", "4", "6"]);
    expect(CARD_CHECKS_HINT).not.toMatch(/Claude|Codex|build/);
  });

  it("is a setting that starts at one and is saved when changed", async () => {
    expect(DEFAULT_SETTINGS.behavior.cardChecksAtOnce).toBe(1);
    const { user } = renderUi(<BuildsRunsPage scope="this-mac" />, {
      fixtures: { settings_set: ({ settings }: Record<string, unknown>) => settings },
    });
    const pick = screen.getByRole("combobox", { name: "Card checks at once" });
    expect((pick as HTMLSelectElement).value).toBe("1");
    await user.selectOptions(pick, "2");
    await waitFor(() => expect(useSettings.getState().settings.behavior.cardChecksAtOnce).toBe(2));
  });
});
