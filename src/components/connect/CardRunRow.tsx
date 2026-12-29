import type { ConnectAction, ConnectState } from "../../lib/connectIpc";

/** The cards a Create and start run is on. */
export function CardRunRow(_: { ws: string; state: ConnectState; act: (action: ConnectAction) => Promise<boolean>; busy?: boolean }) {
  return null;
}
