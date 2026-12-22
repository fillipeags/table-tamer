import {
  CaretDownIcon, CopyIcon, MagnifyingGlassIcon, PlusSquareIcon, PushPinIcon, PushPinSlashIcon, TableIcon, TreeStructureIcon,
} from '@phosphor-icons/react';
import { useState } from 'react';
import type { Table } from '../generated/Table';
import { copy } from '../lib/copy';
import { currentTab, openGraph, openTable, saveSettings, togglePin, useStore, type Session } from '../state/store';
import { RightClick } from './Menu';
import { QuerySidebar } from './QuerySidebar';
import { Resizer } from './Resizer';

const WIDTH = { min: 180, max: 480 };

export function Sidebar({ session }: { session: Session }) {
  const { sidebarWidth } = useStore((state) => state.settings);
  const [width, setWidth] = useState<number | null>(null);
  const isQueries = currentTab(session)?.kind === 'query';
  return (
    <nav className="side" style={{ width: width ?? sidebarWidth }} aria-label={isQueries ? 'Queries' : 'Tables'}>
      {isQueries ? <QuerySidebar session={session} /> : <TableList session={session} />}
      <Resizer
        width={sidebarWidth}
        {...WIDTH}
        onResize={setWidth}
        onDone={(next) => {
          saveSettings({ sidebarWidth: next });
          setWidth(null);
        }}
      />
    </nav>
  );
}

function TableList({ session }: { session: Session }) {
  const { pinned } = useStore((state) => state.settings);
  const [filter, setFilter] = useState('');
  const { appName, dbName, schemaVersion } = session.device.handshake;

  const pins = new Set(pinned[appName]);
  const found = session.tables.filter((table) => table.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const groups = [
    { name: 'Pinned', tables: found.filter((table) => pins.has(table.name)) },
    { name: 'Tables', tables: found.filter((table) => !pins.has(table.name) && !table.internal) },
    { name: 'Internal', tables: found.filter((table) => !pins.has(table.name) && table.internal) },
  ].filter((group) => group.tables.length > 0);

  return (
    <>
      <div className="side-head">
        <strong className="ellipsis">{dbName}</strong>
        <span className="dim ellipsis">schema {schemaVersion}</span>
      </div>
      <label className="search">
        <MagnifyingGlassIcon />
        <input
          type="search"
          value={filter}
          placeholder={`Filter ${session.tables.length} tables`}
          aria-label="Filter tables"
          spellCheck={false}
          onChange={(event) => setFilter(event.target.value)}
          onKeyDown={(event) => {
            const first = groups[0]?.tables[0];
            if (event.key === 'Enter' && first) openTable(session.key, first.name);
            if (event.key === 'Escape') setFilter('');
          }}
        />
      </label>
      <div className="list">
        {groups.map((group) => (
          <Group key={group.name} {...group} session={session} isPinned={group.name === 'Pinned'} />
        ))}
        {groups.length === 0 && filter && <p className="menu-title">No table has “{filter}” in its name</p>}
      </div>
    </>
  );
}

interface GroupProps {
  name: string;
  tables: Table[];
  session: Session;
  isPinned: boolean;
}

function Group({ name, tables, session, isPinned }: GroupProps) {
  const [isOpen, setIsOpen] = useState(true);
  const tab = currentTab(session);
  const isGraph = tab?.kind === 'graph';
  const active = tab?.kind === 'table' || isGraph ? tab.table : null;
  const { appName } = session.device.handshake;
  return (
    <section>
      <button className="group" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}>
        <CaretDownIcon className="small-icon" />
        {name}
      </button>
      {isOpen &&
        tables.map((table) => (
          <RightClick
            key={table.name}
            entries={[
              {
                label: 'Open in new tab',
                icon: PlusSquareIcon,
                onSelect: () => openTable(session.key, table.name, { newTab: true }),
              },
              {
                label: 'Structure',
                icon: TreeStructureIcon,
                onSelect: () => openTable(session.key, table.name, { view: 'structure' }),
              },
              'line',
              {
                label: isPinned ? 'Unpin' : 'Pin to the top',
                icon: isPinned ? PushPinSlashIcon : PushPinIcon,
                onSelect: () => togglePin(appName, table.name),
              },
              { label: 'Copy name', icon: CopyIcon, onSelect: () => void copy(table.name) },
            ]}
          >
            <button
              className="item"
              aria-current={table.name === active || undefined}
              onClick={() => (isGraph ? openGraph(session.key, table.name) : openTable(session.key, table.name))}
            >
              <TableIcon weight={table.name === active ? 'fill' : 'regular'} />
              <span className="name ellipsis">{table.name}</span>
              <span className="rows">{table.recordCount.toLocaleString()}</span>
            </button>
          </RightClick>
        ))}
    </section>
  );
}
