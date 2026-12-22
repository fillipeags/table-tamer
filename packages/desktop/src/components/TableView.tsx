import {
  ArrowSquareOutIcon, BracketsCurlyIcon, CloudArrowUpIcon, ColumnsIcon, CopyIcon, EqualsIcon, FileCsvIcon,
  FileSqlIcon, NotEqualsIcon, PencilSimpleIcon, ProhibitIcon, RowsIcon, TableIcon, TrashIcon, TreeStructureIcon,
  DownloadSimpleIcon, UserCircleIcon, WarningIcon,
} from '@phosphor-icons/react';
import { Popover } from 'radix-ui';
import { useEffect, useMemo, useState } from 'react';
import { bridge } from '../bridge';
import type { Filter } from '../generated/Filter';
import { copy } from '../lib/copy';
import {
  copyAs, gridColumns, isBlank, isPlaceholder, primaryKeyOf, toText, type CopyFormat, type GridColumn, type Row, type Value,
} from '../lib/values';
import { canEdit, notify, openTable, openUser, patchTab, refresh, saveSettings, stage, useStore, type Session, type TableTab } from '../state/store';
import { useRows, type Rows } from '../state/useRows';
import { setUser } from '../state/user';
import { DeleteDialog } from './Edits';
import { Filters } from './Filters';
import { Grid } from './Grid';
import { Dropdown, type MenuEntry } from './Menu';
import { RecordPanel } from './RecordPanel';
import { Structure } from './Structure';

const NOT_SYNCED: Filter = { column: '_status', op: 'notEquals', value: 'synced' };
const COPY_FORMATS: { format: CopyFormat; label: string; icon: typeof CopyIcon }[] = [
  { format: 'csv', label: 'CSV', icon: FileCsvIcon },
  { format: 'json', label: 'JSON', icon: BracketsCurlyIcon },
  { format: 'sql', label: 'SQL inserts', icon: FileSqlIcon },
];

interface Editing {
  column: string;
  /** In the panel it can be another one. */
  cursorColumn: string;
  isInPanel: boolean;
  /** Both are from when the editing started: the rows can move or change meanwhile. */
  recordId: string;
  before: Value;
}

interface Props {
  session: Session;
  tab: TableTab;
  onSummary: (summary: string) => void;
}

