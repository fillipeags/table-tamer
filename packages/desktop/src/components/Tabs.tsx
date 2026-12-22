import { GraphIcon, PlusIcon, TableIcon, TerminalWindowIcon, UserCircleIcon, XIcon, type Icon } from '@phosphor-icons/react';
import { newQuery } from '../state/queries';
import { closeTab, selectTab, type Session, type Tab } from '../state/store';

const ICONS: Record<Tab['kind'], Icon> = { table: TableIcon, query: TerminalWindowIcon, graph: GraphIcon, user: UserCircleIcon };

function titleOf(tab: Tab) {
  if (tab.kind === 'table') return tab.table;
  if (tab.kind === 'query') return tab.name;
  return tab.kind === 'graph' ? 'Schema graph' : 'User info';
}

export function Tabs({ session }: { session: Session }) {
  return (
    <div className="tabs" role="tablist" aria-label="Open tabs">
      {session.tabs.map((tab) => {
        const title = titleOf(tab);
        const TabIcon = ICONS[tab.kind];
        const isActive = tab.id === session.activeTab;
        const close = () => closeTab(session.key, tab.id);
        return (
          <div
            key={tab.id}
            className={`tab${isActive ? ' on' : ''}`}
            onAuxClick={(event) => event.button === 1 && close()}
          >
            <button role="tab" aria-selected={isActive} onClick={() => selectTab(session.key, tab.id)}>
              <TabIcon weight={isActive ? 'fill' : 'regular'} />
              <span className="ellipsis">{title}</span>
            </button>
            <button className="close" aria-label={`Close ${title}`} onClick={close}>
              <XIcon className="small-icon" />
            </button>
          </div>
        );
      })}
      <button className="btn icon" aria-label="New query tab" title="New query" onClick={() => newQuery(session.key)}>
        <PlusIcon />
      </button>
    </div>
  );
}
