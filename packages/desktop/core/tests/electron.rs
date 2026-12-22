#![allow(clippy::unwrap_used)]

use std::fs;
use std::path::Path;

use rusty_leveldb::{Options, DB};
use serde_json::{json, Value};
use tt_core::electron::import;
use tt_core::store::{Key, Store};

/// Writes what Chromium would: the origin, the name, and one byte that tells the encoding.
fn write(dir: &Path, values: &[(&str, Value)], is_wide: bool) {
    let mut db = DB::open(dir.join("Local Storage/leveldb"), Options::default()).unwrap();
    for (name, value) in values {
        let mut key = b"_file://\0\x01".to_vec();
        key.extend(name.as_bytes());
        let text = value.to_string();
        let bytes = if is_wide {
            let units = text.encode_utf16().flat_map(u16::to_le_bytes);
            [0].into_iter().chain(units).collect()
        } else {
            let letters = text.chars().map(|letter| letter as u32 as u8);
            [1].into_iter().chain(letters).collect::<Vec<u8>>()
        };
        db.put(&key, &bytes).unwrap();
    }
    db.close().unwrap();
}

fn old_values() -> Vec<(&'static str, Value)> {
    vec![
        (
            "table-tamer-settings",
            json!({ "accentColor": "#ff0000", "bgColor": "#0c0e14", "surfaceColor": "#222222", "sidebarWidth": 300, "sidebarCollapsed": true }),
        ),
        (
            "table-tamer-saved-queries",
            json!([
                { "id": "q1", "name": "Relatório", "sql": "select 1", "createdAt": 1, "updatedAt": 2 },
                { "id": "q2", "name": "without sql" },
            ]),
        ),
        (
            "table-tamer-user-info-config",
            json!({ "tableName": "users", "recordId": "u1" }),
        ),
    ]
}

#[test]
fn brings_what_the_electron_app_saved() {
    for is_wide in [false, true] {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), &old_values(), is_wide);
        let store = Store::open(dir.path().join("new"));
        import(dir.path(), &store).unwrap();
        assert_eq!(
            store.get::<Value>(Key::Settings),
            json!({ "accent": "#ff0000", "surface": "#222222", "sidebarWidth": 300, "sidebar": false })
        );
        assert_eq!(
            store.get::<Value>(Key::SavedQueries),
            json!([{ "id": "q1", "name": "Relatório", "sql": "select 1", "createdAt": 1, "updatedAt": 2 }])
        );
        assert_eq!(
            store.get::<Value>(Key::User),
            json!({ "": { "table": "users", "recordId": "u1" } })
        );
    }
}

#[test]
fn keeps_what_is_already_saved_here() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), &old_values(), false);
    let store = Store::open(dir.path().join("new"));
    store.set(Key::SavedQueries, &json!([])).unwrap();
    import(dir.path(), &store).unwrap();
    assert_eq!(store.get::<Value>(Key::SavedQueries), json!([]));
    assert_eq!(store.get::<Value>(Key::Settings)["sidebarWidth"], 300);
}

#[test]
fn leaves_the_original_as_it_was() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), &old_values(), false);
    let original = dir.path().join("Local Storage/leveldb");
    let read = || {
        let mut files: Vec<_> = fs::read_dir(&original)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .map(|path| (path.clone(), fs::read(path).unwrap()))
            .collect();
        files.sort();
        files
    };
    let before = read();
    import(dir.path(), &Store::open(dir.path().join("new"))).unwrap();
    assert_eq!(read(), before);
}

#[test]
fn does_nothing_without_the_old_app_and_tells_when_it_cannot_read() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path().join("new"));
    import(dir.path(), &store).unwrap();
    assert!(!dir.path().join("new").exists());

    let old = dir.path().join("Local Storage/leveldb");
    fs::create_dir_all(&old).unwrap();
    fs::write(old.join("CURRENT"), "MANIFEST-000009\n").unwrap();
    assert!(import(dir.path(), &store).is_err());
}
