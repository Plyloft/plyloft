// One Enter kept down: it opens a chat, which has the keyboard, and its own
// repeats would send the text left half written there.
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { noteChosen, useHeldEnter } from "../lib/heldEnter";
import { act, fireEvent, renderUi, screen } from "./render";

const sent = vi.fn();
function Field() {
  const [text, setText] = useState("half a");
  const enter = useHeldEnter(!!text);
  return (
    <div data-chat="">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        {...enter.field}
        onKeyDown={(e) => {
          if (enter.holds(e) || e.key !== "Enter" || e.shiftKey) return;
          e.preventDefault();
          sent(text);
        }}
      />
      {enter.held && <p>held</p>}
    </div>
  );
}

it("an Enter kept down never sends; let go and pressed again, it does", () => {
  renderUi(<Field />);
  const field = screen.getByRole("textbox");
  fireEvent.keyDown(document.body, { key: "Enter" });
  noteChosen("[data-chat]");
  act(() => field.focus());
  expect(fireEvent.keyDown(field, { key: "Enter", repeat: true })).toBe(false);
  expect(sent).not.toHaveBeenCalled();
  expect(screen.queryByText("held")).toBeNull();
  // A new line is the text's.
  expect(fireEvent.keyDown(field, { key: "Enter", shiftKey: true, repeat: true })).toBe(true);
  fireEvent.keyDown(field, { key: "Enter" });
  expect(sent.mock.calls).toEqual([["half a"]]);
});
