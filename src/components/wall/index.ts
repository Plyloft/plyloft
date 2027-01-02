// The Wall's basic pieces (card 1.5). They only draw: what a chat is doing,
// and what its sentence says, is decided by whoever renders them.
// The look and its rules: ./wall.css. Every state on one page, in dev:
// src/wallSample/index.html.
import "./wall.css";

export { WallSurface } from "./WallSurface";
export { WallEmpty } from "./WallEmpty";
export { StateMark } from "./StateMark";
export { WallButton, WallSpot, type WallButtonProps } from "./WallButton";
export { WallChoice } from "./WallChoice";
export { WallAside, WallGrid, WallTile, type WallTileProps } from "./WallTile";
export { WallTabs, type WallTabItem } from "./WallTabs";
export { WallRow, WallPart, WallRows, type WallRowProps } from "./WallRow";
export { WallPlace, WallGroup, type WallPlaceProps } from "./WallPlace";
export { WallLines, WallReceives } from "./WallReceives";
export { WallSheet } from "./WallSheet";
export { wallSentence, wallStateLine, wallStateWords, type WallState, type WallStateInput, type WallTime } from "./wallState";
export { WallFold } from "./WallFold";
export { WallCrumbs } from "./WallCrumbs";
export { WallResults } from "./WallResults";
