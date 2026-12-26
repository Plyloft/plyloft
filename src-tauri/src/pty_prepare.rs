//! A tile's terminal is prepared off the window's thread (`pty_spawn`):
//! ConPTY, a Codex chat's own folder and the session's record can take
//! seconds on a slow disk, and the window froze for as long.
//!
//! What that thread used to keep in order by itself is kept here instead:
//! - a tile closed while its terminal is being prepared starts nothing
//!   ([`Preparing::close`]), and neither does one whose spawn only arrives
//!   after its close ([`crate::pty_tile_id::retire`]);
//! - once the quit begins no tile starts, and one that already did is whole:
//!   registered, recorded, with its session row (`PtyRegistry::stop_opening`);
//! - its folder and its account count as in use meanwhile, as they do once
//!   it runs;
//! - one tile at a time ([`off_the_window`]), as before, for as long as the
//!   one under way isn't stuck. The order is for the disk's sake: Builders
//!   and agents start beside tiles, so nothing relies on it.
use parking_lot::Mutex;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

/// Its tile was closed first. Seen by nobody: the tile is gone.
pub(crate) const CLOSED_FIRST: &str = "this terminal was closed before it opened";

/// Said if preparing it panicked (the reason is in the log).
const NOT_OPENED: &str = "Plyloft couldn't open this terminal.";

/// Run inside the quit's hold, once the child is registered: the tile's row.
pub(crate) type Started = Box<dyn FnOnce(&str)>;

/// What counts as in use while the terminal is being prepared.
#[derive(Default, Clone)]
pub(crate) struct Uses {
    /// The folder it keeps busy (`pty::tile_keeps_folder_busy`).
    pub folder: Option<PathBuf>,
    /// Where it is a Claude session (`pty::claude_session_cwd`).
    pub claude: Option<PathBuf>,
    /// The account it will run on.
    pub account: Option<String>,
    /// The card's copy it tries, when it is a Try session.
    pub trying: Option<crate::try_session::TrySession>,
}

struct Tile {
    closed: bool,
    uses: Uses,
}

/// The tiles being prepared now. Locked after `PtyRegistry::sessions`, never
/// before it, and held only for a look.
#[derive(Default)]
pub(crate) struct Preparing {
    tiles: Mutex<HashMap<String, Tile>>,
    leaving: AtomicBool,
    /// Told before and after each look of [`BeingPrepared::go_on`].
    #[cfg(test)]
    pub(crate) at_look: Mutex<Option<std::sync::Arc<dyn Fn() + Send + Sync>>>,
}

impl Preparing {
    /// The id a tile's terminal runs under, claimed for good and being
    /// prepared until the guard goes.
    pub(crate) fn claim(
        &self,
        requested: Option<&str>,
        uses: Uses,
    ) -> Result<(String, BeingPrepared<'_>), String> {
        // Under the lock: a close finds it here, or has retired the id.
        let mut tiles = self.tiles.lock();
        let id = crate::pty_tile_id::tile_pty_id(requested)?;
        tiles.insert(id.clone(), Tile { closed: false, uses });
        // An agent's own spawn (it names no id) ends with the PTYs at quit.
        let named = requested.is_some();
        Ok((id.clone(), BeingPrepared { all: self, id, named }))
    }

    /// `id` was closed and no session has it: true when it was being
    /// prepared, and now won't start. Otherwise the id is used up.
    pub(crate) fn close(&self, id: &str) -> bool {
        let mut tiles = self.tiles.lock();
        match tiles.get_mut(id) {
            Some(tile) => {
                tile.closed = true;
                true
            }
            None => {
                crate::pty_tile_id::retire(id);
                false
            }
        }
    }

    pub(crate) fn is_closed(&self, id: &str) -> bool {
        self.tiles.lock().get(id).is_some_and(|tile| tile.closed)
    }

