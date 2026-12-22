import type { UpdateRecordRequest, UpdateRecordResponse } from '@table-tamer/core';
import type { Collection, Database, Model } from '@nozbe/watermelondb';
import { Q } from '@nozbe/watermelondb';
import { sanitizedRaw } from '@nozbe/watermelondb/RawRecord';
import { coerceValue } from '../coerceValue';
import { findCollection, findExistingIds, findPrimaryKey } from '../tableInfo';

type SqlValue = ReturnType<typeof coerceValue>;

export async function handleUpdateRecord(
  request: UpdateRecordRequest,
  database: Database
): Promise<UpdateRecordResponse> {
  const { tableName, column } = request;

  const tableSchema = database.schema.tables[tableName];
  const columnSchema = tableSchema?.columns[column];
  if (tableSchema && !columnSchema) {
    throw new Error(`Column "${column}" of table "${tableName}" cannot be edited`);
  }
  const value = coerceValue(columnSchema, request.value);

  const collection = findCollection(database, tableName);
  if (collection) {
    await updateThroughModel(collection, request, value);
  } else {
    await updateThroughSql(database, request, value);
  }
  return { action: 'update_record', success: true };
}

/** Goes through WatermelonDB, so that the running app sees the new value. */
async function updateThroughModel(
  collection: Collection<Model>,
  { recordId, column, markPending = false }: UpdateRecordRequest,
  value: SqlValue,
): Promise<void> {
  const { database } = collection;
  await database.write(async () => {
    const record: any = await collection.find(recordId);
    await refreshFromStorage(collection, record);
    const { _status, _changed, updated_at } = record._raw;

    const prepared = record.prepareUpdate(() => {
      if (markPending) {
        record._setRaw(column, value);
        return;
      }
      // prepareUpdate already touched updated_at: put it back before setting the edited column
      if ('updated_at' in record._raw) record._raw.updated_at = updated_at;
      record._setRaw(column, value);
      record._raw._status = _status;
      record._raw._changed = _changed;
    });
    await database.batch(prepared);
  });
}

/**
 * An update writes every column from memory. SQL changes the row without
 * changing the record in memory, so without this an edit would undo them.
 */
async function refreshFromStorage(collection: Collection<Model>, record: any): Promise<void> {
  const [stored]: any[] = await collection.query(Q.where('id', record.id)).unsafeFetchRaw();
  if (!stored) throw new Error(`Record "${record.id}" not found`);
  // With changes still to be saved, prepareUpdate refuses the edit and nothing can be overwritten
  if (!record._preparedState) Object.assign(record._raw, sanitizedRaw(stored, collection.schema));
}

/** For tables that WatermelonDB does not control. The running app is not told. */
async function updateThroughSql(
  database: Database,
  { tableName, recordId, column, markPending }: UpdateRecordRequest,
  value: SqlValue,
): Promise<void> {
  if (markPending) {
    throw new Error(`Table "${tableName}" has no model, so its records cannot be marked as pending`);
  }
  const key = await findPrimaryKey(database, tableName);
  const [existingId] = await findExistingIds(database, tableName, key, [recordId]);
  if (existingId === undefined) throw new Error(`Record "${recordId}" not found`);

  const param = typeof value === 'boolean' ? Number(value) : value;
  const sql = `UPDATE "${tableName}" SET "${column}" = ? WHERE "${key}" = ?`;
  await (database.adapter as any).unsafeExecute({ sqls: [[sql, [param, recordId]]] });
}
