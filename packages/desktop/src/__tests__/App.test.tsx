import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App';
import { useStore } from '../state/store';
import { bridge, data, device, emit, files, simulator } from './fakeBridge';
import { fakeLayout } from './layout';

beforeEach(fakeLayout);

const cell = (text: string) => screen.findByRole('gridcell', { name: text });
const button = (name: string | RegExp) => screen.getByRole('button', { name });

async function openItems(handshake = {}) {
  const user = userEvent.setup();
  bridge.devices.mockResolvedValueOnce([device(1, handshake)]);
  render(<App />);
  await user.click(await screen.findByRole('button', { name: /^items/ }));
  await cell('Item 0');
  return user;
}

async function edit(user: ReturnType<typeof userEvent.setup>, from: string, to: string) {
  await user.dblClick(await cell(from));
  await user.keyboard(`${to}{Enter}`);
}

describe('without an app', () => {
  it('explains itself in a browser, where nothing would work', () => {
    bridge.isAvailable.mockReturnValueOnce(false);
    render(<App />);
    expect(screen.getByRole('heading').textContent).toContain('only works inside');
    expect(bridge.serverStatus).not.toHaveBeenCalled();
  });

  it('says when the start fails', async () => {
    bridge.serverStatus.mockRejectedValueOnce('No answer');
    render(<App />);
    expect(await screen.findByText('No answer')).toBeTruthy();
  });

  it('shows how to connect', async () => {
    render(<App />);
    expect(await screen.findByText('Listening on port 8765')).toBeTruthy();
    expect(screen.getByText(/connectInspector/)).toBeTruthy();
  });

  it('shows why the port cannot be used, and tries again', async () => {
    bridge.serverStatus.mockResolvedValueOnce({ port: 0, error: 'Port 8765 is already in use by another program', warnings: [], importError: null });
    render(<App />);
    expect((await screen.findByRole('alert')).textContent).toContain('already in use');
    await userEvent.click(button('Try again'));
    expect(await screen.findByText('Waiting for an app')).toBeTruthy();
  });
});

describe('records', () => {
  it('opens a table and draws only the rows on screen', async () => {
    await openItems();
    expect(screen.getByRole('grid').getAttribute('aria-rowcount')).toBe('250');
    expect(screen.getAllByRole('row').length).toBeLessThan(60);
    expect(screen.getByText(/^250 records/)).toBeTruthy();
    expect(button(/^Not synced/).textContent).toContain('125');
  });

  it('sorts by a column in three clicks', async () => {
    const user = await openItems();
    const header = button('km');
    for (const sort of [{ column: 'km', direction: 'ASC' }, { column: 'km', direction: 'DESC' }, null]) {
      await user.click(header);
      await waitFor(() => expect(bridge.page.mock.calls.filter(([, query]) => query.limit > 1).at(-1)![1].sort).toEqual(sort));
    }
  });

  it('filters, and says when nothing matches', async () => {
    const user = await openItems();
    await user.click(button('Filter'));
    await user.type(screen.getByLabelText('Value'), 'Item 24');
    expect(await screen.findByText(/^11 matching records/)).toBeTruthy();
    await user.type(screen.getByLabelText('Value'), 'xyz');
    expect(await screen.findByText('No record matches the filter')).toBeTruthy();
    await user.keyboard('{Escape}');
    await user.click(button('Clear filter'));
    expect(await cell('Item 0')).toBeTruthy();
  });

  it('applies the filter when the panel closes right after typing', async () => {
    const user = await openItems();
    await user.click(button('Filter'));
    await user.type(screen.getByLabelText('Value'), 'Item 24');
    await user.keyboard('{Escape}');
    expect(await screen.findByText(/^11 matching records/)).toBeTruthy();
  });

  it('opens the record that a link points to', async () => {
    const user = await openItems();
    await user.pointer({ keys: '[MouseRight]', target: (await screen.findAllByRole('gridcell', { name: 'road1' }))[0] });
    await user.click(await screen.findByRole('menuitem', { name: 'Open in roads' }));
    expect(await cell('Main road')).toBeTruthy();
    expect(screen.getAllByRole('tab', { name: 'roads' })).toHaveLength(1);
  });

  it('shows the problem of a table that cannot be read', async () => {
    const user = await openItems();
    bridge.page.mockRejectedValue('disk I/O error');
    await user.click(await screen.findByRole('button', { name: /^roads/ }));
    expect((await screen.findByRole('alert')).textContent).toContain('disk I/O error');
    bridge.page.mockReset();
  });

  it('shows columns even when the table is empty', async () => {
    data[1].items = [];
    bridge.devices.mockResolvedValueOnce([device(1)]);
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: /^items/ }));
    expect(await screen.findByText('This table is empty')).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: 'Structure' }));
    expect(within(screen.getByRole('table')).getByText('km')).toBeTruthy();
  });
});

