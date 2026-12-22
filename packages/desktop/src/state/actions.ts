import { useEffect } from 'react';
import { newQuery, openQueries } from './queries';
import { closeTab, openGraph, openUser, refreshAndTell, saveSettings, showDialog, useStore } from './store';

/** What the keyboard, the search and the macOS menu bar can do. `menu.rs` uses the same ids. */
export type Action =
  | 'about' | 'settings' | 'new-query' | 'close-tab' | 'search' | 'refresh' | 'sidebar' | 'record-panel'
  | 'save-query' | 'sql' | 'graph' | 'user';

/** With the main modifier key. */
export const SHORTCUTS: { action: Action; key: string; label: string }[] = [
  { action: 'search', key: 'K', label: 'Search tables and commands' },
  { action: 'refresh', key: 'R', label: 'Refresh' },
  { action: 'new-query', key: 'T', label: 'New query' },
  { action: 'save-query', key: 'S', label: 'Save query' },
  { action: 'close-tab', key: 'W', label: 'Close tab' },
  { action: 'sidebar', key: 'B', label: 'Show or hide the side list' },
  { action: 'record-panel', key: 'I', label: 'Show or hide the record panel' },
  { action: 'settings', key: ',', label: 'Settings' },
];

let saveOpenQuery: (() => void) | null = null;

/** The query on screen says how it is saved, because a new one asks for a name first. */
export function useSaveAction(save: () => void) {
  useEffect(() => {
    saveOpenQuery = save;
    return () => {
      saveOpenQuery = null;
    };
  });
}

export function run(action: Action) {
  const { settings, sessions, active, dialog } = useStore.getState();
  if (action === 'settings' || action === 'about') return showDialog(action);
  if (action === 'sidebar') return saveSettings({ sidebar: !settings.sidebar });
  if (action === 'record-panel') return saveSettings({ recordPanel: !settings.recordPanel });
  if (action === 'save-query') return saveOpenQuery?.();
  if (action === 'search') return showDialog(dialog === 'search' ? null : 'search');

  const session = sessions.find((item) => item.key === active);
  if (!session) return;
  const { key, activeTab, tabs } = session;
  const tab = tabs.find((item) => item.id === activeTab);
  if (action === 'close-tab' && tab) closeTab(key, tab.id);
  if (action === 'refresh') void refreshAndTell(key);
  if (action === 'new-query') newQuery(key);
  if (action === 'sql') openQueries(key);
  if (action === 'graph') openGraph(key, tab?.kind === 'table' ? tab.table : undefined);
  if (action === 'user') openUser(key);
}
