import { invoke } from "@tauri-apps/api/core";
import type { MachineLoad } from "./machineLoad";

/** What each session makes the computer do (`machine_load.rs`). `watching`:
 *  the figures are open, so Plyloft looks more often. */
export function machineLoad(watching: boolean) {
  return invoke<MachineLoad>("machine_load", { watching });
}
