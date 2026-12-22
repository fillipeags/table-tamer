import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Database, Model, appSchema, tableSchema } from '@nozbe/watermelondb';
import LokiJSAdapter from '@nozbe/watermelondb/adapters/lokijs';
import { handleRequest } from '../handlers';

class Item extends Model {
  static table = 'items';
  get updatedAt() {
    return this._getRaw('updated_at' as any);
  }
}

class Note extends Model {
  static table = 'notes';
}

const schema = appSchema({
  version: 1,
  tables: [
    tableSchema({
      name: 'items',
      columns: [
        { name: 'title', type: 'string' },
        { name: 'km', type: 'number' },
        { name: 'updated_at', type: 'number' },
      ],
    }),
    tableSchema({ name: 'notes', columns: [{ name: 'body', type: 'string' }] }),
  ],
});

function createDatabase() {
  const adapter = new LokiJSAdapter({
    schema,
    dbName: 'test',
    useWebWorker: false,
    useIncrementalIndexedDB: false,
    extraLokiOptions: { autosave: false },
  });
  return new Database({ adapter, modelClasses: [Item, Note] });
}

let database: Database;

async function createItem(raw: Record<string, unknown> = {}): Promise<Item> {
  return database.write(async () => {
    const item = database.get<Item>('items').prepareCreateFromDirtyRaw({
      id: 'a', _status: 'synced', _changed: '', title: 'old', km: 1, updated_at: 100, ...raw,
    } as any);
    await database.batch(item);
    return item;
  });
}

/** Same effect as SQL: changes the stored row but not the record that the app has in memory. */
async function changeBehindTheCache(changes: Record<string, unknown>): Promise<void> {
  await database.write(async () => {
    const raw = { ...(await storedRow()), ...changes };
    delete raw.$loki;
    delete raw.meta;
    await database.adapter.batch([['update', 'items', raw]] as any);
  });
}

/** The row as stored, not the copy that the app keeps in memory. */
async function storedRow(id = 'a'): Promise<any> {
  const rows: any[] = await database.get('items').query().unsafeFetchRaw();
  return rows.find((row) => row.id === id);
}

const update = (request: Record<string, unknown>) =>
  handleRequest(
    { action: 'update_record', tableName: 'items', recordId: 'a', column: 'km', value: '9', ...request } as any,
    database, 'ios',
  );

const remove = (recordIds: string[], markPending?: boolean) =>
  handleRequest({ action: 'delete_records', tableName: 'items', recordIds, markPending }, database, 'ios');

beforeEach(() => {
  database = createDatabase();
});

