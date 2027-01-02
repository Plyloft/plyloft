import { Icon } from "../ux";

/** A row that opens and closes what comes after it. */
export function WallFold({ label, value, open, onToggle, tour }: { label: string; value?: string; open: boolean; onToggle: () => void; tour?: string }) {
  return (
    <button type="button" className="wall-row wall-fold" aria-expanded={open} data-ply-tour={tour} onClick={onToggle}>
      <Icon name="expand" size="sm" />
      <span className="wall-row-text">{label}</span>
      {value && <span className="wall-row-value">{value}</span>}
    </button>
  );
}
