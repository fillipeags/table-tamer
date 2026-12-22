import { useCallback, useEffect, useRef, useState } from 'react';
import { bridge } from '../bridge';
import type { DeviceId } from '../generated/DeviceId';
import type { Filter } from '../generated/Filter';
import type { Schema } from '../generated/Schema';
import type { Sort } from '../generated/Sort';
import type { Row } from '../lib/values';

export const PAGE_ROWS = 100;

export interface Source {
  device: DeviceId;
  online: boolean;
  table: string;
  sort: Sort | null;
  filters: Filter[];
  version: number;
  /** The row of the cursor, that a refresh also reads when it is out of the screen. */
  current?: number;
}

interface Result {
  list: string;
  pages: Record<number, Row[]>;
  columns: string[];
  schema: Schema | null;
  total: number;
  milliseconds: number;
  error: string | null;
}

export interface Rows extends Omit<Result, 'list' | 'pages'> {
  isLoading: boolean;
  /** The rows still belong to the previous order or filter. */
  isStale: boolean;
  rowAt: (index: number) => Row | undefined;
  /** Asks for the rows on screen that are not here yet. */
  show: (first: number, last: number) => void;
  /** The rows that are here, with their place in the list. */
  loaded: () => Iterable<[number, Row]>;
}

interface Run {
  asked: Set<number>;
  failed: Set<number>;
  waiting: number;
}

const pagesBetween = (first: number, last: number) => {
  const start = Math.floor(first / PAGE_ROWS);
  return new Set(Array.from({ length: Math.floor(last / PAGE_ROWS) - start + 1 }, (_, index) => start + index));
};

/** Reads a table in pages, only the ones on screen. It must stay on the same table. */
export function useRows({ device, online, table, sort, filters, version, current }: Source): Rows {
  // A returning app has another device id, but it is still the same list
  const list = JSON.stringify([table, sort, filters]);
  const [result, setResult] = useState<Result | null>(null);
  const visible = useRef({ first: 0, last: 0 });
  const started = useRef<string | null>(null);
  // Replaced on every new list or refresh, so that late answers find they are late
  const run = useRef<Run | null>(null);
  const cursor = useRef(current);
  useEffect(() => {
    cursor.current = current;
  });

  const load = useCallback(
    async (current: Run, page: number) => {
      current.asked.add(page);
      current.waiting += 1;
      const start = performance.now();
      try {
        const [schema, answer] = await Promise.all([
          bridge.schema(device, table),
          bridge.page(device, { table, offset: page * PAGE_ROWS, limit: PAGE_ROWS, sort, filters }),
        ]);
        if (run.current !== current) return;
        current.failed.delete(page);
        setResult((previous) => ({
          list,
          schema,
          // Without rows the answer leaves the sync columns out
          columns: answer.rows.length === 0 && previous?.schema ? previous.columns : answer.columns,
          total: answer.total,
          milliseconds: Math.round(performance.now() - start),
          error: current.failed.size > 0 ? (previous?.error ?? null) : null,
          // The pages of before a refresh stay until the new ones arrive
          pages: { ...(previous?.list === list && previous.pages), [page]: answer.rows },
        }));
      } catch (error) {
        if (run.current !== current) return;
        current.failed.add(page);
        setResult((previous) => ({
          ...(previous ?? emptyResult(list)),
          // Rows of another filter must not pass for the answer to this one
          ...(previous?.list !== list && { list, pages: NO_PAGES, total: 0 }),
          error: String(error),
        }));
      } finally {
        current.waiting -= 1;
      }
    },
    // `list` stands for the table, the order and the filters
    [device, list],
  );

  /** Asks for what is on screen. A fast scroll passes by many pages, so it waits for the answers on their way. */
  const ask = useCallback(async () => {
    const current = run.current;
    if (!current || current.waiting > 0) return;
    const { first, last } = visible.current;
    const wanted = pagesBetween(first, last);
    if (cursor.current !== undefined) wanted.add(Math.floor(cursor.current / PAGE_ROWS));
    const missing = [...wanted].filter((page) => !current.asked.has(page));
    if (missing.length === 0) return;
    await Promise.all(missing.map((page) => load(current, page)));
    if (run.current === current) void ask();
  }, [load]);

  const show = useCallback(
    (first: number, last: number) => {
      visible.current = { first, last };
      const current = run.current;
      // Only a new look at a page that failed asks for it again, or it would never stop
      if (current) for (const page of pagesBetween(first, last)) if (current.failed.has(page)) current.asked.delete(page);
      void ask();
    },
    [ask],
  );

  useEffect(() => {
    if (!online) return;
    run.current = { asked: new Set(), failed: new Set(), waiting: 0 };
    if (started.current !== list) visible.current = { first: 0, last: 0 };
    started.current = list;
    show(visible.current.first, visible.current.last);
    return () => {
      run.current = null;
    };
  }, [show, list, online, version]);

  const { pages, columns, schema, total, milliseconds, error } = result ?? emptyResult(list);
  const rowAt = useCallback(
    (index: number) => (index < total ? pages[Math.floor(index / PAGE_ROWS)]?.[index % PAGE_ROWS] : undefined),
    [pages, total],
  );
  const loaded = useCallback(
    function* (): Iterable<[number, Row]> {
      for (const [page, rows] of Object.entries(pages)) {
        for (const [index, row] of rows.entries()) yield [Number(page) * PAGE_ROWS + index, row];
      }
    },
    [pages],
  );
  return {
    columns,
    schema,
    total,
    milliseconds,
    error,
    isLoading: !result,
    isStale: Boolean(result && result.list !== list),
    rowAt,
    loaded,
    show,
  };
}

const NO_PAGES = {};
const NO_COLUMNS: string[] = [];

function emptyResult(list: string): Result {
  return {
    list,
    pages: NO_PAGES,
    columns: NO_COLUMNS,
    schema: null,
    total: 0,
    milliseconds: 0,
    error: null,
  };
}
