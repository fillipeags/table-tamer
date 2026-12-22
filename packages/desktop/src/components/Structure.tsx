import type { GridColumn } from '../lib/values';
import type { Schema } from '../generated/Schema';
import { KindIcon } from './KindIcon';

interface Props {
  schema: Schema;
  columns: GridColumn[];
  onOpen: (table: string) => void;
}

export function Structure({ schema, columns, onOpen }: Props) {
  const indexed = new Set(schema.columns.filter((column) => column.isIndexed).map((column) => column.name));
  return (
    <div className="page">
      <h2>
        Columns <span className="dim">{columns.length}</span>
      </h2>
      <table className="structure">
        <thead>
          <tr>
            <th>Name</th>
            <th>Type</th>
            <th>Optional</th>
            <th>Indexed</th>
            <th>References</th>
          </tr>
        </thead>
        <tbody>
          {columns.map((column) => (
            <tr key={column.name}>
              <td>
                <span className="name mono">
                  <KindIcon kind={column.kind} /> {column.name}
                </span>
              </td>
              {column.kind === 'sync' ? (
                <td colSpan={3}>Sync field, set by the library</td>
              ) : (
                <>
                  <td>{column.kind === 'date' ? 'number, date' : column.type}</td>
                  <td>{column.optional ? 'Yes' : 'No'}</td>
                  <td>{indexed.has(column.name) ? 'Yes' : 'No'}</td>
                </>
              )}
              <td>
                {column.target && (
                  <button className="link" onClick={() => onOpen(column.target!)}>
                    {column.target}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
