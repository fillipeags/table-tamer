import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';

// No test may reach Tauri
vi.mock('../bridge', () => import('./fakeBridge'));

beforeEach(async () => {
  const { reset } = await import('./fakeBridge');
  const { initialState, useStore } = await import('../state/store');
  const { emptyQueries, useQueries } = await import('../state/queries');
  const { useUsers } = await import('../state/user');
  reset();
  useUsers.setState({ users: {} });
  useQueries.setState(emptyQueries(), true);
  useStore.setState(initialState(), true);
});

afterEach(cleanup);
