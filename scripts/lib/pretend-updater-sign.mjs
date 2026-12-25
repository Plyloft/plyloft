// For the release scripts' tests only (test-release.sh, test-release-verify.sh):
// a throwaway key, made in a temporary folder, and what it signs, in the
// updater's own form. Never the real key, which only release.sh reads.
//
//   node pretend-updater-sign.mjs pub <key file>
//   node pretend-updater-sign.mjs sig <key file> <file> <name> [version]
import { createHash, generateKeyPairSync, createPrivateKey, sign, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const [mode, keyFile, file, name, version] = process.argv.slice(2);
const wrap = (lines) => Buffer.from(lines.join("\n") + "\n").toString("base64");
if (!existsSync(keyFile)) {
  const k = generateKeyPairSync("ed25519");
  writeFileSync(keyFile, JSON.stringify({ id: randomBytes(8).toString("hex"),
    pub: k.publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("hex"),
    priv: k.privateKey.export({ format: "der", type: "pkcs8" }).toString("hex") }));
}
const k = JSON.parse(readFileSync(keyFile, "utf8"));
const id = Buffer.from(k.id, "hex");
if (mode === "pub") {
  process.stdout.write(wrap(["untrusted comment: key", Buffer.concat([Buffer.from("Ed"), id, Buffer.from(k.pub, "hex")]).toString("base64")]));
} else {
  const priv = createPrivateKey({ key: Buffer.from(k.priv, "hex"), format: "der", type: "pkcs8" });
  const s = sign(null, createHash("blake2b512").update(readFileSync(file)).digest(), priv);
  const comment = `timestamp:1\tfile:${name}` + (version ? `\tversion:${version}` : "");
  process.stdout.write(wrap(["untrusted comment: sig", Buffer.concat([Buffer.from("ED"), id, s]).toString("base64"),
    "trusted comment: " + comment, sign(null, Buffer.concat([s, Buffer.from(comment)]), priv).toString("base64")]));
}
