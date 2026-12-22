//! New versions of the app, from the signed list that each release publishes.

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::UpdaterExt;
use ts_rs::TS;

use crate::state::AppState;

type Result<T> = std::result::Result<T, String>;

pub struct Found {
    update: tauri_plugin_updater::Update,
    installer: Option<Vec<u8>>,
}

#[derive(Serialize, TS)]
#[ts(export)]
pub struct Update {
    pub version: String,
}

/// Only the builds of a release know where to look and which key to trust.
fn is_enabled(app: &AppHandle) -> bool {
    app.config().plugins.0.contains_key("updater")
}

pub fn start(app: &AppHandle) -> tauri::Result<()> {
    if is_enabled(app) {
        app.plugin(tauri_plugin_updater::Builder::new().build())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn check_update(app: AppHandle, state: State<'_, AppState>) -> Result<Option<Update>> {
    if !is_enabled(&app) {
        return Err("This build does not update itself".into());
    }
    let found = app.updater().map_err(message)?.check().await;
    let found = found.map_err(message)?;
    let answer = found.as_ref().map(|update| Update {
        version: update.version.clone(),
    });
    *state.update.lock().await = found.map(|update| Found {
        update,
        installer: None,
    });
    Ok(answer)
}

/// Tells the interface each time one more percent arrives.
#[tauri::command]
pub async fn download_update(app: AppHandle, state: State<'_, AppState>) -> Result<()> {
    let mut found = state.update.lock().await;
    let found = found.as_mut().ok_or("There is no update to download")?;
    let mut done = 0;
    let mut told = 0;
    let on_chunk = |size: usize, total: Option<u64>| {
        done += size as u64;
        let Some(percent) = percent(done, total).filter(|percent| *percent > told) else {
            return;
        };
        told = percent;
        let _ = app.emit("update-progress", percent);
    };
    let installer = found.update.download(on_chunk, || {}).await;
    found.installer = Some(installer.map_err(message)?);
    Ok(())
}

#[tauri::command]
pub async fn install_update(app: AppHandle, state: State<'_, AppState>) -> Result<()> {
    let found = state.update.lock().await;
    let Some((update, installer)) = found
        .as_ref()
        .and_then(|found| Some((&found.update, found.installer.as_ref()?)))
    else {
        return Err("There is no update to install".into());
    };
    update.install(installer).map_err(message)?;
    app.restart()
}

fn percent(done: u64, total: Option<u64>) -> Option<u64> {
    let total = total.filter(|total| *total > 0)?;
    Some((done * 100 / total).min(100))
}

fn message(error: tauri_plugin_updater::Error) -> String {
    format!("Could not update: {error}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_the_percent_only_when_the_size_is_known() {
        assert_eq!(percent(50, Some(200)), Some(25));
        assert_eq!(percent(300, Some(200)), Some(100));
        assert_eq!(percent(50, None), None);
        assert_eq!(percent(50, Some(0)), None);
    }
}
