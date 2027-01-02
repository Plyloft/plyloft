import type { ReactNode, Ref } from "react";
import type { TourAnchor } from "../../lib/tutorial/manifest";
import { needYou } from "../../lib/needsYou";
import { Icon } from "../ux/Icon";
import type { MenuTrigger } from "../ux/MoreMenu";
import { StateMark } from "./StateMark";

/** Places that belong together, one under the other. */
export function WallGroup({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div className="wall-group" role={label ? "group" : undefined} aria-label={label}>
      {children}
    </div>
  );
}

export interface WallPlaceProps {
  label: string;
  /** How many, on the right; `needsYou`: they wait for the person, and carry
   *  the mark that says so. */
  count?: number;
  needsYou?: boolean;
  /** A word on the right instead ("New"). */
  note?: string;
  current?: boolean;
  quiet?: boolean;
  disabled?: boolean;
  title?: string;
  tour?: TourAnchor;
  onPress?: () => void;
  /** Whether what is under it shows: it opens and closes that. */
  expanded?: boolean;
  /** The place is a menu: what `MoreMenu` gives its trigger. */
  menu?: MenuTrigger["props"];
  ref?: Ref<HTMLButtonElement>;
}

/** A place in the sidebar: one word, one press. */
export function WallPlace({ label, count = 0, needsYou, note, current, quiet, disabled, title, tour, onPress, expanded, menu, ref }: WallPlaceProps) {
  return (
    <button
      ref={ref}
      type="button"
      className={quiet ? "wall-place wall-place--quiet" : "wall-place"}
      aria-current={current ? "page" : undefined}
      aria-expanded={expanded}
      aria-label={needsYou && count > 0 ? `${label}, ${needYou(count)}` : undefined}
      disabled={disabled}
      title={title}
      data-ply-tour={tour}
      onClick={onPress}
      {...menu}
    >
      <span>{label}</span>
      {count > 0 && needsYou && <StateMark state="needs-you" />}
      {count > 0 && <span className="wall-place-count">{count}</span>}
      {note && <span className="wall-place-count">{note}</span>}
      {expanded !== undefined && <Icon name={expanded ? "expand" : "opens"} size="sm" />}
    </button>
  );
}
