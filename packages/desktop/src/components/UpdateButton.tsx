import { ArrowCircleUpIcon } from '@phosphor-icons/react';
import { Dialog } from 'radix-ui';
import { useState } from 'react';
import { useQueries, type SavedQuery } from '../state/queries';
import { useStore, type Session } from '../state/store';
import { installUpdate, useUpdates } from '../state/updates';

/** What closing the app throws away, in words. Empty when nothing is lost. */
function lossesOf(sessions: Session[], saved: SavedQuery[]) {
  const edits = sessions.reduce((sum, session) => sum + session.edits.length, 0);
  const queries = sessions
    .flatMap((session) => session.tabs)
    .filter((tab) => tab.kind === 'query' && tab.sql.trim() !== '' && !saved.some((query) => query.sql === tab.sql)).length;
  return [
    edits > 0 && `${edits} unsaved ${edits === 1 ? 'change' : 'changes'}`,
    queries > 0 && `${queries} ${queries === 1 ? 'query that is' : 'queries that are'} not saved`,
  ]
    .filter(Boolean)
    .join(' and ');
}

/** Shows up when a new version is downloaded. The app closes to install it, so it asks about unsaved changes. */
export function UpdateButton({ className }: { className: string }) {
  const { step, version } = useUpdates();
  const sessions = useStore((state) => state.sessions);
  const saved = useQueries((state) => state.saved);
  const losses = lossesOf(sessions, saved);
  const [isAsking, setIsAsking] = useState(false);
  if (step !== 'ready') return null;
  return (
    <>
      <button className={className} onClick={() => (losses !== '' ? setIsAsking(true) : installUpdate())}>
        <ArrowCircleUpIcon /> Update to {version}
      </button>
      <Dialog.Root open={isAsking} onOpenChange={setIsAsking}>
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content className="dialog">
            <Dialog.Title>Update to {version}?</Dialog.Title>
            <Dialog.Description>
              Table Tamer closes to update, and this will be lost: {losses}.
            </Dialog.Description>
            <footer>
              <Dialog.Close className="btn">Cancel</Dialog.Close>
              <button className="btn danger" onClick={installUpdate}>
                Discard and update
              </button>
            </footer>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
