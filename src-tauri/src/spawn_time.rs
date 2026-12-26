//! How long a terminal took to open, step by step, in the log when it was
//! slow. A tile opens on the window's own thread (`pty_spawn`): while it
//! does, the window waits, and the watchdog can only say for how long.
use std::time::{Duration, Instant};

const SLOW: Duration = Duration::from_secs(1);

pub(crate) struct SpawnTime {
    last: Instant,
    steps: Vec<(&'static str, Duration)>,
}

impl SpawnTime {
    pub(crate) fn begin() -> Self {
        Self { last: Instant::now(), steps: vec![] }
    }

    /// What was done since the last one.
    pub(crate) fn done(&mut self, step: &'static str) {
        let now = Instant::now();
        self.steps.push((step, now - self.last));
        self.last = now;
    }

    /// The steps by name and nothing else: no path, no program, no text.
    fn slow(&self) -> Option<String> {
        let total: Duration = self.steps.iter().map(|(_, took)| *took).sum();
        (total >= SLOW).then(|| {
            let steps: Vec<_> = self.steps.iter().map(|(step, took)| format!("{step} {} ms", took.as_millis())).collect();
            format!("{} ms ({})", total.as_millis(), steps.join(", "))
        })
    }
}

impl Drop for SpawnTime {
    fn drop(&mut self) {
        self.done("rest");
        if let Some(said) = self.slow() {
            log::warn!("terminal: opening one took {said} on thread {}", std::thread::current().name().unwrap_or("unnamed"));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_slow_one_is_said_with_its_steps() {
        let mut time = SpawnTime::begin();
        time.done("checks");
        assert_eq!(time.slow(), None);
        time.steps = vec![("checks", Duration::from_millis(20)), ("program", Duration::from_millis(1200))];
        assert_eq!(time.slow().unwrap(), "1220 ms (checks 20 ms, program 1200 ms)");
    }
}
