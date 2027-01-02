import { BUILDER_PERMISSIONS, builderPermissionsHelper, type BuilderPermissions } from "./builderPermissions.ts";
import { CARD_CHECKS_HINT } from "./checkQueue.ts";
import { introLine } from "./claudeAccounts.ts";
import { START_TEAM_HINT, THIS_DEVICE_HINT } from "./planPage.ts";
import { machineWords, platform } from "./platform.ts";
import { PROGRAM_FOLDERS_HINT_MAC, PROGRAM_FOLDERS_HINT_WINDOWS } from "./programFolders.ts";
import { ONLY_ON_THIS_MAC } from "./putOnGithub.ts";
import { restingHint } from "./repositoryPage.ts";
import { howManyWaitHint } from "./settingsShape.ts";
import { shipViaHint } from "./shipVia.ts";
import { SIGNIN_ABOUT } from "./signIn.ts";
import { LEAVE_HINT_TODAY } from "./teamLeave.ts";

type Vendor = "claude" | "codex";

/** What the choice means, whole but short: nothing it allows is left out. */
const ASKS: Record<Vendor, Record<BuilderPermissions, string>> = {
  claude: {
    asks: "Claude asks before it changes a file or runs a command, unless you changed that in Claude.",
    editsCopy: "Claude changes files in the card’s copy without asking. Commands may still ask.",
    neverAsks: "Claude never asks, and can change files anywhere on this Mac. Only for a task you trust.",
  },
  codex: {
    asks: "Codex asks before it changes a file or runs a command that changes anything.",
    editsCopy: "Codex changes files in the card’s copy without asking. The internet and other files still ask.",
    neverAsks: "Codex never asks. It changes files only in the card’s copy, and what needs more fails.",
  },
};

/** Sentences written in a page's own file (`wallBrief.test.ts` finds them). */
export const WRITTEN: readonly (readonly [string, string])[] = [
  ["In each card’s own copy, before any work. $PLYLOFT_PORT_BASE is the first of ten ports that copy can use.", "In each card’s copy, before any work."],
  ["Payment method, invoices, monthly or yearly, and cancelling, in Stripe's billing portal.", "Payment, invoices and cancelling, in Stripe’s billing portal."],
  ["Stripe couldn't take the last payment and is trying again. Your plan stays meanwhile; update your card in the billing portal.", "Stripe couldn’t take the last payment. Your plan stays meanwhile; update your card."],
  ["Your GitHub sign-in, used only to start or join a team. This is separate from the GitHub accounts Plyloft uses for pull requests.", "Your GitHub sign-in, used only to start or join a team."],
  ["Plyloft looks for a new version when it opens and every 30 minutes while it runs.", "Plyloft looks when it opens, then every 30 minutes."],
  ["A short summary of the Getting started tour: which steps you did or skipped, and when. No project names or text. Nothing is sent anywhere.", "Which tour steps you did or skipped, and when. No project names or text. Nothing is sent."],
  ["The owner: the only account that can edit members and team workspaces.", "Only they can edit the team."],
  ["A member. Check what GitHub gives them, and grant anything missing.", "See what GitHub gives them."],
  ["Review every member at once and grant, in one send, what the team gives them: the team repository and every team workspace.", "Gives the team repository and every team workspace. You see it all first."],
  ["Plyloft shows every repository and permission it would grant before it sends anything.", "You see what it grants first."],
  ["A message with the team's invite code. Send it to the people you've invited: they paste it in Plyloft, which accepts the invitation for them.", "They paste it in Plyloft to join."],
  ["Loaded into every Claude and Codex session Plyloft starts for you. The Library lists them, compares them and removes one for everyone.", "In every Claude and Codex chat Plyloft starts."],
];

/** Each explanation of today's pages that is longer than a line, and the line
 *  the Wall's pages say instead. */
