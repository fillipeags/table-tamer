import { PencilSimpleIcon } from '@phosphor-icons/react';
import { Switch } from 'radix-ui';
import { useEffect, useId, useState } from 'react';
import { isBlank, toText, type Value } from '../lib/values';
import { apply, canEdit, canMarkPending, discard, notify, remove, unstage, type Session } from '../state/store';
import { Window } from './Window';

const plural = (count: number, word: string) => `${count.toLocaleString()} ${word}${count === 1 ? '' : 's'}`;

export function StagedBar({ session }: { session: Session }) {
  const [isReviewing, setIsReviewing] = useState(false);
  const count = session.edits.length;
  useEffect(() => {
    if (count === 0) setIsReviewing(false);
  }, [count]);
  if (count === 0) return null;
  return (
    <div className="staged">
      <strong>
        <PencilSimpleIcon /> {plural(count, 'unsaved change')}
      </strong>
      <span className="dim ellipsis">Not written to the device yet</span>
      <span className="spacer" />
      <button className="btn" onClick={() => discard(session.key)}>
        Discard
      </button>
      <button className="btn primary" onClick={() => setIsReviewing(true)}>
        Review and apply
      </button>
      {isReviewing && <ReviewDialog session={session} onClose={() => setIsReviewing(false)} />}
    </div>
  );
}

function ReviewDialog({ session, onClose }: { session: Session; onClose: () => void }) {
  const [markPending, setMarkPending] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const { edits } = session;

  const handleApply = async () => {
    setIsBusy(true);
    const isDone = await apply(session.key, markPending);
    setIsBusy(false);
    if (!isDone) return;
    notify('Changes applied');
    onClose();
  };

  return (
    <Window
      title={`Apply ${plural(edits.length, 'change')}`}
      onClose={onClose}
      isBusy={isBusy}
      action={
        <button className="btn primary" disabled={isBusy || !canEdit(session)} onClick={() => void handleApply()}>
          {isBusy ? 'Applying' : 'Apply'}
        </button>
      }
    >
      {edits.map((edit) => (
        <div key={`${edit.table} ${edit.recordId} ${edit.column}`} className="change">
          <span className="dim">
            {edit.table}, {edit.recordId}
          </span>
          <div className="mono">
            <span>{edit.column}</span>
            <del>{shown(edit.before)}</del>
            <ins>{shown(edit.after)}</ins>
            <span className="spacer" />
            <button className="link" disabled={isBusy} onClick={() => unstage(session.key, edit)}>
              Undo
            </button>
          </div>
          {edit.error && (
            <span className="problem" role="alert">
              {edit.error}
            </span>
          )}
        </div>
      ))}
      {!session.online && <p className="problem">The app is disconnected. Open it again to apply.</p>}
      <PendingSwitch session={session} isOn={markPending} onChange={setMarkPending} />
    </Window>
  );
}

const SHOWN_CHARACTERS = 400;

function shown(value: Value) {
  if (isBlank(value)) return 'NULL';
  const text = toText(value);
  if (text === '') return '""';
  return text.length > SHOWN_CHARACTERS ? `${text.slice(0, SHOWN_CHARACTERS)}…` : text;
}

interface DeleteDialogProps {
  session: Session;
  table: string;
  recordIds: string[];
  onClose: () => void;
}

export function DeleteDialog({ session, table, recordIds, onClose }: DeleteDialogProps) {
  const [markPending, setMarkPending] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const handleDelete = async () => {
    setIsBusy(true);
    await remove(session.key, table, recordIds, markPending);
    onClose();
  };
  return (
    <Window
      title={`Delete ${plural(recordIds.length, 'record')} from ${table}?`}
      onClose={onClose}
      isBusy={isBusy}
      action={
        <button className="btn danger" disabled={isBusy} onClick={() => void handleDelete()}>
          Delete
        </button>
      }
    >
      <p>
        {recordIds.length === 1 ? <span className="mono">{recordIds[0]}</span> : 'They'} will be removed from the
        database of the app. This cannot be undone.
      </p>
      <PendingSwitch session={session} isOn={markPending} onChange={setMarkPending} />
    </Window>
  );
}

interface PendingSwitchProps {
  session: Session;
  isOn: boolean;
  onChange: (isOn: boolean) => void;
}

function PendingSwitch({ session, isOn, onChange }: PendingSwitchProps) {
  const id = useId();
  const isAvailable = canMarkPending(session);
  return (
    <div className="setting">
      <label htmlFor={id}>
        <strong>Mark as not synced</strong>
        <small>
          {isAvailable
            ? 'The app sends this to the server on the next sync'
            : 'Needs @table-tamer/react-native 0.7 or newer in the app'}
        </small>
      </label>
      <Switch.Root id={id} className="switch" checked={isOn} disabled={!isAvailable} onCheckedChange={onChange}>
        <Switch.Thumb />
      </Switch.Root>
    </div>
  );
}
