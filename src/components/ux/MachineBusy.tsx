import "./machineCpu.css";

/** The one quiet line under *Computer CPU* while the computer is busy. With
 *  `onOpen` it goes to the session it names. */
export function MachineBusy({ what, who, title, onOpen }: { what: string; who: string; title: string; onOpen?: () => void }) {
  const words = (
    <>
      <span>{what}</span>
      <span className="ux-machine-busy-who">{who}</span>
    </>
  );
  if (!onOpen) return <div className="ux-machine-busy" title={title}>{words}</div>;
  return (
    <button type="button" className="ux-machine-busy" title={title} onClick={onOpen}>
      {words}
    </button>
  );
}
