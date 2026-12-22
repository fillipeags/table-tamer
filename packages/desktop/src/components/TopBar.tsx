import {
  AndroidLogoIcon, GearSixIcon, MagnifyingGlassIcon, AppleLogoIcon, ArrowsClockwiseIcon, CaretDownIcon, CaretUpDownIcon, DeviceMobileIcon,
  MonitorIcon, MoonIcon, PlugsIcon, SidebarSimpleIcon, SquaresFourIcon, SunIcon, type Icon,
} from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { platformClass, shortcut } from '../lib/keys';
import { run } from '../state/actions';
import { choose, forget, saveSettings, useStore, type Session, type Theme } from '../state/store';
import { Dropdown, type MenuEntry } from './Menu';

const PLATFORM_ICONS: Record<string, Icon> = { ios: AppleLogoIcon, android: AndroidLogoIcon };
const THEMES: { theme: Theme; label: string; icon: Icon }[] = [
  { theme: 'system', label: 'Same as system', icon: MonitorIcon },
  { theme: 'light', label: 'Light', icon: SunIcon },
  { theme: 'dark', label: 'Dark', icon: MoonIcon },
];

export function TopBar({ session }: { session: Session | null }) {
  const sessions = useStore((state) => state.sessions);
  const { theme, sidebar, recordPanel } = useStore((state) => state.settings);

  const appEntries: MenuEntry[] = [
    { title: 'Theme' },
    ...THEMES.map((item) => ({
      label: item.label,
      icon: item.icon,
      isChecked: theme === item.theme,
      onSelect: () => saveSettings({ theme: item.theme }),
    })),
    'line',
    {
      label: 'Table list',
      icon: SidebarSimpleIcon,
      hint: shortcut('B'),
      isChecked: sidebar,
      onSelect: () => saveSettings({ sidebar: !sidebar }),
    },
    {
      label: 'Record panel',
      icon: SidebarSimpleIcon,
      hint: shortcut('I'),
      isChecked: recordPanel,
      onSelect: () => saveSettings({ recordPanel: !recordPanel }),
    },
    'line',
    { label: 'Settings', icon: GearSixIcon, hint: shortcut(','), onSelect: () => run('settings') },
  ];

  const deviceEntries: MenuEntry[] = [
    ...sessions.map((item) => {
      const { appName, appVersion, platform } = item.device.handshake;
      return {
        label: `${appName} ${appVersion}`,
        detail: [platform, item.device.address, !item.online && 'disconnected'].filter(Boolean).join(', '),
        icon: PLATFORM_ICONS[platform] ?? DeviceMobileIcon,
        isChecked: item === session,
        onSelect: () => choose(item.key),
      };
    }),
    session && !session.online && 'line',
    session &&
      !session.online && {
        label: 'Close this app',
        detail: session.edits.length > 0 ? 'Its unsaved changes are lost' : undefined,
        icon: PlugsIcon,
        isDanger: session.edits.length > 0,
        onSelect: () => forget(session.key),
      },
  ];

  const handshake = session?.device.handshake;
  const PlatformIcon = handshake ? (PLATFORM_ICONS[handshake.platform] ?? DeviceMobileIcon) : PlugsIcon;

  return (
    <header className={`top ${platformClass}`} data-tauri-drag-region>
      <Dropdown
        entries={appEntries}
        trigger={
          <button className="btn" aria-label="Table Tamer menu">
            <span className="logo">
              <SquaresFourIcon weight="fill" />
            </span>
            <CaretDownIcon className="small-icon" />
          </button>
        }
      />
      <span className="divider" />
      {handshake ? (
        <Dropdown
          entries={deviceEntries}
          trigger={
            <button className="btn" aria-label={`App: ${handshake.appName}`}>
              <PlatformIcon />
              <strong>{handshake.appName}</strong>
              <span className="dim">{handshake.appVersion}</span>
              <CaretUpDownIcon className="small-icon" />
            </button>
          }
        />
      ) : (
        <span className="btn">
          <PlatformIcon /> No app
        </span>
      )}
      <span className="spacer" data-tauri-drag-region />
      <button className="search-button" onClick={() => run('search')}>
        <MagnifyingGlassIcon />
        <span className="ellipsis">Search tables and commands</span>
        <kbd>{shortcut('K')}</kbd>
      </button>
      <span className="spacer" data-tauri-drag-region />
      {session && (
        <>
          <span className="btn">
            <i className={`dot${session.online ? '' : ' off'}`} />
            {session.online ? 'Connected' : 'Disconnected'}
          </span>
          <button
            className="btn"
            disabled={!session.online}
            title={`Read everything again (${shortcut('R')})`}
            onClick={() => run('refresh')}
          >
            <ArrowsClockwiseIcon />
            <Ago time={session.refreshedAt} />
          </button>
        </>
      )}
    </header>
  );
}

const MINUTE = 60_000;

function Ago({ time }: { time: number | null }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((count) => count + 1), MINUTE / 2);
    return () => clearInterval(timer);
  }, []);
  if (time === null) return 'Refresh';
  const minutes = Math.floor((Date.now() - time) / MINUTE);
  return minutes < 1 ? 'Just now' : `${minutes} min ago`;
}
