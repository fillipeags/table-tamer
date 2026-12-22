//! Reads and writes the data of a connected app.

use std::collections::HashMap;
use std::sync::Mutex;

use serde::Serialize;
use serde_json::Value;
use ts_rs::TS;

use crate::lock;
use crate::protocol::{Column, Handshake, Reply, Request, Row, Schema, SqlResult, Table};
use crate::server::{DeviceId, RequestError, Server};
use crate::sql;
pub use crate::sql::{Filter, FilterOp, PageQuery, Sort};

pub const MAX_PAGE_ROWS: u32 = 500;
/// Every new filter is a new count, so the cache starts over from time to time.
const MAX_CACHED_COUNTS: usize = 1000;
const MARK_PENDING: &str = "mark-pending";
/// Clients with it also tell reads from writes by more than the first word.
const SQL_ARGS: &str = "sql-args";

#[derive(Debug, thiserror::Error)]
pub enum DataError {
    #[error(transparent)]
    Request(#[from] RequestError),
    #[error("Column \"{column}\" expects a {expected}, got \"{value}\"")]
    InvalidValue {
        column: String,
        expected: String,
        value: String,
    },
    #[error("Could not write the file: {0}")]
    File(#[from] std::io::Error),
    #[error("This app is connected in read-only mode")]
    ReadOnly,
    #[error("This needs @table-tamer/react-native 0.7 or newer in the app")]
    NeedsNewerClient,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[ts(export)]
pub struct Page {
    pub columns: Vec<String>,
    pub rows: Vec<Row>,
    /// Rows that match the filters, in every page.
    pub total: u64,
}

#[derive(Debug, PartialEq, Eq, Hash)]
struct CountKey {
    device: DeviceId,
    table: String,
    sql: String,
}

impl CountKey {
    fn new(device: DeviceId, query: &PageQuery) -> Self {
        Self {
            device,
            table: query.table.clone(),
            sql: sql::count(query),
        }
    }
}

#[derive(Debug, Default)]
struct Counts {
    totals: HashMap<CountKey, u64>,
    /// Goes up whenever rows may have changed. An answer to a question asked before that is old.
    version: u64,
}

impl Counts {
    fn insert(&mut self, asked_at: u64, key: CountKey, total: u64) {
        if asked_at != self.version {
            return;
        }
        if self.totals.len() >= MAX_CACHED_COUNTS {
            self.totals.clear();
        }
        self.totals.insert(key, total);
    }

    fn drop_if(&mut self, changed: impl Fn(&CountKey) -> bool) {
        self.version += 1;
        self.totals.retain(|key, _| !changed(key));
    }
}

#[derive(Debug, Default)]
pub struct Data {
    counts: Mutex<Counts>,
    schemas: Mutex<HashMap<(DeviceId, String), Schema>>,
}

impl Data {
    pub async fn tables(&self, server: &Server, device: DeviceId) -> Result<Vec<Table>, DataError> {
        let asked_at = lock(&self.counts).version;
        let Reply::TableList { tables } = server.request(device, Request::GetTableList).await?
        else {
            return Err(RequestError::UnexpectedReply.into());
        };
        let mut counts = lock(&self.counts);
        if counts.version == asked_at {
            counts.totals.retain(|key, _| key.device != device);
        }
        for table in &tables {
            let everything = PageQuery {
                table: table.name.clone(),
                offset: 0,
                limit: 0,
                sort: None,
                filters: vec![],
            };
            let key = CountKey::new(device, &everything);
            counts.insert(asked_at, key, table.record_count);
        }
        drop(counts);
        Ok(tables)
    }

    /// Columns of a table. They only change when the app restarts, which is a new connection.
    pub async fn schema(
        &self,
        server: &Server,
        device: DeviceId,
        table: &str,
    ) -> Result<Schema, DataError> {
        let key = (device, table.to_string());
        if let Some(schema) = lock(&self.schemas).get(&key) {
            return Ok(schema.clone());
        }
        let request = Request::GetSchema {
            table_name: table.into(),
        };
        let Reply::Schema(schema) = server.request(device, request).await? else {
            return Err(RequestError::UnexpectedReply.into());
        };
        lock(&self.schemas).insert(key, schema.clone());
        Ok(schema)
    }

    pub async fn page(
        &self,
        server: &Server,
        device: DeviceId,
        mut query: PageQuery,
    ) -> Result<Page, DataError> {
        query.limit = query.limit.min(MAX_PAGE_ROWS);
        if query
            .filters
            .iter()
            .any(|filter| filter.op.compares_values())
        {
            let schema = self.schema(server, device, &query.table).await?;
            for filter in query
                .filters
                .iter_mut()
                .filter(|filter| filter.op.compares_values())
            {
                filter.value = coerce(&schema, &filter.column, filter.value.take())?;
            }
        }

        let result = match select(server, device, sql::page(&query, true)).await {
            // Tables declared WITHOUT ROWID
            Err(RequestError::Device(error)) if error.contains("no such column: rowid") => {
                select(server, device, sql::page(&query, false)).await?
            }
            result => result?,
        };
        let total = self.count(server, device, &query).await?;
        let columns = if result.rows.is_empty() {
            let schema = self.schema(server, device, &query.table).await?;
            schema
                .columns
                .into_iter()
                .map(|column| column.name)
                .collect()
        } else {
            result.columns
        };
        Ok(Page {
            columns,
            rows: result.rows,
            total,
        })
    }

    async fn count(
        &self,
        server: &Server,
        device: DeviceId,
        query: &PageQuery,
    ) -> Result<u64, DataError> {
        let key = CountKey::new(device, query);
        let asked_at = {
            let counts = lock(&self.counts);
            if let Some(total) = counts.totals.get(&key) {
                return Ok(*total);
            }
            counts.version
        };
        let result = select(server, device, key.sql.clone()).await?;
        let total = result
            .rows
            .first()
            .and_then(|row| row.get("total"))
            .and_then(Value::as_u64)
            .ok_or(RequestError::UnexpectedReply)?;
        lock(&self.counts).insert(asked_at, key, total);
        Ok(total)
    }

    /// Runs what the user typed. Any table may have changed afterwards.
    pub async fn run_sql(
        &self,
        server: &Server,
        device: DeviceId,
        sql: String,
    ) -> Result<SqlResult, DataError> {
        let app = handshake(server, device)?;
        let is_old = !can(&app, SQL_ARGS);
        // Newer clients refuse by themselves. The older ones take any PRAGMA for a read
        if is_old && app.read_only && !sql::pragma_only_reads(&sql) {
            return Err(DataError::ReadOnly);
        }
        let result = if !is_old {
            select(server, device, sql).await
        } else {
            select_from_old_client(server, device, &sql).await
        };
        self.invalidate_all(device);
        Ok(result?)
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn update(
        &self,
        server: &Server,
        device: DeviceId,
        table: &str,
        record_id: &str,
        column: &str,
        value: Value,
        mark_pending: bool,
    ) -> Result<(), DataError> {
        check_can_write(server, device, mark_pending)?;
        let schema = self.schema(server, device, table).await?;
        let request = Request::UpdateRecord {
            table_name: table.into(),
            record_id: record_id.into(),
            column: column.into(),
            value: coerce(&schema, column, value)?,
            mark_pending: mark_pending.then_some(true),
        };
        let reply = server.request(device, request).await;
        self.invalidate(device, table);
        match reply? {
            Reply::RecordUpdated { success: true } => Ok(()),
            _ => Err(RequestError::UnexpectedReply.into()),
        }
    }

    pub async fn delete(
        &self,
        server: &Server,
        device: DeviceId,
        table: &str,
        record_ids: Vec<String>,
        mark_pending: bool,
    ) -> Result<u64, DataError> {
        check_can_write(server, device, mark_pending)?;
        let request = Request::DeleteRecords {
            table_name: table.into(),
            record_ids,
            mark_pending: mark_pending.then_some(true),
        };
        let reply = server.request(device, request).await;
        self.invalidate(device, table);
        match reply? {
            Reply::RecordsDeleted { deleted_count } => Ok(deleted_count),
            _ => Err(RequestError::UnexpectedReply.into()),
        }
    }

    /// The rows of a table may have changed.
    pub fn invalidate(&self, device: DeviceId, table: &str) {
        lock(&self.counts).drop_if(|key| key.device == device && key.table == table);
    }

    fn invalidate_all(&self, device: DeviceId) {
        lock(&self.counts).drop_if(|key| key.device == device);
    }

    /// Drops everything about a device that left.
    pub fn forget(&self, device: DeviceId) {
        self.invalidate_all(device);
        lock(&self.schemas).retain(|(owner, _), _| *owner != device);
    }
}

async fn select(server: &Server, device: DeviceId, sql: String) -> Result<SqlResult, RequestError> {
    match server
        .request(device, Request::ExecuteSql { sql, args: None })
        .await?
    {
        Reply::Sql(result) => Ok(result),
        _ => Err(RequestError::UnexpectedReply),
    }
}

/// Clients up to 0.6 run whatever does not start with SELECT, PRAGMA or EXPLAIN as a write, and
/// answer without rows. Inside a SELECT, a read gives its rows. A write does not compile there, so
/// nothing runs and it goes again as it was.
async fn select_from_old_client(
    server: &Server,
    device: DeviceId,
    sql: &str,
) -> Result<SqlResult, RequestError> {
    let sql = sql::without_comments_before(sql);
    let word: String = sql.chars().take_while(char::is_ascii_alphabetic).collect();
    if ["WITH", "VALUES"].contains(&word.to_uppercase().as_str()) {
        let inside = sql.trim_end().trim_end_matches(';');
        let wrapped = format!("SELECT * FROM (\n{inside}\n)");
        match select(server, device, wrapped).await {
            Err(RequestError::Device(_)) => {}
            other => return other,
        }
    }
    select(server, device, sql.into()).await
}

fn handshake(server: &Server, id: DeviceId) -> Result<Handshake, DataError> {
    let device = server.device(id).ok_or(RequestError::UnknownDevice)?;
    Ok(device.handshake)
}

fn can(handshake: &Handshake, feature: &str) -> bool {
    handshake.capabilities.iter().any(|item| item == feature)
}

fn check_can_write(server: &Server, id: DeviceId, mark_pending: bool) -> Result<(), DataError> {
    let handshake = server
        .device(id)
        .ok_or(RequestError::UnknownDevice)?
        .handshake;
    if handshake.read_only {
        return Err(DataError::ReadOnly);
    }
    if mark_pending
        && !handshake
            .capabilities
            .iter()
            .any(|capability| capability == MARK_PENDING)
    {
        return Err(DataError::NeedsNewerClient);
    }
    Ok(())
}

/// Turns what was typed into the column's type. Clients up to 0.6 store the text as it comes.
fn coerce(schema: &Schema, column: &str, value: Value) -> Result<Value, DataError> {
    let Some(Column { kind, .. }) = schema.columns.iter().find(|item| item.name == column) else {
        return Ok(value);
    };
    let text = match &value {
        Value::Null => return Ok(Value::Null),
        Value::String(text) => text.trim().to_lowercase(),
        other => other.to_string(),
    };
    let converted = match kind.as_str() {
        "number" => number(&text),
        "boolean" => match text.as_str() {
            "true" | "1" => Some(Value::Bool(true)),
            "false" | "0" => Some(Value::Bool(false)),
            _ => None,
        },
        _ => return Ok(value),
    };
    converted.ok_or_else(|| DataError::InvalidValue {
        column: column.into(),
        expected: kind.clone(),
        value: text,
    })
}

fn number(text: &str) -> Option<Value> {
    if let Ok(integer) = text.parse::<i64>() {
        return Some(integer.into());
    }
    text.parse::<f64>()
        .ok()
        .and_then(serde_json::Number::from_f64)
        .map(Value::Number)
}
