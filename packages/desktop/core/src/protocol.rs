//! Messages exchanged with the React Native client. Mirrors `packages/core/src/protocol.ts`.

use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use ts_rs::TS;

pub const PROTOCOL_VERSION: u8 = 1;

pub type Row = Map<String, Value>;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Envelope {
    pub version: u8,
    pub id: String,
    pub timestamp: u64,
}

impl Envelope {
    fn new() -> Self {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        Self {
            version: PROTOCOL_VERSION,
            id: uuid::Uuid::new_v4().to_string(),
            timestamp: now.as_millis() as u64,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Message {
    Handshake {
        #[serde(flatten)]
        envelope: Envelope,
        payload: Handshake,
    },
    Request {
        #[serde(flatten)]
        envelope: Envelope,
        payload: Request,
    },
    Response {
        #[serde(flatten)]
        envelope: Envelope,
        #[serde(rename = "requestId")]
        request_id: String,
        /// Kept as JSON so that a reply that cannot be read still reaches whoever asked for it.
        payload: Value,
    },
}

impl Message {
    pub fn request(payload: Request) -> Self {
        Self::Request {
            envelope: Envelope::new(),
            payload,
        }
    }
}

/// How the client introduces itself. Fields after `schema_version` came with client 0.7.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Handshake {
    pub app_name: String,
    pub app_version: String,
    pub platform: String,
    pub db_name: String,
    pub schema_version: u32,
    #[serde(default)]
    pub read_only: bool,
    #[serde(default)]
    pub capabilities: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "UPPERCASE")]
#[ts(export)]
pub enum Direction {
    Asc,
    Desc,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "action",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum Request {
    GetDatabaseInfo,
    GetTableList,
    GetTableData {
        table_name: String,
        page: u64,
        page_size: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        order_by: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        order_dir: Option<Direction>,
    },
    GetSchema {
        table_name: String,
    },
    ExecuteSql {
        sql: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        args: Option<Vec<Value>>,
    },
    UpdateRecord {
        table_name: String,
        record_id: String,
        column: String,
        value: Value,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        mark_pending: Option<bool>,
    },
    DeleteRecords {
        table_name: String,
        record_ids: Vec<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        mark_pending: Option<bool>,
    },
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseInfo {
    pub db_name: String,
    pub schema_version: u32,
    pub table_count: u32,
    pub platform: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Table {
    pub name: String,
    pub record_count: u64,
    /// The table is not in the WatermelonDB schema.
    #[serde(default)]
    pub internal: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Column {
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub is_optional: bool,
    pub is_indexed: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Schema {
    pub table_name: String,
    pub columns: Vec<Column>,
    /// Only for tables outside the schema. The others always use `id`.
    #[serde(default)]
    pub primary_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableData {
    pub columns: Vec<String>,
    pub rows: Vec<Row>,
    pub total_count: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SqlResult {
    pub columns: Vec<String>,
    pub rows: Vec<Row>,
    pub row_count: u64,
    pub execution_time_ms: f64,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "action", rename_all_fields = "camelCase")]
enum Success {
    #[serde(rename = "get_database_info")]
    DatabaseInfo(DatabaseInfo),
    #[serde(rename = "get_table_list")]
    TableList { tables: Vec<Table> },
    #[serde(rename = "get_table_data")]
    TableData(TableData),
    #[serde(rename = "get_schema")]
    Schema(Schema),
    #[serde(rename = "execute_sql")]
    Sql(SqlResult),
    #[serde(rename = "update_record")]
    RecordUpdated { success: bool },
    #[serde(rename = "delete_records")]
    RecordsDeleted { deleted_count: u64 },
}

#[derive(Debug, Clone, PartialEq)]
pub enum Reply {
    DatabaseInfo(DatabaseInfo),
    TableList { tables: Vec<Table> },
    TableData(TableData),
    Schema(Schema),
    Sql(SqlResult),
    RecordUpdated { success: bool },
    RecordsDeleted { deleted_count: u64 },
    Error { action: String, error: String },
}

impl Reply {
    pub fn parse(payload: Value) -> Result<Self, serde_json::Error> {
        if let Some(error) = payload.get("error").and_then(Value::as_str) {
            let action = payload
                .get("action")
                .and_then(Value::as_str)
                .unwrap_or_default();
            return Ok(Self::Error {
                action: action.into(),
                error: error.into(),
            });
        }
        Ok(match serde_json::from_value(payload)? {
            Success::DatabaseInfo(info) => Self::DatabaseInfo(info),
            Success::TableList { tables } => Self::TableList { tables },
            Success::TableData(data) => Self::TableData(data),
            Success::Schema(schema) => Self::Schema(schema),
            Success::Sql(result) => Self::Sql(result),
            Success::RecordUpdated { success } => Self::RecordUpdated { success },
            Success::RecordsDeleted { deleted_count } => Self::RecordsDeleted { deleted_count },
        })
    }
}
