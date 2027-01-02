import assert from "node:assert/strict";
import { test } from "node:test";
import { apart, fileWords, openWords } from "./chatNames.ts";

const read = (text: string, whole = false, win = false) => fileWords(text, whole ? "code" : "sentence", win).map((w) => [text.slice(w.start, w.end), w.path, w.line, w.col]);

test("a name in a sentence, with its line", () => {
  assert.deepEqual(read("I changed src/App.tsx:42 and notes.md."), [["src/App.tsx:42", "src/App.tsx", 42, undefined], ["notes.md", "notes.md", undefined, undefined]]);
  assert.deepEqual(read("See App.tsx:42-60, then a.ts:3:7"), [["App.tsx:42-60", "App.tsx", 42, undefined], ["a.ts:3:7", "a.ts", 3, 7]]);
});

test("a name on its own can hold spaces, other alphabets and a leading dot", () => {
  assert.deepEqual(read("My notes.md:3", true)[0], ["My notes.md:3", "My notes.md", 3, undefined]);
  assert.deepEqual(read("città.md", true)[0], ["città.md", "città.md", undefined, undefined]);
  assert.deepEqual(read(".gitignore", true)[0], [".gitignore", ".gitignore", undefined, undefined]);
  assert.deepEqual(read("src/a.ts#L42-L60", true)[0], ["src/a.ts#L42-L60", "src/a.ts", 42, undefined]);
  assert.deepEqual(read(String.raw`C:\app\a b.rs:7`, true, true)[0], [String.raw`C:\app\a b.rs:7`, String.raw`C:\app\a b.rs`, 7, undefined]);
  assert.deepEqual(read("useState", true), []);
});

test("a command's file is found inside it, and the same name isn't asked twice", () => {
  assert.deepEqual(read("npm test src/a.ts", true).map((w) => w[1]), ["npm test src/a.ts", "src/a.ts"]);
  assert.deepEqual(read("src/a.ts:4", true).length, 1);
});

test("a network path, a way up and hidden letters are never looked up", () => {
  for (const text of ["//host/share/a.ts", String.raw`\\host\share\a.ts`, "/\\host/a.ts", "../a.ts", "src/../../a.ts", "a/../b.ts", "a\u202Ets.exe", "\\\\?\\C:\\a.ts"]) {
    for (const win of [false, true]) for (const whole of [false, true]) assert.deepEqual(read(text, whole, win).filter((w) => /host|\.\.|\u202E|\?/.test(String(w[1]))), [], text);
  }
  assert.deepEqual(read("see https://example.com/a.ts"), []);
});

test("a tool's file is its whole path or none", () => {
  const path = "/other/My docs/notes.md";
  assert.deepEqual(fileWords(path, "path", false).map((w) => w.path), [path]);
  // Nor is the rest of a path with a space another file.
  assert.deepEqual(read(path, true).map((w) => w[1]), [path, "/other/My"]);
  assert.deepEqual(read(`I read ${path}.`).map((w) => w[1]), ["/other/My"]);
  assert.deepEqual(read("cp src/a.ts docs/b.ts", true).map((w) => w[1]).slice(1), ["src/a.ts", "docs/b.ts"]);
});

test("a name that goes on in other letters isn't one", () => {
  const paths = (before: string, text: string, after: string) => fileWords(text, "sentence", false, before, after).map((w) => w.path);
  assert.deepEqual(paths("src/", "App.tsx", ""), []);
  assert.deepEqual(paths("", "src/App.ts", "x is new"), []);
  assert.deepEqual(paths("see ", "App.tsx", ", and"), ["App.tsx"]);
  assert.deepEqual(paths("src/", " App.tsx is", "x"), ["App.tsx"]);
});

test("a very long text isn't read", () => {
  assert.deepEqual(read(`a.ts ${"=".repeat(16_000)}`), []);
});

test("of two that overlap, the likelier stays, in the text's order", () => {
  const words = [{ start: 4, end: 9, path: "b" }, { start: 0, end: 3, path: "a" }, { start: 5, end: 7, path: "c" }];
  assert.deepEqual(apart(words).map((w) => w.path), ["a", "b"]);
});

test("its spoken name is the file's, with the line", () => {
  assert.equal(openWords({ path: "src/App.tsx" }), "Open App.tsx");
  assert.equal(openWords({ path: String.raw`C:\a\App.tsx`, line: 42 }), "Open App.tsx, line 42");
});
