import { useId, useRef, type ButtonHTMLAttributes, type ReactNode, type Ref } from "react";
import { Icon, type IconName } from "../ux/Icon";

/**
 * v1.78.0 — UX revamp Part 2 · P2-0: the enforceable component layer (§A).
 * One button (CBtn / CIcon), one chip (PChip). Thin wrappers over the
 * `.cbtn` / `.cicon` / `.cchip` classes in App.css so plain-CSS call sites
 * and React call sites share one source of truth.
 *
 * Rules (docs/ux-revamp/PART2.md §A):
 * - New and rebuilt surfaces use these — never a fresh ad-hoc button/chip.
 * - Tones reuse the sacred --signal-* vocabulary; never invent chip colors.
 * - Sizes: sm 22px · md 26px (md clears the 24px hit-min).
 */

type BtnTone = "ghost" | "strong" | "accent" | "danger" | "quiet";

/** The reason's widest, as `.cbtn-reason::after` draws it (App.css). */
const REASON_MAX_W = 260;
/** Room kept between the reason and the window's edge. */
const REASON_EDGE = 8;
/** Room under the button below which the reason opens above it instead. */
const REASON_ROOM_BELOW = 120;
/** Between the button and its reason. */
const REASON_GAP = 4;

/**
 * 1.181.0 (Compare item 2): where a disabled button's reason opens, measured
 * from the button's place in the window when it is shown (hover of the
 * wrapper, focus of the marker), so it stays inside the window: it opens
 * under the button, or above it with too little room below; from the
 * button's left edge, or from its right edge when the button sits in the
 * window's right half; never wider than the room on that side. In the
 * composer's column of buttons (`.ux-relay-buttons`) it opens to the
 * button's left, as before, growing up near the window's bottom. Written as
 * CSS variables and two attributes on the wrapper that `.cbtn-reason::after`
 * reads (App.css); only position, never a new look.
 */
export function placeReason(wrap: HTMLElement): void {
  const r = wrap.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const px = (n: number) => `${Math.round(n)}px`;
  const up = vh - r.bottom < REASON_ROOM_BELOW && r.top > vh - r.bottom;
  if (up) wrap.setAttribute("data-reason-up", "");
  else wrap.removeAttribute("data-reason-up");
  if (wrap.closest(".ux-relay-buttons")) {
    // To the button's left, its top (or bottom, near the window's bottom) at the button's.
    wrap.style.setProperty("--reason-top", up ? "auto" : "0px");
    wrap.style.setProperty("--reason-bottom", up ? "0px" : "auto");
    wrap.style.setProperty("--reason-left", "auto");
    wrap.style.setProperty("--reason-right", px(r.width + REASON_GAP));
    wrap.style.setProperty("--reason-max-w", px(Math.max(0, Math.min(REASON_MAX_W, r.left - REASON_GAP - REASON_EDGE))));
  } else {
    wrap.style.setProperty("--reason-top", up ? "auto" : px(r.height + REASON_GAP));
    wrap.style.setProperty("--reason-bottom", up ? px(r.height + REASON_GAP) : "auto");
    if ((r.left + r.right) / 2 > vw / 2) {
      // Its right edge at the button's, pulled in when the button leaves the window.
      const edge = Math.min(r.right, vw - REASON_EDGE);
      wrap.style.setProperty("--reason-left", "auto");
      wrap.style.setProperty("--reason-right", px(r.right - edge));
      wrap.style.setProperty("--reason-max-w", px(Math.max(0, Math.min(REASON_MAX_W, edge - REASON_EDGE))));
    } else {
      const edge = Math.max(r.left, REASON_EDGE);
      wrap.style.setProperty("--reason-left", px(edge - r.left));
      wrap.style.setProperty("--reason-right", "auto");
      wrap.style.setProperty("--reason-max-w", px(Math.max(0, Math.min(REASON_MAX_W, vw - REASON_EDGE - edge))));
    }
  }
  wrap.setAttribute("data-reason-placed", "");
}

export function CBtn({
  tone = "ghost",
  size = "md",
  active = false,
  glyph,
  className,
  children,
  reason,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: BtnTone;
  size?: "sm" | "md";
  active?: boolean;
  glyph?: string;
  ref?: Ref<HTMLButtonElement>;
  /** Why it can't be pressed, shown while it is disabled (1.176.2). `null`: nothing to say now; left out: the button has no such line (a `title` stays a plain title). */
  reason?: string | null;
}) {
  const showing = reason !== undefined && reason !== null && reason.trim() !== "" && rest.disabled === true;
  const cls = [
    "cbtn",
    tone !== "ghost" ? `cbtn--${tone}` : "",
    size === "sm" ? "cbtn--sm" : "",
    active ? "is-active" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");
  const reasonId = useId();
  const wrapRef = useRef<HTMLSpanElement>(null);
  const place = () => {
    if (wrapRef.current) placeReason(wrapRef.current);
  };
  const button = (
    <button
      type="button"
      className={cls}
      {...rest}
      aria-describedby={showing ? [rest["aria-describedby"], reasonId].filter(Boolean).join(" ") : rest["aria-describedby"]}
    >
      {glyph && (
        <span className="cbtn-glyph" aria-hidden>
          {glyph}
        </span>
      )}
      {children}
    </button>
  );
  if (reason === undefined) return button;
  // 1.176.2 (E1): a button that says why it can't be pressed (`reason`; null:
  // nothing to say now). One structure whether it is enabled or not, so it
  // never remounts on a busy toggle: a wrapper (not disabled, so it tracks the
  // hover a disabled button may not), the button, and the reason's marker. The
  // marker is a Tab stop and the button's description only while the button
  // is disabled and there is a reason; the reason is drawn under the button on
  // hover of the wrapper and on focus of the marker.
  return (
    <span className="cbtn-wrap" ref={wrapRef} onMouseEnter={place}>
      {button}
      <span
        id={reasonId}
        className="cbtn-reason"
        role={showing ? "note" : undefined}
        aria-label={showing ? reason : undefined}
        aria-hidden={showing ? undefined : true}
        data-reason={showing ? reason : undefined}
        tabIndex={showing ? 0 : -1}
        onFocus={place}
      />
    </span>
  );
}

/** GH #274: an icon button draws a Lucide icon from the one map, never a
 *  text glyph. */
export function CIcon({
  icon,
  tone = "ghost",
  active = false,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: IconName;
  /** 1.174.0 (A7, P32): no accent tone — an icon button is never tinted. */
  tone?: "ghost" | "quiet";
  active?: boolean;
  ref?: Ref<HTMLButtonElement>;
}) {
  const cls = [
    "cicon",
    tone !== "ghost" ? `cicon--${tone}` : "",
    active ? "is-active" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <button type="button" className={cls} {...rest}>
      <Icon name={icon} size="sm" />
    </button>
  );
}

type ChipTone = "neutral" | "accent" | "ok" | "warn" | "outline";

export function PChip({
  tone = "neutral",
  glyph,
  children,
}: {
  tone?: ChipTone;
  glyph?: string;
  children: ReactNode;
}) {
  const cls = ["cchip", tone !== "neutral" ? `cchip--${tone}` : ""]
    .filter(Boolean)
    .join(" ");
  return (
    <span className={cls}>
      {glyph && (
        <span className="cchip-glyph" aria-hidden>
          {glyph}
        </span>
      )}
      {children}
    </span>
  );
}
