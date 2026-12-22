import { describe, it, expect, vi } from 'vitest';
import { Q } from '@nozbe/watermelondb';
import { handleRequest } from '../handlers';

function createDatabase(rows: Record<string, unknown>[] = []) {
  const query = vi.fn().mockReturnValue({ unsafeFetchRaw: vi.fn().mockResolvedValue(rows) });
  const unsafeExecute = vi.fn().mockResolvedValue(undefined);
  const database = {
    schema: { version: 1, tables: { users: { columns: {} } } },
    adapter: { unsafeExecute },
    collections: { get: () => ({ query }) },
  } as any;
  return { database, query, unsafeExecute };
}

describe('execute_sql', () => {
  it('blocks a PRAGMA that writes in read-only mode', async () => {
    const { database, query, unsafeExecute } = createDatabase();
    const result = await handleRequest(
      { action: 'execute_sql', sql: 'PRAGMA user_version = 5' }, database, 'ios', true,
    );
    expect(result).toHaveProperty('error');
    expect(query).not.toHaveBeenCalled();
    expect(unsafeExecute).not.toHaveBeenCalled();
  });

  it('returns rows for WITH ... SELECT in read-only mode', async () => {
    const { database } = createDatabase([{ n: 1 }]);
    const result = await handleRequest(
      { action: 'execute_sql', sql: 'WITH a AS (SELECT 1 AS n) SELECT * FROM a' }, database, 'ios', true,
    );
    expect(result).toMatchObject({ columns: ['n'], rows: [{ n: 1 }] });
  });

  it('passes args to a read', async () => {
    const { database, query } = createDatabase();
    const sql = 'SELECT * FROM users WHERE id = ?';
    await handleRequest({ action: 'execute_sql', sql, args: ['a'] }, database, 'ios');
    expect(query).toHaveBeenCalledWith(Q.unsafeSqlQuery(sql, ['a']));
  });

  it('passes args to a write', async () => {
    const { database, unsafeExecute } = createDatabase();
    const sql = 'DELETE FROM users WHERE id = ?';
    await handleRequest({ action: 'execute_sql', sql, args: ['a'] }, database, 'ios');
    expect(unsafeExecute).toHaveBeenCalledWith({ sqls: [[sql, ['a']]] });
  });

  it.each(['PRAGMA journal_mode = wal', '-- x\nPRAGMA foreign_keys = on', 'EXPLAIN PRAGMA encoding'])(
    'runs %j as a query, because it can return rows', async (sql) => {
      const { database, query, unsafeExecute } = createDatabase([{ value: 'wal' }]);
      const result = await handleRequest({ action: 'execute_sql', sql }, database, 'ios');
      expect(result).toMatchObject({ rows: [{ value: 'wal' }] });
      expect(query).toHaveBeenCalled();
      expect(unsafeExecute).not.toHaveBeenCalled();
    },
  );

  it('reads through a table that has a model', async () => {
    const { database } = createDatabase([{ n: 1 }]);
    const { get } = database.collections;
    database.schema.tables = { orphans: { columns: {} }, users: { columns: {} } };
    database.collections.get = (table: string) => (table === 'orphans' ? null : get(table));
    const result = await handleRequest({ action: 'execute_sql', sql: 'SELECT 1 AS n' }, database, 'ios');
    expect(result).toMatchObject({ rows: [{ n: 1 }] });
  });
});
