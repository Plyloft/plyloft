import { useCallback } from "react";
import { projectWords } from "../lib/projectWords";
import { wallOn } from "../lib/settingsShape";
import { useSettings } from "../store/settingsStore";

export function useProjectWords(): (text: string) => string {
  const wall = useSettings((s) => wallOn(s.settings));
  return useCallback((text: string) => projectWords(text, wall), [wall]);
}