describe('editing', () => {
  it('writes only after the review, without marking the record by default', async () => {
    const user = await openItems();
    await edit(user, 'Item 0', 'New title');
    expect(await cell('New title')).toBeTruthy();
    expect(bridge.updateRecord).not.toHaveBeenCalled();

    await user.click(button('Review and apply'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Item 0')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(bridge.updateRecord).toHaveBeenCalledWith(1, {
      table: 'items', recordId: 'r0', column: 'title', value: 'New title', markPending: false,
    });
    expect(screen.queryByText(/unsaved change/)).toBeNull();
  });

  it('marks the record as not synced when asked', async () => {
    const user = await openItems();
    await edit(user, 'Item 0', 'New title');
    await user.click(button('Review and apply'));
    await user.click(await screen.findByRole('switch'));
    await user.click(button('Apply'));
    await waitFor(() => expect(bridge.updateRecord.mock.calls[0]?.[1].markPending).toBe(true));
  });

  it('explains why an old client cannot mark records', async () => {
    const user = await openItems({ capabilities: [] });
    await edit(user, 'Item 0', 'New title');
    await user.click(button('Review and apply'));
    expect((await screen.findByRole('switch')).hasAttribute('disabled')).toBe(true);
    expect(screen.getByText(/0\.7 or newer/)).toBeTruthy();
  });

  it('keeps the review open with the error', async () => {
    const user = await openItems();
    await edit(user, 'Item 0', 'New title');
    bridge.updateRecord.mockRejectedValueOnce('Record is locked');
    await user.click(button('Review and apply'));
    await user.click(await screen.findByRole('button', { name: 'Apply' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Record is locked');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('does not accept text in a number', async () => {
    const user = await openItems();
    const numbers = await screen.findAllByRole('gridcell', { name: '7' });
    await user.dblClick(numbers[0]);
    await user.keyboard('abc{Enter}');
    expect(screen.getByLabelText('Edit km', { selector: 'input' }).getAttribute('aria-invalid')).toBe('true');
    await user.keyboard('{Escape}');
    expect(screen.queryByText(/unsaved change/)).toBeNull();
  });

  it('does not turn NULL into empty text by just looking at it', async () => {
    data[1].items[0].title = null;
    const user = userEvent.setup();
    bridge.devices.mockResolvedValueOnce([device(1)]);
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /^items/ }));
    await user.dblClick(await cell('NULL'));
    await user.keyboard('{Enter}');
    expect(screen.queryByText(/unsaved change/)).toBeNull();
  });

  it('edits text with line breaks in the panel, not in one line', async () => {
    data[1].items[0].title = 'one\ntwo';
    const user = userEvent.setup();
    bridge.devices.mockResolvedValueOnce([device(1)]);
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /^items/ }));
    await user.dblClick(await cell('one ↵ two'));
    const input = await screen.findByLabelText<HTMLTextAreaElement>('Edit title', { selector: 'textarea' });
    expect(input.value).toBe('one\ntwo');
  });

  it('does not edit ids or a read-only app', async () => {
    const user = await openItems();
    await user.dblClick(await cell('r0'));
    expect(screen.queryByLabelText('Edit id')).toBeNull();
    act(() => {
      useStore.setState(({ sessions }) => ({
        sessions: sessions.map((session) => ({ ...session, device: device(1, { readOnly: true }) })),
      }));
    });
    await user.dblClick(await cell('Item 0'));
    expect(screen.queryByLabelText('Edit title')).toBeNull();
    expect(screen.getByText('Read only')).toBeTruthy();
  });

  it('deletes only after a confirmation', async () => {
    const user = await openItems();
    await user.click(await cell('Item 0'));
    screen.getByRole('grid').focus();
    await user.keyboard('{Backspace}');
    const dialog = await screen.findByRole('dialog');
    expect(bridge.deleteRecords).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText(/^249 records/)).toBeTruthy();
    expect(bridge.deleteRecords).toHaveBeenCalledWith(1, { table: 'items', recordIds: ['r0'], markPending: false });
  });
});

it('lets the person say that it is the same device', async () => {
  const user = await openItems();
  await edit(user, 'Item 0', 'New title');
  act(() => emit('device-disconnected', 1));
  data[5] = data[1];
  act(() => emit('device-connected', device(5)));
  await user.click(await screen.findByRole('button', { name: 'It is the same device' }));
  expect(useStore.getState().sessions).toMatchObject([{ online: true, device: { id: 5 }, edits: [{ after: 'New title' }] }]);
});

it('offers the earlier work on the new device too', async () => {
  const user = await openItems();
  await edit(user, 'Item 0', 'New title');
  act(() => emit('device-disconnected', 1));
  data[5] = data[1];
  act(() => emit('device-connected', device(5)));
  await screen.findByRole('button', { name: 'It is the same device' });
  act(() => useStore.setState({ active: useStore.getState().sessions[1].key }));
  await user.click(await screen.findByRole('button', { name: 'Continue with 1 unsaved change' }));
  expect(useStore.getState().sessions).toHaveLength(1);
});

it('keeps tabs and changes while the app reloads', async () => {
  Object.assign(files, { 1: simulator('a'), 5: simulator('a') });
  const user = await openItems();
  await edit(user, 'Item 0', 'New title');
  act(() => emit('device-disconnected', 1));
  expect(await screen.findByText(/disconnected\. Your tabs/)).toBeTruthy();
  expect(await cell('New title')).toBeTruthy();

  data[5] = data[1];
  act(() => emit('device-connected', device(5)));
  await waitFor(() => expect(screen.queryByText(/disconnected\. Your tabs/)).toBeNull());
  expect(await cell('New title')).toBeTruthy();
  expect(screen.getByText('1 unsaved change')).toBeTruthy();
});

it('moves with the keyboard and shows the record', async () => {
  const user = await openItems();
  await user.click(await cell('Item 0'));
  screen.getByRole('grid').focus();
  await user.keyboard('{ArrowDown}{ArrowDown}');
  expect(within(screen.getByLabelText('Record')).getByRole('heading').textContent).toBe('Item 2');
});

it('saves the theme', async () => {
  const user = await openItems();
  await user.click(button('Table Tamer menu'));
  await user.click(await screen.findByRole('menuitem', { name: 'Light' }));
  expect(document.documentElement.dataset.theme).toBe('light');
  expect(bridge.setSetting).toHaveBeenLastCalledWith('settings', expect.objectContaining({ theme: 'light' }));
});
