import type { Tile as TileT } from "../store/tileStore";
import { CBtn } from "./ux";
import { continueOn, useTileContinueOn } from "../store/continueOnActions";
import { tileNow } from "../store/tileRestart";
import { useClaudeAccountRows } from "../store/claudeAccountsStore";
import { continueOnLabel, tryAgainLabel } from "../lib/continueOn";

/**
 * 1.180.0 (E5): under a Claude tile's header, what Continue on {name} is
 * doing (S13) or why it stopped part way: S17 (nothing was moved; the tile
 * offers Continue on {from}) or S18 (Claude on the target didn't open the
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
  const press = (side: typeof failed.from) => void continueOn(tileNow(tile.id) ?? tile, side, rows ?? []);
  const retry = failed.retry;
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
