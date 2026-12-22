import type { GetTableListRequest, GetTableListResponse, TableListItem } from '@table-tamer/core';
import type { Database } from '@nozbe/watermelondb';
import { queryRaw } from '../tableInfo';

/** SQLite limits how many SELECTs a compound query can have. */
const BATCH_SIZE = 50;

export async function handleGetTableList(
  _request: GetTableListRequest,
  database: Database
): Promise<GetTableListResponse> {
  const schemaTables = Object.keys(database.schema.tables);
  const tables = [
    ...(await countRecords(database, schemaTables)),
    ...(await listInternalTables(database, schemaTables)),
  ];
  tables.sort((a, b) => a.name.localeCompare(b.name));

  return { action: 'get_table_list', tables };
}

async function countRecords(database: Database, tableNames: string[]): Promise<TableListItem[]> {
  const items: TableListItem[] = [];
  for (let i = 0; i < tableNames.length; i += BATCH_SIZE) {
    const sql = tableNames
      .slice(i, i + BATCH_SIZE)
      .map((name) => `SELECT '${name}' as table_name, COUNT(*) as cnt FROM "${name}"`)
      .join(' UNION ALL ');

    for (const row of await queryRaw(database, sql)) {
      items.push({ name: row.table_name, recordCount: row.cnt });
    }
  }
  return items;
}

/** Tables that libraries create outside the schema. Never prevents listing the others. */
async function listInternalTables(
  database: Database,
  schemaTables: string[],
): Promise<TableListItem[]> {
  try {
    const rows = await queryRaw(database, `SELECT name FROM sqlite_master WHERE type = 'table'`);
    const names = rows
      .map((row) => row.name)
      .filter((name) => name && !name.startsWith('sqlite_') && !schemaTables.includes(name));
    const items = await countRecords(database, names);
    return items.map((item) => ({ ...item, internal: true }));
  } catch {
    return [];
  }
}
