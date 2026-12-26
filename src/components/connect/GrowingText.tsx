import { useLayoutEffect, useRef, type TextareaHTMLAttributes } from "react";

/**
 * A field as tall as its text at any width: what a person is asked to read
 * never waits below a fold of the field. The surface around it scrolls.
 */
export function GrowingText({ value, onChange, ...rest }: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "onChange" | "value" | "className" | "rows"> & {
  value: string;
  onChange: (next: string) => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const fit = useRef(() => {
    const el = field.current;
    if (!el) return;
    // Measuring makes it short for a moment. The page stays where it was.
    const page = el.closest(".ux-sheet-body, .ux-page");
    const at = page?.scrollTop ?? 0;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
    if (page) page.scrollTop = at;
  }).current;
  useLayoutEffect(fit, [fit, value]);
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
    <textarea ref={field} rows={1} className="ux-card-textarea ux-connect-proposal-text" value={value}
      onChange={(e) => onChange(e.target.value)} {...rest} />
  );
}
