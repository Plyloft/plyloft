import { test } from "node:test";
import assert from "node:assert/strict";
import { codexMessage, fileNameOf, fileTitle, saidFiles, withFiles } from "./wallChatFiles.ts";
import { messageOf } from "./wallBoxWords.ts";
import { hasMessage } from "./wallChat.ts";

const DROPPED = "/Users/m/Library/Caches/com.mbadv.ply/dropped/15c9c57e-ec77-45f4-a68d-ec34e7bdb65f-Screenshot 1.png";
const names = (s: ReturnType<typeof saidFiles>) => s.files.map((f) => f.name);

test("what the box sends comes back as the words and the files, never a path", () => {
  const paths = [DROPPED, "/p/it's here/notes.md", "C:\\Users\\M B\\a.JPG", "/p/folder"];
  const got = saidFiles(messageOf("Look at\nthese", paths.map((path) => ({ path, name: "" }))), [], 0);
  assert.equal(got.words, "Look at\nthese");
  assert.deepEqual(names(got), ["Screenshot 1.png", "notes.md", "a.JPG", "folder"]);
  assert.deepEqual(got.files.map((f) => f.picture), [true, false, true, false]);
  assert.deepEqual(got.files.map((f) => f.path), paths);
});

test("a message of pictures only has no words, and says where each was", () => {
  assert.deepEqual(saidFiles("[Image #1] [Image #2]", [DROPPED], 2), {
    words: "",
    files: [{ path: DROPPED, name: "Screenshot 1.png", picture: true }, { path: null, name: "", picture: true }],
  });
  assert.equal(saidFiles("[Image #1] which colour?", ["/a.png"], 1).words, "which colour?");
});

test("one dropped in the terminal among the words is its name there", () => {
  const got = saidFiles(`Is '${DROPPED}' like '/p/b.md'?`, [], 0);
  assert.equal(got.words, "Is Screenshot 1.png like '/p/b.md'?");
  assert.deepEqual(names(got), ["Screenshot 1.png"]);
});

test("the person's own words stay as they are", () => {
  for (const text of ["it's '/usr/bin' or 'x.png'", "say 'hello'\n'yes'", "open /etc/hosts.txt", "copy '/a/config.json' to '/b/config.json'", "[Image #1] is what it prints", "'a'\n\n"]) {
    assert.deepEqual(saidFiles(text, [], 0), { words: text, files: [] });
  }
});

test("the same file is there once", () => {
  assert.equal(withFiles([{ path: "/a", name: "a" }], [{ path: "/a", name: "a" }, { path: "/b", name: "b" }, { path: "/b", name: "b" }]).length, 2);
  assert.equal(fileNameOf("C:\\x\\dropped\\15c9c57e-ec77-45f4-a68d-ec34e7bdb65f-a.png"), "a.png");
});

test("a message has arrived wherever Claude puts its picture, and another one hasn't", () => {
  const sent = messageOf("What is in this picture?", [{ path: DROPPED, name: "" }, { path: "/p/b.md", name: "" }]);
  const said = (text: string, pastedImages = 1, pictures = [DROPPED]) => hasMessage([{ text, pastedImages, pictures: pictures.slice(0, pastedImages) }], sent);
  // As Claude 2.1.358 wrote it: the picture first.
  assert.ok(said("[Image #1] What is in this picture?\n'/p/b.md'"));
  assert.ok(said("What is in this picture?\n[Image #1] '/p/b.md'"));
  assert.ok(said(sent, 0));
  assert.ok(!said("[Image #1] What is in that picture?\n'/p/b.md'"));
  assert.ok(!said("[Image #1]"));
  assert.ok(!said("What is in this picture?\n'/p/b.md'", 0));
  assert.ok(!said("[Image #1] What is in this picture?\n'/p/b.md'", 1, ["/p/other.png"]));
  const has = (text: string, pictures: string[], words: string, ...paths: string[]) => hasMessage([{ text, pastedImages: pictures.length, pictures }], messageOf(words, paths.map((path) => ({ path, name: "" }))));
  assert.ok(has("[Image #1]", [DROPPED], "", DROPPED));
  assert.ok(has("[Image #1] [Image #2] Look", ["/b.png", "/a.png"], "Look", "/a.png", "/b.png"));
  // "perché.png", its accent one sign or two: the same file either way.
  const [one, two] = ["NFC", "NFD"].map((f) => "/p/perch\u00e9.png".normalize(f));
  assert.notEqual(one, two);
  for (const [sent, written] of [[one, two], [two, one]]) {
    assert.ok(has("[Image #1] Look", [written], "Look", sent));
    assert.ok(hasMessage([{ text: written.replace("png", "md"), pastedImages: 0 }], sent.replace("png", "md")));
    assert.ok(messageOf("Look", [{ path: sent, name: "" }]).includes(sent), "it goes as it is");
  }
  assert.ok(!has("[Image #1] Look", ["/p/perche.png"], "Look", one));
  // Another message with a picture, sent meanwhile from the terminal.
  assert.ok(!has("[Image #1] something else entirely", ["/a.png"], "", "/a.png"));
  assert.ok(!has("[Image #1] zzz", ["/z.png"], "", "/p/b.md"));
  assert.ok(!has("Look at this other thing [Image #1]", ["/z.png"], "Look", "/p/b.md"));
  assert.ok(!has("[Image #1] Look", ["/a.png"], "Look", "/a.png", "/b.png"));
});

