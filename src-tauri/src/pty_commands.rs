//! `pty_write` and `pty_resize`: what the window sends into a terminal.
//!
//! Not `#[tauri::command]`s: an `async` one runs on a pool, where two calls
//! may change places, and a plain one answers before it returns, so it would
//! have to wait for the terminal on the main thread. Here each call is queued
//! in the order the window made it and answered later, off this thread.

use crate::pty::PtyRegistry;
use crate::pty_io::{Done, InputKind};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use tauri::ipc::{Invoke, InvokeBody, InvokeResolver};
use tauri::{Manager, Runtime};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WriteArgs {
    id: String,
    data: Vec<u8>,
    /// The tile's name typed for the member (`cliRename.ts`).
    #[serde(default)]
    automatic_rename: bool,
    /// Plyloft's own words, after a look at the screen: refused, never
    /// queued, while other bytes wait (`src/lib/ptyOwnWrite.ts`).
    #[serde(default)]
    own: bool,
    /// With either: how much of what the terminal printed the window had drawn
    /// when it looked (`src/lib/ptyDrawn.ts`).
    #[serde(default)]
    drawn: Option<u64>,
    /// A key pressed while Codex's own permission was what the screen showed
    /// (`src/lib/codexPermission.ts`). It is written all the same.
    #[serde(default)]
    permission: Option<crate::pty_answers::OnPermission>,
}

#[derive(Deserialize)]
struct ResizeArgs {
    id: String,
    cols: u16,
    rows: u16,
}

/// The app's commands, with these two taken first.
pub fn in_order<R: Runtime>(
    commands: impl Fn(Invoke<R>) -> bool + Send + Sync + 'static,
) -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static {
    move |invoke| {
        match invoke.message.command() {
            "pty_write" => answer(invoke, pty_write),
            "pty_resize" => answer(invoke, pty_resize),
            _ => return commands(invoke),
        }
        true
    }
}

fn answer<R: Runtime, A: DeserializeOwned>(
    invoke: Invoke<R>,
    run: fn(&tauri::AppHandle<R>, A, Done) -> Result<(), String>,
) {
    let Invoke { message, resolver, .. } = invoke;
    let args = match message.payload() {
        InvokeBody::Json(value) => A::deserialize(value).map_err(|e| format!("{}: {e}", message.command())),
        InvokeBody::Raw(_) => Err(format!("{}: not JSON", message.command())),
    };
    let done = tell(resolver.clone());
    if let Err(error) = args.and_then(|args| run(message.webview_ref().app_handle(), args, done)) {
        resolver.reject(error);
    }
}

fn tell<R: Runtime>(resolver: InvokeResolver<R>) -> Done {
    Box::new(move |result| match result {
        Ok(()) => resolver.resolve(()),
        Err(error) => resolver.reject(error),
    })
}

fn pty_write<R: Runtime>(app: &tauri::AppHandle<R>, args: WriteArgs, done: Done) -> Result<(), String> {
    crate::commands::refuse_plan_pty(app, &args.id)?;
    if (args.own || args.automatic_rename) && args.drawn.is_none() {
        // Nobody can say which screen was looked at.
        return Err(crate::pty_io::PTY_MOVED.into());
    }
    let kind = if args.own || args.automatic_rename { InputKind::Own } else { InputKind::Typed };
    app.state::<PtyRegistry>().queue_key(&args.id, args.data, kind, args.automatic_rename, args.drawn, args.permission, done)
}

fn pty_resize<R: Runtime>(app: &tauri::AppHandle<R>, args: ResizeArgs, done: Done) -> Result<(), String> {
    crate::commands::refuse_plan_pty(app, &args.id)?;
    app.state::<PtyRegistry>().request_resize(&args.id, args.cols, args.rows, done)
}
