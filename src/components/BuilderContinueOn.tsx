import type { KanbanCard } from "../ipc";
import { CBtn } from "./ux";
import { useClaudeAccountRows } from "../store/claudeAccountsStore";
import { useBuilder } from "../store/builderStore";
import { continueBuilderOn, continueOrResumeBuilder, useBuilderContinueOn } from "../store/builderContinueOnActions";
import { continueOnCardChoices } from "../lib/builderContinueOn";
import { isUndecided } from "../lib/buildBoth";
import { continueOnLabel, tryAgainLabel } from "../lib/continueOn";

/**
 * 1.180.0 (E6): on the card's usage-limit line, beside Start fresh on
 * {name}: Continue on {name} (S1, tooltip S19) for each other signed-in
 * Claude account. Only for the card's own live Claude Builder stopped at
 * its own account's limit (`continueOnCardChoices`); the press is the
 * person's only.
 */
export function ContinueOnCardButtons({ card, disabled }: { card: KanbanCard; disabled: boolean }) {
  const rows = useClaudeAccountRows();
  const block = useBuilder((s) => s.sessionBlocks[card.id]);
  const busy = useBuilderContinueOn((s) => Boolean(s.byCard[card.id]?.working));
  const builder = card.builder;
  if (!builder) return null;
  const choices = continueOnCardChoices(rows, {
    vendor: builder.vendor,
    account: builder.account,
    claudeSessionId: builder.claudeSessionId,
    ptyId: builder.ptyId,
    prReview: Boolean(card.prReview),
    buildBothUndecided: isUndecided(card),
    worktreePath: card.worktreePath,
    block,
  });
  return (
    <>
      {choices.map((choice) => (
        <CBtn
          key={choice.side.account}
          onClick={() => void continueBuilderOn(card, choice.side, rows ?? [])}
          disabled={disabled || busy}
          title={choice.title}
          data-ply-continue-on-card={choice.side.account}
        >
          {choice.label}
        </CBtn>
      ))}
    </>
  );
}

/**
 * Under the card's session line: what Continue on is doing (S13), or why
 * it stopped part way (S15, S17, S18, …) with the ways back — Continue on
 * {from}, and Try {to} again after S18. Gone with the next press.
 */
export function ContinueOnCardLine({ card }: { card: KanbanCard }) {
  const state = useBuilderContinueOn((s) => s.byCard[card.id]);
  const rows = useClaudeAccountRows();
  if (!state) return null;
  if (state.working) {
    return (
      <p className="ux-card-muted" role="status" data-ply-continue-on-card-line="working">
        {state.working}
      </p>
    );
  }
  const failed = state.failed;
  if (!failed) return null;
  const press = (side: typeof failed.from) => void continueOrResumeBuilder(card, side, rows ?? []);
  // Only one button when both would name the same account.
  const retry = failed.retry && failed.retry.account !== failed.from.account ? failed.retry : undefined;
  return (
    <div className="ux-card-session-note" role="status" data-ply-continue-on-card-line="failed">
      <span>{failed.words}</span>
      {retry && (
        <CBtn tone="quiet" onClick={() => press(retry)}>
          {tryAgainLabel(retry.name)}
        </CBtn>
      )}
      <CBtn tone="quiet" onClick={() => press(failed.from)}>
        {continueOnLabel(failed.from.name)}
      </CBtn>
    </div>
  );
}
