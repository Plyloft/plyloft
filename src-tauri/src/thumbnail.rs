//! Single promised screenshots on macOS only. Ordinary file, text and
//! internal drags remain WebKit's. The channel belongs to one visible pane
//! and one layout. Never paste, save, or look up a terminal from here.
use tauri::ipc::{Channel, Response};

#[tauri::command]
pub fn terminal_thumbnail_zone(
    window: tauri::WebviewWindow,
    key: u32,
    rect: Option<[f64; 4]>,
    events: Channel<Response>,
) -> Result<(), String> {
    if window.label() != "main" || key == 0 || !valid(rect) {
        return Err("Invalid terminal drop zone".into());
    }
    #[cfg(target_os = "macos")]
    return window
        .with_webview(move |web| mac::update(web.inner(), key, rect, events))
        .map_err(|e| e.to_string());
    #[cfg(not(target_os = "macos"))]
    {
        drop(events);
        Ok(())
    }
}

fn valid(rect: Option<[f64; 4]>) -> bool {
    rect.is_none_or(|[x, y, right, bottom]| {
        x >= 0. && x < right && right <= 1. && y >= 0. && y < bottom && bottom <= 1.
    })
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use std::ffi::c_void;
    type Sink = Channel<Response>;
    extern "C" {
        fn ply_thumbnail_zone(
            web: *mut c_void,
            key: u32,
            rect: *const f64,
            context: *mut c_void,
            emit: extern "C" fn(*mut c_void, u8, f64, f64, *const u8, usize),
            dispose: extern "C" fn(*mut c_void),
        );
    }

    pub(super) fn update(web: *mut c_void, key: u32, rect: Option<[f64; 4]>, sink: Sink) {
        // AppKit runs this on the main thread. The receiver owns the box
        // until removal, including immediate disposal for an empty zone.
        unsafe {
            ply_thumbnail_zone(
                web,
                key,
                rect.as_ref().map_or(std::ptr::null(), |r| r.as_ptr()),
                Box::into_raw(Box::new(sink)).cast(),
                emit,
                dispose,
            )
        }
    }

    extern "C" fn dispose(ctx: *mut c_void) {
        // SAFETY: exactly one matching dispose per Box::into_raw above.
        unsafe { drop(Box::from_raw(ctx.cast::<Sink>())) };
    }

    extern "C" fn emit(ctx: *mut c_void, kind: u8, x: f64, y: f64, bytes: *const u8, size: usize) {
        if size > 8 * 1024 * 1024 || (size != 0 && bytes.is_null()) {
            return;
        }
        let mut frame = Vec::with_capacity(17 + size);
        frame.push(kind);
        frame.extend(x.to_le_bytes());
        frame.extend(y.to_le_bytes());
        if size != 0 {
            // SAFETY: NSData stays alive through this synchronous copy.
            frame.extend_from_slice(unsafe { std::slice::from_raw_parts(bytes, size) });
        }
        // SAFETY: only called by the owning view before its dealloc.
        let _ = unsafe { &*ctx.cast::<Sink>() }.send(Response::new(frame));
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_a_visible_rectangle_or_removal() {
        assert!(super::valid(None));
        assert!(super::valid(Some([0., 0.1, 1., 1.])));
        for bad in [
            [0., 0., 0., 1.],
            [0., 1., 1., 0.],
            [-0.1, 0., 1., 1.],
            [0., 0., f64::NAN, 1.],
            [0., 0., 1., 1.1],
        ] {
            assert!(!super::valid(Some(bad)));
        }
    }
}
