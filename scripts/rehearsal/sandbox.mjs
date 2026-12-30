// The throwaway side of a rehearsal: a home folder, a profile, a repository and
// the pretend CLIs, made fresh for each scenario under the test profile's own
// app-tester/rehearsal/ and removed at the end.
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { programFolders } from "./lib.mjs";
import { MARKER_FILE } from "./pretend-cli.mjs";
import { LOGIN, REPO } from "./pretend-gh.mjs";
import { GIT, WINDOWS } from "./windows.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

/** The verification script of the throwaway project: it ends when the runner
 *  opens the gate, so a scenario decides when the checks finish. */
/** A path as a script a file: address takes it, on Windows too. */
const slashes = (path) => path.replaceAll("\\", "/");

export const verifyScript = (folder, control = slashes(folder)) => `#!/bin/sh
copy="$(basename "$PWD")"
: > "${control}/checks-running-$copy"
n=0
while [ ! -e "${control}/checks-pass" ] && [ ! -e "${control}/checks-pass-$copy" ]; do
  n=$((n + 1)); [ "$n" -gt 900 ] && exit 1
  sleep 0.2
done
rm -f "${control}/checks-running-$copy" "${control}/checks-pass-$copy"
if grep -q "^BROKEN" work.txt 2>/dev/null; then
  echo "pretend checks failed: work.txt is broken"
  exit 1
fi
echo "pretend checks passed"
`;

export function settings(paths, { github = false, textSize = null } = {}) {
  return {
    schemaVersion: 1,
    shell: { pathOverride: programFolders(paths.bin), tileShell: null },
    behavior: {
      openOn: "inbox",
      ...(WINDOWS ? { windowsCloseAction: "tray" } : {}),
      builderVendor: "claude",
      lastBuilderVendor: "claude",
      cardChecksAtOnce: 1,
      notifyOnAgentDone: false,
      notifyOnSessionWaiting: false,
      confirmQuitWithWorkingSessions: true,
      dictation: { enabled: false, model: "small", language: "auto" },
    },
    onboarding: {
      firstRunCompletedAt: "2026-01-01T00:00:00.000Z",
      setupVersion: 2,
      level: "guided",
      tutorial: { seenVersion: "99.0.0", seenSections: ["inbox", "terminals", "code", "library", "history", "board", "settings"] },
    },
    // A GitHub Issues board is the Team plan's (plan.mjs makes a pretend one).
    team: github ? { workMode: "team", teamRepo: TEAM_REPO, account: LOGIN } : { workMode: "solo" },
    ...(textSize ? { terminals: { textSize } } : {}),
    windows: { settings: null, settingsPage: "general", sidebar: { width: 280, collapsed: false } },
  };
}

export const WORKSPACE = "00000000-0000-4000-8000-000000000001";
/** The team of a pretend Team plan. Nothing is there: no board needs it. */
export const TEAM_REPO = "pretend/team";
/** A second project, for the scenarios that ask for one. */
export const SECOND = { id: "00000000-0000-4000-8000-000000000002", name: "second project" };

export function workspaces(paths, now, { second = false, github = false } = {}) {
  const kept = github ? { kanbanSyncMode: "githubIssues", githubOwnerRepo: REPO } : { kanbanSyncMode: "local" };
  const one = (id, name, cwd) => ({ id, name, cwd, createdAt: now, lastOpenedAt: now, openFiles: [], activeFile: null, ...kept, branchBacklog: { answer: "nothing", at: now } });
  return {
    workspaces: [one(WORKSPACE, "rehearsal", paths.repo), ...(second ? [one(SECOND.id, SECOND.name, paths.secondRepo)] : [])],
    activeWorkspaceId: WORKSPACE,
  };
}

export const projectConfig = (now) => ({
  schemaVersion: 2,
  targetBranch: "main",
  versionFiles: [],
  installScript: null,
  verifyPipeline: [{ kind: "script", path: "scripts/verify.sh" }],
  sharedBuildCache: false,
  selfCheck: true,
  createdAt: now,
  updatedAt: now,
});

