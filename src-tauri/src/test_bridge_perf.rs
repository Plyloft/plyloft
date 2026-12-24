//! The load probe of Plyloft Test (`app.perf`): how late the app's main
//! thread and the page's script answer while terminals print. The page side
//! is `src/testBridge/perf.ts`; `scripts/perf/lines.mjs` prints the lines.
//! Compiled only with the test bridge (`lib.rs`), never in a release.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde_json::{json, Value};
use tauri::AppHandle;

const TICK: Duration = Duration::from_millis(20);
/// Two hours of ticks: a probe left running stops there.
const MAX_SAMPLES: usize = 360_000;

struct Probe {
    live: Arc<AtomicBool>,
    delays: Arc<Mutex<Vec<f64>>>,
}

static PROBE: Mutex<Option<Probe>> = Mutex::new(None);

/// Starts timing the main thread, one job at a time: the next is posted a
/// tick after the last one ran, so the probe never queues work of its own.
pub fn start(app: &AppHandle) {
    let probe = Probe { live: Arc::new(AtomicBool::new(true)), delays: Arc::default() };
    let (live, delays, app) = (probe.live.clone(), probe.delays.clone(), app.clone());
    if let Some(old) = PROBE.lock().replace(probe) {
        old.live.store(false, Ordering::Relaxed);
    }
    let _ = std::thread::Builder::new().name("test-bridge-perf".into()).spawn(move || {
        while live.load(Ordering::Relaxed) && delays.lock().len() < MAX_SAMPLES {
            let (ran, wait) = mpsc::channel();
            let posted = Instant::now();
            let job = move || {
                let _ = ran.send(Instant::now());
            };
            if app.run_on_main_thread(job).is_err() {
                return;
            }
            let Ok(at) = wait.recv() else { return };
            delays.lock().push(at.duration_since(posted).as_secs_f64() * 1000.0);
            std::thread::sleep(TICK);
        }
    });
}

/// The main thread's delays since `start`, and the end of the probe.
pub fn stop() -> Option<Value> {
    let probe = PROBE.lock().take()?;
    probe.live.store(false, Ordering::Relaxed);
    let delays = std::mem::take(&mut *probe.delays.lock());
    Some(stats(delays))
}

/// Nearest-rank percentiles in ms, the page side's rule.
fn stats(mut delays: Vec<f64>) -> Value {
    delays.sort_by(f64::total_cmp);
    let at = |q: f64| {
        let rank = ((q * delays.len() as f64).ceil() as usize).max(1);
        delays.get(rank - 1).map(|ms| (ms * 100.0).round() / 100.0)
    };
    json!({ "samples": delays.len(), "p50": at(0.5), "p95": at(0.95), "max": at(1.0) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delays_are_told_as_percentiles() {
        let told = stats((1..=100).rev().map(f64::from).collect());
        assert_eq!(told, json!({"samples": 100, "p50": 50.0, "p95": 95.0, "max": 100.0}));
        assert_eq!(stats(vec![]), json!({"samples": 0, "p50": null, "p95": null, "max": null}));
    }
}
