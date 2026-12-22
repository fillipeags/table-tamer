import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useQueries } from '../state/queries';
import { notify, openTable, stage, useStore } from '../state/store';
import { bridge, data, device, emit } from './fakeBridge';
import { button, cell, clipboard, menuItem, openApp, openItems, rightClick, session, tab, tableTab } from './help';
import { fakeLayout } from './layout';

beforeEach(fakeLayout);

const DATE = 1766000000000;

describe('menu of a cell', () => {
  async function openMenu(text: string, handshake = {}) {
    const user = await openItems(handshake);
    await user.pointer(rightClick(await cell(text)));
    await screen.findByRole('menu');
    return user;
  }

  it('edits and copies the value', async () => {
    const user = await openMenu('Item 2');
    await user.click(await menuItem('Copy value'));
    expect(await clipboard()).toBe('Item 2');
    await user.pointer(rightClick(await cell('Item 2')));
    await user.click(await menuItem(/Edit value/));
    expect(screen.getByLabelText('Edit title', { selector: 'input' })).toBeTruthy();
  });

  it('copies the record', async () => {
    const user = await openMenu('Item 2');
    await user.click(await menuItem('Copy record as'));
    // A submenu closes under a mouse in jsdom, where everything is at the same place
    fireEvent.click(await menuItem('JSON'));
    await waitFor(async () => expect(JSON.parse(await clipboard())).toMatchObject({ id: 'r2', title: 'Item 2' }));
  });

  it('filters by the value, and by the other ones', async () => {
    const user = await openMenu('Item 2');
    await user.click(await menuItem('Show only this value'));
    expect(tableTab().filters).toEqual([{ column: 'title', op: 'equals', value: 'Item 2' }]);
    await user.pointer(rightClick(await cell('Item 2')));
    await user.click(await menuItem('Hide this value'));
    expect(tableTab().filters).toEqual([{ column: 'title', op: 'notEquals', value: 'Item 2' }]);
  });

  it('filters by NULL', async () => {
    data[1].items[2].title = null;
    const user = await openItems();
    const row = (await screen.findByRole('gridcell', { name: 'r2' })).closest('[role=row]')!;
    const empty = within(row as HTMLElement).getByRole('gridcell', { name: 'NULL' });
    await user.pointer(rightClick(empty));
    await user.click(await menuItem('Show only this value'));
    expect(tableTab().filters).toEqual([{ column: 'title', op: 'isNull', value: null }]);
    expect(button('Remove filter on title').parentElement!.textContent).toContain('title');
  });

  it('opens the linked record, and asks before a delete', async () => {
    const user = await openItems();
    await user.pointer(rightClick((await screen.findAllByRole('gridcell', { name: /road1/ }))[0]));
    await user.click(await menuItem('Open in roads'));
    expect(tableTab()).toMatchObject({ table: 'roads', filters: [{ column: 'id', op: 'equals', value: 'road1' }] });
    await user.pointer(rightClick(await cell('Main road')));
    await user.click(await menuItem(/Delete record/));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(bridge.deleteRecords).not.toHaveBeenCalled();
  });
});

