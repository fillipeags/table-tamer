import { create } from 'zustand';
import { bridge } from '../bridge';
import { notify } from './store';

interface Updates {
  step: 'idle' | 'checking' | 'newest' | 'downloading' | 'ready' | 'failed';
  version: string | null;
  percent: number | null;
  error: string | null;
}

const NOTHING: Updates = { step: 'idle', version: null, percent: null, error: null };

export const useUpdates = create<Updates>(() => NOTHING);
const { getState: get, setState: set } = useUpdates;

/** Looks for a new version and downloads it. Installing waits for the person. */
export async function lookForUpdate() {
  if (['checking', 'downloading', 'ready'].includes(get().step)) return;
  set({ ...NOTHING, step: 'checking' });
  try {
    const update = await bridge.checkUpdate();
    if (!update) return set({ step: 'newest' });
    set({ step: 'downloading', version: update.version });
    await bridge.downloadUpdate();
    set({ step: 'ready' });
  } catch (error) {
    set({ step: 'failed', error: String(error) });
  }
}

/** Follows the download. Returns the function that stops following. */
export function startUpdates(): () => void {
  set(NOTHING);
  void lookForUpdate();
  return bridge.on('update-progress', (percent) => set({ percent }));
}

export function installUpdate() {
  bridge.installUpdate().catch((error: unknown) => notify(String(error), true));
}
