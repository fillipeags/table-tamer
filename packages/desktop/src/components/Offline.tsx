import { CopyIcon, PlugsIcon, WarningIcon } from '@phosphor-icons/react';
import { bridge } from '../bridge';
import { copy } from '../lib/copy';
import { notify, useStore } from '../state/store';

const SETUP = `connectInspector({
  database,
  appName: 'my-app',
  appVersion: '1.0.0',
  platform: Platform.OS,
})`;

/** What to do while no app is connected. */
export function Offline() {
  const status = useStore((state) => state.status);
  const restart = () => {
    bridge.restartServer().then(
      (next) => useStore.setState({ status: next }),
      (error: unknown) => notify(String(error), true),
    );
  };

  if (status?.error) {
    return (
      <main className="offline">
        <div className="empty" role="alert">
          <WarningIcon />
          <h2>Apps cannot connect</h2>
          <p>{status.error}</p>
          <button className="btn primary" onClick={restart}>
            Try again
          </button>
        </div>
      </main>
    );
  }
  return (
    <main className="offline">
      <div className="empty">
        <PlugsIcon />
        <h2>Waiting for an app</h2>
        <span>Start your app in development and it shows up here.</span>
        <pre className="code">{SETUP}</pre>
        <div className="buttons">
          <button className="btn bordered" onClick={() => void copy(SETUP)}>
            <CopyIcon /> Copy setup code
          </button>
        </div>
        {status?.port && <span>Listening on port {status.port}</span>}
        {status?.warnings.map((warning) => <span key={warning}>{warning}</span>)}
      </div>
    </main>
  );
}
