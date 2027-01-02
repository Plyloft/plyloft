// The Wall's bar stays on one line, whatever a team's goal is: its name is cut
// short and is whole in the tooltip. jsdom lays nothing out, so the sheet is
// read; the widths were looked at in a browser.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { ModeHeader } from "../components/ModeHeader";
import { useWorkspaces } from "../store/workspaceStore";
import { act, renderUi, screen } from "./render";

const css = ["src/App.css", "src/components/wallPage/wallPage.css"].map((f) => readFileSync(f, "utf8")).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
const rule = (selector: string) => {
  const at = css.indexOf(`\n${selector} {`);
  return at < 0 ? "" : css.slice(at, css.indexOf("}", at));
};

it("cuts a team's long name short, whole in its tooltip", () => {
  act(() => useWorkspaces.setState({ workspaces: [{ id: "w", name: "Shop" } as never], activeId: "w" }));
  const goal = "write the long welcome text of the first page, then check every link";
  renderUi(<ModeHeader mode="wall" workspaceId="w" title={null} trail={[goal]} onModeCrumb={() => {}} />);
  expect([screen.getByText(goal).title, screen.getByText("Shop").title]).toEqual([goal, "Shop"]);
  expect(rule(".wall-page-bar .ux-crumbs")).toMatch(/flex-wrap:\s*nowrap/);
  expect(rule(".wall-page-bar .ux-crumb > :is(span, button)")).toMatch(/text-overflow:\s*ellipsis/);
  expect(rule(".wall-waiting-words")).toMatch(/white-space:\s*nowrap/);
});

it("leaves room for the keyboard's ring around the way back", () => {
  const crumbs = rule(".wall-page-bar .ux-crumbs");
  expect(crumbs).toMatch(/overflow:\s*hidden/);
  expect(crumbs).toMatch(/[^-]padding:\s*calc\(var\(--focus-w\) \+ var\(--focus-offset\)\)/);
});
