//! What the interface can ask for. Each command returns its result or a message for the user.

use serde_json::Value;
use tauri::{AppHandle, State};
use tt_core::data::{Page, PageQuery};
use tt_core::protocol::{Schema, SqlResult, Table};
use tt_core::server::{Device, DeviceId};
use tt_core::store::Key;

use crate::state::{self, AppState, ServerStatus};

type Result<T> = std::result::Result<T, String>;

fn message(error: impl ToString) -> String {
    error.to_string()
}

#[tauri::command]
pub async fn server_status(state: State<'_, AppState>) -> Result<ServerStatus> {
    Ok(ServerStatus::of(
        &*state.server.read().await,
        state.import_error.clone(),
    ))
}

#[tauri::command]
pub async fn restart_server(app: AppHandle, state: State<'_, AppState>) -> Result<ServerStatus> {
    state::restart_server(&app).await;
    server_status(state).await
}

#[tauri::command]
pub async fn devices(state: State<'_, AppState>) -> Result<Vec<Device>> {
    Ok(state
        .server()
        .await
        .map(|server| server.devices())
        .unwrap_or_default())
}

#[tauri::command]
pub async fn tables(state: State<'_, AppState>, device: DeviceId) -> Result<Vec<Table>> {
    state
        .data
        .tables(&*state.server().await?, device)
        .await
        .map_err(message)
}

#[tauri::command]
pub async fn schema(state: State<'_, AppState>, device: DeviceId, table: String) -> Result<Schema> {
    state
        .data
        .schema(&*state.server().await?, device, &table)
        .await
        .map_err(message)
}

#[tauri::command]
pub async fn page(state: State<'_, AppState>, device: DeviceId, query: PageQuery) -> Result<Page> {
    state
        .data
        .page(&*state.server().await?, device, query)
        .await
        .map_err(message)
}

#[tauri::command]
pub async fn run_sql(
    state: State<'_, AppState>,
    device: DeviceId,
    sql: String,
) -> Result<SqlResult> {
    state
        .data
        .run_sql(&*state.server().await?, device, sql)
        .await
        .map_err(message)
}

#[tauri::command]
pub async fn update_record(
    state: State<'_, AppState>,
    device: DeviceId,
    table: String,
    record_id: String,
    column: String,
    value: Value,
    mark_pending: bool,
) -> Result<()> {
    let server = state.server().await?;
    let update = state.data.update(
        &server,
        device,
        &table,
        &record_id,
        &column,
        value,
        mark_pending,
    );
    update.await.map_err(message)
}

#[tauri::command]
pub async fn delete_records(
    state: State<'_, AppState>,
    device: DeviceId,
    table: String,
    record_ids: Vec<String>,
    mark_pending: bool,
) -> Result<u64> {
    let server = state.server().await?;
    state
        .data
        .delete(&server, device, &table, record_ids, mark_pending)
        .await
        .map_err(message)
}

#[tauri::command]
pub fn get_setting(state: State<'_, AppState>, key: Key) -> Value {
    state.store.get(key)
}

#[tauri::command]
pub fn set_setting(state: State<'_, AppState>, key: Key, value: Value) -> Result<()> {
    state.store.set(key, &value).map_err(message)
}
