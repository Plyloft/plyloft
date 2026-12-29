// The pretend CLI as one program for Windows, where Connect gives its tools
// only to the very program it checked when that one started the tool server
// itself: neither a .cmd nor pretend-tile.c would do. windows-tiles.sh puts
// this file and Node into one .exe; it is claude or codex by its own name.
import { basename } from "node:path";
import { main } from "./pretend-cli.mjs";

main(basename(process.execPath).replace(/\.exe$/i, "").toLowerCase(), process.argv.slice(2));
