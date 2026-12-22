import { describe, it, expect, vi } from 'vitest';
import { handleRequest } from '../handlers';

const QUEUE_INFO = [
  { name: 'seq', type: 'INTEGER', notnull: 0, pk: 1 },
  { name: 'payload', type: 'TEXT', notnull: 1, pk: 0 },
  { name: 'error', type: '', notnull: 0, pk: 0 },
];

/** A database that answers each raw SQL by the first pattern that matches it. */
function createSqlDatabase(answers: [RegExp, unknown[] | Error][]) {
  const get = vi.fn((_table: string) => ({
    query: (clause: any) => ({
      unsafeFetchRaw: async () => {
        const answer = answers.find(([pattern]) => pattern.test(clause.sql))?.[1] ?? [];
        if (answer instanceof Error) throw answer;
        return answer;
      },
    }),
  }));
  const database = {
    schema: { version: 1, tables: { items: { columns: {}, columnArray: [] } } },
    adapter: {},
    collections: { get },
  } as any;
  return { database, get };
}

const listTables = (answers: [RegExp, unknown[] | Error][]) =>
  handleRequest({ action: 'get_table_list' }, createSqlDatabase(answers).database, 'ios');

const ITEMS_COUNT: [RegExp, unknown[]] = [/FROM "items"/, [{ table_name: 'items', cnt: 3 }]];
const ITEMS = { name: 'items', recordCount: 3 };

describe('internal tables', () => {
  it('lists tables outside the schema, without the ones of SQLite', async () => {
    const result = await listTables([
      [/sqlite_master/, ['items', 'library_queue', 'sqlite_sequence'].map((name) => ({ name }))],
      [/FROM "library_queue"/, [{ table_name: 'library_queue', cnt: 2 }]],
      ITEMS_COUNT,
    ]);
    expect(result).toEqual({
      action: 'get_table_list',
      tables: [ITEMS, { name: 'library_queue', recordCount: 2, internal: true }],
    });
  });

  it('still lists the schema when sqlite_master cannot be read', async () => {
    const result = await listTables([[/sqlite_master/, new Error('not supported')], ITEMS_COUNT]);
    expect(result).toEqual({ action: 'get_table_list', tables: [ITEMS] });
  });

  it('still lists the schema when an internal table cannot be counted', async () => {
    const result = await listTables([
      [/sqlite_master/, [{ name: 'broken' }]],
      [/FROM "broken"/, new Error('no such module')],
      ITEMS_COUNT,
    ]);
    expect(result).toEqual({ action: 'get_table_list', tables: [ITEMS] });
  });

  it('reads rows through a table of the schema', async () => {
    const { database, get } = createSqlDatabase([
      [/COUNT\(\*\)/, [{ cnt: 1 }]],
      [/SELECT \* FROM "library_queue"/, [{ seq: 1, payload: 'x' }]],
    ]);
    const result = await handleRequest(
      { action: 'get_table_data', tableName: 'library_queue', page: 1, pageSize: 50 }, database, 'ios',
    );
    expect(result).toMatchObject({ columns: ['seq', 'payload'], totalCount: 1 });
    expect(get.mock.calls.every(([table]) => table === 'items')).toBe(true);
  });

  it('shows the columns of an empty internal table', async () => {
    const { database } = createSqlDatabase([[/COUNT\(\*\)/, [{ cnt: 0 }]], [/PRAGMA table_info/, QUEUE_INFO]]);
    const result = await handleRequest(
      { action: 'get_table_data', tableName: 'library_queue', page: 1, pageSize: 50 }, database, 'ios',
    );
    expect(result).toMatchObject({ columns: ['seq', 'payload', 'error'], rows: [] });
  });

  it('describes the columns and the primary key', async () => {
    const { database } = createSqlDatabase([[/PRAGMA table_info\("library_queue"\)/, QUEUE_INFO]]);
    const result = await handleRequest({ action: 'get_schema', tableName: 'library_queue' }, database, 'ios');
    expect(result).toEqual({
      action: 'get_schema',
      tableName: 'library_queue',
      primaryKey: 'seq',
      columns: [
        { name: 'seq', type: 'number', isOptional: false, isIndexed: true },
        { name: 'payload', type: 'string', isOptional: false, isIndexed: false },
        { name: 'error', type: 'string', isOptional: true, isIndexed: false },
      ],
    });
  });

  it('omits the primary key when it is not a single column', async () => {
    const pairs = [{ name: 'a', type: 'REAL', notnull: 1, pk: 1 }, { name: 'b', type: 'TEXT', notnull: 1, pk: 2 }];
    const { database } = createSqlDatabase([[/PRAGMA table_info/, pairs]]);
    const result = await handleRequest({ action: 'get_schema', tableName: 'pairs' }, database, 'ios');
    expect(result).not.toHaveProperty('primaryKey');
    expect((result as any).columns[0].type).toBe('number');
  });

  it('reports a table that does not exist', async () => {
    const result = await handleRequest(
      { action: 'get_schema', tableName: 'nope' }, createSqlDatabase([]).database, 'ios',
    );
    expect((result as any).error).toContain('nope');
  });

  it('reads a table of the schema whose model is not registered', async () => {
    const { database } = createSqlDatabase([[/COUNT/, [{ cnt: 1 }]], [/SELECT \*/, [{ id: 'a' }]]]);
    const { get } = database.collections;
    database.schema.tables = { orphans: { columns: {} }, ...database.schema.tables };
    database.collections.get = (table: string) => (table === 'orphans' ? null : get(table));
    const result = await handleRequest(
      { action: 'get_table_data', tableName: 'orphans', page: 1, pageSize: 50 }, database, 'ios',
    );
    expect(result).toMatchObject({ rows: [{ id: 'a' }], totalCount: 1 });
  });
});
