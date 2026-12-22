import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { copyAs, display, parse, type GridColumn } from '../lib/values';
import { newQuery, useQueries } from '../state/queries';
import { openGraph, remove, apply, refresh, refreshAndTell, resume, saveSettings, selectTab, useStore } from '../state/store';
import { bridge, data, emit } from './fakeBridge';
import { button, cell, clipboard, menuItem, openApp, openItems, session, tab, tableTab } from './help';
import { fakeLayout } from './layout';

beforeEach(fakeLayout);

const column = (part: Partial<GridColumn>): GridColumn =>
  ({ name: 'x', type: 'string', kind: 'text', optional: true, editable: true, target: null, ...part }) as GridColumn;

describe('settings', () => {
  async function openSettings(section: string) {
    const user = await openApp();
    await user.click(button('Settings'));
    await user.click(await screen.findByRole('tab', { name: section }));
    return user;
  }

  it('changes the look', async () => {
    const user = await openSettings('Appearance');
    await user.click(screen.getByRole('radio', { name: 'Light' }));
    await user.selectOptions(screen.getByLabelText('Font'), 'system');
    expect(document.documentElement.dataset).toMatchObject({ theme: 'light', font: 'system' });
    fireEvent.change(screen.getByLabelText('Accent'), { target: { value: '#112233' } });
    fireEvent.change(screen.getByLabelText('Background'), { target: { value: '#f0f0f0' } });
    fireEvent.change(screen.getByLabelText('Surface'), { target: { value: '#fafafa' } });
    expect(useStore.getState().settings).toMatchObject({ accent: '#112233', background: '#f0f0f0', surface: '#fafafa' });
    await user.click(button('Reset'));
    expect(useStore.getState().settings).toMatchObject({ background: null, surface: null });
    await user.click(button('Done'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('changes how the data is shown', async () => {
    const user = await openSettings('Data');
    await user.selectOptions(screen.getByLabelText('Refresh by itself'), '15');
    await user.click(screen.getByRole('switch', { name: /Record panel/ }));
    expect(useStore.getState().settings).toMatchObject({ refreshSeconds: 15, recordPanel: false });
    await user.keyboard('{Escape}');
    expect(useStore.getState().dialog).toBeNull();
  });

  it('lists the shortcuts', async () => {
    await openSettings('Shortcuts');
    expect(within(screen.getByRole('dialog')).getByText('Ctrl+K')).toBeTruthy();
    expect(screen.getByText('Move between cells')).toBeTruthy();
  });

  it('does not take a port that does not exist, and says why the server did not start', async () => {
    const user = await openSettings('Connection');
    const port = screen.getByLabelText('Port');
    await user.clear(port);
    await user.type(port, '70000');
    expect(button('Apply')).toHaveProperty('disabled', true);
    await user.clear(port);
    await user.type(port, '9000');
    bridge.restartServer.mockResolvedValueOnce({ port: 9000, error: 'Port 9000 is in use', warnings: [], importError: null } as any);
    await user.click(button('Apply'));
    expect((await screen.findByRole('alert')).textContent).toBe('Port 9000 is in use');
    bridge.restartServer.mockRejectedValueOnce('could not save');
    await user.clear(port);
    await user.type(port, '9001');
    await user.click(button('Apply'));
    expect(await screen.findByText('could not save')).toBeTruthy();
  });

  it('says when the version cannot be read', async () => {
    bridge.version.mockRejectedValueOnce('no version');
    await openSettings('About');
    expect(await screen.findByText('no version')).toBeTruthy();
  });
});

describe('without an app', () => {
  it('copies the code, shows warnings and follows the server', async () => {
    const { userEvent } = await import('@testing-library/user-event');
    const user = userEvent.setup();
    bridge.serverStatus.mockResolvedValueOnce({ port: 8765, error: null, warnings: ['Another program uses the port'], importError: null });
    render(<App />);
    expect(await screen.findByText('Another program uses the port')).toBeTruthy();
    await user.click(button(/Copy/));
    expect(await clipboard()).toContain('connectInspector');
    act(() => emit('server-status', { port: 9999, error: null, warnings: [], importError: null }));
    expect(screen.queryByText('Another program uses the port')).toBeNull();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual(['Settings']);
  });

  it('says when the server cannot start again', async () => {
    const { userEvent } = await import('@testing-library/user-event');
    const user = userEvent.setup();
    bridge.serverStatus.mockResolvedValueOnce({ port: 8765, error: 'Port 8765 is in use', warnings: [], importError: null });
    bridge.restartServer.mockRejectedValueOnce('still in use');
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /Try again/ }));
    expect(await screen.findByText('still in use')).toBeTruthy();
  });

  it('says when the saved queries cannot be read', async () => {
    bridge.getSetting.mockImplementation(async (key: string) => {
      if (key === 'savedQueries') throw 'broken file';
      return null;
    });
    render(<App />);
    expect(await screen.findByText('broken file')).toBeTruthy();
  });
});

describe('query', () => {
  async function openQuery(sql: string) {
    const user = await openApp();
    act(() => newQuery(session().key, sql));
    await screen.findByRole('button', { name: 'Run' });
    return user;
  }

  it('is formatted, and says when it cannot be', async () => {
    const user = await openQuery('select id from items');
    await user.click(button('Format'));
    await waitFor(() => expect(tab()).toMatchObject({ sql: 'select\n  id\nfrom\n  items' }));
    act(() => newQuery(session().key, "select 'open"));
    await user.click(await screen.findByRole('button', { name: 'Format' }));
    expect(await screen.findByText(/was not formatted/)).toBeTruthy();
  });

  it('runs from the menu and the keyboard, also as a plan', async () => {
    const user = await openQuery('select 1');
    await user.click(button('Run options'));
    await user.click(await menuItem(/Run query/));
    expect(await screen.findAllByText('2 rows in 6 ms')).toBeTruthy();
    await user.click(button('Run options'));
    await user.click(await menuItem('Explain plan'));
    expect(bridge.runSql).toHaveBeenLastCalledWith(1, expect.stringMatching(/^EXPLAIN QUERY PLAN/i));
    await user.click(screen.getByRole('tab', { name: /Results/ }));
    const before = bridge.runSql.mock.calls.length;
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'SQL' }), { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(bridge.runSql.mock.calls.length).toBe(before + 1));
  });

  it('gives its rows to the clipboard and to a file', async () => {
    const user = await openQuery('select 1');
    await user.click(button('Run'));
    const open = async (name: string) => {
      await user.click(await screen.findByRole('button', { name: 'Export' }));
      await user.click(await menuItem(name));
    };
    await open('Copy as CSV');
    await waitFor(async () => expect(await clipboard()).toBe('id,km\nb,2\na,10'));
    await open('Copy as JSON');
    await waitFor(async () => expect(JSON.parse(await clipboard())).toHaveLength(2));
    await open('CSV');
    expect(bridge.saveText).toHaveBeenLastCalledWith('query.csv', 'id,km\nb,2\na,10');
    expect(await screen.findByText('2 rows exported')).toBeTruthy();
    bridge.saveText.mockRejectedValueOnce('No space left');
    await open('JSON');
    expect(await screen.findByText('No space left')).toBeTruthy();
  });

  it('copies from the menu of a cell', async () => {
    const user = await openQuery('select 1');
    await user.click(button('Run'));
    await user.pointer({ keys: '[MouseRight]', target: await cell('b') });
    await user.click(await menuItem('Copy value'));
    await waitFor(async () => expect(await clipboard()).toBe('b'));
    await user.pointer({ keys: '[MouseRight]', target: await cell('b') });
    await user.click(await menuItem('Copy row as JSON'));
    await waitFor(async () => expect(JSON.parse(await clipboard())).toEqual({ id: 'b', km: 2 }));
    await user.keyboard('{Enter}{Delete}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('sorts mixed values: nothing, then numbers, then text', async () => {
    const rows = ['b', 3, null, 'a', 1, 'a'].map((value) => ({ v: value }));
    bridge.runSql.mockResolvedValueOnce({ columns: ['v'], rows, rowCount: 6, executionTimeMs: 1 });
    const user = await openQuery('select 1');
    await user.click(button('Run'));
    await user.click(await screen.findByRole('button', { name: 'v' }));
    expect(screen.getAllByRole('gridcell').map((item) => item.textContent)).toEqual(['NULL', '1', '3', 'a', 'a', 'b']);
  });

  it('saves the change of a saved query', async () => {
    act(() => useQueries.setState({ saved: [{ id: 'q', name: 'Q', sql: 'select 1', createdAt: 1, updatedAt: 1 }] as any }));
    const user = await openApp();
    act(() => useQueries.setState({ saved: [{ id: 'q', name: 'Q', sql: 'select 1', createdAt: 1, updatedAt: 1 }] as any }));
    await user.click(button('SQL'));
    await user.click(await screen.findByRole('button', { name: 'Q' }));
    const { id } = tab();
    act(() => useStore.setState(({ sessions }) => ({
      sessions: sessions.map((item) => ({ ...item, tabs: item.tabs.map((one) => (one.id === id ? { ...one, sql: 'select 2' } : one)) as any })),
    })));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'SQL' }).textContent).toBe('select 2'));
    await user.click(button('Save'));
    expect(useQueries.getState().saved[0].sql).toBe('select 2');
    expect(await screen.findByText('Query saved')).toBeTruthy();
  });
});

