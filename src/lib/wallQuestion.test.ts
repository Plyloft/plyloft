import assert from "node:assert/strict";
import { test } from "node:test";
import { answeredOnTile } from "./wallQuestion.ts";

const q = (over: object = {}) => ({ question: "Which colour?", header: "Colour", multiSelect: false, options: [{ label: "Red", description: "Warm" }, { label: "Blue", description: "" }], ...over });

test("one question with one choice, short enough to be seen whole", () => {
  assert.equal(answeredOnTile({ questions: [q()] }), true);
  const four = ["One", "Two", "Three", "Four"].map((label) => ({ label, description: "x".repeat(100) }));
  assert.equal(answeredOnTile({ questions: [q({ options: four })] }), true, "four options of three lines each");
});

test("anything else is answered in the chat", () => {
  assert.equal(answeredOnTile({ questions: [q(), q()] }), false);
  assert.equal(answeredOnTile({ questions: [q({ multiSelect: true })] }), false);
  assert.equal(answeredOnTile({ questions: [q()] }, "teal"), false);
  assert.equal(answeredOnTile({ questions: [q()] }, "  "), true);
  assert.equal(answeredOnTile({ questions: [q({ question: "x".repeat(36 * 17) })] }), false);
  assert.equal(answeredOnTile({ questions: [q({ question: "x\n".repeat(20) })] }), false, "short lines count too");
  assert.equal(answeredOnTile({ questions: [q({ question: "色".repeat(18 * 17) })] }), false, "wide letters take two places");
});
