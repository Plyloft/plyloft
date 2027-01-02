// The consent sheet before a first version is saved (and before a save of the
// person's work): what will be saved, what is left out, every command. Setup,
// Add a project and the Wall's "Keep versions…" draw this one.
import { CBtn, Callout, CheckList, CheckRow, Details, Sheet } from "../ux";
import type { ProjectInspection } from "../../ipc";
import { count, secretKeptWarning, size, splitDetails, type saveSheet, type saveWorkSheet } from "../../lib/firstProject";

export function SaveFilesSheet({ insp, words, title, lede, confirm, cancel = "Cancel", ready, busy, error, leaveOut, onLeaveOut, goOn, onGoOn, onCancel, onSave }: {
  insp: ProjectInspection;
  words: ReturnType<typeof saveSheet> | ReturnType<typeof saveWorkSheet>;
  /** In place of the sheet's own. */
  title?: string;
  lede?: string;
  confirm?: string;
  cancel?: string;
  /** Rust's `.gitignore` plan for the ticks is read. */
  ready: boolean;
  busy: boolean;
  error: string | null;
  leaveOut: readonly string[];
  onLeaveOut: (next: string[]) => void;
  goOn: boolean;
  onGoOn: (on: boolean) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const tick = (path: string, on: boolean) => onLeaveOut(on ? [...leaveOut, path] : leaveOut.filter((p) => p !== path));
  return (
    <Sheet
      title={title ?? words.title}
      lede={lede ?? words.lede}
      onClose={onCancel}
      actions={
        <>
          <CBtn tone="quiet" onClick={onCancel}>
            {cancel}
          </CBtn>
          <CBtn
            tone="accent"
            onClick={onSave}
            disabled={busy || !ready || Boolean(words.refused) || (words.incomplete !== null && !goOn)}
          >
            {confirm ?? words.confirm}
          </CBtn>
        </>
      }
    >
      <p className="ux-setup-note">{words.list}</p>
      {words.filesLine && <p className="ux-setup-note" data-ply-save-files="">{words.filesLine}</p>}
      {words.hugeWarning && <Callout kind="warn" text={words.hugeWarning} />}
      {insp.toSave && insp.toSave.topLevel.length > 0 && (words.hugeWarning || words.incomplete) && (
        <Details summary="Show what will be saved">
          <pre className="ux-output">
            {insp.toSave.topLevel
              .map((e) => `${e.name}${e.isDir ? "/" : ""}  ${count(e.files)} ${e.files === 1 ? "file" : "files"}, ${size(e.bytes)}`)
              .join("\n")}
          </pre>
        </Details>
      )}
      {words.incomplete && (
        <>
          <Callout kind="warn" text={words.incomplete} />
          <CheckList label="Go on anyway">
            <CheckRow checked={goOn} onChange={onGoOn}>
              Save it anyway
            </CheckRow>
          </CheckList>
        </>
      )}
      {words.largeIntro && (
        <>
          <p className="ux-setup-note">{words.largeIntro}</p>
          <CheckList label="Large files left out">
            {insp.largeFiles.map((f) => (
              <CheckRow
                key={f.path}
                checked={leaveOut.includes(f.path)}
                onChange={(on) => tick(f.path, on)}
                note={size(f.bytes)}
              >
                {f.path}
              </CheckRow>
            ))}
          </CheckList>
        </>
      )}
      {words.refused && <Callout kind="warn" text={words.refused} />}
      {words.buildIntro && (
        <>
          <p className="ux-setup-note">{words.buildIntro}</p>
          <CheckList label="Package and build folders left out">
            {(insp.buildFolders ?? []).map((f) => (
              <CheckRow
                key={f.path}
                checked={leaveOut.includes(f.path)}
                onChange={(on) => tick(f.path, on)}
                note={f.files === 1 ? "1 file" : `${count(f.files)} files`}
              >
                {f.path}
              </CheckRow>
            ))}
          </CheckList>
        </>
      )}
      {words.nestedLine && <p className="ux-setup-note">{words.nestedLine}</p>}
      {words.secretsIntro && (
        <>
          <p className="ux-setup-note">{words.secretsIntro}</p>
          <CheckList label="Passwords or keys left out">
            {insp.secrets.map((f) => (
              <CheckRow
                key={f.path}
                checked={leaveOut.includes(f.path)}
                onChange={(on) => tick(f.path, on)}
              >
                {f.path}
              </CheckRow>
            ))}
          </CheckList>
          {insp.secrets
            .filter((f) => !leaveOut.includes(f.path))
            .map((f) => (
              <Callout key={f.path} kind="warn" text={secretKeptWarning(f.path)} />
            ))}
        </>
      )}
      <Details summary="Details">
        <pre className="ux-output">{words.commands.join("\n")}</pre>
      </Details>
      {error && <Callout kind="danger" text={splitDetails(error).text} />}
      {error && splitDetails(error).details && (
        <Details summary="What Git said">
          <pre className="ux-output">{splitDetails(error).details}</pre>
        </Details>
      )}
    </Sheet>
  );
}
