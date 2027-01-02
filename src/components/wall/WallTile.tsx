import { useId, type HTMLAttributes, type ReactNode } from "react";
import { StateMark } from "./StateMark";
import { WallTileNameId } from "./WallButton";
import { wallSentence, wallStateLine, type WallState, type WallStateInput } from "./wallState";

/** Tiles side by side, sharing their lines. */
/** `hint`: what the keyboard can do here, for a screen reader, said once when
 *  it comes into the tiles. */
export function WallGrid({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const id = useId();
  return (
    <>
      <div className="wall-grid" role="group" aria-label={label} aria-describedby={hint ? id : undefined}>
        {children}
      </div>
      {hint && <p id={id} hidden>{hint}</p>}
    </>
  );
}

/** Among the tiles, one that is no chat and no card: nobody moves it. */
export function WallAside({ children }: { children: ReactNode }) {
  return <div className="wall-aside" data-wall-aside="">{children}</div>;
}

/** The state, its time and the sentence: see `WallStateInput`. With a sentence
 *  the state's words and time are left to screen readers (a `quiet` one's
 *  words are in the sentence itself); without one they take its place. */
export type WallTileProps = WallStateInput & {
  /** The chat, card or team. */
  name: string;
  /** What tells it from another with the same name, under it. */
  detail?: string;
  /** "Claude", "Codex", or "Team of 4". */
  ai?: string;
  /** The account's name, only when that AI has more than one. `null`: it has
   *  more than one and which isn't known, and the tooltip says so. */
  account?: string | null;
  /** Where it works, when that isn't the project's folder: "in its own copy".
   *  In the tooltip only: beside an account's name it would be cut. */
  where?: string;
  /** Opens it: the name becomes a button and the whole tile its target. */
  onOpen?: () => void;
  /** The item's `viewKey`, to find its tile in the page. */
  itemKey?: string;
  /** `WallButton`s. */
  actions?: ReactNode;
  /** Its ⋯, beside who does it: seen under the mouse and from the keyboard. */
  menu?: ReactNode;
  /** Whose it is, in the place of its mark: a colleague's, of which nothing
   *  more is known here. */
  initials?: string;
  /** What it asks, with its answers: it takes the place of the sentence. */
  question?: ReactNode;
  /** What it said at a moment of the replay, in the place of its sentence and
   *  its buttons, which keep their room. The mark of one that waits for the person stays. `just`: it has just changed. */
  replay?: { time: string; words: string; mark: WallState; just: boolean };
  /** What a file dropped on it does. */
  drop?: HTMLAttributes<HTMLElement>;
};

export function WallTile(props: WallTileProps) {
  const { name, detail, ai, account, where, onOpen, actions, menu, question, replay } = props;
  const waits = props.state === "needs-you";
  const id = useId();
  const nameId = `${id}-name`;
  const who = [ai, account].filter(Boolean).join(" · ");
  const whoInFull = [ai, account === null ? "account unknown" : account, where].filter(Boolean).join(" · ");
  // The mark says whose it is to the eye alone.
  const hidden = [props.initials && ai, account === null && "account unknown", where].filter(Boolean).join(" · ");
  const say = question ? null : wallSentence(props);
  const more = say && props.more;
  const about = [`${id}-state`, say && `${id}-say`, more && `${id}-more`].filter(Boolean).join(" ");
  const title = (
    <>
      <span className="wall-tile-title" dir="auto">{name}</span>
      {detail && " "}
      {detail && <span className="wall-tile-detail" dir="auto">{detail}</span>}
    </>
  );
  return (
    <article
      {...props.drop}
      className="wall-tile"
      data-wall-item={props.itemKey}
      data-replay={replay && "true"}
      data-just={replay?.just || undefined}
      data-waits={(replay && waits) || undefined}
      aria-labelledby={nameId}
      aria-describedby={about}
    >
      {/* One tooltip with both in full: either can be cut, and two accounts
          may differ only at the end. */}
      <div className="wall-tile-head" title={[name, detail, whoInFull].filter(Boolean).join("\n")}>
        <div className="wall-tile-name">
          {props.initials ? <span className="wall-tile-initials" aria-hidden="true">{props.initials}</span> : <StateMark state={!replay || waits ? props.state : replay.mark} />}
          <h3 id={nameId}>
            {onOpen ? (
              <button type="button" className="wall-tile-open" aria-describedby={about} onClick={onOpen}>
                {title}
              </button>
            ) : (
              title
            )}
          </h3>
        </div>
        {who && <p className="wall-tile-from">{who}</p>}
      </div>
      {menu && (
        <WallTileNameId.Provider value={nameId}>
          <div className="wall-tile-menu">{menu}</div>
        </WallTileNameId.Provider>
      )}
      {replay && (
        <div className="wall-tile-replay">
          <p className="wall-tile-say"><span className="wall-clock">{replay.time}</span> {replay.words}</p>
        </div>
      )}
      <p id={`${id}-state`} className={say || question ? "wall-unseen" : "wall-tile-say wall-tile-say--state"}>
        {wallStateLine(props)}
        {/* The tooltip's own words: no key and no screen reader opens it. */}
        {hidden && <span className="wall-unseen">{` · ${hidden}`}</span>}
      </p>
      {say && (
        <p id={`${id}-say`} className="wall-tile-say" dir="auto">
          {say}
        </p>
      )}
      {more && (
        <p id={`${id}-more`} className="wall-tile-more" dir="auto">
          {more}
        </p>
      )}
      {question && <div className="wall-tile-acts wall-tile-acts--question">{question}</div>}
      {actions && (
        <WallTileNameId.Provider value={nameId}>
          <div className="wall-tile-acts">{actions}</div>
        </WallTileNameId.Provider>
      )}
    </article>
  );
}
