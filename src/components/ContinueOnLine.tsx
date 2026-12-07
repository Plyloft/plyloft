import type { Tile as TileT } from "../store/tileStore";
import { CBtn } from "./ux";
import { continueOrResume, useTileContinueOn } from "../store/continueOnActions";
import { useClaudeAccountRows } from "../store/claudeAccountsStore";
import { continueOnLabel, tryAgainLabel } from "../lib/continueOn";

/**
 * 1.180.0 (E5): under a Claude tile's header, what Continue on {name} is
 * doing (S13) or why it stopped part way: S17 (nothing was moved; the tile
 * offers Continue on {from}; also S15, S45 or S55 found once the old session
 * was already ended) or S18 (Claude on the target didn't open the
 * conversation; Try {to} again, or Continue on {from}). Gone with the next
 * press or a restart (a new tile has none).
 */
export function ContinueOnLine({ tile }: { tile: TileT }) {
  const state = useTileContinueOn(tile.id);
  const rows = useClaudeAccountRows();
  if (!state) return null;
  if (state.working) {
    return (
      <div className="ux-tile-start-failed" role="status" data-ply-continue-on="working">
        <span>{state.working}</span>
      </div>
    );
  }
  const failed = state.failed;
  if (!failed) return null;
  // On the tile's own account (Try {to} again; the way back after S17) this
  // resumes the conversation there; on another it is a Continue on.
  const press = (side: typeof failed.from) => void continueOrResume(tile, side, rows ?? [], failed.conversationId);
  // Only one button when both would name the same account.
  const retry = failed.retry && failed.retry.account !== failed.from.account ? failed.retry : undefined;
  return (
    <div className="ux-tile-start-failed" role="status" data-ply-continue-on="failed">
      <span className="ux-tile-start-failed-dot" aria-hidden="true" />
      <span>{failed.words}</span>
      {retry && (
        <CBtn tone="quiet" onClick={() => press(retry)}>
          {tryAgainLabel(retry.name)}
        </CBtn>
      )}
      <CBtn tone="accent" onClick={() => press(failed.from)}>
        {continueOnLabel(failed.from.name)}
      </CBtn>
    </div>
  );
}