export function TableView({ session, tab, onSummary }: Props) {
  const { key, device, online, version, tables, edits } = session;
  const { table, sort, filters, picked, hidden } = tab;
  const isPanelOpen = useStore((state) => state.settings.recordPanel);
  const rows = useRows({ device: device.id, online, table, sort, filters, version, current: tab.cursor?.row });
  const [editing, setEditing] = useState<Editing | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [deleting, setDeleting] = useState<string[] | null>(null);

  const allColumns = useMemo(
    () => (rows.schema ? gridColumns(rows.columns, rows.schema, tables.map((item) => item.name)) : []),
    [rows.columns, rows.schema, tables],
  );
  const columns = useMemo(
    () => allColumns.filter((column) => !hidden.includes(column.name)),
    [allColumns, hidden],
  );
  const primaryKey = rows.schema && primaryKeyOf(rows.schema);
  const isEditable = canEdit(session) && primaryKey !== null;
  const recordId = (row: Row) => (primaryKey && !isBlank(row[primaryKey]) ? toText(row[primaryKey]) : null);
  const change = (part: Partial<TableTab>) => {
    const { cursor: next } = part;
    const target = next && rows.rowAt(next.row);
    patchTab<TableTab>(key, tab.id, next ? { ...part, cursor: { ...next, recordId: target && recordId(target) } } : part);
  };
  const cursor = followRecord(tab.cursor, rows, recordId);
  const editByCell = useMemo(
    () => new Map(edits.filter((edit) => edit.table === table).map((edit) => [`${edit.recordId}\n${edit.column}`, edit])),
    [edits, table],
  );
  const editOf = (row: Row, column: string) => editByCell.get(`${recordId(row)}\n${column}`);

  const row = cursor ? rows.rowAt(cursor.row) : undefined;
  const column = columns.find((item) => item.name === cursor?.column);
  const value = row && column ? (editOf(row, column.name)?.after ?? row[column.name]) : undefined;

  // What is being edited belongs to one cell of one record
  const isEditingHere = editing !== null && row !== undefined && editing.recordId === recordId(row) && editing.cursorColumn === cursor?.column;
  useEffect(() => {
    if (editing && !isEditingHere) setEditing(null);
  }, [editing, isEditingHere]);

  // These records were picked on another device
  useEffect(() => setDeleting(null), [device.id]);

  const summary = rows.isLoading
    ? ''
    : `${rows.total.toLocaleString()} ${filters.length > 0 ? 'matching ' : ''}${rows.total === 1 ? 'record' : 'records'}, ${rows.milliseconds} ms`;
  useEffect(() => onSummary(summary), [onSummary, summary]);

  const startEdit = (target: GridColumn, isInPanel = false) => {
    const id = row && recordId(row);
    if (!row || !cursor || !id || !isEditable || !target.editable || isPlaceholder(row[target.name])) return;
    // A single line input would drop the line breaks
    const hasLines = /[\r\n]/.test(toText(editOf(row, target.name)?.after ?? row[target.name]));
    if (hasLines && !isPanelOpen) saveSettings({ recordPanel: true });
    setEditing({
      column: target.name,
      cursorColumn: cursor.column,
      isInPanel: isInPanel || hasLines,
      recordId: id,
      before: row[target.name] ?? null,
    });
  };
  const finishEdit = (target: GridColumn, after: Value) => {
    setEditing(null);
    if (!editing || !primaryKey) return;
    stage(key, { table, primaryKey, recordId: editing.recordId, column: target.name, before: editing.before, after });
  };
  const setNull = (target: GridColumn) => {
    const id = row && recordId(row);
    if (!row || !id || !primaryKey) return;
    stage(key, { table, primaryKey, recordId: id, column: target.name, before: row[target.name] ?? null, after: null });
  };
  const askDelete = () => {
    const ids = Object.keys(picked);
    const current = row && recordId(row);
    if (ids.length === 0 && current) ids.push(current);
    if (isEditable && ids.length > 0) setDeleting(ids);
  };

  const filterBy = (filter: Filter) =>
    change({ filters: [...filters.filter((item) => item.column !== filter.column), filter] });
  const isNotSyncedOn = filters.some((filter) => JSON.stringify(filter) === JSON.stringify(NOT_SYNCED));
  const hasStatus = rows.columns.includes('_status');
  const notSynced = useNotSynced(session, table, hasStatus);

  const pickedRows = Object.values(picked);
  const copyRows = (format: CopyFormat, list: Row[]) =>
    void copy(copyAs(format, table, columns.map((item) => item.name), list));
  const copyEntries = (list: Row[]) =>
    COPY_FORMATS.map(({ format, label, icon }) => ({ label, icon, onSelect: () => copyRows(format, list) }));

  const exportTable = async (format: CopyFormat) => {
    setIsExporting(true);
    try {
      const count = await bridge.exportTable(device.id, { table, offset: 0, limit: 0, sort, filters }, format);
      if (count !== null) notify(`${count.toLocaleString()} ${count === 1 ? 'record' : 'records'} exported`);
    } catch (error) {
      notify(String(error), true);
    }
    setIsExporting(false);
  };

  const target = column?.target;
  const menu: MenuEntry[] =
    row && column
      ? [
          { label: 'Edit value', icon: PencilSimpleIcon, hint: '↵', isDisabled: !isEditable || !column.editable || isPlaceholder(value), onSelect: () => startEdit(column) },
          {
            label: 'Set to NULL',
            icon: ProhibitIcon,
            isDisabled: !isEditable || !column.editable || !column.optional || isBlank(value),
            onSelect: () => setNull(column),
          },
          'line',
          { label: 'Copy value', icon: CopyIcon, onSelect: () => void copy(toText(value)) },
          { label: 'Copy record as', icon: RowsIcon, items: copyEntries([row]) },
          'line',
          {
            label: 'Show only this value',
            icon: EqualsIcon,
            onSelect: () => filterBy(sameValue(column.name, row[column.name], true)),
          },
          {
            label: 'Hide this value',
            icon: NotEqualsIcon,
            onSelect: () => filterBy(sameValue(column.name, row[column.name], false)),
          },
          typeof target === 'string' &&
            !isBlank(value) && {
              label: `Open in ${target}`,
              icon: ArrowSquareOutIcon,
              onSelect: () =>
                openTable(key, target, { view: 'data', filters: [{ column: 'id', op: 'equals', value: toText(value) }], cursor: null, picked: {} }),
            },
          primaryKey === 'id' && {
            label: 'Show in User info',
            icon: UserCircleIcon,
            onSelect: () => {
              setUser(device.handshake.appName, table, recordId(row)!);
              openUser(key);
            },
          },
          'line',
          { label: 'Delete record', icon: TrashIcon, hint: '⌫', isDanger: true, isDisabled: !isEditable, onSelect: () => setDeleting([recordId(row)!]) },
        ]
      : [{ title: 'Loading' }];

  return (
    <>
      <div className="tools">
        <div className="segments" role="tablist" aria-label="View">
          <button role="tab" aria-selected={tab.view === 'data'} onClick={() => change({ view: 'data' })}>
            <TableIcon /> Data
          </button>
          <button role="tab" aria-selected={tab.view === 'structure'} onClick={() => change({ view: 'structure' })}>
            <TreeStructureIcon /> Structure
          </button>
        </div>
        {tab.view === 'data' && (
          <>
            <span className="divider" />
            <Filters filters={filters} columns={allColumns} onChange={(next) => change({ filters: next })} />
            {hasStatus && (
              <button
                className={`btn${isNotSyncedOn ? ' on' : ''}`}
                aria-pressed={isNotSyncedOn}
                onClick={() =>
                  isNotSyncedOn
                    ? change({ filters: filters.filter((filter) => filter.column !== '_status') })
                    : filterBy(NOT_SYNCED)
                }
              >
                <CloudArrowUpIcon /> Not synced
                {notSynced !== null && notSynced > 0 && <span className="count">{notSynced.toLocaleString()}</span>}
              </button>
            )}
            <span className="spacer" />
            <ColumnsPanel columns={allColumns} hidden={hidden} onChange={(next) => change({ hidden: next })} />
            <Dropdown
              entries={COPY_FORMATS.map(({ format, label, icon }) => ({ label, icon, onSelect: () => void exportTable(format) }))}
              trigger={
                <button className="btn" disabled={!online || isExporting || rows.total === 0}>
                  <DownloadSimpleIcon /> {isExporting ? 'Exporting' : 'Export'}
                </button>
              }
            />
          </>
        )}
      </div>
      {rows.error && (
        <div className="banner" role="alert">
          <WarningIcon /> {rows.error}
          <button className="link" disabled={!online} onClick={() => void refresh(key)}>
            Try again
          </button>
        </div>
      )}
      {tab.view === 'structure'
        ? rows.schema && (
            <Structure schema={rows.schema} columns={allColumns} onOpen={(name) => openTable(key, name, { view: 'structure' })} />
          )
        : !rows.isLoading && (
            <div className="body">
              {rows.total === 0 && !rows.error && !rows.isStale ? (
                <div className="empty">
                  <TableIcon />
                  <h2>{filters.length > 0 ? 'No record matches the filter' : 'This table is empty'}</h2>
                  {filters.length > 0 && (
                    <button className="btn bordered" onClick={() => change({ filters: [] })}>
                      Clear filter
                    </button>
                  )}
                </div>
              ) : (
                <Grid
                  tab={{ ...tab, cursor }}
                  rows={rows}
                  columns={columns}
                  editOf={editOf}
                  editing={editing && isEditingHere && !editing.isInPanel ? editing.column : null}
                  menu={menu}
                  recordId={recordId}
                  onChange={change}
                  onStartEdit={(item) => startEdit(item)}
                  onFinishEdit={finishEdit}
                  onCancelEdit={() => setEditing(null)}
                  onDelete={askDelete}
                />
              )}
              {isPanelOpen && row && cursor && (
                <RecordPanel
                  session={session}
                  table={table}
                  row={row}
                  recordId={recordId(row)}
                  columns={allColumns}
                  editOf={editOf}
                  editing={editing?.isInPanel && isEditingHere ? editing.column : null}
                  isEditable={isEditable}
                  onMove={(step) =>
                    change({ cursor: { ...cursor, row: Math.max(0, Math.min(rows.total - 1, cursor.row + step)) } })
                  }
                  onClose={() => saveSettings({ recordPanel: false })}
                  onStartEdit={(item) => startEdit(item, true)}
                  onFinishEdit={finishEdit}
                  onCancelEdit={() => setEditing(null)}
                />
              )}
            </div>
          )}
      {rows.isLoading && !rows.error && <div className="body" aria-busy />}
      {tab.view === 'data' && pickedRows.length > 0 && (
        <div className="staged">
          <span>{pickedRows.length.toLocaleString()} picked</span>
          <span className="spacer" />
          <button className="btn" onClick={() => change({ picked: {} })}>
            Clear
          </button>
          {COPY_FORMATS.map(({ format, label, icon: FormatIcon }) => (
            <button key={format} className="btn" aria-label={`Copy as ${label}`} onClick={() => copyRows(format, pickedRows)}>
              <FormatIcon /> {label}
            </button>
          ))}
          <button className="btn" disabled={!isEditable} onClick={askDelete}>
            <TrashIcon /> Delete
          </button>
        </div>
      )}
      {deleting && (
        <DeleteDialog session={session} table={table} recordIds={deleting} onClose={() => setDeleting(null)} />
      )}
    </>
  );
}

