import { useId, type ReactNode } from "react";
import { StateMark } from "./StateMark";
import type { WallState } from "./wallState";

/** A list of `WallRow`s with a line between them. */
export function WallRows({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ul className="wall-rows" aria-label={label}>
      {children}
    </ul>
  );
}

/** Under the Wall's tiles: a name and its rows, each with its one button. */
export function WallPart({ name, children }: { name: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="wall-part" aria-labelledby={id}>
      <h3 id={id}>{name}</h3>
      <WallRows label={name}>{children}</WallRows>
    </section>
  );
}

export interface WallRowProps {
  label: string;
  /** A second line under the label, which then reads as a title. */
  detail?: string;
  /** Why something of it can't be done, small under the label. */
  note?: string;
  /** It shows more, and is none of the list's things. */
  quiet?: boolean;
  /** When, in a column of its own before the label. */
  time?: string;
  /** What it is set to, or how many, on the right. */
  value?: string;
  /** The mark, and its words for screen readers where the row has none. */
  mark?: { state: WallState; words?: string };
  /** All of a label that is cut. */
  title?: string;
  /** The one being shown now. */
  current?: boolean;
  onPress?: () => void;
  /** It can't be pressed now: `detail` says why. */
  disabled?: boolean;
  /** Its place in a team: a task, or one that starts after the one above. */
  place?: "lane" | "after";
  /** Its tour anchor. */
  tour?: string;
  /** A small button at its end, seen under the mouse and from the keyboard. */
  action?: ReactNode;
}

export function WallRow({ label, detail, note, quiet, time, value, mark, title, current, onPress, disabled, tour, place, action }: WallRowProps) {
  const inside = (
    <>
      {mark && <StateMark state={mark.state} label={mark.words} />}
      {time && <span className="wall-row-time" data-long={time.length > 5 || undefined}>{time}</span>}
      <span className={detail ? "wall-row-text wall-row-text--titled" : "wall-row-text"}>
        <span dir="auto">{label}</span>
        {(detail || note) && <span dir="auto">{detail || note}</span>}
      </span>
      {value && <span className="wall-row-value">{value}</span>}
    </>
  );
  const shown = current ? "true" : undefined;
  return (
    <li data-place={place}>
      {onPress ? (
        <button type="button" className="wall-row" data-quiet={quiet || undefined} title={title} disabled={disabled} data-ply-tour={tour} aria-current={shown} onClick={onPress}>
          {inside}
        </button>
      ) : (
        <div className="wall-row" title={title} aria-current={shown}>
          {inside}
        </div>
      )}
      {action && <span className="wall-row-act">{action}</span>}
    </li>
  );
}
