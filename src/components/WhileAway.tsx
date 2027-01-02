import { useEffect, useState } from "react";
import { INBOX_GROUP_CAP, inboxWhen } from "../lib/inboxView";
import { sinceWords } from "../lib/whileAway";
import { openAway } from "../store/openAway";
import { awaySeen, dismissAway, useWhileAway } from "../store/presence";
import { useWorkspaces } from "../store/workspaceStore";
import { CBtn, Group, PChip, Row, Section } from "./ux";

/** 1.186.0: what happened while nobody used Plyloft (`store/presence.ts`).
 *  Nothing at all when nothing happened. */
export function WhileAway({ now, visible }: { now: number; visible: boolean }) {
  const away = useWhileAway((s) => s.away);
  const workspaces = useWorkspaces((s) => s.workspaces);
  const [all, setAll] = useState(false);
  useEffect(() => {
    if (away && visible) awaySeen();
  }, [away, visible]);
  if (!away) return null;
  const rows = all ? away.rows : away.rows.slice(0, INBOX_GROUP_CAP);
  return (
    <Section
      title="While you were away"
      action={
        <CBtn tone="quiet" size="sm" onClick={dismissAway}>
          Dismiss
        </CBtn>
      }
    >
      <p className="ux-inbox-lede">
        {sinceWords(away.since, now)}
        {away.more ? ". There may be more in History." : ""}
      </p>
      <Group label="While you were away">
        {rows.map((r) => (
          <Row
            key={r.id}
            kind="item"
            label={
              <span className="ux-inbox-label">
                <PChip>{workspaces.find((w) => w.id === r.workspaceId)?.name ?? "A workspace"}</PChip>
                <span className="ux-inbox-title">{r.title}</span>
              </span>
            }
            hint={
              <span className="ux-inbox-detail" title={r.words}>
                {r.words}
              </span>
            }
            onOpen={() => openAway(r)}
          >
            <span className="ux-inbox-when">{inboxWhen(r.at, now)}</span>
          </Row>
        ))}
      </Group>
      {away.rows.length > INBOX_GROUP_CAP && (
        <CBtn tone="quiet" size="sm" className="ux-inbox-more" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${away.rows.length}`}
        </CBtn>
      )}
    </Section>
  );
}
