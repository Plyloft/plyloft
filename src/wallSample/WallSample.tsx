import { useState, type CSSProperties, type ReactNode } from "react";
import {
  StateMark,
  WallButton,
  WallGrid,
  WallRow,
  WallRows,
  WallSurface,
  WallTabs,
  WallTile,
  wallSentence,
  wallStateLine,
  wallStateWords,
  type WallTileProps,
} from "../components/wall";
import { StopSheet } from "./StopSheet";

const MIN = 60_000;
const VIEWS = [
  { id: "wall", label: "Wall" },
  { id: "map", label: "Map" },
  { id: "state", label: "By state" },
] as const;
const CHAT = [
  { id: "chat", label: "Chat" },
  { id: "terminal", label: "Terminal" },
  { id: "changes", label: "Changes" },
] as const;
const none = () => {};

/** One project's chats, cards and team, those waiting for the person first. */
const TILES: (WallTileProps & { acts?: ReactNode })[] = [
  {
    name: "Sign-in page",
    state: "needs-you",
    ai: "Claude",
    account: "Work",
    say: "Should people stay signed in after they close the browser?",
    acts: <WallButton look="main">Answer</WallButton>,
  },
  {
    name: "Prices page",
    state: "needs-you",
    ai: "Team of 4",
    say: "2 of 3 parts done. One review still finds problems after 2 fixes.",
    acts: <WallButton>Read the review</WallButton>,
  },
  {
    name: "Export to PDF",
    state: "ready",
    ai: "Claude",
    account: "Personal",
    say: "Ready to ship. Checks passed, Codex approved it.",
    acts: <WallButton>Ship it</WallButton>,
  },
  { name: "Search in notes", state: "working", time: { forMs: 4 * MIN }, ai: "Codex" },
  { name: "Calendar dates", state: "working", time: { forMs: 12 * MIN }, ai: "Claude", account: "Work" },
  {
    name: "Welcome email",
    state: "quiet",
    stateWords: "Not checked yet",
    ai: "Codex",
    say: "Codex says it’s done.",
    acts: <WallButton>Check it</WallButton>,
  },
];

const line = "1px solid var(--wall-line)";
const cell: CSSProperties = { display: "flex", alignItems: "center", gap: 8, padding: "0 16px" };
const soft: CSSProperties = { color: "var(--wall-soft)" };

/** The pieces on the two screens they are for: a project's Wall, and a chat
 *  opened from it. The bars around them belong to later cards. */
export function WallSample({ screen = "wall", sheet = false }: { screen?: "wall" | "chat"; sheet?: boolean }) {
  const [open, setOpen] = useState(sheet);
  const [view, setView] = useState<(typeof VIEWS)[number]["id"]>("wall");
  const [chat, setChat] = useState<(typeof CHAT)[number]["id"]>("chat");
  return (
    <WallSurface style={{ height: "100vh", display: "flex", flexDirection: "column", overflow: "hidden" }}>
      <header style={{ display: "flex", minHeight: 48, borderBottom: line }}>
        <span style={{ ...cell, ...soft, borderRight: line }}>Projects</span>
        <strong style={{ ...cell, borderRight: line }}>Notes app</strong>
        <div style={cell}>
          <WallTabs label="View" tabs={VIEWS} value={view} onChange={setView} panelId="sample" />
        </div>
      </header>
      <main id="sample" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
        {screen === "wall" ? (
          <div style={{ borderBottom: line }}>
            <WallGrid label="Chats and cards">
              {TILES.map(({ acts, ...tile }) => (
                <WallTile key={tile.name} {...tile} onOpen={none} actions={acts} />
              ))}
            </WallGrid>
          </div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 300px", height: "100%" }}>
            <section aria-label="Search in notes" style={{ display: "flex", flexDirection: "column", background: "var(--wall-tile)", borderRight: line }}>
              <div style={{ ...cell, borderBottom: line }}>
                <strong>Search in notes</strong>
                <span style={{ ...soft, flex: 1 }}>Codex, in its own copy</span>
                <WallTabs label="Search in notes" tabs={CHAT} value={chat} onChange={setChat} size="small" />
              </div>
              <div style={{ flex: 1, display: "grid", alignContent: "start", gap: 16, padding: 24, fontSize: 16, lineHeight: "24px" }}>
                <p style={{ justifySelf: "end", margin: 0, maxWidth: "70%", padding: "8px 14px", borderRadius: 8, background: "var(--wall-hover)" }}>
                  Let people search inside their notes, not only in the titles.
                </p>
                <p style={{ margin: 0 }}>I’m adding the search to the list of notes. It will look in the title first, then in the text.</p>
                <p style={{ ...soft, margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
                  <StateMark state="working" />
                  Working · 4 min
                </p>
              </div>
              <div style={{ ...soft, margin: 16, padding: "12px 14px", border: line, borderRadius: 8 }}>Write, paste or drop a file</div>
            </section>
            <WallRows label="Other chats">
              {TILES.filter((t) => t.name !== "Search in notes").map((t) => (
                <WallRow
                  key={t.name}
                  label={t.name}
                  detail={wallSentence(t) ?? wallStateLine(t)}
                  mark={{ state: t.state, words: wallStateWords(t) }}
                  onPress={none}
                />
              ))}
            </WallRows>
          </div>
        )}
      </main>
      <footer style={{ display: "flex", minHeight: 48, borderTop: line }}>
        <span style={{ ...cell, borderRight: line }}>
          <StateMark state="needs-you" />
          <strong>2 need you</strong>
        </span>
        <span style={{ ...cell, ...soft, flex: 1 }}>What do you want to get done?</span>
        <span style={cell}>
          <WallButton>Start</WallButton>
        </span>
      </footer>
      {open && <StopSheet onClose={() => setOpen(false)} />}
    </WallSurface>
  );
}
