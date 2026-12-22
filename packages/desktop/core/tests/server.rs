#![allow(clippy::unwrap_used, clippy::panic)]
mod support;

use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde_json::json;
use support::{connected, local, open, start, within, App};
use tokio::net::TcpListener;
use tokio::sync::mpsc::unbounded_channel;
use tokio_tungstenite::tungstenite::{Error, Message as Frame};
use tt_core::protocol::{Reply, Request};
use tt_core::server::{Config, Event, Server, StartError};

#[tokio::test]
async fn announces_apps_that_connect_and_leave() {
    let (server, mut events) = start(local()).await;
    let first = App::connect(&server, "First").await;
    let device = connected(&mut events).await;
    assert_eq!(device.handshake.app_name, "First");
    let _second = App::connect(&server, "First").await;
    let other = connected(&mut events).await;
    assert_ne!(device.id, other.id);
    assert_eq!(server.devices().len(), 2);

    drop(first);
    assert!(
        matches!(within(events.recv()).await, Some(Event::Disconnected(id)) if id == device.id)
    );
    assert_eq!(server.devices(), [other]);
}

#[tokio::test]
async fn accepts_apps_and_refuses_web_pages() {
    let (server, _events) = start(local()).await;
    let address = server.address();
    let own = format!("http://{address}");
    let port = address.port();

    for (host, origin) in [
        (None, None),
        (None, Some(own.clone())),
        (
            Some(format!("localhost:{port}")),
            Some(format!("http://localhost:{port}")),
        ),
        (
            Some(format!("[::1]:{port}")),
            Some(format!("http://[::1]:{port}")),
        ),
        (
            Some(format!("my-mac.local:{port}")),
            Some(format!("http://my-mac.local:{port}")),
        ),
    ] {
        let result = open(address, host.as_deref(), origin.as_deref()).await;
        assert!(result.is_ok(), "{host:?} {origin:?} was refused");
    }

    for (host, origin) in [
        (None, "http://evil.example".to_string()),
        (None, format!("http://localhost:{port}")),
        (None, "null".to_string()),
        // DNS rebinding: the page's own domain points to this computer
        (
            Some(format!("evil.example:{port}")),
            format!("http://evil.example:{port}"),
        ),
    ] {
        match open(address, host.as_deref(), Some(&origin)).await {
            Err(Error::Http(response)) => assert_eq!(response.status(), 403),
            _ => panic!("{host:?} {origin} was accepted"),
        }
    }
}

#[tokio::test]
async fn says_when_the_port_is_taken() {
    let other = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = other.local_addr().unwrap().port();
    for local_only in [true, false] {
        let config = Config {
            port,
            local_only,
            ..Config::default()
        };
        let result = Server::start(config, unbounded_channel().0).await;
        assert!(matches!(result, Err(StartError::PortInUse(taken)) if taken == port));
    }
}

#[tokio::test]
async fn warns_when_another_program_answers_for_localhost() {
    let other = TcpListener::bind("[::1]:0").await.unwrap();
    let port = other.local_addr().unwrap().port();
    let (server, mut events) = start(Config { port, ..local() }).await;
    assert_eq!(server.warnings().len(), 1);
    let _app = App::connect(&server, "App").await;
    connected(&mut events).await;
}

#[tokio::test]
async fn frees_the_port_when_stopped() {
    let (server, mut events) = start(local()).await;
    let port = server.address().port();
    let mut app = App::connect(&server, "App").await;
    connected(&mut events).await;

    within(server.stop()).await;
    assert!(matches!(
        within(events.recv()).await,
        Some(Event::Disconnected(_))
    ));
    assert!(!matches!(
        within(app.socket.next()).await,
        Some(Ok(Frame::Text(_)))
    ));
    start(Config { port, ..local() }).await;
}

#[tokio::test]
async fn listens_on_the_network_unless_told_otherwise() {
    let (server, _events) = start(Config {
        port: 0,
        ..Config::default()
    })
    .await;
    assert!(server.address().ip().is_unspecified());
    let (server, _events) = start(local()).await;
    assert!(server.address().ip().is_loopback());
}

#[tokio::test]
async fn drops_connections_that_never_introduce_themselves() {
    let config = Config {
        handshake_timeout: Duration::from_millis(100),
        ..local()
    };
    let (server, mut events) = start(config).await;
    let mut silent = open(server.address(), None, None).await.unwrap();
    assert!(!matches!(
        within(silent.socket.next()).await,
        Some(Ok(Frame::Text(_)))
    ));
    assert!(server.devices().is_empty());
    assert!(events.try_recv().is_err());
}

#[tokio::test]
async fn ignores_messages_it_cannot_read() {
    let (server, mut events) = start(local()).await;
    let mut app = open(server.address(), None, None).await.unwrap();
    app.socket.send(Frame::text("not json")).await.unwrap();
    app.handshake("App").await;
    connected(&mut events).await;
    app.socket.send(Frame::text("{}")).await.unwrap();
    app.socket.send(Frame::binary(vec![1, 2])).await.unwrap();
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(server.devices().len(), 1);
}

#[tokio::test]
async fn never_gives_the_same_id_twice() {
    let (first, mut events) = start(local()).await;
    let _app = App::connect(&first, "Before").await;
    let before = connected(&mut events).await;
    within(first.stop()).await;

    let (second, mut events) = start(local()).await;
    let _app = App::connect(&second, "After").await;
    assert_ne!(connected(&mut events).await.id, before.id);
}

#[tokio::test]
async fn receives_large_answers() {
    let (server, mut events) = start(local()).await;
    let mut app = App::connect(&server, "App").await;
    let device = connected(&mut events).await.id;
    let text = "x".repeat(20 * 1024 * 1024);
    let answer = async {
        let request = app.request().await;
        let rows = json!([{ "photo": text }]);
        app.reply(&request, json!({ "action": "execute_sql", "columns": ["photo"], "rows": rows, "rowCount": 1, "executionTimeMs": 1 })).await;
    };
    let sql = Request::ExecuteSql {
        sql: "select".into(),
        args: None,
    };
    let (reply, ()) = tokio::join!(server.request(device, sql), answer);
    assert!(matches!(reply, Ok(Reply::Sql(result)) if result.rows.len() == 1));
}

#[tokio::test]
async fn stops_even_if_an_app_stopped_reading() {
    let (server, mut events) = start(Config {
        request_timeout: Duration::from_millis(5),
        ..local()
    })
    .await;
    let _app = App::connect(&server, "Frozen").await;
    let device = connected(&mut events).await.id;
    for _ in 0..40 {
        let sql = Request::ExecuteSql {
            sql: "x".repeat(200_000),
            args: None,
        };
        let _ = server.request(device, sql).await;
    }
    within(server.stop()).await;
    assert!(server.devices().is_empty());
}
