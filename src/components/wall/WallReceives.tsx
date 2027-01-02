import { useId } from "react";

/** Who receives what, a company on each row: always whole and in sight. */
export function WallReceives({ rows }: { rows: readonly { who: string; what: string }[] }) {
  const id = useId();
  return (
    <div className="wall-receives">
      <p id={id}>Who receives what</p>
      <dl aria-labelledby={id}>
        {rows.map((r, i) => <div key={i}><dt>{r.who}</dt><dd>{r.what}</dd></div>)}
      </dl>
    </div>
  );
}

/** What is there for who wants to read it, one thing a line. */
export function WallLines({ lines }: { lines: readonly string[] }) {
  return <ul className="wall-lines">{lines.map((l) => <li key={l}>{l}</li>)}</ul>;
}
