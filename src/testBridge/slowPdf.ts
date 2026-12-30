/** A sound PDF that takes long to read: 2,000 pages of one drawing with many
 *  strokes, and no text. */
export function slowPdf(pages = 2000, strokes = 60_000): Uint8Array<ArrayBuffer> {
  const drawing = "0 0 m 9 9 l S\n".repeat(strokes);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${i + 4} 0 R`).join(" ")}] >>`,
    `<< /Length ${drawing.length} >>\nstream\n${drawing}endstream`,
    ...Array.from({ length: pages }, () => "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 99 99] /Resources << >> /Contents 3 0 R >>"),
  ];
  let text = "%PDF-1.4\n";
  const at = objects.map((body, i) => {
    const from = text.length;
    text += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return from;
  });
  const xref = text.length;
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}`;
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;
}
