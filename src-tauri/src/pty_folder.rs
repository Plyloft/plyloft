//! The folder a session starts in. portable-pty starts the program in the
//! home folder when its own isn't there (`CommandBuilder`: `is_dir`, on a Mac
//! and on Windows): a chat would then read and change files in a place nobody
//! chose. Every start goes through here, and is refused instead.
use portable_pty::{Child, CommandBuilder, SlavePty};

/// Starts `command`, unless its folder is gone.
pub(crate) fn start(slave: &(dyn SlavePty + Send), command: CommandBuilder) -> Result<Box<dyn Child + Send + Sync>, String> {
    // Asked last, right before the program starts: a card's copy can go
    // while the rest is being prepared.
    if let Some(folder) = command.get_cwd().map(std::path::Path::new).filter(|f| !f.as_os_str().is_empty() && !f.is_dir()) {
        return Err(format!("The folder {} isn't there any more, so nothing was started.", folder.display()));
    }
    slave.spawn_command(command).map_err(|error| format!("spawn: {error}"))
}
