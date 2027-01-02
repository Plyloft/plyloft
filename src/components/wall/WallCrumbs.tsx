/** Where a page is, in words; each one but the last is pressed to go there.
 *  `to` null: a name that is no place of its own. */
export function WallCrumbs({ path, hidden = false }: { path: readonly { name: string; to: (() => void) | null }[]; hidden?: boolean }) {
  return (
    <nav aria-label="Where you are" hidden={hidden}>
      {path.map(({ name, to }, i) => (
        <span key={`${i}:${name}`}>
          {i > 0 && <span aria-hidden> › </span>}
          {to ? (
            <button type="button" className="wall-crumb" onClick={to}>
              {name}
            </button>
          ) : (
            <span aria-current={i === path.length - 1 ? "page" : undefined}>{name}</span>
          )}
        </span>
      ))}
    </nav>
  );
}
