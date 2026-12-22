import type { DeleteRecordsRequest, DeleteRecordsResponse } from '@table-tamer/core';
import type { Collection, Database, Model } from '@nozbe/watermelondb';
import { findCollection, findExistingIds, findPrimaryKey } from '../tableInfo';

export async function handleDeleteRecords(
  request: DeleteRecordsRequest,
  database: Database
): Promise<DeleteRecordsResponse> {
  const { tableName, markPending = false } = request;
  const recordIds = [...new Set(request.recordIds)];

  if (recordIds.length === 0) {
    return { action: 'delete_records', deletedCount: 0 };
  }

  const collection = findCollection(database, tableName);
  if (!collection && markPending) {
    throw new Error(`Table "${tableName}" has no model, so its records cannot be marked as pending`);
  }
  const deletedCount = collection
    ? await deleteThroughModel(collection, recordIds, markPending)
    : await deleteThroughSql(database, tableName, recordIds);

  return { action: 'delete_records', deletedCount };
}

/** Goes through WatermelonDB, so that the running app sees the deletion. */
async function deleteThroughModel(
  collection: Collection<Model>,
  recordIds: string[],
  markPending: boolean,
): Promise<number> {
  const { database } = collection;
  return database.write(async () => {
    const found = await Promise.all(recordIds.map((id) => findIfExists(collection, id)));
    const records = found.filter((record): record is Model => record !== null);
    await database.batch(
      records.map((record) =>
        markPending ? record.prepareMarkAsDeleted() : record.prepareDestroyPermanently(),
      ),
    );
    return records.length;
  });
}

async function findIfExists(collection: Collection<Model>, id: string): Promise<Model | null> {
  try {
    return await collection.find(id);
  } catch (error) {
    if (error instanceof Error && error.message.includes('not found')) return null;
    throw error;
  }
}

async function deleteThroughSql(
  database: Database,
  tableName: string,
  recordIds: string[],
): Promise<number> {
  const key = await findPrimaryKey(database, tableName);
  const existingIds = await findExistingIds(database, tableName, key, recordIds);
  if (existingIds.length === 0) return 0;

  const placeholders = existingIds.map(() => '?').join(', ');
  const sql = `DELETE FROM "${tableName}" WHERE "${key}" IN (${placeholders})`;

  await (database.adapter as any).unsafeExecute({ sqls: [[sql, existingIds]] });
  return existingIds.length;
}
