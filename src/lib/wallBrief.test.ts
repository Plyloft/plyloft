import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BUILDER_PERMISSIONS, builderPermissionsHelper } from "./builderPermissions.ts";
import { CARD_CHECKS_HINT } from "./checkQueue.ts";
import { introLine } from "./claudeAccounts.ts";
import { ONLY_ON_THIS_MAC } from "./putOnGithub.ts";
import { restingHint } from "./repositoryPage.ts";
import { shipViaHint } from "./shipVia.ts";
import { leaveRowHint } from "./teamLeave.ts";
import { findingSentence } from "./settingCheck.ts";
import { tryRowHint } from "./tryCommand.ts";
import { projectModels, wallBrief, withOwnDefault, WRITTEN } from "./wallBrief.ts";

// A sentence written in a page is still that page's, word for word.
const pages = ["RepositorySettings", "settings/PlanPage", "settings/ProfilePage", "settings/DiagnosticsPage", "settings/TeamPage", "setup/CopyInvite"]
  .map((f) => readFileSync(new URL(`../components/${f}.tsx`, import.meta.url), "utf8"))
  .join("\n");
for (const [long, short] of WRITTEN) {
  assert.ok(pages.includes(long), long);
  assert.equal(wallBrief(long), short);
}

// Every choice has a line of its own, and keeps what it allows.
const asks = (["claude", "codex"] as const).flatMap((v) => BUILDER_PERMISSIONS.map((p) => wallBrief(builderPermissionsHelper(p, v))));
assert.equal(new Set(asks).size, 6);
for (const line of asks) assert.ok(line.length <= 95, line);
assert.match(wallBrief(builderPermissionsHelper("neverAsks", "claude")), /never asks.*anywhere on this.*you trust/);
assert.match(wallBrief(builderPermissionsHelper("asks", "claude")), /unless you changed that in Claude/);

assert.equal(wallBrief(shipViaHint("github", null)), "Opens a pull request, and merges it when checks pass and the review approves.");
assert.match(wallBrief(shipViaHint("local", true)), /^Merges the card on this Mac only/);
assert.match(wallBrief(shipViaHint("github", false)), /isn’t on GitHub/);
assert.match(wallBrief(ONLY_ON_THIS_MAC), /isn’t on GitHub/);
assert.equal(wallBrief(introLine("mac")), "Each account signs in on its own.");
assert.match(wallBrief(CARD_CHECKS_HINT), /In one project, one at a time/);

// A command keeps when it runs, and a note about an OK stays whole.
assert.equal(wallBrief(restingHint("installScript", null)), "Nothing runs after a release.");
assert.equal(
  wallBrief(`${restingHint("installScript", "./i.sh")} You allowed it on this Mac.`),
  "./i.sh runs after a release, or after Ship it on this Mac — not when Ship it opens a pull request. You allowed it on this Mac.",
);
assert.match(wallBrief(leaveRowHint("a/team", true, false)), /^You give up your seat, and this Mac stops/);
assert.equal(wallBrief(leaveRowHint("a/team", true, true)), leaveRowHint("a/team", true, true));
// What a field says about its value names the value and what is wrong.
const word = (kind: "commandNotFound" | "notFoundHere") => wallBrief(findingSentence({ kind, word: "npm" }, "command", false));
assert.equal(word("commandNotFound"), "New chats and terminals can’t find npm.");
assert.equal(word("notFoundHere"), "Plyloft can’t find npm. If your shell adds it, this is fine.");
const tryIt = (approved: boolean) => wallBrief(tryRowHint({ command: "npm run dev", approved, shared: false, readOnly: false, hasConfig: true, detection: { kind: "none" } } as never, "mac"));
assert.equal(tryIt(true), "What Try it runs to show a card’s result.");
assert.equal(tryIt(false), "It hasn’t run on this Mac yet. Try it asks you first.");
assert.match(wallBrief("The program a new shell tile runs. Left empty it runs your login shell (/bin/zsh). Dictation needs one."), /^What a new terminal runs\. Empty runs your login shell\.$/);
assert.equal(wallBrief("Anything else."), "Anything else.");

assert.equal(withOwnDefault("Builder: Opus · Reviewer: the tool's default", "claude"), "Builder: Opus · Reviewer: Claude’s own default");
assert.equal(
  projectModels("Claude Builder: the tool's default; Codex Reviewer: the tool's default effort. The rest follows the rows above."),
  "Claude Builder: Claude’s own default; Codex Reviewer: Codex’s own default effort. The rest is as in Settings.",
);
console.log("wallBrief.test.ts ok");
