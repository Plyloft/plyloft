// Memory only, scoped to mounted workspaces. Keep pending reviews in the
// existing quit/update guard even when a CLI has backgrounded a tool.
const waiting = new Map<string, Set<string>>();
export function setConnectWaits(workspace: string, ids: string[]) {
  if (ids.length) waiting.set(workspace, new Set(ids));
  else waiting.delete(workspace);
}
export function connectWaiting(tileId: string) {
  for (const ids of waiting.values()) if (ids.has(tileId)) return true;
  return false;
}
