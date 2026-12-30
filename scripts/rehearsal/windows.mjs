// What the rehearsal does otherwise on Windows (docs/app-tester/DESIGN.md, "The
// rehearsal"): where things are, which processes run, the window out of sight.
// Windows finds a program's profile from USERPROFILE, so the run's own home has
// an AppData too and the walks' profile is never touched.
import { execFile, execFileSync, spawn } from "node:child_process";
import { promisify } from "node:util";
import { win32 } from "node:path";

export const WINDOWS = process.platform === "win32";

/** The repository's tests and the pretend chats call it by its full name on a
 *  Mac, where /usr/bin is always there. */
export const GIT = WINDOWS ? "C:\\Program Files\\Git\\cmd\\git.exe" : "/usr/bin/git";

const SYSTEM = "C:\\Windows";
/** Git and the system only: no npm, no ~/.local/bin, no GitHub CLI. */
export const programFolders = (bin) => [bin, "C:\\Program Files\\Git\\cmd", `${SYSTEM}\\System32`, SYSTEM, `${SYSTEM}\\System32\\Wbem`, `${SYSTEM}\\System32\\WindowsPowerShell\\v1.0`].join(";");

/** Every path of a run. `root`: a folder of the rehearsal's own. */
export function layout(root) {
  const testRoot = win32.join(root, "com.mbadv.ply.test", "app-tester");
  const base = win32.join(testRoot, "rehearsal");
  const control = win32.join(base, "control");
  const home = win32.join(base, "home");
  const [appData, localAppData] = ["Roaming", "Local"].map((name) => win32.join(home, "AppData", name));
  return {
    testRoot,
    base,
    home,
    appData,
    localAppData,
    bin: win32.join(base, "bin"),
    control,
    log: win32.join(control, "log.jsonl"),
    writes: win32.join(control, "app-writes.jsonl"),
    claudeConfig: win32.join(base, "claude-config"),
    codexHome: win32.join(base, "codex-home"),
    repo: win32.join(base, "repo"),
    secondRepo: win32.join(base, "second-repo"),
    profile: win32.join(appData, "com.mbadv.ply.test"),
    appLogs: win32.join(localAppData, "com.mbadv.ply.test", "logs"),
    socket: win32.join(testRoot, "run", "bridge.port"),
    token: win32.join(testRoot, "run", "bridge.token"),
  };
}

/** What Windows itself needs, and nothing else of the person's. */
const KEPT = ["SystemRoot", "SystemDrive", "windir", "ComSpec", "PATHEXT", "TEMP", "TMP", "ProgramData", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "CommonProgramFiles", "USERNAME", "USERDOMAIN", "COMPUTERNAME", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "OS"];
export function systemEnv(env) {
  const names = new Map(Object.keys(env).map((name) => [name.toLowerCase(), name]));
  return Object.fromEntries(KEPT.flatMap((name) => (names.has(name.toLowerCase()) ? [[name, env[names.get(name.toLowerCase())]]] : [])));
}

// ── Processes ───────────────────────────────────────────────────────────

/** `Win32_Process` as JSON: a list, or one object when there is one. */
export function readProcesses(text) {
  const all = JSON.parse(text || "[]");
  return (Array.isArray(all) ? all : [all]).map((p) => ({ pid: p.ProcessId, ppid: p.ParentProcessId, start: String(p.Born ?? ""), program: p.ExecutablePath ?? "", args: p.CommandLine ?? p.ExecutablePath ?? p.Name ?? "" }));
}
const ASK = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine,@{n='Born';e={$_.CreationDate.ToFileTimeUtc()}} | ConvertTo-Json -Compress";

