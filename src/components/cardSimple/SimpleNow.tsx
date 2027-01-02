import { forwardRef, useLayoutEffect, useRef, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import { useSteady } from "../../hooks/useSteady";
import { machineWords } from "../../lib/platform";
import { nowAnnouncement } from "../../lib/cardLifecycle";
import { moreLine, MORE_SHOW_LABEL } from "../../lib/cardErrorNow";
import { PLAN_FIRST_MENU_LABEL } from "../../lib/briefSetup";
import { ASK_BUILDER_FIX_CHECKS_LABEL } from "../../lib/checksFix";
import { addsTo, ASK_TO_FIX, pathOnTop } from "../../lib/cardSimple";
import type { TourAnchor } from "../../lib/tutorial/manifest";
import { CardStateHeader, type SecondaryAction } from "../CardStateHeader";
import { DeliveryPathLine } from "../DeliveryPathLine";
import { Details, Icon, MoreMenu, type MenuItem } from "../ux";
import { StateMark, wallSentence, wallStateLine, WallButton, type WallTileProps } from "../wall";

type Props = ComponentProps<typeof CardStateHeader> & {
  /** What its tile says; null: today's page. */
  tile: WallTileProps | null;
  /** Said beside What changed, so not in the menu too. */
  beside?: string | null;
  /** Comes before all its own presses: what has to be done first. */
  first?: SecondaryAction | null;
  /** The second press leads and the first one goes under the arrow. */
  swap?: boolean;
  /** The sentence asks something else, answered above: no black button. */
  asked?: boolean;
  /** Its one press now is a Stop: grey, and not the keyboard's. */
  stops?: boolean;
  /** What failed in its checks, as its tile says it. */
  failed?: string;
  /** Its note is a question the press waits for: said beside an error too. */
  noteAsks?: boolean;
  /** Plyloft is at it: its press would only say so again. */
  busy?: boolean;
  /** Under the sentence, whole: what this computer has that GitHub doesn't. */
  local?: ReactNode;
  /** Under the button: what pressing it updates. */
  under?: ReactNode;
};

const item = (a: SecondaryAction): MenuItem => ({ label: a.label, title: a.title, hint: a.title, disabled: a.disabled, onSelect: a.onAction, ...(a.badge ? { badge: a.badge } : {}) });

/** The top of the card's page: the sentence of its tile, one line on why, and
 *  one button, with its other ways under the arrow. What the presses do, and
 *  when they may, is `CardStateHeader`'s: the same props. */
export const SimpleNow = forwardRef<HTMLParagraphElement, Props>(function SimpleNow({ tile, first = null, beside, swap = false, asked = false, stops = false, busy = false, noteAsks = false, failed, local, under, ...live }, ref) {
  // Saving the brief can shorten it, with the mouse already on a button below.
  const now = { ...live, helper: useSteady(live.helper) };
  // The press that goes away as its work starts leaves the keyboard on the sentence.
  const at = useRef<HTMLElement>(null);
  const held = useRef(false);
  const gone = busy && !now.error;
  useLayoutEffect(() => {
    if (gone && held.current) at.current?.querySelector<HTMLElement>(".wall-card-say")?.focus();
    if (gone) held.current = false;
  }, [gone]);
  if (!tile) return <CardStateHeader ref={ref} {...now} />;
  const { error, secondary, disabled = false } = now;
  const lead = error?.primary ?? null;
  const led = error ? null : first ?? (swap && secondary ? secondary : null);
  const say = error ? error.title : (wallSentence(tile) ?? wallStateLine(tile));
  const words = lead?.label ?? (led?.label === ASK_BUILDER_FIX_CHECKS_LABEL ? ASK_TO_FIX : led?.label) ?? now.actionLabel;
  const stop = !error && secondary?.stops ? secondary : null;
  const off = lead ? error!.busy === true : led ? led.disabled === true : disabled;
  // Black only where a decision is the person's.
  const asks = Boolean(lead || led) || (now.tone === "accent" && !off && !asked && !stops);
  const press = (e: MouseEvent<HTMLButtonElement>) => (lead ? error!.onAction(lead.id) : led ? led.onAction() : now.onAction(e));
  const own: MenuItem = { label: now.actionLabel, title: now.actionTitle, disabled, onSelect: () => now.onAction({} as MouseEvent<HTMLButtonElement>) };
  const idle = busy && !error && !led;
  const all: MenuItem[] = error
    ? [...(lead ? [] : (now.variants ?? [])), { label: "Dismiss", onSelect: () => error.onAction("dismiss") }]
    : [
        ...(led ? [own] : []),
        ...(now.variants ?? []),
        ...(secondary && led !== secondary && !stop && secondary.label !== beside ? [item(secondary)] : []),
        ...(now.tryIt ? [item(now.tryIt)] : []),
        ...(!secondary && now.planFirst ? [{ heading: PLAN_FIRST_MENU_LABEL }, ...now.planFirst.items] : []),
      ];
  // Beside no press, only what can be pressed now.
  const others = idle ? all.filter((o) => o !== "divider" && !("heading" in o) && !o.disabled) : all;
  const why = error ? error.line : (
    <>
      {typeof now.helper === "string" ? machineWords(addsTo(say, now.helper)) : now.helper}
      {disabled && now.disabledReason ? ` ${machineWords(now.disabledReason)}` : null}
    </>
  );
  // Where its pull request is, when the tile only says that one is open.
  const onGitHub = !error && now.rule === "pr-open" && !say.includes(now.label) ? machineWords(now.label) : null;
  const stopping = stop && <WallButton look="quiet" title={stop.title} disabled={stop.disabled} data-ply-secondary-action="" onClick={stop.onAction}>{stop.label}</WallButton>;
  const details = error ? error.details : now.details;
  return (
    <section ref={at} className="ux-card-now wall-card-now" aria-label="Now" data-ply-state-headline={now.state} data-ply-rule={now.rule} data-ply-card-background-focus="" tabIndex={-1}>
      <p ref={ref} className="wall-card-say" tabIndex={-1} dir="auto">
        <StateMark state={error ? "needs-you" : tile.state} />
        <span>{machineWords(say)}</span>
      </p>
      <div className="wall-card-why">{why}{!error && failed && <p dir="auto">{failed}</p>}{onGitHub && <p>{onGitHub}</p>}{local}</div>
      {now.path && !error && pathOnTop(now.path) && <div className="wall-card-path"><DeliveryPathLine path={now.path} onSignIn={now.onSignIn} /></div>}
      <div className="wall-card-acts" data-idle={idle || undefined}>
        {!idle && <WallButton
          look={asks ? "main" : "plain"}
          disabled={off}
          title={machineWords(lead?.title ?? led?.title ?? now.actionTitle ?? "") || undefined}
          data-ply-primary-action-id={stops && !lead ? undefined : (lead?.id ?? now.actionId)}
          data-ply-primary-action-tone={asks ? "accent" : now.tone}
          data-ply-tour={"card-primary" satisfies TourAnchor}
          onFocus={() => { held.current = true; }}
          onBlur={() => { held.current = false; }}
          onClick={press}
        >
          {machineWords(words)}
        </WallButton>}
        {idle && stopping}
        {others.length > 0 && (
          <MoreMenu
            items={others}
            label={idle ? "Other ways" : `Other ways: ${words}`}
            tour={!error && !secondary && now.planFirst?.items.length ? now.planFirst.tour : undefined}
            trigger={({ ref: opens, props, label }) => (
              <WallButton look={asks ? "main" : idle ? "quiet" : "plain"} ref={opens} aria-label={label} {...props}>
                <Icon name={idle ? "more" : "expand"} size="sm" />
              </WallButton>
            )}
          />
        )}
        {!error && now.press}
        {!idle && stopping}
      </div>
      {under && <div className="wall-card-under">{under}</div>}
      {details && <div className="ux-error-details wall-card-details" data-ply-now-details=""><Details>{details}</Details></div>}
      {now.more && (
        <p className="wall-card-line" data-ply-now-more="">
          {moreLine(now.more.count)} <WallButton look="quiet" onClick={now.more.onShow}>{MORE_SHOW_LABEL}</WallButton>
        </p>
      )}
      {!error && now.chip}
      {(!error || noteAsks) && (typeof now.note === "string" ? <p className="wall-card-line" data-ply-no-remote="now">{machineWords(now.note)}</p> : now.note && <div className="wall-card-note">{now.note}</div>)}
      <span className="wall-unseen" aria-live="polite" aria-atomic="true">
        {machineWords(!error && !led && !off && now.rule === "claimed" ? `${say.replace(/\.$/, "")}. ${words} asks before you claim it too.` : idle ? say : nowAnnouncement(say, words, off))}
      </span>
    </section>
  );
});
