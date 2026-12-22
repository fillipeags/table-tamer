#![allow(clippy::unwrap_used, clippy::panic)]
mod support;

use std::time::{Duration, Instant};

use serde_json::json;
use support::{connected, local, start, App};
use tt_core::protocol::{Reply, Request};
use tt_core::server::{Config, DeviceId, RequestError};

fn delete(table: &str) -> Request {
    Request::DeleteRecords {
        table_name: table.into(),
        record_ids: vec![],
        mark_pending: None,
    }
}

fn deleted(count: u64) -> serde_json::Value {
    json!({ "action": "delete_records", "deletedCount": count })
}

#[tokio::test]
async fn gives_each_reply_to_whoever_asked() {
    let (server, mut events) = start(local()).await;
    let mut app = App::connect(&server, "App").await;
    let id = connected(&mut events).await.id;

    let answer_backwards = async {
        let (first, second) = (app.request().await, app.request().await);
        for request in [second, first] {
            let count = if request["payload"]["tableName"] == "a" {
                1
            } else {
                2
            };
            app.reply(&request, deleted(count)).await;
        }
    };
    let (a, b, ()) = tokio::join!(
        server.request(id, delete("a")),
        server.request(id, delete("b")),
        answer_backwards
    );
    assert_eq!(a.unwrap(), Reply::RecordsDeleted { deleted_count: 1 });
    assert_eq!(b.unwrap(), Reply::RecordsDeleted { deleted_count: 2 });
    assert_eq!(server.pending_count(), 0);
}

#[tokio::test]
async fn gives_up_after_the_timeout_and_ignores_the_late_reply() {
    let (server, mut events) = start(Config {
        request_timeout: Duration::from_millis(100),
        ..local()
    })
    .await;
    let mut app = App::connect(&server, "App").await;
    let id = connected(&mut events).await.id;

    assert!(matches!(
        server.request(id, delete("a")).await,
        Err(RequestError::Timeout)
    ));
    assert_eq!(server.pending_count(), 0);

    let late = app.request().await;
    app.reply(&late, deleted(1)).await;
    let answer = async {
        let request = app.request().await;
        app.reply(&request, deleted(2)).await;
    };
    let (reply, ()) = tokio::join!(server.request(id, delete("b")), answer);
    assert_eq!(reply.unwrap(), Reply::RecordsDeleted { deleted_count: 2 });
}

#[tokio::test]
async fn fails_at_once_when_the_app_leaves() {
    let (server, mut events) = start(local()).await;
    let mut app = App::connect(&server, "App").await;
    let id = connected(&mut events).await.id;

    let started = Instant::now();
    let leave = async {
        app.request().await;
        drop(app);
    };
    let (reply, ()) = tokio::join!(server.request(id, delete("a")), leave);
    assert!(matches!(reply, Err(RequestError::Disconnected)));
    assert!(started.elapsed() < Duration::from_secs(1));
    assert_eq!(server.pending_count(), 0);
}

#[tokio::test]
async fn reports_errors_from_the_app_and_replies_it_cannot_read() {
    let (server, mut events) = start(local()).await;
    let mut app = App::connect(&server, "App").await;
    let id = connected(&mut events).await.id;

    let answer = async {
        let request = app.request().await;
        app.reply(
            &request,
            json!({ "action": "delete_records", "error": "disk full" }),
        )
        .await;
        let request = app.request().await;
        app.reply(&request, json!({ "action": "delete_records" }))
            .await;
    };
    let ask = async {
        (
            server.request(id, delete("a")).await,
            server.request(id, delete("a")).await,
        )
    };
    let ((first, second), ()) = tokio::join!(ask, answer);
    assert!(matches!(first, Err(RequestError::Device(message)) if message == "disk full"));
    assert!(matches!(second, Err(RequestError::UnexpectedReply)));
}

#[tokio::test]
async fn one_app_cannot_answer_for_another() {
    let (server, mut events) = start(Config {
        request_timeout: Duration::from_millis(200),
        ..local()
    })
    .await;
    let mut asked = App::connect(&server, "Same").await;
    let id = connected(&mut events).await.id;
    let mut other = App::connect(&server, "Same").await;
    connected(&mut events).await;

    let intrude = async {
        let request = asked.request().await;
        other.reply(&request, deleted(9)).await;
    };
    let (reply, ()) = tokio::join!(server.request(id, delete("a")), intrude);
    assert!(matches!(reply, Err(RequestError::Timeout)));
}

#[tokio::test]
async fn refuses_an_app_that_is_not_connected() {
    let (server, _events) = start(local()).await;
    let reply = server.request(DeviceId(99), delete("a")).await;
    assert!(matches!(reply, Err(RequestError::UnknownDevice)));
}
