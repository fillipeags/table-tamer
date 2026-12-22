#![allow(clippy::unwrap_used, clippy::panic)]
mod support;

use rusqlite::types::ValueRef;
use rusqlite::Connection;
use serde_json::{json, Map, Value};
use support::{connected, local, start, App};
use tt_core::data::{Data, DataError, Filter, FilterOp, PageQuery, Sort};
use tt_core::export::{export_rows, Format};
use tt_core::protocol::Direction;
use tt_core::server::DeviceId;

fn database() -> Connection {
    let db = Connection::open_in_memory().unwrap();
    // WatermelonDB declares columns without a type
    db.execute_batch(
        r#"create table items ("id" primary key, "title", "km", "done", "a""b");
           insert into items values
             ('a', 'O''Brien', 9, 1, 'x'), ('b', '100%', 10, 0, 'x'), ('c', 'a_b', 10, 1, 'x'),
             ('d', '', 2.5, 0, 'x'), ('e', null, null, 0, 'x'), ('f', 'aXb', 10, 1, 'x');
           create table pairs (k primary key, v) without rowid;
           insert into pairs values ('z', 1), ('y', 2);"#,
    )
    .unwrap();
    db
}

fn select(db: &Connection, sql: &str) -> Result<Vec<Value>, rusqlite::Error> {
    let mut statement = db.prepare(sql)?;
    let names: Vec<String> = statement.column_names().map(String::from).collect();
    let rows = statement.query_map([], |row| {
        let mut object = Map::new();
        for (index, name) in names.iter().enumerate() {
            let value = match row.get_ref(index)? {
                ValueRef::Integer(number) => json!(number),
                ValueRef::Real(number) => json!(number),
                ValueRef::Text(text) => json!(String::from_utf8_lossy(text)),
                _ => Value::Null,
            };
            object.insert(name.clone(), value);
        }
        Ok(Value::Object(object))
    })?;
    rows.collect()
}

/// Answers like a client that has a real SQLite, and keeps every request it got.
async fn answer(mut app: App, db: Connection, requests: tokio::sync::mpsc::UnboundedSender<Value>) {
    loop {
        let request = app.request_or_wait().await;
        let payload = request["payload"].clone();
        let action = payload["action"].as_str().unwrap().to_string();
        let mut reply = match action.as_str() {
            "execute_sql" => match select(&db, payload["sql"].as_str().unwrap()) {
                Ok(rows) => {
                    let columns = rows
                        .first()
                        .map(|row| row.as_object().unwrap().keys().cloned().collect::<Vec<_>>());
                    json!({ "columns": columns.unwrap_or_default(), "rowCount": rows.len(), "rows": rows, "executionTimeMs": 1 })
                }
                Err(error) => json!({ "error": error.to_string() }),
            },
            "get_schema" => json!({ "tableName": payload["tableName"], "columns": [
                column("id", "string"), column("title", "string"), column("km", "number"), column("done", "boolean"), column("a\"b", "string"), column("k", "string"),
            ] }),
            "get_table_list" => json!({ "tables": [{ "name": "items", "recordCount": 6 }] }),
            "update_record" => json!({ "success": true }),
            "delete_records" => json!({ "deletedCount": 1 }),
            other => panic!("unexpected {other}"),
        };
        reply["action"] = json!(action);
        app.reply(&request, reply).await;
        let _ = requests.send(payload);
    }
}

fn column(name: &str, kind: &str) -> Value {
    json!({ "name": name, "type": kind, "isOptional": true, "isIndexed": false })
}

struct Fixture {
    server: tt_core::server::Server,
    data: Data,
    device: DeviceId,
    requests: tokio::sync::mpsc::UnboundedReceiver<Value>,
    events: tokio::sync::mpsc::UnboundedReceiver<tt_core::server::Event>,
}

async fn fixture(read_only: bool, capabilities: &[&str]) -> Fixture {
    let (server, mut events) = start(local()).await;
    let (device, requests) = attach(&server, &mut events, read_only, capabilities).await;
    Fixture {
        server,
        data: Data::default(),
        device,
        requests,
        events,
    }
}

