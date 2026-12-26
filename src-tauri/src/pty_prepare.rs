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
//!   it runs, from the moment it is asked for ([`open_in_turn`]): it can wait
//!   its turn behind several others;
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

#[derive(Default)]
struct Tiles {
    being: HashMap<String, Tile>,
    /// Asked for, and waiting its turn: not claimed yet.
    waiting: HashMap<String, Tile>,
}

impl Tiles {
    /// The ones that will start, each once.
    fn coming(&self) -> impl Iterator<Item = (&String, &Tile)> {
        let waiting = self.waiting.iter().filter(|(id, _)| !self.being.contains_key(*id));
        self.being.iter().chain(waiting).filter(|(_, tile)| !tile.closed)
    }
}

/// The tiles being prepared now, or waiting to be. Locked after
/// `PtyRegistry::sessions`, never before it, and held only for a look.
#[derive(Default)]
pub(crate) struct Preparing {
    tiles: Arc<Mutex<Tiles>>,
    leaving: AtomicBool,
    /// Told before and after each look of [`BeingPrepared::go_on`].
    #[cfg(test)]
    pub(crate) at_look: Mutex<Option<std::sync::Arc<dyn Fn() + Send + Sync>>>,
}

impl Preparing {
    /// `id` was asked for and waits its turn, until the guard goes or it is
    /// claimed. `None` for one asked for twice: the first one stands.
    fn wait(&self, id: &str, uses: Uses) -> Option<Waiting> {
        let mut tiles = self.tiles.lock();
        if tiles.being.contains_key(id) || tiles.waiting.contains_key(id) {
            return None;
        }
        tiles.waiting.insert(id.into(), Tile { closed: false, uses });
        Some(Waiting { tiles: self.tiles.clone(), id: id.into() })
    }

    /// The id a tile's terminal runs under, claimed for good and being
    /// prepared until the guard goes.
    pub(crate) fn claim(
        &self,
        requested: Option<&str>,
        uses: Uses,
    ) -> Result<(String, BeingPrepared<'_>), String> {
        // Under the lock: a close finds it here, or has retired the id.
        let mut tiles = self.tiles.lock();
        if requested.and_then(|id| tiles.waiting.remove(id)).is_some_and(|tile| tile.closed) {
            requested.iter().for_each(|id| crate::pty_tile_id::retire(id));
            return Err(CLOSED_FIRST.into());
        }
        let id = crate::pty_tile_id::tile_pty_id(requested)?;
        tiles.being.insert(id.clone(), Tile { closed: false, uses });
        // An agent's own spawn (it names no id) ends with the PTYs at quit.
        let named = requested.is_some();
        Ok((id.clone(), BeingPrepared { all: self, id, named }))
    }

    /// `id` was closed and no session has it: true when it was being
    /// prepared, or waited to be, and now won't start. Otherwise the id is
    /// used up.
    pub(crate) fn close(&self, id: &str) -> bool {
        let mut tiles = self.tiles.lock();
        let Tiles { being, waiting } = &mut *tiles;
        match being.get_mut(id).or_else(|| waiting.get_mut(id)) {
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
        self.tiles.lock().being.get(id).is_some_and(|tile| tile.closed)
    }

    /// Waits until `id` is prepared no more, at most `limit`: a folder about
    /// to go may have a child starting in it.
    pub(crate) fn gone_within(&self, id: &str, limit: Duration) {
        let until = Instant::now() + limit;
        while self.tiles.lock().being.contains_key(id) && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    /// The Try sessions among them that `pred` picks, the closed ones out.
    pub(crate) fn trying(&self, pred: impl Fn(&crate::try_session::TrySession) -> bool) -> Vec<(String, crate::try_session::TryTarget)> {
        let tiles = self.tiles.lock();
        let trying: HashMap<_, _> =
            tiles.coming().filter_map(|(id, t)| Some((id.clone(), t.uses.trying.clone()?))).collect();
        crate::try_session::select_ids(&trying, pred)
    }

    /// The quit began: see `PtyRegistry::stop_opening`.
    pub(crate) fn leave(&self) {
        self.leaving.store(true, Ordering::SeqCst);
    }

    /// What the tiles not `counted` yet use, the closed ones left out.
    pub(crate) fn uses(&self, counted: impl Fn(&str) -> bool) -> Vec<Uses> {
        let tiles = self.tiles.lock();
        tiles.coming().filter(|(id, _)| !counted(id)).map(|(_, t)| t.uses.clone()).collect()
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
        self.all.tiles.lock().being.remove(&self.id);
    }
}

/// A tile's place among the ones waiting their turn.
struct Waiting {
    tiles: Arc<Mutex<Tiles>>,
    id: String,
}

impl Drop for Waiting {
    fn drop(&mut self) {
        self.tiles.lock().waiting.remove(&self.id);
    }
}

/// What a tile asked for by the window will use, known before its turn. A
/// conversation resumed on no named account isn't counted for one: which it
/// is takes reading files, and one removed meanwhile refuses the start
/// (`ai_accounts::for_tile`, asked again at its turn).
pub(crate) fn uses_of<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    cli: Option<&str>,
    args: &[String],
    cwd: Option<&str>,
    trying: Option<crate::try_session::TryTarget>,
    account: Option<&str>,
) -> Uses {
    let cwd = cwd.map(PathBuf::from);
    let claude = cli == Some("claude");
    let account = match account {
        _ if !claude => None,
        Some(crate::ai_accounts::MAIN_ID) => None,
        Some(id) => Some(id.to_string()),
        None if crate::terminal_sessions::claude_resumed_session(args).is_some() => None,
        None => crate::ai_accounts::for_new_session(app, crate::coordination::Provider::Claude),
    };
    Uses {
        folder: cwd.clone().filter(|_| trying.is_none()),
        claude: cwd.clone().filter(|_| claude),
        account,
        trying: trying.map(|target| crate::try_session::TrySession { target, cwd }),
    }
}

/// [`off_the_window`], the tile `id` counted for what it uses from now.
pub(crate) fn open_in_turn<T: Send + 'static>(
    preparing: &Preparing,
    id: Option<&str>,
    uses: Uses,
    open: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> impl std::future::Future<Output = Result<T, String>> + Send + 'static {
    let waiting = id.and_then(|id| preparing.wait(id, uses));
    off_the_window(move || {
        let _waiting = waiting;
        open()
    })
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
