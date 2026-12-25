import { useState, type Dispatch, type SetStateAction } from "react";

/** A text row's words: they follow the page's value unless the person has typed
 *  something else, so a read landing doesn't take the field from them.
 *
 *  Followed while rendering, never in an effect: an effect runs a moment after
 *  the page is drawn, and a key pressed in that moment was then overwritten
 *  with the value the page had been drawn with (1.187.0). Here the comparison
 *  is made with every key already applied. */
export function useFollowedText(committed: string): readonly [string, Dispatch<SetStateAction<string>>] {
  const [text, setText] = useState(committed);
  const [followed, setFollowed] = useState(committed);
  if (followed !== committed) {
    setFollowed(committed);
    if (text === followed) setText(committed);
  }
  return [text, setText] as const;
}
