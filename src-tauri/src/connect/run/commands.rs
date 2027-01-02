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
    /// missing: not installed. launcher: started by a program or a script
    /// Plyloft can't tell.
    /// unread: it is there, and didn't say its version now.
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
        _ if !known => "launcher",
        #[cfg(any(target_os = "macos", windows))]
        Some(v) if transport::compatible(provider, Some(v)) => "ok",
        Some(v) if TOOLS && trial_candidate(provider, v) => "trial",
        Some(_) => "no",
        None => "unread",
    };
    Tool { version, state }
}

/// The versions installed now, asked of the programs themselves: one can have
/// updated itself since Plyloft started, or been installed elsewhere. They are
/// the ones a chat would open now. The launch checks its own again.
#[tauri::command(async)]
pub(crate) fn connect_run_tools(registry: tauri::State<'_, crate::pty::PtyRegistry>) -> Tools {
    use crate::cli_fresh::{program_now, waiting, Cli, TILE_CHECK};
    let look = |provider: &str, cli: Cli| {
        let Ok((path, env)) = waiting(|| program_now(cli, TILE_CHECK)) else {
            return Tool { version: None, state: "missing" };
        };
        let (path, all) = (path.as_str(), env.path.as_str());
        #[cfg(any(target_os = "macos", windows))]
        {
            let known = !compatibility::through_another(path, all);
            let version = if known { registry.compatibility.version(cli, path, all) } else { None };
            tool(provider, known, version.as_deref())
        }
        #[cfg(not(any(target_os = "macos", windows)))]
        {
            let _ = (&registry, path, all);
            Tool { version: None, state: "missing" }
        }
    };
    std::thread::scope(|both| {
        let codex = both.spawn(|| look("Codex", Cli::Codex));
        let claude = look("Claude", Cli::Claude);
        Tools { claude, codex: codex.join().unwrap_or(Tool { version: None, state: "unread" }) }
    })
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

/// The person's answer about a task that stopped (`run/block.rs`). `mark`: of
/// the block they were shown.
#[tauri::command(async)]
pub(crate) fn connect_run_unblock(registry: tauri::State<'_, crate::pty::PtyRegistry>, workspace_id: String, task: String, mark: String, way: super::block::Way) -> Result<()> {
    registry.connect.unblock(&workspace_id, &task, &mark, way)
}

#[cfg(all(test, any(target_os = "macos", windows)))]
#[test]
fn a_program_is_ok_tried_refused_or_missing() {
    let state = |provider, known, version| tool(provider, known, version).state;
    assert_eq!(state("Claude", true, Some("2.1.358")), "ok");
    assert_eq!(state("Codex", true, Some("0.181.0")), "trial");
    assert_eq!(state("Codex", true, Some("0.100.0")), "no");
    assert_eq!(state("Claude", true, None), "unread");
    assert_eq!(state("Claude", false, None), "launcher");
    assert_eq!(state("Claude", false, Some("2.1.358")), "launcher");
    assert_eq!(tool("Claude", true, Some("2.1.999")).version.as_deref(), Some("2.1.999"));
}
