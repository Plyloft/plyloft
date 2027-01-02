/** Card 6.4: what "Put back" puts back, a group of today's pages at a time,
 *  and all of it in words. `wallPutBack.test.ts` holds the words to the
 *  fields. */
export const PUT_BACK = [
  {
    value: "appearance",
    label: "Look",
    hint: "The theme, screen reader support, what a project opens on, how many wait in the menu bar, and the questions before closing and quitting. Also the color you had before the Wall.",
  },
  { value: "notifications", label: "When it calls you", hint: "Both notifications." },
  { value: "dictation", label: "Dictation", hint: "Holding Space, the model and the language. The downloaded file stays." },
  {
    value: "claude-codex",
    label: "AI",
    hint: "Who builds, how it asks you, who writes up a discussion, checks at once, checks after a fix, your notes in cards, the run history, and what happens to runs that stop or finish. “Answer Claude’s questions” is on again. Each model goes back to its AI’s own default. Your accounts stay.",
  },
  {
    value: "editor-terminals",
    label: "Files and terminals",
    hint: "Text sizes, tab size, line numbers, wrapping, hidden files, scrollback, command blocks, what a new tile opens, what happens when files change outside Plyloft, the shell and the program folders.",
  },
] as const;
