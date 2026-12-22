//! WebSocket server that the React Native apps connect to.

use std::collections::BTreeMap;
use std::io;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use socket2::{Domain, Socket, Type};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use tokio::sync::watch;
use tokio::task::{JoinHandle, JoinSet};
use tokio_tungstenite::tungstenite::handshake::server::{
    ErrorResponse, Request as Upgrade, Response,
};
use tokio_tungstenite::tungstenite::http::{header, HeaderMap, StatusCode};
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::Message as Frame;
use tokio_tungstenite::{accept_hdr_async_with_config, WebSocketStream};
use ts_rs::TS;

use crate::lock;
use crate::protocol::{Handshake, Message, Reply, Request};
use crate::requests::Pending;

pub const DEFAULT_PORT: u16 = 8765;
const LISTEN_BACKLOG: i32 = 128;
/// How long to look for another program on the port before using it.
const PROBE_TIMEOUT: Duration = Duration::from_millis(300);
/// How long an app has to say goodbye. One that stopped reading never does.
const CLOSE_TIMEOUT: Duration = Duration::from_millis(500);
/// React Native sends each answer as a single frame, whatever its size.
const MAX_MESSAGE_BYTES: usize = 100 * 1024 * 1024;

/// Counts across restarts, so that an old id never points to another app.
static NEXT_DEVICE_ID: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone)]
pub struct Config {
    /// 0 picks any free port.
    pub port: u16,
    /// Refuse connections from other computers and physical devices.
    pub local_only: bool,
    pub handshake_timeout: Duration,
    pub request_timeout: Duration,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            port: DEFAULT_PORT,
            local_only: false,
            handshake_timeout: Duration::from_secs(10),
            request_timeout: Duration::from_secs(10),
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum StartError {
    #[error("Port {0} is already in use by another program")]
    PortInUse(u16),
    #[error("Could not open port {port}: {source}")]
    Io { port: u16, source: io::Error },
}

#[derive(Debug, thiserror::Error)]
pub enum RequestError {
    #[error("The app took too long to answer")]
    Timeout,
    #[error("The app disconnected before answering")]
    Disconnected,
    #[error("This app is no longer connected")]
    UnknownDevice,
    #[error("{0}")]
    Device(String),
    #[error("The app sent an answer that Table Tamer does not understand")]
    UnexpectedReply,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DeviceId(pub u64);

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Device {
    pub id: DeviceId,
    pub handshake: Handshake,
    #[ts(type = "string")]
    pub address: SocketAddr,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    Connected(Device),
    Disconnected(DeviceId),
}

struct Connection {
    device: Device,
    outgoing: UnboundedSender<Frame>,
}

struct Shared {
    config: Config,
    events: UnboundedSender<Event>,
    connections: Mutex<BTreeMap<DeviceId, Connection>>,
    pending: Pending,
}

impl Shared {
    fn connections(&self) -> MutexGuard<'_, BTreeMap<DeviceId, Connection>> {
        lock(&self.connections)
    }
}

pub struct Server {
    shared: Arc<Shared>,
    address: SocketAddr,
    warnings: Vec<String>,
    shutdown: watch::Sender<bool>,
    listeners: Mutex<Vec<JoinHandle<()>>>,
}

impl Server {
    pub async fn start(config: Config, events: UnboundedSender<Event>) -> Result<Self, StartError> {
        let (v4, v6) = if config.local_only {
            (Ipv4Addr::LOCALHOST, Ipv6Addr::LOCALHOST)
        } else {
            (Ipv4Addr::UNSPECIFIED, Ipv6Addr::UNSPECIFIED)
        };

        if is_answering((Ipv4Addr::LOCALHOST, config.port).into()).await {
            return Err(StartError::PortInUse(config.port));
        }
        let main = listen((v4, config.port).into()).map_err(|source| match source.kind() {
            io::ErrorKind::AddrInUse => StartError::PortInUse(config.port),
            _ => StartError::Io {
                port: config.port,
                source,
            },
        })?;
        let address = main.local_addr().map_err(|source| StartError::Io {
            port: config.port,
            source,
        })?;

        let mut warnings = Vec::new();
        let mut sockets = vec![main];
        let port = address.port();
        if is_answering((Ipv6Addr::LOCALHOST, port).into()).await {
            warnings.push(format!(
                "Another program uses port {port} on IPv6. Apps that connect to \"localhost\" may \
                 not find Table Tamer: use 127.0.0.1 instead."
            ));
        } else if let Ok(socket) = listen((v6, port).into()) {
            // Without IPv6 on this computer there is nothing to listen to, and nothing to warn about
            sockets.push(socket);
        }

        let shared = Arc::new(Shared {
            config,
            events,
            connections: Mutex::default(),
            pending: Pending::default(),
        });
        let (shutdown, _) = watch::channel(false);
        let listeners = sockets
            .into_iter()
            .map(|socket| tokio::spawn(accept(socket, shared.clone(), shutdown.subscribe())))
            .collect();
        let listeners = Mutex::new(listeners);
        Ok(Self {
            shared,
            address,
            warnings,
            shutdown,
            listeners,
        })
    }

