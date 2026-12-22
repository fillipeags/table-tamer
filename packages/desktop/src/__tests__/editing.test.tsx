import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App';
import { parse, type GridColumn } from '../lib/values';
import { refresh, stage, useStore } from '../state/store';
import { bridge, data, device } from './fakeBridge';
import { fakeLayout } from './layout';

beforeEach(fakeLayout);

const cell = (text: string | RegExp) => screen.findByRole('gridcell', { name: text });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const session = () => useStore.getState().sessions[0];
const edits = () => session().edits.map(({ recordId, before, after }) => ({ recordId, before, after }));
const panelInput = () => screen.queryByLabelText<HTMLTextAreaElement>('Edit title', { selector: 'textarea' });
const reload = () => act(() => refresh(session().key));

async function openItems() {
  const user = userEvent.setup();
  bridge.devices.mockResolvedValueOnce([device(1)]);
  render(<App />);
  await user.click(await screen.findByRole('button', { name: /^items/ }));
  await screen.findAllByRole('gridcell');
  return user;
}

describe('the record being edited', () => {
  it('stays the same when the rows move', async () => {
    const user = await openItems();
    await user.dblClick(await cell('Item 5'));
    await user.keyboard('typed');
    data[1].items.splice(0, 1);
    await reload();
    await waitFor(() => expect(screen.queryByRole('gridcell', { name: 'Item 0' })).toBeNull());
    await user.keyboard(' more{Enter}');
    expect(edits()).toEqual([{ recordId: 'r5', before: 'Item 5', after: 'typed more' }]);
  });

  it('gets what was typed even when it leaves the list', async () => {
    const user = await openItems();
    await user.dblClick(await cell('Item 5'));
    await user.keyboard('typed');
    data[1].items.splice(5, 1);
    await reload();
    await waitFor(() => expect(edits()).toEqual([{ recordId: 'r5', before: 'Item 5', after: 'typed' }]));
  });

  it('is the one of the row number that was clicked', async () => {
    const user = await openItems();
    await user.click(await cell('Item 2'));
    const row = (await cell('Item 6')).closest('[role=row]')!;
    await user.pointer({ keys: '[MouseRight]', target: row.querySelector('.row-number')! });
    await user.click(await screen.findByRole('menuitem', { name: /Set to NULL/ }));
    expect(edits()).toEqual([{ recordId: 'r6', before: 'Item 6', after: null }]);
  });
});

describe('typed text', () => {
  it('is kept when another cell is clicked', async () => {
    const user = await openItems();
    await user.dblClick(await cell('Item 2'));
    await user.keyboard('typed');
    await user.click(await cell('Item 4'));
    expect(edits()).toMatchObject([{ recordId: 'r2', after: 'typed' }]);
  });

  it('is kept when the focus leaves, which stays where it was put', async () => {
    const user = await openItems();
    await user.dblClick(await cell('Item 2'));
    await user.keyboard('typed');
    await user.click(screen.getByLabelText('Filter tables'));
    expect(edits()).toMatchObject([{ recordId: 'r2', after: 'typed' }]);
    expect(document.activeElement).toBe(screen.getByLabelText('Filter tables'));
  });

  it('is kept in the panel when another record is clicked', async () => {
    const user = await openItems();
    await user.click(await cell('Item 5'));
    await user.click(button('Edit title'));
    await user.type(panelInput()!, '!');
    await user.click(await cell('Item 7'));
    expect(edits()).toMatchObject([{ recordId: 'r5', after: 'Item 5!' }]);
  });

  it('is not saved by a cancel', async () => {
    const user = await openItems();
    await user.click(await cell('Item 5'));
    await user.click(button('Edit title'));
    await user.type(panelInput()!, '!');
    await user.click(button('Cancel'));
    await user.dblClick(await cell('Item 2'));
    await user.keyboard('typed{Escape}');
    expect(edits()).toEqual([]);
  });

  it('stays in the panel after a refresh with the record out of the screen', async () => {
    const user = await openItems();
    await user.click(await cell('Item 5'));
    await user.click(button('Edit title'));
    await user.type(panelInput()!, ' long text');
    const grid = screen.getByRole('grid');
    Object.defineProperty(grid, 'scrollTop', { value: 26 * 200, configurable: true });
    fireEvent.scroll(grid);
    await screen.findByText('Item 205');
    await reload();
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(panelInput()?.value).toBe('Item 5 long text');
  });

  it('keeps NULL when nothing was typed in the panel', async () => {
    data[1].items[0].title = null;
    const user = await openItems();
    await user.click(await cell('NULL'));
    await user.click(button('Edit title'));
    await user.click(button('Done'));
    expect(edits()).toEqual([]);
  });

  it('keeps the kind of line break', async () => {
    data[1].items[0].title = 'one\r\ntwo';
    const user = await openItems();
    await user.dblClick(await cell(/one/));
    await user.type(panelInput()!, '!');
    await user.click(button('Done'));
    expect(edits()).toMatchObject([{ after: 'one\r\ntwo!' }]);
  });

  it('with line breaks that is not applied yet also opens in the panel', async () => {
    const user = await openItems();
    act(() => stage(session().key, { table: 'items', primaryKey: 'id', recordId: 'r0', column: 'title', before: 'Item 0', after: 'one\ntwo' }));
    await user.dblClick(await cell(/one/));
    expect(panelInput()?.value).toBe('one\ntwo');
  });

  it('is not taken while a keyboard composes a character', async () => {
    const user = await openItems();
    await user.dblClick(await cell('Item 2'));
    await user.keyboard('typed');
    fireEvent.keyDown(document.activeElement!, { key: 'Enter', keyCode: 229 });
    expect(edits()).toEqual([]);
  });
});

describe('what cannot be edited', () => {
  it('leaves binary data alone, because only its size is known', async () => {
    data[1].items[0].title = '[BLOB: 2048 bytes]';
    const user = await openItems();
    await user.dblClick(await cell('[BLOB: 2048 bytes]'));
    expect(screen.queryByLabelText('Edit title')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit title' })).toBeNull();
  });

  it.each(['9007199254740993', '0x10', '1e999'])('refuses the number %s', (text) => {
    const column: GridColumn = { name: 'n', kind: 'number', type: 'number', optional: true, editable: true, target: null };
    expect(parse(text, column).ok).toBe(false);
    expect(parse('-1.5e3', column)).toEqual({ ok: true, value: -1500 });
  });
});

describe('review and delete', () => {
  it('does not open the review again by itself', async () => {
    const user = await openItems();
    await user.dblClick(await cell('Item 0'));
    await user.keyboard('x{Enter}');
    await user.click(button('Review and apply'));
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await user.dblClick(await cell('Item 1'));
    await user.keyboard('y{Enter}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('deletes the picked records with the keyboard', async () => {
    const user = await openItems();
    await user.click(await cell('Item 1'));
    await user.click(screen.getByLabelText('Pick record r3'));
    await user.click(screen.getByLabelText('Pick record r4'));
    await user.keyboard('{Backspace}');
    await user.click(await screen.findByRole('button', { name: /^Delete/ }));
    await waitFor(() => expect(bridge.deleteRecords).toHaveBeenCalledWith(1, expect.objectContaining({ recordIds: ['r3', 'r4'] })));
  });

  it('forgets the picked records when the filter changes', async () => {
    const user = await openItems();
    await user.click(screen.getByLabelText('Pick record r3'));
    await user.click(button(/^Not synced/));
    expect(session().tabs[0]).toMatchObject({ picked: {}, cursor: null });
  });
});
