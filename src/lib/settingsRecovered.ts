/** 1.186.0: the settings this launch couldn't read (`settings_recovery.rs`),
 *  said once: which went back to their defaults, and where the file is. */
import { invoke } from "@tauri-apps/api/core";
import { fieldById, pagesWithFields, fieldsOfPage } from "./settingsFields";
import { entryWords } from "./settingsNav";
import { pushToast } from "../store/toastStore";

export type SettingsRecovery = { all: boolean; fields: string[]; keptAs: string | null };

/** The Settings pages the reset values are on, as the sidebar names them. */
function pagesOf(paths: readonly string[]): string[] {
  const pages = pagesWithFields().filter((page) =>
    fieldsOfPage(page).some((f) => paths.some((p) => f.id === p || f.id.startsWith(`${p}.`) || p.startsWith(`${f.id}.`))),
  );
  return pages.map((p) => entryWords(p).label);
}

const listed = (names: string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

export function settingsRecoveredToast(r: SettingsRecovery) {
  const kept = r.keptAs ? `The file as it was is kept as ${r.keptAs}.` : "The file as it was couldn't be kept.";
  if (r.all) {
    return {
      kind: "warn" as const,
      stays: true,
      title: "Your settings went back to their defaults",
      body: "Plyloft couldn't read its settings file. Your projects and cards are untouched.",
      details: kept,
    };
  }
  const pages = pagesOf(r.fields);
  const one = r.fields.length === 1;
  return {
    kind: "warn" as const,
    stays: true,
    title: one ? "A setting went back to its default" : "Some settings went back to their defaults",
    body: `Plyloft couldn't read ${one ? "it" : "them"} and kept all the others.${pages.length ? ` Look at Settings › ${listed(pages)}.` : ""}`,
    details: `${r.fields.map((f) => fieldById(f)?.label ?? f).join("\n")}\n${kept}`,
  };
}

/** At launch (`App.tsx`). Never throws. */
export async function sayRecoveredSettings(): Promise<void> {
  try {
    const r = await invoke<SettingsRecovery | null>("settings_recovered");
    // Nothing lost: nothing to say.
    if (r && (r.all || r.fields.length > 0)) pushToast(settingsRecoveredToast(r));
  } catch (e) {
    console.warn("settings recovery not read:", e);
  }
}
