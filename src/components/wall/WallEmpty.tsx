import type { ReactNode } from "react";

/** A Wall with nothing on it: one calm sentence in the middle of the page, and
 *  the one press that changes it. */
export function WallEmpty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="wall-empty">
      <p>{children}</p>
      {action}
    </div>
  );
}
