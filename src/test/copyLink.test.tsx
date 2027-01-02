// Restore the link: one press beside "This copy's link to its project has
// changed", in a toast and in an error block; the mark is never shown.
import { beforeEach, describe, expect, it } from "vitest";
import { ErrorBlock } from "../components/ux/ErrorBlock";
import { retryCanHelp } from "../lib/errorButtons";
import { offerRestoreLink } from "../lib/copyLink";
import { pushErrorToast } from "../lib/errorToast";
import { plainError } from "../lib/plainError";
import { useToasts } from "../store/toastStore";
import { act, fireEvent, renderUi, screen, tauri, waitFor } from "./render";

const SAID = "This copy’s link to its project has changed, so Plyloft ran no Git in it.";
const MARKED = `PLY_COPY_LINK_V1:{"copy":"/p/.plyloft-worktrees/a"}\n${SAID}`;
const toasts = () => [...useToasts.getState().toasts, ...useToasts.getState().queue];

beforeEach(() => act(() => useToasts.setState({ toasts: [], queue: [] })));

describe("Restore the link", () => {
  it("is the toast's press, and says what happened", async () => {
    tauri().fixture("copy_link_restore", 1);
    act(() => void pushErrorToast("The review didn't open", `Couldn't read the copy: ${MARKED}`));
    const [toast] = toasts();
    expect(toast.body).toBe(SAID);
    expect(JSON.stringify(toast)).not.toContain("PLY_COPY_LINK");
    expect(toast.action?.label).toBe("Restore the link");
    act(() => toast.action?.onClick());
    await waitFor(() => expect(toasts().some((t) => t.title === "The link is restored")).toBe(true));
    expect(tauri().callsOf("copy_link_restore").map((c) => c.args)).toEqual([{ copy: "/p/.plyloft-worktrees/a" }]);
  });

  it("says how many, when a renamed project's copies were restored with it", async () => {
    tauri().fixture("copy_link_restore", 3);
    act(() => void pushErrorToast("The review didn't open", MARKED));
    act(() => toasts()[0].action?.onClick());
    await waitFor(() => expect(toasts().some((t) => t.title === "The links of 3 copies are restored")).toBe(true));
  });

  it("says why when it can't", async () => {
    tauri().fixture("copy_link_restore", () => Promise.reject("The project no longer has the Git data of this copy, so its link can't be restored."));
    renderUi(<ErrorBlock error={plainError("The review didn't open", MARKED)} />);
    expect(screen.getByText(SAID)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restore the link" }));
    await waitFor(() => expect(toasts().some((t) => t.title === "The link wasn't restored")).toBe(true));
  });

  it("is offered only for that failure, which isn't a folder with no repository", () => {
    act(() => offerRestoreLink("This session didn't start", "spawn claude ENOENT"));
    expect(toasts()).toHaveLength(0);
    act(() => offerRestoreLink("This session didn't start", MARKED));
    expect(toasts()).toHaveLength(1);
    expect(retryCanHelp(MARKED)).toBe(true);
    expect(retryCanHelp(`fatal: not a git repository: '${SAID}'`)).toBe(true);
  });
});
