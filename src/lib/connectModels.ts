import type { Provider, RunPart, RunPick } from "./connectIpc";
import { catalogModel, effortFit, latestPerFamily, type ModelCatalog } from "./modelCatalog";
import { modelDetailWords, modelLabel, type AgentVendor } from "./roleModels";

// The model and the effort of each chat of a team, in words. What there is to
// choose is the catalog's, as for a card.

export const vendorOf = (p: Provider): AgentVendor => (p === "Codex" ? "codex" : "claude");
export const samePick = (a: RunPick, b: RunPick) => a.provider === b.provider && (a.model ?? "") === (b.model ?? "") && (a.effort ?? "") === (b.effort ?? "") && (a.account ?? "") === (b.account ?? "");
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

/** Whose model it is, as one says it. `at`: which of those that do the work. */
export const whose = (part: RunPart, at = 0) =>
  part === "lead" ? "the chat that plans the work" : part === "reviewer" ? "the chat that reviews" : `chat ${at + 1}`;

/** The menus offer it, or a newer version of its family in its place: then
 *  one chosen before still runs, unless Codex's own list dropped it. Mirrors `ModelCatalog::offers`. */
function stillThere(catalog: ModelCatalog, p: Provider, model: string): boolean {
  const known = catalogModel(catalog, vendorOf(p), model);
  const offered = catalog[vendorOf(p)].models.filter((m) => !m.hidden).map((m) => m.id);
  return !!known && !known.unlisted && (!known.hidden || !latestPerFamily([...offered, model]).includes(model));
}

/** What of it can't run as chosen. Until the catalog was read there is nothing
 *  to judge by: the backend looks once more at Start. */
export function modelTrouble(catalog: ModelCatalog, pick: RunPick): "model" | "effort" | null {
  const vendor = vendorOf(pick.provider);
  if (!pick.model || !catalog[vendor].models.length) return null;
  if (!stillThere(catalog, pick.provider, pick.model)) return "model";
  const fit = effortFit(catalog, vendor, pick.model, pick.effort);
  return fit === "unsupported" || fit === "cli" ? "effort" : null;
}
/** Why this chat can't start as chosen, and what to do. */
export function pickTrouble(catalog: ModelCatalog, pick: RunPick, who: string): string | null {
  const wrong = modelTrouble(catalog, pick);
  const name = pick.model && labelOf(catalog, pick.provider, pick.model);
  return !wrong ? null : wrong === "model" ? `${name} isn’t available now. Choose another model for ${who}.`
    : `${name} can’t run with ${pick.effort} effort now. Choose another effort for ${who}.`;
}
