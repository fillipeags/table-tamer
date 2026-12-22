import { create } from 'zustand';
import { bridge } from '../bridge';
import type { Device } from '../generated/Device';
import type { DeviceId } from '../generated/DeviceId';
import type { Filter } from '../generated/Filter';
import type { ServerStatus } from '../generated/ServerStatus';
import type { Sort } from '../generated/Sort';
import type { SqlResult } from '../generated/SqlResult';
import type { Table } from '../generated/Table';
import { isBlank, isSame, toText, type Row, type Value } from '../lib/values';

export type Theme = 'system' | 'light' | 'dark';

export type Font = 'geist' | 'system';

export interface Settings {
  theme: Theme;
  font: Font;
  accent: string;
  /** Null keeps the color of the theme. */
  background: string | null;
  surface: string | null;
  /** The Rust side reads these two when the server starts. */
  port: number;
  localOnly: boolean;
  /** Zero is never. */
  refreshSeconds: number;
  sidebar: boolean;
  sidebarWidth: number;
  recordPanel: boolean;
  /** Pinned tables of each app. */
  pinned: Record<string, string[]>;
}

export interface TableTab {
  kind: 'table';
  id: number;
  table: string;
  view: 'data' | 'structure';
  sort: Sort | null;
  filters: Filter[];
  hidden: string[];
  widths: Record<string, number>;
  /** The record keeps its cursor when the rows move. */
  cursor: { row: number; column: string; recordId?: string | null } | null;
  /** Rows picked for a group action, by record id. */
  picked: Record<string, Row>;
}

export interface QueryResult extends SqlResult {
  /** The text that gave this result. */
  sql: string;
}

export interface QueryTab {
  kind: 'query';
  id: number;
  name: string;
  sql: string;
  savedId: string | null;
  isRunning: boolean;
  result: QueryResult | null;
  plan: QueryResult | null;
  error: string | null;
}

export interface GraphTab {
  kind: 'graph';
  id: number;
  /** The table in the center, or null to show all of them. */
  table: string | null;
}

export interface UserTab {
  kind: 'user';
  id: number;
}

export type Tab = TableTab | QueryTab | GraphTab | UserTab;

export type DialogName = 'settings' | 'about' | 'search';

export interface Edit {
  table: string;
  primaryKey: string;
  recordId: string;
  column: string;
  before: Value;
  after: Value;
  error?: string;
}

/** The work on one app. It outlives the connection, because Metro reloads the app all the time. */
export interface Session {
  key: number;
  device: Device;
  online: boolean;
  tables: Table[];
  error: string | null;
  refreshedAt: number | null;
  /** Goes up when the rows on screen have to be read again. */
  version: number;
  tabs: Tab[];
  activeTab: number | null;
  edits: Edit[];
  /** What tells this install from others. Undefined while it is not known, null when the device does not say. */
  place: string | null | undefined;
  /** Sessions that this device may continue. Only the person knows. */
  maybe: number[];
}

export interface Toast {
  id: number;
  text: string;
  isError: boolean;
}

interface State {
  status: ServerStatus | null;
  sessions: Session[];
  active: number | null;
  settings: Settings;
  toasts: Toast[];
  dialog: DialogName | null;
  /** Settings changed while the saved ones were on their way. Null when they are here. */
  early: Partial<Settings> | null;
}

export const DEFAULT_PORT = 8765;
export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  font: 'geist',
  accent: '#005dff',
  background: null,
  surface: null,
  port: DEFAULT_PORT,
  localOnly: false,
  refreshSeconds: 0,
  sidebar: true,
  sidebarWidth: 248,
  recordPanel: true,
  pinned: {},
};
const TOAST_MS = 3000;
const ERROR_TOAST_MS = 8000;

let nextId = 1;

export const initialState = (): State => ({
  status: null,
  sessions: [],
  active: null,
  settings: DEFAULT_SETTINGS,
  toasts: [],
  dialog: null,
  early: null,
});

export const useStore = create<State>(initialState);
const { getState: get, setState: set } = useStore;

export const useSession = () =>
  useStore((state) => state.sessions.find((session) => session.key === state.active) ?? null);

export const currentTab = (session: Session) =>
  session.tabs.find((tab) => tab.id === session.activeTab) ?? null;

export const canEdit = (session: Session) => session.online && !session.device.handshake.readOnly;

export const canMarkPending = (session: Session) =>
  session.device.handshake.capabilities.includes('mark-pending');

function findSession(key: number) {
  return get().sessions.find((session) => session.key === key);
}

function patchSession(key: number, change: (session: Session) => Partial<Session>) {
  set(({ sessions }) => ({
    sessions: sessions.map((session) =>
      session.key === key ? { ...session, ...change(session) } : session,
    ),
  }));
}