async fn attach(
    server: &tt_core::server::Server,
    events: &mut tokio::sync::mpsc::UnboundedReceiver<tt_core::server::Event>,
    read_only: bool,
    capabilities: &[&str],
) -> (DeviceId, tokio::sync::mpsc::UnboundedReceiver<Value>) {
    let app = App::connect_with(
        server,
        json!({ "readOnly": read_only, "capabilities": capabilities }),
    )
    .await;
    let device = connected(events).await.id;
    let (sender, requests) = tokio::sync::mpsc::unbounded_channel();
    tokio::spawn(answer(app, database(), sender));
    (device, requests)
}

impl Fixture {
    async fn ids(&self, query: PageQuery) -> String {
        let page = self
            .data
            .page(&self.server, self.device, query)
            .await
            .unwrap();
        assert_eq!(page.total as usize, page.rows.len());
        page.rows
            .iter()
            .map(|row| row["id"].as_str().unwrap())
            .collect()
    }

    /// Requests since the last call, as `action` or the start of the SQL.
    fn sent(&mut self) -> Vec<String> {
        let mut sent = Vec::new();
        while let Ok(request) = self.requests.try_recv() {
            let text = request["sql"]
                .as_str()
                .or(request["action"].as_str())
                .unwrap();
            sent.push(text.split(" FROM").next().unwrap().to_string());
        }
        sent
    }
}

fn items() -> PageQuery {
    PageQuery {
        table: "items".into(),
        offset: 0,
        limit: 50,
        sort: None,
        filters: vec![],
    }
}

fn filtered(column: &str, op: FilterOp, value: Value) -> PageQuery {
    PageQuery {
        filters: vec![Filter {
            column: column.into(),
            op,
            value,
        }],
        ..items()
    }
}

#[tokio::test]
async fn filters_return_the_right_rows() {
    use FilterOp::*;
    let f = fixture(false, &[]).await;
    for (column, op, value, expected) in [
        ("title", Equals, json!("O'Brien"), "a"),
        ("title", Equals, json!(""), "d"),
        ("title", Equals, json!(null), "e"),
        ("title", NotEquals, json!("O'Brien"), "bcdef"),
        ("title", Contains, json!("%"), "b"),
        ("title", Contains, json!("a_b"), "c"),
        ("title", Contains, json!("BRI"), "a"),
        ("title", Contains, json!("\\"), ""),
        ("title", StartsWith, json!("a"), "cf"),
        ("title", IsNull, json!(null), "e"),
        ("title", IsNotNull, json!(null), "abcdf"),
        ("km", Equals, json!("10"), "bcf"),
        ("km", Equals, json!(9), "a"),
        ("km", GreaterThan, json!("9"), "bcf"),
        ("km", LessThan, json!(9.5), "ad"),
        ("km", Contains, json!("1"), "bcf"),
        ("done", Equals, json!("true"), "acf"),
        ("done", Equals, json!(false), "bde"),
        ("a\"b", Equals, json!("x"), "abcdef"),
        ("title", Equals, json!("nul\0byte"), ""),
    ] {
        let label = format!("{column} {op:?} {value}");
        assert_eq!(
            f.ids(filtered(column, op, value)).await,
            expected,
            "{label}"
        );
    }
    let both = PageQuery {
        filters: [
            filtered("km", Equals, json!(10)),
            filtered("title", StartsWith, json!("a")),
        ]
        .into_iter()
        .flat_map(|query| query.filters)
        .collect(),
        ..items()
    };
    assert_eq!(f.ids(both).await, "cf");
}

#[tokio::test]
async fn refuses_filters_that_make_no_sense() {
    let f = fixture(false, &[]).await;
    let bad_number = f
        .data
        .page(
            &f.server,
            f.device,
            filtered("km", FilterOp::Equals, json!("abc")),
        )
        .await;
    assert!(matches!(bad_number, Err(DataError::InvalidValue { column, .. }) if column == "km"));
}

#[tokio::test]
async fn sorts_and_keeps_ties_in_a_fixed_order() {
    let f = fixture(false, &[]).await;
    let by_km = |direction| PageQuery {
        sort: Some(Sort {
            column: "km".into(),
            direction,
        }),
        ..items()
    };
    assert_eq!(f.ids(by_km(Direction::Asc)).await, "edabcf");
    assert_eq!(f.ids(by_km(Direction::Desc)).await, "bcfade");
}

#[tokio::test]
async fn reads_tables_without_rowid() {
    let f = fixture(false, &[]).await;
    let query = PageQuery {
        table: "pairs".into(),
        ..items()
    };
    let page = f.data.page(&f.server, f.device, query).await.unwrap();
    assert_eq!((page.rows.len(), page.total), (2, 2));
}

