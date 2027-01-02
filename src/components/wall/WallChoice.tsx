/** One answer to pick from a few, in a tile: pressing it only selects. */
export function WallChoice({ name, label, more, checked, disabled, onPick }: { /** The group it is in. */ name: string; label: string; more?: string; checked: boolean; disabled?: boolean; onPick: () => void }) {
  return (
    <label className="wall-choice" dir="auto">
      <input type="radio" className="wall-choice-mark" name={name} checked={checked} disabled={disabled} onChange={onPick} />
      <span className="wall-choice-words">
        <span>{label}</span>
        {more && <span className="wall-choice-more">{more}</span>}
      </span>
    </label>
  );
}
