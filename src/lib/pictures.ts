// A picture of a chat's message, read from where it is. Never kept: its bytes
// go with what shows it.
import { invoke } from "@tauri-apps/api/core";

const TYPE: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
/** Twice what the chat shows, for a sharp screen. */
const SMALL = { width: 800, height: 280 };

async function drawn(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

/** An address to show it by, to be given back (`URL.revokeObjectURL`).
 *  `small`: a small one, so a long chat holds no full pictures. "gone": it
 *  isn't there any more; "unread": anything else. */
export async function pictureUrl(path: string, small: boolean): Promise<string> {
  const bytes = await invoke<ArrayBuffer>("wall_chat_picture", { path });
  const type = TYPE[path.split(".").pop()?.toLowerCase() ?? ""];
  const whole = URL.createObjectURL(new Blob([bytes], { type }));
  try {
    const img = await drawn(whole);
    const by = Math.min(1, SMALL.width / img.naturalWidth, SMALL.height / img.naturalHeight);
    if (!small || by === 1) return whole;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * by));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * by));
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const less = await new Promise<Blob | null>((done) => canvas.toBlob(done));
    if (!less) return whole;
    URL.revokeObjectURL(whole);
    return URL.createObjectURL(less);
  } catch {
    URL.revokeObjectURL(whole);
    throw "unread";
  }
}
