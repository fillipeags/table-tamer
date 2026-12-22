import { ArrowSquareOutIcon, UserCircleIcon, WarningIcon } from '@phosphor-icons/react';
import { useState } from 'react';
import type { Filter } from '../generated/Filter';
import { gridColumns, primaryKeyOf, toText, type Row } from '../lib/values';
import { openTable, type Session, type TableTab } from '../state/store';
import { useRows } from '../state/useRows';
import { setUser, useUsers } from '../state/user';
import { Filters } from './Filters';
import { Grid } from './Grid';
import { nameOf, RecordFields } from './RecordPanel';
import { Related } from './Related';

const LIKELY_TABLES = /user|account|profile|member/i;

export function UserView({ session }: { session: Session }) {
  const { appName } = session.device.handshake;
  // An empty name comes from the Electron versions, which had one user for all apps
  const user = useUsers(({ users }) => {
    const earlier = users[''];
    return users[appName] ?? (session.tables.some((table) => table.name === earlier?.table) ? earlier : undefined);
  });
  const [isChoosing, setIsChoosing] = useState(false);
  if (!user || isChoosing) {
    return <Choose session={session} table={user?.table} onDone={() => setIsChoosing(false)} onCancel={user && (() => setIsChoosing(false))} />;
  }
  return <User key={`${user.table} ${user.recordId}`} session={session} {...user} onChange={() => setIsChoosing(true)} />;
}

interface UserProps {
  session: Session;
  table: string;
  recordId: string;
  onChange: () => void;
}

function User({ session, table, recordId, onChange }: UserProps) {
  const { key, device, online, version, tables } = session;
  const filters: Filter[] = [{ column: 'id', op: 'equals', value: recordId }];
  const rows = useRows({ device: device.id, online, table, sort: null, filters, version });
  const row = rows.rowAt(0);
  const columns = rows.schema ? gridColumns(rows.columns, rows.schema, tables.map((item) => item.name)) : [];
  const name = row ? (nameOf(row) ?? recordId) : null;
  const email = row && toText(row.email);
  return (
    <>
      <div className="tools">
        <span className="dim">The record your app treats as signed in</span>
        <span className="spacer" />
        <button className="btn" onClick={onChange}>
          <UserCircleIcon /> Change user
        </button>
        <button className="btn" disabled={!row} onClick={() => openTable(key, table, { view: 'data', filters })}>
          <ArrowSquareOutIcon /> Open in {table}
        </button>
      </div>
      {rows.error && (
        <div className="banner" role="alert">
          <WarningIcon /> {rows.error}
        </div>
      )}
      {row && name ? (
        <div className="page">
          <div className="person">
            <span className="avatar">{name.slice(0, 1).toUpperCase()}</span>
            <div>
              <h1>{name}</h1>
              {email && email !== name && <span className="dim">{email}</span>}
            </div>
          </div>
          <div className="person-parts">
            <section>
              <h2>Fields</h2>
              <RecordFields row={row} columns={columns} />
            </section>
            <section>
              <h2>Related</h2>
              <Related session={session} table={table} row={row} recordId={recordId} columns={columns} />
            </section>
          </div>
        </div>
      ) : (
        !rows.isLoading &&
        !rows.error && (
          <div className="empty">
            <UserCircleIcon />
            <h2>This record is no longer in {table}</h2>
          </div>
        )
      )}
    </>
  );
}

interface ChooseProps {
  session: Session;
  table?: string;
  onDone: () => void;
  onCancel?: () => void;
}

function Choose({ session, table: before, onDone, onCancel }: ChooseProps) {
  const names = session.tables.filter((item) => !item.internal).map((item) => item.name);
  const likely = names.filter((name) => LIKELY_TABLES.test(name));
  const others = names.filter((name) => !likely.includes(name));
  const [table, setTable] = useState(before && names.includes(before) ? before : (likely[0] ?? ''));
  return (
    <>
      <div className="tools">
        <label className="with-label">
          Table
          <select className="input" value={table} onChange={(event) => setTable(event.target.value)}>
            <option value="" disabled>
              Choose
            </option>
            {likely.length > 0 && <optgroup label="Likely">{likely.map((name) => <option key={name}>{name}</option>)}</optgroup>}
            <optgroup label="Tables">{others.map((name) => <option key={name}>{name}</option>)}</optgroup>
          </select>
        </label>
        <span className="spacer" />
        {onCancel && (
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
      {table ? (
        <ChooseRecord key={table} session={session} table={table} onDone={onDone} />
      ) : (
        <div className="empty">
          <UserCircleIcon />
          <h2>Who is signed in?</h2>
          <span>Choose the table and then the record of the person who uses your app.</span>
        </div>
      )}
    </>
  );
}

function ChooseRecord({ session, table, onDone }: { session: Session; table: string; onDone: () => void }) {
  const { device, online, version, tables } = session;
  const [tab, setTab] = useState<TableTab>({
    kind: 'table', id: 0, table, view: 'data', sort: null, filters: [], hidden: [], widths: {}, cursor: null, picked: {},
  });
  const rows = useRows({ device: device.id, online, table, sort: tab.sort, filters: tab.filters, version });
  const change = (part: Partial<TableTab>) =>
    setTab((current) => ({ ...current, ...(('sort' in part || 'filters' in part) && { cursor: null }), ...part, picked: {} }));
  const primaryKey = rows.schema && primaryKeyOf(rows.schema);
  const recordId = (row: Row) => (primaryKey ? toText(row[primaryKey]) || null : null);
  const columns = rows.schema ? gridColumns(rows.columns, rows.schema, tables.map((item) => item.name)) : [];
  const row = tab.cursor && rows.rowAt(tab.cursor.row);
  const id = row && recordId(row);
  const use = () => {
    if (!id) return;
    setUser(device.handshake.appName, table, id);
    onDone();
  };
  return (
    <>
      <div className="tools">
        <Filters filters={tab.filters} columns={columns} onChange={(filters) => change({ filters })} />
        <span className="spacer" />
        <span className="dim">{id ? '' : 'Click the record of the person signed in'}</span>
        <button className="btn primary" disabled={!id} onClick={use}>
          Use this record
        </button>
      </div>
      {rows.error && (
        <div className="banner" role="alert">
          <WarningIcon /> {rows.error}
        </div>
      )}
      <div className="body">
        <Grid
          tab={tab}
          rows={rows}
          columns={columns}
          editOf={() => undefined}
          editing={null}
          menu={[{ label: 'Use this record', icon: UserCircleIcon, isDisabled: !id, onSelect: use }]}
          recordId={recordId}
          onChange={change}
          onStartEdit={use}
          onFinishEdit={() => {}}
          onCancelEdit={() => {}}
          onDelete={() => {}}
        />
      </div>
    </>
  );
}
