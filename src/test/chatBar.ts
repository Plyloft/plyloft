import { headerOf } from "../lib/tileHeader";

const tileEl = (id: string) => document.querySelector<HTMLElement>(`[data-tile-id="${id}"]`)!;
/** The row of a chat open on the Wall, in the page's bar or over its tile. */
export const barOf = (id: string): HTMLElement => headerOf(tileEl(id))!;
export const moreOf = (id: string): HTMLElement => barOf(id).querySelector<HTMLElement>("[data-chat-more]")!;
/** What its ⋯ offers now; the menu closes again. */
type Presses = { click: (el: Element) => Promise<void>; keyboard: (keys: string) => Promise<void> };
export async function offersOf(user: Presses, id: string): Promise<string[]> {
  await user.click(moreOf(id));
  const said = [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].map((m) => m.textContent ?? "");
  await user.keyboard("{Escape}");
  return said;
}
/** One after the other, in the lists they open. */
export async function choose(user: Presses, id: string, ...names: (string | RegExp)[]): Promise<void> {
  await user.click(moreOf(id));
  for (const name of names) {
    const items = [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
    const item = items.find((m) => (typeof name === "string" ? m.textContent === name : name.test(m.textContent ?? "")));
    if (!item) throw new Error(`no ${String(name)} in the ⋯: ${items.map((m) => m.textContent).join(", ")}`);
    await user.click(item);
  }
}
/** The chats of its team, as its ⋯ lists them. */
export async function matesOf(user: Presses, id: string): Promise<string[]> {
  await choose(user, id, /^Chats of the team/);
  const said = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].map((m) => m.textContent ?? "");
  await user.keyboard("{Escape}");
  return said;
}
