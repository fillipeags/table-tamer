import type { ExecuteSqlRequest, ExecuteSqlResponse } from '@table-tamer/core';
import { MAX_ROWS_LIMIT } from '@table-tamer/core';
import type { Database } from '@nozbe/watermelondb';
import { isPragma, sqlKind } from '../sqlKind';
import { queryRaw } from '../tableInfo';
import { sanitizeRow } from '../utils';

export async function handleExecuteSql(
  request: ExecuteSqlRequest,
  database: Database
): Promise<ExecuteSqlResponse> {
  const { sql, args = [] } = request;
  const startTime = Date.now();

  if (sqlKind(sql) === 'read' || isPragma(sql)) {
    const rows = await queryRaw(database, sql, args);

    const limitedRows = rows.slice(0, MAX_ROWS_LIMIT);
    const columns = limitedRows.length > 0 ? Object.keys(limitedRows[0]) : [];

    return {
      action: 'execute_sql',
      columns,
      rows: limitedRows.map(sanitizeRow),
      rowCount: rows.length,
      executionTimeMs: Date.now() - startTime,
    };
  } else {
    // CompatAdapter.unsafeExecute returns a Promise (NOT callback-based)
    await (database.adapter as any).unsafeExecute({ sqls: [[sql, args]] });

    return {
      action: 'execute_sql',
      columns: [],
      rows: [],
      rowCount: 0,
      executionTimeMs: Date.now() - startTime,
    };
  }
}
