//! Settings, saved queries, history and user, each in its own JSON file.

use std::fs;
use std::io::{self, Write};
use std::path::PathBuf;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tempfile::NamedTempFile;
use ts_rs::TS;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Key {
    Settings,
    SavedQueries,
    History,
    User,
}

impl Key {
    fn name(self) -> &'static str {
        match self {
            Self::Settings => "settings",
            Self::SavedQueries => "saved-queries",
            Self::History => "history",
            Self::User => "user",
        }
    }
}

#[derive(Debug, thiserror::Error)]
#[error("Could not save {file}: {source}")]
pub struct StoreError {
    file: String,
    source: io::Error,
}

#[derive(Debug)]
pub struct Store {
    dir: PathBuf,
}

impl Store {
    pub fn open(dir: PathBuf) -> Self {
        Self { dir }
    }

    pub fn has(&self, key: Key) -> bool {
        self.dir.join(format!("{}.json", key.name())).exists()
    }

    /// The saved value, or the default one. A file that is not JSON is set aside, never deleted.
    /// One that is JSON of another type stays, because the rest of it may be good.
    pub fn get<T: DeserializeOwned + Default>(&self, key: Key) -> T {
        let path = self.dir.join(format!("{}.json", key.name()));
        let Ok(json) = fs::read(&path) else {
            return T::default();
        };
        let Ok(value) = serde_json::from_slice::<Value>(&json) else {
            let _ = fs::rename(&path, self.dir.join(format!("{}.broken.json", key.name())));
            return T::default();
        };
        serde_json::from_value(value).unwrap_or_default()
    }

    pub fn set<T: Serialize>(&self, key: Key, value: &T) -> Result<(), StoreError> {
        let file = format!("{}.json", key.name());
        self.write(&file, value)
            .map_err(|source| StoreError { file, source })
    }

    /// Written aside and then renamed, so that a crash leaves the previous version.
    fn write<T: Serialize>(&self, file: &str, value: &T) -> io::Result<()> {
        fs::create_dir_all(&self.dir)?;
        let mut temporary = NamedTempFile::new_in(&self.dir)?;
        temporary.write_all(&serde_json::to_vec_pretty(value)?)?;
        temporary.as_file().sync_all()?;
        temporary.persist(self.dir.join(file))?;
        Ok(())
    }
}
