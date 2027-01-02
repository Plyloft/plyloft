import { accountIn, accountsOf, isRemoved, REMOVED_ACCOUNT, type AccountRows, type AccountTrouble } from "../lib/connectAccounts";
import type { Provider } from "../lib/connectIpc";
import { useUi } from "../store/uiStore";
import { CBtn, Select } from "./ux";

type Pick = { provider: Provider; account?: string | null };

/** With one account there is nothing to choose, and nothing is shown. */
export const choosesAccount = (rows: AccountRows, pick: Pick): boolean => accountsOf(rows, pick.provider).length > 1 || isRemoved(rows, pick);

/** The accounts of one AI, for one of its chats or builds. */
export function AccountSelect({ rows, pick, label, disabled, onChange }: {
  rows: AccountRows; pick: Pick; label: string; disabled?: boolean; onChange: (account: string) => void;
}) {
  // The closed field can cut a long name.
  const name = accountsOf(rows, pick.provider).find((a) => a.id === accountIn(rows, pick))?.name;
  return (
    <Select label={label} title={name} value={accountIn(rows, pick)} disabled={disabled} onChange={onChange}
      options={[...(isRemoved(rows, pick) ? [{ value: pick.account!, label: REMOVED_ACCOUNT }] : []),
        ...accountsOf(rows, pick.provider).map((a) => ({ value: a.id, label: a.signedOut ? `${a.name} (not signed in)` : a.name }))]} />
  );
}

/** The way on beside a trouble's words, other than another account. */
export function AccountWayOn({ trouble, disabled, onAnyway }: { trouble: AccountTrouble; disabled?: boolean; onAnyway: (key: string) => void }) {
  if (trouble.why === "limit") return <CBtn tone="quiet" data-account-way="anyway" disabled={disabled} onClick={() => onAnyway(trouble.key)}>Use it anyway</CBtn>;
  if (trouble.why === "signedOut") return <CBtn tone="quiet" onClick={() => useUi.getState().openSettingsSection("claude-codex", { row: trouble.row })}>Open Settings</CBtn>;
  return null;
}
