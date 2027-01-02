use super::*;

const MB: u64 = 1024 * 1024;

fn s(seconds: u64) -> Duration {
    Duration::from_secs(seconds)
}

/// 16 GB, `available` MB, at `now` seconds.
fn after(memory: Memory, now: u64, available: u64, pressure: Option<Pressure>) -> Memory {
    memory.after(s(now), 16 * GB, available * MB, pressure)
}

#[test]
fn what_counts_as_low() {
    use Pressure::*;
    for (total, available, pressure, reading) in [
        // Measured on a 16 GB Mac: two builds, then none.
        (16 * 1024, 2_640, Some(Warning), Reading::Low),
        (16 * 1024, 2_960, Some(Warning), Reading::Low),
        (16 * 1024, 5_330, Some(Normal), Reading::Good),
        // It warns still, with room again; and just after.
        (16 * 1024, 3_720, Some(Warning), Reading::Between),
        (16 * 1024, 4_100, Some(Warning), Reading::Good),
        (16 * 1024, 2_640, Some(Normal), Reading::Between),
        (16 * 1024, 700, Some(Normal), Reading::Low),
        (16 * 1024, 9_000, Some(Critical), Reading::Low),
        // Windows says nothing of its own.
        (16 * 1024, 1_600, None, Reading::Low),
        (16 * 1024, 2_000, None, Reading::Between),
        (16 * 1024, 2_800, None, Reading::Good),
        (8 * 1024, 800, None, Reading::Low),
        // 5 GB is room for a check, however much there is in all.
        (64 * 1024, 5 * 1024, None, Reading::Good),
        (64 * 1024, 1_900, None, Reading::Low),
        (0, 0, None, Reading::Good),
    ] {
        assert_eq!(judge(total * MB, available * MB, pressure), reading, "{available} of {total} MB, {pressure:?}");
    }
}

#[test]
fn a_peak_is_no_shortage_and_a_lull_is_no_end_of_one() {
    let mut memory = after(Memory::Enough, 0, 1_000, None);
    memory = after(memory, 3, 1_000, None);
    assert!(memory != Memory::Enough && !memory.is_short(), "held, and nothing said yet: {memory:?}");
    assert_eq!(after(memory, 4, 6_000, None), Memory::Enough, "a peak of three seconds");

    memory = after(memory, 4, 1_000, None);
    assert!(memory.is_short(), "{memory:?}");
    for now in 5..14 {
        memory = after(memory, now, 6_000, None);
        assert!(memory.is_short(), "at {now}");
    }
    memory = after(memory, 14, 2_000, None);
    for now in 15..25 {
        memory = after(memory, now, 6_000, None);
        assert!(memory.is_short(), "one reading in between starts the row over: at {now}");
    }
    assert_eq!(after(memory, 25, 6_000, None), Memory::Enough);
}

#[test]
fn two_readings_close_together_are_not_a_row() {
    let memory = after(after(Memory::Enough, 0, 1_000, None), 9, 1_000, None);
    assert!(!memory.is_short(), "two are not enough, however far apart");
    let mut memory = Memory::Enough;
    for _ in 0..50 {
        memory = after(memory, 1, 1_000, None);
    }
    assert!(!memory.is_short(), "nor many at once");
}

#[test]
fn a_shortage_nobody_followed_is_forgotten() {
    let mut memory = Memory::Enough;
    for now in 0..6 {
        memory = after(memory, now, 1_000, None);
    }
    assert!(memory.is_short());
    assert_eq!(after(memory, 60, 6_000, None), Memory::Enough);
    let doubt = after(memory, 60, 1_000, None);
    assert!(doubt != Memory::Enough && !doubt.is_short(), "low again: judged from the start");
}

#[test]
fn when_a_check_may_start() {
    let short = Memory::after_a_start(s(0));
    assert!(may_start(Memory::Enough, true, s(0), None, false));
    assert!(may_start(short, true, s(0), None, true), "the person said so");
    assert!(!may_start(short, false, ALONE - s(1), None, false));
    assert!(may_start(short, false, ALONE, None, false), "nothing of ours will give memory back");
    assert!(!may_start(short, true, LONGEST - s(1), None, false));
    assert!(may_start(short, true, LONGEST, None, false));
    assert!(!may_start(short, true, LONGEST, Some(APART - s(1)), false), "one just did");
    assert!(may_start(short, true, LONGEST, Some(APART), false));
}

/// What a person is told: never "good" of a reading that isn't.
#[test]
fn a_word_for_a_person() {
    let after = |memory: Memory, now, gb: f64, pressure| {
        let available = (gb * GB as f64) as u64;
        let memory = memory.after(s(now), 16 * GB, available, pressure);
        (memory, memory.word(16 * GB, available, pressure))
    };
    let (warning, normal, critical) = (Some(Pressure::Warning), Some(Pressure::Normal), Some(Pressure::Critical));
    assert_eq!(after(Memory::Enough, 0, 6.0, normal).1, Some(Word::Good));
    let (first, word) = after(Memory::Enough, 0, 2.8, warning);
    assert_eq!(word, Some(Word::Little), "one low reading, just after opening");
    assert_eq!(after(Memory::Enough, 0, 3.6, warning).1, Some(Word::Little), "a check may start, and yet");
    let (second, _) = after(first, 3, 2.8, warning);
    let (short, word) = after(second, 6, 2.8, warning);
    assert_eq!(word, Some(Word::Short));
    assert_eq!(after(short, 9, 2.8, critical).1, Some(Word::Critical));
    assert_eq!(after(short, 9, 6.0, normal).1, Some(Word::Short), "it may come back");
    assert_eq!(Memory::Enough.word(0, 0, None), None, "not known isn't good");
}

#[test]
fn near_the_bar_the_word_does_not_come_and_go() {
    let (good, little) = (Some(Word::Good), Some(Word::Little));
    let mut told = Told::default();
    let mut look = |word| told.next(word, false);
    assert_eq!(look(good), good);
    assert_eq!(look(little), little, "at once: never good of a reading that isn't");
    assert_eq!([look(good), look(good), look(little), look(good), look(good)], [little; 5], "two in a row are not enough");
    assert_eq!(look(good), good);
    assert_eq!((look(Some(Word::Short)), look(good)), (Some(Word::Short), good), "a shortage has its own hold");
    assert_eq!((look(little), look(None)), (little, None));
}

#[test]
fn just_opened_one_good_look_is_enough() {
    let (good, little) = (Some(Word::Good), Some(Word::Little));
    let mut told = Told::default();
    assert_eq!(told.next(little, false), little);
    assert_eq!(told.next(good, true), good);
    assert_eq!((told.next(little, true), told.next(good, false)), (little, little));
}

#[cfg(any(target_os = "macos", windows))]
#[test]
fn this_computer_answers() {
    let (facts, pressure) = read().expect("the system answers");
    assert!(facts.total_bytes > 0);
    assert_eq!(pressure.is_some(), cfg!(target_os = "macos"));
}

#[cfg(debug_assertions)]
#[test]
fn a_walk_can_pretend() {
    let file = tempfile::NamedTempFile::new().unwrap();
    let facts = MemoryFacts { total_bytes: 16 * GB, available_bytes: 7 * GB, ..Default::default() };
    std::fs::write(file.path(), "0.5\n").unwrap();
    let (low, pressure) = pretended(facts.clone(), file.path());
    assert_eq!((low.available_bytes, pressure), (GB / 2, None));
    std::fs::write(file.path(), "real").unwrap();
    assert_eq!(pretended(facts, file.path()).0.available_bytes, 7 * GB);
}
