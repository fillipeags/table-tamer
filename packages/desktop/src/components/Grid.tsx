import { ArrowDownIcon, ArrowUpIcon, EyeSlashIcon, XIcon } from '@phosphor-icons/react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Direction } from '../generated/Direction';
import { copy } from '../lib/copy';
import { isCommand, isComposing } from '../lib/keys';
import { dateText, display, isBlank, parse, toText, type GridColumn, type Row, type Value } from '../lib/values';
import type { TableTab } from '../state/store';
import type { Rows } from '../state/useRows';
import { KindIcon } from './KindIcon';
import { RightClick, type MenuEntry } from './Menu';
import { Resizer } from './Resizer';
import { useUnmount } from '../lib/useUnmount';

const ROW_HEIGHT = 26;
const HEAD_HEIGHT = 34;
const NUMBER_WIDTH = 56;
const WIDTH = { min: 60, max: 900 };
const WIDTHS: Record<GridColumn['kind'], number> = {
  key: 170, sync: 110, link: 170, date: 140, number: 110, boolean: 90, text: 200,
};
/** Longer text only makes the screen slower: the cell does not show it. */
const SHOWN_CHARACTERS = 300;

interface Props {
  tab: TableTab;
  rows: Rows;
  columns: GridColumn[];
  /** The value that waits to be written, if there is one. */
  editOf: (row: Row, column: string) => { after: Value } | undefined;
  editing: string | null;
  menu: MenuEntry[];
  recordId: (row: Row) => string | null;
  onChange: (change: Partial<TableTab>) => void;
  onStartEdit: (column: GridColumn) => void;
  onFinishEdit: (column: GridColumn, value: Value) => void;
  onCancelEdit: () => void;
  onDelete: () => void;
}

