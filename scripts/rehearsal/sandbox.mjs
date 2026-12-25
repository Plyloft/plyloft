// The throwaway side of a rehearsal: a home folder, a profile, a repository and
// the pretend CLIs, made fresh for each scenario under the test profile's own
// app-tester/rehearsal/ and removed at the end.
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { programFolders } from "./lib.mjs";
import { MARKER_FILE } from "./pretend-cli.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

/** The verification script of the throwaway project: it ends when the runner
 *  opens the gate, so a scenario decides when the checks finish. */
export const verifyScript = (control) => `#!/bin/sh
copy="$(basename "$PWD")"
: > "${control}/checks-running-$copy"
n=0
while [ ! -e "${control}/checks-pass" ] && [ ! -e "${control}/checks-pass-$copy" ]; do
  n=$((n + 1)); [ "$n" -gt 900 ] && exit 1
  sleep 0.2
done
rm -f "${control}/checks-running-$copy" "${control}/checks-pass-$copy"
echo "pretend checks passed"
`;

export function settings(paths) {
  return {
    schemaVersion: 1,
    shell: { pathOverride: programFolders(paths.bin), tileShell: null },
    behavior: {
      openOn: "inbox",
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
    team: { workMode: "solo" },
    windows: { settings: null, settingsPage: "general", sidebar: { width: 280, collapsed: false } },
  };
}

export const WORKSPACE = "00000000-0000-4000-8000-000000000001";
/** A second project, for the scenarios that ask for one. */
export const SECOND = { id: "00000000-0000-4000-8000-000000000002", name: "second project" };

export function workspaces(paths, now, { second = false } = {}) {
  const one = (id, name, cwd) => ({ id, name, cwd, createdAt: now, lastOpenedAt: now, openFiles: [], activeFile: null, kanbanSyncMode: "local", branchBacklog: { answer: "nothing", at: now } });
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

const writeJson = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
};

/** Removes a run's folder, and only that. */
export function wipe(paths) {
  if (!paths.base.endsWith(join("com.mbadv.ply.test", "app-tester", "rehearsal"))) throw new Error(`refusing to remove ${paths.base}`);
  rmSync(paths.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

export function installPretendClis(paths, node = process.execPath) {
  mkdirSync(paths.bin, { recursive: true });
  mkdirSync(paths.control, { recursive: true });
  writeFileSync(join(paths.base, MARKER_FILE), "Made by scripts/rehearsal; safe to delete.\n");
  copyFileSync(join(HERE, "pretend-cli.mjs"), join(paths.bin, "pretend-cli.mjs"));
  // A copy of Node's path, not a lookup: Node's folder may hold a real CLI.
  for (const name of ["claude", "codex"]) {
    const file = join(paths.bin, name);
    writeFileSync(file, `#!/bin/sh\nexec "${node}" "${paths.bin}/pretend-cli.mjs" ${name} "$@"\n`);
    chmodSync(file, 0o755);
  }
}

export function git(cwd, args, paths) {
  return execFileSync("/usr/bin/git", args, {
    cwd,
    encoding: "utf8",
    env: { HOME: paths.home, PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** Everything a scenario starts from. */
export function build(paths, { cards = [], screen = "prompt", second = false } = {}) {
  wipe(paths);
  installPretendClis(paths);
  for (const dir of [paths.claudeConfig, paths.codexHome, paths.profile]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(paths.control, "screen"), screen);
  writeFileSync(paths.log, "");
  writeFileSync(join(paths.home, ".gitconfig"), "[user]\n\tname = Pretend Person\n\temail = pretend@example.invalid\n[init]\n\tdefaultBranch = main\n");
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
  writeJson(join(paths.profile, "settings.json"), settings(paths));
  writeJson(join(paths.profile, "workspaces.json"), workspaces(paths, now, { second }));
  writeJson(join(paths.profile, "projects", WORKSPACE, "config.json"), projectConfig(now));
  if (second) writeJson(join(paths.profile, "projects", SECOND.id, "config.json"), projectConfig(now));
  writeJson(join(paths.profile, "kanban", "workspaces", `${WORKSPACE}.json`), board(cards, now));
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
