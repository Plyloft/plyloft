//! Dev-only (docs/app-tester/DESIGN.md, "A home folder for the terminals
//! only"): the test app runs on a home folder of its own, so Plyloft reads
//! nobody's conversations, and only the programs in a person's terminal tiles get the
//! one `PLY_TEST_TERMINAL_HOME` names, where the AIs are signed in. Compiled
//! only with the test bridge. Plyloft itself never reads, lists or copies
//! anything there: it only passes the name on.

use portable_pty::CommandBuilder;
use std::ffi::OsString;
use std::path::Path;

/// `command`, ready to start. `tile`: it is a person's terminal tile
/// (`pty::tile_keeps_folder_busy`), not a Builder, an agent's run or Try it.
pub(crate) fn put(command: &mut CommandBuilder, tile: bool) {
    if tile {
        give(command, std::env::var_os("PLY_TEST_TERMINAL_HOME"));
    }
}

/// Anything but a whole path changes nothing: the program stays on the test
/// app's own home folder.
fn give(command: &mut CommandBuilder, home: Option<OsString>) {
    if let Some(home) = home.filter(|home| Path::new(home).is_absolute()) {
        command.env("HOME", home);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_whole_path_takes_the_place_of_the_test_apps_home() {
        for (named, want) in [
            (Some("/Users/somebody"), "/Users/somebody"),
            (Some(""), "/test/home"),
            (Some("somebody"), "/test/home"),
            (None, "/test/home"),
        ] {
            let mut command = CommandBuilder::new("/bin/cat");
            command.env("HOME", "/test/home");
            give(&mut command, named.map(OsString::from));
            assert_eq!(command.get_env("HOME").and_then(|v| v.to_str()), Some(want), "{named:?}");
        }
    }

    /// The start asks `tile_keeps_folder_busy`: what it says of each kind.
    #[test]
    fn only_a_persons_terminal_tile_gets_it() {
        use crate::coordination::*;
        let intent = |execution_kind, card: Option<&str>, role: Option<&str>| SpawnIntent {
            provider: Provider::Claude,
            execution_kind,
            attendance: Attendance::HumanAttended,
            write_intent: WriteIntent::Unknown,
            enforcement: Enforcement::Advisory,
            project: SpawnProject::Project { workspace_id: "w".into(), cwd: "/tmp/wt".into() },
            capability: None,
            card_id: card.map(Into::into),
            swarm_id: None,
            role_id: role.map(Into::into),
            run_id: None,
            retention_class: RetentionClass::Interactive,
            objective: None,
            account: None,
        };
        let trying = crate::try_session::TryTarget { workspace_id: "w".into(), card_id: "c".into(), lane: None };
        let tile = crate::pty::tile_keeps_folder_busy;
        assert!(tile(&intent(ExecutionKind::ShellTile, None, None), None));
        assert!(tile(&intent(ExecutionKind::ProviderTile, None, None), None), "a chat, a team's too");
        assert!(!tile(&intent(ExecutionKind::ProviderTile, Some("c"), None), None), "a card's Builder");
        assert!(!tile(&intent(ExecutionKind::ProviderTile, None, Some("r")), None), "an agent with a role");
        for kind in [ExecutionKind::AgentOneshot, ExecutionKind::AgentRepl, ExecutionKind::SwarmRole, ExecutionKind::Reviewer] {
            assert!(!tile(&intent(kind, None, None), None), "an agent's run: {kind:?}");
        }
        assert!(!tile(&intent(ExecutionKind::ShellTile, None, None), Some(&trying)), "Try it");

        let home = |tile| {
            let mut command = CommandBuilder::new("/bin/cat");
            command.env("HOME", "/test/home");
            put(&mut command, tile);
            command.get_env("HOME").map(|v| v.to_owned())
        };
        assert_eq!(home(false).as_deref(), Some("/test/home".as_ref()));
        let source = include_str!("pty.rs");
        assert!(source.contains("crate::pty_terminal_home::put(&mut command, tile_keeps_folder_busy(&intent, try_target.as_ref()));"));
    }

    /// Plyloft's own home folder is the process's, which this never touches.
    #[test]
    fn plyloft_itself_keeps_its_own_home() {
        let before = std::env::var_os("HOME");
        give(&mut CommandBuilder::new("/bin/cat"), Some("/Users/somebody".into()));
        assert_eq!(std::env::var_os("HOME"), before);
    }
}
