import {
  CheckCircleIcon, DatabaseIcon, LockSimpleIcon, LockSimpleOpenIcon, PlugsIcon, TableIcon, WarningCircleIcon, WarningIcon,
} from '@phosphor-icons/react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { bridge } from './bridge';
import { StagedBar } from './components/Edits';
import { Offline } from './components/Offline';
import { Rail } from './components/Rail';
import { Search } from './components/Search';
import { SettingsDialog } from './components/SettingsDialog';
import { Sidebar } from './components/Sidebar';
import { TableView } from './components/TableView';
import { Tabs } from './components/Tabs';
import { TopBar } from './components/TopBar';
import { UpdateButton } from './components/UpdateButton';
import { UserView } from './components/UserView';
import { isCommand, platformClass } from './lib/keys';
import { colorsOf } from './lib/theme';
import { run, SHORTCUTS, type Action } from './state/actions';
import { loadQueries } from './state/queries';
import {
  currentTab, DEFAULT_SETTINGS, notify, refresh, resume, start, useSession, useStore, type Session, type Settings, type Tab,
} from './state/store';
import { startUpdates } from './state/updates';
import { loadUsers } from './state/user';

// The editor and the graph are heavy, so they load when first used
const GraphView = lazy(() => import('./components/GraphView'));
const QueryView = lazy(() => import('./components/QueryView'));

export function App() {
  return bridge.isAvailable() ? <Desktop /> : <OpenedInBrowser />;
}

function OpenedInBrowser() {
  useTheme(DEFAULT_SETTINGS);
  return (
    <main className="empty browser">
      <TableIcon />
      <h2>This page only works inside the Table Tamer app</h2>
      <span>The app opens its own window. If it did not open, look for an error in the terminal.</span>
    </main>
  );
}

function Desktop() {
  const session = useSession();
  const settings = useStore((state) => state.settings);
  const dialog = useStore((state) => state.dialog);
  const [summary, setSummary] = useState('');
  useEffect(start, []);
  useEffect(startUpdates, []);
  useEffect(() => {
    Promise.all([loadQueries(), loadUsers()]).catch((error: unknown) => notify(String(error), true));
  }, []);
  useTheme(settings);
  useShortcuts();
  useAutoRefresh(session, settings.refreshSeconds);

  const tab = session && currentTab(session);
  return (
    <div className="app">
      <TopBar session={session} />
      {session ? (
        <>
          <div className="left">
            <Rail session={session} />
            {settings.sidebar && <Sidebar session={session} />}
          </div>
          <main className="main">
            {session.tabs.length > 0 && <Tabs session={session} />}
            <Problems session={session} />
            {tab ? (
              <Suspense fallback={<div className="body" aria-busy />}>
                <Place key={`${session.key} ${tab.id}`} session={session} tab={tab} onSummary={setSummary} />
              </Suspense>
            ) : (
              <div className="empty">
                <TableIcon />
                <h2>Choose a table</h2>
                <span>Its records show up here.</span>
              </div>
            )}
            <StagedBar session={session} />
          </main>
        </>
      ) : (
        <Offline />
      )}
      <StatusBar session={session} summary={tab?.kind === 'table' ? summary : ''} />
      {dialog === 'search' && <Search session={session} />}
      {(dialog === 'settings' || dialog === 'about') && <SettingsDialog first={dialog === 'about' ? 'about' : 'appearance'} />}
      <Toasts />
    </div>
  );
}

interface PlaceProps {
  session: Session;
  tab: Tab;
  onSummary: (summary: string) => void;
}

function Place({ session, tab, onSummary }: PlaceProps) {
  switch (tab.kind) {
    case 'table':
      return <TableView session={session} tab={tab} onSummary={onSummary} />;
    case 'query':
      return <QueryView session={session} tab={tab} />;
    case 'graph':
      return <GraphView session={session} tab={tab} />;
    case 'user':
      return <UserView session={session} />;
  }
}