export function Grid(props: Props) {
  const { tab, rows, columns, editOf, editing, menu, recordId, onChange } = props;
  const { cursor, picked, sort } = tab;
  const grid = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: rows.total,
    getScrollElement: () => grid.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
    scrollMargin: HEAD_HEIGHT,
    scrollPaddingStart: HEAD_HEIGHT,
  });
  const items = virtual.getVirtualItems();
  // While a refresh is under way, a record that moved can be in two places
  const drawn = new Set<string>();
  const first = items[0]?.index;
  const last = items.at(-1)?.index;
  const { show } = rows;
  useEffect(() => {
    if (first !== undefined && last !== undefined) show(first, last);
  }, [first, last, show]);

  // Another list starts from the top
  const list = JSON.stringify([tab.id, tab.sort, tab.filters]);
  useEffect(() => grid.current?.scrollTo?.({ top: 0 }), [list]);

  const widthOf = (column: GridColumn) => tab.widths[column.name] ?? WIDTHS[column.kind];
  const totalWidth = columns.reduce((sum, column) => sum + widthOf(column), NUMBER_WIDTH);

  const moveTo = (row: number, column: number) => {
    const nextRow = Math.max(0, Math.min(rows.total - 1, row));
    const nextColumn = columns[Math.max(0, Math.min(columns.length - 1, column))];
    onChange({ cursor: { row: nextRow, column: nextColumn.name } });
    virtual.scrollToIndex(nextRow);
    showColumn(nextColumn);
  };

  const showColumn = (column: GridColumn) => {
    const element = grid.current;
    if (!element) return;
    const before = columns.slice(0, columns.indexOf(column)).reduce((sum, item) => sum + widthOf(item), 0);
    const after = before + widthOf(column) + NUMBER_WIDTH;
    if (before < element.scrollLeft) element.scrollLeft = before;
    else if (after > element.scrollLeft + element.clientWidth) element.scrollLeft = after - element.clientWidth;
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    const isOnCheckbox = event.target instanceof HTMLInputElement && event.target.type === 'checkbox';
    if (editing || (event.target !== grid.current && !isOnCheckbox) || rows.total === 0 || columns.length === 0) return;
    const at = cursor ?? { row: 0, column: columns[0].name };
    const index = columns.findIndex((column) => column.name === at.column);
    const column = columns[index];
    const row = rows.rowAt(at.row);
    const page = Math.max(1, Math.floor((grid.current?.clientHeight ?? 0) / ROW_HEIGHT) - 2);
    const actions: Record<string, () => void> = {
      ArrowDown: () => moveTo(at.row + (cursor ? 1 : 0), index),
      ArrowUp: () => moveTo(at.row - 1, index),
      ArrowRight: () => moveTo(at.row, index + 1),
      ArrowLeft: () => moveTo(at.row, index - 1),
      PageDown: () => moveTo(at.row + page, index),
      PageUp: () => moveTo(at.row - page, index),
      Home: () => moveTo(0, index),
      End: () => moveTo(rows.total - 1, index),
      Enter: () => cursor && column && props.onStartEdit(column),
      ' ': () => cursor && row && togglePicked(row),
      Backspace: props.onDelete,
      Delete: props.onDelete,
      Escape: () => onChange({ cursor: null, picked: {} }),
    };
    if (isCommand(event)) {
      if (event.key !== 'c' || !row || !column) return;
      event.preventDefault();
      void copy(toText(editOf(row, column.name)?.after ?? row[column.name]));
      return;
    }
    const action = actions[event.key];
    if (!action || (isOnCheckbox && event.key === ' ')) return;
    event.preventDefault();
    action();
  };

  const togglePicked = (row: Row) => {
    const id = recordId(row);
    if (id === null) return;
    const { [id]: wasPicked, ...others } = picked;
    onChange({ picked: wasPicked ? others : { ...picked, [id]: row } });
  };

  const setSort = (column: string, direction: Direction | null) =>
    onChange({ sort: direction && { column, direction } });

  const nextSort = (column: string): Direction | null => {
    if (sort?.column !== column) return 'ASC';
    return sort.direction === 'ASC' ? 'DESC' : null;
  };

  const focusBack = () => {
    const input = grid.current?.querySelector<HTMLInputElement>('.cell input');
    (input ?? grid.current)?.focus();
  };

  return (
    <div
      ref={grid}
      className="grid"
      role="grid"
      aria-label={tab.table}
      aria-busy={rows.isStale}
      aria-rowcount={rows.total}
      aria-colcount={columns.length}
      aria-activedescendant={cursor ? `cell-${cursor.row}-${cursor.column}` : undefined}
      tabIndex={0}
      onKeyDown={handleKeyDown}
    >
      <div className="grid-head" role="row">
        <div className="row-number">#</div>
        {columns.map((column) => {
          const direction = sort?.column === column.name ? sort.direction : null;
          const ariaSort = { ASC: 'ascending', DESC: 'descending' } as const;
          return (
            <div
              key={column.name}
              className="head-cell"
              role="columnheader"
              aria-sort={direction ? ariaSort[direction] : 'none'}
              style={{ width: widthOf(column) }}
            >
              <RightClick
                onClosed={focusBack}
                entries={[
                  { label: 'Sort ascending', icon: ArrowUpIcon, isChecked: direction === 'ASC', onSelect: () => setSort(column.name, 'ASC') },
                  { label: 'Sort descending', icon: ArrowDownIcon, isChecked: direction === 'DESC', onSelect: () => setSort(column.name, 'DESC') },
                  direction !== null && { label: 'Clear sort', icon: XIcon, onSelect: () => setSort(column.name, null) },
                  'line',
                  {
                    label: 'Hide column',
                    icon: EyeSlashIcon,
                    isDisabled: columns.length === 1,
                    onSelect: () => onChange({ hidden: [...tab.hidden, column.name] }),
                  },
                ]}
              >
                <button
                  tabIndex={-1}
                  title={`${column.name}, ${column.type}`}
                  onClick={() => setSort(column.name, nextSort(column.name))}
                >
                  <KindIcon kind={column.kind} />
                  <span className="ellipsis">{column.name}</span>
                  {direction === 'ASC' && <ArrowUpIcon className="sorted" />}
                  {direction === 'DESC' && <ArrowDownIcon className="sorted" />}
                </button>
              </RightClick>
              <Resizer
                width={widthOf(column)}
                {...WIDTH}
                onResize={(width) => onChange({ widths: { ...tab.widths, [column.name]: width } })}
              />
            </div>
          );
        })}
      </div>
      <RightClick entries={menu} onClosed={focusBack}>
        <div className="grid-rows" style={{ height: virtual.getTotalSize(), width: totalWidth }}>
          {items.map(({ index, start }) => {
            const row = rows.rowAt(index);
            const id = row && recordId(row);
            const isCurrent = cursor?.row === index;
            const isRepeated = id ? drawn.has(id) : true;
            if (id) drawn.add(id);
            return (
              <div
                // An open input follows its record when the rows move
                key={isRepeated ? index : id}
                className="grid-row"
                role="row"
                aria-rowindex={index + 1}
                aria-selected={isCurrent || Boolean(id && picked[id])}
                style={{ width: totalWidth, transform: `translateY(${start - HEAD_HEIGHT}px)` }}
              >
                <label
                  className="row-number"
                  onMouseDown={(event) => {
                    // The menu acts on the row of the cursor
                    const column = cursor?.column ?? columns[0]?.name;
                    if (event.button === 2 && column && !isCurrent) onChange({ cursor: { row: index, column } });
                  }}
                >
                  {id && (
                    <input
                      type="checkbox"
                      tabIndex={-1}
                      aria-label={`Pick record ${id}`}
                      checked={Boolean(picked[id])}
                      onChange={() => togglePicked(row)}
                    />
                  )}
                  <span>{index + 1}</span>
                </label>
                {columns.map((column) => {
                  const edit = row && editOf(row, column.name);
                  const isCursor = isCurrent && cursor.column === column.name;
                  const width = widthOf(column);
                  if (row && isCursor && editing === column.name) {
                    return (
                      <CellInput
                        key={column.name}
                        width={width}
                        column={column}
                        value={edit ? edit.after : row[column.name]}
                        onDone={(value) => props.onFinishEdit(column, value)}
                        onCancel={props.onCancelEdit}
                        onKeyboardEnd={() => grid.current?.focus()}
                      />
                    );
                  }
                  const select = () => {
                    if (!isCursor) onChange({ cursor: { row: index, column: column.name } });
                  };
                  return (
                    <div
                      key={column.name}
                      id={`cell-${index}-${column.name}`}
                      role="gridcell"
                      className={cellClass(column, isCursor, Boolean(edit))}
                      style={{ width }}
                      onMouseDown={select}
                      onDoubleClick={() => props.onStartEdit(column)}
                    >
                      {row && <CellValue value={edit ? edit.after : row[column.name]} column={column} />}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </RightClick>
    </div>
  );
}

function cellClass({ kind }: GridColumn, isCursor: boolean, isEdited: boolean) {
  const isNumber = kind === 'number' || kind === 'date';
  return ['cell', isNumber && 'number', isCursor && 'cursor', isEdited && 'edited'].filter(Boolean).join(' ');
}

export function CellValue({ value, column }: { value: Value; column: GridColumn }): ReactNode {
  if (isBlank(value)) return <span className="is-null">NULL</span>;
  if (column.name === '_status') return <span className={`sync ${toText(value)}`}>{toText(value)}</span>;
  const text = display(value, column).slice(0, SHOWN_CHARACTERS);
  const date = column.kind === 'date' ? dateText(value) : null;
  return (
    <span className={`kind-${column.kind}`} title={date ?? undefined}>
      {text.replace(/\s*\n\s*/g, ' ↵ ')}
    </span>
  );
}

interface CellInputProps {
  width: number;
  column: GridColumn;
  value: Value;
  onDone: (value: Value) => void;
  onCancel: () => void;
  /** The person ended it with a key, so the grid takes the focus back. */
  onKeyboardEnd: () => void;
}

function CellInput({ width, column, value, onDone, onCancel, onKeyboardEnd }: CellInputProps) {
  const [text, setText] = useState(isBlank(value) ? '' : display(value, column));
  const [error, setError] = useState<string | null>(null);
  const isTouched = useRef(false);
  const isOver = useRef(false);

  const finish = (isLeaving: boolean) => {
    if (isOver.current) return;
    const parsed = parse(text, column);
    // Opening and closing a NULL must not turn it into an empty text
    if (!isTouched.current || (isLeaving && !parsed.ok)) {
      isOver.current = true;
      onCancel();
    } else if (parsed.ok) {
      isOver.current = true;
      onDone(parsed.value);
    } else {
      setError(parsed.error);
      return;
    }
    if (!isLeaving) onKeyboardEnd();
  };
  useUnmount(() => finish(true));

  return (
    <div role="gridcell" className={`cell cursor${error ? ' invalid' : ''}`} style={{ width }} title={error ?? undefined}>
      <input
        autoFocus
        aria-label={`Edit ${column.name}`}
        aria-invalid={error !== null}
        spellCheck={false}
        value={text}
        onFocus={(event) => event.target.select()}
        onChange={(event) => {
          isTouched.current = true;
          setError(null);
          setText(event.target.value);
        }}
        onBlur={() => finish(true)}
        onKeyDown={(event) => {
          if (isComposing(event)) return;
          if (event.key === 'Enter') finish(false);
          if (event.key === 'Escape') {
            isOver.current = true;
            onCancel();
            onKeyboardEnd();
          }
        }}
      />
    </div>
  );
}
