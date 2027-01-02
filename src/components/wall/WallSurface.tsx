import type { HTMLAttributes } from "react";

/** The ground every piece stands on: the Wall's tokens exist only inside it.
 *  A menu drawn in a portal needs one of its own (`WallSheet` has it). */
export function WallSurface(props: Omit<HTMLAttributes<HTMLDivElement>, "className">) {
  return <div {...props} className="wall" />;
}