function pairs(): readonly (readonly [string | RegExp, string])[] {
  return [
    ...(["claude", "codex"] as const).flatMap((v) =>
      BUILDER_PERMISSIONS.map((p) => [builderPermissionsHelper(p, v), ASKS[v][p]] as const),
    ),
    [introLine(platform()), "Each account signs in on its own."],
    [START_TEAM_HINT, "Paid per member. You buy it where the team is created."],
    [THIS_DEVICE_HINT, "Team features run on one computer at a time, this one."],
    [SIGNIN_ABOUT, "Only for teams. Gives no access to your repositories."],
    [CARD_CHECKS_HINT, "How many run together across projects. In one project, one at a time."],
    [howManyWaitHint(false), "Plyloft’s icon, with a number while something waits."],
    [howManyWaitHint(true), "The number on Plyloft’s icon. Off, the icon stays, with a dot."],
    [PROGRAM_FOLDERS_HINT_MAC, "Where Plyloft looks for claude, codex, git and gh."],
    [PROGRAM_FOLDERS_HINT_WINDOWS, "Where Plyloft looks for claude, codex, git and gh."],
    [/^The program a new shell tile runs\. Left empty it runs your (login|default) shell.*$/, "What a new terminal runs. Empty runs your $1 shell."],
    // What a field says about its value.
    [/^Plyloft can't find (\S+) in the program folders new tiles get\.$/, "New chats and terminals can’t find $1."],
    [/^Plyloft didn't find (\S+) in the folders it knows\. If your shell adds it, this is fine\.$/, "Plyloft can’t find $1. If your shell adds it, this is fine."],
    [/^What Try it runs to show a card's result\. .* It hasn't run on this (Mac|PC) yet: .*$/, "It hasn’t run on this $1 yet. Try it asks you first."],
    [/^What Try it runs to show a card's result\. .*$/, "What Try it runs to show a card’s result."],
    [/ Nothing is saved until you choose Use this\.$/, ""],
    [/^Plyloft couldn't tell how this app starts\. .*$/, "The command you’d type in a terminal, for example npm run dev."],
    [ONLY_ON_THIS_MAC, "Merges the card on this Mac. The project isn’t on GitHub."],
    [shipViaHint("github", false), "Merges the card on this Mac. The project isn’t on GitHub."],
    [shipViaHint("github", true), "Opens a pull request, and merges it when checks pass and the review approves."],
    [shipViaHint("local", true), "Merges the card on this Mac only. GitHub doesn’t get it."],
    [restingHint("installScript", null), "Nothing runs after a release."],
    [LEAVE_HINT_TODAY, "This Mac stops following the team. Your files and GitHub stay as they are."],
    [/You give up your seat on \S+'s Team plan, and this (Mac|PC) stops following the team\. Its clones .* nothing changes on GitHub\./, "You give up your seat, and this $1 stops following the team. Your files and GitHub stay as they are."],
    // The folder itself is in the field.
    [/^Team workspaces land here, which is the default: .*$/, "The default folder."],
    [/^Team workspaces land here: .*$/, "Where new team projects go."],
    [/^From 10 to 24\. (\S+) and (\S+) change the one you are in\.$/, "From 10 to 24, or $1 and $2."],
    [/^The terminal you type in tells (.+) what it prints\. It slows a busy terminal\.$/, "For $1. Slower when busy."],
    [/^Card work always gets the project’s own notes\. On, .*$/, "On, card work also gets the notes kept only here."],
    ...WRITTEN,
  ];
}

/** The line for a hint as it is drawn (this computer already in its words).
 *  What isn't known stays whole: a note about an OK is never cut. */
export function wallBrief(hint: string): string {
  return pairs().reduce(
    (text, [long, short]) => (typeof long === "string" ? text.replace(machineWords(long), () => machineWords(short)) : text.replace(long, short)),
    hint,
  );
}

const OWN: Record<Vendor, string> = { claude: "Claude’s own default", codex: "Codex’s own default" };
export const ownDefault = (vendor: Vendor) => OWN[vendor];
/** "the tool's default" of a summary, by the AI's name. */
export const withOwnDefault = (words: string, vendor: Vendor) => words.split("the tool's default").join(OWN[vendor]);
/** The same for a project's own line, which names the AI of each part. */
export const projectModels = (words: string) =>
  words
    .replace(" The rest follows the rows above.", " The rest is as in Settings.")
    .split("; ")
    .map((part) => withOwnDefault(part, part.startsWith("Codex ") ? "codex" : "claude"))
    .join("; ");
