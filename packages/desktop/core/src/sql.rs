//! Builds the SELECTs that read a page. Values are written into the SQL as escaped literals,
//! because clients up to 0.6 ignore arguments.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

use crate::protocol::Direction;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Sort {
    pub column: String,
    pub direction: Direction,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum FilterOp {
    Equals,
    NotEquals,
    Contains,
    StartsWith,
    GreaterThan,
    LessThan,
    IsNull,
    IsNotNull,
}

impl FilterOp {
    /// Whether the value is compared as the column's type. The others compare text or nothing.
    pub(crate) fn compares_values(self) -> bool {
        matches!(
            self,
            Self::Equals | Self::NotEquals | Self::GreaterThan | Self::LessThan
        )
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Filter {
    pub column: String,
    pub op: FilterOp,
    #[serde(default)]
    pub value: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PageQuery {
    pub table: String,
    pub offset: u64,
    pub limit: u32,
    #[serde(default)]
    pub sort: Option<Sort>,
    #[serde(default)]
    pub filters: Vec<Filter>,
}

pub(crate) fn count(query: &PageQuery) -> String {
    format!(
        "SELECT COUNT(*) AS total FROM {}{}",
        identifier(&query.table),
        conditions(query)
    )
}

/// `by_rowid` keeps rows with equal values in the same order from page to page.
pub(crate) fn page(query: &PageQuery, by_rowid: bool) -> String {
    let mut order = Vec::new();
    if let Some(sort) = &query.sort {
        let direction = match sort.direction {
            Direction::Asc => "ASC",
            Direction::Desc => "DESC",
        };
        order.push(format!("{} {direction}", identifier(&sort.column)));
    }
    if by_rowid {
        order.push("rowid".into());
    }
    let order = if order.is_empty() {
        String::new()
    } else {
        format!(" ORDER BY {}", order.join(", "))
    };
    format!(
        "SELECT * FROM {}{}{order} LIMIT {} OFFSET {}",
        identifier(&query.table),
        conditions(query),
        query.limit,
        query.offset
    )
}

fn conditions(query: &PageQuery) -> String {
    let conditions: Vec<String> = query.filters.iter().map(condition).collect();
    if conditions.is_empty() {
        String::new()
    } else {
        format!(" WHERE {}", conditions.join(" AND "))
    }
}

fn condition(Filter { column, op, value }: &Filter) -> String {
    let column = identifier(column);
    match op {
        // IS compares null like any other value
        FilterOp::Equals => format!("{column} IS {}", literal(value)),
        FilterOp::NotEquals => format!("{column} IS NOT {}", literal(value)),
        FilterOp::Contains => format!("{column} LIKE {} ESCAPE '\\'", pattern("%", value)),
        FilterOp::StartsWith => format!("{column} LIKE {} ESCAPE '\\'", pattern("", value)),
        FilterOp::GreaterThan => format!("{column} > {}", literal(value)),
        FilterOp::LessThan => format!("{column} < {}", literal(value)),
        FilterOp::IsNull => format!("{column} IS NULL"),
        FilterOp::IsNotNull => format!("{column} IS NOT NULL"),
    }
}

fn pattern(prefix: &str, value: &Value) -> String {
    let escaped = text(value)
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_");
    quote(&format!("{prefix}{escaped}%"))
}

pub(crate) fn text(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(text) => text.clone(),
        other => other.to_string(),
    }
}

pub(crate) fn without_comments_before(sql: &str) -> &str {
    let mut rest = sql.trim_start();
    loop {
        let end = if rest.starts_with("--") {
            rest.find('\n')
        } else if rest.starts_with("/*") {
            rest.find("*/").map(|at| at + 1)
        } else {
            return rest;
        };
        match end {
            Some(at) => rest = rest[at + 1..].trim_start(),
            None => return "",
        }
    }
}

/// PRAGMAs that only read when called without an argument. The client has the same list.
const READ_PRAGMAS: &[&str] = &[
    "application_id",
    "auto_vacuum",
    "cache_size",
    "collation_list",
    "compile_options",
    "data_version",
    "database_list",
    "encoding",
    "foreign_key_check",
    "foreign_keys",
    "freelist_count",
    "function_list",
    "integrity_check",
    "journal_mode",
    "page_count",
    "page_size",
    "quick_check",
    "schema_version",
    "synchronous",
    "table_list",
    "user_version",
];

/// PRAGMAs whose argument selects what to read.
const READ_PRAGMAS_WITH_ARGUMENT: &[&str] = &[
    "foreign_key_check",
    "foreign_key_list",
    "index_info",
    "index_list",
    "index_xinfo",
    "integrity_check",
    "quick_check",
    "table_info",
    "table_list",
    "table_xinfo",
];

/// False when the SQL has a PRAGMA that may write. It has to be the whole statement and a known
/// one: anything else that has the word is refused, even inside a text.
pub(crate) fn pragma_only_reads(sql: &str) -> bool {
    let sql = sql.to_lowercase();
    if !sql.contains("pragma") {
        return true;
    }
    let Some(call) = without_comments_before(&sql).strip_prefix("pragma") else {
        return false;
    };
    let call = call.trim().trim_end_matches(';').trim_end();
    match call.split_once('(') {
        None => READ_PRAGMAS.contains(&call),
        Some((name, argument)) => {
            let is_whole = argument
                .strip_suffix(')')
                .is_some_and(|argument| !argument.contains(|letter: char| "();".contains(letter)));
            is_whole && READ_PRAGMAS_WITH_ARGUMENT.contains(&name.trim_end())
        }
    }
}

pub(crate) fn literal(value: &Value) -> String {
    match value {
        Value::Null => "NULL".into(),
        Value::Bool(value) => u8::from(*value).to_string(),
        Value::Number(number) => number.to_string(),
        other => quote(&text(other)),
    }
}

/// SQLite stops reading a statement at a NUL, so it has to be written as `char(0)`.
fn quote(text: &str) -> String {
    let parts: Vec<String> = text
        .split('\0')
        .map(|part| format!("'{}'", part.replace('\'', "''")))
        .collect();
    match parts.len() {
        1 => parts.concat(),
        _ => format!("({})", parts.join(" || char(0) || ")),
    }
}

pub(crate) fn identifier(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_the_pragmas_that_may_write() {
        for sql in [
            "select 1",
            "PRAGMA user_version;",
            "-- note\npragma table_info(items)",
            "pragma index_list ('items') ;",
        ] {
            assert!(pragma_only_reads(sql), "{sql}");
        }
        for sql in [
            "PRAGMA user_version = 99",
            "pragma user_version(99)",
            "pragma optimize",
            "explain pragma user_version = 99",
            "select 1; pragma user_version = 99",
            "pragma table_info(items); pragma user_version(9)",
            "/* a */ pragma main.user_version = 1",
        ] {
            assert!(!pragma_only_reads(sql), "{sql}");
        }
    }
}