#[tokio::test]
async fn reports_errors_from_the_database() {
    let f = fixture(false, &[]).await;
    let query = PageQuery {
        table: "nope".into(),
        ..items()
    };
    let error = f.data.page(&f.server, f.device, query).await.unwrap_err();
    assert!(error.to_string().contains("nope"));
}

#[tokio::test]
async fn an_empty_page_still_has_columns() {
    let f = fixture(false, &[]).await;
    let page = f
        .data
        .page(
            &f.server,
            f.device,
            filtered("title", FilterOp::Equals, json!("none")),
        )
        .await
        .unwrap();
    assert_eq!(page.columns[..3], ["id", "title", "km"]);
}

#[tokio::test]
async fn never_asks_for_more_than_500_rows() {
    let mut f = fixture(false, &[]).await;
    f.data
        .page(
            &f.server,
            f.device,
            PageQuery {
                limit: 9999,
                ..items()
            },
        )
        .await
        .unwrap();
    let mut asked = vec![];
    while let Ok(request) = f.requests.try_recv() {
        asked.push(request["sql"].as_str().unwrap_or_default().to_string());
    }
    assert!(
        asked.iter().any(|sql| sql.contains("LIMIT 500 OFFSET 0")),
        "{asked:?}"
    );
}

#[tokio::test]
async fn counts_once_until_something_changes() {
    let mut f = fixture(false, &[]).await;
    let page = |offset| PageQuery {
        offset,
        limit: 2,
        ..items()
    };
    let first = f.data.page(&f.server, f.device, page(0)).await.unwrap();
    assert_eq!((first.rows.len(), first.total), (2, 6));
    f.sent();

    f.data.page(&f.server, f.device, page(2)).await.unwrap();
    assert_eq!(f.sent(), ["SELECT *"]);

    f.data.invalidate(f.device, "items");
    f.data.page(&f.server, f.device, page(2)).await.unwrap();
    assert!(f.sent().contains(&"SELECT COUNT(*) AS total".to_string()));

    f.data
        .delete(&f.server, f.device, "items", vec!["a".into()], false)
        .await
        .unwrap();
    f.sent();
    f.data.page(&f.server, f.device, page(0)).await.unwrap();
    assert!(f.sent().contains(&"SELECT COUNT(*) AS total".to_string()));

    f.data
        .run_sql(
            &f.server,
            f.device,
            "delete from items where id = 'zz'".into(),
        )
        .await
        .unwrap();
    f.sent();
    f.data.page(&f.server, f.device, page(0)).await.unwrap();
    assert!(f.sent().contains(&"SELECT COUNT(*) AS total".to_string()));
}

#[tokio::test]
async fn devices_do_not_share_counts() {
    let mut f = fixture(false, &[]).await;
    let (other, mut requests) = attach(&f.server, &mut f.events, false, &[]).await;
    f.data.page(&f.server, f.device, items()).await.unwrap();
    f.data.page(&f.server, other, items()).await.unwrap();
    let mut counted = false;
    while let Ok(request) = requests.try_recv() {
        counted |= request["sql"]
            .as_str()
            .is_some_and(|sql| sql.contains("COUNT"));
    }
    assert!(counted);

    f.sent();
    f.data.forget(f.device);
    f.data.page(&f.server, f.device, items()).await.unwrap();
    assert!(f.sent().contains(&"SELECT COUNT(*) AS total".to_string()));
}

#[tokio::test]
async fn the_table_list_refreshes_the_counts() {
    let mut f = fixture(false, &[]).await;
    assert_eq!(
        f.data.tables(&f.server, f.device).await.unwrap()[0].record_count,
        6
    );
    f.sent();
    f.data.page(&f.server, f.device, items()).await.unwrap();
    assert_eq!(f.sent(), ["SELECT *"]);
}

#[tokio::test]
async fn sends_numbers_as_numbers_even_to_old_clients() {
    let mut f = fixture(false, &[]).await;
    f.data
        .update(&f.server, f.device, "items", "a", "km", json!("9.5"), false)
        .await
        .unwrap();
    let mut updates = vec![];
    while let Ok(request) = f.requests.try_recv() {
        updates.extend((request["action"] == "update_record").then_some(request));
    }
    assert_eq!(
        updates,
        [json!({
            "action": "update_record", "tableName": "items", "recordId": "a", "column": "km", "value": 9.5
        })]
    );

    let error = f
        .data
        .update(&f.server, f.device, "items", "a", "km", json!("abc"), false)
        .await;
    assert!(matches!(error, Err(DataError::InvalidValue { .. })));
}

