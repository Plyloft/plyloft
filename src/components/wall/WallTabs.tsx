import { useRef, type KeyboardEvent } from "react";

export interface WallTabItem<T extends string> {
  id: T;
  label: string;
}

/** A choice of views. Arrow keys, Home and End move and choose, as one stop
 *  for Tab. */
export function WallTabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
  size = "bar",
  panelId,
}: {
  /** What is being chosen, for screen readers. */
  label: string;
  tabs: readonly WallTabItem<T>[];
  value: T;
  /** `by` the arrows, the keyboard stays on the tabs. */
  onChange: (id: T, by: "press" | "arrows") => void;
  /** `bar` in the top bar, `small` in a tile's or a chat's header. */
  size?: "bar" | "small";
  /** The id of the element the tabs switch. */
  panelId?: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // From the tab the keyboard is on: one may be a stop without being chosen.
    const all = [...(list.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
    const on = all.indexOf(document.activeElement as HTMLElement);
    const at = on >= 0 ? on : tabs.findIndex((t) => t.id === value);
    const last = tabs.length - 1;
    const next = {
      ArrowRight: at === last ? 0 : at + 1,
      ArrowLeft: at <= 0 ? last : at - 1,
      Home: 0,
      End: last,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    onChange(tabs[next].id, "arrows");
    all[next]?.focus();
  };
  return (
    <div
      ref={list}
      role="tablist"
      aria-label={label}
      className={size === "small" ? "wall-tabs wall-tabs--small" : "wall-tabs"}
      onKeyDown={onKeyDown}
    >
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={t.id === value}
          aria-controls={panelId}
          tabIndex={t.id === value ? 0 : -1}
          data-label={t.label}
          className="wall-tab"
          onClick={() => onChange(t.id, "press")}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