describe('update_record through WatermelonDB', () => {
  it('stores a number and tells the app', async () => {
    const item = await createItem();
    const seen: unknown[] = [];
    const subscription = item.observe().subscribe((record: any) => seen.push(record._raw.km));

    expect(await update({})).toEqual({ action: 'update_record', success: true });

    subscription.unsubscribe();
    expect(seen).toEqual([1, 9]);
    expect((await storedRow()).km).toBe(9);
  });

  it('keeps the record synced and touches no other column by default', async () => {
    await createItem();
    await update({});
    expect(await storedRow()).toMatchObject({ _status: 'synced', _changed: '', title: 'old', updated_at: 100 });
  });

  it('keeps pending changes that the app already had', async () => {
    await createItem({ _status: 'updated', _changed: 'title' });
    await update({});
    expect(await storedRow()).toMatchObject({ _status: 'updated', _changed: 'title', km: 9 });
  });

  it('does not add updated_at to a table without it', async () => {
    await database.write(async () => {
      await database.batch(database.get('notes').prepareCreateFromDirtyRaw({ id: 'n', _status: 'synced', _changed: '', body: 'old' } as any));
    });
    await update({ tableName: 'notes', recordId: 'n', column: 'body', value: 'new' });
    const [row]: any[] = await database.get('notes').query().unsafeFetchRaw();
    expect(row).toMatchObject({ body: 'new', _status: 'synced' });
    expect(row).not.toHaveProperty('updated_at');
  });

  it('lets the user edit updated_at itself', async () => {
    await createItem();
    await update({ column: 'updated_at', value: '200' });
    expect((await storedRow()).updated_at).toBe(200);
  });

  it('marks the record as pending when asked', async () => {
    await createItem();
    await update({ markPending: true });
    const row = await storedRow();
    expect(row._status).toBe('updated');
    expect(row._changed.split(',')).toContain('km');
    expect(row.updated_at).toBeGreaterThan(100);
  });

  it('does not bring a deleted record back when marking as pending', async () => {
    await createItem({ _status: 'deleted' });
    expect(await update({ markPending: true })).toHaveProperty('error');
    expect((await storedRow())?._status ?? 'deleted').toBe('deleted');
  });

  it.each(['id', '_status', '_changed', 'missing'])('refuses to edit column %s', async (column) => {
    await createItem();
    const before = { ...(await storedRow()) };
    expect((await update({ column, value: 'x' }) as any).error).toContain(column);
    expect(await storedRow()).toEqual(before);
  });

  it('keeps what SQL changed in the other columns', async () => {
    await createItem();
    await changeBehindTheCache({ title: 'via-sql', _status: 'updated', _changed: 'title' });
    await update({});
    expect(await storedRow()).toMatchObject({ title: 'via-sql', km: 9, _status: 'updated', _changed: 'title' });
  });

  it('refuses to edit a record that the app has prepared to change', async () => {
    const item = await createItem();
    (item as any)._preparedState = 'update';
    expect(await update({})).toHaveProperty('error');
    expect((item as any)._raw.km).toBe(1);
  });

  it('refuses an invalid number', async () => {
    await createItem();
    expect((await update({ value: 'abc' }) as any).error).toContain('km');
    expect((await storedRow()).km).toBe(1);
  });

  it('reports a record that no longer exists', async () => {
    expect(await update({ recordId: 'gone' })).toHaveProperty('error');
  });
});

describe('delete_records through WatermelonDB', () => {
  it('removes the row by default', async () => {
    await createItem();
    expect(await remove(['a'])).toEqual({ action: 'delete_records', deletedCount: 1 });
    expect(await storedRow()).toBeUndefined();
  });

  it('keeps the row for the next sync when asked', async () => {
    await createItem();
    await remove(['a'], true);
    expect(await database.adapter.getDeletedRecords('items' as any)).toEqual(['a']);
  });

  it('counts only the records that existed', async () => {
    await createItem();
    expect(await remove(['a', 'gone'])).toEqual({ action: 'delete_records', deletedCount: 1 });
  });

  it('deletes a repeated id once', async () => {
    await createItem();
    expect(await remove(['a', 'a'])).toEqual({ action: 'delete_records', deletedCount: 1 });
  });

  it('reports errors other than a missing record', async () => {
    await createItem();
    vi.spyOn(database.get('items'), 'find').mockRejectedValue(new Error('disk I/O error'));
    expect(await remove(['a'])).toEqual({ action: 'delete_records', error: 'disk I/O error' });
  });
});

