import { CaretRightIcon, LinkSimpleIcon, TableIcon } from '@phosphor-icons/react';
import { isBlank, toText, type GridColumn, type Row } from '../lib/values';
import { useLinks, useRelated, useSchemas } from '../state/relations';
import { openTable, type Session } from '../state/store';

interface Props {
  session: Session;
  table: string;
  row: Row;
  recordId: string | null;
  columns: GridColumn[];
}

/** The records that this one points to, and the ones that point to it. */
export function Related({ session, table, row, recordId, columns }: Props) {
  const links = useLinks(useSchemas(session));
  const incoming = useRelated(session, links, table, recordId);
  const outgoing = columns.filter((column) => column.target && !isBlank(row[column.name]));
  const show = (target: string, column: string, value: string) =>
    openTable(session.key, target, { view: 'data', filters: [{ column, op: 'equals', value }] });

  return (
    <div className="related">
      {outgoing.map(({ name, target }) => (
        <button key={name} className="item two-lines" onClick={() => show(target!, 'id', toText(row[name]))}>
          <LinkSimpleIcon />
          <span className="name ellipsis">
            {target} <small className="dim">by {name}</small>
          </span>
          <CaretRightIcon className="small-icon" />
        </button>
      ))}
      {incoming?.map(({ from, column, count }) => (
        <button key={`${from} ${column}`} className="item two-lines" disabled={count === 0} onClick={() => show(from, column, recordId!)}>
          <TableIcon />
          <span className="name ellipsis">
            {from} <small className="dim">by {column}</small>
          </span>
          <span className="rows">{count.toLocaleString()}</span>
        </button>
      ))}
      {incoming === null && session.online && <p className="hint-text">Counting</p>}
      {incoming?.length === 0 && outgoing.length === 0 && <p className="hint-text">No table is linked to this record.</p>}
    </div>
  );
}
