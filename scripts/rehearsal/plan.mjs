// The Team plan of a scenario with a GitHub Issues board: pretend, signed with
// a key made for this run, which only this run's app is told to trust (a debug
// build's PLYLOFT_ENTITLEMENT_PUBKEY). No real key is read, no server asked.
import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LOGIN } from "./pretend-gh.mjs";
import { TEAM_REPO } from "./sandbox.mjs";

const MINT = join(dirname(fileURLToPath(import.meta.url)), "..", "dev-mint-entitlement.mjs");

export function pretendPlan(paths) {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const key = join(paths.control, "plan-key.pem");
  writeFileSync(key, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  return {
    // The key itself: the last 32 bytes of what Node exports.
    env: { PLYLOFT_ENTITLEMENT_PUBKEY: publicKey.export({ type: "spki", format: "der" }).subarray(-32).toString("hex") },
    token: (device) =>
      execFileSync(process.execPath, [MINT, "--device", device, "--plan", "team", "--team-repo", TEAM_REPO, "--login", LOGIN, "--key", key], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(),
    async load(app) {
      const { deviceId } = await app.call("app.state", { kind: "account" });
      const { plan } = await app.call("account.devLoadEntitlement", { token: this.token(deviceId) });
      if (plan !== "team") throw new Error(`the pretend Team plan wasn't taken: the app says ${plan}`);
    },
  };
}