#[tokio::test]
async fn read_only_apps_are_never_asked_to_write() {
    let mut f = fixture(true, &["mark-pending"]).await;
    let update = f
        .data
        .update(&f.server, f.device, "items", "a", "km", json!(1), false)
        .await;
    let delete = f
        .data
        .delete(&f.server, f.device, "items", vec!["a".into()], false)
        .await;
    assert!(matches!(update, Err(DataError::ReadOnly)));
    assert!(matches!(delete, Err(DataError::ReadOnly)));
    assert!(f.sent().is_empty());
}

#[tokio::test]
async fn marking_as_pending_needs_a_client_that_can() {
    let old = fixture(false, &[]).await;
    let result = old
        .data
        .delete(&old.server, old.device, "items", vec!["a".into()], true)
        .await;
    assert!(matches!(result, Err(DataError::NeedsNewerClient)));

    let mut new = fixture(false, &["mark-pending"]).await;
    new.data
        .delete(&new.server, new.device, "items", vec!["a".into()], true)
        .await
        .unwrap();
    assert_eq!(new.requests.try_recv().unwrap()["markPending"], true);
}

async fn typed(f: &Fixture, sql: &str) -> Result<tt_core::protocol::SqlResult, DataError> {
    f.data.run_sql(&f.server, f.device, sql.into()).await
}

/// Clients up to 0.6 run whatever does not start with SELECT, PRAGMA or EXPLAIN as a write, and answer without rows.
#[tokio::test]
async fn old_clients_answer_the_rows_of_every_read() {
    let mut f = fixture(false, &[]).await;
    for sql in [
        "with x as (select id from items) select * from x; ",
        "-- all of them\n/* yes; all */ select id from items",
        "WITH x AS (select id from items) select * from x -- the end",
        "values (1), (2), (3), (4), (5), (6)",
    ] {
        assert_eq!(typed(&f, sql).await.unwrap().row_count, 6, "{sql}");
    }
    let sent: Vec<Value> = std::iter::from_fn(|| f.requests.try_recv().ok()).collect();
    assert_eq!(sent.len(), 4);
    assert!(sent.iter().all(|item| item["sql"]
        .as_str()
        .unwrap()
        .to_uppercase()
        .starts_with("SELECT")));
}

#[tokio::test]
async fn old_clients_still_get_a_write_that_starts_with_with() {
    let mut f = fixture(false, &[]).await;
    let sql = "with x as (select 1) delete from items where id in (select * from x)";
    typed(&f, sql).await.unwrap();
    let sent: Vec<Value> = std::iter::from_fn(|| f.requests.try_recv().ok()).collect();
    assert_eq!(sent.last().unwrap()["sql"], sql);
}

#[tokio::test]
async fn new_clients_get_the_text_as_it_is() {
    let mut f = fixture(false, &["sql-args"]).await;
    let sql = "-- all\nwith x as (select id from items) select * from x";
    assert_eq!(typed(&f, sql).await.unwrap().row_count, 6);
    assert_eq!(f.requests.try_recv().unwrap()["sql"], sql);
}

fn sql_reply(rows: Value) -> Value {
    json!({ "action": "execute_sql", "columns": [], "rowCount": 1, "rows": rows, "executionTimeMs": 1 })
}

/// Answers the two requests of a page, and fails if the count is not asked for.
async fn answer_page(app: &mut App, total: u32) {
    let rows = app.request().await;
    app.reply(&rows, sql_reply(json!([{ "id": "a" }]))).await;
    let count = app.request().await;
    assert!(count["payload"]["sql"].as_str().unwrap().contains("COUNT"));
    app.reply(&count, sql_reply(json!([{ "total": total }])))
        .await;
}