const POWERSHELL = `${SYSTEM}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
let last = { at: 0, rows: [] };
/** Every process. It takes about a second: `fresh` reads it again. */
export function processes({ fresh = false } = {}) {
  if (fresh || Date.now() - last.at > 2000) {
    const text = execFileSync(POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command", ASK], { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    last = { at: Date.now(), rows: readProcesses(text) };
  }
  return last.rows;
}
/** The same without holding up the scenario, which has its own times to keep:
 *  read again when the last list is older than `ms`. */
export async function readAgain(ms) {
  if (Date.now() - last.at <= ms) return;
  const { stdout } = await promisify(execFile)(POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command", ASK], { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  last = { at: Date.now(), rows: readProcesses(stdout) };
}
/** The last list, however old. */
export const lastList = () => last.rows;
const found = (pid) => processes().find((p) => p.pid === pid) ?? processes({ fresh: true }).find((p) => p.pid === pid);
export const startOf = (pid) => found(pid)?.start ?? "";
export const argsOf = (pid) => found(pid)?.args ?? "";
export const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** What comes from `known` (pid → start), by one list of processes. Windows
 *  keeps a dead parent's number on a process and gives it to a new one, so a
 *  child counts only when it started after its parent, and that parent is still
 *  the very process known. `doubtful`: may be one, to be named, never ended. */
export function familyFrom(known, rows) {
  const ours = new Map(known);
  const doubtful = new Map();
  const live = new Map(rows.map((r) => [r.pid, r]));
  for (let grew = true; grew; ) {
    grew = false;
    for (const row of rows) {
      const from = ours.get(row.ppid);
      if (from === undefined || ours.get(row.pid) === row.start || row.pid === row.ppid) continue;
      const parent = live.get(row.ppid);
      const [born, since, holder] = [row.start, from, parent?.start].map((t) => (t ? BigInt(t) : null));
      if (born !== null && since !== null && (born < since || (holder !== null && holder !== since && born > holder))) continue; // Another's.
      if (born !== null && since !== null && holder === since && born > since) {
        ours.set(row.pid, row.start);
        doubtful.delete(row.pid);
        grew = true;
      } else doubtful.set(row.pid, row);
    }
  }
  return { ours, doubtful: [...doubtful.values()] };
}

/** Windows' own programs and Parallels': never ended, whatever they seem. */
const PLAIN = /^c:\\windows\\(system32|syswow64)\\(conhost|cmd|timeout|ping|where|windowspowershell\\v1\.0\\powershell)\.exe$/i;
const theirs = (program) => !program || (/^c:\\windows\\|\\windowsapps\\|\\parallels\\/i.test(program) && !PLAIN.test(program));
/** Which of `left` (pid and start) may be ended, by a list read just now. */
export const mayEnd = (left, rows) => left.filter(({ pid, start }) => start && rows.some((r) => r.pid === pid && r.start === start && !theirs(r.program))).map(({ pid }) => pid);

/** A Plyloft Test is a debug build, as the app tester's helper takes it too. */
export const isTestApp = (program) => /\\debug\\atelier\.exe$/i.test(program);
export const runningTests = (rows = processes({ fresh: true })) => rows.filter((p) => isTestApp(p.program)).map((p) => p.pid);

// ── The window out of sight ─────────────────────────────────────────────

const shell = (command) => ["-NoProfile", "-NonInteractive", "-Command", command];
/** Puts the app's window out of sight as a person does: `minimised`, `closed`
 *  to the tray, or `covered` by another program's window. Returns the way back. */
export function outOfSight(pid, how) {
  const user32 = "Add-Type -Name W -Namespace U -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool ShowWindowAsync(IntPtr h,int n); [DllImport(\"user32.dll\")] public static extern bool PostMessage(IntPtr h,uint m,IntPtr w,IntPtr l); [DllImport(\"user32.dll\")] public static extern bool IsIconic(IntPtr h); [DllImport(\"user32.dll\")] public static extern bool IsWindowVisible(IntPtr h);';";
  const ask = (command) => execFileSync(POWERSHELL, shell(user32 + command), { encoding: "utf8", windowsHide: true }).trim();
  const handle = ask(`(Get-Process -Id ${pid}).MainWindowHandle.ToInt64()`);
  if (!Number(handle)) throw new Error("the app's window wasn't found");
  if (how === "covered") {
    const cover = spawn(POWERSHELL, shell("Add-Type -AssemblyName System.Windows.Forms; $f=New-Object Windows.Forms.Form; $f.Text='Rehearsal cover'; $f.FormBorderStyle='None'; $f.WindowState='Maximized'; $f.TopMost=$true; [Windows.Forms.Application]::Run($f)"), { stdio: "ignore" });
    return { state: () => `another window over it: ${cover.exitCode === null}`, back: () => void cover.kill() };
  }
  ask(how === "minimised" ? `[void][U.W]::ShowWindowAsync(${handle},6)` : `[void][U.W]::PostMessage(${handle},0x10,0,0)`);
  return {
    state: () => ask(`"minimised: $([U.W]::IsIconic(${handle})), visible: $([U.W]::IsWindowVisible(${handle}))"`),
    back: () => void ask(`[void][U.W]::ShowWindowAsync(${handle},${how === "minimised" ? 9 : 5})`),
  };
}