    /// Waits until `id` is prepared no more, at most `limit`: a folder about
    /// to go may have a child starting in it.
    pub(crate) fn gone_within(&self, id: &str, limit: Duration) {
        let until = Instant::now() + limit;
        while self.tiles.lock().contains_key(id) && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    /// The Try sessions among them that `pred` picks, the closed ones out.
    pub(crate) fn trying(&self, pred: impl Fn(&crate::try_session::TrySession) -> bool) -> Vec<(String, crate::try_session::TryTarget)> {
        let tiles = self.tiles.lock();
        let trying: HashMap<_, _> =
            tiles.iter().filter(|(_, t)| !t.closed).filter_map(|(id, t)| Some((id.clone(), t.uses.trying.clone()?))).collect();
        crate::try_session::select_ids(&trying, pred)
    }

    /// The quit began: see `PtyRegistry::stop_opening`.
    pub(crate) fn leave(&self) {
        self.leaving.store(true, Ordering::SeqCst);
    }

    /// What the tiles not `counted` yet use, the closed ones left out.
    pub(crate) fn uses(&self, counted: impl Fn(&str) -> bool) -> Vec<Uses> {
        let tiles = self.tiles.lock();
        tiles.iter().filter(|(id, t)| !t.closed && !counted(id)).map(|(_, t)| t.uses.clone()).collect()
    }
}

#[cfg(test)]
impl Preparing {
    /// Tells `at_look` now, and again when what it returns is dropped.
    fn tell_look(&self) -> impl Drop {
        struct After(Option<std::sync::Arc<dyn Fn() + Send + Sync>>);
        impl Drop for After {
            fn drop(&mut self) {
                if let Some(tell) = &self.0 {
                    tell();
                }
            }
        }
        let tell = self.at_look.lock().clone();
        if let Some(tell) = &tell {
            tell();
        }
        After(tell)
    }
}

/// One tile's place in [`Preparing`], until its spawn returns.
pub(crate) struct BeingPrepared<'a> {
    all: &'a Preparing,
    id: String,
    named: bool,
}

impl BeingPrepared<'_> {
    /// Refused when its tile was closed or Plyloft is quitting. Asked before
    /// each slow step, and last with the quit held off (`spawn_gate`).
    pub(crate) fn go_on(&self) -> Result<(), String> {
        #[cfg(test)]
        let _after = self.all.tell_look();
        if self.all.is_closed(&self.id) {
            return Err(CLOSED_FIRST.into());
        }
        if self.named && self.all.leaving.load(Ordering::SeqCst) {
            return Err(crate::pty::PTY_REGISTRY_CLOSED.into());
        }
        Ok(())
    }
}

impl Drop for BeingPrepared<'_> {
    fn drop(&mut self) {
        self.all.tiles.lock().remove(&self.id);
    }
}

/// How long a tile that is being prepared makes the others wait.
const TURN: Duration = Duration::from_secs(20);

/// Runs a tile's `open` on a thread that may block, one at a time in the
/// order they came, but none waits more than [`TURN`] for the one under way.
/// The window's thread never waits for that turn. What a
/// start on the window's thread leaves for later (a second account's sharing
/// change) it still leaves for later (`ai_accounts::without_waiting`).
pub(crate) async fn off_the_window<T: Send + 'static>(
    open: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    static LINE: OnceLock<Arc<tauri::async_runtime::Mutex<()>>> = OnceLock::new();
    in_line(LINE.get_or_init(Default::default).clone(), TURN, open).await
}

async fn in_line<T: Send + 'static>(
    line: Arc<tauri::async_runtime::Mutex<()>>,
    limit: Duration,
    open: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let turn = line.lock_owned().await;
    let (done, over) = std::sync::mpsc::channel::<()>();
    // The turn goes on when the opening ends, or without it when it is stuck.
    std::thread::spawn(move || {
        let _turn = turn;
        if over.recv_timeout(limit) == Err(std::sync::mpsc::RecvTimeoutError::Timeout) {
            log::warn!("terminal: one is still being prepared after {} s; the next goes on", limit.as_secs());
        }
    });
    let open = move || {
        let _done = done;
        open()
    };
    tauri::async_runtime::spawn_blocking(move || crate::ai_accounts::without_waiting(open))
        .await
        .unwrap_or_else(|error| {
            log::error!("terminal: opening one didn't finish: {error}");
            Err(NOT_OPENED.into())
        })
}

#[cfg(test)]
#[path = "pty_prepare_tests.rs"]
mod tests;
