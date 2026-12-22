import { FunnelSimpleIcon, PlusIcon, XIcon } from '@phosphor-icons/react';
import { Popover } from 'radix-ui';
import { useEffect, useRef, useState } from 'react';
import type { Filter } from '../generated/Filter';
import type { FilterOp } from '../generated/FilterOp';
import { toText, type GridColumn } from '../lib/values';

const OPERATIONS: Record<FilterOp, string> = {
  equals: '=',
  notEquals: '≠',
  contains: 'contains',
  startsWith: 'starts with',
  greaterThan: '>',
  lessThan: '<',
  isNull: 'is NULL',
  isNotNull: 'is not NULL',
};
const TYPING_PAUSE_MS = 300;

const needsValue = (op: FilterOp) => op !== 'isNull' && op !== 'isNotNull';

/** Looking for an empty text is valid. For the other cases, no value means still typing. */
function isReady({ column, op, value }: Filter, columns: GridColumn[]) {
  if (!needsValue(op) || toText(value) !== '') return true;
  const isText = columns.find((item) => item.name === column)?.type === 'string';
  return value === null || (isText && (op === 'equals' || op === 'notEquals'));
}

interface Props {
  filters: Filter[];
  columns: GridColumn[];
  onChange: (filters: Filter[]) => void;
}

export function Filters({ filters, columns, onChange }: Props) {
  return (
    <>
      {filters.map((filter, index) => (
        <span key={index} className="chip">
          <span className="ellipsis">
            {filter.column} <em>{OPERATIONS[filter.op]}</em>{' '}
            {needsValue(filter.op) && (filter.value === null ? 'NULL' : toText(filter.value) || '""')}
          </span>
          <button
            aria-label={`Remove filter on ${filter.column}`}
            onClick={() => onChange(filters.filter((item) => item !== filter))}
          >
            <XIcon className="small-icon" />
          </button>
        </span>
      ))}
      <Popover.Root>
        <Popover.Trigger asChild>
          <button className="btn" disabled={columns.length === 0}>
            <FunnelSimpleIcon />
            {filters.length > 0 ? 'Edit filter' : 'Filter'}
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content className="menu panel" align="start" sideOffset={6} collisionPadding={12}>
            <FilterForm filters={filters} columns={columns} onChange={onChange} />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </>
  );
}

function FilterForm({ filters, columns, onChange }: Props) {
  const first: Filter = {
    column: (columns.find((column) => column.kind === 'text') ?? columns[0]).name,
    op: 'contains',
    value: '',
  };
  const [draft, setDraft] = useState<Filter[]>(filters.length > 0 ? filters : [first]);
  const latest = useRef({ draft, applied: JSON.stringify(filters) });

  const send = () => {
    const ready = latest.current.draft.filter((filter) => isReady(filter, columns));
    const json = JSON.stringify(ready);
    if (json === latest.current.applied) return;
    latest.current.applied = json;
    onChange(ready);
  };
  const sendNow = useRef(send);
  sendNow.current = send;

  useEffect(() => {
    latest.current.draft = draft;
    const timer = setTimeout(() => sendNow.current(), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [draft]);
  // Closing the panel must not lose what was just typed
  useEffect(() => () => sendNow.current(), []);

  const change = (index: number, part: Partial<Filter>) =>
    setDraft(draft.map((filter, at) => (at === index ? { ...filter, ...part } : filter)));

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <h3>Filter records</h3>
      {draft.map((filter, index) => (
        <div key={index} className="condition">
          <select
            className="input"
            aria-label="Column"
            value={filter.column}
            onChange={(event) => change(index, { column: event.target.value })}
          >
            {columns.map(({ name }) => (
              <option key={name}>{name}</option>
            ))}
          </select>
          <select
            className="input"
            aria-label="Condition"
            value={filter.op}
            onChange={(event) => change(index, { op: event.target.value as FilterOp })}
          >
            {Object.entries(OPERATIONS).map(([op, label]) => (
              <option key={op} value={op}>
                {label}
              </option>
            ))}
          </select>
          {needsValue(filter.op) ? (
            <input
              className="input"
              aria-label="Value"
              placeholder="Value"
              autoFocus={index === draft.length - 1}
              spellCheck={false}
              value={toText(filter.value)}
              onChange={(event) => change(index, { value: event.target.value })}
            />
          ) : (
            <span />
          )}
          <button
            type="button"
            className="btn icon"
            aria-label="Remove condition"
            onClick={() => setDraft(draft.filter((_, at) => at !== index))}
          >
            <XIcon />
          </button>
        </div>
      ))}
      <button type="submit" className="visually-hidden" tabIndex={-1}>
        Apply
      </button>
      <footer>
        <button type="button" className="btn" onClick={() => setDraft([...draft, first])}>
          <PlusIcon /> Add condition
        </button>
        <button type="button" className="btn" disabled={draft.length === 0} onClick={() => setDraft([])}>
          Clear all
        </button>
      </footer>
    </form>
  );
}
