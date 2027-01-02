import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { WALL_PAGES, WALL_SUBS, type WallPlace, type WallSubId } from "../../lib/wallSettings";
import { machineWords } from "../../lib/platform";
import { CBtn, MoreMenu, Page, PageHeader, Row, RowNote, RowValue, type MenuItem } from "../ux";

/** Card 6.4: what the pages of the Wall's Settings share. Where the person is
 *  belongs to the surface (`WallSettings`); a page asks it to go elsewhere. */
export interface WallSettingsNav {
  place: WallPlace;
  /** Goes there, after the question an unsaved change asks. */
  go: (place: WallPlace) => void;
  /** Where the open page's own ⋯ is drawn: on the line that says where you are. */
  menuAt: HTMLElement | null;
}

export const WallSettingsNavContext = createContext<WallSettingsNav | null>(null);

export function useWallNav(): WallSettingsNav {
  const nav = useContext(WallSettingsNavContext);
  if (!nav) throw new Error("a Wall settings page outside WallSettings");
  return nav;
}

/** A page, or the place inside it that is open, under its own name. */
export function WallPage({ children }: { children: ReactNode }) {
  const { place } = useWallNav();
  const words = place.sub ? WALL_SUBS[place.sub] : WALL_PAGES[place.page];
  return (
    <Page>
      <PageHeader title={words.label} lede={words.lede} />
      {children}
    </Page>
  );
}

export function PageMenu({ items, label }: { items: MenuItem[]; label: string }) {
  const { menuAt } = useWallNav();
  return menuAt && items.length > 0 ? createPortal(<MoreMenu label={label} items={items} />, menuAt) : null;
}

/** One line that stands for what is behind it. */
export function GoRow({
  to,
  label,
  hint,
  value,
  press = "Change…",
}: {
  to: WallSubId;
  label?: string;
  hint?: ReactNode;
  value?: string;
  press?: string;
}) {
  const { place, go } = useWallNav();
  const words = label ?? WALL_SUBS[to].label;
  return (
    <Row
      kind="procedure"
      label={machineWords(words)}
      hint={hint ?? WALL_SUBS[to].lede}
      action={
        <CBtn aria-label={`${words}: ${press}`} onClick={() => go({ page: place.page, sub: to })}>
          {press}
        </CBtn>
      }
    >
      {value && <RowValue>{value}</RowValue>}
    </Row>
  );
}

/** Rows that change only this computer, on a page others may share. */
export function ThisMac({ children }: { children: ReactNode }) {
  return <RowNote text="· This Mac">{children}</RowNote>;
}