export function notify(text: string, isError = false) {
  const id = nextId++;
  set(({ toasts }) => ({ toasts: [...toasts, { id, text, isError }] }));
  setTimeout(() => dismiss(id), isError ? ERROR_TOAST_MS : TOAST_MS);
}

export function dismiss(id: number) {
  set(({ toasts }) => ({ toasts: toasts.filter((toast) => toast.id !== id) }));
}

// Devices

/** Loads what is saved and follows the server. Returns the function that stops following. */
export function start(): () => void {
  const left = new Set<DeviceId>();
  const load = async () => {
    const [status, saved, devices] = await Promise.all([
      bridge.serverStatus(),
      bridge.getSetting<Partial<Settings>>('settings'),
      bridge.devices(),
    ]);
    const { early } = get();
    set({ status, settings: { ...DEFAULT_SETTINGS, ...saved, ...early }, early: null });
    if (early && Object.keys(early).length > 0) saveSettings(early);
    devices.filter((device) => !left.has(device.id)).forEach(connected);
  };
  const stops = [
    bridge.on('server-status', (status) => set({ status })),
    bridge.on('device-connected', connected),
    bridge.on('device-disconnected', (id) => {
      left.add(id);
      disconnected(id);
    }),
  ];
  set({ early: {} });
  load().catch((error: unknown) => notify(String(error), true));
  return () => stops.forEach((stop) => stop());
}

export function connected(device: Device) {
  const { sessions, active } = get();
  if (sessions.some((session) => session.device.id === device.id)) return;
  const session: Session = {
    key: nextId++,
    device,
    online: true,
    tables: [],
    error: null,
    refreshedAt: null,
    version: 0,
    tabs: [],
    activeTab: null,
    edits: [],
    place: undefined,
    maybe: [],
  };
  set({ sessions: [...sessions, session] });
  const current = sessions.find((item) => item.key === active);
  if (!current) set({ active: session.key });
  void refresh(session.key);
  void findPlace(session.key, device.id);
}

export function disconnected(id: DeviceId) {
  const session = get().sessions.find((item) => item.device.id === id);
  if (!session) return;
  if (isEmpty(session)) forget(session.key);
  else patchSession(session.key, () => ({ online: false }));
  matchSessions();
}

const isEmpty = (session: Session) => session.tabs.length === 0 && session.edits.length === 0;

function isSameApp({ handshake: a }: Device, { handshake: b }: Device) {
  return a.appName === b.appName && a.platform === b.platform && a.dbName === b.dbName;
}

async function findPlace(key: number, id: DeviceId) {
  const file = await bridge.databaseFile(id).catch(() => '');
  patchSession(key, () => ({ place: placeOf(file) }));
  matchSessions();
}

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const SIMULATOR = new RegExp(`/Devices/(${UUID})/`, 'i');
const INSTALL = new RegExp(`/(${UUID})/`, 'i');

/** On iOS the path has the id of the simulator or of the install. On Android it is the same everywhere. */
function placeOf(file: string): string | null {
  const simulator = SIMULATOR.exec(file)?.[1];
  if (simulator) return `simulator ${simulator}`;
  const install = INSTALL.exec(file)?.[1];
  return install ? `install ${install}` : null;
}

/** An install id changes when the app is installed again, but the id of a simulator never does. */
function isAnother({ place: a }: Session, { place: b }: Session) {
  return Boolean(a?.startsWith('simulator') && b?.startsWith('simulator') && a !== b);
}

/**
 * Finds the sessions that the connected devices continue. A change must never
 * go to another device, so without a sure match it is the person who decides.
 */
function matchSessions() {
  for (const { key } of get().sessions) {
    const fresh = findSession(key);
    if (!fresh?.online || fresh.place === undefined) continue;
    if (!isEmpty(fresh) && fresh.maybe.length === 0) continue;
    const waiting = get().sessions.filter(
      (session) => !session.online && isSameApp(session.device, fresh.device) && !isAnother(session, fresh),
    );
    const sure = waiting.filter((session) => fresh.place && session.place === fresh.place);
    if (isEmpty(fresh) && sure.length === 1) resume(sure[0].key, key, true);
    else if (isEmpty(fresh) && waiting.length === 1 && waiting[0].edits.length === 0) resume(waiting[0].key, key);
    else patchSession(key, () => ({ maybe: waiting.map((session) => session.key) }));
  }
}

/** Gives the device of one session to an earlier one, and closes the first. */
export function resume(earlier: number, from: number, isSure = false) {
  const session = findSession(from);
  if (!session) return;
  const { device, place } = session;
  const { active } = get();
  forget(from);
  patchSession(earlier, ({ tabs }) => ({
    device,
    place,
    online: true,
    error: null,
    // The records of another device may be others
    tabs: isSure ? tabs : tabs.map((tab) => (tab.kind === 'table' ? { ...tab, cursor: null, picked: {} } : tab)),
  }));
  if (active === from) set({ active: earlier });
  void refresh(earlier);
}

