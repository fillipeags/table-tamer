import { vi } from 'vitest';
import type { Device } from '../generated/Device';
import type { Filter } from '../generated/Filter';
import type { PageQuery } from '../generated/PageQuery';
import type { SqlResult } from '../generated/SqlResult';
import type { Row } from '../lib/values';

/** The tables of each device, by device id. */
export const data: Record<number, Record<string, Row[]>> = {};
/** What is saved in the settings files. */
export const settings: Record<string, unknown> = {};
/** Where the database of each device is, by device id. */
export const files: Record<number, string> = {};
export const simulator = (name: string) =>
  `/Devices/${name.repeat(8)}-0000-0000-0000-000000000000/data/Containers/Data/Application/x/watermelon.db`;
let handlers: Record<string, (payload: any) => void> = {};

export const emit = (event: string, payload: unknown) => handlers[event]?.(payload);

export function device(id: number, handshake: Partial<Device['handshake']> = {}): Device {
  return {
    id,
    address: '127.0.0.1:5000',
    handshake: {
      appName: 'Demo',
      appVersion: '1.0.0',
      platform: 'ios',
      dbName: 'watermelon',
      schemaVersion: 3,
      readOnly: false,
      capabilities: ['mark-pending'],
      ...handshake,
    },
  };
}

export const items = (count: number): Row[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `r${index}`,
    _status: index % 2 ? 'updated' : 'synced',
    title: `Item ${index}`,
    km: index,
    road_id: 'road1',
  }));

function matches(row: Row, { column, op, value }: Filter) {
  if (op === 'equals') return String(row[column]) === String(value);
  if (op === 'notEquals') return String(row[column]) !== String(value);
  if (op === 'contains') return String(row[column]).includes(String(value));
  return true;
}

const COLUMNS = ['id', '_status', 'title', 'km', 'road_id'];

export const bridge = {
  isAvailable: vi.fn(() => true),
  serverStatus: vi.fn(async () => ({ port: 8765, error: null as string | null, warnings: [] as string[], importError: null as string | null })),
  restartServer: vi.fn(async () => ({ port: 8765, error: null, warnings: [], importError: null })),
  devices: vi.fn(async (): Promise<Device[]> => []),
  tables: vi.fn(async (id: number) =>
    Object.entries(data[id]).map(([name, rows]) => ({ name, recordCount: rows.length, internal: false })),
  ),
  schema: vi.fn(async (_id: number, table: string) => ({
    tableName: table,
    primaryKey: null,
    columns: COLUMNS.filter((name) => name !== '_status').map((name) => ({
      name,
      type: name === 'km' ? 'number' : 'string',
      isOptional: name === 'title',
      isIndexed: name === 'id',
    })),
  })),
  page: vi.fn(async (id: number, query: PageQuery) => {
    const rows = data[id][query.table].filter((row) => query.filters.every((item) => matches(row, item)));
    return {
      columns: COLUMNS,
      rows: rows.slice(query.offset, query.offset + query.limit).map((row) => ({ ...row })),
      total: rows.length,
    };
  }),
  updateRecord: vi.fn(
    async (id: number, change: { table: string; recordId: string; column: string; value: unknown; markPending: boolean }) => {
      const row = data[id][change.table].find((item) => item.id === change.recordId);
      if (row) row[change.column] = change.value;
    },
  ),
  deleteRecords: vi.fn(async (id: number, change: { table: string; recordIds: string[]; markPending: boolean }) => {
    data[id][change.table] = data[id][change.table].filter((row) => !change.recordIds.includes(String(row.id)));
    return change.recordIds.length;
  }),
  databaseFile: vi.fn(async (id: number) => files[id] ?? ''),
  runSql: vi.fn(async (_id: number, _sql: string): Promise<SqlResult> => ({
    columns: ['id', 'km'], rows: [{ id: 'b', km: 2 }, { id: 'a', km: 10 }], rowCount: 2, executionTimeMs: 6,
  })),
  exportTable: vi.fn(async (_id: number, _query: PageQuery, _format: string): Promise<number | null> => 250),
  saveText: vi.fn(async (_name: string, _text: string) => true),
  openText: vi.fn(async (): Promise<string | null> => null),
  version: vi.fn(async () => '1.2.3'),
  checkUpdate: vi.fn(async (): Promise<{ version: string } | null> => null),
  downloadUpdate: vi.fn(async () => {}),
  installUpdate: vi.fn(async () => {}),
  getSetting: vi.fn(async (key: string): Promise<unknown> => settings[key] ?? null),
  setSetting: vi.fn(async (_key: string, _value: unknown) => {}),
  on: (event: string, handler: (payload: any) => void) => {
    handlers[event] = handler;
    return () => delete handlers[event];
  },
};

export function reset() {
  handlers = {};
  for (const key of Object.keys(files)) delete files[Number(key)];
  for (const key of Object.keys(settings)) delete settings[key];
  for (const key of Object.keys(data)) delete data[Number(key)];
  data[1] = { items: items(250), roads: [{ id: 'road1', title: 'Main road' }] };
  data[2] = { items: items(3) };
  Object.values(bridge).forEach((method) => 'mockReset' in method && method.mockReset());
}
