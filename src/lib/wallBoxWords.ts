/** What the Wall's box says, and what a message is made of. Pure:
 *  `wallBoxWords.test.ts`. */
import { pasteClean } from "./builderInject.ts";
import { shellQuoteJoin } from "./shellQuote.ts";

export type BoxVendor = "claude" | "codex";
export type BoxFile = { path: string; name: string };

export const BOX_ASKS = "What do you want to get done?";

/** The person's words, cleaned (`pasteClean`), then the files as a terminal
 *  takes a dropped one. */
export function messageOf(text: string, files: readonly BoxFile[]): string {
  return [pasteClean(text).trim(), files.length ? shellQuoteJoin(files.map((f) => f.path)) : ""].filter(Boolean).join("\n");
}

/** Two texts that need the one box. */
export const joined = (first: string, then: string) => [first.trim(), then.trim()].filter(Boolean).join("\n\n");

export type Why = "trust" | "signIn" | "question" | "text" | "slow" | "left" | "unsure" | "limit" | "ended" | "endedSent" | "fileGone" | "part" | "closed" | "cleared" | "begun" | "notInstalled" | "notStarted" | "signedOut";
/** The chat is open, and the message is there or still goes in by itself. */
export const WAITS: readonly Why[] = ["trust", "signIn", "question", "text", "slow", "left", "unsure"];

/** One sentence: what holds the message, and what the person can do. `who`:
 *  "Claude", or "Claude · Work" with more than one account. `has`: that chat
 *  has the message as well. */
export function whyWords(why: Why, who: string, has = false): string {
  switch (why) {
    case "trust": return `${who} asks if you trust this folder. Answer in its chat, and your message goes in.`;
    case "signIn": return `${who} asks you to sign in. Do it in its chat, and your message goes in.`;
    case "question": return `${who} asks something first. Answer in its chat, and your message goes in.`;
    case "text": return `There is other text in its chat’s box. Send it or clear it there.`;
    case "slow": return `${who} is taking a while to start. Your message goes in when it’s ready.`;
    case "left": return `Your message is in its chat’s box but wasn’t sent. Press Enter there.`;
    case "unsure": return `${who} hasn’t shown that it got your message. Look in its chat before you send it again.`;
    case "limit": return `${who} is at its usage limit. ${has ? "Its chat has your message, and it is back here too." : "Your message is back here."}`;
    case "ended": return `${who} closed before it got your message. It’s back here.`;
    case "endedSent": return `${who} closed, and Plyloft can’t tell if it got your message. It’s back here.`;
    case "fileGone": return `A file that goes with it isn’t there any more. Your message is back here.`;
    case "part": return `Only part of your message is in its chat’s box. Clear it there. Your message is back here.`;
    case "closed": return `That chat was closed before it got your message. It’s back here.`;
    case "cleared": return `Your message was taken out of its chat’s box. It’s back here.`;
    case "begun": return `You had already written in that chat. Your message is back here.`;
    case "notInstalled": return `${who} isn’t installed on this computer. Your message is still here.`;
    case "notStarted": return `${who} can’t start on this computer now. Your message is still here.`;
    case "signedOut": return `${who} is signed out. Sign in from Settings, or choose another. Your message is still here.`;
  }
}

/** Over the box while no chat can start. */
export const NO_AI = "Plyloft needs Claude or Codex. Neither is on this Mac yet.";
export const signedOutWords = (who: string) => `${who} is signed out.`;

export const NOT_KEPT = "Plyloft can’t save this text on the disk now. Send it before you close Plyloft.";
export const COMMANDS_INSIDE = "Commands work inside a chat.";
/** A command of the AI's or of its shell, not a path. */
export const isCommand = (text: string) => /^\s*(?:!|\/[\w:-]*(?:\s|$))/.test(text);

/** Files of a text kept for days: Plyloft's own copies go after a while. */
export function goneWords(names: readonly string[]): string {
  const all = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  return names.length > 1 ? `${all} aren’t there any more. Add them again, or remove them.` : `${all} isn’t there any more. Add it again, or remove it.`;
}

/** The first of what is waiting, to tell two apart. */
export function firstWords(text: string, files: readonly BoxFile[]): string {
  const line = text.trim().split("\n")[0] || files.map((f) => f.name).join(", ");
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
}