export function choose(key: number) {
  set({ active: key });
}

export function forget(key: number) {
  set(({ sessions, active }) => {
    const left = sessions.filter((session) => session.key !== key);
    return { sessions: left, active: active === key ? (left[0]?.key ?? null) : active };
  });
}

/** Same as `refresh`, and says which tables have more or fewer records than before. */
export async function refreshAndTell(key: number) {
  const before = findSession(key)?.tables ?? [];
  await refresh(key);
  const session = findSession(key);
  if (!session || session.error) return;
  notify(changesBetween(before, session.tables));
}

const TOLD_CHANGES = 3;

function changesBetween(before: Table[], after: Table[]): string {
  const old = new Map(before.map((table) => [table.name, table.recordCount]));
  const changes = after.flatMap(({ name, recordCount }) => {
    const difference = recordCount - (old.get(name) ?? 0);
    if (!old.has(name)) return [`${name} is new`];
    return difference === 0 ? [] : [`${name} ${difference > 0 ? '+' : '−'}${Math.abs(difference).toLocaleString()}`];
  });
  if (changes.length === 0) return 'Up to date, same number of records';
  const more = changes.length - TOLD_CHANGES;
  return changes.slice(0, TOLD_CHANGES).join(', ') + (more > 0 ? ` and ${more} more` : '');
}

/** Reads the list of tables and then whatever is on screen. */
export async function refresh(key: number) {
  const session = findSession(key);
  if (!session?.online) return;
  const { id } = session.device;
  try {
    const tables = await bridge.tables(id);
    patchSession(key, (current) =>
      current.device.id === id
        ? { tables, error: null, refreshedAt: Date.now(), version: current.version + 1 }
        : {},
    );
  } catch (error) {
    patchSession(key, (current) => (current.device.id === id ? { error: String(error) } : {}));
  }
}

// Tabs

type NewTab<T extends Tab> = Omit<T, 'id'>;

/** Adds a tab and shows it. Returns its id. */
export function addTab<T extends Tab>(key: number, tab: NewTab<T>): number {
  const id = nextId++;
  patchSession(key, ({ tabs }) => ({ activeTab: id, tabs: [...tabs, { ...tab, id } as Tab] }));
  return id;
}

export function openTable(
  key: number,
  table: string,
  { newTab, ...change }: Partial<TableTab> & { newTab?: boolean } = {},
) {
  const tabs = findSession(key)?.tabs ?? [];
  const open = newTab ? undefined : tabs.find((tab) => tab.kind === 'table' && tab.table === table);
  if (open) {
    patchTab<TableTab>(key, open.id, change);
    selectTab(key, open.id);
    return;
  }
  addTab<TableTab>(key, {
    kind: 'table',
    table,
    view: 'data',
    sort: null,
    filters: [],
    hidden: [],
    widths: {},
    cursor: null,
    picked: {},
    ...change,
  });
}

/** The graph and the user have one tab each. */
export function openGraph(key: number, table?: string) {
  const open = findSession(key)?.tabs.find((tab) => tab.kind === 'graph');
  if (!open) {
    addTab<GraphTab>(key, { kind: 'graph', table: table ?? null });
    return;
  }
  if (table) patchTab<GraphTab>(key, open.id, { table });
  selectTab(key, open.id);
}

/** Goes to the last table, or to the choice of one. */
export function showTables(key: number) {
  const tab = findSession(key)?.tabs.findLast((item) => item.kind === 'table');
  patchSession(key, () => ({ activeTab: tab?.id ?? null }));
}

export function openUser(key: number) {
  const open = findSession(key)?.tabs.find((tab) => tab.kind === 'user');
  if (open) selectTab(key, open.id);
  else addTab<UserTab>(key, { kind: 'user' });
}

export function selectTab(key: number, id: number) {
  patchSession(key, () => ({ activeTab: id }));
}

export function closeTab(key: number, id: number) {
  patchSession(key, ({ tabs, activeTab }) => {
    const index = tabs.findIndex((tab) => tab.id === id);
    const left = tabs.filter((tab) => tab.id !== id);
    const next = left[Math.min(index, left.length - 1)]?.id ?? null;
    return { tabs: left, activeTab: activeTab === id ? next : activeTab };
  });
}

