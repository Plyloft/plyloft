import { useEffect, useState } from "react";
import { machineCpuPercent } from "../lib/machineCpuIpc";
import "./ux/machineCpu.css";

const refreshMs = 3000;

/** One reader in the shared sidebar, independent of warmed workspace count.
 *  `beside`: the figure of the open list next to it, so both are of the same
 *  seconds. */
export function MachineCpu({ beside = null }: { beside?: number | null }) {
  const [read, setPercent] = useState<number | null>(null);
  const percent = beside ?? read;
  useEffect(() => {
    let generation = 0;
    let timer: number | undefined;
    let pending = false;
    let completed = 0;

    function refresh() {
      if (document.hidden) return;
      const start = Date.now();
      if (start - completed >= 2 * refreshMs || start < completed) setPercent(null);
      if (pending) return;
      pending = true;
      const id = generation;
      void machineCpuPercent().catch(() => null).then((value) => {
        pending = false;
        if (id !== generation || document.hidden) return;
        completed = Date.now();
        const age = completed - start;
        setPercent(age >= 0 && age < refreshMs && value !== null &&
          Number.isInteger(value) && value >= 0 && value <= 100 ? value : null);
      });
    }

    function visibility() {
      generation++;
      window.clearInterval(timer);
      setPercent(null);
      if (!document.hidden) {
        refresh();
        timer = window.setInterval(refresh, refreshMs);
      }
    }

    visibility();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      generation++;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);

  return (
    <div
      className="ux-machine-cpu"
      role={percent === null ? "img" : "meter"}
      aria-label={percent === null ? "Computer CPU unavailable" : "Computer CPU"}
      aria-valuenow={percent ?? undefined}
      aria-valuemin={percent === null ? undefined : 0}
      aria-valuemax={percent === null ? undefined : 100}
      title={percent === null
        ? "No recent CPU reading available"
        : "CPU use across all apps on this computer"}
    >
      <span>Computer CPU</span>
      <span className="ux-machine-cpu-track" aria-hidden="true">
        {percent !== null && <span style={{ width: percent + "%" }} />}
      </span>
      <span className="ux-machine-cpu-value">
        {percent === null ? "—" : percent + "%"}
      </span>
    </div>
  );
}
