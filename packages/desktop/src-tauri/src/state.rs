use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{mpsc, Mutex, RwLock};
use ts_rs::TS;
use tt_core::data::Data;
use tt_core::server::{Config, Event, Server, DEFAULT_PORT};
use tt_core::store::{Key, Store};

use crate::updates::Found;

pub struct AppState {
    /// The running server, or why it is not running.
    pub server: RwLock<Result<Arc<Server>, String>>,
    pub data: Data,
    pub store: Store,
    /// Why the data of the Electron versions did not come.
    pub import_error: Option<String>,
    /// The new version that was found, with its installer once downloaded.
    pub update: Mutex<Option<Found>>,
}

impl AppState {
    /// `previous` is the data folder of the Electron versions.
    pub fn new(dir: PathBuf, previous: &Path) -> Self {
        let store = Store::open(dir);
        let import_error = tt_core::electron::import(previous, &store)
            .err()
            .map(|error| format!("{error}. Export the saved queries there and import them here."));
        Self {
            server: RwLock::new(Err("The server is starting".into())),
            data: Data::default(),
            store,
            import_error,
            update: Mutex::default(),
        }
    }

    pub async fn server(&self) -> Result<Arc<Server>, String> {
        self.server.read().await.clone()
    }
}

/// The part of the settings that the server uses. The interface owns the rest. Each one is read
/// apart, so that a bad port never turns `localOnly` off.
fn server_config(settings: &Value) -> Config {
    let port = settings["port"]
        .as_u64()
        .and_then(|port| u16::try_from(port).ok())
        .filter(|port| *port != 0);
    Config {
        port: port.unwrap_or(DEFAULT_PORT),
        local_only: settings["localOnly"].as_bool().unwrap_or(false),
        ..Config::default()
    }
}

#[derive(Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ServerStatus {
    pub port: Option<u16>,
    pub error: Option<String>,
    pub warnings: Vec<String>,
    pub import_error: Option<String>,
}

impl ServerStatus {
    pub fn of(server: &Result<Arc<Server>, String>, import_error: Option<String>) -> Self {
        match server {
            Ok(server) => Self {
                port: Some(server.address().port()),
                error: None,
                warnings: server.warnings().to_vec(),
                import_error,
            },
            Err(error) => Self {
                port: None,
                error: Some(error.clone()),
                warnings: vec![],
                import_error,
            },
        }
    }
}

/// Starts the server with the saved settings, closing the previous one first.
pub async fn restart_server(app: &AppHandle) {
    let state = app.state::<AppState>();
    let mut current = state.server.write().await;
    let previous = std::mem::replace(&mut *current, Err("The server is restarting".into()));
    if let Ok(previous) = previous {
        previous.stop().await;
    }

    let config = server_config(&state.store.get(Key::Settings));
    let (sender, events) = mpsc::unbounded_channel();
    *current = Server::start(config, sender)
        .await
        .map(Arc::new)
        .map_err(|error| error.to_string());
    let status = ServerStatus::of(&current, state.import_error.clone());
    drop(current);

    let _ = app.emit("server-status", status);
    tauri::async_runtime::spawn(forward(app.clone(), events));
}

async fn forward(app: AppHandle, mut events: mpsc::UnboundedReceiver<Event>) {
    while let Some(event) = events.recv().await {
        let _ = match event {
            Event::Connected(device) => app.emit("device-connected", device),
            Event::Disconnected(id) => {
                app.state::<AppState>().data.forget(id);
                app.emit("device-disconnected", id)
            }
        };
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_bad_port_does_not_open_the_server_to_the_network() {
        for port in [json!(70000), json!("8765"), json!(0), json!(null)] {
            let config = server_config(&json!({ "port": port, "localOnly": true }));
            assert_eq!((config.port, config.local_only), (DEFAULT_PORT, true));
        }
    }

    #[test]
    fn tells_when_the_data_of_the_electron_app_cannot_be_read() {
        let dir = tempfile::tempdir().unwrap();
        let old = dir.path().join("Local Storage/leveldb");
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join("CURRENT"), "MANIFEST-000009\n").unwrap();
        let state = AppState::new(dir.path().join("new"), dir.path());
        let status = ServerStatus::of(&Err("starting".into()), state.import_error);
        let error = status.import_error.unwrap();
        assert!(error.contains("Export the saved queries"));
    }

    #[test]
    fn uses_the_saved_settings() {
        let config = server_config(&json!({ "port": 9000, "localOnly": null }));
        assert_eq!((config.port, config.local_only), (9000, false));
        assert_eq!(server_config(&json!(null)).port, DEFAULT_PORT);
    }
}
