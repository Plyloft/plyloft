import { invoke } from "@tauri-apps/api/core";

export function machineCpuPercent() {
  return invoke<number | null>("machine_cpu_percent");
}
