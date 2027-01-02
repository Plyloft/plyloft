// Linking two chats from the Wall's Map, and the rules of that link (5.9).
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { LineRulesSheet, NewLinkSheet } from "../components/wallPage/LineSheets";
import type { ConnectAction, ConnectState, Edge, Item, Peer } from "../lib/connectIpc";
import { renderUi } from "./render";

const SHA = "a".repeat(40);
const peer = (id: string, provider: string, extra: Partial<Peer> = {}) => ({ id, provider, ready: true, capable: true, paused: false, identified: true, ...extra }) as Peer;
const EDGE: Edge = { id: "e", from: "a", to: "b", both: true, topic: "Sign-in", paused: false, delegate: null };
const room = (extra: Partial<ConnectState> = {}): ConnectState => ({ enabled: true, paused: false, version: 1, nodes: [peer("a", "Claude"), peer("b", "Codex")], edges: [EDGE], items: [], run: null, ...extra });
const name = (id: string) => ({ a: "Help page", b: "News" })[id] ?? id;
const asked = { id: "i", from: "a", to: ["b"], kind: "ask", status: "waiting", reviews: [], received: [] } as unknown as Item;

function show(edge: Edge | null, state = room(), ok = true) {
  const act = vi.fn(async (_: ConnectAction) => ok), onClose = vi.fn();
  const its = { state, name, act, busy: false, onClose };
  renderUi(edge ? <LineRulesSheet {...its} edge={edge} now={0} /> : <NewLinkSheet {...its} from="a" to="b" />);
  return { act, onClose, user: userEvent.setup() };
}
const off = (label: string) => (button(label) as HTMLButtonElement).disabled;
const button = (label: string | RegExp) => screen.getByRole("button", { name: label });

describe("linking two chats", () => {
  it("asks one thing, and the person decides on reviews", async () => {
    const { act, onClose, user } = show(null);
    expect(off("Link them")).toBe(true);
    expect(screen.getByText("What should they talk about?")).toBeTruthy();
    await user.type(screen.getByRole("textbox"), " Same words {Enter}");
    expect(act).toHaveBeenCalledWith({ op: "link", from: "a", to: "b", both: true, topic: "Same words", delegate: null });
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });
  it("turns the link round when only the other one writes, and stays open when it fails", async () => {
    const { act, onClose, user } = show(null, room(), false);
    await user.type(screen.getByRole("textbox"), "x");
    await user.click(button("Change who can write"));
    await user.click(screen.getByRole("radio", { name: /Only “News”/ }));
    await user.click(button("Link them"));
    expect(act).toHaveBeenCalledWith({ op: "link", from: "b", to: "a", both: false, topic: "x", delegate: null });
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("the rules of a line", () => {
  it("says what each is set to", () => {
    show({ ...EDGE, delegate: SHA, remaining: 2, until: 120_000, wake: 4 });
    expect(screen.getAllByRole("listitem").map((l) => l.textContent)).toEqual([
      "They talk aboutSign-in", "Who can writeBoth", "Who decides on reviews“News”, 2 left · 2 min", "Checks on GitHub firstNone", "Wake Claude for reviewsOn, 4 left",
    ]);
  });
  it("keeps the other rules when one changes, and never a delegation", async () => {
    const requirements = [{ repo: "o/r", kind: "ci" as const, sha: SHA, target: "" }];
    const { act, user } = show({ ...EDGE, requirements, delegate: SHA, wake: 3, paused: true });
    await user.click(button(/They talk about/));
    expect(off("Save")).toBe(true);
    await user.type(screen.getByRole("textbox"), " page");
    expect(screen.getByText("After this change you decide on reviews again and Claude isn’t woken any more and the line is on again.")).toBeTruthy();
    await user.click(button("Save"));
    expect(act).toHaveBeenCalledWith({ op: "link", requirements, from: "a", to: "b", both: true, topic: "Sign-in page", delegate: null });
  });
  it("cancels what is on its way only once it is ticked", async () => {
    const { act, user } = show(EDGE, room({ items: [asked] }));
    await user.click(button(/Who can write/));
    await user.click(screen.getByRole("radio", { name: /Only “Help page”/ }));
    expect(off("Save")).toBe(true);
    await user.click(screen.getByRole("checkbox", { name: "Cancel the message that is on its way" }));
    await user.click(button("Save"));
    expect(act).toHaveBeenCalledWith({ op: "link", from: "a", to: "b", both: false, topic: "Sign-in", delegate: null });
  });
  it("lets a chat decide only for a whole commit, as the end that gets the request", async () => {
    const { act, user } = show(EDGE);
    await user.click(button(/Who decides/));
    await user.click(screen.getByRole("radio", { name: /“Help page”/ }));
    await user.type(screen.getByRole("textbox"), "abc");
    expect(off("Save")).toBe(true);
    await user.clear(screen.getByRole("textbox"));
    await user.type(screen.getByRole("textbox"), SHA);
    await user.click(button("Save"));
    expect(act).toHaveBeenCalledWith({ op: "link", from: "b", to: "a", both: true, topic: "Sign-in", delegate: SHA });
  });
  it("takes the decision back without touching the link", async () => {
    const { act, user } = show({ ...EDGE, delegate: SHA });
    await user.click(button(/Who decides/));
    expect(screen.getByRole("radio", { name: /^You/ })).toHaveProperty("checked", false);
    await user.click(screen.getByRole("radio", { name: /^You/ }));
    await user.click(button("Save"));
    expect(act).toHaveBeenCalledWith({ op: "revoke", id: "e" });
  });
  it("offers no chat that decides, nor waking, where Connect doesn't", async () => {
    const { user } = show(EDGE, room({ nodes: [peer("a", "Claude", { trial: true }), peer("b", "Codex")] }));
    expect(screen.queryByRole("button", { name: /Wake Claude/ })).toBeNull();
    await user.click(button(/Who decides/));
    expect(screen.getAllByRole("radio")).toHaveLength(1);
  });
  it("wakes Claude only after saying what it uses, and removes only when pressed twice", async () => {
    const { act, onClose, user } = show(EDGE);
    await user.click(button(/Wake Claude/));
    expect(act).not.toHaveBeenCalled();
    expect(screen.getByText(/use your plan/)).toBeTruthy();
    await user.click(button("Wake Claude for reviews"));
    expect(act).toHaveBeenLastCalledWith({ op: "wake", id: "e", enabled: true });
    await user.click(await screen.findByRole("button", { name: "Remove the link…" }));
    await user.click(button("Remove the link"));
    expect(act).toHaveBeenLastCalledWith({ op: "unlink", id: "e" });
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });
});
