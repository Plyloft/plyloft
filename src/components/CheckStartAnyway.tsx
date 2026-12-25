import { START_ANYWAY_LABEL, START_ANYWAY_TITLE } from "../lib/checkQueue";
import { checkStartAnyway } from "../lib/checkQueueIpc";
import { pushErrorToast } from "../lib/errorToast";
import { useVerify } from "../store/verifyStore";
import { CBtn } from "./ux";

/** The press of a card whose checks wait for memory; nothing for any other.
 *  Checks that started meanwhile say so by themselves. */
export function CheckStartAnyway({ card }: { card: { workspaceId: string; id: string } }) {
  const forMemory = useVerify((s) => {
    const state = s.byKey[`${card.workspaceId}::${card.id}`]?.state;
    return state?.kind === "queued" && state.memory === true;
  });
  if (!forMemory) return null;
  const start = () =>
    checkStartAnyway(card.workspaceId, card.id).catch((e: unknown) => pushErrorToast("The checks didn't start", e));
  return (
    <CBtn tone="quiet" title={START_ANYWAY_TITLE} onClick={() => void start()}>
      {START_ANYWAY_LABEL}
    </CBtn>
  );
}
