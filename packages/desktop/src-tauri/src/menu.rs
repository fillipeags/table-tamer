//! The macOS menu bar. The interface runs the actions, so each item only sends its id.

use tauri::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Wry};

pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let item = |id: &str, text: &str, keys: &str| {
        MenuItem::with_id(
            app,
            id,
            text,
            true,
            Some(keys).filter(|keys| !keys.is_empty()),
        )
    };
    let line = || PredefinedMenuItem::separator(app);
    Menu::with_items(
        app,
        &[
            &Submenu::with_items(
                app,
                "Table Tamer",
                true,
                &[
                    &item("about", "About Table Tamer", "")?,
                    &line()?,
                    &item("settings", "Settings…", "Cmd+,")?,
                    &line()?,
                    &PredefinedMenuItem::hide(app, None)?,
                    &PredefinedMenuItem::hide_others(app, None)?,
                    &PredefinedMenuItem::show_all(app, None)?,
                    &line()?,
                    &PredefinedMenuItem::quit(app, None)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "File",
                true,
                &[
                    &item("new-query", "New Query", "Cmd+T")?,
                    &item("save-query", "Save Query", "Cmd+S")?,
                    &item("close-tab", "Close Tab", "Cmd+W")?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "Edit",
                true,
                &[
                    &PredefinedMenuItem::undo(app, None)?,
                    &PredefinedMenuItem::redo(app, None)?,
                    &line()?,
                    &PredefinedMenuItem::cut(app, None)?,
                    &PredefinedMenuItem::copy(app, None)?,
                    &PredefinedMenuItem::paste(app, None)?,
                    &PredefinedMenuItem::select_all(app, None)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "View",
                true,
                &[
                    &item("search", "Search Tables and Commands", "Cmd+K")?,
                    &item("refresh", "Refresh", "Cmd+R")?,
                    &line()?,
                    &item("sidebar", "Show or Hide Table List", "Cmd+B")?,
                    &item("record-panel", "Show or Hide Record Panel", "Cmd+I")?,
                    &line()?,
                    &PredefinedMenuItem::fullscreen(app, None)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "Window",
                true,
                &[
                    &PredefinedMenuItem::minimize(app, None)?,
                    &PredefinedMenuItem::maximize(app, None)?,
                ],
            )?,
        ],
    )
}

pub fn forward(app: &AppHandle, event: MenuEvent) {
    let _ = app.emit("menu", event.id().as_ref());
}
