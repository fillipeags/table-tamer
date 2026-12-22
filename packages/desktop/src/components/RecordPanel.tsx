import { CaretDownIcon, CaretUpIcon, CopyIcon, PencilSimpleIcon, XIcon } from '@phosphor-icons/react';
import { useRef, useState, type ReactNode } from 'react';
import { copy } from '../lib/copy';
import { isCommand, isComposing, shortcut } from '../lib/keys';
import { useUnmount } from '../lib/useUnmount';
import { dateText, isBlank, isPlaceholder, parse, prettyJson, toText, type GridColumn, type Row, type Value } from '../lib/values';
import type { Session } from '../state/store';
import { CellValue } from './Grid';
import { KindIcon } from './KindIcon';
import { Related } from './Related';

interface Props {
  session: Session;
  table: string;
  row: Row;
  recordId: string | null;
  columns: GridColumn[];
  editOf: (row: Row, column: string) => { after: Value } | undefined;
  editing: string | null;
  isEditable: boolean;
  onMove: (step: number) => void;
  onClose: () => void;
  onStartEdit: (column: GridColumn) => void;
  onFinishEdit: (column: GridColumn, value: Value) => void;
  onCancelEdit: () => void;
}

/** Columns that usually name a record, in order of preference. */
const NAMES = ['name', 'title', 'label', 'description', 'number'];

export const nameOf = (row: Row) => NAMES.map((column) => toText(row[column])).find((text) => text !== '');

export function RecordPanel(props: Props) {
  const { session, table, row, recordId, columns, editOf, onMove, onClose } = props;
  const [view, setView] = useState<'fields' | 'json' | 'related'>('fields');
  const current = Object.fromEntries(
    columns.map(({ name }) => [name, editOf(row, name)?.after ?? row[name] ?? null]),
  );
  const name = nameOf(row);

  return (
    <aside className="record" aria-label="Record">
      <header>
        <div>
          <h2 className="ellipsis">{name ?? recordId ?? 'Record'}</h2>
          <button className="btn icon" aria-label="Previous record" onClick={() => onMove(-1)}>
            <CaretUpIcon />
          </button>
          <button className="btn icon" aria-label="Next record" onClick={() => onMove(1)}>
            <CaretDownIcon />
          </button>
          <button className="btn icon" aria-label="Close record panel" onClick={onClose}>
            <XIcon />
          </button>
        </div>
        {name && recordId && <div className="mono dim ellipsis">{recordId}</div>}
        <div className="segments" role="tablist" aria-label="Record view">
          <button role="tab" aria-selected={view === 'fields'} onClick={() => setView('fields')}>
            Fields
          </button>
          <button role="tab" aria-selected={view === 'json'} onClick={() => setView('json')}>
            JSON
          </button>
          <button role="tab" aria-selected={view === 'related'} onClick={() => setView('related')}>
            Related
          </button>
        </div>
      </header>
      {/* Nothing typed or scrolled in one record may stay in the next */}
      <div key={recordId} className="content">
        {view === 'json' ? (
          <div className="field">
            <div className="actions">
              <CopyButton label="Copy JSON" text={JSON.stringify(current, null, 2)} />
            </div>
            <Json text={JSON.stringify(current, null, 2)} />
          </div>
        ) : view === 'related' ? (
          <Related session={session} table={table} row={row} recordId={recordId} columns={columns} />
        ) : (
          <RecordFields {...props} />
        )}
      </div>
    </aside>
  );
}

type FieldsProps = Pick<Props, 'row' | 'columns'> & Partial<Props>;

export function RecordFields({ row, columns, editOf, editing, isEditable, onStartEdit, onFinishEdit, onCancelEdit }: FieldsProps) {
  return columns.map((column) => {
    const edit = editOf?.(row, column.name);
    const value = edit ? edit.after : row[column.name];
    const json = prettyJson(value);
    const date = column.kind === 'date' ? dateText(value) : null;
    return (
      <div key={column.name} className="field">
        <div className="label">
          <KindIcon kind={column.kind} /> {column.name}
        </div>
        {editing === column.name ? (
          <FieldInput
            column={column}
            value={value}
            onDone={(next) => onFinishEdit?.(column, next)}
            onCancel={() => onCancelEdit?.()}
          />
        ) : (
          <>
            <div className="actions">
              <CopyButton label={`Copy ${column.name}`} text={toText(value)} />
              {isEditable && column.editable && !isPlaceholder(value) && (
                <button
                  className="btn icon"
                  aria-label={`Edit ${column.name}`}
                  onClick={() => onStartEdit?.(column)}
                >
                  <PencilSimpleIcon />
                </button>
              )}
            </div>
            {json ? (
              <Json text={json} />
            ) : (
              <div className={`value mono${edit ? ' edited' : ''}`}>
                {column.kind === 'text' && !isBlank(value) ? toText(value) : <CellValue value={value} column={column} />}
                {date && <div className="dim">{date}</div>}
              </div>
            )}
          </>
        )}
      </div>
    );
  });
}

function CopyButton({ label, text }: { label: string; text: string }) {
  return (
    <button className="btn icon" aria-label={label} onClick={() => void copy(text)}>
      <CopyIcon />
    </button>
  );
}

const JSON_PARTS = /("(?:\\.|[^"\\])*")(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

function Json({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let end = 0;
  for (const match of text.matchAll(JSON_PARTS)) {
    const [whole, string, colon] = match;
    const kind = string ? (colon ? 'key' : 'string') : 'literal';
    parts.push(text.slice(end, match.index), <span key={match.index} className={kind}>{whole}</span>);
    end = match.index + whole.length;
  }
  return <pre className="code">{[...parts, text.slice(end)]}</pre>;
}

interface FieldInputProps {
  column: GridColumn;
  value: Value;
  onDone: (value: Value) => void;
  onCancel: () => void;
}

function FieldInput({ column, value, onDone, onCancel }: FieldInputProps) {
  const [text, setText] = useState(toText(value));
  const [error, setError] = useState<string | null>(null);
  const isTouched = useRef(false);
  const isOver = useRef(false);
  const save = (isLeaving = false) => {
    if (isOver.current) return;
    // Opening and closing a NULL must not turn it into an empty text
    if (!isTouched.current) {
      isOver.current = true;
      onCancel();
      return;
    }
    // A text area only keeps \n
    const parsed = parse(toText(value).includes('\r\n') ? text.replace(/\r?\n/g, '\r\n') : text, column);
    if (parsed.ok) {
      isOver.current = true;
      onDone(parsed.value);
    } else if (!isLeaving) {
      setError(parsed.error);
    }
  };
  const cancel = () => {
    isOver.current = true;
    onCancel();
  };
  useUnmount(() => save(true));
  return (
    <>
      <textarea
        className="input"
        autoFocus
        aria-label={`Edit ${column.name}`}
        aria-invalid={error !== null}
        spellCheck={false}
        rows={Math.min(12, text.split('\n').length + 1)}
        value={text}
        onChange={(event) => {
          isTouched.current = true;
          setError(null);
          setText(event.target.value);
        }}
        onKeyDown={(event) => {
          if (isComposing(event)) return;
          if (event.key === 'Escape') cancel();
          if (event.key === 'Enter' && isCommand(event)) save();
        }}
      />
      {error && <span className="problem">{error}</span>}
      <button className="btn" title={shortcut('Enter')} onClick={() => save()}>
        Done
      </button>
      <button className="btn" onClick={cancel}>
        Cancel
      </button>
    </>
  );
}
