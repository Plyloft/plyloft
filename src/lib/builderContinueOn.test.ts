// 1.180.0 (E6): Continue on {name} on a card — which accounts the usage-limit
// line offers, the S19 tooltip, and when the "still working" sheet is asked.
// Run with:
//
//     node --experimental-strip-types src/lib/builderContinueOn.test.ts

import assert from "node:assert/strict";
import type { ClaudeAccountRow } from "../ipc.ts";
import { cardAsksFirst, cardSideOf, continueOnCardChoices, continueOnCardTitle, limitIsOwn, type CardOfferFacts } from "./builderContinueOn.ts";

const main: ClaudeAccountRow = { id: null, name: "Main", signedIn: "unknown", isCurrent: true, folder: null };
const work: ClaudeAccountRow = { id: "acct0001", name: "Work", signedIn: "yes", isCurrent: false, folder: "/w" };
const out: ClaudeAccountRow = { id: "acct0002", name: "Second Max", signedIn: "no", isCurrent: false, folder: "/m" };

const limited: CardOfferFacts = {
  vendor: "claude",
  account: null,
  claudeSessionId: "conv-1",
  ptyId: "pty-1",
  prReview: false,
  worktreePath: "/Users/someone/code/lyra-c1",
  block: { kind: "usageLimit", vendor: "claude" },
};

// S19, word for word.
assert.equal(
  continueOnCardTitle("Work"),
  "Closes this session and opens the same conversation on Work in the same copy. The files and the conversation stay.",
);

// Every other signed-in account, in the list's order; not one signed out.
assert.deepEqual(
  continueOnCardChoices([main, work, out], limited).map((c) => [c.label, c.side.account]),
  [["Continue on Work", "acct0001"]],
);
// From a secondary, the primary by its id.
assert.deepEqual(
  continueOnCardChoices([main, work], { ...limited, account: "acct0001", block: { kind: "usageLimit", vendor: "claude", account: "acct0001" } }).map(
    (c) => [c.label, c.side.account, c.title],
  ),
  [["Continue on Main", "main", continueOnCardTitle("Main")]],
);

// Nothing with one account, before the list is read, or off the usage limit.
assert.deepEqual(continueOnCardChoices([main], limited), []);
assert.deepEqual(continueOnCardChoices(null, limited), []);
assert.deepEqual(continueOnCardChoices([main, work], { ...limited, block: { kind: "bypass", vendor: "claude" } }), []);
assert.deepEqual(continueOnCardChoices([main, work], { ...limited, block: null }), []);
// Never on Codex, a pull request review, an ended session, or a Builder
// whose conversation isn't known (started before UX P-F).
assert.deepEqual(continueOnCardChoices([main, work], { ...limited, vendor: "codex" }), []);
assert.deepEqual(continueOnCardChoices([main, work], { ...limited, prReview: true }), []);
assert.deepEqual(continueOnCardChoices([main, work], { ...limited, ptyId: null }), []);
assert.deepEqual(continueOnCardChoices([main, work], { ...limited, claudeSessionId: null }), []);
// Nor a card built by both, or one with no copy: Rust refuses them too.
assert.deepEqual(continueOnCardChoices([main, work], { ...limited, buildBothUndecided: true }), []);
assert.deepEqual(continueOnCardChoices([main, work], { ...limited, worktreePath: null }), []);
// A limit read from the session before a switch names the old account: not
// this Builder's, so nothing is offered for it.
assert.deepEqual(
  continueOnCardChoices([main, work], { ...limited, account: "acct0001", block: { kind: "usageLimit", vendor: "claude" } }),
  [],
);
assert.equal(limitIsOwn({ account: "acct0001" }, "acct0001"), true);
assert.equal(limitIsOwn({}, "main"), true);
assert.equal(limitIsOwn({}, "acct0001"), false);

// The sides.
assert.deepEqual(cardSideOf([main, work], null), { account: "main", name: "Main" });
assert.deepEqual(cardSideOf([main, work], "acct0001"), { account: "acct0001", name: "Work" });

// S9–S12: asked while Claude works or text is typed; not at the limit's
// menu, not once its turn is over, not right after a resume.
assert.deepEqual(cardAsksFirst({ promptBoxIdle: false }), { asks: true, typed: false, working: true });
assert.deepEqual(cardAsksFirst({ promptBoxIdle: false, composerDraft: true }), { asks: true, typed: true, working: true });
// W2: finished with a draft asks, but not as "still working".
assert.deepEqual(cardAsksFirst({ promptBoxIdle: true, composerDraft: true }), { asks: true, typed: true, working: false });
assert.deepEqual(cardAsksFirst({ promptBoxIdle: true }), { asks: false, typed: false, working: false });
assert.deepEqual(cardAsksFirst({ questionInView: true }), { asks: false, typed: false, working: false });
assert.deepEqual(cardAsksFirst({ turnIdle: true }), { asks: false, typed: false, working: false });
assert.deepEqual(cardAsksFirst({ promptBoxIdle: false }, true), { asks: false, typed: false, working: false });
assert.deepEqual(cardAsksFirst(null), { asks: false, typed: false, working: false });

console.log("builderContinueOn: ok");