function Problems({ session }: { session: Session }) {
  const sessions = useStore((state) => state.sessions);
  const earlier = sessions.filter((item) => !item.online && session.maybe.includes(item.key));
  const newcomer = sessions.find((item) => item.online && item.maybe.includes(session.key));
  if (!session.online && newcomer) {
    return (
      <div className="banner warn" role="status">
        <PlugsIcon /> An app that looks the same connected. Continue here only if it is the same device.
        <button className="link" onClick={() => resume(session.key, newcomer.key)}>
          It is the same device
        </button>
      </div>
    );
  }
  if (!session.online) {
    return (
      <div className="banner warn" role="status">
        <PlugsIcon /> {session.device.handshake.appName} disconnected. Your tabs and changes stay here until it comes back.
      </div>
    );
  }
  if (earlier.length > 0) {
    return (
      <div className="banner warn" role="status">
        <PlugsIcon /> Is this a device you were working on? Continue only if it is the same one.
        {earlier.map((item) => (
          <button key={item.key} className="link" onClick={() => resume(item.key, session.key)}>
            Continue {describe(item)}
          </button>
        ))}
      </div>
    );
  }
  if (!session.error) return null;
  return (
    <div className="banner" role="alert">
      <WarningIcon /> {session.error}
      <button className="link" onClick={() => void refresh(session.key)}>
        Try again
      </button>
    </div>
  );
}

function describe({ tabs, edits }: Session) {
  const count = edits.length;
  if (count > 0) return `with ${count} unsaved ${count === 1 ? 'change' : 'changes'}`;
  return `with ${tabs.length} ${tabs.length === 1 ? 'tab' : 'tabs'}`;
}

function StatusBar({ session, summary }: { session: Session | null; summary: string }) {
  const port = useStore((state) => state.status?.port);
  const isReadOnly = session?.device.handshake.readOnly;
  return (
    <footer className="status">
      <span>{session ? summary || `${session.tables.length} tables` : port ? `Port ${port}` : ''}</span>
      <span className="spacer" />
      {session && (
        <>
          <span>
            {isReadOnly ? <LockSimpleIcon /> : <LockSimpleOpenIcon />}
            {isReadOnly ? 'Read only' : 'Can edit'}
          </span>
          <span>
            <DatabaseIcon /> {session.device.handshake.dbName}
          </span>
        </>
      )}
      <UpdateButton className="link update" />
    </footer>
  );
}

function Toasts() {
  const toasts = useStore((state) => state.toasts);
  const importError = useStore((state) => state.status?.importError);
  const [dismissed, setDismissed] = useState('');
  return (
    <div className="toasts" aria-live="polite">
      {importError && importError !== dismissed && (
        <div className="toast error">
          <WarningCircleIcon /> <span>{importError}</span>
          <button className="link" onClick={() => setDismissed(importError)}>
            Dismiss
          </button>
        </div>
      )}
      {toasts.map(({ id, text, isError }) => (
        <div key={id} className={`toast${isError ? ' error' : ''}`}>
          {isError ? <WarningCircleIcon /> : <CheckCircleIcon />} {text}
        </div>
      ))}
    </div>
  );
}

function useTheme(settings: Settings) {
  useEffect(() => {
    const system = window.matchMedia('(prefers-color-scheme: light)');
    const { style, dataset } = document.documentElement;
    const update = () => {
      const isLight = settings.theme === 'light' || (settings.theme === 'system' && system.matches);
      dataset.theme = isLight ? 'light' : 'dark';
      dataset.font = settings.font;
      for (const [name, color] of Object.entries(colorsOf(settings, isLight))) style.setProperty(name, color);
    };
    update();
    system.addEventListener('change', update);
    return () => system.removeEventListener('change', update);
  }, [settings]);
}

function useShortcuts() {
  useEffect(() => bridge.on('menu', (id) => run(id as Action)), []);
  useEffect(() => {
    // On macOS the menu bar has these keys, and both would undo each other
    if (platformClass === 'mac') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isCommand(event) || event.shiftKey || event.altKey) return;
      const found = SHORTCUTS.find((item) => item.key === event.key.toUpperCase());
      if (!found) return;
      event.preventDefault();
      run(found.action);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);
}

function useAutoRefresh(session: Session | null, seconds: number) {
  const key = session?.online ? session.key : null;
  useEffect(() => {
    if (key === null || seconds === 0) return;
    const timer = setInterval(() => {
      if (!document.hidden) void refresh(key);
    }, seconds * 1000);
    return () => clearInterval(timer);
  }, [key, seconds]);
}
