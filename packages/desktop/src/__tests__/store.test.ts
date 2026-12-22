import { describe, expect, it } from 'vitest';
import {
  apply, connected, disconnected, openTable, patchTab, refresh, remove, resume, saveSettings, stage, start, useStore, type Edit,
  type TableTab,
} from '../state/store';
import { bridge, data, device, emit, files, simulator } from './fakeBridge';

const sessions = () => useStore.getState().sessions;
const edit = (recordId: string, after: unknown, before: unknown = `Item ${recordId.slice(1)}`): Edit => ({
  table: 'items', primaryKey: 'id', recordId, column: 'title', before, after,
});

/** Connects a device with a table open, and returns the key of its session. */
function open(id: number, handshake = {}) {
  connected(device(id, handshake));
  const { key } = sessions().find((session) => session.device.id === id)!;
  openTable(key, 'items');
  return key;
}

/** Lets the question about the database file be answered. */
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe('devices', () => {
  it('keeps the work of an app that reloads', async () => {
    Object.assign(files, { 1: simulator('a'), 7: simulator('a') });
    const key = open(1);
    stage(key, edit('r1', 'New'));
    await settle();
    disconnected(1);
    expect(sessions()[0].online).toBe(false);

    data[7] = data[1];
    connected(device(7));
    await settle();
    expect(sessions()).toHaveLength(1);
    expect(sessions()[0]).toMatchObject({ key, online: true, device: { id: 7 } });
    expect(sessions()[0].edits).toHaveLength(1);

    expect(await apply(key, false)).toBe(true);
    expect(bridge.updateRecord.mock.calls[0][0]).toBe(7);
  });

  it('gives each simulator its own work back, in any order', async () => {
    Object.assign(files, { 1: simulator('a'), 2: simulator('b'), 7: simulator('b'), 8: simulator('a') });
    const first = open(1);
    const second = open(2);
    stage(first, edit('r1', 'A'));
    stage(second, edit('r1', 'B'));
    await settle();
    disconnected(1);
    disconnected(2);
    connected(device(7));
    connected(device(8));
    await settle();
    expect(sessions().map(({ key, device: { id }, online }) => [key, id, online])).toEqual([[first, 8, true], [second, 7, true]]);
  });

  it('never gives the changes of one simulator to another', async () => {
    Object.assign(files, { 1: simulator('a'), 7: simulator('b') });
    const key = open(1);
    stage(key, edit('r1', 'A'));
    await settle();
    disconnected(1);
    connected(device(7));
    await settle();
    expect(sessions()).toMatchObject([{ key, online: false }, { online: true, edits: [], maybe: [] }]);
  });

  it('asks before changes go to a device that cannot be recognized', async () => {
    const key = open(1);
    stage(key, edit('r1', 'A'));
    await settle();
    disconnected(1);
    connected(device(7));
    await settle();
    expect(sessions()).toHaveLength(2);
    const fresh = sessions()[1];
    expect(fresh.maybe).toEqual([key]);
    resume(key, fresh.key);
    expect(sessions()).toMatchObject([{ key, online: true, device: { id: 7 }, edits: [{ after: 'A' }] }]);
    expect(useStore.getState().active).toBe(key);
  });

  it('keeps the tabs without asking when there is nothing to write, but not the picked records', async () => {
    const key = open(1);
    patchTab<TableTab>(key, sessions()[0].tabs[0].id, { picked: { r1: {} }, cursor: { row: 1, column: 'title' } });
    disconnected(1);
    connected(device(7));
    await settle();
    expect(sessions()).toMatchObject([{ key, online: true, device: { id: 7 }, tabs: [{ picked: {}, cursor: null }] }]);
  });

  it('recognizes an app whose new connection comes before the old one ends', async () => {
    Object.assign(files, { 1: simulator('a'), 7: simulator('a') });
    const key = open(1);
    stage(key, edit('r1', 'A'));
    await settle();
    connected(device(7));
    await settle();
    disconnected(1);
    expect(sessions()).toMatchObject([{ key, online: true, device: { id: 7 } }]);
  });

  it.each([{ dbName: 'other' }, { platform: 'android' }, { appName: 'Other' }])('tells %o apart', async (handshake) => {
    open(1);
    disconnected(1);
    connected(device(7, handshake));
    await settle();
    expect(sessions()).toHaveLength(2);
  });

  it('does not add an app that left while the list was on its way', async () => {
    let answer!: (devices: ReturnType<typeof device>[]) => void;
    bridge.devices.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const stop = start();
    emit('device-disconnected', 1);
    answer([device(1)]);
    await settle();
    expect(sessions()).toEqual([]);
    stop();
  });

  it('forgets an app that left without any work', () => {
    connected(device(1));
    disconnected(1);
    expect(useStore.getState()).toMatchObject({ sessions: [], active: null });
  });

  it('does not list the same device twice when it connects during the start', async () => {
    bridge.devices.mockResolvedValueOnce([device(1)]);
    const stop = start();
    connected(device(1));
    await Promise.resolve();
    expect(sessions()).toHaveLength(1);
    stop();
  });
});

