import type { Provider } from "./connectIpc.ts";
import { PROGRAM } from "./connectRunView.ts";

// What a team asks before it starts, one thing at a time, in the same words in
// Connect's form and on the Wall's page of a new team.

export const RUN_ASKS = "What do you want done?";
export const RUN_EXAMPLE = "Add a search box to the orders page, with tests.";
/** `end`: where the other AI is chosen. */
export const missingWords = (no: readonly Provider[], end: string) => `${no.map((p) => PROGRAM[p]).join(" and ")} can’t be in a team now. ${end}`;
export const NOT_SET_UP = "This project isn’t set up yet, so Plyloft can’t make copies of it.";
export const SET_UP_IN_SETTINGS = "Plyloft couldn’t set up this project by itself. In Settings, press Re-detect next to “Read the repository again”, then come back here.";
export const trialWords = (p: Provider, version: string) => `${PROGRAM[p]} ${version} is newer than what this Plyloft was tried with. If it doesn’t work, its chat waits.`;
const notRun = (others: readonly { text: string }[]) => (others.length ? ` Not run by a team: ${others.map((o) => o.text).join(", ")}.` : "");
export const checksAskWords = (others: readonly { text: string }[]) => `The project’s checks need your OK before the team runs them.${notRun(others)}`;
export const SHARED_FOLDER = "They can overwrite each other’s changes and yours. Nothing is checked or reviewed.";

// What each choice means.
export const copyHelp = (branch: string | undefined) => `A copy starts from ${branch ?? "the project’s target branch"}, without what you haven’t committed. The chats don’t see each other’s work until you merge it.`;
export const checksHelp = (others: readonly { text: string }[]) => `They run on this Mac after each task, on the project’s code as the chats changed it, without asking you again. If a task changes the check scripts, Plyloft asks first. It can’t see changes in what they start, such as tests.${notRun(others)}`;
export const TURN_ENDS = "A turn already going has no time limit: its chat finishes it.";
export const joinHelp = (lead: Provider, accounts: boolean) => `More chats join only if ${lead} asks for them. Each is on the model${accounts ? " and the account" : ""} of the last chat here with the same AI.`;
