import { useState } from "react";
import { screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { renderUi } from "./render";
import { StateMark, WallButton, WallRow, WallRows, WallSheet, WallTabs, WallTile } from "../components/wall";
import { WallCases } from "../wallSample/WallCases";
import { WallSample } from "../wallSample/WallSample";

it("a tile says its name, who does it and one sentence; its state is in the mark and for screen readers", () => {
  renderUi(
    <WallTile name="Sign-in page" state="needs-you" time={{ forMs: 120_000 }} ai="Claude" account="Work" say="Keep people signed in?" />,
  );
  const tile = screen.getByRole("article", { name: "Sign-in page", description: /^Needs you · 2.min Keep people signed in\?$/ });
  for (const text of ["Claude · Work", "Keep people signed in?"]) within(tile).getByText(text);
  expect(within(tile).getByText(/^Needs you/).className).toBe("wall-unseen");
  expect(within(tile).queryByRole("button")).toBeNull();
});

it("one more line stands under the sentence, is read with it, and gives way to a question", () => {
  const tile = { name: "Print", state: "needs-you", say: "Checks failed", more: "“Prints” didn’t pass" } as const;
  const { container, rerender } = renderUi(<WallTile {...tile} onOpen={() => {}} />);
  const more = screen.getByText("“Prints” didn’t pass");
  expect(more.previousElementSibling!.textContent).toBe("Checks failed");
  for (const el of [container.querySelector("article")!, screen.getByRole("button", { name: "Print" })]) expect(el.getAttribute("aria-describedby")!.split(" ")).toContain(more.id);
  rerender(<WallTile {...tile} question={<p>Which?</p>} />);
  expect(screen.queryByText("“Prints” didn’t pass")).toBeNull();
});

it("its ⋯ comes right after who does it, before its buttons, and is named after the tile", () => {
  renderUi(<WallTile name="Print" state="quiet" stateWords="Idle" ai="Codex" onOpen={() => {}} actions={<WallButton>Resume</WallButton>} menu={<WallButton aria-label="More for Print">…</WallButton>} />);
  expect(within(screen.getByRole("article")).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Print", "More for Print", "Resume"]);
  expect(screen.getByRole("button", { name: "More for Print" }).closest(".wall-tile-menu")!.previousElementSibling!.textContent).toContain("Codex");
});

it("a working tile has its state and time in the sentence's place, and no empty parts", () => {
  const { container } = renderUi(<WallTile name="Search" state="working" time={{ forMs: 240_000 }} />);
  expect(screen.getByText("Working · 4 min").className).toContain("wall-tile-say");
  expect(container.querySelectorAll(".wall-tile-say")).toHaveLength(1);
  expect(container.querySelector(".wall-tile-from, .wall-tile-acts, .wall-unseen")).toBeNull();
});

it("a tile opens from its name by mouse and keyboard, and an action does not open it", async () => {
  const open = vi.fn();
  const answer = vi.fn();
  const { user } = renderUi(
    <WallTile
      name="Sign-in page"
      state="needs-you"
      onOpen={open}
      actions={<WallButton onClick={answer}>Answer</WallButton>}
    />,
  );
  const name = screen.getByRole("button", { name: "Sign-in page", description: "Needs you" });
  await user.tab();
  expect(document.activeElement).toBe(name);
  await user.keyboard("{Enter}");
  await user.click(name);
  expect(open).toHaveBeenCalledTimes(2);
  // The same button on another tile: whose it is comes with it.
  await user.click(screen.getByRole("button", { name: "Answer", description: "Sign-in page" }));
  expect(answer).toHaveBeenCalledOnce();
  expect(open).toHaveBeenCalledTimes(2);
});

it("a quiet tile shows that it isn't checked, and leaves an unknown account to the tooltip", () => {
  renderUi(
    <WallTile name="Email" state="quiet" stateWords="Not checked yet" say="Done, all tests pass" ai="Claude" account={null} onOpen={() => {}} />,
  );
  expect(screen.getByText("Done, all tests pass. Not checked yet.").className).toBe("wall-tile-say");
  screen.getByText("Claude");
  screen.getByTitle(/^Email\s+Claude · account unknown$/);
  screen.getByRole("button", { name: "Email", description: /Done, all tests pass\. Not checked yet\.$/ });
});

it("a cut name or account is whole in the tile's one tooltip, over the button too", () => {
  const { container } = renderUi(<WallTile name="Email" state="working" ai="Claude" account="studio@home" onOpen={() => {}} />);
  const head = container.querySelector(".wall-tile-head")!;
  expect(head.getAttribute("title")).toBe("Email\nClaude · studio@home");
  expect(head.contains(screen.getByRole("button"))).toBe(true);
  expect(container.querySelectorAll("[title]")).toHaveLength(1);
  // What is clamped is a span: WebKit does not clamp a <button>.
  expect(screen.getByRole("button").firstElementChild?.className).toBe("wall-tile-title");
});

it("the four marks are four shapes, silent beside words and named when alone", () => {
  const states = ["needs-you", "working", "ready", "quiet"] as const;
  const { container } = renderUi(
    <>
      {states.map((s) => (
        <StateMark key={s} state={s} />
      ))}
      <StateMark state="ready" label="Ready" />
    </>,
  );
  const marks = [...container.querySelectorAll("svg")];
  expect(new Set(marks.slice(0, 4).map((m) => m.innerHTML)).size).toBe(4);
  // Standing still, the working ring is still an open one.
  expect(marks[1].querySelector("circle")?.getAttribute("stroke-dasharray")).toBe("19 10");
  expect(marks[3].querySelector("[stroke-dasharray]")).toBeNull();
  expect(marks[0].getAttribute("aria-hidden")).toBe("true");
  expect(screen.getAllByRole("img")).toHaveLength(1);
  screen.getByRole("img", { name: "Ready" });
});

it("tabs are one stop, and the arrows, Home and End choose", async () => {
  function Views() {
    const [at, setAt] = useState<"wall" | "map" | "state">("wall");
    const tabs = [
      { id: "wall", label: "Wall" },
      { id: "map", label: "Map" },
      { id: "state", label: "By state" },
    ] as const;
    return <WallTabs label="View" tabs={tabs} value={at} onChange={setAt} />;
  }
  const { user } = renderUi(<Views />);
  const chosen = () => screen.getByRole("tab", { selected: true }).textContent;
  await user.tab();
  for (const [key, want] of [
    ["ArrowRight", "Map"],
    ["End", "By state"],
    ["ArrowRight", "Wall"],
    ["ArrowLeft", "By state"],
    ["Home", "Wall"],
  ]) {
    await user.keyboard(`{${key}}`);
    expect(chosen()).toBe(want);
    expect(document.activeElement?.textContent).toBe(want);
  }
  await user.keyboard("{Meta>}{ArrowRight}{/Meta}");
  expect(chosen()).toBe("Wall");
  await user.click(screen.getByRole("tab", { name: "Map" }));
  expect(chosen()).toBe("Map");
  expect(screen.getAllByRole("tab").filter((t) => t.tabIndex === 0)).toHaveLength(1);
});

it("a row is a button only when it can be pressed, and says its mark and that it is current", async () => {
  const press = vi.fn();
  const { user } = renderUi(
    <WallRows label="Other chats">
      <WallRow
        label="Search"
        detail="Looking for the index"
        mark={{ state: "working", words: "Working" }}
        current
        onPress={press}
      />
      <WallRow label="Started" value="Today" />
    </WallRows>,
  );
  expect(within(screen.getByRole("list", { name: "Other chats" })).getAllByRole("listitem")).toHaveLength(2);
  const row = screen.getByRole("button", { name: /Working.*Search.*Looking for the index/ });
  expect(row.getAttribute("aria-current")).toBe("true");
  await user.click(row);
  expect(press).toHaveBeenCalledOnce();
  expect(screen.getAllByRole("button")).toHaveLength(1);
});

it("words written right to left go right to left, in a tile and in a row", () => {
  renderUi(
    <>
      <WallTile name="ملاحظات" state="needs-you" say="أي أزرق تريد؟" />
      <WallRows label="List">
        <WallRow label="بحث" detail="هل أحذف الملفات؟" onPress={() => {}} />
      </WallRows>
    </>,
  );
  for (const text of ["ملاحظات", "أي أزرق تريد؟", "بحث", "هل أحذف الملفات؟"]) expect(screen.getByText(text).getAttribute("dir")).toBe("auto");
});

it("a button never submits a form by accident, and a disabled one does nothing", async () => {
  const press = vi.fn();
  const { user } = renderUi(
    <WallButton look="main" disabled onClick={press}>
      Ship it
    </WallButton>,
  );
  const button = screen.getByRole("button", { name: "Ship it" });
  expect(button.getAttribute("type")).toBe("button");
  await user.click(button);
  expect(press).not.toHaveBeenCalled();
});

it("a sheet carries the Wall with it, takes the focus and closes on Esc", async () => {
  const close = vi.fn();
  const { user } = renderUi(<WallSheet title="Stop the team?" onClose={close} actions={<WallButton>Keep going</WallButton>} />);
  const sheet = screen.getByRole("dialog", { name: "Stop the team?" });
  expect(sheet.closest(".wall")).not.toBeNull();
  await waitFor(() => expect(sheet.contains(document.activeElement)).toBe(true));
  await user.keyboard("{Escape}");
  expect(close).toHaveBeenCalledOnce();
});

it("the sample screens show every state inside the Wall, with one filled button", () => {
  const { container } = renderUi(<WallSample />);
  const wall = container.querySelector(".wall")!;
  expect(wall.querySelectorAll(".wall-act--main")).toHaveLength(1);
  for (const s of ["needs-you", "working", "ready", "quiet"]) {
    expect(wall.querySelector(`.wall-tile .wall-mark--${s}`)).not.toBeNull();
  }
});

it("an open chat has nothing filled, and the other chats beside it", () => {
  const { container } = renderUi(<WallSample screen="chat" />);
  expect(container.querySelectorAll(".wall-act--main")).toHaveLength(0);
  expect(within(screen.getByRole("list", { name: "Other chats" })).getAllByRole("listitem").length).toBeGreaterThan(3);
  // A mark's words, never its code name.
  expect(screen.getAllByRole("img", { name: "Needs you" })).toHaveLength(2);
  expect(screen.queryByRole("img", { name: /needs-you|quiet/ })).toBeNull();
});

it("the hard cases draw", () => {
  renderUi(<WallCases />);
  expect(screen.getAllByRole("article")).toHaveLength(6);
});

it("says to a screen reader what only the tooltip shows: its copy, and an account not known", () => {
  const { container } = renderUi(<WallTile name="Prices" ai="claude" account={null} state="working" time={{ forMs: 0 }} where="in its own copy" />);
  expect(container.querySelector("article")!.textContent).toMatch(/account unknown · in its own copy/);
  expect(container.querySelector(".wall-unseen")!.textContent).toContain("in its own copy");
});
