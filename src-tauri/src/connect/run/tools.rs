//! A Claude that a team's Start, Resume or Open again opens may use the few
//! Connect tools its part needs without asking: the start sheet says so
//! before the press. It holds for that one process, by its arguments: no
//! settings file is written, and Claude puts the person's own deny and ask
//! rules first. Never a chat the person opened, and never a command, a file
//! or a tool that opens chats, proposes cards or writes to others.
use super::*;

const TOOLS: [&str; 3] = ["mcp__ply_connect__peers", "mcp__ply_connect__receive", "mcp__ply_connect__report"];
const LEAD_TOOLS: [&str; 5] = [
    "mcp__ply_connect__peers",
    "mcp__ply_connect__receive",
    "mcp__ply_connect__report",
    "mcp__ply_connect__assign",
    "mcp__ply_connect__tasks",
];

impl Room {
    /// The part of the place this terminal is being opened for by a team that
    /// is on. The place names its terminal before it starts.
    fn opens_for(&self, pty: &str) -> Option<Part> {
        let run = self.run.as_ref().filter(|r| r.on)?;
        let place = run.slots.iter().find(|s| s.pty.as_deref() == Some(pty))?;
        (place.state == SlotState::Opening && place.provider == "Claude").then_some(place.part)
    }

    /// Only for a chat whose Connect tools were just added to `args`.
    pub(in crate::connect) fn allow_tools(&self, node: &Peer, args: &mut Vec<String>) {
        if !node.capable || node.provider != "Claude" {
            return;
        }
        let Some(part) = self.opens_for(&node.pty) else { return };
        // The flag takes every word up to the next flag: this one ends it.
        let Some(at) = args.iter().rposition(|a| a == "--mcp-config") else { return };
        let tools: &[&str] = if part == Part::Lead { &LEAD_TOOLS } else { &TOOLS };
        args.splice(at..at, std::iter::once("--allowedTools").chain(tools.iter().copied()).map(str::to_owned));
    }
}

#[cfg(test)]
mod checks {
    use super::super::checks::*;
    use super::*;

    const ARGS: [&str; 6] = ["--session-id", "s", "--disallowedTools", "mcp__ply_connect__report", "--mcp-config", "{\"mcpServers\":{}}"];
    fn args() -> Vec<String> {
        ARGS.map(str::to_owned).into()
    }
    /// The arguments of the chat at this place, its terminal in this state.
    fn at(r: &mut Room, part: Part, state: SlotState) -> Vec<String> {
        let chat = of(r, part);
        let mut node = r.peer(&chat).unwrap().clone();
        node.capable = true;
        let run = r.run.as_mut().unwrap();
        run.slots.iter_mut().find(|s| s.chat.as_ref() == Some(&chat)).unwrap().state = state;
        let mut all = args();
        r.allow_tools(&node, &mut all);
        all
    }
    fn claude(r: &mut Room, part: Part) {
        let chat = of(r, part);
        r.nodes.iter_mut().find(|p| p.id == chat).unwrap().provider = "Claude".into();
        r.run.as_mut().unwrap().slots.iter_mut().find(|s| s.chat.as_ref() == Some(&chat)).unwrap().provider = "Claude".into();
    }

    #[test]
    fn a_chat_a_team_opens_gets_its_part_s_tools_and_nothing_else() {
        let mut r = team(|c| c["reviewer"] = chosen("Codex"));
        for part in [Part::Lead, Part::Worker, Part::Reviewer] {
            claude(&mut r, part);
            let more: &[&str] = if part == Part::Lead { &["mcp__ply_connect__assign", "mcp__ply_connect__tasks"] } else { &[] };
            let mut want = vec!["--session-id", "s", "--disallowedTools", "mcp__ply_connect__report", "--allowedTools"];
            want.extend(["mcp__ply_connect__peers", "mcp__ply_connect__receive", "mcp__ply_connect__report"]);
            want.extend(more);
            want.extend(["--mcp-config", "{\"mcpServers\":{}}"]);
            // What the person denied stays as it was: Claude puts it first.
            assert_eq!(at(&mut r, part, SlotState::Opening), want, "{part:?}");
        }
    }

    #[test]
    fn a_chat_the_team_doesn_t_open_now_gets_none() {
        let mut r = team(|_| ());
        claude(&mut r, Part::Worker);
        for state in [SlotState::ToOpen, SlotState::ToMessage, SlotState::Messaging, SlotState::On, SlotState::Held, SlotState::Gone] {
            assert_eq!(at(&mut r, Part::Worker, state), args(), "{state:?}");
        }
        assert_ne!(at(&mut r, Part::Worker, SlotState::Opening), args());
        let chat = of(&r, Part::Worker);
        let mut node = r.peer(&chat).unwrap().clone();
        let with = |r: &Room, node: &Peer, mut all: Vec<String>| {
            r.allow_tools(node, &mut all);
            all
        };
        // Another terminal: the person's own, also in the same folder.
        node.capable = true;
        let own = Peer { pty: "own".into(), ..node.clone() };
        assert_eq!(with(&r, &own, args()), args());
        // Without Connect's tools, and a Codex, which has no such flag.
        assert_eq!(with(&r, &Peer { capable: false, ..node.clone() }, args()), args());
        assert_eq!(with(&r, &Peer { provider: "Codex".into(), ..node.clone() }, args()), args());
        assert_eq!(with(&r, &node, vec!["resume".into()]), ["resume"]);
        // Stopped before the terminal began.
        r.run.as_mut().unwrap().on = false;
        assert_eq!(with(&r, &node, args()), args());
        r.run = None;
        assert_eq!(with(&r, &node, args()), args());
    }

    #[test]
    fn the_names_are_words_of_their_own_for_any_shell() {
        for tool in LEAD_TOOLS {
            assert!(tool.bytes().all(|b| b.is_ascii_lowercase() || b == b'_'), "{tool}: Windows would have to quote it");
        }
        assert!(TOOLS.iter().all(|t| LEAD_TOOLS.contains(t)));
    }
}
