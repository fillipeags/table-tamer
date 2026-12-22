import { notify } from '../state/store';

export async function copy(text: string, what = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
    notify(what);
  } catch {
    notify('Could not copy', true);
  }
}
