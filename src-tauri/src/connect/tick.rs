//! Keeps the window's half of Connect going while nobody sees it. A Mac may
//! suspend the page of a minimised window within seconds, timers and all
//! (measured 2026-12-29), and closing the window only hides it. A page that
//! gets an event is woken, so one goes out while something of Connect goes on
//! by itself, and only then: with nothing on, a team ready for the person or
//! a line of cards with none left to start or follow, the page may sleep.
use super::*;

pub(super) const TICK: &str = "connect://tick";
const EVERY: std::time::Duration = std::time::Duration::from_secs(5);

/// A short wait for a window nobody sees: the page's own timers can come a
/// minute late there, and an Enter has to follow its text.
#[tauri::command]
pub(crate) async fn connect_page_wait(ms: u64) {
    let wait = std::time::Duration::from_millis(ms.min(5000));
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(wait)).await;
}

impl Hub {
    /// A team, a line of cards or an allowed wake is on in some project.
    pub(super) fn goes_on(&self) -> bool {
        let t = now();
        self.0.lock().values().any(|r| {
            r.enabled
                && !r.paused
                && ((r.run.as_ref().is_some_and(run::Run::is_on) && !r.long_ready(t))
                    || r.card_run.as_ref().is_some_and(|c| c.is_on() && c.going())
                    || r.waking.values().any(waking::Waking::is_on))
        })
    }

    /// Once, at launch.
    pub(crate) fn keep_page_awake(&self, app: tauri::AppHandle) {
        use tauri::Emitter;
        let hub = self.clone();
        let started = std::thread::Builder::new().name("connect-tick".into()).spawn(move || loop {
            std::thread::sleep(EVERY);
            if hub.goes_on() {
                let _ = app.emit(TICK, ());
            }
        });
        if started.is_err() {
            log::warn!("connect: a hidden window can't be kept awake: no thread");
        }
    }
}
