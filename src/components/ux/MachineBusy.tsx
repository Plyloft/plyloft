import { useLayoutEffect, useRef } from "react";
import "./machineCpu.css";

/** The one quiet line under *Computer CPU* while the computer is busy. With
 *  `onOpen` it goes to the session it names. `onLost`: it went, or stopped
 *  being a button, with the keyboard on it. */
export function MachineBusy({ what, who, uses, title, onOpen, onLost }: {
  what: string;
  who: string;
  uses: string;
  title: string;
  onOpen?: () => void;
  onLost: () => void;
}) {
  const words = (
    <>
      <span>{what}</span>
      <span className="ux-machine-busy-who">{who}</span>
      <span>{uses}</span>
    </>
  );
  if (!onOpen) return <div className="ux-machine-busy" title={title}>{words}</div>;
  return <Pressed title={title} onOpen={onOpen} onLost={onLost}>{words}</Pressed>;
}

function Pressed({ title, onOpen, onLost, children }: { title: string; onOpen: () => void; onLost: () => void; children: React.ReactNode }) {
  const button = useRef<HTMLButtonElement>(null);
  const lost = useRef(onLost);
  lost.current = onLost;
  useLayoutEffect(() => {
    const it = button.current;
    // Before the button leaves the page, so it still has the keyboard.
    return () => {
      if (it && it.ownerDocument.activeElement === it) lost.current();
    };
  }, []);
  return (
    <button ref={button} type="button" className="ux-machine-busy" title={title} onClick={onOpen}>
      {children}
    </button>
  );
}
