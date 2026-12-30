import type { Provider, RunPick } from "./connectIpc";
import { catalogModel, effortFit, modelSuggestions, type ModelCatalog } from "./modelCatalog";
import { modelDetailWords, modelLabel, type AgentVendor } from "./roleModels";

// The model and the effort of each chat of a team, in words. What there is to
// choose is the catalog's, as for a card.

export const vendorOf = (p: Provider): AgentVendor => (p === "Codex" ? "codex" : "claude");
export const samePick = (a: RunPick, b: RunPick) => a.provider === b.provider && (a.model ?? "") === (b.model ?? "") && (a.effort ?? "") === (b.effort ?? "");
export const asSetIn = (p: Provider) => `As you set it in ${p}`;

export const labelOf = (catalog: ModelCatalog, p: Provider, model: string) => catalogModel(catalog, vendorOf(p), model)?.label || model;

/** "Opus 5.5, high effort". Null: as the person set it in that AI. */
export function modelWords(catalog: ModelCatalog, pick: { provider: Provider; model?: string | null; effort?: string | null }): string | null {
  if (!pick.model) return modelDetailWords(modelLabel(null, pick.effort));
  const name = labelOf(catalog, pick.provider, pick.model);
  return pick.effort ? `${name}, ${pick.effort} effort` : name;
}
export const pickWords = (catalog: ModelCatalog, pick: RunPick) => {
  const model = modelWords(catalog, pick);
  return model ? `${pick.provider} ${model}` : `${pick.provider}, as you set it`;
};

/** Why this chat can't start as chosen. Until the catalog was read there is
 *  nothing to judge by: the backend looks once more at Start. */
export function pickTrouble(catalog: ModelCatalog, pick: RunPick): string | null {
  const vendor = vendorOf(pick.provider);
  if (!pick.model || !catalog[vendor].models.length) return null;
  const name = labelOf(catalog, pick.provider, pick.model);
  if (!modelSuggestions(catalog, vendor).some((m) => m.value === pick.model)) return `${name} isn’t available now.`;
  const fit = effortFit(catalog, vendor, pick.model, pick.effort);
  return fit === "unsupported" || fit === "cli" ? `${name} can’t run with ${pick.effort} effort now.` : null;
}
