import type { GetTableDataRequest, GetTableDataResponse } from '@table-tamer/core';
import { MAX_ROWS_LIMIT, DEFAULT_PAGE_SIZE } from '@table-tamer/core';
import type { Database } from '@nozbe/watermelondb';
import { queryRaw, readTableInfo } from '../tableInfo';
import { sanitizeRow } from '../utils';

export async function handleGetTableData(
  request: GetTableDataRequest,
  database: Database
): Promise<GetTableDataResponse> {
  const { tableName, page = 1, orderBy, orderDir = 'ASC' } = request;
  const pageSize = Math.min(request.pageSize || DEFAULT_PAGE_SIZE, MAX_ROWS_LIMIT);
  const offset = (page - 1) * pageSize;

  // Get total count
  const countRows = await queryRaw(database, `SELECT COUNT(*) as cnt FROM "${tableName}"`);
  const totalCount = countRows[0]?.cnt ?? 0;

  // Get paginated data
  let dataSql = `SELECT * FROM "${tableName}"`;
  if (orderBy) {
    dataSql += ` ORDER BY "${orderBy}" ${orderDir === 'DESC' ? 'DESC' : 'ASC'}`;
  }
  dataSql += ` LIMIT ${pageSize} OFFSET ${offset}`;

  const rows = await queryRaw(database, dataSql);

  const columns = rows.length > 0 ? Object.keys(rows[0]) : await listColumns(database, tableName);

  return {
    action: 'get_table_data',
    columns,
    rows: rows.map(sanitizeRow),
    totalCount,
    page,
    pageSize,
  };
}

async function listColumns(database: Database, tableName: string): Promise<string[]> {
  const tableSchema = database.schema.tables[tableName];
  if (tableSchema) return ['id', ...Object.keys(tableSchema.columns)];

  const info = await readTableInfo(database, tableName);
  return info.length > 0 ? info.map((column) => column.name) : ['id'];
}
