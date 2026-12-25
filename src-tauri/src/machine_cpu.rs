//! One computer-wide sample for the sidebar and verified Connect peers.
//! Only the watchdog and `machine_load.rs` read native counters. No process
//! enumeration or history here.

#[derive(Clone, Copy, Default)]
pub(crate) struct Reading {
    at: u64,
    percent: Option<u8>,
}

impl Reading {
    pub(crate) fn fresh(self, total_ms: u64) -> Option<u8> {
        (total_ms.checked_sub(self.at)? <= 7_000).then_some(self.percent)?
    }
}

// User, system, idle, nice. Each tick belongs to exactly one category.
pub(crate) type Ticks = [u64; 4];

pub(crate) fn percent(before: Ticks, after: Ticks) -> Option<u8> {
    let mut total = 0u64;
    for (old, new) in before.into_iter().zip(after) {
        total = total.checked_add(new.checked_sub(old)?)?;
    }
    let busy = total - (after[2] - before[2]);
    ((u128::from(busy) * 100 + u128::from(total / 2)).checked_div(u128::from(total))?)
        .try_into()
        .ok()
}

#[derive(Default)]
pub(crate) struct Sampler {
    last: Option<(u64, u64, Ticks)>,
}

impl Sampler {
    pub(crate) fn sample(&mut self, awake: u64, total: u64) -> Reading {
        self.observe(awake, total, counters())
    }

    fn observe(&mut self, awake: u64, total: u64, ticks: Option<Ticks>) -> Reading {
        let previous = self.last.take();
        self.last = ticks.map(|t| (awake, total, t));
        let percent = previous.and_then(|(a, t, before)| {
            // The watchdog ticks every second, every five when hidden.
            // Discard sleep intervals, late ticks, resets and empty reads.
            let elapsed = total.checked_sub(t)?;
            if !(500..=7_000).contains(&elapsed) || elapsed.abs_diff(awake.checked_sub(a)?) > 250 {
                return None;
            }
            percent(before, ticks?)
        });
        Reading { at: total, percent }
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn counters() -> Option<Ticks> {
    extern "C" {
        fn mach_port_deallocate(
            task: libc::mach_port_t,
            name: libc::mach_port_t,
        ) -> libc::kern_return_t;
    }
    let mut ticks = [0u32; 4];
    let mut count = libc::HOST_CPU_LOAD_INFO_COUNT;
    // SAFETY: HOST_CPU_LOAD_INFO fills exactly four natural_t counters.
    // Balance the host send right even when the statistics read fails.
    #[allow(deprecated)]
    unsafe {
        let host = libc::mach_host_self();
        let status = libc::host_statistics(
            host,
            libc::HOST_CPU_LOAD_INFO,
            ticks.as_mut_ptr().cast(),
            &mut count,
        );
        mach_port_deallocate(libc::mach_task_self(), host);
        (status == libc::KERN_SUCCESS && count == 4).then(|| ticks.map(u64::from))
    }
}

#[cfg(any(windows, test))]
fn windows_ticks(idle: u64, kernel: u64, user: u64) -> Option<Ticks> {
    // GetSystemTimes includes idle in kernel time.
    Some([user, kernel.checked_sub(idle)?, idle, 0])
}

#[cfg(windows)]
pub(crate) fn counters() -> Option<Ticks> {
    use windows_sys::Win32::Foundation::FILETIME;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetSystemTimes(idle: *mut FILETIME, kernel: *mut FILETIME, user: *mut FILETIME) -> i32;
        fn GetActiveProcessorGroupCount() -> u16;
    }
    let [mut idle, mut kernel, mut user] = [FILETIME::default(); 3];
    // SAFETY: three distinct writable FILETIMEs. Multiple processor groups
    // would return only the caller's group, not a whole-machine figure.
    unsafe {
        if GetActiveProcessorGroupCount() != 1
            || GetSystemTimes(&mut idle, &mut kernel, &mut user) == 0
        {
            return None;
        }
    }
    let value = |t: FILETIME| (u64::from(t.dwHighDateTime) << 32) | u64::from(t.dwLowDateTime);
    windows_ticks(value(idle), value(kernel), value(user))
}

#[cfg(not(any(windows, target_os = "macos")))]
pub(crate) fn counters() -> Option<Ticks> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn idle_busy_nice_rounding_and_invalid_intervals() {
        let base = [1; 4];
        assert_eq!(percent(base, [1, 1, 11, 1]), Some(0));
        assert_eq!(percent(base, [3, 3, 1, 5]), Some(100));
        assert_eq!(percent(base, [2, 1, 2, 2]), Some(67));
        assert_eq!(percent(base, base), None);
        assert_eq!(percent(base, [0, 2, 3, 4]), None);
        assert_eq!(percent([0; 4], [u64::MAX; 4]), None);
    }

    #[test]
    fn windows_idle_counted_once() {
        assert_eq!(
            percent([0; 4], windows_ticks(60, 80, 20).unwrap()),
            Some(40)
        );
        assert_eq!(windows_ticks(60, 50, 20), None);
    }

    #[test]
    fn hidden_tick_freshness_sleep_and_recovery() {
        let mut s = Sampler::default();
        assert_eq!(s.observe(0, 0, Some([0; 4])).fresh(0), None);
        let sample = s.observe(5000, 5000, Some([10; 4]));
        assert_eq!(sample.fresh(5100), Some(75));
        assert_eq!(sample.fresh(5100), Some(75));
        assert_eq!(sample.fresh(4999), None);
        assert_eq!(sample.fresh(12001), None);
        assert_eq!(s.observe(6000, 8000, Some([12; 4])).fresh(8000), None);
        assert_eq!(s.observe(7000, 9000, Some([13; 4])).fresh(9000), Some(75));
        assert_eq!(s.observe(15000, 17000, Some([14; 4])).fresh(17000), None);
        assert_eq!(s.observe(16000, 18000, None).fresh(18000), None);
        assert_eq!(s.observe(17000, 19000, Some([15; 4])).fresh(19000), None);
        assert_eq!(
            s.observe(18000, 20000, Some([16; 4])).fresh(20000),
            Some(75)
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn native_ticks_advance() {
        use std::time::{Duration, Instant};
        // macOS may return the same snapshot for several hundred ms.
        // Retry only identical samples. A failed read or a backwards
        // counter must still fail immediately.
        let first = counters().unwrap();
        let start = Instant::now();
        let limit = Duration::from_secs(3);
        loop {
            let remaining = limit.saturating_sub(start.elapsed());
            assert!(!remaining.is_zero(), "CPU counters did not advance in 3s");
            std::thread::sleep(remaining.min(Duration::from_millis(100)));
            let next = counters().unwrap();
            if next != first {
                assert!(percent(first, next).is_some());
                break;
            }
        }
    }
}
