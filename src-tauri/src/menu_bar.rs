//! Card 4.4, the Mac: Plyloft's sign in the menu bar, with how many things
//! wait beside it. It is there only while the page asks for it (the Wall on,
//! and its setting), and goes at once when it no longer does. The window's
//! close leaves it, as it leaves the app (hard rule 5); it goes with the app.
//!
//! A click opens Plyloft on what waits, and so does the press of the keyboard
//! or of VoiceOver ([`reach`]) and the menu's first line. The menu, on the
//! other button, is the notification-area icon's on Windows
//! (`windows_shell.rs`); its Quit is ⌘Q's, through the quit guard (hard rule 4).

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

use crate::waiting_badge::{goes, spoken, title, tooltip, GoLine, GO, PRESSED};
use objc2_foundation_v3::NSString;
use objc2_v6::rc::Retained;
use objc2_v6::runtime::{AnyObject, NSObject};
use objc2_v6::{define_class, msg_send, sel, AnyThread};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::OnceLock;

const ID: &str = "menu-bar";
const SHOW: &str = "menu-bar-show";
const QUIT: &str = "menu-bar-quit";

static WAITING: AtomicU32 = AtomicU32::new(0);
static APP: OnceLock<AppHandle> = OnceLock::new();

define_class!(
    // SAFETY: NSObject asks nothing of its subclasses, and this has no Drop.
    #[unsafe(super(NSObject))]
    #[name = "PlyMenuBarPress"]
    struct Press;

    impl Press {
        #[unsafe(method(press:))]
        fn press(&self, _sender: Option<&AnyObject>) {
            if let Some(app) = APP.get() {
                pressed(app);
            }
        }
    }
);

thread_local! {
    // The button doesn't keep its target.
    static PRESS: Retained<Press> = {
        let this = Press::alloc().set_ivars(());
        unsafe { msg_send![super(this), init] }
    };
}

/// `shown`: the icon is in the menu bar, with `count` beside it if any.
pub fn set(app: &AppHandle, shown: bool, count: u32) -> tauri::Result<()> {
    WAITING.store(count, Ordering::Relaxed);
    let icon = match app.tray_by_id(ID) {
        Some(icon) => icon,
        None if shown => install(app)?,
        None => return Ok(()),
    };
    if shown {
        icon.set_title(title(count))?;
        icon.set_tooltip(Some(tooltip(count, false)))?;
    }
    if let Some(line) = app.try_state::<GoLine>() {
        // Without its line the icon still comes and goes.
        let _ = line.show(goes(count, shown));
    }
    // Hidden, it is taken off the menu bar and keeps nothing there.
    icon.set_visible(shown)?;
    if shown {
        reach(&icon, spoken(count))?;
    }
    Ok(())
}

/// The mouse's clicks go to a view of `tray-icon` over the button, so the
/// button itself, which the keyboard and VoiceOver press, did nothing. Again
/// at each count: shown once more, the icon has a new button. While the menu
/// opens AppKit doesn't send the action, so the other button is as before.
fn reach(icon: &tauri::tray::TrayIcon, name: String) -> tauri::Result<()> {
    icon.with_inner_tray_icon(move |icon| {
        let Some(item) = icon.ns_status_item() else { return };
        // SAFETY: on the main thread, where Tauri runs this; the selectors are
        // NSStatusItem's and NSButton's own, and the target lives as long as
        // the thread.
        unsafe {
            let button: Option<Retained<AnyObject>> = msg_send![&*item, button];
            let Some(button) = button else { return };
            PRESS.with(|press| {
                let _: () = msg_send![&*button, setTarget: &**press];
            });
            let _: () = msg_send![&*button, setAction: sel!(press:)];
            let _: () = msg_send![&*button, setAccessibilityLabel: &*NSString::from_str(&name)];
        }
    })
}

fn pressed(app: &AppHandle) {
    crate::show_main_window(app);
    if WAITING.load(Ordering::Relaxed) > 0 {
        let _ = app.emit(PRESSED, ());
    }
}

fn install(app: &AppHandle) -> tauri::Result<tauri::tray::TrayIcon> {
    let show = MenuItem::with_id(app, SHOW, "Show Plyloft", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, QUIT, "Quit Plyloft", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &PredefinedMenuItem::separator(app)?, &quit])?;
    let _ = APP.set(app.clone());
    let line = GoLine::new(app, &menu)?;
    let icon = TrayIconBuilder::with_id(ID)
        // Only its shape: macOS gives it the menu bar's colour.
        .icon(tauri::include_image!("./icons/menu-bar.png"))
        .icon_as_template(true)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            GO => pressed(app),
            SHOW => crate::show_main_window(app),
            QUIT => crate::request_quit(app),
            _ => {}
        })
        .on_tray_icon_event(|icon, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                pressed(icon.app_handle());
            }
        })
        .build(app)?;
    // Only now: a second try has a menu of its own.
    app.manage(line);
    Ok(icon)
}
