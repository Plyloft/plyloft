import assert from "node:assert/strict";
import { pageResetPaths } from "./settingsFields.ts";
import { PUT_BACK } from "./wallPutBack.ts";

/** The words each setting goes by in its group's sentence. A setting that is
 *  new on one of these pages has to be said there too. */
const SAID: Record<string, string> = {
  "appearance.theme": "theme",
  "appearance.accent": "color",
  "appearance.screenReader": "screen reader",
  "behavior.openOn": "opens on",
  "behavior.showHowManyWait": "menu bar",
  "behavior.windowsCloseAction": "closing",
  "behavior.confirmQuitWithWorkingSessions": "quitting",
  "behavior.notifyOnAgentDone": "Both",
  "behavior.notifyOnSessionWaiting": "Both",
  "behavior.dictation.enabled": "Holding Space",
  "behavior.dictation.model": "model",
  "behavior.dictation.language": "language",
  "behavior.builderVendor": "Who builds",
  "behavior.lastBuilderVendor": "Who builds",
  "behavior.builderPermissions": "how it asks you",
  "behavior.checkFixRoundsByItself": "checks after a fix",
  "behavior.autoResumeSuspended": "runs that stop",
  "behavior.autoCloseFinishedRunTiles": "or finish",
  "behavior.runHistoryRetention.days": "run history",
  "behavior.runHistoryRetention.maxRuns": "run history",
  "behavior.cardChecksAtOnce": "checks at once",
  "behavior.injectGlobalMemories": "notes",
  "behavior.discussionSynthesizer": "writes up a discussion",
  "behavior.answerQuestionsInInbox": "“Answer Claude’s questions” is on again",
  "behavior.answerQuestionsOnWall": "“Answer Claude’s questions” is on again",
  "terminals.defaultNewPaneKind": "new tile opens",
  "terminals.newTileKind": "new tile opens",
  "terminals.scrollbackLines": "scrollback",
  "terminals.textSize": "Text sizes",
  "shell.tileShell": "shell",
  "shell.pathOverride": "program folders",
  "behavior.commandBlocksEnabled": "command blocks",
  "editor.tabSize": "tab size",
  "editor.lineNumbers": "line numbers",
  "editor.wordWrap": "wrapping",
  "editor.showHiddenFiles": "hidden files",
  "editor.textSize": "Text sizes",
  "behavior.fileWatcherEnabled": "files change outside",
  "behavior.externalWriteReloadStrategy": "files change outside",
};

for (const group of PUT_BACK)
  for (const path of pageResetPaths(group.value)) {
    const said = path.startsWith("behavior.models.") ? "Each model" : SAID[path];
    assert.ok(said && group.hint.includes(said), `${group.label} puts back ${path} and doesn't say so`);
  }
console.log("wallPutBack.test.ts ok");
