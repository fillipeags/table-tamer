import { GearSixIcon, GraphIcon, TableIcon, TerminalWindowIcon, UserCircleIcon, type Icon } from '@phosphor-icons/react';
import { run } from '../state/actions';
import { currentTab, showTables, type Session, type Tab } from '../state/store';

const PLACES: { kind: Tab['kind']; label: string; icon: Icon; open: (session: Session) => void }[] = [
  { kind: 'table', label: 'Data', icon: TableIcon, open: (session) => showTables(session.key) },
  { kind: 'query', label: 'SQL', icon: TerminalWindowIcon, open: () => run('sql') },
  { kind: 'graph', label: 'Schema graph', icon: GraphIcon, open: () => run('graph') },
  { kind: 'user', label: 'User info', icon: UserCircleIcon, open: () => run('user') },
];

export function Rail({ session }: { session: Session }) {
  const active = currentTab(session)?.kind ?? 'table';
  return (
    <nav className="rail" aria-label="Places">
      {PLACES.map(({ kind, label, icon: PlaceIcon, open }) => (
        <button key={kind} aria-label={label} title={label} aria-current={kind === active || undefined} onClick={() => open(session)}>
          <PlaceIcon weight={kind === active ? 'fill' : 'regular'} />
        </button>
      ))}
      <span className="spacer" />
      <button aria-label="Settings" title="Settings" onClick={() => run('settings')}>
        <GearSixIcon />
      </button>
    </nav>
  );
}