#[tokio::test]
async fn a_list_older_than_a_write_does_not_bring_the_old_count_back() {
    let (server, mut events) = start(local()).await;
    let mut app = App::connect(&server, "App").await;
    let device = connected(&mut events).await.id;
    let data = Data::default();

    let (deleted, was_deleted) = tokio::sync::oneshot::channel();
    let write = async {
        data.delete(&server, device, "items", vec!["a".into()], false)
            .await
            .unwrap();
        deleted.send(()).unwrap();
    };
    let answers = async {
        let list = app.request().await;
        let delete = app.request().await;
        app.reply(
            &delete,
            json!({ "action": "delete_records", "deletedCount": 1 }),
        )
        .await;
        was_deleted.await.unwrap();
        let tables = json!([{ "name": "items", "recordCount": 6 }]);
        app.reply(
            &list,
            json!({ "action": "get_table_list", "tables": tables }),
        )
        .await;
    };
    let (tables, (), ()) = tokio::join!(data.tables(&server, device), write, answers);
    tables.unwrap();

    let (page, ()) = tokio::join!(
        data.page(&server, device, items()),
        answer_page(&mut app, 5)
    );
    assert_eq!(page.unwrap().total, 5);
}

#[tokio::test]
async fn a_count_older_than_a_write_is_not_kept() {
    let (server, mut events) = start(local()).await;
    let mut app = App::connect(&server, "App").await;
    let device = connected(&mut events).await.id;
    let data = Data::default();

    let answers = async {
        let rows = app.request().await;
        app.reply(&rows, sql_reply(json!([{ "id": "a" }]))).await;
        let count = app.request().await;
        data.invalidate(device, "items");
        app.reply(&count, sql_reply(json!([{ "total": 6 }]))).await;
    };
    let (page, ()) = tokio::join!(data.page(&server, device, items()), answers);
    page.unwrap();

    let (page, ()) = tokio::join!(
        data.page(&server, device, items()),
        answer_page(&mut app, 5)
    );
    assert_eq!(page.unwrap().total, 5);
}

#[tokio::test]
async fn exports_every_page_in_each_format() {
    let f = fixture(false, &[]).await;
    let query = PageQuery {
        sort: Some(Sort {
            column: "id".into(),
            direction: Direction::Asc,
        }),
        ..filtered("title", FilterOp::Contains, json!("b"))
    };
    let export = |format| {
        let query = query.clone();
        let f = &f;
        async move {
            let mut out = Vec::new();
            // Two rows at a time, so that three rows need two pages
            let rows = export_rows(&f.data, &f.server, f.device, query, format, 2, &mut out).await;
            (rows.unwrap(), String::from_utf8(out).unwrap())
        }
    };
    let (rows, csv) = export(Format::Csv).await;
    assert_eq!(rows, 3);
    assert_eq!(
        csv,
        "id,title,km,done,\"a\"\"b\"\na,O'Brien,9,1,x\nc,a_b,10,1,x\nf,aXb,10,1,x\n"
    );
    let (_, sql) = export(Format::Sql).await;
    assert!(sql.starts_with(
        "INSERT INTO \"items\" (\"id\", \"title\", \"km\", \"done\", \"a\"\"b\") VALUES ('a', 'O''Brien', 9, 1, 'x');\n"
    ));
    let (_, text) = export(Format::Json).await;
    let list: Vec<Value> = serde_json::from_str(&text).unwrap();
    assert_eq!(list.len(), 3);
    assert_eq!(list[2]["title"], "aXb");
}

#[tokio::test]
async fn exports_an_empty_table() {
    let f = fixture(false, &[]).await;
    let query = filtered("title", FilterOp::Equals, json!("nothing"));
    let mut json = Vec::new();
    let rows = export_rows(
        &f.data,
        &f.server,
        f.device,
        query.clone(),
        Format::Json,
        2,
        &mut json,
    );
    assert_eq!(rows.await.unwrap(), 0);
    assert_eq!(serde_json::from_slice::<Value>(&json).unwrap(), json!([]));
    let mut csv = Vec::new();
    let rows = export_rows(
        &f.data,
        &f.server,
        f.device,
        query,
        Format::Csv,
        2,
        &mut csv,
    );
    assert_eq!(rows.await.unwrap(), 0);
    assert!(String::from_utf8(csv).unwrap().starts_with("id,title"));
}

#[tokio::test]
async fn read_only_apps_with_an_old_client_never_get_a_pragma_that_writes() {
    let f = fixture(true, &[]).await;
    let answer = typed(&f, "PRAGMA user_version = 99").await;
    assert!(matches!(answer, Err(DataError::ReadOnly)));
}