export function board(titles, now) {
  return {
    version: 8,
    cards: titles.map((title, i) => ({
      id: `card-rehearsal-${i}`,
      workspaceId: WORKSPACE,
      title,
      notes: "A pretend card: nothing to do.",
      columnId: "todo",
      builderVendorPref: "claude",
      createdAt: now + i,
      updatedAt: now + i,
    })),
  };
}

export const FIRST_ISSUE = "Already on GitHub";
const firstIssue = (now) => {
  const at = new Date(now - 3_600_000).toISOString();
  return { number: 1, title: FIRST_ISSUE, body: "", assignees: [], labels: [], state: "OPEN", stateReason: "", updatedAt: at, createdAt: at, author: { login: LOGIN } };
};

const writeJson = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
};

/** Removes a run's folder, and only that. */
export function wipe(paths) {
  if (!paths.base.endsWith(join("com.mbadv.ply.test", "app-tester", "rehearsal"))) throw new Error(`refusing to remove ${paths.base}`);
  rmSync(paths.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

export function installPretendClis(paths, { node = process.execPath, github = false, connect = false } = {}) {
  mkdirSync(paths.bin, { recursive: true });
  mkdirSync(paths.control, { recursive: true });
  writeFileSync(join(paths.base, MARKER_FILE), "Made by scripts/rehearsal; safe to delete.\n");
  for (const file of ["pretend-cli.mjs", "pretend-connect.mjs", "pretend-run.mjs", "pretend-gh.mjs", "windows.mjs"]) copyFileSync(join(HERE, file), join(paths.bin, file));
  if (WINDOWS) {
    if (github) throw new Error("a GitHub board isn't rehearsed on Windows yet");
    // One program for both, by its name (windows-tiles.sh).
    for (const name of ["claude", "codex"]) copyFileSync(process.env.PLY_PRETEND_TILE ?? join(HERE, "pretend-tile.exe"), join(paths.bin, `${name}.exe`));
    return;
  }
  // A copy of Node's path, not a lookup: Node's folder may hold a real CLI.
  const script = (name, ...run) => {
    const file = join(paths.bin, name);
    writeFileSync(file, `#!/bin/sh\nexec "${node}" ${run.map((r) => `"${r}"`).join(" ")} "$@"\n`);
    chmodSync(file, 0o755);
  };
  for (const name of ["claude", "codex"]) {
    if (connect) buildTile(join(paths.bin, name), { node, script: join(paths.bin, "pretend-cli.mjs"), vendor: name });
    else script(name, join(paths.bin, "pretend-cli.mjs"), name);
  }
  if (github) script("gh", join(paths.bin, "pretend-gh.mjs"));
}

/** The pretend CLI as a program of its own (pretend-tile.c says why). */
function buildTile(out, { node, script, vendor }) {
  const text = (value) => JSON.stringify(value); // A C string, for any path of ours.
  try {
    execFileSync("/usr/bin/cc", ["-O1", "-Wall", "-Werror", `-DNODE=${text(node)}`, `-DSCRIPT=${text(script)}`, `-DVENDOR=${text(vendor)}`, "-o", out, join(HERE, "pretend-tile.c")], { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
  } catch (error) {
    throw new Error(`a Connect scenario needs Apple's Command Line Tools to build pretend-tile.c: ${error.stderr || error.message}`);
  }
}

export function git(cwd, args, paths) {
  return execFileSync(GIT, args, {
    cwd,
    encoding: "utf8",
    env: { ...(WINDOWS ? { SystemRoot: process.env.SystemRoot, USERPROFILE: paths.home, PATH: programFolders(paths.bin) } : { PATH: "/usr/bin:/bin" }), HOME: paths.home, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** Everything a scenario starts from. */
export function build(paths, { cards = [], screen = "prompt", second = false, github = false, connect = false, textSize = null } = {}) {
  wipe(paths);
  installPretendClis(paths, { github, connect });
  for (const dir of [paths.home, ...(WINDOWS ? [paths.appData, paths.localAppData] : []), paths.claudeConfig, paths.codexHome, paths.profile]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(paths.control, "screen"), screen);
  writeFileSync(paths.log, "");
  writeFileSync(join(paths.home, ".gitconfig"), "[user]\n\tname = Pretend Person\n\temail = pretend@example.invalid\n[init]\n\tdefaultBranch = main\n" +
    // The checks' script keeps its own line ends, as a project's .gitattributes has it.
    (WINDOWS ? "[core]\n\tautocrlf = false\n" : "") +
    // git reaches no GitHub: what would go there finds nothing here.
    `[url "file://${paths.base}/no-github/"]\n\tinsteadOf = https://github.com/\n\tinsteadOf = git@github.com:\n\tinsteadOf = ssh://git@github.com/\n`);
  if (WINDOWS) writeFileSync(join(paths.home, ".gitconfig"), readFileSync(join(paths.home, ".gitconfig"), "utf8").replace(`file://${paths.base}`, `file:///${slashes(paths.base)}`));
  // Every shell of the run finds the pretend CLIs first, login or not.
  const shell = `export PATH="${programFolders(paths.bin)}"\nPS1='rehearsal %% '\n`;
  for (const file of [".zprofile", ".zshrc", ".bash_profile"]) writeFileSync(join(paths.home, file), shell);

  const repos = second ? [paths.repo, paths.secondRepo] : [paths.repo];
  for (const repo of repos) {
    mkdirSync(join(repo, "scripts"), { recursive: true });
    writeFileSync(join(repo, "README.md"), "A pretend project for the rehearsal.\n");
    writeFileSync(join(repo, "notes.txt"), "start\n");
    writeFileSync(join(repo, "scripts", "verify.sh"), verifyScript(paths.control));
    git(repo, ["init", "-q", "-b", "main"], paths);
    git(repo, ["add", "-A"], paths);
    git(repo, ["commit", "-q", "-m", "start"], paths);
  }

  // The answers a person would have given these CLIs once: these folders are
  // trusted, Codex is signed in. Only their presence is read.
  writeJson(join(paths.claudeConfig, ".claude.json"), { projects: Object.fromEntries(repos.map((repo) => [realpathSync(repo), { hasTrustDialogAccepted: true }])) });
  writeJson(join(paths.codexHome, "auth.json"), { pretend: true });

  const now = Date.now();
  writeJson(join(paths.profile, "settings.json"), settings(paths, { github, textSize }));
  writeJson(join(paths.profile, "workspaces.json"), workspaces(paths, now, { second, github }));
  writeJson(join(paths.profile, "projects", WORKSPACE, "config.json"), projectConfig(now));
  if (second) writeJson(join(paths.profile, "projects", SECOND.id, "config.json"), projectConfig(now));
  writeJson(join(paths.profile, "kanban", "workspaces", `${WORKSPACE}.json`), board(cards, now));
  // One issue that was there before: no scenario may touch it.
  if (github) writeJson(join(paths.control, "gh-issues.json"), [firstIssue(now)]);
}

/** What of a scenario is worth reading afterwards. */
export function keepEvidence(paths, folder) {
  mkdirSync(folder, { recursive: true });
  const copy = (from, name) => {
    try {
      copyFileSync(from, join(folder, name));
    } catch {
      // Not made: the scenario ended before it.
    }
  };
  copy(paths.log, "pretend-cli.jsonl");
  copy(paths.writes, "app-writes.jsonl");
  try {
    const logs = readdirSync(paths.appLogs).filter((f) => f.endsWith(".log")).map((f) => join(paths.appLogs, f));
    logs.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    for (const file of logs.slice(0, 2)) copy(file, `app-${basename(file)}`);
  } catch {
    // The app never started.
  }
}