describe('graph', () => {
  it('shows all the tables, and one again from the list', async () => {
    const user = await openItems();
    await user.click(button('Schema graph'));
    await user.click(await screen.findByRole('tab', { name: /^All/ }));
    expect(tab()).toMatchObject({ kind: 'graph', table: null });
    await user.click(within(screen.getByRole('navigation', { name: 'Tables' })).getByRole('button', { name: /^roads/ }));
    expect(tab()).toMatchObject({ kind: 'graph', table: 'roads' });
    const card = await screen.findByLabelText('items, 250 records');
    fireEvent.click(card.closest('.react-flow__node')!);
    expect(tab()).toMatchObject({ table: 'items' });
    await user.click(button(/^Open items/));
    expect(tableTab().table).toBe('items');
  });

  it('says how many columns do not fit, and waits for the app', async () => {
    bridge.schema.mockImplementation(async (_id: number, table: string) => ({
      tableName: table, primaryKey: null,
      columns: Array.from({ length: 40 }, (_, index) => ({ name: `c${index}`, type: 'string', isOptional: true, isIndexed: false })),
    }));
    await openApp();
    act(() => openGraph(session().key));
    expect((await screen.findAllByText(/\d+ more/)).length).toBe(2);
  });

  it('says when a structure cannot be read', async () => {
    bridge.schema.mockRejectedValueOnce('no schema');
    await openApp();
    act(() => openGraph(session().key));
    expect(await screen.findByText('no schema')).toBeTruthy();
  });

  it('waits for an app that left', async () => {
    await openApp();
    act(() => openGraph(session().key));
    act(() => emit('device-disconnected', 1));
    expect(session().tabs).toHaveLength(1);
  });
});

