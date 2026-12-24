import { codexStatusPanel, matchesCodexComposerIdle, settledTail } from "./attention";

const session = /^Session:\s*(.*)$/;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const command = "/status";

function lastRow(rows: readonly string[], pattern: RegExp): number {
  for (let i = rows.length - 1; i >= 0; i--) if (pattern.test(rows[i])) return i;
  return -1;
}

// Read only the new local status panel above a returned composer. On a
// narrow terminal a UUID can wrap. Never pick up the workspace UUID, a
// partial card, an older panel above another turn or a menu selection.
export function statusSession(rows: readonly string[]): string | null {
  const panel = rows.map(line => line.replace(/^\s*[│┃]?\s*/, "").replace(/\s*[│┃]?\s*$/, ""));
  const prompt = lastRow(panel, /^›/);
  if (prompt < 0 || !matchesCodexComposerIdle(settledTail(panel, 16).join("\n"))) return null;
  const body = panel.slice(0, prompt);
  const index = lastRow(body, session);
  if (index < 0 || !body.slice(0, index).some(line => /^Collaboration mode:/.test(line))) return null;
  let id = body[index].match(session)![1];
  let next = index + 1;
  while (id.length < 36 && next < body.length && /^[0-9a-f-]+$/.test(body[next])) id += body[next++];
  if (!uuid.test(id)) return null;
  const below = body.slice(next);
  if (!below.some(line => /^(Context window|Weekly limit|5h limit|Credits):/.test(line))
    || below.some(line => /^[›•❯]|^Session:/.test(line))) return null;
  return id;
}

// Codex 0.179 puts the ID in the Session tab. Overview and Configuration
// can include unrelated UUIDs. Only a labelled Session inside this panel
// can corroborate the native writer.
function tabSession(rows: readonly string[]): string | null {
  const panel = rows.map(row => row.trim().replace(/^[│┃›]\s*/, "").replace(/\s*[│┃]$/, ""));
  const heading = lastRow(panel, /\bSession status\b/i);
  if (heading < 0) return null;
  // Match a single tab strip, including one split by xterm. An intervening
  // composer or a second strip means we could be looking at an old card.
  const strip = "overviewconfigurationsession";
  let tabs = -1;
  for (let i = heading + 1; i < panel.length; i++) {
    if (/^\s*[│┃]?\s*›/.test(rows[i]) && !session.test(panel[i])) return null;
    if (!/^Overview\b/i.test(panel[i])) continue;
    if (tabs !== -1) return null;
    let labels = "";
    for (let j = i; j < Math.min(panel.length, i + 3); j++) {
      labels += panel[j].replace(/\s/g, "").toLowerCase();
      if (!strip.startsWith(labels)) return null;
      if (labels === strip) {
        tabs = j;
        break;
      }
    }
    if (tabs === -1) return null;
  }
  if (tabs < 0) return null;
  const body = panel.slice(tabs + 1);
  const index = lastRow(body, session);
  if (index < 0 || body.slice(0, index).some(line => session.test(line))) return null;
  let id = body[index].match(session)![1];
  for (const line of body.slice(index + 1)) {
    if (id.length >= 36 || !/^[0-9a-f-]+$/.test(line)) break;
    id += line;
  }
  return uuid.test(id) ? id : null;
}

type Check = { generation: number; since: number; cols: number; firstRow: number | null; tabs: boolean };

/** Scoped to one terminal. Keep only a command prefix length and a marker
 * for output after Enter. Never store keystrokes or status card contents. */
export function codexStatusCheck() {
  let prefix = 0;
  let inputGeneration: number | undefined;
  let pending: Check | null = null;
  return {
    input(data: string, generation: number | undefined, now: number, cols: number, baseY: number, read: () => string[]) {
      // Never send keys. The member moves through the CLI tabs. Any other
      // input (especially Escape) cancels the observation immediately.
      if (pending && pending.generation === generation && pending.cols === cols
        && /^(?:\x1b(?:\[|O)[CD]|\t|\x1b\[Z)$/.test(data)) return;
      pending = null;
      if (generation !== inputGeneration) prefix = 0;
      inputGeneration = generation;
      if (!generation) return;
      if (data === "\r" || data === "\n") {
        const entered = prefix === command.length;
        prefix = 0;
        if (!entered) return;
        const rows = read();
        const prompt = lastRow(rows, /^\s*›/);
        if (prompt < 0 || codexStatusPanel(rows.join("\n"))) return;
        const echo = rows[prompt].replace(/^\s*›\s*/, "").trimEnd();
        if (echo !== command) {
          // Enter can reach xterm before the CLI has echoed every letter.
          // The exact command was typed. Require a newly opened, complete
          // tabbed panel in this generation, never a scrollback match.
          if (command.startsWith(echo)) pending = { generation, since: now, cols, firstRow: null, tabs: false };
          return;
        }
        // A slash suggestion above the composer disappears on submission.
        // Include only that popup, never a status card from an earlier turn.
        const suggestion = lastRow(rows.slice(0, prompt), /^\s*›\s*\/status\s+show current session\b/i);
        const first = suggestion >= 0 && prompt - suggestion <= 10
          && !rows.slice(suggestion + 1, prompt).some(row => /[›•❯]|Session:|Collaboration mode:/.test(row))
          ? suggestion : prompt;
        pending = { generation, since: now, cols, firstRow: baseY + first, tabs: false };
        return;
      }
      const text = data === "\x1b[200~/status\x1b[201~" ? command : data;
      prefix = command.startsWith(text, prefix) ? prefix + text.length : command.startsWith(text) ? text.length : 0;
    },
    observe(generation: number | undefined, now: number, cols: number, read: (first: number) => string[], visible?: readonly string[]) {
      if (!pending) return null;
      if (pending.generation !== generation || cols !== pending.cols || now < pending.since || now - pending.since > (pending.tabs ? 300_000 : 12_000)) {
        pending = null;
        return null;
      }
      // A tabbed panel replaces the composer and can start above its
      // previous row. Once it closes, never look in the old scrollback.
      if (visible && codexStatusPanel(visible.join("\n"))) {
        pending.tabs = true;
        const id = tabSession(visible);
        if (id) pending = null;
        return id;
      }
      if (pending.tabs) {
        // A tab half drawn is not a closed panel. The composer back is.
        if (!visible || matchesCodexComposerIdle(settledTail(visible, 16).join("\n"))) pending = null;
        return null;
      }
      if (pending.firstRow === null) return null;
      const id = statusSession(read(pending.firstRow));
      if (id) pending = null;
      return id;
    },
  };
}
