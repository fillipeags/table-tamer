import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSettings, useStore } from '../state/store';
import { bridge, data } from './fakeBridge';
import { button, cell, clipboard, openApp, openItems, tab, tableTab } from './help';
import { fakeLayout } from './layout';

beforeEach(fakeLayout);

const cursor = () => tableTab().cursor && { row: tableTab().cursor!.row, column: tableTab().cursor!.column };

describe('keyboard in a table', () => {
  it('moves between the cells and stops at the edges', async () => {
    const user = await openItems();
    screen.getByRole('grid').focus();
    await user.keyboard('{ArrowDown}');
    expect(cursor()).toEqual({ row: 0, column: 'id' });
    await user.keyboard('{ArrowUp}{ArrowLeft}');
    expect(cursor()).toEqual({ row: 0, column: 'id' });
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}{ArrowRight}{ArrowRight}{ArrowLeft}');
    expect(cursor()).toEqual({ row: 1, column: '_status' });
    await user.keyboard('{End}{ArrowDown}');
    expect(cursor()?.row).toBe(249);
    await user.keyboard('{PageUp}');
    expect(cursor()?.row).toBeLessThan(249);
    await user.keyboard('{Home}{PageDown}');
    expect(cursor()?.row).toBeGreaterThan(5);
    await user.keyboard('{Escape}');
    expect(cursor()).toBeNull();
  });

  it('keeps the column of the cursor on screen', async () => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(300);
    const user = await openItems();
    const grid = screen.getByRole('grid');
    grid.focus();
    await user.keyboard('{ArrowDown}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}');
    expect(grid.scrollLeft).toBeGreaterThan(0);
    await user.keyboard('{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}');
    expect(grid.scrollLeft).toBe(0);
  });

  it('picks, edits and copies', async () => {
    const user = await openItems();
    await user.click(await cell('Item 2'));
    await user.keyboard(' ');
    expect(Object.keys(tableTab().picked)).toEqual(['r2']);
    await user.keyboard(' ');
    expect(tableTab().picked).toEqual({});
    await user.keyboard('{Control>}c{/Control}');
    expect(await clipboard()).toBe('Item 2');
    await user.keyboard('{Control>}x{/Control}q');
    await user.keyboard('{Enter}');
    expect(screen.getByLabelText('Edit title', { selector: 'input' })).toBeTruthy();
  });

  it('says when the clipboard cannot be used', async () => {
    const user = await openItems();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('no'));
    await user.click(await cell('Item 2'));
    await user.keyboard('{Control>}c{/Control}');
    expect(await screen.findByText('Could not copy')).toBeTruthy();
  });
});

describe('shortcuts', () => {
  const press = (key: string, more = {}) => fireEvent.keyDown(window, { key, ctrlKey: true, ...more });

  it('open, hide and close things', async () => {
    await openItems();
    press('t');
    expect(tab().kind).toBe('query');
    press('w');
    expect(tab().kind).toBe('table');
    press('b');
    expect(useStore.getState().settings.sidebar).toBe(false);
    press('i');
    expect(useStore.getState().settings.recordPanel).toBe(false);
    press('k');
    expect(useStore.getState().dialog).toBe('search');
    press('k');
    expect(useStore.getState().dialog).toBeNull();
    press(',');
    expect(useStore.getState().dialog).toBe('settings');
  });

  it('do nothing with other keys, or without an app', async () => {
    await openItems();
    const before = useStore.getState();
    press('q');
    press('t', { shiftKey: true });
    fireEvent.keyDown(window, { key: 't' });
    expect(useStore.getState()).toBe(before);
    useStore.setState({ active: null });
    press('t');
    expect(useStore.getState().sessions[0].tabs).toHaveLength(1);
  });
});

describe('refresh by itself', () => {
  it('reads again from time to time, but not while the window is hidden', async () => {
    await openApp();
    vi.useFakeTimers();
    try {
      saveSettings({ refreshSeconds: 5 });
      await vi.advanceTimersByTimeAsync(0);
      const before = bridge.tables.mock.calls.length;
      await vi.advanceTimersByTimeAsync(5100);
      expect(bridge.tables.mock.calls.length).toBe(before + 1);
      const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      await vi.advanceTimersByTimeAsync(5100);
      expect(bridge.tables.mock.calls.length).toBe(before + 1);
      hidden.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the time of the last one, and the messages go away', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = await openApp();
      data[1].items.pop();
      await user.click(button(/Just now/));
      await waitFor(() => expect(screen.getByText(/items −1/)).toBeTruthy());
      await vi.advanceTimersByTimeAsync(3 * 60_000);
      expect(screen.queryByText(/items −1/)).toBeNull();
      expect(button(/[23] min ago/)).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});