describe('related records', () => {
  it('opens the one it points to', async () => {
    const user = await openItems();
    await user.click(await cell('Item 2'));
    const panel = within(screen.getByRole('complementary', { name: 'Record' }));
    await user.click(panel.getByRole('tab', { name: 'Related' }));
    await user.click(await panel.findByRole('button', { name: /roads/ }));
    expect(tableTab()).toMatchObject({ table: 'roads', filters: [{ value: 'road1' }] });
  });

  it('says when the count fails', async () => {
    const user = await openApp();
    await user.click(button(/^roads/));
    await user.click(await cell('Main road'));
    bridge.page.mockRejectedValue('too slow');
    await user.click(screen.getByRole('tab', { name: 'Related' }));
    expect(await screen.findByText('too slow')).toBeTruthy();
  });
});

describe('user info', () => {
  it('is chosen, opened in its table, changed and cancelled', async () => {
    data[1].users = [{ id: 'u1', title: 'Ana', email: 'person1@example.com' }];
    const user = await openApp();
    await user.click(button('User info'));
    const use = await screen.findByRole('button', { name: 'Use this record' });
    await user.click(await cell('Ana'));
    await user.keyboard('{Delete}');
    expect(use).toHaveProperty('disabled', false);
    await user.click(button('title'));
    expect(use).toHaveProperty('disabled', true);
    await user.click(await cell('Ana'));
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: 'Ana' })).toBeTruthy();
    expect(bridge.setSetting).toHaveBeenLastCalledWith('user', { Demo: { table: 'users', recordId: 'u1' } });
    await user.click(button('Change user'));
    await user.selectOptions(screen.getByLabelText('Table'), 'items');
    await user.click(button('Cancel'));
    await user.click(button('Change user'));
    await user.click(await cell('Ana'));
    await user.click(button('Use this record'));
    await user.click(await screen.findByRole('button', { name: /Open in users/ }));
    expect(tableTab()).toMatchObject({ table: 'users' });
  });

  it('asks for the table when none looks like people, and says what failed', async () => {
    const user = await openApp();
    await user.click(button('User info'));
    expect(await screen.findByText('Who is signed in?')).toBeTruthy();
    bridge.page.mockRejectedValueOnce('no answer');
    await user.selectOptions(screen.getByLabelText('Table'), 'items');
    expect((await screen.findByRole('alert')).textContent).toContain('no answer');
  });

  it('says when the choice cannot be saved, and when the record cannot be read', async () => {
    const user = await openItems();
    bridge.setSetting.mockRejectedValueOnce('disk full');
    await user.pointer({ keys: '[MouseRight]', target: await cell('Item 2') });
    bridge.page.mockRejectedValue('no answer');
    await user.click(await menuItem('Show in User info'));
    expect(await screen.findByText('disk full')).toBeTruthy();
    expect((await screen.findByRole('alert')).textContent).toContain('no answer');
  });
});

