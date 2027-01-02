// Dev only, see index.html. App.css is loaded as in the app, so what its
// rules do to the pieces shows here too.
import { createRoot } from "react-dom/client";
import "../App.css";
import "../components/shell.css";
import { seedSidebar, SidebarSample } from "./SidebarSample";
import { NoChatSample, seedNoChat } from "./NoChatSample";
import { WallCases } from "./WallCases";
import { WallSample } from "./WallSample";
import { askOnTiles, mockWindow, WallPageSample, WallWindowSample } from "./WallPageSample";
import { TeamPageSample } from "./TeamPageSample";
import { CardPageSample, mockCard } from "./CardPageSample";
import { TeamMapSample } from "./TeamMapSample";
import { mockNewTeam, NewTeamSample, PROPOSED } from "./NewTeamSample";
import { HelpSheets } from "../components/tutorial/HelpSheets";
import { useHelp } from "../store/helpStore";
import { WallSentences } from "./WallSentences";

const query = new URLSearchParams(location.search);
const asked = query.get("theme");
document.documentElement.dataset.theme =
  asked ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

if (query.has("ask")) askOnTiles();
if (query.has("news")) useHelp.setState({ wallNews: true });
if (query.get("screen") === "card") mockCard(query.get("card") ?? "ready", query.has("many"));
if (query.get("screen") === "sidebar") seedSidebar(Number(query.get("projects") ?? 1), !query.has("off"), query.has("rename"), query.has("twins"));
if (query.get("screen") === "window" || query.get("screen") === "nochat") mockWindow(query.has("slow"));
if (query.get("screen") === "nochat") seedNoChat(Number(query.get("projects") ?? 1), query.get("page") === "wall", query.has("few"));
if (query.get("screen") === "newteam") mockNewTeam(query.get("now") ?? "");

createRoot(document.getElementById("root")!).render(
  <>
  {query.get("screen") === "cases" ? (
    <WallCases />
  ) : query.get("screen") === "sentences" ? (
    <WallSentences />
  ) : query.get("screen") === "card" ? (
    <CardPageSample />
  ) : query.get("screen") === "sidebar" ? (
    <SidebarSample twins={query.has("twins")} />
  ) : query.get("screen") === "nochat" ? (
    <NoChatSample lists={query.get("design") === "lists"} notice={query.has("notice") || query.has("notices")} notices={query.has("notices")} />
  ) : query.get("screen") === "team" ? (
    <TeamPageSample now={query.get("now") ?? "waits"} details={query.has("details")} />
  ) : query.get("screen") === "beside" ? (
    <TeamMapSample beside now={query.get("now") ?? "asks"} />
  ) : query.get("screen") === "map" ? (
    <div className="center-mode-host center-mode-wall" style={{ height: "100vh" }}><TeamMapSample now={query.get("now") ?? "asks"} /></div>
  ) : query.get("screen") === "newteam" ? (
    <div className="center-mode-host center-mode-wall" style={{ height: "100vh" }}><NewTeamSample proposed={query.get("now") === "proposed" ? PROPOSED : undefined} /></div>
  ) : query.get("screen") === "window" ? (
    <WallWindowSample count={Number(query.get("tiles") ?? 8)} />
  ) : query.get("screen") === "page" ? (
    <WallPageSample count={Number(query.get("tiles") ?? 6)} restarted={query.has("restarted")} resuming={query.has("resuming")} need={query.get("need")} synced={query.has("synced")} rows={query.get("rows")} />
  ) : (
    <WallSample screen={query.get("screen") === "chat" ? "chat" : "wall"} sheet={query.has("sheet")} />
  )}
  {query.has("news") && <HelpSheets />}
  </>,
);
