#![allow(clippy::unwrap_used)]

use std::collections::BTreeMap;
use std::fs;
use std::sync::Arc;
use std::thread;

use tt_core::store::{Key, Store};

type Settings = BTreeMap<String, u32>;

fn settings(size: u32) -> Settings {
    BTreeMap::from([("fontSize".to_string(), size)])
}

#[test]
fn keeps_what_was_saved() {
    let dir = tempfile::tempdir().unwrap();
    // The folder does not exist on the first run
    let path = dir.path().join("new").join("folder");
    Store::open(path.clone())
        .set(Key::Settings, &settings(12))
        .unwrap();
    let store = Store::open(path);
    assert_eq!(store.get::<Settings>(Key::Settings), settings(12));
    assert_eq!(
        store.get::<Vec<String>>(Key::SavedQueries),
        Vec::<String>::new()
    );
}

#[test]
fn starts_over_from_a_damaged_file_and_keeps_a_copy() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("settings.json"), "{ half").unwrap();
    let store = Store::open(dir.path().into());
    assert_eq!(store.get::<Settings>(Key::Settings), Settings::new());
    assert_eq!(
        fs::read_to_string(dir.path().join("settings.broken.json")).unwrap(),
        "{ half"
    );

    store.set(Key::Settings, &settings(1)).unwrap();
    assert_eq!(store.get::<Settings>(Key::Settings), settings(1));
}

#[test]
fn a_reader_never_sees_half_a_file() {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(dir.path().into()));
    store.set(Key::Settings, &settings(0)).unwrap();
    let writers: Vec<_> = (0..4)
        .map(|size| {
            let store = store.clone();
            thread::spawn(move || {
                (0..25).for_each(|_| store.set(Key::Settings, &settings(size)).unwrap());
            })
        })
        .collect();
    for _ in 0..100 {
        assert_eq!(store.get::<Settings>(Key::Settings).len(), 1);
    }
    writers
        .into_iter()
        .for_each(|writer| writer.join().unwrap());
    let files: Vec<_> = fs::read_dir(dir.path())
        .unwrap()
        .map(|file| file.unwrap().file_name())
        .collect();
    assert_eq!(files, ["settings.json"]);
}

#[test]
fn says_when_it_cannot_save() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("file");
    fs::write(&file, "").unwrap();
    let error = Store::open(file).set(Key::User, &1).unwrap_err();
    assert!(error.to_string().contains("user.json"));
}

#[test]
fn reading_as_another_type_keeps_the_file() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path().into());
    store.set(Key::Settings, &settings(12)).unwrap();
    assert_eq!(store.get::<Vec<u32>>(Key::Settings), Vec::<u32>::new());
    assert_eq!(store.get::<Settings>(Key::Settings), settings(12));
}