test("for Codex each picture goes by itself, and any other file among the words", () => {
  const files = ["/p/a.png", "/p/notes.md", "/p/it's.JPG"].map((path) => ({ path, name: "" }));
  assert.deepEqual(codexMessage("Look", files, false), { pictures: ["'/p/a.png'", "'/p/it'\\''s.JPG'"], text: "Look\n'/p/notes.md'" });
  assert.deepEqual(codexMessage("", [files[0]], false), { pictures: ["'/p/a.png'"], text: "" });
  assert.deepEqual(codexMessage("Look", [], false), { pictures: [], text: "Look" });
  // On Windows it is typed: a name that typing changes stays a path among the words.
  const win = ["C:\\a b\\it's.png", "C:\\Screen\u2014shot.png"].map((path) => ({ path, name: "" }));
  assert.deepEqual(codexMessage("Look", win, true), { pictures: ["C:\\a b\\it's.png"], text: "Look\n'C:\\Screen\u2014shot.png'" });
  // Codex takes no longer one for a picture's path.
  assert.deepEqual(codexMessage("", [{ path: `/${"a".repeat(1000)}.png`, name: "" }], false).pictures, []);
});

test("a message has arrived in Codex with its pictures, and another one hasn't", () => {
  const { pictures, text } = codexMessage("What is this?", [{ path: DROPPED, name: "" }, { path: "/p/b.jpg", name: "" }, { path: "/p/c.md", name: "" }], false);
  const has = (said: string, ...its: string[]) => hasMessage([{ text: said, pastedImages: its.length, pictures: its }], text, pictures);
  const A = "/t/codex-clipboard-a.png", B = "/t/codex-clipboard-b.jpg";
  assert.ok(has("[Image #1] [Image #2]  What is this?\n'/p/c.md'", A, B));
  // One it couldn't read stays a path.
  assert.ok(has(`'${DROPPED}'[Image #1]  What is this?\n'/p/c.md'`, B));
  assert.ok(has(`'${DROPPED}''/p/b.jpg' What is this?\n'/p/c.md'`));
  assert.ok(!has("[Image #1]  What is this?\n'/p/c.md'", A));
  assert.ok(!has("[Image #1] [Image #2]  What is that?\n'/p/c.md'", A, B));
  assert.ok(!has("[Image #1] [Image #2]  What is this?\n'/p/c.md'", B, A));
  assert.ok(!has("What is this?\n'/p/c.md'"));
  const only = codexMessage("", [{ path: "/a.png", name: "" }], false);
  // The person's own words may have a mark like Codex's.
  assert.ok(hasMessage([{ text: "[Image #1]  See [Image #1]", pastedImages: 1, pictures: [A] }], "See [Image #1]", only.pictures));
  assert.ok(hasMessage([{ text: "[Image #1] ", pastedImages: 1, pictures: [A] }], only.text, only.pictures));
  assert.ok(!hasMessage([{ text: "yes", pastedImages: 0 }], only.text, only.pictures));
});

test("Codex's own copy of a picture has no name of its own", () => {
  for (const path of ["/var/folders/x/T/codex-clipboard-AbC123.png", "C:\\Temp\\codex-clipboard-AbC123.png"]) {
    assert.equal(fileNameOf(path), "Picture");
    assert.equal(fileTitle(path), "Picture");
  }
});
