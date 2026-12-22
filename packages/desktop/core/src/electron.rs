//! Brings what the Electron versions (up to 0.6.2) kept in the `localStorage` of their window.

use std::fs;
use std::io;
use std::path::Path;

use rusty_leveldb::{Options, DB};
use serde_json::{json, Map, Value};

use crate::store::{Key, Store, StoreError};

/// Chromium keeps each value under the origin of the page, a zero, and the encoding of the name.
const ORIGIN: &[u8] = b"_file://\0\x01";
const OLD_BACKGROUND: &str = "#0c0e14";
const OLD_SURFACE: &str = "#12141c";

#[derive(Debug, thiserror::Error)]
pub enum ImportError {
    #[error("Could not copy the data of the previous version: {0}")]
    Copy(#[from] io::Error),
    #[error("Could not read the data of the previous version: {0}")]
    Read(#[from] rusty_leveldb::Status),
    #[error(transparent)]
    Store(#[from] StoreError),
}

/// Fills only what was never saved here. Reads a copy, because opening the database changes it.
/// `dir` is the data folder of the Electron app.
pub fn import(dir: &Path, store: &Store) -> Result<(), ImportError> {
    let original = dir.join("Local Storage/leveldb");
    let missing: Vec<_> = [
        (Key::Settings, "table-tamer-settings", settings as Convert),
        (Key::SavedQueries, "table-tamer-saved-queries", queries),
        (Key::User, "table-tamer-user-info-config", user),
    ]
    .into_iter()
    .filter(|(key, ..)| !store.has(*key))
    .collect();
    if missing.is_empty() || !original.is_dir() {
        return Ok(());
    }

    let copy = tempfile::tempdir()?;
    for entry in fs::read_dir(&original)? {
        let entry = entry?;
        if entry.file_name() != "LOCK" {
            fs::copy(entry.path(), copy.path().join(entry.file_name()))?;
        }
    }
    let options = Options {
        create_if_missing: false,
        ..Options::default()
    };
    let mut db = DB::open(copy.path(), options)?;
    for (key, name, convert) in missing {
        let value = db
            .get(&[ORIGIN, name.as_bytes()].concat())
            .and_then(|bytes| serde_json::from_str(&text(&bytes)?).ok())
            .and_then(|value| convert(&value));
        if let Some(value) = value {
            store.set(key, &value)?;
        }
    }
    Ok(())
}

type Convert = fn(&Value) -> Option<Value>;

/// The first byte tells the encoding: 0 is UTF-16, 1 is Latin-1.
fn text(bytes: &[u8]) -> Option<String> {
    match bytes.split_first()? {
        (0, rest) => {
            let units: Vec<_> = rest
                .as_chunks::<2>()
                .0
                .iter()
                .map(|pair| u16::from_le_bytes(*pair))
                .collect();
            String::from_utf16(&units).ok()
        }
        (1, rest) => Some(rest.iter().map(|byte| char::from(*byte)).collect()),
        _ => None,
    }
}

/// The old app saved its default colors too. Those stay out, so that both themes work.
fn settings(old: &Value) -> Option<Value> {
    let mut new = Map::new();
    let mut keep = |name: &str, value: &Value, default: &str| {
        if value.is_string() && value != default {
            new.insert(name.into(), value.clone());
        }
    };
    keep("accent", &old["accentColor"], "");
    keep("background", &old["bgColor"], OLD_BACKGROUND);
    keep("surface", &old["surfaceColor"], OLD_SURFACE);
    if old["sidebarWidth"].is_number() {
        new.insert("sidebarWidth".into(), old["sidebarWidth"].clone());
    }
    if let Some(is_collapsed) = old["sidebarCollapsed"].as_bool() {
        new.insert("sidebar".into(), json!(!is_collapsed));
    }
    Some(new.into())
}

fn queries(old: &Value) -> Option<Value> {
    let queries = old.as_array()?.iter();
    let good = queries.filter(|query| query["name"].is_string() && query["sql"].is_string());
    Some(good.cloned().collect())
}

/// The old app had one user for all apps. An empty name means any app.
fn user(old: &Value) -> Option<Value> {
    let (table, id) = (old["tableName"].as_str()?, old["recordId"].as_str()?);
    Some(json!({ "": { "table": table, "recordId": id } }))
}
