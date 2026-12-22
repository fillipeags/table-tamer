#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod files;
#[cfg(target_os = "macos")]
mod menu;
mod state;
mod updates;

use state::AppState;
use tauri::Manager;
use tauri_plugin_window_state::StateFlags;

fn main() {
    #[cfg(target_os = "linux")]
    avoid_slow_rendering();

    let remembered = StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED;
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(remembered)
                .build(),
        );
    #[cfg(target_os = "macos")]
    let builder = builder.menu(menu::build).on_menu_event(menu::forward);

    let app = builder
        .setup(|app| {
            let dir = app.path().app_config_dir()?;
            let previous = app.path().config_dir()?.join("@table-tamer/app");
            app.manage(AppState::new(dir, &previous));
            updates::start(app.handle())?;
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move { state::restart_server(&handle).await });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::server_status,
            commands::restart_server,
            commands::devices,
            commands::tables,
            commands::schema,
            commands::page,
            commands::run_sql,
            commands::update_record,
            commands::delete_records,
            commands::get_setting,
            commands::set_setting,
            files::export_table,
            files::save_text,
            files::open_text,
            updates::check_update,
            updates::download_update,
            updates::install_update,
        ])
        .run(tauri::generate_context!());
    if let Err(error) = app {
        eprintln!("Table Tamer could not start: {error}");
        std::process::exit(1);
    }
}

/// Without a graphics card, WebKitGTK is much slower when it tries to compose with one.
#[cfg(target_os = "linux")]
fn avoid_slow_rendering() {
    const SWITCH: &str = "WEBKIT_DISABLE_COMPOSITING_MODE";
    if std::env::var_os(SWITCH).is_none() && !std::path::Path::new("/dev/dri").exists() {
        std::env::set_var(SWITCH, "1");
    }
}
