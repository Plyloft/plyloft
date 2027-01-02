import type { ReactNode } from "react";
import { WallButton, WallGrid, WallRow, WallRows, WallSurface, WallTile } from "../components/wall";

const MIN = 60_000;
const none = () => {};
const LONG = "Fix the dates in the calendar when the week starts on Sunday and the month has five weeks in it, too";

function Narrow({ width, children }: { width: number; children: ReactNode }) {
  return <div style={{ width, border: "1px solid var(--wall-line)" }}>{children}</div>;
}

/** Hard cases, for tests and screenshots only: long, cut, narrow, disabled. */
export function WallCases() {
  return (
    <WallSurface style={{ height: "100vh", overflow: "auto" }}>
      <WallGrid label="Hard cases">
        <WallTile name={LONG} state="working" time={{ forMs: 65 * MIN }} ai="Claude" account="studio-with-a-long-name@work" onOpen={none} />
        <WallTile name={LONG} state="working" ai="Claude" account="studio-with-a-long-name@home" />
        <WallTile
          name="A long quiet sentence"
          state="quiet"
          stateWords="Not checked yet"
          say="All the tests pass, the calendar now starts on the right day in every country, and the months with five weeks keep their last row even in a very small window on an old computer."
          ai="Codex"
          account={null}
          onOpen={none}
          actions={<WallButton>Check it</WallButton>}
        />
        <WallTile name="Paused" state="quiet" stateWords="Paused" time={{ agoMs: 65 * MIN }} ai="Codex" onOpen={none} />
        <WallTile
          name="Buttons"
          state="needs-you"
          say="Which one?"
          onOpen={none}
          actions={
            <>
              <WallButton>Let them try once more with everything the review found</WallButton>
              <WallButton disabled>Ship it</WallButton>
              <WallButton look="quiet" disabled>
                Stop
              </WallButton>
              <WallButton look="quiet">Not now</WallButton>
            </>
          }
        />
      </WallGrid>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 16, padding: 16 }}>
        <Narrow width={240}>
          <WallTile
            name={LONG}
            state="needs-you"
            ai="Claude"
            account="Work"
            say="Should people stay signed in?"
            onOpen={none}
            actions={<WallButton>Let them try once more with everything the review found</WallButton>}
          />
        </Narrow>
        <div style={{ width: 420 }}>
          <WallRows label="Row values">
            <WallRow label="How it was checked" value="1 check, 1 review" onPress={none} />
            <WallRow label="What you asked" value="Let people save a note as a PDF, with the title on top and the date at the bottom" onPress={none} />
            <WallRow label="Shown now" detail="Working · 4 min" mark={{ state: "working", words: "Working" }} current onPress={none} />
            <WallRow label="Started" value="Today, 9:41" />
          </WallRows>
        </div>
      </div>
    </WallSurface>
  );
}