describe('tables without a model', () => {
  const KEY_INFO = [{ name: 'key', pk: 1 }, { name: 'value', pk: 0 }];

  function createSqlDatabase(tableInfo: Record<string, unknown>[], existing: string[] = ['k']) {
    const unsafeExecute = vi.fn().mockResolvedValue(undefined);
    const query = (clause: any) => ({
      unsafeFetchRaw: async () =>
        clause.sql.startsWith('PRAGMA')
          ? tableInfo
          : existing.filter((id) => clause.values.includes(id)).map((id) => ({ id })),
    });
    const orphans = { columns: { km: { name: 'km', type: 'number' } } };
    return {
      unsafeExecute,
      database: {
        schema: { tables: { orphans, items: { columns: {} } } },
        adapter: { unsafeExecute },
        collections: { get: (table: string) => (table === 'items' ? { query } : null) },
      } as any,
    };
  }

  const editValue = (target: any, request: Record<string, unknown> = {}) =>
    handleRequest(
      { action: 'update_record', tableName: 'local_storage', recordId: 'k', column: 'value', value: '9', ...request } as any,
      target, 'ios',
    );
  const deleteRows = (target: any, recordIds: string[], request: Record<string, unknown> = {}) =>
    handleRequest({ action: 'delete_records', tableName: 'local_storage', recordIds, ...request } as any, target, 'ios');

  it.each([
    ["O'Brien; DROP TABLE users;--", "O'Brien; DROP TABLE users;--"],
    [null, null],
    [25, 25],
    [true, 1],
    [false, 0],
  ])('edits %j by the primary key, as a parameter', async (value, stored) => {
    const { database: target, unsafeExecute } = createSqlDatabase(KEY_INFO);
    expect(await editValue(target, { value })).toEqual({ action: 'update_record', success: true });
    expect(unsafeExecute).toHaveBeenCalledWith({
      sqls: [['UPDATE "local_storage" SET "value" = ? WHERE "key" = ?', [stored, 'k']]],
    });
  });

  it('reports a row that does not exist', async () => {
    const { database: target, unsafeExecute } = createSqlDatabase(KEY_INFO);
    expect((await editValue(target, { recordId: 'gone' }) as any).error).toContain('gone');
    expect(unsafeExecute).not.toHaveBeenCalled();
  });

  it('deletes and counts only the rows that exist', async () => {
    const { database: target, unsafeExecute } = createSqlDatabase(KEY_INFO, ['k', "it's"]);
    expect(await deleteRows(target, ['k', 'gone', "it's"])).toEqual({ action: 'delete_records', deletedCount: 2 });
    expect(unsafeExecute).toHaveBeenCalledWith({
      sqls: [['DELETE FROM "local_storage" WHERE "key" IN (?, ?)', ['k', "it's"]]],
    });
  });

  it('runs nothing when no row exists', async () => {
    const { database: target, unsafeExecute } = createSqlDatabase(KEY_INFO);
    expect(await deleteRows(target, ['gone'])).toEqual({ action: 'delete_records', deletedCount: 0 });
    expect(unsafeExecute).not.toHaveBeenCalled();
  });

  it('refuses when no single column identifies the row', async () => {
    const { database: target, unsafeExecute } = createSqlDatabase([{ name: 'a', pk: 1 }, { name: 'b', pk: 2 }]);
    expect((await deleteRows(target, ['k'], { tableName: 'pairs' }) as any).error).toContain('pairs');
    expect(unsafeExecute).not.toHaveBeenCalled();
  });

  it('edits a table of the schema whose model is not registered', async () => {
    const { database: target, unsafeExecute } = createSqlDatabase([]);
    await editValue(target, { tableName: 'orphans', column: 'km' });
    expect(unsafeExecute).toHaveBeenCalledWith({
      sqls: [['UPDATE "orphans" SET "km" = ? WHERE "id" = ?', [9, 'k']]],
    });
    expect(await editValue(target, { tableName: 'orphans', column: '_status' })).toHaveProperty('error');
  });

  it('deletes from a table of the schema whose model is not registered', async () => {
    const { database: target } = createSqlDatabase([]);
    expect(await deleteRows(target, ['k'], { tableName: 'orphans' })).toMatchObject({ deletedCount: 1 });
  });

  it('refuses to mark as pending, which only WatermelonDB can do', async () => {
    const { database: target, unsafeExecute } = createSqlDatabase(KEY_INFO);
    expect(await editValue(target, { markPending: true })).toHaveProperty('error');
    expect(await deleteRows(target, ['k'], { markPending: true })).toHaveProperty('error');
    expect(unsafeExecute).not.toHaveBeenCalled();
  });
});
