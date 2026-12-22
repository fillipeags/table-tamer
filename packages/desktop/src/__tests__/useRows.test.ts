import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { Filter } from '../generated/Filter';
import { useRows, type Source } from '../state/useRows';
import { bridge, data } from './fakeBridge';

const source: Source = { device: 1, online: true, table: 'items', sort: null, filters: [], version: 0 };
const only = (value: string): Filter[] => [{ column: 'title', op: 'equals', value }];
const render = (initialProps: Source) => renderHook((props: Source) => useRows(props), { initialProps });
const offsets = () => bridge.page.mock.calls.map(([, query]) => query.offset);

it('reads only the pages on screen', async () => {
  const { result } = render(source);
  await waitFor(() => expect(result.current.total).toBe(250));
  expect(result.current.rowAt(99)?.id).toBe('r99');
  expect(result.current.rowAt(100)).toBeUndefined();

  act(() => result.current.show(190, 210));
  act(() => result.current.show(191, 211));
  await waitFor(() => expect(result.current.rowAt(205)?.id).toBe('r205'));
  expect(offsets()).toEqual([0, 100, 200]);
});

it('ignores answers for a list that is no longer on screen', async () => {
  let answerLate!: (page: any) => void;
  bridge.page.mockImplementationOnce(() => new Promise((resolve) => (answerLate = resolve)));
  const { result, rerender } = render(source);
  rerender({ ...source, filters: only('Item 5') });
  await waitFor(() => expect(result.current.total).toBe(1));
  await act(async () => answerLate({ columns: ['id'], rows: [{ id: 'late' }], total: 99 }));
  expect(result.current.total).toBe(1);
  expect(result.current.rowAt(0)?.id).toBe('r5');
});

it('says that the rows are from the previous list while the next one loads', async () => {
  const { result, rerender } = render(source);
  await waitFor(() => expect(result.current.total).toBe(250));
  rerender({ ...source, filters: only('Item 5') });
  expect(result.current).toMatchObject({ isLoading: false, isStale: true });
  await waitFor(() => expect(result.current).toMatchObject({ isStale: false, total: 1 }));
  expect(result.current.rowAt(1)).toBeUndefined();
});

it('does not show rows of another filter next to an error', async () => {
  const { result, rerender } = render(source);
  await waitFor(() => expect(result.current.total).toBe(250));
  bridge.page.mockRejectedValueOnce('Column "km" expects a number');
  rerender({ ...source, filters: only('x') });
  await waitFor(() => expect(result.current.error).toContain('expects a number'));
  expect(result.current).toMatchObject({ total: 0, isStale: false });
  expect(result.current.rowAt(0)).toBeUndefined();
  expect(result.current.columns).toContain('title');
});

it('keeps the sync columns when a filter matches nothing', async () => {
  const { result, rerender } = render(source);
  await waitFor(() => expect(result.current.total).toBe(250));
  bridge.page.mockResolvedValueOnce({ columns: ['id', 'title'], rows: [], total: 0 });
  rerender({ ...source, filters: only('x') });
  await waitFor(() => expect(result.current.isStale).toBe(false));
  expect(result.current.columns).toContain('_status');
});

it('keeps the rows on screen during a refresh', async () => {
  const { result, rerender } = render(source);
  await waitFor(() => expect(result.current.total).toBe(250));
  act(() => result.current.show(200, 220));
  await waitFor(() => expect(result.current.rowAt(200)).toBeDefined());
  data[1].items[200].title = 'Changed';
  rerender({ ...source, version: 1 });
  expect(result.current.rowAt(200)?.title).toBe('Item 200');
  await waitFor(() => expect(result.current.rowAt(200)?.title).toBe('Changed'));
});

it('shows the error, and recovers with a refresh', async () => {
  bridge.page.mockRejectedValueOnce('no such table: items');
  const { result, rerender } = render(source);
  await waitFor(() => expect(result.current.error).toBe('no such table: items'));
  expect(bridge.page).toHaveBeenCalledTimes(1);
  rerender({ ...source, version: 1 });
  await waitFor(() => expect(result.current).toMatchObject({ error: null, total: 250 }));
});

it('keeps the rows of an app that left', async () => {
  const { result, rerender } = render(source);
  await waitFor(() => expect(result.current.total).toBe(250));
  rerender({ ...source, online: false });
  expect(result.current.rowAt(0)?.id).toBe('r0');
  act(() => result.current.show(200, 220));
  expect(offsets()).toEqual([0]);
});

it('asks again for a page that failed, and says so until it comes', async () => {
  const { result } = render(source);
  await waitFor(() => expect(result.current.total).toBe(250));
  bridge.page.mockRejectedValueOnce('The app took too long to answer');
  await act(async () => result.current.show(100, 120));
  expect(result.current.error).toContain('too long');
  await act(async () => result.current.show(200, 220));
  expect(result.current.error).toContain('too long');
  await act(async () => result.current.show(100, 120));
  expect(result.current.rowAt(100)?.id).toBe('r100');
  expect(result.current.error).toBeNull();
});

it('keeps the rows on screen while a refresh brings the new ones', async () => {
  const seen: boolean[] = [];
  const { result, rerender } = renderHook(
    (props: Source) => {
      const rows = useRows(props);
      seen.push(Boolean(rows.rowAt(105)));
      return rows;
    },
    { initialProps: source },
  );
  await waitFor(() => expect(result.current.total).toBe(250));
  act(() => result.current.show(90, 110));
  await waitFor(() => expect(result.current.rowAt(105)).toBeTruthy());
  seen.length = 0;
  data[1].items[105].title = 'Changed';
  rerender({ ...source, version: 1 });
  await waitFor(() => expect(result.current.rowAt(105)?.title).toBe('Changed'));
  expect(seen).not.toContain(false);
});

it('does not ask for the pages that a fast scroll only passes by', async () => {
  const { result } = render(source);
  await waitFor(() => expect(result.current.total).toBe(250));
  await act(async () => {
    for (let first = 100; first <= 230; first += 10) result.current.show(first, first + 9);
  });
  await waitFor(() => expect(result.current.rowAt(239)?.id).toBe('r239'));
  data[1].items.length = 0;
  expect(offsets()).toEqual([0, 100, 200]);
});

it('ignores a late problem of a list that is no longer on screen', async () => {
  let failLate!: (error: string) => void;
  bridge.page.mockImplementationOnce(() => new Promise((_resolve, reject) => (failLate = reject)));
  const { result, rerender } = render(source);
  rerender({ ...source, filters: only('Item 5') });
  await waitFor(() => expect(result.current.total).toBe(1));
  await act(async () => failLate('Too late'));
  expect(result.current.error).toBeNull();
});
