import type { ComponentProps } from "react";
import { Sheet } from "../ux";

/** The app's `Sheet` in the Wall's look: focus, Esc, Tab and scrolling are
 *  its own, and only the colours and corners change (wall.css). Its buttons
 *  are `WallButton`s; the filled one, if any, is the screen's one. */
export function WallSheet(props: ComponentProps<typeof Sheet>) {
  return (
    <div className="wall wall-sheet">
      <Sheet {...props} />
    </div>
  );
}
