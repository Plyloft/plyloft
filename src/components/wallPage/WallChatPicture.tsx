import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { pictureUrl } from "../../lib/pictures";
import { pictureComing, pictureGone, pictureUnread } from "../../lib/wallChatFiles";
import { WallButton, WallSheet } from "../wall";

type Shown = { url: string } | { why: "gone" | "unread" | "slow" } | null;
/** The system may be asking the person if it can be read. */
const SLOW_MS = 1000;
const WORDS = { gone: pictureGone, unread: pictureUnread, slow: pictureComing };

/** Its address while this is drawn. `wanted` false: not read yet. */
function usePicture(path: string, small: boolean, wanted: boolean): Shown {
  const [shown, setShown] = useState<Shown>(null);
  useEffect(() => {
    if (!wanted) return;
    let over = false;
    let mine: string | null = null;
    const slow = window.setTimeout(() => setShown((was) => was ?? { why: "slow" }), SLOW_MS);
    pictureUrl(path, small).then(
      (url) => {
        clearTimeout(slow);
        if (over) return URL.revokeObjectURL(url);
        mine = url;
        setShown({ url });
      },
      (e) => {
        clearTimeout(slow);
        if (!over) setShown({ why: e === "gone" ? "gone" : "unread" });
      },
    );
    return () => {
      over = true;
      clearTimeout(slow);
      if (mine) URL.revokeObjectURL(mine);
      setShown(null);
    };
  }, [path, small, wanted]);
  return shown;
}

/** A picture that went with a message: small, and whole once pressed. */
export function WallChatPicture({ path, name }: { path: string; name: string }) {
  const at = useRef<HTMLDivElement | null>(null);
  const [near, setNear] = useState(false);
  const [open, setOpen] = useState(false);
  const shown = usePicture(path, true, near);
  // A long chat reads only the ones that are looked at.
  useEffect(() => {
    if (!at.current || typeof IntersectionObserver === "undefined") return setNear(true);
    const seen = new IntersectionObserver((all) => {
      if (all.some((e) => e.isIntersecting)) {
        setNear(true);
        seen.disconnect();
      }
    }, { rootMargin: "400px" });
    seen.observe(at.current);
    return () => seen.disconnect();
  }, []);
  if (shown && "why" in shown) return <small>{WORDS[shown.why](name)}</small>;
  return (
    <div ref={at} className="wall-chat-picture">
      {shown && (
        <WallButton look="quiet" aria-label={`Open ${name}`} title={name} onClick={() => setOpen(true)}>
          <img src={shown.url} alt="" draggable={false} />
        </WallButton>
      )}
      {open && <Whole path={path} name={name} onClose={() => setOpen(false)} />}
    </div>
  );
}

function Whole({ path, name, onClose }: { path: string; name: string; onClose: () => void }) {
  const shown = usePicture(path, false, true);
  // Over the whole window, not in the chat; and a press in it isn't one there.
  return createPortal(
    <div onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
      <WallSheet title={name} size="wide" onClose={onClose} actions={<WallButton onClick={onClose}>Close</WallButton>}>
        <div className="wall-chat-whole">
          {shown && ("why" in shown ? <p>{WORDS[shown.why](name)}</p> : <img src={shown.url} alt={name} />)}
        </div>
      </WallSheet>
    </div>,
    document.body,
  );
}
