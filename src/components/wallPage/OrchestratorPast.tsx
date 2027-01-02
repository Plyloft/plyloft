import { useEffect, useState } from "react";
import { merged, NOTHING_KEPT } from "../../lib/wallChat";
import { ORCHESTRATOR, orchestratorPast } from "../../lib/orchestrator";
import { WallButton, WallSheet } from "../wall";
import { PastChat } from "./WallChat";

const SHOWN = 300;

/** What was said in a chat of the orchestrator that was turned off: read
 *  here, from Claude's own file, and opened by nothing. */
export function OrchestratorPast({ conversation, account, onClose }: { conversation: string; account: string | null; onClose: () => void }) {
  const [kept, setKept] = useState(NOTHING_KEPT);
  const [says, setSays] = useState<string | null>("Reading…");
  const [last, setLast] = useState(SHOWN);
  useEffect(() => {
    let over = false;
    orchestratorPast(conversation, account, last).then(
      (got) => {
        if (over) return;
        setKept(merged(NOTHING_KEPT, got));
        setSays(got.items.length === 0 ? "Nothing was said in it." : null);
      },
      (e) => !over && setSays(String(e instanceof Error ? e.message : e)),
    );
    return () => {
      over = true;
    };
  }, [conversation, account, last]);
  return (
    <WallSheet title={ORCHESTRATOR} lede="It was turned off. You can read this chat, not go on with it." size="wide" onClose={onClose} actions={<WallButton onClick={onClose}>Close</WallButton>}>
      {says ? <p role="status">{says}</p> : <PastChat items={kept.items} earlier={kept.earlier} onEarlier={() => setLast((n) => n + SHOWN)} />}
    </WallSheet>
  );
}
