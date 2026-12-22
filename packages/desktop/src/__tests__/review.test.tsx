import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App';
import { newQuery } from '../state/queries';
import { openGraph, refresh } from '../state/store';
import { bridge, data } from './fakeBridge';
import { button, cell, openApp, openItems, session, tab } from './help';
import { fakeLayout } from './layout';

beforeEach(fakeLayout);

it('says when an answer has only the first rows', async () => {
  bridge.runSql.mockResolvedValueOnce({ columns: ['a'], rows: [{ a: 1 }, { a: 2 }], rowCount: 5000, executionTimeMs: 3 });
  const user = await openApp();
  act(() => newQuery(session().key, 'select 1'));
  await user.click(await screen.findByRole('button', { name: 'Run' }));
  expect(await screen.findByText('First 2 of 5,000 rows in 3 ms')).toBeTruthy();
});

it('asks before an update throws away a query that was not saved', async () => {
  bridge.checkUpdate.mockResolvedValue({ version: '0.8.0' });
  const user = await openApp();
  act(() => newQuery(session().key, 'select 1'));
  await user.click(await screen.findByRole('button', { name: 'Update to 0.8.0' }));
  expect(within(await screen.findByRole('dialog')).getByText(/1 query that is not saved/)).toBeTruthy();
  expect(bridge.installUpdate).not.toHaveBeenCalled();
});

it('tells about a failed import with an app connected, until it is dismissed', async () => {
  bridge.serverStatus.mockResolvedValue({ port: 8765, error: null, warnings: [], importError: 'Could not read the old data' });
  const user = await openApp();
  expect(await screen.findByText('Could not read the old data')).toBeTruthy();
  await user.click(button('Dismiss'));
  expect(screen.queryByText('Could not read the old data')).toBeNull();
});

it('edits a cell in development too, where React mounts everything twice', async () => {
  const { userEvent } = await import('@testing-library/user-event');
  const { device } = await import('./fakeBridge');
  bridge.devices.mockResolvedValue([device(1)]);
  const user = userEvent.setup();
  render(<StrictMode><App /></StrictMode>);
  await user.click(await screen.findByRole('button', { name: /^items/ }));
  await user.dblClick(await cell('Item 2'));
  await user.type(await screen.findByLabelText('Edit title', { selector: 'input' }), '!{Enter}');
  expect(session().edits).toMatchObject([{ recordId: 'r2', after: expect.stringContaining('!') }]);
});

describe('links between tables', () => {
  it('are not denied while the tables are still being read, and are read again after a failure', async () => {
    data[1].roads = [{ id: 'road1', title: 'Main road' }];
    const user = await openApp();
    await user.click(button(/^roads/));
    await user.click(await cell('Main road'));
    const read = bridge.schema.getMockImplementation()!;
    bridge.schema.mockRejectedValue('too slow');
    await user.click(screen.getByRole('tab', { name: 'Related' }));
    expect(await screen.findByText('too slow')).toBeTruthy();
    expect(screen.queryByText('No table is linked to this record.')).toBeNull();
    bridge.schema.mockImplementation(read);
    await act(() => refresh(session().key));
    expect(await screen.findByRole('button', { name: /items by road_id/ })).toBeTruthy();
  });

  it('can be followed in the graph with the keyboard', async () => {
    await openItems();
    act(() => openGraph(session().key, 'roads'));
    const card = await screen.findByLabelText('items, 250 records');
    expect(card.tabIndex).toBe(0);
    fireEvent.keyDown(card, { key: 'Enter' });
    expect(tab()).toMatchObject({ kind: 'graph', table: 'items' });
  });
});
