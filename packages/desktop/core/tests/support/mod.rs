#![allow(dead_code, clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::net::SocketAddr;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::net::TcpStream;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::{self, Message as Frame};
use tokio_tungstenite::{connect_async, MaybeTlsStream, WebSocketStream};
use tt_core::server::{Config, Device, Event, Server};

pub async fn start(config: Config) -> (Server, UnboundedReceiver<Event>) {
    let (sender, events) = unbounded_channel();
    (Server::start(config, sender).await.unwrap(), events)
}

/// Any free port, reachable only from this computer.
pub fn local() -> Config {
    Config {
        port: 0,
        local_only: true,
        ..Config::default()
    }
}

pub async fn within<T>(future: impl std::future::Future<Output = T>) -> T {
    tokio::time::timeout(Duration::from_secs(2), future)
        .await
        .expect("took more than 2 s")
}

pub async fn connected(events: &mut UnboundedReceiver<Event>) -> Device {
    match within(events.recv()).await {
        Some(Event::Connected(device)) => device,
        other => panic!("expected a connection, got {other:?}"),
    }
}

/// Plays the part of an app that uses the client library.
pub struct App {
    pub socket: WebSocketStream<MaybeTlsStream<TcpStream>>,
}

pub async fn open(
    address: SocketAddr,
    host: Option<&str>,
    origin: Option<&str>,
) -> Result<App, tungstenite::Error> {
    let mut request = format!("ws://{address}").into_client_request()?;
    if let Some(host) = host {
        request.headers_mut().insert("Host", host.parse().unwrap());
    }
    if let Some(origin) = origin {
        request
            .headers_mut()
            .insert("Origin", origin.parse().unwrap());
    }
    connect_async(request)
        .await
        .map(|(socket, _)| App { socket })
}

impl App {
    pub async fn connect(server: &Server, name: &str) -> Self {
        let mut app = open(server.address(), None, None).await.unwrap();
        app.handshake(name).await;
        app
    }

    /// Like `connect`, with more fields in the handshake.
    pub async fn connect_with(server: &Server, extra: Value) -> Self {
        let mut app = open(server.address(), None, None).await.unwrap();
        let mut payload = json!({ "appName": "App", "appVersion": "1", "platform": "ios", "dbName": "db", "schemaVersion": 1 });
        payload
            .as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        app.send(json!({ "version": 1, "id": "h", "timestamp": 1, "type": "handshake", "payload": payload })).await;
        app
    }

    pub async fn send(&mut self, message: Value) {
        self.socket
            .send(Frame::text(message.to_string()))
            .await
            .unwrap();
    }

    pub async fn handshake(&mut self, name: &str) {
        self.send(json!({
            "version": 1, "id": "h", "timestamp": 1, "type": "handshake",
            "payload": { "appName": name, "appVersion": "1", "platform": "ios", "dbName": "db", "schemaVersion": 1 }
        }))
        .await;
    }

    /// The next request that the desktop app sent.
    pub async fn request(&mut self) -> Value {
        let frame = within(self.socket.next()).await.unwrap().unwrap();
        serde_json::from_str(frame.to_text().unwrap()).unwrap()
    }

    /// Same as `request`, without a time limit.
    pub async fn request_or_wait(&mut self) -> Value {
        match self.socket.next().await {
            Some(Ok(frame)) if frame.is_text() => {
                serde_json::from_str(frame.to_text().unwrap()).unwrap()
            }
            _ => std::future::pending().await,
        }
    }

    pub async fn reply(&mut self, request: &Value, payload: Value) {
        self.send(json!({
            "version": 1, "id": "r", "timestamp": 1, "type": "response",
            "requestId": request["id"], "payload": payload
        }))
        .await;
    }
}
