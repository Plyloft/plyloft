import type { TourAnchor } from "../../lib/tutorial/manifest";
import "./wallBox.css";
import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import { newSessionChoices } from "../../lib/claudeAccountNames";
import { pastedFilesToAttach } from "../../lib/chatView";
import { asSetIn, labelOf } from "../../lib/connectModels";
import { acceptsAttr, acceptsDrag, CARD_CHAT_DROP_KINDS } from "../../lib/dropGuard";
import { modelSuggestions } from "../../lib/modelCatalog";
import { BOX_ASKS, COMMANDS_INSIDE, firstWords, goneWords, isCommand, messageOf, NOT_KEPT, WAITS, whyWords, type BoxFile, type BoxVendor } from "../../lib/wallBoxWords";
import { takeFiles } from "../../store/boxFiles";
import { useClaudeAccountRows } from "../../store/claudeAccountsStore";
import { useCodexOut, useDoctor } from "../../store/doctorStore";
import { useModelCatalog } from "../../store/modelCatalogStore";
import { useSettings } from "../../store/settingsStore";
import { openNewTile, showTile, useDefaultNewTileKind } from "../../store/tileActions";
import { addToBox, AI, loadWallBox, needOf, pickInBox, pickNow, putBackInBox, startFromBox, takeFromBox, useBox, whoOf, writeInBox, type BoxPick } from "../../store/wallBox";
import { useWorkspaces } from "../../store/workspaceStore";
import { emptyStrongKind } from "../TileGrid";
import { Icon, MoreMenu, type MenuItem } from "../ux";
import { WallButton } from "../wall";
import { WallBoxNeed } from "./WallBoxNeed";
import { openAllChats } from "./WallRest";
import { WallVersionsLine } from "./WallVersions";
import { ENTER_HELD, noteChosen, useHeldEnter } from "../../lib/heldEnter";
import { noCorrection } from "../../lib/noCorrection";

/** The AI the box starts with when nothing was chosen. None on this computer:
 *  Claude, and the box says what is missing. Null: it isn't known yet. */
export function useBoxAi(): BoxVendor | null {
  const env = useDoctor((s) => s.env);
  const chosen = useDefaultNewTileKind(env);
  const setup = useSettings((s) => s.settings.behavior.builderVendor);
  if (!env) return null;
  const kind = chosen !== "shell" ? chosen : emptyStrongKind(setup, { claude: Boolean(env.claudePath), codex: Boolean(env.codexPath) });
  return kind === "codex" ? "codex" : "claude";
}

/** The Wall's one box: write, Enter, and a chat starts in this project. It is
 *  the page's foot, and all there is where the project has nothing yet
 *  (`alone`). `resume`: nothing over it leads to the old chats. It never writes in a chat that was already open. */