export function patchTab<T extends Tab>(key: number, id: number, change: Partial<T>) {
  // Another order or filter is another list, where the cursor and the picked rows mean nothing
  const isNewList = 'sort' in change || 'filters' in change;
  patchSession(key, ({ tabs }) => ({
    tabs: tabs.map((tab) =>
      tab.id === id
        ? ({ ...tab, ...(isNewList && { cursor: null, picked: {} }), ...change } as Tab)
        : tab,
    ),
  }));
}

// Edits

const isSameCell = (a: Edit, b: Edit) =>
  a.table === b.table && a.recordId === b.recordId && a.column === b.column;

export function stage(key: number, edit: Edit) {
  patchSession(key, ({ edits }) => {
    const earlier = edits.find((item) => isSameCell(item, edit));
    // After a problem the person saw the new value and typed over it
    const before = earlier && !earlier.error ? earlier.before : edit.before;
    const others = edits.filter((item) => !isSameCell(item, edit));
    return { edits: isSame(before, edit.after) ? others : [...others, { ...edit, before }] };
  });
}

export function unstage(key: number, edit: Edit) {
  patchSession(key, ({ edits }) => ({ edits: edits.filter((item) => !isSameCell(item, edit)) }));
}

export function discard(key: number) {
  patchSession(key, () => ({ edits: [] }));
}

/** Writes the edits in order and stops at the first problem. Returns whether all were written. */
export async function apply(key: number, markPending: boolean): Promise<boolean> {
  const session = findSession(key);
  if (!session) return false;
  const { id } = session.device;
  let isDone = true;
  for (const edit of session.edits) {
    try {
      await write(id, edit, markPending);
      unstage(key, edit);
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      patchSession(key, ({ edits }) => ({
        edits: edits.map((item) => (isSameCell(item, edit) ? { ...item, error: text } : item)),
      }));
      isDone = false;
      break;
    }
  }
  patchSession(key, ({ version }) => ({ version: version + 1 }));
  return isDone;
}

/** The value is read again first: the app may have changed it, or this may be another device. */
async function write(device: DeviceId, edit: Edit, markPending: boolean) {
  const { table, primaryKey, recordId, column, before, after } = edit;
  const { rows } = await bridge.page(device, {
    table,
    offset: 0,
    limit: 1,
    sort: null,
    filters: [{ column: primaryKey, op: 'equals', value: recordId }],
  });
  if (rows.length === 0) throw new Error('This record is no longer on the device');
  const current = rows[0][column];
  // Written before, but the answer was lost
  if (!markPending && isSame(current, after)) return;
  if (!isSame(current, before)) {
    const shown = isBlank(current) ? 'NULL' : `"${toText(current)}"`;
    throw new Error(`The app changed this value to ${shown} after you edited it`);
  }
  await bridge.updateRecord(device, { table, recordId, column, value: after, markPending });
}

/** Returns whether it worked. The error goes to a message on screen. */
export async function remove(
  key: number,
  table: string,
  recordIds: string[],
  markPending: boolean,
): Promise<boolean> {
  const session = findSession(key);
  if (!session) return false;
  try {
    const count = await bridge.deleteRecords(session.device.id, { table, recordIds, markPending });
    const isGone = (edit: Edit) => edit.table === table && recordIds.includes(edit.recordId);
    patchSession(key, ({ edits, tabs }) => ({
      edits: edits.filter((edit) => !isGone(edit)),
      tabs: tabs.map((tab) =>
        tab.kind === 'table' && tab.table === table ? { ...tab, cursor: null, picked: {} } : tab,
      ),
    }));
    notify(count === 1 ? 'Record deleted' : `${count} records deleted`);
    return true;
  } catch (error) {
    notify(String(error), true);
    return false;
  } finally {
    await refresh(key);
  }
}

export function showDialog(dialog: DialogName | null) {
  set({ dialog });
}

// Settings

export function saveSettings(change: Partial<Settings>) {
  const { early } = get();
  const settings = { ...get().settings, ...change };
  set({ settings, early: early && { ...early, ...change } });
  // Saving now would erase what is still on its way
  if (early) return;
  bridge.setSetting('settings', settings).catch((error: unknown) => notify(String(error), true));
}

/** Saves first, because the server reads the file when it starts again. */
export async function changeServer(change: Pick<Settings, 'port' | 'localOnly'>): Promise<boolean> {
  const settings = { ...get().settings, ...change };
  try {
    await bridge.setSetting('settings', settings);
    set({ settings });
    const status = await bridge.restartServer();
    set({ status });
    return status.error === null;
  } catch (error) {
    notify(String(error), true);
    return false;
  }
}

export function togglePin(app: string, table: string) {
  const { pinned } = get().settings;
  const tables = pinned[app] ?? [];
  const next = tables.includes(table)
    ? tables.filter((name) => name !== table)
    : [...tables, table];
  saveSettings({ pinned: { ...pinned, [app]: next } });
}
