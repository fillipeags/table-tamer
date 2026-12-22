import type { GetSchemaRequest, GetSchemaResponse, ColumnInfo } from '@table-tamer/core';
import type { Database } from '@nozbe/watermelondb';
import { readTableInfo, singlePrimaryKey } from '../tableInfo';

export async function handleGetSchema(
  request: GetSchemaRequest,
  database: Database
): Promise<GetSchemaResponse> {
  const { tableName } = request;
  const tableSchema = database.schema.tables[tableName];

  if (!tableSchema) return describeInternalTable(database, tableName);

  // WatermelonDB always adds an 'id' column (primary key) that's not in columnArray
  const columns: ColumnInfo[] = [
    { name: 'id', type: 'string', isOptional: false, isIndexed: true },
    ...tableSchema.columnArray.map((col: any) => ({
      name: col.name,
      type: col.type,
      isOptional: col.isOptional ?? false,
      isIndexed: col.isIndexed ?? false,
    })),
  ];

  return {
    action: 'get_schema',
    tableName,
    columns,
  };
}

async function describeInternalTable(
  database: Database,
  tableName: string,
): Promise<GetSchemaResponse> {
  const info = await readTableInfo(database, tableName);
  if (info.length === 0) {
    throw new Error(`Table "${tableName}" not found in schema`);
  }

  const primaryKey = singlePrimaryKey(info);
  return {
    action: 'get_schema',
    tableName,
    ...(primaryKey && { primaryKey }),
    columns: info.map((column) => ({
      name: column.name,
      type: /INT|REAL|FLOA|DOUB|NUM/i.test(column.type) ? 'number' : 'string',
      isOptional: !column.notnull && !column.pk,
      isIndexed: column.pk > 0,
    })),
  };
}
