import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import { currentTab, useStore, type TableTab } from '../state/store';
import { bridge, device } from './fakeBridge';

export const button = (name: string | RegExp) => screen.getByRole('button', { name });
export const cell = (text: string | RegExp) => screen.findByRole('gridcell', { name: text });
export const menuItem = (name: string | RegExp) => screen.findByRole('menuitem', { name });
export const session = () => useStore.getState().sessions.find((item) => item.key === useStore.getState().active)!;
export const tab = () => currentTab(session())!;
export const tableTab = () => tab() as TableTab;
export const clipboard = () => navigator.clipboard.readText();

export async function openApp(handshake = {}) {
  const user = userEvent.setup();
  bridge.devices.mockResolvedValueOnce([device(1, handshake)]);
  render(<App />);
  await screen.findByRole('button', { name: /^items/ });
  return user;
}

export async function openItems(handshake = {}) {
  const user = await openApp(handshake);
  await user.click(button(/^items/));
  await screen.findAllByRole('gridcell');
  return user;
}

export const rightClick = (target: Element) => ({ keys: '[MouseRight]', target });
