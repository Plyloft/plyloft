import { useBuilder } from "../store/builderStore";
import { useHiddenBuilders } from "../store/sessionStates";

/** The terminal of each Builder, by the key of its state. */
export function builderPtys(): Record<string, string> {
  const of = (all: Readonly<Record<string, { ptyId: string }>>) => Object.entries(all).map(([key, x]) => [`builder:${key}`, x.ptyId]);
  return Object.fromEntries([...of(useBuilder.getState().byCard), ...of(useHiddenBuilders.getState().byKey)]);
}
