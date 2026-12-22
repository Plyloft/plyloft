// 1.180.0 (E5, W2 walk 2026-12-03): the account chip's menu is a fixed box
// drawn over the page. A fixed box is its own stacking context, so without
// the menu's level xterm's z-indexed layers lie over it and take the
// mouse's press (a press that did nothing and said nothing).
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { TileAccountMenu } from "../components/TileAccountMenu";
import { renderUi, screen } from "./render";

describe("the account chip's menu", () => {
  it("sits at the menu's level, over the terminal", () => {
    const trigger = createRef<HTMLElement>();
    renderUi(
      <TileAccountMenu
        anchor={new DOMRect(10, 20, 100, 24)}
        items={[{ label: "Continue on Work", onSelect: () => {} }]}
        label="Same conversation, on another of your Claude accounts."
        trigger={trigger}
        onClose={() => {}}
      />,
    );
    const menu = screen.getByRole("menu");
    const root = menu.closest<HTMLElement>(".ux-more");
    expect(root).toBeTruthy();
    expect(root!.parentElement).toBe(document.body);
    expect(root!.getAttribute("style")).toContain("position: fixed");
    expect(root!.getAttribute("style")).toContain("z-index: var(--z-menu)");
  });

  it("keeps Escape available while the conversation check disables every account", async () => {
    const onClose = vi.fn();
    const onSelect = vi.fn();
    const { user } = renderUi(
      <TileAccountMenu
        anchor={new DOMRect(10, 20, 100, 24)}
        items={[{ label: "Continue on Work", disabled: true, onSelect }]}
        label="Claude accounts"
        trigger={createRef<HTMLElement>()}
        onClose={onClose}
      />,
    );
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledWith(true);
    expect(onSelect).not.toHaveBeenCalled();
  });
});
