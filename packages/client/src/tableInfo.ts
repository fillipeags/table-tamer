import type { Collection, Database, Model } from '@nozbe/watermelondb';
import { Q } from '@nozbe/watermelondb';

export interface TableInfoRow {
  name: string;
  type: string;
  notnull: number;
  pk: number;
}

/** The table's collection. Null outside the schema or when its model is not registered. */
export function findCollection(database: Database, tableName: string): Collection<Model> | null {
  return database.schema.tables[tableName] ? database.collections.get(tableName) : null;
}

/**
 * Runs a raw read. WatermelonDB only does this through a collection, so any
 * one serves, including to read tables that have none.
 */
export async function queryRaw(
  database: Database,
  sql: string,
  args: unknown[] = [],
): Promise<any[]> {
  for (const tableName of Object.keys(database.schema.tables)) {
    const collection = findCollection(database, tableName);
    if (collection) {
      return collection.query(Q.unsafeSqlQuery(sql, args as any[])).unsafeFetchRaw();
    }
  }
  return [];
}

/** Columns as SQLite describes them. Empty when the table does not exist. */
export async function readTableInfo(database: Database, tableName: string): Promise<TableInfoRow[]> {
  return queryRaw(database, `PRAGMA table_info("${tableName.replace(/"/g, '""')}")`);
}

/** The column that identifies a row, or null when a single column does not. */
export function singlePrimaryKey(columns: TableInfoRow[]): string | null {
  const keys = columns.filter((column) => column.pk > 0);
  return keys.length === 1 ? keys[0].name : null;
}

/** The column to use in SQL writes (for example, `key` in `local_storage`). */
export async function findPrimaryKey(database: Database, tableName: string): Promise<string> {
  if (database.schema.tables[tableName]) return 'id';
  const key = singlePrimaryKey(await readTableInfo(database, tableName));
  if (!key) throw new Error(`Table "${tableName}" has no single-column primary key`);
  return key;
}

/** Which of the given rows exist. SQL writes do not say how many rows they changed. */
export async function findExistingIds(
  database: Database,
  tableName: string,
  key: string,
  ids: string[],
): Promise<string[]> {
  const placeholders = ids.map(() => '?').join(', ');
  const rows = await queryRaw(
    database,
    `SELECT "${key}" AS id FROM "${tableName}" WHERE "${key}" IN (${placeholders})`,
    ids,
  );
  const existing = new Set(rows.map((row) => String(row.id)));
  return ids.filter((id) => existing.has(String(id)));
}
