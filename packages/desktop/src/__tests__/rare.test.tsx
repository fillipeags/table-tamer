import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { beforeEach, describe, expect, it } from 'vitest';
import { newQuery, openQueries, runQuery, useQueries } from '../state/queries';
import { choose, openGraph, openTable, openUser, refresh, stage, useStore } from '../state/store';
import { bridge, data, emit } from './fakeBridge';
import { button, cell, menuItem, openApp, openItems, session, tab, tableTab } from './help';
import { fakeLayout } from './layout';

beforeEach(fakeLayout);

const saved = (more = {}) => ({ id: 'q', name: 'Long roads', sql: 'select 1', createdAt: 1, updatedAt: 1, ...more });

describe('a query', () => {
  it('is saved with the keyboard, only when there is something to save', async () => {
    const user = await openApp();
    const save = () => fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    save();
    act(() => newQuery(session().key, ''));
    await screen.findByRole('button', { name: 'Run' });
    save();
    expect(screen.queryByLabelText('Name')).toBeNull();
    act(() => newQuery(session().key, 'select 1'));
    await waitFor(() => expect(button('Save')).toHaveProperty('disabled', false));
    save();
    await user.type(await screen.findByLabelText('Name'), 'One{Enter}');
    expect(useQueries.getState().saved).toMatchObject([{ name: 'One', sql: 'select 1' }]);
  });

  const editor = () => EditorView.findFromDOM(screen.getByRole('textbox', { name: 'SQL' }) as HTMLElement)!;

  it('runs only what is selected', async () => {
    const user = await openApp();
    act(() => newQuery(session().key, 'select 1; select 2'));
    await screen.findByRole('button', { name: 'Run' });
    act(() => editor().dispatch({ selection: { anchor: 10, head: 18 } }));
    expect(screen.getByText('Only the selected text runs')).toBeTruthy();
    await user.click(button('Run options'));
    await user.click(await menuItem(/Run selection/));
    expect(bridge.runSql).toHaveBeenLastCalledWith(1, 'select 2');
  });

  it('shows the plan of the rows on screen even after the text changed', async () => {
    const user = await openApp();
    act(() => newQuery(session().key, 'select 1'));
    await user.click(await screen.findByRole('button', { name: 'Run' }));
    await screen.findByRole('tab', { name: /Plan/ });
    act(() => editor().dispatch({ changes: { from: 0, to: 8, insert: 'select 99' } }));
    await user.click(screen.getByRole('tab', { name: /Plan/ }));
    expect(bridge.runSql).toHaveBeenLastCalledWith(1, expect.stringMatching(/select 1$/));
  });

  it('does not run without text, or without the app', async () => {
    await openApp();
    act(() => newQuery(session().key, ' '));
    const run = await screen.findByRole('button', { name: 'Run' });
    expect(run).toHaveProperty('disabled', true);
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'SQL' }), { key: 'Enter', ctrlKey: true });
    await act(() => runQuery(session().key, tab().id, '  ', false));
    expect(bridge.runSql).not.toHaveBeenCalled();
  });

  it('says 1 row, and keeps the failure of a plan out of the recent ones', async () => {
    bridge.runSql.mockResolvedValueOnce({ columns: ['a'], rows: [{ a: 'x' }], rowCount: 1, executionTimeMs: 2 });
    const user = await openApp();
    act(() => newQuery(session().key, 'select 1'));
    await user.click(await screen.findByRole('button', { name: 'Run' }));
    expect(await screen.findAllByText('1 row in 2 ms')).toHaveLength(2);
    bridge.runSql.mockRejectedValueOnce('no plan');
    await user.click(screen.getByRole('tab', { name: /Plan/ }));
    expect((await screen.findByRole('alert')).textContent).toContain('no plan');
    expect(useQueries.getState().history).toHaveLength(1);
  });

  it('is found in the search, and goes back to its own tab', async () => {
    const user = await openApp();
    act(() => useQueries.setState({ saved: [saved()] as any }));
    const open = async () => {
      await user.click(button(/^Search tables/));
      await user.click(await screen.findByRole('option', { name: /Long roads/ }));
    };
    await open();
    act(() => openTable(session().key, 'items'));
    await open();
    expect(tab()).toMatchObject({ savedId: 'q' });
    expect(session().tabs).toHaveLength(2);
    act(() => openTable(session().key, 'items'));
    act(() => openQueries(session().key));
    expect(tab().kind).toBe('query');
    await user.click(button(/^Search tables/));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('option')).toBeNull();
  });

  it('stays when its delete is cancelled, and says when it cannot be saved', async () => {
    const user = await openApp();
    act(() => useQueries.setState({ saved: [saved()] as any }));
    await user.click(button('SQL'));
    await user.pointer({ keys: '[MouseRight]', target: await screen.findByRole('button', { name: 'Long roads' }) });
    await user.click(await menuItem('Delete'));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(useQueries.getState().saved).toHaveLength(1);
    bridge.setSetting.mockRejectedValueOnce('disk full');
    await user.pointer({ keys: '[MouseRight]', target: button('Long roads') });
    await user.click(await menuItem('Rename'));
    await user.type(await screen.findByLabelText('Name'), '2{Enter}');
    expect(await screen.findByText('disk full')).toBeTruthy();
  });

  it('comes from a list without ids and dates', async () => {
    bridge.openText.mockResolvedValueOnce(JSON.stringify([{ name: 'Old', sql: 'select 1' }, { name: 'broken' }]));
    const user = await openApp();
    await user.click(button('SQL'));
    await user.click(await screen.findByRole('button', { name: 'Query options' }));
    await user.click(await menuItem('Import queries'));
    await screen.findByRole('button', { name: 'Old' });
    expect(useQueries.getState().saved).toMatchObject([{ name: 'Old', id: expect.any(String), createdAt: expect.any(Number) }]);
    bridge.openText.mockRejectedValueOnce('cannot read the file');
    await user.click(button('Query options'));
    await user.click(await menuItem('Import queries'));
    expect(await screen.findByText('cannot read the file')).toBeTruthy();
  });
});

