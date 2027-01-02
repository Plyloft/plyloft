import type { ReactNode } from "react";
import type { WallState } from "./wallState";

const MARKS: Record<WallState, string> = {
  "needs-you": "wall-mark wall-mark--needs-you",
  working: "wall-mark wall-mark--working",
  ready: "wall-mark wall-mark--ready",
  quiet: "wall-mark wall-mark--quiet",
};
const SHAPES: Record<WallState, ReactNode> = {
  "needs-you": <circle cx="7" cy="7" r="3.6" />,
  working: <circle cx="7" cy="7" r="4.6" strokeDasharray="19 10" />,
  ready: <path d="M2.5 7.5 5.6 10.5 11.5 3.8" />,
  quiet: <circle cx="7" cy="7" r="4.2" />,
};

/** A state as a shape. Beside its words it stays silent for screen readers;
 *  alone, it needs `label`. */
export function StateMark({ state, label }: { state: WallState; label?: string }) {
  return (
    <svg
      viewBox="0 0 14 14"
      className={MARKS[state]}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      {SHAPES[state]}
    </svg>
  );
}