describe('an app that is no longer there', () => {
  it('is left alone', async () => {
    await openApp();
    const before = useStore.getState().sessions;
    await refresh(99);
    await refreshAndTell(99);
    resume(99, 98);
    selectTab(99, 1);
    expect(await apply(99, false)).toBe(false);
    expect(await remove(99, 'items', ['r1'], false)).toBe(false);
    expect(useStore.getState().sessions).toEqual(before);
    act(() => saveSettings({ sidebar: true }));
  });
});

describe('values', () => {
  it('reads and shows every kind', () => {
    const boolean = column({ type: 'boolean', kind: 'boolean' });
    expect(parse('false', boolean)).toEqual({ ok: true, value: false });
    expect(parse('0', boolean)).toEqual({ ok: true, value: false });
    expect(parse('maybe', boolean)).toMatchObject({ ok: false });
    expect(display(0, boolean)).toBe('false');
    expect(display(true, boolean)).toBe('true');
    expect(copyAs('sql', 't', ['a', 'b', 'c'], [{ a: 1.5, b: true, c: false }])).toContain('1.5, 1, 0');
  });
});

describe('keys of the platform', () => {
  it('are the ones of the Mac on a Mac', async () => {
    vi.resetModules();
    vi.stubGlobal('navigator', { ...navigator, platform: 'MacIntel', userAgent: 'Macintosh' });
    const { isCommand, platformClass, shortcut } = await import('../lib/keys');
    expect(platformClass).toBe('mac');
    expect(shortcut('K')).toBe('⌘ K');
    expect(isCommand({ metaKey: true, ctrlKey: false } as any)).toBe(true);
    vi.unstubAllGlobals();
    vi.resetModules();
  });
});

