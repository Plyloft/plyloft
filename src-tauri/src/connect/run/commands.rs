//! What the sheet asks before a run: is there room on the disk, which programs
//! are here, and the person's OK to the project's checks.
use super::super::*;
use super::DISK;

#[derive(Clone, Debug, Serialize)]
pub(crate) struct Disk {
    enough: bool,
    free: Option<u64>,
}
/// Whether another copy fits, asked before one is made. `folder`: the project.
#[tauri::command(async)]
pub(crate) fn connect_run_disk(folder: String) -> Disk {
    let free = crate::cli_repair_run::free_bytes(std::path::Path::new(&folder));
    Disk { enough: free.is_none_or(|n| n >= DISK), free }
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub(crate) struct Tool {
    version: Option<String>,
    /// ok. trial: only with the person's tick. no: this Plyloft can't use it.
    /// missing: not installed, without a version, or started by a program
    /// Plyloft can't tell.
    state: &'static str,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "PascalCase")]
pub(crate) struct Tools {
    claude: Tool,
    codex: Tool,
}

fn tool(provider: &str, known: bool, version: Option<&str>) -> Tool {
    let version = version.and_then(crate::shell_env::parse_semver).map(|(a, b, c)| format!("{a}.{b}.{c}"));
    let state = match &version {
        Some(_) if !known => "missing",
        #[cfg(any(target_os = "macos", windows))]
        Some(v) if transport::compatible(provider, Some(v)) => "ok",
        Some(v) if TOOLS && trial_candidate(provider, v) => "trial",
        Some(_) => "no",
        None => "missing",
    };
    Tool { version, state }
}

/// The versions installed now. The launch checks its own again.
#[tauri::command(async)]
pub(crate) fn connect_run_tools() -> Tools {
    let env = crate::shell_env::try_get();
    let look = |provider: &str, path: Option<&String>, version: Option<&String>| {
        #[cfg(windows)]
        let known = path.zip(env.as_ref()).is_some_and(|(path, env)| told(path, &env.path));
        #[cfg(not(windows))]
        let known = path.is_some();
        tool(provider, known, version.map(String::as_str))
    };
    let all = env.as_ref();
    Tools {
        claude: look("Claude", all.and_then(|e| e.claude_path.as_ref()), all.and_then(|e| e.claude_version.as_ref())),
        codex: look("Codex", all.and_then(|e| e.codex_path.as_ref()), all.and_then(|e| e.codex_version.as_ref())),
    }
}

/// The person's press on *Allow*: the checks they were shown, and only while
/// they are still those. Nothing runs from here.
#[tauri::command(async)]
pub(crate) fn connect_run_checks_allow(app: tauri::AppHandle, workspace_id: String, hash: String) -> Result<()> {
    use tauri::Manager;
    crate::checks_consent::approve_checks(&app.state::<crate::project_config::ProjectConfigStore>(), &workspace_id, &hash)?;
    crate::checks_consent::emit_changed(&app, &workspace_id);
    Ok(())
}

#[cfg(all(test, any(target_os = "macos", windows)))]
#[test]
fn a_program_is_ok_tried_refused_or_missing() {
    let state = |provider, known, version| tool(provider, known, version).state;
    assert_eq!(state("Claude", true, Some("2.1.358")), "ok");
    assert_eq!(state("Codex", true, Some("0.181.0")), "trial");
    assert_eq!(state("Codex", true, Some("0.100.0")), "no");
    assert_eq!(state("Claude", true, None), "missing");
    assert_eq!(state("Claude", false, Some("2.1.358")), "missing");
    assert_eq!(tool("Claude", true, Some("2.1.999")).version.as_deref(), Some("2.1.999"));
}