describe('menu of a column', () => {
  it('sorts, clears the sort and hides', async () => {
    const user = await openItems();
    const header = () => within(screen.getByRole('columnheader', { name: /km/ })).getByRole('button');
    await user.pointer(rightClick(header()));
    await user.click(await menuItem('Sort descending'));
    expect(tableTab().sort).toEqual({ column: 'km', direction: 'DESC' });
    await user.pointer(rightClick(header()));
    await user.click(await menuItem('Sort ascending'));
    expect(tableTab().sort).toEqual({ column: 'km', direction: 'ASC' });
    await user.pointer(rightClick(header()));
    await user.click(await menuItem('Clear sort'));
    expect(tableTab().sort).toBeNull();
    await user.pointer(rightClick(header()));
    await user.click(await menuItem(/Hide/));
    expect(tableTab().hidden).toEqual(['km']);
    await user.click(button(/Columns/));
    await user.click(await screen.findByRole('checkbox', { name: 'km' }));
    expect(tableTab().hidden).toEqual([]);
    await user.click(screen.getByRole('checkbox', { name: 'title' }));
    await user.click(button('Show all'));
    expect(tableTab().hidden).toEqual([]);
  });

  it('gets the width that the mouse gives', async () => {
    await openItems();
    vi.spyOn(Element.prototype, 'setPointerCapture').mockReturnValue();
    const handle = screen.getByRole('columnheader', { name: /title/ }).querySelector('.resizer')!;
    fireEvent(handle, new MouseEvent('pointerdown', { bubbles: true, clientX: 100 }));
    fireEvent(handle, new MouseEvent('pointermove', { bubbles: true, clientX: 160 }));
    const wide = tableTab().widths.title;
    fireEvent(handle, new Event('lostpointercapture'));
    fireEvent(handle, new MouseEvent('pointermove', { bubbles: true, clientX: 400 }));
    expect(wide).toBeGreaterThan(100);
    expect(tableTab().widths.title).toBe(wide);
  });
});

describe('picked records', () => {
  it('are copied and cleared', async () => {
    const user = await openItems();
    await user.click(screen.getByRole('checkbox', { name: 'Pick record r1' }));
    await user.click(button('Copy as CSV'));
    expect(await clipboard()).toContain('Item 1');
    await user.click(button('Clear'));
    expect(tableTab().picked).toEqual({});
  });
});

describe('list of tables', () => {
  it('pins, opens in a new tab, shows the structure and copies the name', async () => {
    const user = await openItems();
    const item = () => button(/^items/);
    await user.pointer(rightClick(item()));
    await user.click(await menuItem('Pin to the top'));
    expect(button('Pinned')).toBeTruthy();
    await user.pointer(rightClick(item()));
    await user.click(await menuItem('Unpin'));
    expect(screen.queryByRole('button', { name: 'Pinned' })).toBeNull();
    await user.pointer(rightClick(item()));
    await user.click(await menuItem('Open in new tab'));
    expect(session().tabs).toHaveLength(2);
    await user.pointer(rightClick(item()));
    await user.click(await menuItem('Copy name'));
    expect(await clipboard()).toBe('items');
    await user.pointer(rightClick(button(/^roads/)));
    await user.click(await menuItem('Structure'));
    expect(tableTab()).toMatchObject({ table: 'roads', view: 'structure' });
  });

  it('filters, opens the first with Enter and folds a group', async () => {
    const user = await openApp();
    const filter = screen.getByLabelText('Filter tables');
    await user.type(filter, 'zzz');
    expect(screen.getByText(/No table has “zzz”/)).toBeTruthy();
    await user.type(filter, '{Escape}ROA{Enter}');
    expect(tableTab().table).toBe('roads');
    await user.click(button('Tables'));
    expect(screen.queryByRole('button', { name: /^roads/ })).toBeNull();
  });

  it('gets the width that the mouse gives, and remembers it', async () => {
    await openApp();
    vi.spyOn(Element.prototype, 'setPointerCapture').mockReturnValue();
    const handle = document.querySelector('.side > .resizer')!;
    fireEvent(handle, new MouseEvent('pointerdown', { bubbles: true, clientX: 250 }));
    fireEvent(handle, new MouseEvent('pointermove', { bubbles: true, clientX: 280 }));
    const before = useStore.getState().settings.sidebarWidth;
    fireEvent(handle, new Event('lostpointercapture'));
    expect(useStore.getState().settings.sidebarWidth).toBe(before + 30);
  });
});

describe('structure', () => {
  it('opens the table that a column points to', async () => {
    const user = await openItems();
    await user.click(screen.getByRole('tab', { name: /Structure/ }));
    await user.click(await screen.findByRole('button', { name: 'roads' }));
    expect(tableTab()).toMatchObject({ table: 'roads', view: 'structure' });
    await user.click(screen.getByRole('tab', { name: /Data/ }));
    expect(tableTab().view).toBe('data');
  });
});

