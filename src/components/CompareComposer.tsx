// 1.177.0 Compare: the open relay bar — the ask, the member's note, and the
// two ways to hand over. One filled primary: "Send to {B}". Its own file, so
// the bar at rest (whose one primary is "Pass to {B} →") and this are two
// views, never drawn together.
import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { useCompare, type Composer } from "../store/compareStore";
import {
  closeComposer,
  deliver,
  editAnswer,
  keepEdit,
  refreshPreview,
  setOnlySelection,
  showNewAnswer,
  startEdit,
  undoEdit,
} from "../store/compareActions";
import { COMPARE_RELAY_CAP, blankPass, editBase, passedAnswer, questionReasonWords, selectionOn } from "../lib/compareView";
import {
  COMPARE_ASKS,
  COMPARE_ASK_LABEL,
  COMPARE_CANCEL,
  COMPARE_CUT_WORDS,
  COMPARE_EDIT,
  COMPARE_EDITED,
  COMPARE_HIDE,
  COMPARE_KEEP_EDIT,
  COMPARE_NO_QUESTION_WITH_SELECTION,
  COMPARE_INCLUDE_QUESTION,
  COMPARE_NOTE_MAX,
  COMPARE_NOTE_PLACEHOLDER,
  COMPARE_PUT_IN_BOX,
  COMPARE_QUESTION_CUT,
  COMPARE_QUESTION_LEFT_OUT,
  COMPARE_SHOW,
  COMPARE_SHOW_NEW,
  COMPARE_UNDO_EDIT,
  answeredAgainEditedWords,
  askHeading,
  charsWords,
  composerTitleWords,
  includeQuestionHint,
  onlySelectionWords,
  questionLabelWords,
  selectedCharsWords,
  sendWords,
} from "../lib/compareWords";
import { formatKeys, mod } from "../lib/platform";
import { CBtn } from "./ui/primitives";
import { Toggle } from "./ux/controls";
import { MarkdownText } from "./MarkdownText";
import { RelayWho } from "./RelayWho";
import { noCorrection } from "../lib/noCorrection";

