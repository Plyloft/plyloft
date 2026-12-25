// 1.187.0: a text row that follows the page's value (`useFollowedText`) never
// takes back what is typed right after the page draws. This was the cause of
// "keeps a Name being typed" failing now and then on a loaded Mac.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { useFollowedText } from "../hooks/useFollowedText";
import { act, fireEvent, renderUi, screen } from "./render";

function Field({ value }: { value: string }) {
  const [text, setText] = useFollowedText(value);
  return <input aria-label="Name" value={text} onChange={(e) => setText(e.target.value)} />;
}

const field = () => screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement;

/** What the browser does with a key: the value, then the event. */
function press(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("A key pressed in the moment after the page draws", () => {
  // As in the app: outside `act`, React draws first and runs effects later.
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  let was: boolean | undefined;
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    was = env.IS_REACT_ACT_ENVIRONMENT;
    env.IS_REACT_ACT_ENVIRONMENT = false;
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });
  afterEach(() => {
    root.unmount();
    host.remove();
    env.IS_REACT_ACT_ENVIRONMENT = was;
  });

  /** Draws `value`, and types `typed` before anything else gets to run. */
  async function drawThenType(value: string, typed: string) {
    await new Promise<void>((resolve) => {
      const seen = new MutationObserver(() => {
        seen.disconnect();
        press(host.querySelector("input")!, typed);
        resolve();
      });
      seen.observe(host, { childList: true, subtree: true, attributes: true });
      root.render(<Field value={value} />);
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
  }

  it("is kept when the page has just opened", async () => {
    await drawThenType("garden", "");
    expect(field().value).toBe("");
  });

  it("is kept when a read has just brought another value", async () => {
    root.render(<Field value="garden" />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await drawThenType("Garden", "Garden web");
    expect(field().value).toBe("Garden web");
  });
});

describe("A text row follows the page's value", () => {
  it("until something else is typed", () => {
    const { rerender } = renderUi(<Field value="garden" />);
    rerender(<Field value="Garden" />);
    expect(field().value).toBe("Garden");
    act(() => void fireEvent.change(field(), { target: { value: "Garden web" } }));
    rerender(<Field value="GARDEN" />);
    expect(field().value).toBe("Garden web");
  });
});
