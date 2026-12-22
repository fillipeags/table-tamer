import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App';
import { newQuery, useQueries } from '../state/queries';
import { useStore } from '../state/store';
import { bridge, data, device, emit, settings } from './fakeBridge';
import { fakeLayout } from './layout';

beforeEach(fakeLayout);

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const key = () => useStore.getState().active!;

async function open(handshake = {}) {
  const user = userEvent.setup();
  bridge.devices.mockResolvedValueOnce([device(1, handshake)]);
  render(<App />);
  await screen.findByRole('button', { name: /^items/ });
  return user;
}

async function openQuery(sql: string) {
  const user = await open();
  act(() => newQuery(key(), sql));
  await screen.findByRole('button', { name: 'Run' });
  return user;
}

describe('SQL', () => {
  it('runs a query, shows the rows and remembers it', async () => {
    const user = await openQuery('select * from items');
    await user.click(button('Run'));
    expect(await screen.findAllByText('2 rows in 6 ms')).toHaveLength(2);
    expect(bridge.runSql).toHaveBeenCalledWith(1, 'select * from items');
    expect(within(screen.getByRole('navigation', { name: 'Queries' })).getByText('select * from items')).toBeTruthy();
    expect(bridge.setSetting).toHaveBeenCalledWith('history', [expect.objectContaining({ sql: 'select * from items', rowCount: 2 })]);
  });

  it('sorts the result by number and not by text', async () => {
    const user = await openQuery('select 1');
    await user.click(button('Run'));
    await user.click(await screen.findByRole('button', { name: 'km' }));
    const cells = () => screen.getAllByRole('gridcell').map((cell) => cell.textContent);
    expect(cells()).toEqual(['b', '2', 'a', '10']);
    await user.click(button('km'));
    expect(cells()).toEqual(['a', '10', 'b', '2']);
  });

  it('shows why a query failed', async () => {
    bridge.runSql.mockRejectedValueOnce('no such table: item');
    const user = await openQuery('select * from item');
    await user.click(button('Run'));
    expect((await screen.findByRole('alert')).textContent).toContain('no such table: item');
    expect(useQueries.getState().history[0].error).toBe('no such table: item');
  });

  it('reads the tables again after a write', async () => {
    bridge.runSql.mockResolvedValueOnce({ columns: [], rows: [], rowCount: 0, executionTimeMs: 1 });
    const user = await openQuery('delete from items');
    const before = bridge.tables.mock.calls.length;
    await user.click(button('Run'));
    await waitFor(() => expect(bridge.tables.mock.calls.length).toBe(before + 1));
  });

  it('explains the plan as a tree', async () => {
    const user = await openQuery('select 1');
    await user.click(button('Run'));
    bridge.runSql.mockResolvedValueOnce({
      columns: ['id', 'parent', 'notused', 'detail'],
      rows: [{ id: 2, parent: 0, detail: 'SCAN items' }, { id: 5, parent: 2, detail: 'SEARCH roads' }],
      rowCount: 2,
      executionTimeMs: 1,
    });
    await user.click(await screen.findByRole('tab', { name: 'Plan' }));
    expect((await screen.findByText('SEARCH roads')).closest('li')!.parentElement!.closest('li')!.textContent).toContain('SCAN items');
    expect(bridge.runSql).toHaveBeenLastCalledWith(1, 'EXPLAIN QUERY PLAN select 1');
  });

  it('saves a query with a name, and opens it again', async () => {
    const user = await openQuery('select 7');
    await user.click(button('Save'));
    await user.type(await screen.findByLabelText('Name'), 'Seven{Enter}');
    expect(await screen.findByRole('tab', { name: 'Seven' })).toBeTruthy();
    expect(bridge.setSetting).toHaveBeenCalledWith('savedQueries', [expect.objectContaining({ name: 'Seven', sql: 'select 7' })]);
    await user.click(button('Close Seven'));
    await user.click(button('SQL'));
    await user.click(button('Seven'));
    expect(await screen.findByRole('tab', { name: 'Seven' })).toBeTruthy();
  });

  it('imports the file of the previous versions once', async () => {
    const saved = { id: 'q1', name: 'Old', sql: 'select 1', createdAt: 1, updatedAt: 1 };
    bridge.openText.mockResolvedValue(JSON.stringify({ version: 1, queries: [saved] }));
    const user = await openQuery('');
    for (const message of ['1 query imported', '0 queries imported']) {
      await user.click(button('Query options'));
      await user.click(await screen.findByRole('menuitem', { name: 'Import queries' }));
      expect(await screen.findByText(message)).toBeTruthy();
    }
    expect(useQueries.getState().saved).toEqual([saved]);
  });

  it('refuses a file with something else', async () => {
    bridge.openText.mockResolvedValueOnce('{"a":1}');
    const user = await openQuery('');
    await user.click(button('Query options'));
    await user.click(await screen.findByRole('menuitem', { name: 'Import queries' }));
    expect(await screen.findByText('This file has no saved queries')).toBeTruthy();
  });
});

