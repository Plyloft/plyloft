// Is this update file signed with the key the app trusts, and as this file of
// this version? The first is the check the updater makes before installing
// (minisign, Ed25519), with Node's own crypto: nothing to install, no private
// key involved. The second reads the signed comment, so an older installer under
// a new name doesn't pass. Used by release-verify.sh.
//
//   node scripts/lib/updater-signature.mjs <tauri.conf.json> <signature> <file> <name> <version>
//
// <signature> holds a platform's `signature` from latest.json. Exit 0: it
// matches. 1: it does not (why, on stdout). 3: this Node can't check it.
// Tests: scripts/test-release-verify.sh.

import { createHash, createPublicKey, getHashes, verify } from "node:crypto";
import { readFileSync } from "node:fs";

const SPKI_ED25519 = Buffer.from("302a300506032b6570032100", "hex");
const COMMENT = "trusted comment: ";

function stop(code, why) {
  console.log(why);
  process.exit(code);
}
// Tauri wraps minisign's text files in base64 once more.
const linesOf = (b64) => Buffer.from(b64.trim(), "base64").toString("utf8").split(/\r?\n/);

const [conf, sigPath, filePath, name, version] = process.argv.slice(2);
if (!version) stop(3, "usage: updater-signature.mjs <tauri.conf.json> <signature> <file> <name> <version>");

let pub;
try {
  pub = Buffer.from(linesOf(JSON.parse(readFileSync(conf, "utf8")).plugins.updater.pubkey)[1] ?? "", "base64");
} catch (e) {
  stop(3, `no public key in ${conf}: ${e.message}`);
}
if (pub.length !== 42) stop(3, `the public key in ${conf} isn't in the expected form`);
if (!getHashes().includes("blake2b512")) stop(3, "this Node has no blake2b512");

const [, sigLine = "", comment = "", globalLine = ""] = linesOf(readFileSync(sigPath, "utf8"));
const sig = Buffer.from(sigLine, "base64");
const global = Buffer.from(globalLine, "base64");
if (sig.length !== 74 || global.length !== 64 || !comment.startsWith(COMMENT)) stop(1, "the signature isn't in the expected form");
if (!sig.subarray(2, 10).equals(pub.subarray(2, 10))) stop(1, "it was signed with another key");

const key = createPublicKey({ key: Buffer.concat([SPKI_ED25519, pub.subarray(10)]), format: "der", type: "spki" });
const algorithm = sig.toString("latin1", 0, 2);
if (algorithm !== "ED" && algorithm !== "Ed") stop(1, "the signature is of an unknown kind");
const file = readFileSync(filePath);
const signed = algorithm === "ED" ? createHash("blake2b512").update(file).digest() : file;
if (!verify(null, signed, key, sig.subarray(10))) stop(1, "the file isn't the one that was signed");
if (!verify(null, Buffer.concat([sig.subarray(10), Buffer.from(comment.slice(COMMENT.length))]), key, global)) {
  stop(1, "the signature's comment was changed");
}
// "timestamp:…<tab>file:…<tab>version:…", covered by the signature just checked.
const said = Object.fromEntries(
  comment.slice(COMMENT.length).split("\t").map((part) => [part.split(":")[0], part.slice(part.indexOf(":") + 1)]),
);
if (said.file !== name) stop(1, `it was signed as ${said.file ?? "a file without a name"}`);
// Older releases don't say the version: there the installer's name does.
if (said.version !== undefined && said.version !== version) stop(1, `it was signed for version ${said.version}`);
