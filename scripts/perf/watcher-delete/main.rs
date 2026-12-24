// See run.sh. `before` and `after` are the cache as watcher.rs has it at two
// commits; the debouncer, the file events and the deletions are real.
use notify_debouncer_full::notify::{Config, RecommendedWatcher, RecursiveMode, Watcher};
use notify_debouncer_full::{new_debouncer_opt, DebounceEventResult, FileIdCache};
use std::path::Path;
use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

#[allow(dead_code, unused_imports)]
mod before;
#[allow(dead_code, unused_imports)]
mod after;

const FILES: usize = 20_000;

fn cpu() -> f64 {
    let mut u: libc::rusage = unsafe { std::mem::zeroed() };
    unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut u) };
    let s = |t: libc::timeval| t.tv_sec as f64 + t.tv_usec as f64 / 1e6;
    s(u.ru_utime) + s(u.ru_stime)
}

fn fill(folder: &Path) {
    for i in 0..FILES {
        let sub = folder.join(format!("m{}", i / 100));
        if i % 100 == 0 {
            std::fs::create_dir_all(&sub).unwrap();
        }
        std::fs::write(sub.join(format!("f{i}")), b"x").unwrap();
    }
}

/// This process's CPU seconds while `rm -rf` deletes `gone` (its own CPU is
/// not counted), until no event has come for two seconds.
fn round<C: FileIdCache + Send + 'static>(scan: fn(&Path) -> C, gone: &str) -> (f64, usize) {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    fill(&root.join("src"));
    fill(&root.join("target/debug"));
    let seen = Arc::new(AtomicUsize::new(0));
    let count = seen.clone();
    let mut debouncer = new_debouncer_opt::<_, RecommendedWatcher, _>(
        Duration::from_millis(250),
        None,
        move |res: DebounceEventResult| {
            count.fetch_add(res.map_or(0, |events| events.len()), Ordering::Relaxed);
        },
        scan(&root),
        Config::default(),
    )
    .unwrap();
    debouncer.watcher().watch(&root, RecursiveMode::Recursive).unwrap();
    let quiet = || {
        let mut last = usize::MAX;
        loop {
            let now = seen.load(Ordering::Relaxed);
            if now == last {
                return now;
            }
            last = now;
            std::thread::sleep(Duration::from_secs(2));
        }
    };
    let (events, from) = (quiet(), cpu());
    assert!(Command::new("rm").arg("-rf").arg(root.join(gone)).status().unwrap().success());
    let after = quiet();
    (cpu() - from, after - events)
}

fn told<C: FileIdCache + Send + 'static>(name: &str, scan: fn(&Path) -> C, gone: &str) {
    let mut rounds: Vec<_> = (0..3).map(|_| round(scan, gone)).collect();
    rounds.sort_by(|a, b| a.0.total_cmp(&b.0));
    println!(
        "PERF {{\"name\":\"rmRf\",\"cache\":\"{name}\",\"folder\":\"{gone}\",\"files\":{FILES},\"cpuSeconds\":{:.2},\"rounds\":{:?},\"events\":{}}}",
        rounds[1].0,
        rounds.iter().map(|r| (r.0 * 100.0).round() / 100.0).collect::<Vec<_>>(),
        rounds[1].1
    );
}

fn main() {
    for gone in ["target", "src"] {
        told("before", before::WorkspaceFileIds::scan, gone);
        told("after", after::WorkspaceFileIds::scan, gone);
    }
}
