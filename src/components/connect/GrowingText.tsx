import { useLayoutEffect, useRef, type RefObject, type TextareaHTMLAttributes } from "react";
import { noCorrection } from "../../lib/noCorrection";

/**
 * A field as tall as its text at any width: what a person is asked to read
 * never waits below a fold of the field. The surface around it scrolls.
 */
export function GrowingText({ value, onChange, field: given, textSize, ...rest }: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "onChange" | "value" | "rows"> & {
  value: string;
  onChange: (next: string) => void;
  field?: RefObject<HTMLTextAreaElement | null>;
  /** Where the person can change it: another size is another height. */
  textSize?: number;
}) {
  const own = useRef<HTMLTextAreaElement>(null);
  const field = given ?? own;
  const fit = useRef(() => {
    const el = field.current;
    if (!el) return;
    // Measuring makes it short for a moment. The page stays where it was.
    const page = el.closest(".ux-sheet-body, .ux-page, .wall-orchestrator-says, .wall-map");
    const at = page?.scrollTop ?? 0;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
    if (page) page.scrollTop = at;
  }).current;
  useLayoutEffect(fit, [fit, value, textSize]);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    let width = el.clientWidth;
    const watch = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [fit]);
  return (
    <textarea {...noCorrection} ref={field} rows={1} className="ux-card-textarea ux-connect-proposal-text" value={value}
      onChange={(e) => onChange(e.target.value)} {...rest} />
  );
}
