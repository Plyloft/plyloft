//! After a report: what Plyloft does with a finished task before the
//! orchestrator hears of it.
#![allow(dead_code)]
use super::super::*;

/// A chat of the run said completed, on its task or on a fix or a review.
/// Under the room lock: no file is read here. The note is held back.
#[cfg(any(test, target_os = "macos", windows))]
pub(in crate::connect) fn on_completed(room: &mut Room, task: &str) {
    let _ = room.tell_lead(task);
}

/// A fix or a review came back blocked or declined, or its chat is gone or
/// didn't answer. Under the room lock.
#[cfg(any(test, target_os = "macos", windows))]
pub(in crate::connect) fn on_refused(room: &mut Room, task: &str) {
    let _ = room.tell_lead(task);
}

/// Called about once a second, on a thread of the run's own, while it is on.
/// No lock is held: files, git and checks go here. It ends early once
/// `hub.run_live(ws)` isn't what it was at the start. `app` is None in tests.
#[cfg(any(test, target_os = "macos", windows))]
pub(in crate::connect) fn step(_hub: &Hub, _ws: &str, _app: Option<&tauri::AppHandle>) {}
