import {
  BookmarkSimpleIcon, ClockCounterClockwiseIcon, DotsThreeIcon, ExportIcon, PencilSimpleIcon, PlusIcon, TrashIcon,
  DownloadSimpleIcon, WarningCircleIcon,
} from '@phosphor-icons/react';
import { useState } from 'react';
import {
  changeSaved, clearHistory, exportSaved, importSaved, newQuery, openSaved, removeSaved, useQueries, type SavedQuery,
} from '../state/queries';
import { currentTab, type Session } from '../state/store';
import { Dropdown, RightClick } from './Menu';
import { NameWindow, Window } from './Window';

export function QuerySidebar({ session }: { session: Session }) {
  const { saved, history } = useQueries();
  const [renaming, setRenaming] = useState<SavedQuery | null>(null);
  const [deleting, setDeleting] = useState<SavedQuery | null>(null);
  const tab = currentTab(session);
  const active = tab?.kind === 'query' ? tab.savedId : null;

  return (
    <>
      <div className="side-head">
        <strong>Queries</strong>
        <span className="spacer" />
        <button className="btn icon" aria-label="New query" onClick={() => newQuery(session.key)}>
          <PlusIcon />
        </button>
        <Dropdown
          entries={[
            { label: 'Import queries', icon: DownloadSimpleIcon, onSelect: () => void importSaved() },
            { label: 'Export all queries', icon: ExportIcon, isDisabled: saved.length === 0, onSelect: () => void exportSaved(saved) },
            'line',
            { label: 'Clear recent queries', icon: TrashIcon, isDisabled: history.length === 0, onSelect: clearHistory },
          ]}
          trigger={
            <button className="btn icon" aria-label="Query options">
              <DotsThreeIcon weight="bold" />
            </button>
          }
        />
      </div>
      <div className="list">
        <h3 className="menu-title">Saved</h3>
        {saved.length === 0 && <p className="hint-text">Save a query to keep it here.</p>}
        {saved.map((query) => (
          <RightClick
            key={query.id}
            entries={[
              { label: 'Rename', icon: PencilSimpleIcon, onSelect: () => setRenaming(query) },
              { label: 'Export', icon: ExportIcon, onSelect: () => void exportSaved([query]) },
              'line',
              { label: 'Delete', icon: TrashIcon, isDanger: true, onSelect: () => setDeleting(query) },
            ]}
          >
            <button
              className="item"
              title={query.description}
              aria-current={query.id === active || undefined}
              onClick={() => openSaved(session.key, query)}
            >
              <BookmarkSimpleIcon />
              <span className="name ellipsis">{query.name}</span>
            </button>
          </RightClick>
        ))}
        {history.length > 0 && <h3 className="menu-title">Recent</h3>}
        {history.map((entry) => (
          <button key={entry.id} className="item recent" title={entry.sql} onClick={() => newQuery(session.key, entry.sql)}>
            {entry.error ? <WarningCircleIcon /> : <ClockCounterClockwiseIcon />}
            <span className="name">
              <span className="mono ellipsis">{entry.sql}</span>
              <small className={entry.error ? 'problem ellipsis' : 'dim'}>
                {entry.error ?? `${rowsText(entry.rowCount ?? 0)} in ${entry.executionTimeMs} ms`}
              </small>
            </span>
          </button>
        ))}
      </div>
      {renaming && (
        <NameWindow
          title="Rename query"
          name={renaming.name}
          onDone={(name) => changeSaved(renaming.id, { name })}
          onClose={() => setRenaming(null)}
        />
      )}
      {deleting && (
        <Window
          title={`Delete “${deleting.name}”?`}
          onClose={() => setDeleting(null)}
          action={
            <button
              className="btn danger"
              onClick={() => {
                removeSaved(deleting.id);
                setDeleting(null);
              }}
            >
              Delete
            </button>
          }
        >
          This cannot be undone.
        </Window>
      )}
    </>
  );
}

export const rowsText = (count: number) => `${count.toLocaleString()} ${count === 1 ? 'row' : 'rows'}`;
