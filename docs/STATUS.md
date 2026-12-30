# Status

What each version of Plyloft changed, newest first. A new entry goes on top,
as `## vX.Y.Z — headline`, with its bullets under **What.**:
`scripts/release.sh` turns the top entry into the site's changelog draft, and
the `ply:release-notes` skill writes entries the same way every time.

The log starts with the first version released from this repository; the
earlier history stays in the private repository it was exported from.
Published builds and their notes: <https://github.com/MatteoB-adv/ply-releases/releases>.

## v1.191.0 — A team from one goal, and proposed cards that start in order

**State.** Not released. Walks still to be run: see **Verification**.

**What.**
- **Start a team, in Connect.** Its page asks what you want done. Choose **Small**, **Normal** or **Large** and press **Start team**: Plyloft opens Claude and Codex chats, links them and passes the work along, within limits you see before you start.
- **Every report is looked at first.** In a team that works in copies, a finished task has to be in a commit, then your allowed checks run and the reviewer reads the changes. What fails goes back to be fixed, up to the rounds you chose.
- **Create and start.** Cards proposed by an orchestrator can start in order, a few at a time, with **Stop** and **Resume**.
- **After a restart.** A team and a line of cards are paused, and one press goes on with what was left.
- **Newer versions of Claude and Codex.** One that hasn't been proved with this Plyloft can be tried in a team, with a tick.
- **Messages to Codex on Windows.** Now and then a message Plyloft typed sat in Codex's box for up to 30 seconds before it was sent. It now goes as soon as Codex has read it.

### In detail

**What.**
- **One consent.** The page says who does what, about how many tasks it is good for and when it stops. **Change the team** opens the rest: the chats and who reviews, where they work, whether checks run, and the limits: turns (each is one time Plyloft gives a chat something to do, and uses your plan), hours, fix rounds and how many chats the orchestrator may ask for later. In all, also after adding: 12 chats, 40 turns, 12 hours.
- **While it works.** Connect shows the team's tasks: who does each, and whether it is being worked on, checked, reviewed or fixed. What needs you is at the top, with its button. **Show the map** opens the canvas.
- **What Plyloft does.** It opens and links the chats one at a time, and types only its own fixed messages and your goal, only into an empty prompt. It answers no question of Claude or Codex: folder trust, sign-ins and permissions stay yours. A chat that waits for you is named, and holds only itself; Codex chats that share a folder open one after the other.
- **Codex after a quit.** Codex opened again after Plyloft was quit in the middle of its turn could never take a message from Plyloft: its conversation file never said that the turn had ended. A turn from before that Codex was started now counts as over. The same for Compare's **Send**, and for a chat opened again by **Reopen all**.
- **Terminals that are never still.** With a clock in your own Claude status line, or Codex's moving dots, Plyloft could keep saying that it can't tell whether a chat's box is free. It now goes by what the box shows. A question Claude draws above a box with your text in it is seen as a question.
- **Narrow terminals.** In a narrow terminal Claude shortens the line under its box. With a status line of your own above it, Plyloft couldn't tell that the box was free, and a team's chat waited for its first message until you opened its terminal. It now reads the box there too, also under a status line of many rows. Where the line is cut so short that it could hide work, nothing is written. The same for Codex in a terminal so narrow that it drops part of its key hints, when its box is drawn between two lines (the shaded box is under the limits). And nothing is written, by Connect, Compare or to a Builder, while Claude's down arrow has chosen its background tasks: Enter would open them. Text of yours in Codex's box under an empty first row (Ctrl+J, then a word) counts as yours at every width; to a Builder, Plyloft could write over it before.
- **When it stops.** At **Stop**, at any limit, after three tasks in a row that weren't finished, at a usage limit, at **Pause all**, when the orchestrator's chat goes, and at quit. A turn already going finishes. **Resume team** goes on, with one turn for each chat; with nothing left it offers more first. A chat that doesn't answer is woken once more, then its task is given up and the orchestrator is told, also when Plyloft couldn't write to that chat. While your own text is in its box nothing is given up: the chat is named under **Waits for you**. A report that comes after that is still taken, checked and marked as late.
- **After a report.** Every result is about one commit: if the folder moves meanwhile it counts for nothing and costs no round. Checks run in the one line of all checks. "Checks passed" is said only when a check ran. Check files that a task of that chat changed wait for your OK, and again whenever their content changes; after a no, they don't run at the next task either. In a shared folder nothing is asked, checked or reviewed. **Stop** ends a running check and takes a waiting one out of the line.
- **When it is over.** The line says **Ready for you**, or **Finished, with 2 things to look at**. Among them: a check that wasn't run, a task that left no changes in its copy, a task lost in a sudden end, and a chat you paused by hand. Neither line says that the goal is reached. **See the copies** lists each copy with its branch, files, checks and review. A team merges, pushes and publishes nothing.
- **Create and start.** The cards you tick start in order, one to three at a time, for up to 12 hours, each from the branch your cards go to. With a tick, each starts only after you merged the one before. When a Builder finishes, Plyloft presses **Finish and check** once. Nothing is shipped.
- **Versions.** Any later stable Claude Code 2 or Codex 0 can be tried, for that team only. **Also newer versions** covers one that updates itself meanwhile. A version tried is never taken for a proved one.
- **Reports nobody read.** In a team they now survive a restart. **Pause all** also works when something in Connect changed a moment before; it was refused.
- **After the window is loaded again.** A chat of the team that goes on without its terminal in view is named in **Team**, and **Open again** brings the same conversation back with its tasks. That ends the turn it is in. A chat that hadn't got its first message yet is opened anew by itself.
- **A chat you reopened while Connect was off** can't join the team as it is. The team says so, and **Try again** closes it and opens the same conversation with Connect, only while it sits at an empty prompt.
- **With the window out of sight.** macOS stops the page of a minimised window after a few seconds, and of a closed one after some minutes. While a team, a line of cards or an allowed wake is on, Plyloft now keeps it going. The end of a turn that came while nobody saw the window is read there too, so the next message goes without the terminal being shown.
- **Nothing stands still in silence.** Whatever the reason, a chat to start or to wake, or finished work to check, where nothing moves for six minutes is named under **Waits for you** with **Open chat**. So is the orchestrator, after a minute, when it ends its turn and has given no task. Plyloft's log keeps the reason as one fixed word, never any text. A copy being prepared, or checks waiting for their turn or for memory, get 30 minutes, and checks that run are never named.
- **Only on a screen that is up to date.** Before Plyloft types into a chat it waits until everything the terminal printed is drawn, and the bytes go only if nothing more was printed meanwhile. A menu that has just arrived, also with the window out of sight, never takes Plyloft's Enter. This holds for Connect, Compare and a chat's name.
- **Reopen all** goes on with the window out of sight, one session at a time, so a team resumed at the same time isn't left waiting. With no team on, macOS can still hold it until you show the window.
- **An ended team** is no longer offered again as links to recreate after a restart. When the file of teams can't be read, those links are kept.
- **A file that can't be read.** If the team or the line of cards of last time can't be read, Plyloft says so once, in one line, and says where a damaged file is kept.
- **Codex on Windows: which messages.** The ones Plyloft types there: Connect's, a card's messages to its Builder, and Compare's **Send**. A last drawing that came a moment before Plyloft heard its text was written was taken for an old one. It now counts, but only when Codex's box shows all of the text. The other checks are the same: no Enter when something is asked, when somebody typed there, or when the box changed.

