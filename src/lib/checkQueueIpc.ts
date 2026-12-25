import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { CheckQueueStatus } from "./checkQueue";

export function checkQueueStatus() {
  return invoke<CheckQueueStatus>("check_queue_status");
}

/** Every change of who runs and how many wait. */
export function onCheckQueueChanged(handler: (status: CheckQueueStatus) => void) {
  return listen<CheckQueueStatus>("check-queue://changed", (event) => handler(event.payload));
}
