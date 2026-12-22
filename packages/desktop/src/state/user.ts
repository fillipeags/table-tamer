import { create } from 'zustand';
import { bridge } from '../bridge';
import { notify } from './store';

/** The record of the person signed in, by app name. */
export type Users = Record<string, { table: string; recordId: string }>;

export const useUsers = create<{ users: Users }>(() => ({ users: {} }));

export async function loadUsers() {
  useUsers.setState({ users: (await bridge.getSetting<Users>('user')) ?? {} });
}

export function setUser(app: string, table: string, recordId: string) {
  const users = { ...useUsers.getState().users, [app]: { table, recordId } };
  useUsers.setState({ users });
  bridge.setSetting('user', users).catch((error: unknown) => notify(String(error), true));
}