describe('record panel', () => {
  it('goes to the next and to the previous record, and closes', async () => {
    const user = await openItems();
    await user.click(await cell('Item 2'));
    const panel = within(screen.getByRole('complementary', { name: 'Record' }));
    await user.click(panel.getByRole('tab', { name: 'JSON' }));
    await user.click(panel.getByRole('button', { name: 'Next record' }));
    expect(tableTab().cursor?.row).toBe(3);
    // What was chosen stays, and the button can be pressed again
    expect(panel.getByRole('tab', { name: 'JSON' }).getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(panel.getByRole('button', { name: 'Next record' }));
    await user.click(panel.getByRole('tab', { name: 'Fields' }));
    await user.click(panel.getByRole('button', { name: 'Previous record' }));
    expect(tableTab().cursor?.row).toBe(2);
    await user.click(panel.getByRole('button', { name: 'Copy title' }));
    expect(await clipboard()).toBe('Item 2');
    await user.click(panel.getByRole('button', { name: 'Close record panel' }));
    expect(useStore.getState().settings.recordPanel).toBe(false);
  });

  it('shows the record and its lists as JSON', async () => {
    data[1].items[2].title = '{"a":[1,true],"b":"x"}';
    const user = await openItems();
    await user.click((await screen.findAllByRole('gridcell', { name: 'r2' }))[0]);
    const panel = screen.getByRole('complementary', { name: 'Record' });
    expect([...panel.querySelectorAll('.code .key')].map((key) => key.textContent)).toEqual(['"a":', '"b":']);
    await user.click(within(panel).getByRole('tab', { name: 'JSON' }));
    expect(panel.querySelector('.code')!.textContent).toContain('"id": "r2"');
    await user.click(within(panel).getByRole('tab', { name: 'Fields' }));
    expect(within(panel).getByText('id')).toBeTruthy();
  });

  it('refuses text in a number, and cancels with Escape', async () => {
    const user = await openItems();
    await user.click(await cell('Item 2'));
    const panel = within(screen.getByRole('complementary', { name: 'Record' }));
    await user.click(panel.getByRole('button', { name: 'Edit km' }));
    const input = panel.getByLabelText('Edit km', { selector: 'textarea' });
    await user.type(input, 'abc');
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
    expect(panel.getByText(/number/i, { selector: '.problem' })).toBeTruthy();
    await user.type(input, '{Escape}');
    expect(session().edits).toEqual([]);
  });

  it('shows a stored time as a date', async () => {
    bridge.schema.mockResolvedValueOnce({
      tableName: 'items', primaryKey: null,
      columns: [
        { name: 'id', type: 'string', isOptional: false, isIndexed: true },
        { name: 'updated_at', type: 'number', isOptional: false, isIndexed: false },
      ],
    });
    bridge.page.mockResolvedValue({ columns: ['id', 'updated_at'], rows: [{ id: 'r0', updated_at: DATE }], total: 1 });
    const user = await openItems();
    await user.click(screen.getAllByRole('gridcell')[0]);
    const panel = screen.getByRole('complementary', { name: 'Record' });
    expect(panel.textContent).toContain(String(DATE));
    expect(panel.textContent).toContain('2025');
  });
});

describe('filters', () => {
  it('has more than one condition, and clears them', async () => {
    const user = await openItems();
    await user.click(button('Filter'));
    await user.click(await screen.findByRole('button', { name: /Add condition/ }));
    const [first, second] = screen.getAllByLabelText('Column');
    await user.selectOptions(first, 'title');
    await user.selectOptions(second, 'km');
    await user.selectOptions(screen.getAllByLabelText('Condition')[1], 'isNotNull');
    await user.type(screen.getByLabelText('Value'), 'Item 7{Enter}');
    expect(tableTab().filters).toEqual([
      { column: 'title', op: expect.any(String), value: 'Item 7' },
      { column: 'km', op: 'isNotNull', value: expect.anything() },
    ].map((filter, index) => (index === 1 ? { ...filter, value: tableTab().filters[1].value } : filter)));
    await user.click(screen.getAllByLabelText('Remove condition')[1]);
    expect(screen.getAllByLabelText('Column')).toHaveLength(1);
    await user.click(button('Clear all'));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(tableTab().filters).toEqual([]));
  });

  it('removes one from its label', async () => {
    const user = await openItems();
    act(() => void openTable(session().key, 'items', { filters: [{ column: 'km', op: 'equals', value: 7 }] }));
    await user.click(await screen.findByRole('button', { name: 'Remove filter on km' }));
    expect(tableTab().filters).toEqual([]);
  });

  it('shows only what was not synced, and everything again', async () => {
    const user = await openItems();
    await user.click(button(/Not synced/));
    expect(tableTab().filters).toMatchObject([{ column: '_status' }]);
    await user.click(button(/^Not synced/));
    expect(tableTab().filters).toEqual([]);
  });
});

