import { create } from 'zustand';
import { bridge } from '../bridge';
import type { SqlResult } from '../generated/SqlResult';
import {
  addTab, notify, patchTab, refresh, selectTab, useStore, type QueryTab,
} from './store';

/** The same shape that the versions up to 0.6 export. */
export interface SavedQuery {
  id: string;
  name: string;
  sql: string;
  description?: string;
  createdAt: number;
  updatedAt: number;
}

export interface HistoryEntry {
  id: string;
  sql: string;
  timestamp: number;
  executionTimeMs?: number;
  rowCount?: number;
  error?: string;
}

const MAX_HISTORY = 100;
const FILE_VERSION = 1;

export const emptyQueries = () => ({ saved: [] as SavedQuery[], history: [] as HistoryEntry[] });
export const useQueries = create(emptyQueries);
const { getState: get, setState: set } = useQueries;

export async function loadQueries() {
  const [saved, history] = await Promise.all([
    bridge.getSetting<SavedQuery[]>('savedQueries'),
    bridge.getSetting<HistoryEntry[]>('history'),
  ]);
  set({ saved: saved ?? [], history: history ?? [] });
}

function store(key: 'savedQueries' | 'history', value: unknown) {
  bridge.setSetting(key, value).catch((error: unknown) => notify(String(error), true));
}

function setSaved(saved: SavedQuery[]) {
  set({ saved });
  store('savedQueries', saved);
}

// Tabs

export function newQuery(key: number, sql = '', name = 'Query') {
  addTab<QueryTab>(key, {
    kind: 'query', name, sql, savedId: null, isRunning: false, result: null, plan: null, error: null,
  });
}

/** Goes to the last query, or starts one. */
export function openQueries(key: number) {
  const tabs = useStore.getState().sessions.find((session) => session.key === key)?.tabs ?? [];
  const open = tabs.findLast((tab) => tab.kind === 'query');
  if (open) selectTab(key, open.id);
  else newQuery(key);
}

export function openSaved(key: number, query: SavedQuery) {
  const tabs = useStore.getState().sessions.find((session) => session.key === key)?.tabs ?? [];
  const open = tabs.find((tab) => tab.kind === 'query' && tab.savedId === query.id);
  if (open) {
    selectTab(key, open.id);
    return;
  }
  addTab<QueryTab>(key, {
    kind: 'query', name: query.name, sql: query.sql, savedId: query.id,
    isRunning: false, result: null, plan: null, error: null,
  });
}

/** Runs the text, or explains how SQLite would run it. */
export async function runQuery(key: number, tabId: number, sql: string, isPlan = false) {
  const session = useStore.getState().sessions.find((item) => item.key === key);
  const text = sql.trim();
  if (!session?.online || text === '') return;
  const change = (part: Partial<QueryTab>) => patchTab<QueryTab>(key, tabId, part);
  change({ isRunning: true, error: null });
  let result: SqlResult;
  try {
    result = await bridge.runSql(session.device.id, isPlan ? `EXPLAIN QUERY PLAN ${text}` : text);
  } catch (error) {
    change({ isRunning: false, error: String(error), plan: null, ...(!isPlan && { result: null }) });
    if (!isPlan) remember({ sql: text, error: String(error) });
    return;
  }
  if (isPlan) {
    change({ isRunning: false, plan: { ...result, sql: text } });
    return;
  }
  change({ isRunning: false, result: { ...result, sql: text }, plan: null });
  remember({ sql: text, executionTimeMs: result.executionTimeMs, rowCount: result.rowCount });
  // Without columns it may have been a write, and any table may be different now
  if (result.columns.length === 0) await refresh(key);
}

// History

function remember(entry: Omit<HistoryEntry, 'id' | 'timestamp'>) {
  const others = get().history.filter((item) => item.sql !== entry.sql);
  const history = [{ ...entry, id: crypto.randomUUID(), timestamp: Date.now() }, ...others].slice(0, MAX_HISTORY);
  set({ history });
  store('history', history);
}

export function clearHistory() {
  set({ history: [] });
  store('history', []);
}

// Saved

export function saveQuery(name: string, sql: string): SavedQuery {
  const now = Date.now();
  const query = { id: crypto.randomUUID(), name, sql, createdAt: now, updatedAt: now };
  setSaved([...get().saved, query]);
  return query;
}

export function changeSaved(id: string, change: Partial<Pick<SavedQuery, 'name' | 'sql'>>) {
  setSaved(get().saved.map((query) => (query.id === id ? { ...query, ...change, updatedAt: Date.now() } : query)));
}

export function removeSaved(id: string) {
  setSaved(get().saved.filter((query) => query.id !== id));
}

export async function exportSaved(queries: SavedQuery[]) {
  const file = { version: FILE_VERSION, exportedAt: new Date().toISOString(), queries };
  const name = queries.length === 1 ? `${queries[0].name}.json` : 'table-tamer-queries.json';
  try {
    if (await bridge.saveText(name.replace(/[/\\:]/g, '-'), JSON.stringify(file, null, 2))) notify('Queries exported');
  } catch (error) {
    notify(String(error), true);
  }
}

export async function importSaved() {
  try {
    const text = await bridge.openText();
    if (text === null) return;
    const found = readQueries(text);
    const known = new Set(get().saved.map((query) => query.id));
    const added = found.filter((query) => !known.has(query.id));
    if (added.length > 0) setSaved([...get().saved, ...added]);
    notify(added.length === 1 ? '1 query imported' : `${added.length} queries imported`);
  } catch (error) {
    notify(error instanceof SyntaxError ? 'This file has no saved queries' : String(error), true);
  }
}

function readQueries(text: string): SavedQuery[] {
  const file = JSON.parse(text);
  const list: unknown = Array.isArray(file) ? file : file?.queries;
  if (!Array.isArray(list)) throw new SyntaxError();
  const now = Date.now();
  return list
    .filter((item) => typeof item?.sql === 'string' && typeof item?.name === 'string')
    .map((item) => ({ ...item, id: String(item.id ?? crypto.randomUUID()), createdAt: item.createdAt ?? now, updatedAt: item.updatedAt ?? now }));
}
