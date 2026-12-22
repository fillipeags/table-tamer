import { act, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { stage } from '../state/store';
import { bridge, data, emit, settings } from './fakeBridge';
import { button, openApp, session } from './help';
import { fakeLayout } from './layout';

beforeEach(fakeLayout);

describe('updates', () => {
  it('downloads the new version when the app opens, and installs it when asked', async () => {
    bridge.checkUpdate.mockResolvedValue({ version: '0.8.0' });
    const user = await openApp();
    await user.click(await screen.findByRole('button', { name: 'Update to 0.8.0' }));
    expect(bridge.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(bridge.installUpdate).toHaveBeenCalledTimes(1);
  });

  it('says nothing when the search on opening fails', async () => {
    bridge.checkUpdate.mockRejectedValue('no internet');
    await openApp();
    expect(screen.queryByText('no internet')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Update to/ })).toBeNull();
  });

  it('asks before it throws unsaved changes away', async () => {
    bridge.checkUpdate.mockResolvedValue({ version: '0.8.0' });
    const user = await openApp();
    act(() => stage(session().key, { table: 'items', primaryKey: 'id', recordId: 'r1', column: 'title', before: 'Item 1', after: 'x' }));
    await user.click(await screen.findByRole('button', { name: 'Update to 0.8.0' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/1 unsaved change/)).toBeTruthy();
    await user.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(bridge.installUpdate).not.toHaveBeenCalled();
    await user.click(button('Update to 0.8.0'));
    await user.click(await screen.findByRole('button', { name: 'Discard and update' }));
    expect(bridge.installUpdate).toHaveBeenCalledTimes(1);
  });

  it('is searched for by hand, with the progress', async () => {
    const user = await openApp();
    await user.click(button('Settings'));
    await user.click(await screen.findByRole('tab', { name: 'About' }));
    await user.click(button('Check for updates'));
    expect(await screen.findByText('This is the newest version.')).toBeTruthy();

    let finish!: () => void;
    bridge.checkUpdate.mockResolvedValue({ version: '0.8.0' });
    bridge.downloadUpdate.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(); }));
    await user.click(button('Check for updates'));
    await screen.findByText('Downloading 0.8.0…');
    act(() => emit('update-progress', 42));
    expect(screen.getByText('Downloading 0.8.0, 42%…')).toBeTruthy();
    await act(async () => finish());
    expect(screen.getAllByRole('button', { name: 'Update to 0.8.0' })).toHaveLength(1);

    bridge.installUpdate.mockRejectedValueOnce('No permission');
    await user.click(button('Update to 0.8.0'));
    expect((await screen.findAllByText('No permission')).length).toBeGreaterThan(0);
  });

  it('says why the search by hand failed', async () => {
    const user = await openApp();
    await user.click(button('Settings'));
    await user.click(await screen.findByRole('tab', { name: 'About' }));
    bridge.checkUpdate.mockRejectedValueOnce('no internet');
    await user.click(button('Check for updates'));
    expect(await screen.findByText('no internet')).toBeTruthy();
  });
});

describe('the user that came from the previous version', () => {
  it('counts for any app that has the table', async () => {
    settings.user = { '': { table: 'users', recordId: 'u1' } };
    data[1].users = [{ id: 'u1', title: 'Ana' }];
    const user = await openApp();
    await user.click(button('User info'));
    expect(await screen.findByRole('heading', { name: 'Ana' })).toBeTruthy();
  });

  it('is not used where the table does not exist', async () => {
    settings.user = { '': { table: 'people', recordId: 'u1' } };
    const user = await openApp();
    await user.click(button('User info'));
    expect(await screen.findByText('Who is signed in?')).toBeTruthy();
  });
});
