import type { TourAnchor } from "../../lib/tutorial/manifest";
import type { MenuItem } from "../ux";
import { WallFold, WallRow, WallRows } from "../wall";

/** One of the page's three closed rows. What it opens comes after it. */
export function SimpleRow({ name, label, value, open, onToggle, tour }: { name: "checks" | "request" | "else"; label: string; value?: string; open: boolean; onToggle: () => void; tour?: TourAnchor }) {
  return (
    <h2 className="wall-card-row" data-card-row={name} data-open={open || undefined}>
      <WallFold label={label} value={value} open={open} onToggle={onToggle} tour={tour} />
    </h2>
  );
}

/** Every press of the card's ⋯, and `first`, as rows under their headings. */
export function SimpleActions({ first, items }: { first: readonly { label: string; tour?: TourAnchor; onPress: () => void }[]; items: readonly MenuItem[] }) {
  const groups: { heading: string; rows: Exclude<MenuItem, "divider" | { heading: string }>[] }[] = [];
  for (const it of items) {
    if (it === "divider") continue;
    if ("heading" in it) groups.push({ heading: it.heading, rows: [] });
    else (groups[groups.length - 1] ?? groups[groups.push({ heading: "Card", rows: [] }) - 1]).rows.push(it);
  }
  return (
    <div className="wall-card-actions">
      <WallRows label="The work">
        {first.map((r) => <WallRow key={r.label} label={r.label} tour={r.tour} onPress={r.onPress} />)}
      </WallRows>
      {groups.map(({ heading, rows }) => (
        <section key={heading}>
          <h3>{heading}</h3>
          <WallRows label={heading}>
            {rows.map((r) => <WallRow key={r.label} label={r.label} title={r.title ?? r.hint} detail={r.disabled ? r.hint : undefined} disabled={r.disabled} onPress={r.onSelect} />)}
          </WallRows>
        </section>
      ))}
    </div>
  );
}

/** The press of the open row `target` is on or in: what a row opens comes after
 *  it, up to the next row. Null where that row is closed, or there is none. */
export function openRowAround(target: HTMLElement | null): HTMLElement | null {
  const inRow = target?.closest<HTMLElement>("[data-card-row]");
  for (let at: Element | null | undefined = inRow ?? target; at; at = at.previousElementSibling ?? at.parentElement) {
    if (at.matches("[data-ply-card-host]")) return null;
    if (at.matches("[data-card-row]")) return at.matches("[data-open]") ? at.querySelector<HTMLElement>("button") : null;
  }
  return null;
}
