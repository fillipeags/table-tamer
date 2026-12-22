import { getVersion } from '@tauri-apps/api/app';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { Device } from './generated/Device';
import type { DeviceId } from './generated/DeviceId';
import type { Format } from './generated/Format';
import type { Key } from './generated/Key';
import type { Page } from './generated/Page';
import type { PageQuery } from './generated/PageQuery';
import type { Schema } from './generated/Schema';
import type { ServerStatus } from './generated/ServerStatus';
import type { SqlResult } from './generated/SqlResult';
import type { Table } from './generated/Table';
import type { Update } from './generated/Update';

interface Events {
  'server-status': ServerStatus;
  'device-connected': Device;
  'device-disconnected': DeviceId;
  /** How much of an update was downloaded, in percent. */
  'update-progress': number;
  /** The id of an item of the macOS menu bar. */
  menu: string;
}

/**
 * Everything the interface can ask from the Rust side. No other file imports
 * Tauri, so tests can replace this one. Each call rejects with a message that
 * can be shown to the user.
 */
export const bridge = {
  /** False when the page was opened in a browser, where there is no Rust side. */
  isAvailable: isTauri,
  serverStatus: () => invoke<ServerStatus>('server_status'),
  restartServer: () => invoke<ServerStatus>('restart_server'),
  devices: () => invoke<Device[]>('devices'),
  tables: (device: DeviceId) => invoke<Table[]>('tables', { device }),
  schema: (device: DeviceId, table: string) => invoke<Schema>('schema', { device, table }),
  page: (device: DeviceId, query: PageQuery) => invoke<Page>('page', { device, query }),
  runSql: (device: DeviceId, sql: string) => invoke<SqlResult>('run_sql', { device, sql }),
  /** The path of the database on the device, or an empty text if it does not say. */
  databaseFile: async (device: DeviceId) => {
    const { rows } = await invoke<SqlResult>('run_sql', { device, sql: 'PRAGMA database_list' });
    return String(rows.find((row) => row.name === 'main')?.file ?? '');
  },
  /** Asks where to save. Resolves to the number of records, or null if the person gave up. */
  exportTable: (device: DeviceId, query: PageQuery, format: Format) =>
    invoke<number | null>('export_table', { device, query, format }),
  /** Asks where to save. Resolves to false if the person gave up. */
  saveText: (name: string, text: string) => invoke<boolean>('save_text', { name, text }),
  /** Asks for a JSON file. Resolves to null if the person gave up. */
  openText: () => invoke<string | null>('open_text'),
  version: getVersion,
  /** Resolves to null when this is the newest version. */
  checkUpdate: () => invoke<Update | null>('check_update'),
  /** Downloads what `checkUpdate` found. */
  downloadUpdate: () => invoke<void>('download_update'),
  /** Installs what was downloaded and opens the app again. */
  installUpdate: () => invoke<void>('install_update'),
  updateRecord: (
    device: DeviceId,
    change: { table: string; recordId: string; column: string; value: unknown; markPending: boolean },
  ) => invoke<void>('update_record', { device, ...change }),
  deleteRecords: (
    device: DeviceId,
    change: { table: string; recordIds: string[]; markPending: boolean },
  ) => invoke<number>('delete_records', { device, ...change }),
  getSetting: <T>(key: Key) => invoke<T | null>('get_setting', { key }),
  setSetting: (key: Key, value: unknown) => invoke<void>('set_setting', { key, value }),

  /** Returns the function that stops listening. */
  on<E extends keyof Events>(event: E, handler: (payload: Events[E]) => void): () => void {
    const stop = listen<Events[E]>(event, ({ payload }) => handler(payload));
    return () => void stop.then((unlisten) => unlisten());
  },
};