**Known limits.**
- A Claude at its prompt with background agents of its own running gets no message from Plyloft until they are done, when it also has a status line or more than one agent: the rows under its box are then more than Plyloft reads.
- In a very narrow terminal Plyloft can't tell whether a chat's box is free and writes nothing there until it is wider: Claude below 18 to 28 columns, by its permission mode, where the mode's name itself is cut; Codex below 32 columns, where it drops part of its key hints, unless its box is drawn between two lines and the end of its last turn or its start screen is in view above it. With about twelve chats open in an ordinary window the terminals are that narrow: a team's Codex with the shaded box then waits until you open its chat or its terminal is wider, and the team's page names it. First for the next version: read the shaded box there too, close the chats of a team that finished, and start hidden chats at an ordinary width. A Claude line cut in the middle of its other words (“1 sh…”) counts as work. So a Claude at rest with commands of its own in the background waits in a terminal below about 32 to 42 columns with one, and 43 to 53 with several, by its permission mode. The same goes for a Builder. The team's page can then say that the chat has something open when it has nothing.
- Whether a Codex turn is from before that Codex was started is told by the computer's clock. If the clock is set back afterwards, a turn that runs can be taken for one that is over; the screen is still looked at. The same can happen with a second Codex opened outside Plyloft on the same conversation. For the next version: remember how long the conversation's file was at the start, and take as old only what was already there.
- Plyloft has to stay open and the computer awake. Its window can be covered, minimised or closed.
- A chat at its prompt with something still running, such as a development server, is woken for new work like any other. A task it already has isn't hurried or given up, since what runs may be its tests: after 6 minutes the team's page names the chat. A team whose orchestrator left something running is "Ready for you" after 6 minutes, not one.
- A chat of a team that is already at work before its first message, for example because you wrote to it, is named under **Waits for you** only after six minutes. It gets its message once it is free.
- A chat that is at work and keeps printing isn't named, however long it takes. Nor can Plyloft write into a terminal that never pauses.
- After a restart the chats of a team can have other numbers in their names, when chats of an earlier team were open before.
- A late report is taken until Plyloft closes, not after.
- A task that comes back late while its chat already has another isn't checked: both are in the same folder.
- The chats don't see each other's work in their copies until you merge it.
- A script that an allowed check calls isn't compared with the project's own. A Claude check (such as `/ppvp`) isn't run for a team, and is named as not run. Checks that write files into the folder run twice the first time, and end as "not run" if Plyloft can't see that the chat is at its prompt.
- **Create and start**: when the line stops during a fix round and that card isn't on screen, the round is forgotten. After **Resume** the card needs you.
- **Create and start**: **Finish and check** is pressed at a clean end of turn with changes. A Builder that ends with a question in plain words is checked and reviewed too. Nothing is shipped.
- A file that git ignores (`.gitignore`, or the copy's own list) doesn't count as work left out of a commit, and nothing says so when other work was committed.
- The orchestrator can give a chat the same text twice at most. That count starts again after a restart; the limit on turns doesn't.
- After a restart, checks and reviews start again only once the orchestrator has made its first Connect call. If it waits for an answer from you, they wait too.
- After a restart, the note to the orchestrator may lack the last output or findings of a check or review.
- A program that Claude itself starts from its Bash tool can put a question of its own in the Inbox. Your answer goes only to that program; it allows nothing else.
- Seen once: a card's review by Codex failed with “Not logged in” although Codex was signed in, and **Review again** worked a moment later. The cause isn't known. Plyloft doesn't try that one again by itself: the card says that the Reviewer isn't signed in, and a line of cards waits there for you.
- Codex on Windows: when its last drawing came before Plyloft's text was confirmed and its box can't be read, or doesn't show the text in a form Plyloft knows, the wait is still up to 30 seconds.

**Verification.** Automated checks, focused on this work, on a Mac: Connect's rules with a pretend clock and pretend chats, the window's part and the screens. The Codex wait: failing first, then passing, for Connect, the Builder and Compare. The rest is still to be run, and to be filled in here:
- [ ] TO FILL IN: the full gate.
- [ ] TO FILL IN: the rehearsal in the app with pretend chats (a team of four; cards that start by themselves).
- [ ] TO FILL IN: the walk on a Mac with the real Claude Code and Codex, with their versions.
- [ ] TO FILL IN: the build, the checks and the walk in Windows 11, and the wait before a message to a real Codex there.

## v1.190.0 — Connect on Windows with Codex too, and sessions that stay yours

**State.** Released on 2026-12-29 for Mac and Windows.

**What.**
- **Codex in Connect on Windows.** A Codex chat gets its Connect tools by itself, whether you installed it with npm or with OpenAI's installer. Codex 0.180.0 asks for no trial.
- **Wake stopped chats, on Windows too.** In **Team**, off until you allow it, with the same limits as on a Mac.
- **Connect: a task and its report are one wake.** They used to take two.
- **Reopening.** A chat that was slow to open when you quit is offered again.
- **A folder that isn't there any more.** Nothing opens there, and Plyloft says which folder is missing.

### In detail

**What.**
- **Codex from npm.** It runs through `node`, so Plyloft couldn't tell which program asked for the tools, and the chat worked by copy and paste. It now follows the whole way: the terminal's own `node` with Codex's own launcher, the one program that launcher can start, and the tools started by that program. If any of these is another one, or changed after its version was read, the chat goes on by copy and paste.
- **Waking on Windows.** Plyloft types one fixed sentence, only at an empty prompt. Codex there takes an Enter that comes with pasted text as a new line, so its Enter is sent after the sentence shows in the box, and only if nothing changed meanwhile.
- **Connect: a task and its report are one wake.** With "Plyloft may start a stopped chat" on, a task that starts a chat used one wake and its report another. They now use one. Each of the two can start a chat once, so one wake can start two chats, and that uses your plan. A task whose report never comes keeps the one it used. A second task uses another. A second report for the same task is refused, as before.
- **A chat is never lost from the reopen offer.** If you quit while a chat was very slow to open, its program could appear after Plyloft had written down what was open, and take the chat off the list. What the quit wrote is now final.
- **A terminal waiting its turn counts as open.** With several opening at once, the last could wait for seconds, and its folder could be deleted or its account removed meanwhile. It now counts from the moment you ask for it.
- **A folder that isn't there any more.** A terminal or a chat asked to open in it started in your home folder without saying so. It now starts nothing, and says which folder is missing.
- **Closing a running tile** no longer waits for the disk.
- **Diagnostics and Try it.** Keys pressed in the new terminal before Plyloft types its command there joined that command. They are now dropped until it is typed.
- **Quitting** no longer asks about a chat that is only opening because its terminal came late.

**Known limits.** On Windows: two Codex chats that begin together in one folder can't be told apart, and neither is woken; opened one at a time they are. If something changes between the sentence and its Enter, the sentence stays in Codex's box, unsent, and that wake is spent; **Team** says so until that box is empty. An npm Codex works by copy and paste while `NODE_OPTIONS` asks Node for anything but a few known harmless settings. **Wake Claude for reviews** stays on Mac only: Claude there asks for a token that Plyloft doesn't have and doesn't look for. A chat inside WSL, or started through a program Plyloft doesn't know, works by copy and paste. Codex asks once, for a new folder, how to protect your files (its own sandbox): that answer is yours, and until then the chat can't work. A chat whose terminal is there but that goes on opening for more than twenty seconds still counts as working when you quit: Plyloft can't tell what it does. A conversation reopened without naming its account doesn't count for that account until its turn comes; if the account was removed meanwhile, it isn't opened. When the disk doesn't answer for five seconds at quit, Plyloft quits anyway, and the next start settles what was still written as running.

**Verification.** Automated checks on a Mac and in Windows 11 (ARM), with the hostile cases: another program in the terminal, a program put in Codex's place, a second Codex in the same terminal, a script that isn't Codex's, a number used again. Walked in Windows 11 with the real Claude Code 2.1.358 and Codex 0.180.0, from npm and from OpenAI's installer: tools, messages, tasks and reports, a review, `/new`, waking both, closing a chat while it listens and quitting, with nothing left running. Walked there again with everything together: a permission of one wake, on a build that offers one, brought a task and its report to two Codex chats, each sentence with its Enter; quitting twice while four sessions reopened, all four offered again; three terminals closed and Plyloft quit at once; keys pressed at once in Diagnostics' terminal; Claude, Codex and a shell in a folder that was taken away. Walked on a Mac with the real Claude Code 2.1.358 and Codex 0.180.0: Claude, Codex and a shell in a folder that was taken away, then put back; a task and its report between Claude and Codex took one wake, and neither sentence went over a draft; three chats closed and Plyloft quit at once; quitting twice while four sessions of two projects reopened, all four offered again, and then **Reopen all**; keys pressed at once in Diagnostics' terminal. The steps were pressed through the test build's own bridge, not with a real mouse. Not tried: `/resume` in Codex on Windows, a computer with an Intel processor, a Codex that updates itself while a chat is open, and a listen longer than a minute.

### For whoever releases or tests

- `release.sh` checks, before it builds, that `node_modules` is what `package-lock.json` says, that each Tauri package goes with its Rust crate, and that the site's checkout is up to date with no changelog draft somebody edited. The draft nobody touched is put aside, with its copy, and the release goes on. For the rest it prints the commands to run and discards nothing.
- `vm-build.sh` says "built" only for its own run and for the branch's own commit; a second build at the same time is refused.

## v1.189.0 — Sessions open without holding the window

**State.** Released on 2026-12-26 for Mac and Windows.

**What.**
- **Opening sessions.** The window no longer stops while terminals get ready, which showed most on a busy Windows computer.
- **Quitting while sessions reopen.** The ones that hadn't started are offered again next time.
- **Shells.** What you type as soon as a shell shows is kept.
- **Search.** One row for each conversation, with when it was last used.
- **Connect.** After a restart, links show each chat's title, and say when they can't be offered again.
- **Libraries.** Updated, with the versions that close known security advisories.

### In detail

**What.**
- **Links from last time have names.** With a chat you never named, Connect said "Claude chat 1" after a restart, while Terminals and the Inbox had its title. It now shows that title. Connect still saves no title with the links, since one can hold a piece of what you wrote: it asks Terminals' own record each time it draws them. With Connect off, the list is no longer cut at its last line.
- **One row for a conversation in search.** A chat opened six times was six rows under **Terminals sessions**, with no date. It is one row now, as it was used last, and says when.
- **What the Inbox says of a question you declined in the chat.** To a screen reader it could go on saying that the question went back to the chat, about an earlier one. What was said now goes when that chat asks again or its question leaves, and a question Claude had already withdrawn is never said to have gone back.
- **A git that doesn't answer no longer holds the window.** Opening a terminal asks git which project and commit its folder is at, and waited for as long as git took. Git now has two seconds in all: past them it is stopped, the log says so, and the terminal opens anyway. For a Claude or Codex chat the question is asked before, in the check that already runs, so the window doesn't wait for it at all. Quitting stops a git still at work.
- **A Codex chat opens sooner on Windows.** Plyloft gives a Codex chat that uses its skills a folder of its own, linked to yours. Without Windows' Developer Mode each folder link started a program (`cmd.exe`), a dozen or more one after the other, while the window waited. Windows is now asked directly. The log of a slow opening also says which part was slow.
- **Opening a terminal no longer holds the window.** On a slow or busy computer the window could stop for seconds while a terminal was prepared: 14 seconds once, reopening four chats on Windows. That work now goes on beside it, one terminal at a time. A tile you close meanwhile starts nothing, and neither does one still being prepared when you quit: that one is offered again next time. A conversation asked for twice while it opens is shown, not opened twice.
- **What you type as soon as a shell shows is kept.** The tile shows before its terminal is there, and those first keys were lost. A shell now gets them all, in order, once it has started.
- **Quitting while a chat opens.** Plyloft said that a session was working and that its turn would be lost. A chat that is only opening has no turn, so it no longer makes the quit ask; it is offered again next time.
- **"Opening the conversation…" goes when the chat is there.** On Windows a slow start could leave Claude's own box drawn with a line missing, and the words stayed over the open conversation until the tile was resized.
- **The team library's requests are nobody's project.** "team-check needs your OK" was counted in the sidebar for whichever project was active, so one with nothing open went on saying "3 need you". The Inbox still lists and counts them.
- **Connect after a restart.** The line above the terminals went on saying "Turn it on before you reopen them" with the chats open again: it now says to turn it on, then close and reopen them. A link with a chat Plyloft doesn't know yet says that it can't be offered after a restart.

**Known limits.** A chat that Terminals has no title for is still "Claude chat". Two chats with the same title are numbered. A conversation renamed between two openings is found by either name, and shown under the one that matches. What you type into a Claude or Codex tile, or a card's **Try it**, before its terminal is there isn't kept: it could answer a question you haven't seen, such as whether to trust the folder. Nor are more than 4,096 characters typed so early into a shell. A chat that takes more than twenty seconds to open counts as working when you quit. Closing a running tile doesn't wait for git, but still saves its record on the window's thread, so a very slow disk can be felt there. A session opened without git's answer isn't warned of others in the same project. A folder that itself doesn't answer (a network disk) can still hold the start of the program. Any Claude or Codex chat open in the project changes Connect's line, not only the ones it linked.

**Verification.** Focused automated checks. On Windows 11 (ARM), in a test program: fourteen folder links took 451 ms with `cmd.exe` and 3 ms now; the whole folder of a Codex chat about 0.6 s before and 0.1 s now. That this was the 1.2 s seen once in the app fits what was measured but isn't proved, and neither is any tie to the 12 seconds of 1.188.0. The height of the list measured in a browser with the app's own styles. The opening off the window's thread: tests on the Mac and in Windows 11 close the tile and quit at each step of a start. Walked with the real Claude and Codex on a Mac and in Windows 11: reopening four chats, the longest pause of the window was 51 ms on Windows and under 1 ms on a Mac, and four chats out of four were offered again after quitting at once. On Windows, a space typed in Claude while it started was lost once in three tries; why isn't known. Not tried again: a Windows computer as slow as the one that stopped for 14 seconds, and **Reopen all** from the Inbox with several projects.

## v1.188.0 — Connect on Windows, and search in your past chats

**State.** Released on 2026-12-26 for Mac and Windows.

**What.**
- **Connect on Windows.** Two Claude chats exchange messages by themselves, as on a Mac. Off until you turn it on.
- **Inbox on Windows.** When Claude asks you to choose, you can answer from the Inbox there too. Off until you turn it on.
- **Search.** ⌘⇧H (Ctrl+Shift+H) finds a past Claude or Codex chat by what was said in it.
- **Connect.** A Claude chat that left Connect after `/clear` or `/resume` is named, with the way to bring it back.
- **Computer CPU.** On Mac, a server a session left behind stays under that session.

### Connect and answers from the Inbox, on Windows too

**Where.** For Windows. On Mac only the notice about a Claude chat outside Connect and the words after a restart are new.

**Why.** On Windows two chats could only be linked by copying each message by hand.

**What.**
- **Connect on Windows.** Chats opened after you enable Connect exchange messages by themselves, as on a Mac. Off until you turn it on.
- **A version not proved on Windows is tried first.** Connect asks you, in each workspace, and again after a restart of Plyloft. Claude Code 2.1.358 is proved there; every other version, Codex included, is tried first.
- **Who may use a chat's channel.** Only Plyloft's own helper, started inside that very terminal. Plyloft asks Windows, not the program that calls, and in doubt turns it away.
- **What isn't there** is said above **Enable Connect here**, no longer below it.
- **A Claude chat outside Connect is named**, on Mac too. After `/clear` or `/resume` the chat leaves Connect, as before; the canvas now says which one and how to bring it back.
- **After a restart, one way back**, on Mac too. A chat reopened before Connect is on has no Connect tools: every place now says to close it and reopen it with **New → Resume…**, and the Inbox says to turn Connect on first. A new team no longer says that a chat stopped listening before the team was there.
- **Answer Claude's questions in the Inbox** (Settings › Cards › AI and models) is on Windows too, as on a Mac: off until you turn it on, only your own answer is sent, and in doubt the question goes back to the chat. A question is taken only from the helper that this very Claude started.

**Known limits.** A Codex installed with npm, and anything inside WSL, works by copy and paste. Plyloft can't wake a stopped chat on Windows. A chat on trial takes part in a team as on a Mac, and like there can't be given decisions to make for you. A Codex chat changed from its own menu is noticed at its next Connect call, not before. After `/resume` in a Claude chat, Connect can take up to half a minute to say that it left; what that chat asks Connect meanwhile is refused. As on a Mac, a hostile program of your own account isn't stopped by this. In the Inbox, one question at a time for each chat: a second one meanwhile is asked in the chat after a few seconds. A Claude started through another program asks in the chat, and the setting says so.

**Verification.** The full checks on a Mac, and on Windows 11 (ARM) the Connect, Inbox and helper tests with the real helper in a real terminal: one started from outside or through another program gets no word, and closing the chat leaves no process, no pipe and no thread. With the real Claude Code 2.1.358 in the Windows app: messages both ways, ask and reply, a review approved by hand, nearly seven minutes of listening, `/clear` and `/resume`, a team with its task taken up again after a restart, and quit. In the Inbox there: one question, two with several choices, own words with accents, back to the chat in four ways, and closing the chat or quitting while one waits. Not tried: a native Codex on Windows, copy and paste into a real Codex there, and a Claude that updates itself while its chat is open. The app froze once for 12 seconds when a second chat was resumed, on a busy computer; the cause isn't proved, it didn't come back in the next walk, and the log now says how long each step took when a terminal takes more than a second to open.

### Small things put right

**What.**
- **A server left behind stays with its session** (Mac). What a session leaves running on its own, such as a database started by a test, was under **Started in Plyloft, session not known**. Each terminal now carries a random number that means nothing outside this run of Plyloft, and what starts there inherits it. Plyloft looks for that number and keeps nothing else of what it reads there: not in memory, in a log or in a file. It looks only in programs that started in Plyloft or, when macOS can't say which did (Plyloft opened from a terminal), in your other background programs too.
- **One advice for a task that waits.** Connect's Team said two things of the same task, "Send it the tasks message" and "ask it once to use Connect". The first is now the only one, and it isn't there while the chat works or while Plyloft wakes it by itself.
- **The Inbox's "Not sent" note** has the chat's current name after a rename, for screen readers too.
- **Resume in the project folder** (a Codex chat whose copy was thrown away) opens it there. Codex asked which folder, with the one that is gone already chosen; Plyloft now tells it the folder, at every resume of a Codex chat.
- **Work without a name** (Windows). Programs too short to be seen by any look were counted in a session's cores with no name beside them. They are now **programs that ended**.

**Known limits.** The number doesn't help for a program whose session has ended, one that clears its environment, or one macOS hides (its own programs), unless something under it shows it: it is then where it was before. Codex chats that aren't terminals, and card checks run outside one, don't carry it. When macOS can't say what started in Plyloft (Plyloft opened from a terminal), an app opened from a session with `open` counts for that session. A task and its report can take two of the wakes you allowed. If Codex's tools take more than 15 seconds to start and two messages are sent meanwhile, Plyloft can still miss the one that waits; the guide now says to send one and wait for its answer. Waiting longer was looked at and left out: a message sent soon after Codex's folder question would then need repeating every time.

**Verification.** Focused automated checks, one with a real server on a Mac left behind twice over, by itself and under an `sh`. A look at 1,458 processes takes 5.1 ms, as before (development build); the first one took 54 ms with Plyloft opened from a terminal, when each program is asked once. On Windows the Job Object already holds all a session starts, so its terminals carry no number. Walked in the Mac app with the real Claude and Codex: the figures, a server left behind before and after its terminal closed, the wakes, the advice in Team, the note's name, and quit with nothing left. On Windows: the figures and the words. Not tried: a second Plyloft started from inside a terminal.

### Find a past chat by what was said in it

**Where.** For Mac and Windows.

**Why.** History found a Claude or Codex session only by its title. A decision taken in a chat two weeks ago was there, with no way to look for it.

**What.**
- **⌘⇧H** (**Ctrl+Shift+H**) has **Chats**: the past Claude and Codex conversations where one message has all the words you type. Each shows who said it, the words around it, the project, the Claude account when there is more than one, and when. In this project or in all of them, the most recently used chat first. Case and accents don't matter.
- **Press one** to go to its session, or to resume it where it ran, with the same checks as **Resume…**. One that can't be resumed says why.
- **Only what you and the AI wrote** is searched: not what tools read or printed, not reminders, thinking or images. What looks like a password or a key is hidden, as in the Inbox.
- **Nothing is copied.** Plyloft reads the files Claude and Codex keep on this computer, only while you search. No index, nothing saved or logged, and what was found is forgotten when the search closes.
- It works without ripgrep. Cards and runs still need it: one line under the search says so and how to install it, in place of the red notice. When a chat couldn't be read, the search says so.

**Known limits.** One result per chat, its first message with all the words; 100 chats at most. Words said in two different messages don't match together. A plan Claude shows in its own approval menu is a tool's input, so it isn't searched. The chats of a card's Builder, planning conversations, subagents and Codex chat tiles aren't searched, as **Resume…** doesn't list them. A chat that can't be resumed can't be read in Plyloft: there is no reader for it. A password of no known shape stays readable in an excerpt, and a harmless value can be hidden. On Windows a Codex chat still open can come lower in the list than it should. A chat continued on another account more than 28 days ago can be listed twice, once per copy: the session record that links the two is gone by then. A chat whose title also matches is both under **Terminals sessions** and under **Chats**.

**Verification.** Focused checks on the branch: 329 Rust tests (the new module's and its neighbours'), 165 window tests in 6 files, `tsc`, the style and command checks, and a compile check for Windows with its tests. All on made-up files. Secrets go through the real cut and then the real mask, in fixed cases, with a very long message cut at every character of what opens a secret, and in 1,500 random messages at every run (60,000 once, by hand): none shows. Speed of the search itself (measured before messages were given whole) on 4.2 GB of made-up chats (700 files, optimised build, Mac mini), files not in memory yet: on the internal disk the first result in 0.1 s and the whole search in 1.5 s; on an external disk 0.5 s and 6.4 s. With the files already in memory 0.03 s and 0.4 s. While other builds were running, on the external disk, the slowest run took 5.3 s to the first result and 32 s in all. A search stopped within 14 ms, and the process peaked at 22 MB. Walked in the Mac app with real chats made for it, a made-up password and token among them, and more briefly on Windows, where its tests pass too. Not tried: a large real history, two Claude accounts, another drive on Windows, and timings there.

## v1.187.0 — Answer from the Inbox, and teams that keep their work

**State.** Released on 2026-12-26 for Mac and Windows.

**What.**
- **Inbox.** On Mac, when Claude asks you to choose, you can answer from the Inbox. Off until you turn it on.
- **Connect.** On Mac, a team keeps its tasks, reports and proposed cards after a restart, and you can let Plyloft wake a chat that stopped.
- **Computer CPU.** The sidebar names the session that keeps the computer busy, and lists what each one uses.
- **Findings.** The Reviewer's findings still to send when Plyloft closed wait for you, with **Send**, **Copy** and **Discard**.
- **Settings.** A name typed as the page opens is kept.

### Answer Claude's questions in the Inbox

**Where.** For Mac, for now. Off until you turn it on.

**Why.** The Inbox showed what a session asks, but answering meant opening it.

**What.**
- **Settings › Cards › AI and models › Answer Claude's questions in the Inbox.** With it on, when Claude asks you to choose, the question and its options are on its row in the Inbox, before the other rows. Choose, or write your own answer, then **Send to Claude**. Several questions, or several choices, are read again before they go.
- **Only your answer is sent**, to the chat that asked. Nothing is picked or suggested for you. **Just answered** shows for a minute, where the question was, what Claude got, and the chat keeps it.
- **Answer in the chat** gives the question back to Claude's own menu, at any time. So does going to that chat, from anywhere in Plyloft, and about 10 minutes without an answer. When you are already in the chat, Claude asks there as always.
- **What you picked or wrote** stays while the question waits. If the question leaves before you send, the Inbox says so in a line of its own, with the chat and the question named, and keeps your words until **Dismiss**.
- **When it can't work**, for example with an older Claude, the setting says why.
- **Permissions, plans, folder trust and sign-ins** stay in the chat, as before. Your own Claude hooks keep working.

**Known limits.** On Windows the setting isn't there yet: the check on who may ask needs its own version for Windows, tried on a real PC. Only for Claude 2.1.358 or later, and for chats opened after turning it on. While a question waits, the chat says that it is in Plyloft's Inbox and doesn't show it, until you go to that chat. In a grid of tiles, that is when you click its tile. A question with drawings to compare is asked in the chat. If one of your own hooks also answers that question, Claude may ask in the chat after you answered. Card planning chats and Codex still ask in the chat.

**Verification.** An experiment with the real Claude 2.1.358 in a test folder (2026-12-25): one and several choices, own words, time over, a hook that fails or is stopped, Esc, a resumed and a background session, and the person's own hooks. Automated checks. Walked in the app on a Mac with the real Claude 2.1.358 (2026-12-26), ten steps: one and two questions, own words, every way back to the chat, a double click, a permission, turning it off, quitting and reopening. What it found is fixed and walked again the same day, an answer on three lines included. Not tried: the 10 minutes running out, a narrow window.

### See which session keeps the computer busy

**Where.** For Mac and Windows.

**Why.** With several sessions working, the computer could be full with nothing saying which one to look at: what weighs is often not the AI but the emulator, tests and databases it started.

**What.**
- **What your sessions use.** The arrow beside **Computer CPU** lists open sessions, Builders and card checks, the heaviest first: about how many cores, how much memory, and the names of the heaviest programs. It counts what each one started, short-lived programs too. Press one to go to it. The same figures are in the tooltip of the session's row. Plyloft's own part has its row, and so does what started in Plyloft without a session that can be named.
- **The computer is busy.** After a whole minute at 90% or more, one quiet line under **Computer CPU** names the session that uses the most and opens it, if it uses at least one core and a tenth of the computer. Otherwise it says what your sessions use together, or what Plyloft sees them use. It goes when a minute averages under 75%, and for a minute after the session it names ends. Card checks that come and go beside it don't take it away.
- **Plyloft only tells you.** It stops, slows and reorders nothing. Only names of programs, never what they were started with, and nothing is saved.

**Known limits.** Figures are averages over 20 seconds, a minute while the computer is busy. On Mac, a server whose starter is gone before Plyloft sees it (as `pg_ctl` does) has no session: it is under **Started in Plyloft, session not known**, or in **Everything else** when macOS doesn't say it started here, as when Plyloft itself was opened from a terminal. What a detached program did after the last look before it ended isn't counted. That row relies on two things Apple doesn't document: without them Plyloft says less, never that a session isn't the cause. Programs of another user (`sudo`, `top`) count when they end, all at once, less one core for the time they were seen running, and not at all when that is more than the computer could have done since the last look; their memory doesn't count. On Windows, an app opened from a session counts for it, and a computer with more than 64 logical processors has no figure for the whole computer.

**Verification.** Focused automated checks, some with real processes on a Mac. A look at 1,480 processes takes 5.4 ms, 0.11% of a core at the fastest pace (development build). A pretend server started as `pg_ctl` does used about 45 s of processor time in 45 s: 44.8 are under **Started in Plyloft, session not known**. So are 44.9 of a command a shell left behind with `(command &)`. Work with `ps` and `top` always beside it: 92.3 s told of 92.2. Walked on a Mac with pretend loads (2026-12-26): 3 cores, short-lived programs, detached ones and 1 GB of memory were read right, the line came in about a minute, and a look cost 0.06% of a core. The walk found the open list cut when its rows changed, fixed since for every ⋯ menu. Walked on Windows 11 too, in a virtual machine (2026-12-26): the figures, the line, the press on it, the list while its rows change, and a quit with nothing left; a look cost 0.08 to 0.14% of a core there. Not tried there: long names, a narrow window.

### A team of chats that doesn't lose its work

**What.**
- **After a restart** (Mac) Connect still has the team's tasks, their reports and the cards the orchestrator proposed. A task that was open reads **To resume**, and only your press gives it again. The orchestrator follows its cards again.
- **Listening** no longer ends in silence. Connect and the Inbox say it five minutes before and after, and one press starts the whole team again.
- **Wake stopped chats**, off until you allow it: when a task or a report waits, Plyloft types one fixed sentence in the chat that stopped. You choose how many times and for how long.
- **From a report to the next step.** Ask for a review with the request already filled in, or run the checks of the card the chat works in.

**Persisted file.** `connect-work.json`, in Plyloft's app data on this Mac: tasks, reports and proposals with conversation IDs, for 30 days and up to 1 MiB. **Forget them** deletes them, also with Connect off, and so does removing the project. A copy of a file that couldn't be read is kept 30 days. Consents, delegations and the permission to wake aren't in it. A file that can't be read is set aside and Connect says so. Migration test: `a_file_from_1_187_0_still_opens`.

**Also fixed.** A chat that confirms a task and ends at once has received it. macOS refuses a time limit on a channel whose other end is gone, though the confirmation is still there to read, and the task read "uncertain" (also in 1.186.0).

**Known limits.** Mac only. Keep listening depends on the chat calling Connect again when Plyloft asks. A Codex chat where something was sent since it last used Connect isn't woken: Plyloft can't tell which conversation it is in. After anything sent while it works or asks (a second message, one queued with Tab, an answered permission), or after a Tab at any moment (at a free prompt Codex 0.180.0 sends plain words with it, and only completes `/new`; a second Tab wasn't tried), it isn't woken until you ask it, at its free prompt, to use Connect. The same can happen right after it opens, when two things are sent within 15 seconds. If its MCP servers take longer than that to start and Codex shows its prompt as free meanwhile, a message still waiting there can be missed: not seen, not ruled out. A message sent in more than one press, such as one with lines added by Shift+Enter, may need asking again. A file saved by a newer Plyloft is left as it is, also by Forget them. An open question in a chat of the team holds every wake, without ending the permission. Checks run only for a card: a chat in another folder is asked for a review, not checked.

**Verification.** Focused automated checks, with no real Claude or Codex: restart with tasks in each state, a damaged, too large and newer file, a wake refused with a question open, text in the box or an unknown state, two chats that wake each other stopping at the number set, a changed conversation, a chat that isn't free beside one that is, a failed read, texts and copies past 30 days, a disk that doesn't answer. Walked with real Claude and Codex on 2026-12-26: the team, its tasks and its proposal came back after a restart and nothing started by itself, one Resume gave the task once, 2 proposed cards made exactly 2, one fixed sentence woke a chat within the limit, text in the box held the wake and Team said why, a pause and a restart ended the permission.

**Fixed after that walk, and walked again the same day** with the real Claude and Codex (after a restart Codex was woken with no message more; a message queued or sent with **Tab** held the wake until Codex used Connect again). After a restart Codex was never woken: the setup message, sent before the links are recreated, counted as something typed at an unknown moment, and asking the chat once wasn't always enough. Codex says when the turn behind each Connect call began, and Plyloft now goes by that (measured with Codex 0.179.0 and 0.180.0 against a pretend model), only when nothing else sent there can still be waiting: a message queued with Tab, two sent at once and a clock set back count too. **Stop** under Wake stopped chats can be pressed while another Connect action runs. A task that arrives no longer refuses **Allow**. Finished tasks from last time are folded and leave the panel its height, names don't break inside a word, the focus of the Team tab isn't cut, the window can't be scrolled up, and one chat has one name in the lists of last time.

### A dependable base for 1.187.0

**What.**
- **The Reviewer's findings after a restart.** Findings (or an approval) that were still to send to the Builder when Plyloft closed no longer go by themselves: they wait on the card and in the Inbox with **Send**, **Copy** and **Discard**, like any other message that never went in. Discarded ones stay discarded. The Inbox names them also in projects not opened yet. When Plyloft closed while they were going in, the card and the Inbox say that they may have arrived already. **Copy** and **Discard** win over a **Send** that is still looking at the session. Findings that did arrive go to a session started with **Start fresh** by themselves, as before.
- **A name typed while Settings opens.** What you type in a project's **Name** or **Setup command**, or in an area's **Version files**, as the page is loading or its setup is read again is kept. The page could put the old text back over it. A new card's title typed and sent the moment its field appears makes the card.
- **The Mac update carries Apple's ticket.** The app inside the automatic update has its own notarisation ticket, as the one in the installer. `release.sh` packs and signs the update again after the ticket is attached, checks it, and stops before publishing if any of it fails. A ticket that Apple hands out late is asked for again for up to 5 minutes, for the installer and for the app; `release-verify.sh` reports an update without it.
- **For who works on Plyloft.** The walks' test tool reads its accounts and repositories from `walk.env` and doesn't start without them. The rehearsal also plays a team in Connect, a GitHub Issues board where a card is deleted at once, and the smallest window. Three tests that failed on a busy Mac no longer depend on its speed; for one of them git's own maintenance is off, in the tests only: Plyloft leaves it as the person's git has it.

**Known limits.** Findings of a review that ends in this run, and those kept for a Builder that never started, still go by themselves at its empty prompt. That Apple gives the app its ticket at this point of the release is seen only in the first real one.

**Verification.** Automated checks. The Name test failed 3 times in 150 on a busy Mac before the fix and never after; the quit tests pass 20 of 20 on one. The update's repacking was tried with a throwaway key on a copy of the test app: signature, contents and code signature hold. The three new rehearsal scenarios pass in the app, and the GitHub one fails on a build from before the 1.186.0 fix it is for. The findings after a restart are rehearsed in the app too, sent once and discarded, with the review written into the board file as Plyloft leaves it: no Reviewer ran. So is a project's **Name** typed as Settings opens. A quit in the middle of a Send hasn't been walked. The wait for Apple's ticket is tested with a pretend `stapler`.

## v1.186.0 — Always know what is going on, and nothing gets lost

**State.** Merged on 2026-12-25 (pull request 43). Released on 2026-12-25 for Mac and Windows.

**What.**
- **Inbox.** It shows what each session asks, in its own words. **Next one waiting for you** (**⌘⇧D**, **Ctrl+Shift+D** on Windows) takes you to the session that has waited longest, in any project.
- **Card closed.** The Builder still says what it is doing, and still gets the result of its checks.
- **Messages** that couldn't go in are kept, also after a restart, until you send or discard them.
- **Coming back.** The Inbox says what happened while you were away, and **Reopen all** brings back the sessions of every project, one at a time.
- **Memory.** New card checks wait when the computer is short of it, and start by themselves when there is room.
- **Team.** On Mac, a team of chats starts in one place in Connect. You see each task and the files that changed, and the orchestrator can propose cards that only you create.
- **Terminals.** One program that stops reading no longer holds the others, the window or quitting.

- **A card deleted as soon as it is made**, on a GitHub Issues board, stays deleted and its issue closes with it. It came back when its issue got its number during Undo.

**Known limits.** Not tried yet: a computer that really sleeps, and a very narrow window.

**Verification.** A walk on a real GitHub Issues board on a Mac (2026-12-25): a card made just before a quit, two quick titles, cards proposed by a real Claude, each with one issue. It found the card that came back, fixed with a test.

### The Inbox takes you to what waits, and says what happened while you were away

**Where.** For Mac and Windows.

**Why.** With many projects open, finding which session waits meant opening each one, and coming back after an hour meant looking around for what had changed.

**What.**
- **The question, in the Inbox.** A session that asks shows its own words on its row, to read; you answer in the session. When Plyloft can't read them for certain, it says "Asks you something". Passwords and keys in a command show as "•••" there; the terminal shows it whole. The words are never saved or put in a notification.
- **Next one waiting for you** (**⌘⇧D**, **Ctrl+Shift+D** on Windows, also in **⌘K** and in the Inbox) opens the session that has waited longest, in any project, then the cards, the oldest first.
- **⌘K** finds open sessions by name, and the cards of your other projects.
- **Reopen what was open.** After a restart the Inbox lists every project's sessions in one place: **Reopen all**, or one project. They open one at a time, **Stop** leaves the rest on offer, also after another quit, until you open a session in that project (a shell counts), and nothing reopens by itself. **History › Sessions** and **Resume…** still have them.
- **While you were away.** After 10 minutes without using Plyloft, or after the computer slept, the Inbox says what happened: checks passed or failed, reviews, pull requests merged, runs and sessions that finished or stopped, messages not sent. Each line opens its place. With nothing to say, it isn't there.

**Known limits.** A password or key is known by its shape: one of no known shape stays readable in the Inbox, and a harmless value, or the first word after one at the end of a row, can be masked. While you were away shows a card's last checks, not how many there were. A session whose first words gave it its name reads "Claude session" there. A message you sent before you left and that never went in is under **Needs you** only. A session that was already over when Plyloft came back isn't told of. An external disk that is unplugged counts as a folder that is gone: a session in it isn't offered again after the next quit, and stays in **History**.

**Verification.** Automated checks; a walk on a Mac with a pretend Claude and Codex, and one on Windows with the real ones (2026-12-25). Reopen all is part of the rehearsal. Not tried: a computer that really sleeps, a very narrow window, and the last page of a real Claude question with several parts.

### What each session is doing, true with its card closed too

**Where.** For Mac and Windows.

**Why.** Plyloft followed a Builder through its card's page. With the card closed, the sidebar kept its last word, a question wasn't told, and the result of the checks could never reach the Builder. A quit dropped the messages that were waiting, and one value Plyloft couldn't read in its settings reset all of them.

**What.**
- **Sidebar, Inbox and notifications** say what a Builder is doing with its card closed, or never opened: a question at once, your turn only when its turn is proven over. When Plyloft can't tell, it says "session open", never "working". The rows of the other projects read the same state: they said "working" of any open Builder.
- **The checks' result** goes to the Builder once, whichever page is open. A result left over from before a restart, or from a session that ended, is shown on the card with **Send**, **Copy** and **Discard**. While it waits for the Builder's prompt, it gives the same signs as any other message (the card's sentence, "1 message waiting", the quit sheet), and so do the Reviewer's findings.
- **Messages that wait** for a Builder's prompt show beside its session in the sidebar, survive a quit, a crash and the end of their session, and are then on the card and in the Inbox, also for projects not opened yet. Only a press sends them. When Plyloft had started to type one, it says that it may have arrived. The sheets before quitting and before closing a session say how many there are, and a quit asks also when only messages wait.
- **Copied findings** of the Reviewer aren't sent as well after a restart.
- **Settings.** A value Plyloft can't read goes back to its default alone; the others stay, the file is kept, and Plyloft says which it was.
- **True words.** Finish and check no longer says "still working" of a session whose turn is over. The quit sheet no longer says that nothing stops with a terminal open. Checks that wait and checks that run each count their own time.
- **Codex on Windows.** **Sign in** in Diagnostics runs `codex.cmd login` when Codex was installed with npm: PowerShell refused `codex login`. The same for Claude, and for updates through npm.
- **A Claude chat just opened** no longer says Working while its welcome screen moves.
- **Your corrections**, kept for the improvement proposal, no longer hold the codes a mouse click leaves in a terminal; those already saved are cleaned when read.
- **Scrollbars and checkboxes** follow the theme picked in Plyloft, not the computer's.

**Known limits.** With a card closed, a turn that ends without Claude's or Codex's own closing line reads "session open". A message over 256 KB isn't kept across a quit: Plyloft says so while it waits. Checks stopped by a quit count as not run. When Plyloft closed just after it told a Builder the checks' result, the card can only say that the Builder may have been told. The welcome screen was tested on an imitation, not on a recording of Claude 2.1.358.

**Verification.** Automated checks; a walk on a Mac with a pretend Claude and Codex, and two on Windows with the real ones (2026-12-25). What they found (the quit sheet that stayed closed with only messages waiting, a still Builder called working from another project) is fixed and walked again on Windows. Not tried: the command that **Sign in** runs for Codex on Windows, since Codex was signed in already.

### A rehearsal of the riskiest moments, before every release

**Where.** Nothing changes in the app itself.

**Why.** Walks by hand with a pretend Claude and Codex found defects that the automated tests missed: words typed into a question, messages out of order, a result that never arrived.

**What.**
- **One command** (`scripts/rehearsal/run.mjs`) repeats those walks on a Mac in about 10 minutes, with a pretend Claude and Codex: no AI, no GitHub, no plan used. It says what held and what didn't, with the evidence ([design](app-tester/DESIGN.md), "The rehearsal").

**Known limits.** Mac only. It doesn't prove that the real Claude and Codex still draw the screens the pretend ones draw.

### New card checks wait when memory is short

**Why.** A Mac with 16 GB froze twice with several agents and builds running together: its memory was full. And on a project whose cards are GitHub issues, the window stopped while GitHub answered after every change to a card.

**What.**
- **New card checks wait** when the computer is short of memory. The card, the Board and the line under *Computer CPU* say so. Checks that already run are never stopped or slowed.
- **They start by themselves** when there is room again, or after about 10 minutes, always one after the other. With no other card check running, the first starts after 2 minutes.
- **The checks of a release** don't wait: you asked for the release, and *Stop the release* ends them.
- **Start anyway** on the card runs that card's checks at once.
- **A few low seconds don't count.** On a Mac, Plyloft goes first by what macOS itself says about memory; disk space used as memory is no alarm by itself.
- **Making or changing a card** on a GitHub Issues board no longer stops the window while GitHub answers. The change is saved here at once and reaches the issue in order, one line for each card. If you quit before it got there, the next Sync sends it. Deleting, archiving or claiming a card first waits for its own changes to arrive, and says so when that takes a while.
- **One card, one issue.** When Plyloft closed while GitHub was making a card's issue, the next Sync made a second one. Quitting now waits up to 4 seconds for it, and after a crash the card finds the issue it already has.
- **A Sync while a change is on its way** no longer asks which version of your own title to keep.

**Known limits.** Only the checks Plyloft runs on a card wait: what you or an AI start in a terminal doesn't. A check that starts with enough memory can still fill it. For a few seconds a new card has no issue number yet. If somebody changes a new issue's title or text on GitHub before the card finds it again after a crash, the card doesn't know it, and a second issue can still be made.
- When a board changes repository, a card with nothing waiting doesn't remember the one its issue is in.
- *Keep mine* pressed for a question from the old repository is asked again, with the new repository's text.
- After a repository is renamed on GitHub, an edit that was waiting keeps waiting under the old name.

**Verification.** Automated checks, with a pretend memory reader and a pretend GitHub that answers slowly, and a walk on a Mac with a pretended shortage of memory (2026-12-25). Not walked with a real GitHub board, nor on Windows.

### Releases need less checking by hand

**Where.** Only the release scripts change, not the app.

**What.**
- **The leftover draft.** The changelog draft that `release.sh` leaves in the site no longer stops the next release: when nobody edited it, the preflight puts it aside and says where the copy is. An edited one still stops the release.
- **After a release.** `./scripts/release-verify.sh` says, line by line, whether the Mac and Windows files are out, signed and offered to the installed apps. It only reads.
- **This page.** The check after a release gives the line to write here, and the next preflight names a version that is out and still says it isn't.

**Known limits.** The Mac app inside the automatic update carries no notarisation ticket of its own, because the update is packed before the ticket is attached: macOS asks Apple online. The installer carries it.

### A team that starts in one place and shows its work

**Where.** Mac only, like the orchestrator.

**What.**
- **Start.** One tick for each chat that takes tasks. The orchestrator's details then hold both messages, the same tasks message for every chat, and say who is listening. Plyloft can open the chats that aren't listening yet side by side. You still send every message.
- **Team.** A new view in Connect shows each chat's task, its state and since when, with what waits for you on top.
- **Beside a report,** Plyloft says what it read by itself in the chat's folder: branch, commit, files changed since the chat got the task, and which other chats use the same folder. A chat that says it is done while no change was seen is easy to spot. The orchestrator can read the same facts.
- **Inbox.** A task reported completed or blocked, or declined, waits there until you open it.
- **Cards for the Board.** The orchestrator can propose up to 10 cards. You read them, change them, and only your press on Create makes them. Nothing starts. It can then read how those cards are going, and no others. On a GitHub board the sheet names the repository and who can read the issues, and creates nothing if the board changed since it opened. If the chat goes before you decide, the Inbox and Connect say so.
- **Continue on.** One press brings back the links, the role and who takes tasks. Earlier tasks and delegations stay closed.

**Known limits.** Plyloft reads only the folder the chat was opened in, without the files git ignores. It can't say who changed a file, and it doesn't see that you edited one yourself. Which reports you opened is forgotten when Plyloft quits, like the reports. A proposal of cards, and which cards came from it, are forgotten too: the cards stay. A chat that opened with one of Plyloft's messages keeps its first name, such as codex 1, until your own first message there. In a Claude chat that message has to come early in the conversation (its first 64 KB): later than that, the chat keeps its name until you rename it.

**Verification.** Automated checks, and a walk on the Mac with real Claude and Codex (2026-12-25). The small fixes made after it have automated checks only.

### One stuck terminal no longer stops the others

**Why.** When a program in a terminal stopped reading what you typed, the whole window could stop with it: the other terminals, closing a tile and Cmd-Q.

**What.**
- **Typing** in a terminal whose program isn't reading waits for that program alone. The other terminals, the window and quitting go on.
- **Too much waiting.** Once 1 MB waits for one terminal, Plyloft says that it didn't keep what you typed next, instead of keeping half of it. What you type after that on the same line isn't kept either, up to Enter.
- **Messages from Plyloft**, such as an answer passed on by Compare or a note to a Builder, aren't written into a terminal that still has something waiting. Nor after something you typed that its program hasn't read or shown yet, Up arrow and Tab included: a stopped Builder looked like an empty prompt, and the message went out joined to your letters. The card says that the message is waiting, and it goes once your text was shown and then sent or cleared, not as soon as the program draws something again. Text of yours in Claude's terminal also stops a message from a card's chat, which used to go out joined to it.
- **Closing** a terminal, or quitting, drops what still waits for it: a program that takes its time to end receives nothing more, not even what the system already held for it on a Mac.
- **Card chats.** If Claude stops reading before a whole message went in, Plyloft closes that session after 45 seconds, so the message can't arrive late, and asks you to send it again. A short message that Claude hasn't taken by then may still arrive: the chat says so under it.
- **Plan with two AIs.** When Claude doesn't take a message in 45 seconds, Plyloft always closes that session. *Retry this turn* starts a new one and gives it your request, the latest plan and the latest critique, so Claude never gets the message twice. The same holds when you quit before Claude, or Codex, took it. A Codex that starts a new conversation always gets the same, and the plan says so.
- **Text size.** Going back to a workspace, a terminal keeps its number of columns, so its program doesn't redraw twice, and letters no longer come back twice as wide for a moment.
- **Working** in a tile's header no longer starts over when Compare is switched off just before you send to Codex.

**Known limits.** Text can be 2 to 4% wider for up to a few tenths of a second when you come back to a workspace. After a refusal, a second Enter sends what was in the box before. A Codex chat whose program stays open but stops reading still waits until you close it. Codex can say *Working · 0s* for a moment when you empty its box or close its Recap. A terminal whose program reads whole lines can hold up what you type there for longer, never the other terminals. Zooming the window can still leave pieces of an earlier screen in Claude's scrollback. On Windows, a key that changes nothing on screen can keep a message waiting until the session shows something else. After a key that puts no text in the box, such as a Tab or the number that answers a question, a message for a Builder can wait 10 seconds longer (30 on Windows); a card's chat, Compare and a tile's new name don't write in that time, and the chat asks you to try again. Not walked on Windows.

**Verification.** Automated checks, and a walkthrough on a Mac on 2026-12-25 with a program that stops reading: the window kept answering and Cmd-Q took 0.2 seconds. A second one, with the orchestrator and the line for card checks joined in, passed 15 steps of 17; what it found about the words of a late message is fixed. A third walked closing with text still waiting and the new session of *Retry this turn*, and found the message joined to letters a stopped Builder hadn't shown. That fix is covered by automated checks only.

## v1.185.0 — An orchestrator for your chats, and card checks that wait their turn

**State.** Released on 2026-12-25 for Mac and Windows. Both automatic update channels carry it.

**What.**
- **Orchestrator.** On Mac, choose one chat in Connect that gives tasks to the others and collects their reports.
- **Links after a restart.** On Mac, Connect can recreate the links between the chats you reopen, with one press.
- **Card checks** wait their turn, one card at a time to start with.
- **Questions.** Plyloft types a message into a chat only at an empty prompt, and closing a chat types nothing into it.
- **Many terminals** open at once slow Plyloft down less.

**Known limits.** On Windows, the end of a long PowerShell prompt can disappear when its tile gets narrower, until the next prompt; the command runs as typed. A Claude chat just opened can say Working for a while with nothing asked. With a card closed when its checks end, the Builder may not get the result; the card shows it.

### Plyloft never answers a question of Claude or Codex

**Why.** Plyloft sends messages into a card's session by itself, such as the result of the checks or the Reviewer's requests, and each one ends with Enter. If Claude or Codex was asking something at that moment, Plyloft could take the question for an empty prompt, and that Enter chose the highlighted answer. On Claude's "Trust this repository?" with "No, exit" highlighted, the session closed. With a "Yes" highlighted, as in most permission requests, plan approvals and Codex's own trust question, it could have been accepted for you. Up to 1.184.1, on Mac and Windows.

**What.**
- **Questions stay yours.** Right before it types, Plyloft reads the session's screen again and writes only when it sees the empty prompt of Claude or Codex. A trust question, a permission, a plan, a sign-in, an update or a usage limit gets nothing. A screen Plyloft doesn't know gets nothing either.
- **Messages wait.** The message waits, in order, and goes in once when the session is back at its prompt, also with the card closed. The queue is in memory: closing the session or quitting Plyloft drops what is still waiting in it.
- **A message that can't go in is shown.** After two minutes in front of a screen Plyloft doesn't know, the card shows the message's text and offers to copy it. Copying it takes it out of the queue, so it isn't sent twice; Plyloft then doesn't say it was sent, and marks nothing as sent. The same holds for the first message of a planning conversation or of a terminal agent.
- **Finish planning.** It no longer sends text of yours that is in the message box: it says so and types nothing. If its own request stayed there unsent, pressing it again sends that one instead of adding a second.
- **Everywhere Plyloft types.** The same holds for planning and Finish planning, an agent's first message, a renamed chat, the card's chat, and the separate Enter that Codex needs on Windows, in Compare too.
- **Closing types nothing.** Closing a session, or quitting Plyloft, sent a newline and an end-of-file into it on a Mac, also in front of a question. Now it sends nothing: Plyloft ends the session with the stop signals it already sent.
- **Trust.** The card recognises Claude's new "Trust this repository?" question. Its words name the answer by how it starts ("Yes, I trust…"), since Claude says "folder" or "repository" by version.
- **A question comes before Ready to ship.** If the session still asks to trust the folder when the checks end, the card says so instead of "Ready to ship".

**Known limits.** A message no longer goes in while Codex is working: it waits for the end of the turn. Finish planning waits up to 10 seconds for the conversation to be at its prompt, then says that nothing was typed. A question that appears after the text is in the box, before its Enter, leaves the text there unsent. A status line of your own in Claude is fine, but if it hides Claude's mode line or looks like a menu, messages wait: a prompt sign in it is taken for a status line only when that is its one row. After you copy the Reviewer's findings, Plyloft remembers it until you quit; after a restart the card may send them itself; and as soon as the session works again the card says the findings are being fixed, even if what you wrote there was something else. With Codex on Windows, what you type while a message goes in is held until the message is on screen, up to 10 seconds longer than before: if a question Plyloft doesn't recognise comes up right then, your answer reaches it late. (These last two are read from the code, not seen.) A message in the card's chat relies on Claude's box being drawn and on the questions Plyloft knows. If a card is closed when its checks end, the Builder may not get the result: the card shows it. What Claude or Codex draws in the instant between the last look and the keys can't be seen.

**Verification.** Automated checks on recorded Mac and Windows screens and on the question that closed a session in a walkthrough on 2026-12-25. A walkthrough on a Mac the same day, with a stand-in for Claude and Codex, typed nothing into any question. Closing a tile, *Close session* and Cmd-Q in front of a question were then walked again: not one byte sent, no process left. On Windows, closing and quitting sent nothing to a program that records its input. Not walked: a message of Plyloft's to a real Builder session, and closing in front of a real question of Claude or Codex.

### An orchestrator for your linked chats

**Why.** With several linked chats, you had to pass on each task and collect each reply yourself. After a restart, every Connect link had to be drawn again. See [Connect](plans/CONNECT.md).

**What.**
- **Orchestrator.** In Connect, choose one chat that gives tasks to the others and collects their reports. You pick which chats it is linked to and which ones take tasks. It sees whether each one is working, on your turn, asking you something or at its usage limit. The role lets it approve nothing for you and gives no permissions.
- **Tasks.** Messages shows each task as queued, received, working on it, reported completed or blocked, or declined. You can cancel one at any time.
- **After a restart.** Connect lists the links of last time with their direction, topic and who takes tasks. One press recreates them between the same conversations once they are open again. Earlier messages, tasks and delegations never come back.
- **Connect.** Very long opinions from many reviewers are shortened to fit one reply, instead of ending the connection.

**Persisted file.** `connect-teams.json`, in Plyloft's app data on this Mac, keeps conversation IDs, roles, links and the names you gave the chats, never an automatic title, a message or a task. The migration test `older_and_newer_files_migrate_safely` reads the smallest file and one with later fields, and leaves a file from a newer version untouched.

**Known limits.** Mac only: on Windows Connect stays on copy and paste. A chat that waits for tasks stops listening after 35 minutes with nothing new, and you send its message again. Waiting uses your plan. Turn Connect on before you reopen the chats. A muted chat comes back active. Paused links and links with GitHub prerequisites are listed but have to be drawn again. Continue on doesn't carry the role or who takes tasks, and says so only after the switch. After a restart a reopened chat may first have to answer the setup message before its links can be recreated.

**Verification.** Automated checks, and two walkthroughs on 2026-12-25 with real Claude chats and a real Codex chat: a task given, received and reported, a task cancelled, roles, the offer after a restart, and quitting with no process left. Not walked: a chat stopped on a permission prompt while it holds a task, and the 35 minutes with nothing new.

### Many terminals at once cost less

**Why.** With many terminals open, every piece of output went through every tile, and tiles nobody was looking at were still drawn.

**What.**
- **Output** goes only to the tile it belongs to. With 15 tiles, handing over one packet went from 6.4 to 0.8 µs on an M4; reading the packet itself (31 µs) is unchanged.
- **Hidden workspaces** draw nothing while hidden, and what was printed is there when you come back.
- **Resizing** sends a terminal each size once.
- **Large deletions** in a project folder keep Plyloft less busy: removing 20,000 files went from about 2.5–3 s to about 0.5 s of processor time.
- **Working** in a tile's header no longer starts over when Compare is switched on or off during a turn.

**Known limits.** Coming back to a workspace, or zooming the window, can still leave pieces of an earlier screen in Claude's scrollback, as before; the visible part is right. *Working* can still start over when Compare is switched off just before you send to Codex. Overall processor use with a full Mac was not compared. On Windows, six terminals of 3,000 lines each were walked.

**Verification.** Automated checks, and walkthroughs on a Mac on 2026-12-25 with 15 terminals of 19,000 lines each and with real Claude and Codex chats.

### Card checks wait their turn

**Why.** Several cards could run their checks at the same moment and slow the whole computer down.

**What.**
- **Card checks at once**, a new setting for this computer: 1 at first, up to 8. The others wait in line, and the card, the Board and Home say which are waiting and which are running.
- **After quitting**, a card whose checks were waiting or running says that they didn't finish, and *Run the checks* works again.
- **A result belongs to its own run.** When newer work waits for its checks, an earlier Passed doesn't stand for it, and Ship refuses until the checks are over.
- **No double run.** A card whose checks wait or run can't start them a second time.

**Known limits.** Only the checks Plyloft runs for cards stand in line. Tests and builds an AI starts by itself in a terminal don't.

## v1.184.1 — Connect and Compare follow Codex 0.180.0

**State.** Released on 2026-12-24 for Mac and Windows. Both automatic update channels carry it, and it brings Windows up to date from 1.181.0.

**Why.** Codex 0.180.0 draws moving dots around its input box. Plyloft could take them for text you typed, and Connect left that version on manual copy. On Windows, Connect promised an automatic exchange that only works on Mac.

**What.**
- **Connect.** The automatic exchange on Mac accepts Codex 0.180.0 and Claude Code 2.1.358. On Windows, Connect now says that it works by copy and paste.
- **Compare.** You can pass an answer to a Codex terminal you just opened. Codex's moving dots no longer count as a draft, and text you typed is still protected.
- **Codex.** `/new` is recognised on Windows and with the moving dots. The narrow `/status` panel is read, and the menu notice goes away when you close it.

**Known limits.** After `/resume`, Codex 0.180.0 keeps the previous conversation open for about a minute, so the title can take that long to change. After `/new`, close and reopen a Codex chat to use Connect's tools in it again. The header can say Working for a few seconds after you close a Codex panel.

## v1.184.0 — Keep track of your chats when you switch or reopen them

**State.** Released on 2026-12-24 for manual installation on Apple Silicon Macs. Windows downloads and both automatic update channels stay on 1.181.0 pending Windows validation.

**Why.** A resumed Codex chat could keep a generic title. Quitting just after moving a Claude chat could make the new copy hard to find. See [Codex Reopen](plans/CODEX_REOPEN.md) and [Connect](plans/CONNECT.md).

**What.**
- **Codex.** After a switch, a hint shows how to verify the chat with `/status` and Session. Confirming the same chat can bring its title back. Old Connect links stay closed.
- **Claude accounts.** Reopen looks for the copied conversation on the destination account after a transfer.
- **Screenshots on Mac.** Drag a floating screenshot into a terminal before the saved file appears. Dropping inserts a path and leaves sending up to you.
- **Connect.** You can go back before confirming a rejection. Renaming a chat keeps the same request available. Opening a notification checks that the original conversation is still there.

**Verification.** The release highlights check passed. The Windows VM walk and updater promotion remain separate.

## v1.183.0 — Arrange your terminals and pick up where you left off

**State.** Released on 2026-12-22 for manual installation on Apple Silicon Macs. Windows and both automatic update channels stay on 1.181.0.

**Why.** Identifying several chats in the same folder and finding the one waiting for a reply took extra steps. See [Codex Reopen](plans/CODEX_REOPEN.md) and [Connect continuity](plans/CONNECT_CONTINUITY.md).

**What.**
- **Terminals.** Drag a title or focus it and use the arrow keys to reorder sessions. After a normal quit, Reopen preserves the relative order of identified Claude and Codex conversations. Older quit records still load.
- **Resume.** Choose an unidentified Codex conversation separately from history. On Mac, the title follows a confirmed conversation change. A new conversation cannot inherit the previous chat’s Connect links or Compare answer.
- **Claude accounts.** New groups accounts and shows a recent weekly balance when you check the full all-models limit with `/usage`. Readings expire after 15 minutes or at reset, whichever comes first. Viewing usage no longer counts as active work.
- **Connect.** Arrows show the directions allowed by a link. A moving trace shows pending exchanges unless reduced motion is enabled. Trials for eligible new patches require confirmation and keep decisions manual.
- **Computer CPU.** The sidebar shows recent usage across the computer. The reading does not restrict when a session can start work.

**New in this version.** Terminals — Open a session. Arrange your sessions.

**Verification.** [Connect continuity](plans/CONNECT_CONTINUITY.md) records the development checks. The final live Claude and Codex exchange, installation on both Macs and Windows VM validation remain pending.

## v1.182.0 — Connect Claude and Codex in Terminals

**State.** Released for manual installation on Apple Silicon Macs. Windows downloads and both automatic update checks stay on 1.181.0 pending Windows validation.

**Why.** Following several reviews meant copying replies and remembering which chat was waiting. [Connect](plans/CONNECT.md) keeps each conversation in its own terminal and makes the handoffs visible.

**What.**
- **Connect in Terminals.** Link sessions in the same workspace on a canvas. Choose the direction and topic. Linked chats can see names you set and optional session roles. Compare remains available for one-off handoffs.
- **Messages.** The grid and canvas show who needs to reply. Open a pending decision to read the reviews and approve or reject it. A waiting requester can receive the reason for a rejection. Inbox and the sidebar flag long waits. On Mac, session notifications can alert you when you are away from the workspace.
- **Reviews.** You decide by default. A single reviewer can decide once or up to three times in 35 minutes for the same pair, topic and commit. A group review still needs your decision after everyone agrees. Reviews grant no terminal permissions.
- **Names and accounts.** A name set with the pencil takes precedence over an older title when a conversation moves between Claude accounts. Resume shows the account and recent activity.

**Persisted field.** A terminal session can record `awaitingName` while a pencil edit waits for the CLI to acknowledge it. Older rows default to false and omit the field on write. The migration test `a_file_without_the_later_fields_loads_and_unknown_keys_survive` also checks that unknown fields survive.

**Limits.** Enable Connect before opening new terminals on Mac. The experimental tools support Claude Code 2.1.353 and Codex 0.178.0 or 0.179.0. Other versions, existing terminals and Windows use manual copy. A chat may need a new turn to collect a message. Timed listening in Codex ends after six messages or 35 minutes. Links and pending requests live in memory. Check connections after restarting or changing conversations.

**New in this version.** Terminals — Open a session.

**Verification.** The 1.182.0 candidate passed local PPVP Tier 1 (11/11). The UI suite passed in 393 files with 4,783 tests and one expected failure. Isolated release tests exercised fresh publication, retries, existing releases and refusal if the stable feed changes. [Connect validation](plans/CONNECT_VALIDATION.md) records the direct macOS walkthrough with Claude and Codex (9/9) on the feature build. Pending with the owner on the distributed build are installation on both Macs, a multi-account check and a physical sleep longer than 35 minutes. The Windows manual path awaits a VM.

## v1.181.0 — A chat keeps its name on another account, and Compare lets you edit

**State.** Released 2026-12-09.

**Why.** After 1.180.x a chat moved with Continue on could come back as "This session is being continued…" instead of its name, and on Windows a Claude that restarted itself as a child process greyed Continue on. Compare's line could stay on "Claude is working" after an error, and only passed a whole answer as read. The update's "Waiting" line didn't say what it waited for, a session at its usage limit read as asking something, and Setup on a Mac without Apple's Command Line Tools could open Apple's install window from its GitHub steps.

**What.**
- **A chat keeps its name when it moves (block 1).** A conversation Claude continues in a copy (after `/compact` or Continue on) keeps the name its row had, in the tile's header, the sidebar, *Resume…* and History, at every move back and forth; the summary's "This session is being continued…" is never a title. After Continue on, Plyloft types `/rename <name>` into the copy once so Claude's own `/resume` list shows it too (owner, 2026-12-09), only into an empty input row or over Claude's grey suggestion, never over the member's text, a paste or image placeholder or unreadable cells, with every control character removed from the name. A `/clear` drops a name still waiting. Files: `session_titles.rs`, `terminal_sessions.rs`, `tileTitles.ts`, `renameGate.ts`, `cliRename.ts`, `inputRow.ts`, `Terminal.tsx`.
- **Claude as a child process (block 1).** A tile's Claude is looked for among the tile's own processes (`PtyRegistry::tile_pids`: the Job Object on Windows, the child's session on macOS), so Continue on, titles and Compare find a Claude that restarted itself (the 1.180.1 known limit on Windows); a session file older than the tile's spawn is refused. On Windows Continue on waits for that Claude's own session file before it moves the chat. Files: `pty.rs`, `terminal_sessions.rs`, `continue_on.rs`.
- **A notification while Settings or a sheet is open (block 1).** Its click within 20 s gives the existing *From the notification: …* toast instead of opening a tile behind the sheet, for every kind of target (`notifyTargetOpen.ts`).
- **Compare's line (block 2).** A Claude turn that ended in an API error, or a Send followed by Esc, no longer leaves the line on "Claude is working": after 5 s of quiet with Claude's box ready, Send and *Put it in its box* work again. The reason on a greyed button stays inside the window. A permission menu still drawn above Claude's box reads as asking from its first second. *Same folder as …* is no longer shown between the two tiles of a Compare pair (a third AI in that folder is still named). Tile header and Compare line read a finished turn from the same evidence. A plan Claude opened by itself is offered while its menu is open. Files: `chat_transcript.rs`, `compare.rs`, `compareView.ts`, `tileScreen.ts`, `attention.ts`, `tileHeaderStatus.ts`, `primitives.tsx`, `App.css`, `TileGrid.tsx`, `Tile.tsx`.
- **The quit sheet counts work truly in the background (block 2).** Claude's background shells and tasks are read only from the footer under its box, in any mode, never from a summary above it; the sheet no longer says "1 session is working" for tiles on *Your turn*. When it opens with tiles working, the log gets each tile's id, kind and state only.
- **Edit and select in Compare (block 6, owner strings S70–S79).** **Edit** opens the answer as a field before sending; **Undo my changes** brings it back; a new answer arriving over an edit asks **Keep my changes** or **Show the new answer**, and nothing is written until the member chooses. With text selected by mouse in the source tile, **Only the text selected in Claude's tile** (off by default, owner 2026-12-09) passes only that part; the selection is read once, at the press that opens the composer, and the question is never added to a selection. The list of passes marks **edited** and **selected text**, and *Pass it again* passes the text sent. Edits and selections stay in memory, never logged or persisted, and go through `compare_prepare_paste`'s cleaning and 16,000-character cut. Files: `compareWords.ts`, `compareView.ts`, `compareStore.ts`, `compareActions.ts`, `CompareComposer.tsx`, `CompareBar.tsx`, `tileScreen.ts`, `Terminal.tsx`, `ux.css`.
- **Setup on a new Mac (blocks 3 and 4).** On a Mac whose probe found no Command Line Tools, Setup's terminal `gh` steps (sign in, add an account, `gh auth setup-git`, refresh, clone) get the working git's folder in front of `/usr/bin`, as Plyloft's own `gh` children already did, so Apple's install window doesn't open (`github_account::mac_rule_path`, `setup_run.rs`; Windows and a Mac with the tools unchanged). With Program folders set, Settings › Setup, the Finish row and the sidebar's "needs you" row say *Not in your Program folders* only when Repair's quick read finds it so, and *Not installed* for an AI really missing (`store/programFoldersCause.ts`). In *Your AI*, Continue is quiet while it can't be pressed and the only filled button is the next step (Install); the reason sits in the footer beside Continue and is read with it (`SetupOverlay.tsx`, `ux.css`).
- **Add to My library after a quit (block 3).** A press interrupted by quitting Plyloft left the clone with files half written, so the next press did nothing. The press now records what it is about to write (`myLibraryPress`); the next press first puts back exactly those files (also a deleted one), and an `index.lock` that press left, and only when every change is that press's; anything else stops as before, with the member's edits untouched. Nothing is written to GitHub by the recovery. AGENTS.md's My library exception says so (owner, 2026-12-09).
- **The update's "Waiting" line says why (block 5, owner strings S60–S62, S64–S69).** It names each reason: work, questions, sessions at their usage limit, unsaved files, a command running in a terminal, unsent text, Settings, Setup, the command palette or a sheet open, Plyloft's window not in front, and, only when nothing else is left, use of Plyloft in the last two minutes. A session at its usage limit is named apart, there and in the quit sheet (*1 session is at its usage limit*), and when every waiting session is only at its limit the sheet's note says *Quitting changes nothing about the limit. A Claude or Codex conversation can be resumed afterwards.* (*Restarting…* for an update; S80, owner 2026-12-09). Files: `closeChoice.ts`, `quitGuard.ts`, `quitGuardStore.ts`, `updateWords.ts`, `UpdatePrompt.tsx`.
- **Owner decisions (2026-12-09).** The automatic `/rename` after Continue on; strings S60–S62, S64–S80 (S63 dropped: the quit sheet is "a sheet is open"); S60 in the quit sheet too; S76 off by default; the three AGENTS.md sentences (Hard rule 2's `gh` part, My library's recovery, Compare's edits and selections).
- **Persisted field (backward compatible).** `state.json` (skills hub) → `myLibraryPress: { "library:<owner>/<repo>": { skill, before, fetched, intended, startedMs } }`, written atomically, taken off when the press ends with the clone clean, absent from older files and left out while empty. Migration test `a_file_from_before_the_press_record_loads_without_one` (`skills_hub_state.rs`).
- **Also.** No new kind of write to GitHub. No new child process. No new navigated destination and no new `data-ply-tour` anchor, so no tutorial step changes. The user guide's Compare, Continue on and update paragraphs, ARCHITECTURE and the runtime invariants follow.

**Verified.** On the Mac (2026-12-09, `0e1ac9e`): `./scripts/ppvp.sh` 11/11 and the full vitest (386 files, 4664 passed). On Windows 11 in the VM: the debug build, and the lib tests of the touched modules (`terminal_sessions`, `continue_on`, `pty` with its `#[cfg(windows)]` tests, `platform`, `chat_transcript`, `compare`, `github_account`, `setup_run`, `my_library`, `skills_hub`), all passing. Tier 4 walks by the app tester, real Claude and Codex tiles. macOS, two rounds: Compare's Edit, Undo my changes, the edited send, the history mark and the answered-again choice; the quit sheet with Claude's background work and none once it ended; the Same folder chip hidden for the Compare pair only; the rename typed at once on an empty row and held while the row holds typed text; Your AI in its ready state; Max-auth tiles for Claude and Codex and no orphan after quit. Windows 11, two rounds: Continue on's menu offers the other account after a conversation (no "This session has no conversation yet"); the quit sheet, the chip and the rename as on the Mac; Max-auth for Claude and no orphan after quit. **Not walked:** Compare on Windows (Codex in the VM stopped on its folder-trust screen, which is the owner's to answer); selecting text in a tile for "Only the text selected…", Continue on between two real accounts and the name kept across the move, a paste placeholder with a rename pending (the owner's hands, `WALK-owner.md`); the update line's reasons (needs a waiting update); a notification with Settings open, a narrow window, Your AI's install and sign-in states, and the rename over Claude's grey suggestion (the tester could not produce them).

**Not verified / open.** Following `/new` in a Codex session waits on a measurement and is unchanged. Compare's new screen rules were tested with synthetic rows; real screen captures are still owed (a long API error at 35 columns, a login error, the first second of a permission menu, a usage limit in a named session, `/model` at 35 columns, the Send + Esc screen, a plan Claude opened by itself). The Diagnostics page's tool row doesn't follow Repair's Program folders reading yet.

## v1.180.1 — Continue on no longer asks you to close other sessions

**Why.** In 1.180.0 the first Continue on that involved a secondary account was refused while that account had other Claude sessions open: in the same project, or in any project until its plans and file history were shared. The refusal also named the wrong place ("in this project"). People keep sessions open for days, so the first move was often blocked.

**What.**
- Continue on works while the other account has sessions open. Towards a busy account, only the chosen conversation is shared with it; from a busy account, only that conversation's files are brought into the primary's folder. The other sessions are not touched, and the usual sharing of the whole project happens by itself once that account is free.
- A new account shares its plans and file history with the primary from the start. Before each Claude session on a secondary account, Plyloft shares what is still missing while nothing of that account can be writing there; a session's start is never refused or delayed by it. Plans and file history that already hold items are shared when Plyloft opens.
- The sheet that explains Continue on shows once for each secondary account, at the first Continue on to or from it, and each time a conversation goes on alone on a busy account. It says so, and that the conversation uses that account's own memory for the project until its other sessions are closed.
- Fixed: the refusal for sessions open in another project said "in this project".
- Fixed: while a tile moves to another account, the tile and its sidebar row read Ended, with no restart buttons, instead of Stopped unexpectedly (seen on Windows, where the session Plyloft ends exits with code 1).

**A file beside the chat.** A path a session prints in a Terminals tile opens with one plain click in a reading panel on the right of that workspace's tiles, which keep running, narrower: Markdown shown formatted, other text read-only at the line printed, *Open in Code* to edit, × or Esc to close. Under a 900 px Terminals area the panel covers the area, with the tiles still mounted underneath. A web address opens in the browser with a plain click; a drag to select text opens nothing. Files: `ReadingPanel.tsx`, `lib/readingPanel.ts`, `terminalLinkProvider.ts`, `lib/terminalLinks.ts`, `TileGrid.tsx`, `uiStore.ts`, `ux.css`. Persisted field (optional, backward compatible): `settings.json` → `windows.readingPanelWidth` (CSS px; absent = never dragged, 45% of the area); migration test `legacy_settings_loads_without_reading_panel_width` (`settings.rs`). Checks: focused vitest, 20 tests (`readingPanel.test.ts`, `readingPanel.test.tsx`, `terminalLinks.test.ts`, `terminalLinkProvider.test.tsx`); Tier 4 on macOS by the owner with a real mouse on 2026-12-07, all passed (the hover hint, a click opening Markdown, `src/sample.ts:42` at the marked line, resizing by drag, *Open in Code* and back, Esc, a drag-select opening nothing). The app tester couldn't walk it: it can only press a tile's centre. The same steps by the owner's mouse on Windows 11 on 2026-12-07, with a backslash path and Esc closing only the panel: all passed; the settings migration test passed on Windows too. Known notes: the card's Builder terminal has no links (unchanged); with no tiles the panel isn't drawn; the panel shows files up to 1 MB and draws at most 4,000 rows around the line asked for.

**Verified.** Focused Rust tests for accounts, sharing, Continue on, safety copies and PTYs; the interface tests for the tile and the card. Tier 4 on macOS with real Claude sessions on two accounts: a conversation moved to a busy account and back, written to and rewound while there (one file in the primary's folder throughout), a conversation brought from a busy account, and the whole-folder share once the account was free; quit with no process left. The same walk on Windows 11 (hard link and junctions instead of symlinks), with the focused Rust tests run there. Full gate on macOS, run again with the reading panel in: vitest (384 files, 4,611 passed) and PPVP 11/11.

**Known limits.** On Windows, a Claude session that restarted itself as a child process (after its "fullscreen renderer" choice) reads as having no conversation yet, so Continue on is greyed for that session; a new session is not affected. A conversation shared alone with a busy account uses that account's own project memory until its other sessions are closed.

## v1.180.0 — Continue a Claude conversation on another of your Claude accounts

**Why.** 1.179.0 let a person add a second Claude subscription, but a running conversation stayed on the account it started on. 1.180.0 lets the person move one Claude session to another of their own accounts and keep the same conversation, only on their press. Plyloft still uses no AI API key and signs nobody in (Hard rule 1): each account keeps Claude's own login, and Plyloft never reads or copies it.

**What.**
- **Primary and secondary.** The account in Claude's own folder is the **Primary**; every account Plyloft added is a **Secondary**. A secondary uses the primary's skills, agents, commands, rules and output styles (each child folder linked: a symlink on the Mac, a junction on Windows; each child file and the personal `CLAUDE.md` copied), and a copy of the primary's `settings.json` written at the start of every session there (`claude_share.rs`, called from `ai_accounts::spawn_env` → `before_session_in`; a failed copy never stops a session). Its sign-in, its folder trust and its claude.ai-synced skills stay its own. Nothing is ever written into the primary's folder except a rename into its `projects/`, `plans/` or `file-history/`. New accounts start on; an account added with 1.179.0 is asked once on its row (*Use {main}'s skills and settings*), and *Use its own skills and settings* brings back what was set aside in `<account>/.plyloft-own/`. Both switches are refused while sessions run on that account. Settings › Cards › AI and models › *Claude accounts* marks Primary and Secondary and says how many projects a secondary shares.
- **Continue on {name}, terminal tile.** The account chip in a Claude tile's header is a menu with one *Continue on {name}* per other account, on a running or an ended tile (`TileAccountMenu`, `lib/continueOn.ts`, `store/continueOnActions.ts`, `continue_on.rs`). In order: checks (the target is signed in, the session has a conversation, nothing else has it open in any account's `sessions/`, no other session on that secondary runs in the project before its first link); a first-time sheet, then *Claude is still working. Continue on {name} now?* while Claude works, or *Continue this conversation on {name}?* with only *What you typed in the box isn't sent.* when Claude has finished but the box holds unsent text (text typed during an answer is read from the tile's live screen at the press, two flags, never the text); a safety copy when the target is a secondary; `PtyRegistry::end_and_wait`, which keeps the PTY and the session until the process is really gone (Unix: SIGHUP, SIGTERM, SIGKILL; Windows: the Job Object, then a wait on the process), else S16 and nothing changes; the project's conversation folder linked into the primary's; then the same grid place starts `claude --resume <id>` on the target, and a Compare pair follows the tile (`compareStore.follow`). Plyloft types nothing into Claude and answers no screen of Claude's. When Claude on the target doesn't open the conversation, the tile offers *Continue on {from}* and *Try {to} again*. No press ends in silence: every exit leaves a toast or the tile's line; each step has a time limit (check and resume check 20 s, close and link 60 s); the app's log gets each step's name, the account ids and whether a session was live, never the conversation. The menu sits at the menus' stacking level, so the terminal under it never takes the press.
- **Continue on {name}, card Builder.** On the Builder's usage-limit line, next to *Start fresh on*: the same steps for the card's copy; the card's `BuilderState.account` is written in the same card write that records the new session, and a usage limit counts only when written after that session started. It asks with the tile's sheets. *Start fresh on {name}* and *Continue on {name}* never offer an account read as signed out (*Start fresh on* did in 1.179.0), and *Session closed. Resume to continue in the card's copy.* shows only for the card's current session.
- **Readers.** A conversation shared between two account folders is listed once in History, *Resume…* and the reopen offer, and resumes on the account it last ran on (`terminal_sessions.rs::resume_account_in`, `resumeAccount` in the responses, never stored). A removed account's conversation that lives in the primary's folder resumes on the primary.
- **Safety copies.** Before each Continue on to a secondary, `safety_copies.rs` copies the project's memory and the primary's personal skills (links kept as links); without a copy nothing moves (S44). *Safety copies…* on the primary's row lists them; *Put back…* first copies what is there now, then puts the copy back; refused while a Claude session on any account runs in that project (*Close the Claude sessions running in this project first.*). Copies older than 30 days are deleted (the newest 3 kept).
- **Remove.** Removing a secondary removes every link as a link first: conversations it shares stay in the primary's folder. Refused while a sharing change for that account waits for the next launch.
- **Cleanup.** Every Claude session on a secondary gets the primary's `cleanupPeriodDays` in its `--settings` (`ai_accounts::cleanup_days_for`, `claude_theme`), because it isn't known whether Claude's cleanup deletes through the links (E0 T4 was inconclusive). So nothing of the primary's is cleaned sooner than the primary itself would clean it.
- **Walk fixes (W2 on the Mac, 2026-12-03).** A real mouse press on the account menu reached the terminal under it and nothing started; a press could end with no message; the sheet said *Claude is still working* when only unsent text was the reason; text typed during an answer wasn't seen; Put back's refusal named only the primary though any account's session blocks it; the card's *Start fresh on* offered a signed-out account (since 1.179.0); *Session closed* from the ended session stayed beside the new one on a card.
- **Known limits.** A first Continue on to an account whose Claude never ran on this computer shows Claude's own first-run screens (theme and the like) before the conversation: the member answers them, Plyloft answers none. History's rows name the account the conversation last ran on. Quitting during the sub-second *Closing the session…* was not walked by hand; the `moves.json` recovery tests cover it. A real usage limit was never seen: the card's line was shown through the test bridge. The tooltips' words were read in the code, not by the walk tester.
- **Also.** The user guide's Claude accounts part, the Settings index (S28, S29, S38) and New in this version follow. No new kind of write to GitHub. No new child process: Continue on starts the same `claude` the tile already starts. No new navigated destination and no new `data-ply-tour` anchor, so no tutorial step changes.
- **Persisted fields and files (backward compatible).** `settings.json` → `aiAccounts.claude.accounts[].usesMain`: `true`, `false` (chose its own or found unlinked: not asked again) or absent (a 1.179.0 account nobody chose for); 1.179.0 keeps it in the entry's unknown fields. New files, all written atomically: `<app-config>/ai-accounts/moves.json` (the journal of a sharing change in progress; recovered at launch, an unreadable one set aside), `<account>/.plyloft-share.json` (what Plyloft linked and copied there), `<account>/.plyloft-own/` (a secondary's own items, set aside), `<app-config>/ai-accounts/safety-copies/<stamp>/` with its `manifest.json`, and `safety-copies/put-back.json` (a Put back in progress, finished or undone at launch). `BuilderState.account` and `SessionRow.account` are unchanged (since 1.179.0). Migration tests: `a_1179_account_without_uses_main_reads_absent_and_saves_back_unchanged`, `uses_main_absent_and_false_stay_apart_through_a_save`, `uses_main_survives_a_round_trip_through_1179` (`settings.rs`); `the_launch_pass_sets_an_unreadable_journal_aside_and_names_what_it_turned_off`, `the_launch_pass_saves_uses_main_from_the_folders` (`ai_accounts_tests.rs`).
- **VERIFICATION.** Before code (E0, Mac, Claude Code 2.1.335, a throwaway primary): linked skills, agents, commands, rules and output styles and a copied `CLAUDE.md` are seen and used on the second account, which wrote nothing into them; a skill added to the primary shows at once; a broken skill link doesn't stop Claude; a new conversation is written through a linked project folder. Unit tests cover the engine (`claude_share_tests.rs`: a name clash moves nothing, a failure half way undoes every move, a journal left at any step recovers, a second link leaves the primary unchanged), safety copies (`safety_copies_tests.rs`), the readers (`terminal_sessions_tests.rs`), the accounts (`ai_accounts_tests.rs`, including Remove leaving the primary as it was), `end_and_wait` (`pty.rs`: a stubborn child is confirmed gone only after the kill; one that won't end gives StillRunning and stays in the registry) and Continue on (`continue_on_tests.rs`, `continueOn.test.ts`, `continueOn.test.tsx`). On the final code (2026-12-03): `./scripts/ppvp.sh` 11/11 (10 at the run, the version-sync step again after the Codex client's version followed), `cargo test --workspace --lib` passing inside it, and the full vitest, 383 files, 4,582 tests passed. In the Windows VM (`aarch64-pc-windows-msvc`): the test build, and the lib tests of `claude_share`, `safety_copies`, `safety_copy_commands`, `ai_accounts`, `terminal_sessions`, `continue_on`, `builder_continue_on`, `pty` and `platform`, 459 passed, 0 failed.
- **Tier 4, walked 2026-12-03** (app tester, test builds of this branch, real Claude Code tiles on two real accounts; the owner signed the second account in and answered every screen of Claude). **macOS**: W1 (Settings: marks, the 1.179.0 account's choice, the sheets, Safety copies, Remove) 11 passed, 1 visual only, 2 not verifiable by the tool (the Primary tooltip, read by the owner; the folder links, checked from outside); the run was formally invalid for a reviewer probe at launch, and its screens were read again in the later runs. W2: the menu, the first-time sheet and Cancel, the move and the way back (the owner by mouse after the stacking fix, `/status` on each account), an ended tile, both sheets (working, and unsent text only), Put back (refused with a session open, then done: the edited memory file came back and the new copy held the edit; the primary's skills byte-identical), two sessions at once on the secondary with separate transcripts, a Compare pair kept and its next pass landing in the moved tile, the card (injected limit, Continue on, Resume after a restart on the recorded account), Remove, and a quit right after a move with no `claude` left and no `moves.json`. The primary's real folder against the listing taken before: `settings.json` identical, skills and plans unchanged. **Windows 11** (VM): Add with the owner's sign-in, the move and the way back by mouse, the rows and marks, Safety copies and Put back's refusal, the working sheet with typed text, junctions for the skill, plans, file history and the project checked from outside, and a quit with a moved session running: no `claude.exe`, no `moves.json`.
- **Not verified.** On Windows, the unsent-text sheet and one more round trip waited on a question of Claude's own on the second account (the owner's to answer); both passed on the Mac. A quit during the sub-second *Closing the session…* (the recovery tests cover it). The refusals for a conversation open elsewhere (S15: History offers *Open session* instead) and for another session on the secondary in a project not yet shared (S45), and the forced failures (S16, S17, S44, S18): unit and component tests only. A real usage limit has never been seen with this code: the card's line was shown with an injected block. Whether Claude's cleanup deletes through links is unknown, so the primary's `cleanupPeriodDays` is passed to every session on a secondary instead. A trust question on a card copy moved to an account that never trusted that folder (none appeared in the walk). A downgrade to 1.179.0 and back on a real profile. The tooltips were read in code, the Primary one also by the owner on the Mac.

## v1.179.0 — Two pairs and your question in Compare, a second Claude subscription, and 12 security alerts closed

**Why.** The 1.178.0 deferrals, plus the dependency alerts that were open: Compare's plan-after-Esc defect and "Include my question", the two pairs in Compare, and several accounts of one AI service (Claude first, chosen by hand, nothing switching by itself). Plyloft still uses no AI API key (Hard rule 1).

- **Dependencies and checks.** tauri 2.12.7 with its runtime crates and `webview2-com 0.39` / `windows 0.62`, `tauri-plugin-updater 2.14.1` (no longer pulls zip 4), their npm packages, vitest 4.1.12, zip 9 (reading `.docx` attachments), tar 0.4.46, serde_with 3.22.0, rustls 0.23.46 (rustls-webpki 0.103.17): 12 of the 13 security alerts closed (the last, `glib`, is a Linux-only dependency Plyloft doesn't build). `.github/workflows/ci.yml` runs on pull requests and pushes to main, `windows-rust.yml` is new, `windows-check.yml` changed, and `.github/dependabot.yml` proposes routine updates. Rust and test fixes the Windows runner showed (paths, a JSON escape, the executable bit, a file name, CRLF, IPC tests from the platform's own local address); none was a product defect.
- **Compare, fixed.** The plan passed after Esc is the one Claude last wrote: the plan of a turn's last `ExitPlanMode` is rebuilt from the plan-file write that belongs to it (`compare.rs`), a write that cannot be read offers no plan and says so, and a plan-less `ExitPlanMode` no longer falls back to an older plan. A plan-file write counts only when tied to the session's own plan (a project's `docs/plans/roadmap.md` is never offered). A second plan's menu, after a refusal with feedback, waits for the member like the first. A Codex tile keeps its session after a later tile in its folder closed (closed tiles' sessions are set aside only while written before their tile ended, dated by the rollout's last complete line, not its file time, which stays at creation on Windows). A held answer lapses when its tile finishes a newer answer, and a composer opened on it says the tile answered again. After Put, a box emptied without sending ends the bar's "in Claude's box" state. The unread-plan line is reworded.
- **Compare on Windows.** A fresh Codex tile whose member picked an older session with Codex's own resume now reads that session, only when it is the only Codex tile in its folder, the tile itself took an Enter and the session grew after it, never a session a closing tile was still writing, an intake session or one another tile runs (`terminal_sessions.rs`). On Windows a Claude prompt box whose footer the console dropped when the tile shrank is read as a box (Windows only, every other guard unchanged; `tileScreen.ts`), with one log line of the screen's row classes, never its text, when Put is refused as "can't tell". Also: the Remove sheet of a Claude account says at once when sessions run on it (`ai_account_remove_blocked`).
- **Compare › Include my question.** `compare_asks.rs`: the tile read returns the member's own messages of the answered turn (prompt, queued prompt, a message sent while Codex worked, feedback typed at a plan menu) or the reason it cannot be told; `compare_prepare_paste` returns the text, whether the question is in it, cut or left out for room, and whether the answer was cut. The composer carries it on by default when there is a question, off for that composer when the member turns it off, off with its reason when the turn holds only passed text or the member's words cannot be told from it. Preview and paste come from one prepared paste; a pass remembers whether it carried the question and *Pass it again* carries it too. Memory only: counts in the log, never the words (Compare invariant unchanged).
- **Compare with two pairs.** A project folder and a copy, or two copies, that each hold a Claude and a Codex tile are two pairs: one named bar each under the grid, the pair's dot on the bar and its two tiles; the shortcut passes in the pair the keyboard is in; one pass is open at a time (`compareView.ts`). *New › Compare in a new copy…* (`NewCopySheet`), and a copy made with one AI offers the other. With one pair, Compare is as before.
- **Several Claude accounts.** `ai_accounts.rs` and Settings › Cards › AI and models › *Claude accounts* (`ClaudeAccountsSection`): a second subscription gets a folder under Plyloft's app data (derived from its id, `<app-config>/ai-accounts/claude/<id>/`, never stored) and signs in there with Claude's own login (`CLAUDE_CONFIG_DIR`) in Setup's guided terminal; Plyloft reads only whether a login exists. A new Claude session takes the account chosen for new sessions; a session on an account gets `CLAUDE_CONFIG_DIR`, Main gets nothing, so Main's launch is unchanged. The account is recorded on the tile's row, the card's Builder and the chat; Resume uses the recorded one, a removed account refuses Resume, and removing an account is refused while a session runs on it. Titles, the session watch, usage-limit reads, History, Resume, Compare and the theme read the session's own folder (`no_reader_takes_claudes_single_folder_outside_the_allowed_list` fails a new reader of Claude's single folder outside a listed exception). With more than one account, tiles, a card's Run step, Inbox's usage-limit row, History, Resume and Reopen name the account, and New offers Claude on each (Main included). At a usage limit a card offers *Start fresh on {name}*: the account new sessions start on when it isn't the Builder's, else the first other one, only on the press; the account for new sessions is unchanged. Repair never touches the account folders (`ai_accounts::protected_dirs`). Settings now carries unknown top-level keys through a load and a save.
- **Also.** A sheet's first text field keeps the cursor when the sheet opens (`dialogFocus`; the Add and Rename sheets opened unfocused). Setup's AI step points at the place to add a second subscription. The user guide and the Settings index follow. No new kind of write to GitHub; no new child process beyond Setup's guided terminal sign-in, which runs as before; no new navigated destination.
- **Persisted fields (backward compatible).** `settings.json`: `aiAccounts.claude {accounts[{id, name, addedAt}], current, mainName}` (absent = Main alone; unknown keys inside `aiAccounts` and inside an account, and unknown top-level keys, survive a save). `account: Option<String>` (`None` = Main) on `terminal_sessions.json` rows, on a card's `BuilderState` (`kanban.rs`) and on the chat conversation in `cards/<card>/chat.json` (`chat_store.rs`); a record before 1.179.0 reads as Main and is written back without the key. Migration tests: `a_pre_1179_settings_file_loads_with_only_main_and_saves_back_unchanged`, `unknown_keys_survive_a_load_and_a_save`, `a_current_account_not_in_the_list_reads_as_main` (`settings.rs`); `a_row_before_claude_accounts_reads_as_main_and_an_account_round_trips` (`terminal_sessions_tests.rs`); `a_builder_before_claude_accounts_loads_on_main_and_an_account_round_trips` (`kanban.rs`); `a_conversation_before_claude_accounts_reads_on_main_and_an_account_round_trips` (`chat_store.rs`).
- **VERIFICATION.** `./scripts/ppvp.sh` 11/11 on the final code; `cargo test --workspace --lib` 6,353 passed, 0 failed; vitest 381 files, 4,526 tests passed; pure contracts and `ux-check` pass; `cargo check --target x86_64-pc-windows-gnu` passes; an independent review of the two Windows fixes asked four changes, all applied. Migration tests are listed under Persisted fields.
- **Tier 4, walked 2026-11-28** (test builds of this branch, real Claude Code and Codex tiles). **macOS**: Include my question and two pairs, 13 steps passed, 2 not verifiable (the hover outline, which the walk tool cannot produce; opening the other AI on a copy made with one, no such copy in the sandbox); Claude accounts without a second sign-in, 13 of 13 (Main alone unchanged, Add with the cursor in the field, the sign-in terminal opens and stops, a tile on the new account, removal refused while a session runs, rename, remove); final short walk on the last code, 8 of 8 (a shell, a Claude tile answering on the subscription, a resumed older Codex session read after the member's prompt, two Codex tiles opened together stay "can't tell", real quit with no process left). **Windows 11 (VM)**: all three features, 10 passed, 2 visual only, 2 failed, 1 not verifiable; the two failures (the resumed Codex session; Put into a shrunk Claude tile) were fixed and walked again, 8 of 9, then 6 of 6 on the final code, including the refusal when the box holds typed text; quit with no process left each time.
- **Not verified / owed before release.** A second Claude subscription really signed in (a session running on it, Resume on the recorded account, Sign out and remove, Start fresh on the other account at a real usage limit); the release builds; an installed 1.178.0 updating through its own updater on a Mac and on Windows; the hover outline of a pair by eye.

## v1.178.0 — Plyloft is free for one person and open source: Free and Team only, the account optional

**Why.** The owner's decisions of 2026-11-26, recorded in [ADR 0010](adr/0010-free-for-one-person-open-source.md): everything one person does in Plyloft is free, only a team pays, and the app is MIT licensed in a public repository. Nobody had subscribed to a paid plan, so there is nothing to migrate.

- **Free and Team only.** The Pro plan is retired: no Pro gate (`pro_allowed`, `pro_gate`, `ProFeature`, `release_plan_gate`), no Pro checkout, no Pro → Team switch, no Pro marks, "Get Pro" sheets or tutorial `pro` field. Everything for one person runs on every plan; Team is paid per member and adds the shared GitHub Issues board with claims, the team library, overlap warnings and the pull requests a teammate asks you to review. The Free one-card limit is gone (`plan_gates.rs`, `start_check.rs`, `cardSlotStore`, `planUpgradeStore`, "Pause it and start this one", `kanban_card_put_back_preview`, `PrReview.slot_released`). A stored `Plan::Pro` still reads, as Free; the old auto-fix reasons `"card_slot"` / `"plan_required"` still load (as an unknown reason). `account_checkout` accepts only Team. My library's existing-repository lookup now runs on every plan (a read).
- **The Plyloft account is optional.** No full-window Sign-in screen: Setup's "Plyloft account" step is optional and Setup closes without one; Settings › Plan has *Your plan* and *Plyloft account*. Only a team needs the account. Team actions without an account, or with Team on another computer, refuse with their own words (`Plyloft account needed:`, `Team is on another computer:`, `Choose a computer to use Team.`) and *See your plan*; *Create team* and an already joined team offer *Sign in with GitHub* on the spot.
- **Use Team on this computer and the server contract.** Signing in revokes nobody. With Team, one computer holds it at a time: `account_use_team` → `POST /session/use-team` moves it; the other stays signed in, on Free. Every call sends `X-Plyloft-Team-Choice`; the server's unsigned `team` field (`active` here / elsewhere / nowhere, `teamRole`, `device`) becomes `AccountInfo.team {state, device, teamRepo, role}`, shown only, never a gate; `lastKnownPlan` keeps the offline notices to Team. `TeamAccess` gains `SignedOut`, `TeamElsewhere`, `TeamToChoose`. `account_reclaim` and the "replaced" state are gone: a replaced session is taken back silently (`POST /session/reclaim`) from a server that echoes the header, and the account signs out by itself only for a session the server closed. `account.json` no longer writes `replacedBy` (an older file still loads) and writes `lastKnownPlan` and `team`. A member with a seat whose Team runs on another computer still sees *Give up the seat…*, whose confirmation says the seat is freed on all their computers. The licence server (private, migration 008) gives Team to the only active session of an account that updates from 1.177.1, and answers `410 plan_retired` to the Pro checkout and the switch routes; a 1.177.1 app keeps today's behaviour, and its *Use it here* still takes Team. Release order: the server before the app ([RELEASING](RELEASING.md)).
- **MIT licence and the public repository.** `LICENSE` (MIT), the licence field in the crates and `package.json`, and `scripts/export-public.sh` with its lists, checks (forbidden strings, gitleaks, large files, dangling links and read paths) and the public README, CONTRIBUTING and SECURITY (`docs/ARCHITECTURE.md` describes it). `.github/workflows/release.yml` and `VERSION` are gone; the walk tooling reads its test accounts from a git-ignored `scripts/app-tester/walk.env`.
- **Also.** The user guide, tutorial steps, `LAUNCH_API.md` and `docs/ARCHITECTURE.md` (account, licence, billing, Plan page, persistence) follow the code. No new child process, GitHub write or navigated destination; one persisted-field change (`account.json`: `lastKnownPlan`, `team` added, `replacedBy` no longer written).
- **Verified 2026-11-26 and 27.** `./scripts/ppvp.sh` 11/11; `cargo test --workspace --lib` (6,259 passed); the full vitest (378 files, 4,453 passed); `cargo check --target x86_64-pc-windows-gnu`; the licence server's tests (357), typecheck and build. Migration tests for `account.json`: `replaced_files_of_1_167_to_1_177_load_and_ask_the_server_again`, `files_without_the_new_fields_read_defaults`, `a_card_with_the_old_slot_released_field_still_loads`. On a clean copy of the public export, following its README: `npm ci`, `./scripts/ppvp.sh` 11/11, `npm run test:ui`, `cargo test --workspace --lib`, and `npm run tauri build` up to `Plyloft.app` (the DMG step needs a terminal allowed to automate Finder).
- **Tier 4, walked 2026-11-26 and 27** (app tester, test builds against the staging server; no step failed). Without an account, on a Mac and on Windows: an existing profile opens with no Sign-in screen, on Free; two cards Working at once with no limit notice; a first run closes Setup without an account; *Create a team* asks to sign in. Signed in, one member on a Mac and a Windows PC: a seat ready on no computer, *Use Team on this computer* on one, `Team is on another computer (…)` on the other, then back, cards and the Board usable throughout; sign-out goes to Free with no Sign-in screen. Free while signed in, and *Create a team*: the payment step comes before any form (2 seats, monthly preselected, the totals) and *Continue to payment* opens Stripe Checkout. A 1.177.1 build against the new server: it stays signed in with its plan; with Team on another computer it says so and *Use it here* brings it back; 1.178.0 opened on the same profile asks for no new sign-in.
- **OWED at release.** The release builds (`release.sh`, `release-windows`); an installed 1.177.1 updating through its own updater on a Mac and on Windows; a real Team purchase.
- **Deferred to 1.179.0.** Compare's plan-after-Esc defect and "Include my question"; several accounts of one AI service (a manual switch and its usage); the two pairs in Compare (mockup first).
