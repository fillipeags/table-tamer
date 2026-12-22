//! Writes a table to a file, page by page, so that its size does not matter.

use std::io::Write;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::data::{Data, DataError, PageQuery};
use crate::protocol::Row;
use crate::server::{DeviceId, Server};
use crate::sql::{identifier, literal, text};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Format {
    Csv,
    Json,
    Sql,
}

impl Format {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Csv => "csv",
            Self::Json => "json",
            Self::Sql => "sql",
        }
    }
}

/// Writes every row of the query, whatever its `offset` and `limit`. Returns how many there were.
pub async fn export_rows(
    data: &Data,
    server: &Server,
    device: DeviceId,
    mut query: PageQuery,
    format: Format,
    page_rows: u32,
    out: &mut (impl Write + Send),
) -> Result<u64, DataError> {
    let mut written = 0;
    query.limit = page_rows;
    loop {
        query.offset = written;
        let page = data.page(server, device, query.clone()).await?;
        if written == 0 {
            match format {
                Format::Csv => write_line(out, page.columns.iter().map(String::as_str))?,
                Format::Json => out.write_all(b"[")?,
                Format::Sql => {}
            }
        }
        for row in &page.rows {
            match format {
                Format::Csv => {
                    write_line(out, page.columns.iter().map(|name| cell(row, name)))?;
                }
                Format::Json => {
                    out.write_all(if written == 0 { b"\n" } else { b",\n" })?;
                    serde_json::to_writer(&mut *out, row).map_err(std::io::Error::from)?;
                }
                Format::Sql => writeln!(out, "{}", insert(&query.table, &page.columns, row))?,
            }
            written += 1;
        }
        if page.rows.len() < page_rows as usize {
            break;
        }
    }
    if format == Format::Json {
        out.write_all(b"\n]\n")?;
    }
    Ok(written)
}

fn cell(row: &Row, name: &str) -> String {
    row.get(name).map(text).unwrap_or_default()
}

fn write_line(
    out: &mut impl Write,
    cells: impl Iterator<Item = impl AsRef<str>>,
) -> std::io::Result<()> {
    let cells: Vec<String> = cells
        .map(|cell| {
            let cell = cell.as_ref();
            if cell.contains(['"', ',', '\n', '\r']) {
                format!("\"{}\"", cell.replace('"', "\"\""))
            } else {
                cell.to_string()
            }
        })
        .collect();
    writeln!(out, "{}", cells.join(","))
}

fn insert(table: &str, columns: &[String], row: &Row) -> String {
    let names: Vec<String> = columns.iter().map(|name| identifier(name)).collect();
    let values: Vec<String> = columns
        .iter()
        .map(|name| row.get(name).map_or("NULL".into(), literal))
        .collect();
    format!(
        "INSERT INTO {} ({}) VALUES ({});",
        identifier(table),
        names.join(", "),
        values.join(", ")
    )
}
