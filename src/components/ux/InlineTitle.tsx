import { useState } from "react";
import { useSteady } from "../../hooks/useSteady";
import { noCorrection } from "../../lib/noCorrection";

/** UX-6.2: a page's title, edited in place (Enter or blur saves, Esc puts
 *  it back). Read-only, it is the words only. `hint` names the press. */
export function InlineTitle({
  label,
  hint,
  value,
  readOnly,
  onChange,
  onCommit,
  onRevert,
}: {
  label: string;
  hint: string;
  value: string;
  readOnly: boolean;
  onChange: (next: string) => void;
  onCommit: () => void;
  onRevert: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const open = useSteady(editing);
  if (readOnly || !open) {
    return readOnly ? (
      <span>{value}</span>
    ) : (
      <button
        type="button"
        className="ux-card-title"
        title={hint}
        onClick={() => setEditing(true)}
      >
        {value}
      </button>
    );
  }
  return (
    <input
      {...noCorrection}
      className="ux-card-title-input"
      aria-label={label}
      autoFocus
      onFocus={() => setEditing(true)}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onBlur={() => {
        onCommit();
        setEditing(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          (e.target as HTMLInputElement).blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onRevert();
          setEditing(false);
        }
      }}
    />
  );
}