describe('graph', () => {
  it('shows the tables around the chosen one, and opens it', async () => {
    const user = await open();
    await user.click(button(/^items/));
    await user.click(button('Schema graph'));
    const graph = await screen.findByRole('region', { name: 'Schema graph' });
    expect(await within(graph).findByRole('button', { name: /^roads/ })).toBeTruthy();
    await user.click(button('Open items'));
    expect(screen.getByRole('tab', { name: 'items', selected: true })).toBeTruthy();
  });
});

describe('related records', () => {
  it('counts the records that point to this one, and opens them', async () => {
    const user = await open();
    await user.click(button(/^roads/));
    await user.click(await screen.findByRole('gridcell', { name: 'Main road' }));
    await user.click(await screen.findByRole('tab', { name: 'Related' }));
    await user.click(await screen.findByRole('button', { name: /^items by road_id ?250/ }));
    const tab = useStore.getState().sessions[0].tabs.at(-1)!;
    expect(tab).toMatchObject({ table: 'items', filters: [{ column: 'road_id', op: 'equals', value: 'road1' }] });
  });
});

describe('user info', () => {
  it('shows the record chosen in a table, also after a restart', async () => {
    const user = await open();
    await user.click(button(/^roads/));
    await user.pointer({ keys: '[MouseRight]', target: await screen.findByRole('gridcell', { name: 'Main road' }) });
    await user.click(await screen.findByRole('menuitem', { name: 'Show in User info' }));
    expect(await screen.findByRole('heading', { name: 'Main road' })).toBeTruthy();
    expect(bridge.setSetting).toHaveBeenCalledWith('user', { Demo: { table: 'roads', recordId: 'road1' } });
  });

  it('asks for the record the first time, and says when it is gone', async () => {
    settings.user = { Demo: { table: 'roads', recordId: 'gone' } };
    const user = await open();
    await user.click(button('User info'));
    expect(await screen.findByText('This record is no longer in roads')).toBeTruthy();
    await user.click(button('Change user'));
    expect(await screen.findByLabelText('Table')).toBeTruthy();
  });
});

describe('search', () => {
  it('finds a table from the keyboard', async () => {
    const user = await open();
    await user.keyboard('{Control>}k{/Control}');
    await user.type(await screen.findByRole('combobox'), 'roa{Enter}');
    expect(await screen.findByRole('tab', { name: 'roads', selected: true })).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('runs a command from the menu bar', async () => {
    await open();
    act(() => emit('menu', 'settings'));
    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeTruthy();
  });
});

describe('settings', () => {
  const openSettings = async (section: string) => {
    const user = await open();
    await user.click(button('Settings'));
    await user.click(await screen.findByRole('tab', { name: section }));
    return user;
  };

  it('saves the port before the server starts again', async () => {
    const order: string[] = [];
    bridge.setSetting.mockImplementation(async () => void order.push('save'));
    bridge.restartServer.mockImplementation(async () => {
      order.push('restart');
      return { port: 9000, error: null, warnings: [], importError: null };
    });
    const user = await openSettings('Connection');
    await user.clear(screen.getByLabelText('Port'));
    await user.type(screen.getByLabelText('Port'), '9000');
    await user.click(button('Apply'));
    await waitFor(() => expect(order).toEqual(['save', 'restart']));
    expect(useStore.getState().settings.port).toBe(9000);
  });

  it.each(['0', '70000', 'abc', ''])('refuses port "%s"', async (port) => {
    const user = await openSettings('Connection');
    await user.clear(screen.getByLabelText('Port'));
    if (port) await user.type(screen.getByLabelText('Port'), port);
    expect((button('Apply') as HTMLButtonElement).disabled).toBe(true);
  });

  it('changes the color', async () => {
    const user = await openSettings('Appearance');
    await user.click(screen.getByRole('radio', { name: 'Emerald' }));
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe(useStore.getState().settings.accent);
    await user.click(button('Reset'));
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#005dff');
  });

  it('shows the version', async () => {
    await openSettings('About');
    expect(await screen.findByText('Version 1.2.3')).toBeTruthy();
  });
});

describe('export', () => {
  it('saves the filtered table, and says how many records', async () => {
    const user = await open();
    await user.click(button(/^items/));
    await user.click(await screen.findByRole('button', { name: /^Not synced/ }));
    await user.click(button('Export'));
    await user.click(await screen.findByRole('menuitem', { name: 'CSV' }));
    expect(await screen.findByText('250 records exported')).toBeTruthy();
    expect(bridge.exportTable).toHaveBeenCalledWith(1, expect.objectContaining({ table: 'items', filters: [{ column: '_status', op: 'notEquals', value: 'synced' }] }), 'csv');
  });
});

describe('refresh', () => {
  it('tells which tables changed', async () => {
    const user = await open();
    data[1].items = data[1].items.slice(0, 247);
    data[1].extra = [];
    await user.click(button(/Just now|Refresh/));
    expect(await screen.findByText('items −3, extra is new')).toBeTruthy();
  });
});