describe('a filter', () => {
  it('waits for a value, but takes an empty text and NULL', async () => {
    const user = await openItems();
    await user.click(button('Filter'));
    await user.click(await screen.findByRole('button', { name: /Add condition/ }));
    await user.selectOptions(screen.getAllByLabelText('Column')[0], 'km');
    await user.selectOptions(screen.getAllByLabelText('Column')[1], 'title');
    await user.selectOptions(screen.getAllByLabelText('Condition')[1], 'equals');
    await user.click(screen.getAllByLabelText('Value')[1]);
    await user.keyboard('{Enter}{Escape}');
    await waitFor(() => expect(tableTab().filters).toMatchObject([{ column: 'title', op: 'equals' }]));
    expect(button('Remove filter on title').parentElement!.textContent).toMatch(/""|NULL/);
  });

  it('chooses who is signed in', async () => {
    data[1].users = [{ id: 'u1', title: 'Ana' }, { id: 'u2', title: 'Bruno' }];
    const user = await openApp();
    act(() => openUser(session().key));
    await cell('Bruno');
    await user.click(button('Filter'));
    await user.selectOptions(await screen.findByLabelText('Column'), 'title');
    await user.selectOptions(screen.getByLabelText('Condition'), 'equals');
    await user.type(screen.getByLabelText('Value'), 'Ana{Enter}');
    await waitFor(() => expect(screen.queryByRole('gridcell', { name: 'Bruno' })).toBeNull());
    expect(screen.getByRole('gridcell', { name: 'Ana' })).toBeTruthy();
  });
});

describe('a table', () => {
  it('without the records to tell apart is only shown', async () => {
    bridge.schema.mockResolvedValue({
      tableName: 'items', primaryKey: null, columns: [{ name: 'value', type: 'string', isOptional: true, isIndexed: false }],
    });
    bridge.page.mockResolvedValue({ columns: ['value'], rows: [{ value: 'only' }], total: 1 });
    const user = await openItems();
    await user.click(await cell('only'));
    await user.keyboard(' {Delete}{Enter}');
    expect(tableTab().picked).toEqual({});
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(screen.getByRole('complementary', { name: 'Record' })).getByRole('heading', { name: 'Record' })).toBeTruthy();
  });

  it('opens the panel for a text with lines, and keeps the last column', async () => {
    data[1].items[0].title = 'one\ntwo';
    const user = await openItems();
    act(() => fireEvent.keyDown(window, { key: 'i', ctrlKey: true }));
    await user.dblClick(await cell(/one/));
    expect(await screen.findByLabelText('Edit title', { selector: 'textarea' })).toBeTruthy();
    act(() => openTable(session().key, 'items', { hidden: ['id', '_status', 'km', 'road_id'] }));
    await user.click(button(/Columns/));
    expect(await screen.findByRole('checkbox', { name: 'title' })).toHaveProperty('disabled', true);
  });

  it('says nothing when the export is given up, and 1 record in the singular', async () => {
    const user = await openItems();
    const exported = async (count: number | null) => {
      bridge.exportTable.mockResolvedValueOnce(count);
      await user.click(button('Export'));
      await user.click(await menuItem(/^CSV/));
    };
    await exported(null);
    expect(screen.queryByText(/exported/)).toBeNull();
    await exported(1);
    expect(await screen.findByText('1 record exported')).toBeTruthy();
  });

  it('reads the failed records again', async () => {
    bridge.page.mockRejectedValue('no answer');
    const user = await openApp();
    await user.click(button(/^items/));
    const alert = await screen.findByRole('alert');
    bridge.page.mockReset();
    await user.click(within(alert).getByRole('button'));
    expect(await cell('Item 0')).toBeTruthy();
  });
});

describe('an app that looks the same', () => {
  it('has its unsaved change counted', async () => {
    await openItems();
    act(() => stage(session().key, { table: 'items', primaryKey: 'id', recordId: 'r1', column: 'title', before: 'Item 1', after: 'x' }));
    const { device } = session();
    act(() => emit('device-disconnected', 1));
    await act(async () => emit('device-connected', { ...device, id: 2 }));
    await waitFor(() => expect(useStore.getState().sessions).toHaveLength(2));
    act(() => choose(useStore.getState().sessions[1].key));
    expect(await screen.findByText(/with 1 unsaved change$/)).toBeTruthy();
  });

  it('that lost its record of the graph keeps the graph', async () => {
    await openApp();
    act(() => openGraph(session().key, 'items'));
    act(() => openGraph(session().key, 'roads'));
    act(() => openGraph(session().key));
    expect(tab()).toMatchObject({ kind: 'graph', table: 'roads' });
    delete data[1].roads;
    await act(() => refresh(session().key));
    expect(await screen.findByRole('tab', { name: 'Related tables' })).toHaveProperty('disabled', true);
  });
});
