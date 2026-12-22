pub mod data;
pub mod electron;
pub mod export;
pub mod protocol;
mod requests;
pub mod server;
mod sql;
pub mod store;

use std::sync::{Mutex, MutexGuard, PoisonError};

/// A panic while holding one of these locks leaves nothing half done, so the data is still good.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}
