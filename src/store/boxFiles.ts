// Files dropped on a box of the Wall, or pasted in it: each is read whole, and
// one that can't be is said.
import { pastedFileName } from "../lib/chatView";
import { openDroppedFile, saveDroppedFile, toastDropRefusals } from "../lib/droppedFile";
import type { BoxFile } from "../lib/wallBoxWords";

export async function takeFiles(ws: string, files: readonly File[], pasted: boolean, add: (file: BoxFile) => void): Promise<void> {
  const refused: { name: string; error: unknown }[] = [];
  for (const file of files) {
    const name = pasted ? pastedFileName(file, new Date()) : file.name;
    try {
      // One dropped from inside the project is that very file, not a copy.
      const path = pasted
        ? await saveDroppedFile(name === file.name ? file : new File([file], name, { type: file.type }))
        : (await openDroppedFile(ws, file)).path;
      add({ path, name });
    } catch (error) {
      refused.push({ name, error });
    }
  }
  if (refused.length) toastDropRefusals(refused, "chat", files.length - refused.length);
}
