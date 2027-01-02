import { createContext, useContext, type ButtonHTMLAttributes, type Ref } from "react";

/** The id of the name of the tile a button stands in: "Answer" is on several
 *  tiles, so a screen reader hears whose it is after it. */
export const WallTileNameId = createContext<string | undefined>(undefined);

export interface WallButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className"> {
  /** `main` is the filled one: at most one on a screen. */
  look?: "main" | "plain" | "quiet";
  ref?: Ref<HTMLButtonElement>;
}

const LOOKS = {
  main: "wall-act wall-act--main",
  plain: "wall-act",
  quiet: "wall-act wall-act--quiet",
} as const;

export function WallButton({ look = "plain", type = "button", ...rest }: WallButtonProps) {
  const tile = useContext(WallTileNameId);
  const about = [rest["aria-describedby"], tile].filter(Boolean).join(" ") || undefined;
  return <button {...rest} type={type} className={LOOKS[look]} aria-describedby={about} />;
}

const SPOTS = { name: "wall-map-open", word: "wall-map-word", plus: "wall-map-plus" } as const;

/** A place to press on the Map that is no button to look at: the name of a
 *  tile (`name`, the whole tile is pressed), the words on a line (`word`) or
 *  the + at the edge of a tile (`plus`). */
export function WallSpot({ look, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "type"> & { look: keyof typeof SPOTS }) {
  return <button {...rest} type="button" className={SPOTS[look]} />;
}