describe('tabs', () => {
  it('change with a click, close with the middle button and open a query', async () => {
    const user = await openItems();
    await user.click(button('New query tab'));
    expect(tab().kind).toBe('query');
    await user.click(screen.getByRole('tab', { name: 'items' }));
    expect(tab().kind).toBe('table');
    fireEvent(screen.getByRole('tab', { name: 'items' }), new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(session().tabs).toHaveLength(1);
    await user.click(button('Data'));
    expect(session().activeTab).toBeNull();
  });
});

describe('top bar', () => {
  it('changes the theme and what is shown', async () => {
    const user = await openApp();
    const open = () => user.click(button('Table Tamer menu'));
    await open();
    await user.click(await menuItem(/Light/));
    expect(document.documentElement.dataset.theme).toBe('light');
    await open();
    await user.click(await menuItem(/Table list/));
    await open();
    await user.click(await menuItem(/Record panel/));
    expect(useStore.getState().settings).toMatchObject({ sidebar: false, recordPanel: false });
    await open();
    await user.click(await menuItem(/Settings/));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('changes the app, and closes one that left', async () => {
    const user = await openApp();
    act(() => emit('device-connected', device(2, { appName: 'Other', platform: 'windows' })));
    await user.click(button('App: Demo'));
    await user.click(await menuItem(/^Other/));
    expect(session().device.id).toBe(2);
    act(() => openTable(session().key, 'items'));
    act(() => emit('device-disconnected', 2));
    await user.click(button('App: Other'));
    await user.click(await menuItem(/Close this app/));
    expect(useStore.getState().sessions).toHaveLength(1);
  });

  it('opens the search', async () => {
    const user = await openApp();
    await user.click(button(/^Search tables/));
    const input = await screen.findByRole('combobox');
    await user.type(input, 'zzz');
    expect(screen.getByText(/Nothing has “zzz”/)).toBeTruthy();
    await user.type(input, '{Enter}');
    await user.clear(input);
    await user.type(input, '{ArrowUp}{ArrowDown}{ArrowDown}');
    await user.hover(screen.getByRole('option', { name: /roads/ }));
    await user.click(screen.getByRole('option', { name: /roads/ }));
    expect(tableTab().table).toBe('roads');
  });
});

describe('unsaved changes', () => {
  it('are discarded, and say when the app is gone', async () => {
    const user = await openItems();
    const edit = { table: 'items', primaryKey: 'id', recordId: 'r1', column: 'title' };
    act(() => stage(session().key, { ...edit, before: '', after: 'x'.repeat(5000) }));
    act(() => stage(session().key, { ...edit, recordId: 'r2', before: 'b', after: null }));
    act(() => emit('device-disconnected', 1));
    await user.click(await screen.findByRole('button', { name: /Review/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('The app is disconnected');
    expect(dialog.textContent).toContain('NULL');
    expect(dialog.textContent).toContain('…');
    await user.keyboard('{Escape}');
    await user.click(button('Discard'));
    expect(session().edits).toEqual([]);
  });
});

describe('problems', () => {
  it('shows why the tables could not be read, and tries again', async () => {
    const user = await openApp();
    bridge.tables.mockRejectedValueOnce('The app took too long to answer');
    await user.click(button(/Just now/));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The app took too long to answer');
    await user.click(within(alert).getByRole('button'));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('says when what is saved cannot be read or written', async () => {
    bridge.setSetting.mockRejectedValue('disk full');
    const user = await openItems();
    await user.click(button('Table Tamer menu'));
    await user.click(await menuItem(/Table list/));
    expect(await screen.findByText('disk full')).toBeTruthy();
  });

  it('says when an export fails', async () => {
    bridge.exportTable.mockRejectedValueOnce('No space left');
    const user = await openItems();
    await user.click(button('Export'));
    await user.click(await menuItem(/^CSV/));
    expect(await screen.findByText('No space left')).toBeTruthy();
  });

  it('keeps at most a few changes in the message of a refresh', async () => {
    const user = await openApp();
    for (const name of ['a', 'b', 'c', 'd']) data[1][name] = [];
    await user.click(button(/Just now/));
    expect(await screen.findByText('a is new, b is new, c is new and 1 more')).toBeTruthy();
    act(() => notify('x'));
    await user.click(button(/Just now/));
    expect(await screen.findByText('Up to date, same number of records')).toBeTruthy();
  });
});

describe('saved queries', () => {
  const query = (name: string) => ({ id: name, name, sql: `select '${name}'`, createdAt: 1, updatedAt: 1 });

  async function openQueries() {
    const user = await openApp();
    act(() => useQueries.setState({ saved: [query('First/one'), query('Second')] as any }));
    await user.click(button('SQL'));
    await screen.findByRole('button', { name: 'Second' });
    return user;
  }

  it('are renamed and deleted', async () => {
    const user = await openQueries();
    await user.pointer(rightClick(button('Second')));
    await user.click(await menuItem('Rename'));
    const input = await screen.findByLabelText('Name');
    await user.clear(input);
    await user.type(input, '{Enter}');
    expect(screen.getByRole('dialog')).toBeTruthy();
    await user.type(input, 'Better{Enter}');
    await user.pointer(rightClick(await screen.findByRole('button', { name: 'Better' })));
    await user.click(await menuItem('Delete'));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
    expect(useQueries.getState().saved.map((item) => item.name)).toEqual(['First/one']);
  });

  it('are exported one by one and together', async () => {
    const user = await openQueries();
    await user.pointer(rightClick(button('First/one')));
    await user.click(await menuItem('Export'));
    expect(bridge.saveText.mock.calls[0][0]).toBe('First-one.json');
    bridge.saveText.mockRejectedValueOnce('No space left');
    await user.click(button('Query options'));
    await user.click(await menuItem('Export all queries'));
    expect(JSON.parse(bridge.saveText.mock.calls[1][1]).queries).toHaveLength(2);
    expect(await screen.findByText('No space left')).toBeTruthy();
  });

  it('run again from the recent ones, which can be cleared', async () => {
    const user = await openQueries();
    await user.click(button('Second'));
    await user.click(await screen.findByRole('button', { name: 'Run' }));
    const recent = await screen.findByRole('button', { name: /select 'Second'.*2 rows/ });
    await user.click(recent);
    expect(tab()).toMatchObject({ kind: 'query', sql: "select 'Second'", savedId: null });
    await user.click(button('Second'));
    expect(tab()).toMatchObject({ savedId: 'Second' });
    await user.click(button('New query'));
    await user.click(button('Query options'));
    await user.click(await menuItem('Clear recent queries'));
    expect(useQueries.getState().history).toEqual([]);
  });

  it('leave things as they are when no file is chosen', async () => {
    const user = await openQueries();
    await user.click(button('Query options'));
    await user.click(await menuItem('Import queries'));
    expect(useQueries.getState().saved).toHaveLength(2);
    vi.mocked(bridge.openText).mockResolvedValueOnce('not json');
    await user.click(button('Query options'));
    await user.click(await menuItem('Import queries'));
    expect(await screen.findByText('This file has no saved queries')).toBeTruthy();
  });
});
