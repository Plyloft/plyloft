import { useState } from "react";
import type { KanbanCard } from "../ipc";
import { cardPick, readyAccount, type AccountPick } from "../lib/cardAccounts";
import { SECTION_TITLE as CLAUDE_ACCOUNTS } from "../lib/claudeAccounts";
import { accountIn, accountTrouble, accountWords, limitKey, openLimits, type AccountRows, type AccountTrouble } from "../lib/connectAccounts";
import { pushErrorToast } from "../lib/errorToast";
import type { AgentRole, AgentVendor } from "../lib/roleModels";
import { useKanban } from "../store/kanbanStore";
import { useTeamAccounts } from "../store/teamAccounts";
import { useUi } from "../store/uiStore";
import { AccountSelect, AccountWayOn, choosesAccount } from "./AccountChoice";

const WHO: Record<AgentRole, string> = { builder: "the Builder", challenger: "the Reviewer" };

/** Saved on the card, on this computer only. False: it wasn't, and said so. */
export async function saveCardAccount(card: Pick<KanbanCard, "id" | "workspaceId">, vendor: AgentVendor, role: AgentRole, account: string | null): Promise<boolean> {
  try {
    await useKanban.getState().setCardAccount(card.workspaceId, card.id, vendor, role, account);
    return true;
  } catch (e) {
    pushErrorToast(`Couldn’t change the account of ${WHO[role]}`, e);
    return false;
  }
}

export interface CardAccountQuestion {
  role: AgentRole;
  vendor: AgentVendor;
  pick: AccountPick;
  rows: AccountRows;
  trouble: AccountTrouble;
  onAnyway: (key: string) => void;
  /** Said in place of the choice, where the card's would change nothing. */
  elsewhere?: string;
}

/** What is to be answered about the accounts of `roles` before they start,
 *  one question at a time; and the limits that stop nothing. Neither is
 *  there for an AI with one account. */
export function useCardAccounts(card: KanbanCard | null | undefined, roles: readonly { role: AgentRole; vendor: AgentVendor; pick?: AccountPick; elsewhere?: string }[], on: boolean) {
  const { rows, limits } = useTeamAccounts(on);
  const [anyway, setAnyway] = useState<ReadonlySet<string>>(new Set());
  const id = card?.id ?? "";
  const mine = new Set([...anyway].filter((k) => k.startsWith(`${id} `)).map((k) => k.slice(id.length + 1)));
  const asked = on && card ? roles.map((r) => ({ ...r, pick: r.pick ?? cardPick(card, r.vendor, r.role) })).filter((r) => choosesAccount(rows, r.pick)) : [];
  const question = asked.flatMap(({ role, vendor, pick, elsewhere }): CardAccountQuestion[] => {
    const trouble = accountTrouble(rows, limits, pick, WHO[role], null, mine);
    return trouble ? [{ role, vendor, pick, rows, trouble, elsewhere, onAnyway: (key) => setAnyway(new Set([...anyway, `${id} ${key}`])) }] : [];
  })[0] ?? null;
  return { rows, limits, question, said: openLimits(rows, limits, asked.map(({ role, pick }) => ({ pick, who: WHO[role] }))) };
}

/** A review that stopped for its account, or at its limit while another one
 *  is ready: why, and the one press that solves it. `act` says whether the
 *  review can run now. Null: nothing to solve, Review again is right. */
export function reviewWayOn(card: KanbanCard, { rows, limits, question }: ReturnType<typeof useCardAccounts>) {
  const on = readyAccount(rows, limits, "Claude");
  const pick = cardPick(card, "claude", "challenger");
  const trouble = question && question.trouble.why !== "limit" ? question.trouble
    : on && accountWords(rows, pick) && limits.has(limitKey("Claude", accountIn(rows, pick)))
      ? { words: `${accountWords(rows, pick)} reached its usage limit.`, row: undefined }
      : null;
  if (!trouble) return null;
  return {
    words: trouble.words,
    label: on ? `Review on ${on.name}` : "Open Settings",
    act: async (): Promise<boolean> => {
      if (on) return saveCardAccount(card, "claude", "challenger", on.id);
      useUi.getState().openSettingsSection("claude-codex", { row: trouble.row ?? CLAUDE_ACCOUNTS });
      return false;
    },
  };
}

/** Beside the press that waits for it: why, the account, the other way on. */
export function CardAccountAsk({ card, question: q }: { card: KanbanCard; question: CardAccountQuestion }) {
  return (
    <div data-ply-card-account-ask={q.trouble.why}>
      <p className="ux-card-muted" role="status">{q.trouble.words}</p>
      {q.elsewhere && <p className="ux-card-muted">{q.elsewhere}</p>}
      <span className="ux-now-ask">
        {!q.elsewhere && <AccountSelect label={`Account of ${WHO[q.role]}`} rows={q.rows} pick={q.pick} onChange={(id) => void saveCardAccount(card, q.vendor, q.role, id)} />}
        <AccountWayOn trouble={q.trouble} onAnyway={q.onAnyway} />
      </span>
    </div>
  );
}