export function WallBox({ workspaceId: ws, usual, alone = false, resume = true, under = null }: { workspaceId: string; usual: BoxVendor; alone?: boolean; resume?: boolean; under?: string | null }) {
  const box = useBox(ws);
  const env = useDoctor((s) => s.env);
  const rows = useClaudeAccountRows();
  const installed = { claude: Boolean(env?.claudePath), codex: Boolean(env?.codexPath) };
  const pick = pickNow(box.pick, usual, installed, rows);
  const codexOut = useCodexOut();
  const cwd = useWorkspaces((s) => s.workspaces.find((w) => w.id === ws)?.cwd);
  const need = env && needOf(pick, installed, rows, codexOut);
  const [reading, setReading] = useState(0);
  const [over, setOver] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => void loadWallBox(ws), [ws]);
  // Nothing else to do on an empty page: it opens ready to write.
  const first = useRef(alone);
  useEffect(() => {
    if (box.loaded && first.current && document.activeElement === document.body) field.current?.focus();
    if (box.loaded) first.current = false;
  }, [box.loaded]);

  // As tall as what is written; past its limit it scrolls.
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [box.text, alone]);

  const gone = box.files.filter((f) => box.gone.includes(f.path));
  const can = box.loaded && !!env && !need && reading === 0 && gone.length === 0 && messageOf(box.text, box.files) !== "";
  const start = () => {
    if (can) startFromBox(ws, pick, env, rows);
    noteChosen(".wall-box-text");
    field.current?.focus();
  };

  async function attach(files: File[], pasted: boolean) {
    setReading((n) => n + 1);
    await takeFiles(ws, files, pasted, (f) => addToBox(ws, [f]));
    setReading((n) => n - 1);
  }

  const enter = useHeldEnter(box.text.trim() !== "" || box.files.length > 0);
  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (enter.holds(e)) return;
    // An input method's Enter only ends its word (229: WebKit's code for it).
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    // Held down, it starts one chat.
    if (!e.repeat) start();
  }
  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const files = pastedFilesToAttach(Array.from(e.clipboardData?.types ?? []), Array.from(e.clipboardData?.files ?? []));
    if (files.length === 0) return;
    e.preventDefault();
    void attach(files, true);
  }
  function onDragOver(e: DragEvent) {
    if (!acceptsDrag(e, CARD_CHAT_DROP_KINDS)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setOver(true);
  }
  function onDrop(e: DragEvent) {
    if (!acceptsDrag(e, CARD_CHAT_DROP_KINDS)) return;
    e.preventDefault();
    e.stopPropagation();
    setOver(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length) void attach(files, false);
  }

  const lines = box.unsent.filter((u) => u.why !== null);
  return (
    <div className={alone ? "wall-start wall-start--alone" : "wall-start"}>
      <section
        className={alone ? "wall-foot wall-foot--alone" : "wall-foot"}
        aria-label="Start a chat"
        data-ply-tour={"wall-box" satisfies TourAnchor}
        data-over={over || undefined}
        data-drop-zone="wall-box"
        data-drop-accepts={acceptsAttr(CARD_CHAT_DROP_KINDS)}
        onDragOver={onDragOver}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
        onDrop={onDrop}
      >
        <div role="status">
          {need && <WallBoxNeed need={need} who={whoOf(pick, rows)} />}
          {lines.map((u) => (
            <div key={u.id} className="wall-box-line">
              <p>
                <span className="wall-box-first" dir="auto">{firstWords(u.text, u.files)}</span>
                {whyWords(u.why!, u.who, u.has)}
              </p>
              {WAITS.includes(u.why!) && <WallButton onClick={() => showTile(ws, u.tileId)}>Open its chat</WallButton>}
              {u.why !== "left" && <WallButton look="quiet" onClick={() => putBackInBox(ws, u.id)}>Put it back here</WallButton>}
            </div>
          ))}
          {/* A file that went has its own line, by name. */}
          {box.said && box.said.why !== "fileGone" && (
            <div className="wall-box-line">
              <p>{whyWords(box.said.why, box.said.who, box.said.has)}</p>
            </div>
          )}
          {[gone.length > 0 && goneWords(gone.map((f) => f.name)), box.notKept && NOT_KEPT].map((words) => words && (
            <div key={words} className="wall-box-line">
              <p>{words}</p>
            </div>
          ))}
          {env && !need && lines.length === 0 && !box.said && <WallVersionsLine workspaceId={ws} />}
          {enter.held && (
            <div className="wall-box-line wall-box-line--quiet">
              <p>{ENTER_HELD}</p>
            </div>
          )}
          {isCommand(box.text) && (
            <div className="wall-box-line wall-box-line--quiet">
              <p>{COMMANDS_INSIDE}</p>
            </div>
          )}
        </div>
        <WallBoxFiles files={box.files} onRemove={(path) => takeFromBox(ws, path)} />
        <div className="wall-box">
          <textarea
            {...noCorrection}
            {...enter.field}
            ref={field}
            className="wall-box-text"
            rows={1}
            dir="auto"
            aria-label={BOX_ASKS}
            placeholder={BOX_ASKS}
            disabled={!box.loaded}
            value={box.text}
            onChange={(e) => writeInBox(ws, e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
          />
          <div className="wall-box-acts">
            {resume && need?.kind !== "none" && (
              <WallButton look="quiet" title="Your chats in this project, in History" onClick={() => openAllChats(ws)}>
                Resume a chat
              </WallButton>
            )}
            {env && (need?.kind === "none"
              ? <WallButton look="quiet" onClick={() => cwd && openNewTile(ws, cwd, "shell", env)}>New terminal</WallButton>
              : <Choice pick={pick} installed={installed} onPick={(next) => pickInBox(ws, next)} />)}
            <WallButton look="main" disabled={!can} onClick={start}>
              New chat
            </WallButton>
          </div>
        </div>
      </section>
      {under && <p className="wall-box-under">{under}</p>}
    </div>
  );
}

/** What goes with a message, each with its Remove. */
export function WallBoxFiles({ files, onRemove }: { files: readonly BoxFile[]; /** Null: they are going. */ onRemove: ((path: string) => void) | null }) {
  if (files.length === 0) return null;
  return (
    <ul className="wall-box-files" aria-label="Files that go with it">
      {files.map((f) => (
        <li key={f.path}>
          <span dir="auto" title={f.name}>{f.name}</span>
          {onRemove && (
            <WallButton look="quiet" aria-label={`Remove ${f.name}`} onClick={() => onRemove(f.path)}>
              <Icon name="close" size="sm" />
            </WallButton>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Which AI, account and model, in one quiet menu. With one account its name
 *  is said nowhere. */
function Choice({ pick, installed, onPick }: { pick: BoxPick; installed: Record<BoxVendor, boolean>; onPick: (next: BoxPick) => void }) {
  const rows = useClaudeAccountRows();
  const catalog = useModelCatalog();
  const { provider } = pick;
  const ai = AI[provider];
  const who = whoOf(pick, rows);
  const accounts = newSessionChoices(rows);
  const words = pick.model ? `${who} · ${labelOf(catalog, provider === "codex" ? "Codex" : "Claude", pick.model)}` : who;
  // The model goes with its AI: another one hasn't got it.
  const kept = provider === "claude" && pick.model ? { model: pick.model } : {};
  const items: MenuItem[] = [
    ...(!installed.claude ? [] : accounts.length === 0
      ? [{ label: "Claude", checked: provider === "claude", onSelect: () => onPick({ provider: "claude", ...kept }) }]
      : accounts.map((a) => {
          const its: BoxPick = { provider: "claude", account: a.account, ...kept };
          return { label: `Claude · ${a.label}`, checked: provider === "claude" && whoOf(its, rows) === who, disabled: a.signedOut, hint: a.signedOut ? "Signed out" : undefined, onSelect: () => onPick(its) };
        })),
    ...(installed.codex ? [{ label: "Codex", checked: provider === "codex", onSelect: () => provider !== "codex" && onPick({ provider: "codex" }) }] : []),
    { heading: `${ai}’s model` },
    { label: asSetIn(provider === "codex" ? "Codex" : "Claude"), checked: !pick.model, onSelect: () => onPick({ ...pick, model: undefined }) },
    ...models(modelSuggestions(catalog, provider), pick.model).map((m) => ({ label: m.hint ?? m.value, checked: m.value === pick.model, onSelect: () => onPick({ ...pick, model: m.value }) })),
  ];
  return (
    <MoreMenu
      label="What the chat starts with"
      items={items}
      trigger={({ ref, props }) => (
        <WallButton look="quiet" ref={ref} {...props} aria-label={`Starts with ${words}. Change it`}>
          <span className="wall-box-who">{words}</span>
          <Icon name="expand" size="sm" />
        </WallButton>
      )}
    />
  );
}

/** One chosen before stays in the list when a newer one took its place. */
const models = (offered: { value: string; hint?: string }[], chosen: string | undefined) =>
  !chosen || offered.some((m) => m.value === chosen) ? offered : [...offered, { value: chosen }];
