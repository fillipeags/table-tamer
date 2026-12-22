//! Requests waiting for their reply.

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};

use serde_json::Value;
use tokio::sync::oneshot;

use crate::lock;
use crate::server::DeviceId;

type Key = (DeviceId, String);

#[derive(Debug, Default)]
pub(crate) struct Pending(Mutex<HashMap<Key, oneshot::Sender<Value>>>);

impl Pending {
    /// Starts waiting. The request is forgotten when the returned value is dropped.
    pub fn wait_for(&self, device: DeviceId, request_id: String) -> Waiting<'_> {
        let (sender, reply) = oneshot::channel();
        let key = (device, request_id);
        self.lock().insert(key.clone(), sender);
        Waiting {
            pending: self,
            key,
            reply,
        }
    }

    /// Late replies, and replies from another device, find nobody waiting and are dropped.
    pub fn resolve(&self, device: DeviceId, request_id: String, payload: Value) {
        if let Some(sender) = self.lock().remove(&(device, request_id)) {
            let _ = sender.send(payload);
        }
    }

    /// Everyone who waits for this device is told at once that it left.
    pub fn abandon(&self, device: DeviceId) {
        self.lock()
            .retain(|(waiting_for, _), _| *waiting_for != device);
    }

    pub fn len(&self) -> usize {
        self.lock().len()
    }

    fn lock(&self) -> MutexGuard<'_, HashMap<Key, oneshot::Sender<Value>>> {
        lock(&self.0)
    }
}

pub(crate) struct Waiting<'a> {
    pending: &'a Pending,
    key: Key,
    pub reply: oneshot::Receiver<Value>,
}

impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        self.pending.lock().remove(&self.key);
    }
}