    pub fn address(&self) -> SocketAddr {
        self.address
    }

    /// Problems that do not prevent the server from working.
    pub fn warnings(&self) -> &[String] {
        &self.warnings
    }

    pub fn devices(&self) -> Vec<Device> {
        self.shared
            .connections()
            .values()
            .map(|connection| connection.device.clone())
            .collect()
    }

    pub fn device(&self, id: DeviceId) -> Option<Device> {
        self.shared
            .connections()
            .get(&id)
            .map(|connection| connection.device.clone())
    }

    pub async fn request(&self, device: DeviceId, request: Request) -> Result<Reply, RequestError> {
        let message = Message::request(request);
        let Message::Request { ref envelope, .. } = message else {
            return Err(RequestError::UnexpectedReply);
        };
        let mut waiting = self.shared.pending.wait_for(device, envelope.id.clone());

        {
            // Looked up after `wait_for`, so that a device leaving now still cancels the wait
            let connections = self.shared.connections();
            let connection = connections
                .get(&device)
                .ok_or(RequestError::UnknownDevice)?;
            let json =
                serde_json::to_string(&message).map_err(|_| RequestError::UnexpectedReply)?;
            let _ = connection.outgoing.send(Frame::text(json));
        }

        let payload = tokio::time::timeout(self.shared.config.request_timeout, &mut waiting.reply)
            .await
            .map_err(|_| RequestError::Timeout)?
            .map_err(|_| RequestError::Disconnected)?;
        match Reply::parse(payload) {
            Ok(Reply::Error { error, .. }) => Err(RequestError::Device(error)),
            Ok(reply) => Ok(reply),
            Err(_) => Err(RequestError::UnexpectedReply),
        }
    }

    pub fn pending_count(&self) -> usize {
        self.shared.pending.len()
    }