export function CompareComposer({
  workspaceId,
  composer,
  sendReason,
  putReason,
  answerGone = false,
  noteRef,
  place = "",
  label = "Compare",
  hidden = false,
  lead = null,
}: {
  workspaceId: string;
  composer: Composer;
  sendReason: string | null;
  putReason: string | null;
  /** The source's answer is no longer on offer (a Codex tile that started a
   *  new conversation): its text and length aren't shown as if it were. */
  answerGone?: boolean;
  noteRef: RefObject<HTMLTextAreaElement | null>;
  /** 1.179.0 two pairs: the pair's place, its region's name, hidden while
   *  the other pair's tile is expanded, and its dot and name first. */
  place?: string;
  label?: string;
  hidden?: boolean;
  lead?: ReactNode;
}) {
  const store = useCompare.getState();
  // F2: why a button is off, as soon as it is — Send's, else Put's (only Put
  // off: its own reason, under it) — never while a press is under way (its
  // own paste makes the box read typed for a moment).
  // 1.181.0: a press found a newer answer while the member's edit was there:
  // the composer asks, and neither button writes until they choose.
  const choosing = !!composer.newer;
  const shownReason = composer.busy || choosing || blankPass(passedAnswer(composer)) ? null : (sendReason ?? putReason);
  // 1.181.0 (item 11): the source tile's selection, read when the composer
  // opened; offered only when there was one. Its switch starts off.
  const selection = !answerGone && !composer.fromHistory ? (composer.selection ?? null) : null;
  const selectedOn = selectionOn(composer);
  // 1.181.0 (item 10): what goes (the edit, else the selection with its
  // switch on, else the answer as read) and whether the member changed it.
  const edited = composer.edited !== undefined;
  const passed = passedAnswer(composer);
  const passedChars = edited || selectedOn ? [...passed].length : composer.chars;
  const marked = edited || composer.marks?.edited === true;
  const countWords = `${selectedOn || composer.marks?.selected ? selectedCharsWords(passedChars) : charsWords(passedChars)}${marked ? ` · ${COMPARE_EDITED}` : ""}`;
  const editing = composer.expanded && (composer.editing === true || edited);
  // Review 2 (S2-1): the cut words follow what goes. The member's own text
  // (an edit or a selection) is cut at the cap whatever its frame, or when
  // the backend said so (the preview, or a press it stopped); the answer as
  // read keeps its own flag.
  const ownText = edited || selectedOn;
  const cutShown = ownText
    ? passedChars >= COMPARE_RELAY_CAP || composer.preview?.answerCut === true || composer.cutKnown === true
    : composer.cut;
  // Review 2 (S3-1): nothing left to pass once cleaned: both buttons stay off.
  const blank = blankPass(passed);
  const editRef = useRef<HTMLTextAreaElement | null>(null);
  const editingNow = composer.editing === true;
  useEffect(() => {
    if (editingNow) editRef.current?.focus();
  }, [editingNow]);
  // 1.179.0 "Include my question": null when the switch isn't offered (a
  // pass from the history that went without one). 1.181.0: never with a
  // selection (its turn isn't known): off, with its reason.
  const question = composer.question ?? null;
  const questionOn = composer.includeQuestion === true && question?.state === "ok" && !selectedOn;
  const questionText = question?.state === "ok" ? question.text : null;
  // The preview comes from the backend, from the parts a press sends: asked
  // again (debounced) when they change, only with the switch on.
  useEffect(() => {
    refreshPreview(workspaceId);
  }, [workspaceId, passed, composer.ask, composer.note, composer.includeQuestion, questionText]);
  const preview = questionOn ? (composer.preview ?? null) : null;
  // The question as it goes when the backend has said, else as it was read.
  const questionChars = preview?.question !== undefined ? [...preview.question].length : questionText !== null ? [...questionText].length : 0;
  const onKeyDown = (e: React.KeyboardEvent) => {
    // A key that ends an input method's composition is the IME's, not ours.
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeComposer(workspaceId);
      return;
    }
    if (e.key === "Enter" && mod(e.nativeEvent)) {
      e.preventDefault();
      // A held key repeats: only the press sends, and the keyboard goes back
      // to the tile after the key is released (the repeat never reaches it).
      if (e.repeat) return;
      void deliver(workspaceId, "send", true);
    }
  };

  return (
    <div
      className="ux-relay ux-relay--open"
      role="region"
      aria-label={label}
      data-compare-ws={workspaceId}
      data-compare-place={place}
      hidden={hidden || undefined}
      onKeyDown={onKeyDown}
    >
      <div className="ux-relay-line">
        {lead}
        <RelayWho vendor={composer.from}>
          <b>{composerTitleWords(composer.from, composer.to, composer.answerKind)}</b>
        </RelayWho>
        {!answerGone && (
          <>
            <span className="ux-relay-muted">{countWords}</span>
            <CBtn
              size="sm"
              tone="quiet"
              disabled={composer.busy}
              onClick={() => store.patchComposer(workspaceId, composer.expanded ? { expanded: false, editing: false } : { expanded: true })}
            >
              {composer.expanded ? COMPARE_HIDE : COMPARE_SHOW}
            </CBtn>
            {edited ? (
              <CBtn size="sm" tone="quiet" disabled={composer.busy || choosing} onClick={() => undoEdit(workspaceId)}>
                {COMPARE_UNDO_EDIT}
              </CBtn>
            ) : (
              !editing && (
                <CBtn size="sm" tone="quiet" disabled={composer.busy || choosing} onClick={() => startEdit(workspaceId)}>
                  {COMPARE_EDIT}
                </CBtn>
              )
            )}
            {cutShown && <span className="ux-relay-muted">{COMPARE_CUT_WORDS}</span>}
          </>
        )}
        <span className="ux-relay-spacer" />
        <CBtn size="sm" tone="quiet" onClick={() => closeComposer(workspaceId)}>
          {COMPARE_CANCEL}
          <kbd>esc</kbd>
        </CBtn>
      </div>
      {choosing && (
        <div className="ux-relay-line">
          <span>{answeredAgainEditedWords(composer.from)}</span>
          <CBtn size="sm" tone="strong" disabled={composer.busy} onClick={() => keepEdit(workspaceId)}>
            {COMPARE_KEEP_EDIT}
          </CBtn>
          <CBtn size="sm" disabled={composer.busy} onClick={() => showNewAnswer(workspaceId)}>
            {COMPARE_SHOW_NEW}
          </CBtn>
        </div>
      )}
      {composer.expanded && !answerGone && !choosing && editing && (
        // 1.181.0 (item 10): the text that goes, as a field like the note.
        // Memory only; a press prepares it like any answer.
        <textarea
          {...noCorrection}
          ref={editRef}
          className="ux-chat-input ux-relay-edit"
          aria-label={COMPARE_EDIT}
          rows={8}
          disabled={composer.busy}
          value={composer.edited ?? editBase(composer)}
          onChange={(e) => editAnswer(workspaceId, e.target.value)}
          onKeyDown={(e) => {
            // Review 2 (S3-4): Esc in the field with changes in it closes the
            // field, not the composer: the edit stays ("edited", Undo my
            // changes) and the note has the keyboard; Esc there closes it.
            if (e.key !== "Escape" || e.nativeEvent.isComposing || !edited) return;
            e.preventDefault();
            e.stopPropagation();
            store.patchComposer(workspaceId, { expanded: false, editing: false });
            noteRef.current?.focus();
          }}
        />
      )}
      {composer.expanded && !answerGone && !choosing && !editing && (
        <div className="ux-relay-answer">
          {/* The question exactly as the backend prepared it, plain text. */}
          {preview?.question !== undefined && (
            <>
              <p className="ux-relay-muted">{questionLabelWords(composer.from)}</p>
              <p>{preview.question}</p>
            </>
          )}
          <MarkdownText text={passed} />
        </div>
      )}
      {selection !== null && (
        <div className="ux-relay-line">
          <span className="ux-relay-reason">
            <Toggle
              checked={selectedOn}
              disabled={composer.busy || choosing || edited}
              label={onlySelectionWords(composer.from)}
              onChange={(next) => setOnlySelection(workspaceId, next)}
            />
            <span>{onlySelectionWords(composer.from)}</span>
          </span>
        </div>
      )}
      <div className="ux-relay-line">
        <span className="ux-relay-muted">{askHeading(composer.to)}</span>
        <span className="ux-relay-chips" role="radiogroup" aria-label={askHeading(composer.to)}>
          {COMPARE_ASKS.map((a, i) => (
            <CBtn
              key={a}
              size="sm"
              role="radio"
              aria-checked={composer.ask === a}
              tabIndex={composer.ask === a ? 0 : -1}
              active={composer.ask === a}
              disabled={composer.busy}
              onClick={() => store.patchComposer(workspaceId, { ask: a })}
              onKeyDown={(e) => {
                const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
                if (!step) return;
                e.preventDefault();
                const next = COMPARE_ASKS[(i + step + COMPARE_ASKS.length) % COMPARE_ASKS.length];
                store.patchComposer(workspaceId, { ask: next });
                (e.currentTarget.parentElement?.querySelector(`[data-ask="${next}"]`) as HTMLElement | null)?.focus();
              }}
              data-ask={a}
            >
              {COMPARE_ASK_LABEL[a]}
            </CBtn>
          ))}
        </span>
      </div>
      {question && !answerGone && (
        <div className="ux-relay-line">
          <span className="ux-relay-reason" title={includeQuestionHint(composer.from)}>
            <Toggle
              checked={questionOn}
              disabled={composer.busy || question.state !== "ok" || selectedOn}
              label={COMPARE_INCLUDE_QUESTION}
              onChange={(next) => store.patchComposer(workspaceId, { includeQuestion: next })}
            />
            <span className={selectedOn ? "ux-relay-muted" : undefined}>{COMPARE_INCLUDE_QUESTION}</span>
          </span>
          {selectedOn ? (
            <span className="ux-relay-muted">{COMPARE_NO_QUESTION_WITH_SELECTION}</span>
          ) : questionOn ? (
            <>
              <span className="ux-relay-muted">{charsWords(questionChars)}</span>
              {preview?.questionLeftOut ? (
                <span className="ux-relay-muted">{COMPARE_QUESTION_LEFT_OUT}</span>
              ) : (
                preview?.questionCut && <span className="ux-relay-muted">{COMPARE_QUESTION_CUT}</span>
              )}
            </>
          ) : (
            question.state !== "ok" && <span className="ux-relay-muted">{questionReasonWords(composer.from, question)}</span>
          )}
        </div>
      )}
      <div className="ux-relay-line ux-relay-line--note">
        <textarea
          {...noCorrection}
          ref={noteRef}
          className="ux-chat-input ux-relay-note"
          aria-label={COMPARE_NOTE_PLACEHOLDER}
          placeholder={COMPARE_NOTE_PLACEHOLDER}
          maxLength={COMPARE_NOTE_MAX}
          rows={2}
          disabled={composer.busy}
          value={composer.note}
          onChange={(e) => store.patchComposer(workspaceId, { note: e.target.value })}
        />
        <div className="ux-relay-buttons">
          <CBtn
            tone="accent"
            disabled={composer.busy || choosing || blank || sendReason !== null}
            reason={choosing || blank ? null : sendReason}
            onClick={() => void deliver(workspaceId, "send")}
          >
            {sendWords(composer.to)}
            <kbd>{formatKeys("⌘↩")}</kbd>
          </CBtn>
          <CBtn
            disabled={composer.busy || choosing || blank || putReason !== null}
            reason={choosing || blank ? null : putReason}
            onClick={() => void deliver(workspaceId, "put")}
          >
            {COMPARE_PUT_IN_BOX}
          </CBtn>
        </div>
      </div>
      {/* F2 / review H1, L1: one line, always there, so the bar's height —
          and the tiles' rows — never change as a reason comes and goes. A
          refusal after a press is announced (alert); a standing reason is the
          disabled button's own description (`CBtn reason`), shown here and
          not read a second time. */}
      <p className="ux-relay-error ux-relay-reason-slot">
        {composer.error ? (
          <span role="alert">{composer.error}</span>
        ) : (
          shownReason && <span aria-hidden="true">{shownReason}</span>
        )}
      </p>
    </div>
  );
}