describe('edits', () => {
  it('does not write twice what was written without an answer', async () => {
    const key = open(1);
    stage(key, edit('r1', 'New'));
    bridge.updateRecord.mockImplementationOnce(async () => {
      data[1].items[1].title = 'New';
      throw 'The app disconnected before answering';
    });
    expect(await apply(key, false)).toBe(false);
    expect(await apply(key, false)).toBe(true);
    expect(bridge.updateRecord).toHaveBeenCalledTimes(1);
  });

  it('takes a new value typed over the one that the app changed', async () => {
    const key = open(1);
    stage(key, edit('r1', 'Mine'));
    data[1].items[1].title = 'Theirs';
    await apply(key, false);
    stage(key, edit('r1', 'Mine again', 'Theirs'));
    expect(await apply(key, false)).toBe(true);
    expect(data[1].items[1].title).toBe('Mine again');
  });

  it('drops an edit that goes back to the original value', () => {
    const key = open(1);
    stage(key, edit('r1', 'New'));
    stage(key, edit('r1', 'Newer', 'New'));
    expect(sessions()[0].edits).toMatchObject([{ before: 'Item 1', after: 'Newer' }]);
    stage(key, edit('r1', 'Item 1', 'Newer'));
    expect(sessions()[0].edits).toEqual([]);
  });

  it('remembers that the original value was NULL', () => {
    const key = open(1);
    stage(key, edit('r1', 'New', null));
    stage(key, edit('r1', 'Newer', 'New'));
    expect(sessions()[0].edits[0].before).toBeNull();
  });

  it('stops at the first problem and keeps the rest', async () => {
    const key = open(1);
    stage(key, edit('r1', 'A'));
    stage(key, edit('r2', 'B'));
    stage(key, edit('r3', 'C'));
    bridge.updateRecord.mockResolvedValueOnce(undefined).mockRejectedValueOnce('Disk is full');
    expect(await apply(key, true)).toBe(false);
    const { edits } = sessions()[0];
    expect(edits.map((item) => [item.recordId, item.error])).toEqual([['r2', 'Disk is full'], ['r3', undefined]]);
    expect(bridge.updateRecord.mock.calls[0][1].markPending).toBe(true);
  });

  it('does not overwrite what the app changed in the meantime', async () => {
    const key = open(1);
    stage(key, edit('r1', 'Mine'));
    data[1].items[1].title = 'Theirs';
    expect(await apply(key, false)).toBe(false);
    expect(data[1].items[1].title).toBe('Theirs');
    expect(sessions()[0].edits[0].error).toContain('"Theirs"');

    stage(key, edit('gone', 'Mine', 'x'));
    data[1].items[1].title = 'Item 1';
    expect(await apply(key, false)).toBe(false);
    expect(sessions()[0].edits).toMatchObject([{ recordId: 'gone', error: expect.stringContaining('no longer') }]);
  });

  it('never sends the edits of one app to another', async () => {
    const first = open(1);
    const second = open(2, { appName: 'Other' });
    stage(first, edit('r1', 'A'));
    stage(second, edit('r2', 'B'));
    await apply(second, false);
    expect(bridge.updateRecord.mock.calls.map(([id]) => id)).toEqual([2]);
    expect(sessions()[0].edits).toHaveLength(1);
  });

  it('forgets the edits of deleted records', async () => {
    const key = open(1);
    stage(key, edit('r1', 'A'));
    stage(key, edit('r2', 'B'));
    await remove(key, 'items', ['r1'], false);
    expect(sessions()[0].edits.map((item) => item.recordId)).toEqual(['r2']);
    expect(sessions()[0].tables[0].recordCount).toBe(249);
  });

  it('says when a delete fails', async () => {
    const key = open(1);
    bridge.deleteRecords.mockRejectedValueOnce('Not allowed');
    expect(await remove(key, 'items', ['r1'], false)).toBe(false);
    expect(useStore.getState().toasts).toMatchObject([{ text: 'Not allowed', isError: true }]);
  });
});

describe('late answers', () => {
  it('does not put the tables of the old connection in the new one', async () => {
    Object.assign(files, { 1: simulator('a'), 7: simulator('a') });
    const key = open(1);
    await settle();
    let answer!: (tables: never[]) => void;
    bridge.tables.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    void refresh(key);
    disconnected(1);
    data[7] = data[1];
    connected(device(7));
    await settle();
    answer([]);
    await settle();
    expect(sessions()[0].tables).not.toEqual([]);
  });
});

describe('settings', () => {
  it('does not lose what was saved when something changes before it loads', async () => {
    let answer!: (value: unknown) => void;
    bridge.getSetting.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const stop = start();
    saveSettings({ sidebar: false });
    expect(bridge.setSetting).not.toHaveBeenCalled();
    answer({ localOnly: true, port: 9000, fromTheFuture: 1 });
    await settle();
    expect(bridge.setSetting).toHaveBeenCalledWith('settings', expect.objectContaining({ localOnly: true, port: 9000, sidebar: false, fromTheFuture: 1 }));
    stop();
  });
});
