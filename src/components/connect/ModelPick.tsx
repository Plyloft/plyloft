import { useLayoutEffect, useRef, useState } from "react";
import type { Provider, RunPick } from "../../lib/connectIpc";
import { accountIn, accountsOf, accountWords } from "../../lib/connectAccounts";
import { asSetIn, labelOf, pickWords, vendorOf } from "../../lib/connectModels";
import { effortFit, effortOptions, modelSuggestions } from "../../lib/modelCatalog";
import { useClaudeAccountRows } from "../../store/claudeAccountsStore";
import { useModelCatalog } from "../../store/modelCatalogStore";
import { AccountSelect, choosesAccount } from "../AccountChoice";
import { CBtn, Icon, Popover, Select } from "../ux";

const PROVIDERS: Provider[] = ["Claude", "Codex"];

/** One chat of a team: its AI, account, model and effort, in one menu. The
 *  account is there only where that AI has more than one. */
export function ModelPick({ label, pick, usable, disabled, onPick, onAll, onOpen, mark }: {
  /** What the chat does: "Plans the work". */
  label: string;
  pick: RunPick;
  usable: (p: Provider) => boolean;
  disabled?: boolean;
  onPick: (next: RunPick) => void;
  /** Only where other chats that build differ from this one. */
  onAll?: () => void;
  onOpen?: (open: boolean) => void;
  mark?: string;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const catalog = useModelCatalog();
  const words = pickWords(catalog, pick);
  const account = accountWords(useClaudeAccountRows(), pick);
  const show = (next: boolean) => {
    setOpen(next);
    onOpen?.(next);
  };
  const close = () => {
    show(false);
    // A press elsewhere takes the keyboard there.
    setTimeout(() => {
      const at = document.activeElement;
      if (!at || at === document.body) button.current?.focus();
    }, 0);
  };
  return (
    <Popover open={open} onClose={close} label={`${label}: AI${account ? ", account" : ""}, model and effort`} trigger={
      <CBtn ref={button} className="ux-connect-pick" data-run-pick={mark} disabled={disabled} aria-haspopup="dialog" aria-expanded={open}
        aria-label={`${label}: ${words}${account ? `, on ${account}` : ""}`} onClick={() => (open ? close() : show(true))}>
        <span>{words}{account && <small title={account}>{account}</small>}</span>
        <Icon name="expand" size="sm" />
      </CBtn>
    }>
      <PickMenu label={label} pick={pick} usable={usable} onPick={onPick} onAll={onAll && (() => { onAll(); close(); })} />
    </Popover>
  );
}

function PickMenu({ label, pick, usable, onPick, onAll }: Omit<Parameters<typeof ModelPick>[0], "disabled" | "mark" | "onOpen">) {
  const catalog = useModelCatalog();
  const rows = useClaudeAccountRows();
  const its = accountsOf(rows, pick.provider).find((a) => a.id === accountIn(rows, pick));
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // One chosen before has no line of its own once a newer one is offered.
    const at = root.current?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? root.current?.querySelector<HTMLElement>("button:not(:disabled)");
    at?.focus({ preventScroll: true });
  }, []);
  // Low in the sheet it would open, or grow by the effort, below what is seen.
  const more = !!pick.model;
  useLayoutEffect(() => {
    // In braces: Edge 159 answers with a promise, which isn't a clean-up.
    root.current?.scrollIntoView?.({ block: "nearest" });
  }, [more]);
  const choose = (provider: Provider, model?: string) => {
    const effort = provider === pick.provider && model && pick.effort && effortFit(catalog, vendorOf(provider), model, pick.effort) === "ok" ? pick.effort : undefined;
    onPick({ provider, ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(provider === pick.provider && pick.account ? { account: pick.account } : {}) });
  };
  const choice = (provider: Provider, words: string, model?: string) => {
    const on = pick.provider === provider && (pick.model ?? "") === (model ?? "");
    return (
      <CBtn key={model ?? ""} tone="quiet" className="ux-connect-pick-choice" aria-pressed={on} disabled={!usable(provider)}
        data-run-model={model ?? provider} onClick={() => choose(provider, model)}>
        <span className="ux-menu-check" aria-hidden>{on && <Icon name="current" size="sm" />}</span>
        {words}
      </CBtn>
    );
  };
  return (
    <div ref={root} className="ux-connect-pick-menu">
      <div className="ux-connect-pick-ais">
        {PROVIDERS.map((p) => (
          <div key={p} role="group" aria-label={p}>
            <span className="ux-menu-heading">{p}</span>
            {choice(p, asSetIn(p))}
            {modelSuggestions(catalog, vendorOf(p)).map((m) => choice(p, labelOf(catalog, p, m.value), m.value))}
          </div>
        ))}
      </div>
      {choosesAccount(rows, pick) && (
        <label className="ux-connect-pick-effort"><span><span className="ux-menu-check" aria-hidden /><span>Account{its?.signedOut && <small>Not signed in</small>}</span></span>
          <AccountSelect label={`Account: ${label}`} rows={rows} pick={pick} onChange={(account) => onPick({ ...pick, account })} />
        </label>
      )}
      {pick.model && (
        <label className="ux-connect-pick-effort"><span><span className="ux-menu-check" aria-hidden />Effort</span>
          <Select label={`Effort: ${label}`} value={pick.effort ?? ""}
            options={effortOptions(catalog, vendorOf(pick.provider), pick.model, pick.effort, [{ value: "", label: "As you set it" }])}
            onChange={(effort) => onPick({ ...pick, effort: effort || undefined })} />
        </label>
      )}
      {onAll && <CBtn className="ux-connect-pick-all" data-run="pick-all" onClick={onAll}>Use it for every chat that does the work</CBtn>}
    </div>
  );
}
