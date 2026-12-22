const isMac = navigator.userAgent.includes('Mac');

export const platformClass = isMac ? 'mac' : '';

/** The main modifier key: Command on macOS and Control elsewhere. */
export const isCommand = (event: { metaKey: boolean; ctrlKey: boolean }) =>
  isMac ? event.metaKey : event.ctrlKey;

export const shortcut = (key: string) => (isMac ? `⌘ ${key}` : `Ctrl+${key}`);

/** Enter and Escape that belong to an input method. WebKit says so only with the old code. */
export const isComposing = ({ nativeEvent }: { nativeEvent: KeyboardEvent }) =>
  nativeEvent.isComposing || nativeEvent.keyCode === 229;