    /// Closes every connection and frees the port.
    pub async fn stop(&self) {
        let _ = self.shutdown.send(true);
        let listeners = std::mem::take(&mut *lock(&self.listeners));
        for listener in listeners {
            let _ = listener.await;
        }
    }
}

/// The operating system may let two programs share a port on different addresses, without any
/// error. Asking is the only way to know that somebody else would get the connections.
async fn is_answering(address: SocketAddr) -> bool {
    address.port() != 0
        && matches!(
            tokio::time::timeout(PROBE_TIMEOUT, TcpStream::connect(address)).await,
            Ok(Ok(_))
        )
}

fn listen(address: SocketAddr) -> io::Result<TcpListener> {
    let socket = Socket::new(Domain::for_address(address), Type::STREAM, None)?;
    if address.is_ipv6() {
        socket.set_only_v6(true)?;
    }
    // Lets the server restart right away. On Windows this option means sharing the port.
    #[cfg(unix)]
    socket.set_reuse_address(true)?;
    socket.set_nonblocking(true)?;
    socket.bind(&address.into())?;
    socket.listen(LISTEN_BACKLOG)?;
    TcpListener::from_std(socket.into())
}

async fn accept(listener: TcpListener, shared: Arc<Shared>, mut shutdown: watch::Receiver<bool>) {
    let mut connections = JoinSet::new();
    loop {
        tokio::select! {
            _ = shutdown.changed() => break,
            accepted = listener.accept() => match accepted {
                Ok((stream, address)) => {
                    connections.spawn(serve(stream, address, shared.clone(), shutdown.clone()));
                }
                // For example, too many open files: wait instead of spinning
                Err(_) => tokio::time::sleep(Duration::from_millis(100)).await,
            },
            Some(_) = connections.join_next() => {}
        }
    }
    drop(listener);
    while connections.join_next().await.is_some() {}
}

async fn serve(
    stream: TcpStream,
    address: SocketAddr,
    shared: Arc<Shared>,
    mut shutdown: watch::Receiver<bool>,
) {
    let introduction = tokio::time::timeout(shared.config.handshake_timeout, introduce(stream));
    let (mut socket, handshake) = tokio::select! {
        _ = shutdown.changed() => return,
        result = introduction => match result {
            Ok(Some(introduced)) => introduced,
            _ => return,
        },
    };

    let id = DeviceId(NEXT_DEVICE_ID.fetch_add(1, Ordering::Relaxed));
    let device = Device {
        id,
        handshake,
        address,
    };
    let (outgoing, mut queue) = unbounded_channel();
    shared.connections().insert(
        id,
        Connection {
            device: device.clone(),
            outgoing,
        },
    );
    let _ = shared.events.send(Event::Connected(device));

    tokio::select! {
        _ = shutdown.changed() => {
            let _ = tokio::time::timeout(CLOSE_TIMEOUT, socket.close(None)).await;
        }
        () = exchange(&mut socket, &mut queue, &shared, id) => {}
    }

    shared.connections().remove(&id);
    shared.pending.abandon(id);
    let _ = shared.events.send(Event::Disconnected(id));
}

/// Opens the WebSocket and waits for the app to say who it is.
async fn introduce(stream: TcpStream) -> Option<(WebSocketStream<TcpStream>, Handshake)> {
    let limits = WebSocketConfig::default()
        .max_message_size(Some(MAX_MESSAGE_BYTES))
        .max_frame_size(Some(MAX_MESSAGE_BYTES));
    let accepted = accept_hdr_async_with_config(stream, refuse_web_pages, Some(limits)).await;
    let mut socket = accepted.ok()?;
    while let Some(Ok(frame)) = socket.next().await {
        if let Some(Message::Handshake { payload, .. }) = read(&frame) {
            return Some((socket, payload));
        }
    }
    None
}

/// Carries messages both ways until the app leaves.
async fn exchange(
    socket: &mut WebSocketStream<TcpStream>,
    queue: &mut UnboundedReceiver<Frame>,
    shared: &Shared,
    id: DeviceId,
) {
    loop {
        tokio::select! {
            Some(frame) = queue.recv() => {
                if socket.send(frame).await.is_err() {
                    return;
                }
            }
            frame = socket.next() => match frame {
                Some(Ok(frame)) => {
                    if let Some(Message::Response { request_id, payload, .. }) = read(&frame) {
                        shared.pending.resolve(id, request_id, payload);
                    }
                }
                _ => return,
            },
        }
    }
}

fn read(frame: &Frame) -> Option<Message> {
    match frame {
        Frame::Text(text) => serde_json::from_str(text).ok(),
        _ => None,
    }
}

#[allow(clippy::result_large_err)] // The type comes from tungstenite
fn refuse_web_pages(request: &Upgrade, response: Response) -> Result<Response, ErrorResponse> {
    if is_allowed(request.headers()) {
        return Ok(response);
    }
    let mut refusal = ErrorResponse::new(None);
    *refusal.status_mut() = StatusCode::FORBIDDEN;
    Err(refusal)
}

/// Browsers always send the page's address in `Origin`. React Native sends the address of this
/// server instead, so anything else is a web page. A page can still point its own domain to this
/// computer, and that is why the host must also be a name that only the local network can give.
fn is_allowed(headers: &HeaderMap) -> bool {
    let Some(origin) = headers.get(header::ORIGIN) else {
        return true;
    };
    let (Ok(origin), Some(Ok(host))) = (
        origin.to_str(),
        headers.get(header::HOST).map(|host| host.to_str()),
    ) else {
        return false;
    };
    let origin_host = origin.split_once("://").map(|(_, host)| host);
    origin_host.is_some_and(|origin| origin.eq_ignore_ascii_case(host)) && is_local_name(host)
}

fn is_local_name(host: &str) -> bool {
    if host.parse::<SocketAddr>().is_ok() {
        return true;
    }
    let name = match host.rsplit_once(':') {
        Some((name, port)) if port.bytes().all(|byte| byte.is_ascii_digit()) => name,
        _ => host,
    };
    let unbracketed = name.trim_start_matches('[').trim_end_matches(']');
    unbracketed.parse::<IpAddr>().is_ok()
        || !name.contains('.')
        || name.to_ascii_lowercase().ends_with(".local")
}