/** A refresh can move the record of the cursor to another row, or take it out of the list. */
function followRecord(cursor: TableTab['cursor'], rows: Rows, recordId: (row: Row) => string | null): TableTab['cursor'] {
  if (!cursor) return null;
  const row = rows.rowAt(cursor.row);
  if (!cursor.recordId || (row && recordId(row) === cursor.recordId)) return cursor;
  for (const [index, other] of rows.loaded()) {
    if (index < rows.total && recordId(other) === cursor.recordId) return { ...cursor, row: index };
  }
  return row || cursor.row >= rows.total ? null : cursor;
}

function sameValue(column: string, value: Value, isEqual: boolean): Filter {
  if (isBlank(value)) return { column, op: isEqual ? 'isNull' : 'isNotNull', value: null };
  return { column, op: isEqual ? 'equals' : 'notEquals', value: value as Filter['value'] };
}

/** How many records wait for a sync, or null while it is not known. */
function useNotSynced({ device, online, version }: Session, table: string, hasStatus: boolean) {
  const [answer, setAnswer] = useState<{ table: string; total: number } | null>(null);
  useEffect(() => {
    if (!hasStatus || !online) return;
    let isCurrent = true;
    bridge.page(device.id, { table, offset: 0, limit: 1, sort: null, filters: [NOT_SYNCED] }).then(
      ({ total }) => isCurrent && setAnswer({ table, total }),
      // The rows on screen show the same problem
      () => isCurrent && setAnswer(null),
    );
    return () => {
      isCurrent = false;
    };
  }, [device.id, online, version, table, hasStatus]);
  return answer?.table === table ? answer.total : null;
}

interface ColumnsPanelProps {
  columns: GridColumn[];
  hidden: string[];
  onChange: (hidden: string[]) => void;
}

function ColumnsPanel({ columns, hidden, onChange }: ColumnsPanelProps) {
  const isLastShown = (name: string) => columns.length - hidden.length === 1 && !hidden.includes(name);
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button className="btn">
          <ColumnsIcon /> Columns
          {hidden.length > 0 && <span className="count">{hidden.length} hidden</span>}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="menu panel" align="end" sideOffset={6} collisionPadding={12}>
          <h3>Columns</h3>
          <div className="options">
            {columns.map(({ name }) => (
              <label key={name} className="option">
                <input
                  type="checkbox"
                  checked={!hidden.includes(name)}
                  disabled={isLastShown(name)}
                  onChange={() =>
                    onChange(hidden.includes(name) ? hidden.filter((item) => item !== name) : [...hidden, name])
                  }
                />
                {name}
              </label>
            ))}
          </div>
          <footer>
            <button className="btn" disabled={hidden.length === 0} onClick={() => onChange([])}>
              Show all
            </button>
          </footer>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
