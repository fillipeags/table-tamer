//! Files that the user chooses. The interface never sees or picks a path.

use std::fs;
use std::io::{self, BufWriter, Write};
use std::path::{Path, PathBuf};

use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
use tempfile::NamedTempFile;
use tokio::sync::oneshot;
use tt_core::data::{PageQuery, MAX_PAGE_ROWS};
use tt_core::export::{export_rows, Format};
use tt_core::server::DeviceId;

use crate::state::AppState;

/// Saved queries are small. Anything bigger was chosen by mistake.
const MAX_OPEN_BYTES: u64 = 10 * 1024 * 1024;

type Result<T> = std::result::Result<T, String>;

/// Saves the rows of a query. Returns how many, or nothing if the user gave up.
#[tauri::command]
pub async fn export_table(
    app: AppHandle,
    state: State<'_, AppState>,
    device: DeviceId,
    query: PageQuery,
    format: Format,
) -> Result<Option<u64>> {
    let server = state.server().await?;
    let name = format!("{}.{}", query.table, format.extension());
    let Some(path) = ask_where_to_save(&app, &name).await else {
        return Ok(None);
    };

    let file = beside(&path).map_err(|error| not_saved(&error))?;
    let mut out = BufWriter::new(file);
    let rows = export_rows(
        &state.data,
        &server,
        device,
        query,
        format,
        MAX_PAGE_ROWS,
        &mut out,
    )
    .await;
    let rows = rows.map_err(|error| error.to_string())?;
    let file = out.into_inner().map_err(|error| not_saved(error.error()))?;
    file.persist(path)
        .map_err(|error| not_saved(&error.error))?;
    Ok(Some(rows))
}

/// Saves text that the interface made. Returns false if the user gave up.
#[tauri::command]
pub async fn save_text(app: AppHandle, name: String, text: String) -> Result<bool> {
    let Some(path) = ask_where_to_save(&app, &name).await else {
        return Ok(false);
    };
    let write = || -> io::Result<()> {
        let mut file = beside(&path)?;
        file.write_all(text.as_bytes())?;
        file.persist(&path)?;
        Ok(())
    };
    write().map_err(|error| not_saved(&error))?;
    Ok(true)
}

/// Reads a JSON file that the user chooses, or nothing if the user gave up.
#[tauri::command]
pub async fn open_text(app: AppHandle) -> Result<Option<String>> {
    let (sender, answer) = oneshot::channel();
    app.dialog()
        .file()
        .add_filter("JSON", &["json"])
        .pick_file(|path| {
            let _ = sender.send(path);
        });
    let Some(path) = answer
        .await
        .ok()
        .flatten()
        .and_then(|path| path.into_path().ok())
    else {
        return Ok(None);
    };
    let read = || -> io::Result<String> {
        if fs::metadata(&path)?.len() > MAX_OPEN_BYTES {
            return Err(io::Error::other("the file is too big"));
        }
        fs::read_to_string(&path)
    };
    read()
        .map(Some)
        .map_err(|error| format!("Could not open the file: {error}"))
}

async fn ask_where_to_save(app: &AppHandle, name: &str) -> Option<PathBuf> {
    let (sender, answer) = oneshot::channel();
    app.dialog().file().set_file_name(name).save_file(|path| {
        let _ = sender.send(path);
    });
    answer.await.ok().flatten()?.into_path().ok()
}

/// Written next to the final file and renamed at the end, so a failure leaves no half file.
fn beside(path: &Path) -> io::Result<NamedTempFile> {
    NamedTempFile::new_in(path.parent().unwrap_or(Path::new(".")))
}

fn not_saved(error: &io::Error) -> String {
    format!("Could not save the file: {error}")
}
