//! 1.186.0: the commands Diagnostics types into a terminal on Windows.
//!
//! npm puts three files beside each other for a tool (`codex`, `codex.cmd`,
//! `codex.ps1`), and PowerShell picks the `.ps1`, which Windows' default
//! execution policy refuses. Naming the `.cmd` runs the same tool. Plyloft
//! never touches the policy.

use crate::doctor::DoctorReport;

/// Pure: `command` as it runs in a Windows terminal, given where its tool was
/// found. npm itself always comes as the same three files.
pub fn for_windows(command: &str, tool: &str, found: Option<&str>) -> String {
    let by_cmd = |name: &str| match command.strip_prefix(name) {
        Some(rest) if rest.starts_with(' ') => Some(format!("{name}.cmd{rest}")),
        _ => None,
    };
    let shim = found.is_some_and(|p| p.to_ascii_lowercase().ends_with(".cmd"));
    by_cmd("npm")
        .or_else(|| shim.then(|| by_cmd(tool)).flatten())
        .unwrap_or_else(|| command.to_string())
}

/// Every sign-in and update command of `report`, on Windows only.
pub fn apply(report: &mut DoctorReport, claude: Option<&str>, codex: Option<&str>, windows: bool) {
    if !windows {
        return;
    }
    for tool in &mut report.tools {
        let found = match tool.id.as_str() {
            "claude" => claude,
            "codex" => codex,
            _ => continue,
        };
        if let Some(auth) = &mut tool.auth {
            auth.command = for_windows(&auth.command, &tool.id, found);
        }
        if let Some(update) = &mut tool.update {
            update.command = for_windows(&update.command, &tool.id, found);
        }
    }
}

/// `codex login` as a message to the person names it, on this computer.
pub fn codex_login() -> &'static str {
    let found = crate::shell_env::try_get().filter(|_| cfg!(windows)).and_then(|env| env.codex_path.clone());
    if for_windows("codex login", "codex", found.as_deref()) != "codex login" {
        "codex.cmd login"
    } else {
        "codex login"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NPM: &str = r"C:\Users\u\AppData\Roaming\npm\codex.CMD";
    const OWN: &str = r"C:\Users\u\AppData\Local\Programs\OpenAI\Codex\bin\codex.exe";

    #[test]
    fn npms_tools_are_named_by_their_cmd() {
        assert_eq!(for_windows("codex login", "codex", Some(NPM)), "codex.cmd login");
        assert_eq!(for_windows("claude auth login", "claude", Some(r"C:\npm\claude.cmd")), "claude.cmd auth login");
        assert_eq!(for_windows("npm install -g @openai/codex@latest", "codex", Some(NPM)), "npm.cmd install -g @openai/codex@latest");
        assert_eq!(for_windows("codex login", "codex", Some(OWN)), "codex login");
        assert_eq!(for_windows("codex login", "codex", None), "codex login");
        assert_eq!(for_windows("claude update", "claude", Some(r"C:\Users\u\.local\bin\claude.exe")), "claude update");
    }

    #[test]
    fn a_report_changes_on_windows_only() {
        let env = crate::shell_env::ShellEnv { codex_path: Some(NPM.into()), ..Default::default() };
        let facts = crate::doctor::DoctorFacts {
            windows: true,
            codex_auth: Some(crate::doctor::codex_auth_status(
                crate::doctor::CodexStore::File,
                crate::doctor::CredentialSeen::Absent,
            )),
            ..Default::default()
        };
        let mut report = crate::doctor::build_report_with(&env, None, None, None, &facts);
        let command = |r: &DoctorReport| {
            r.tools.iter().find(|t| t.id == "codex").and_then(|t| t.auth.as_ref()).map(|a| a.command.clone())
        };
        apply(&mut report, None, Some(NPM), false);
        assert_eq!(command(&report).as_deref(), Some("codex login"));
        apply(&mut report, None, Some(NPM), true);
        assert_eq!(command(&report).as_deref(), Some("codex.cmd login"));
    }
}
