import { Dialog } from 'radix-ui';
import { useState, type ReactNode } from 'react';

interface WindowProps {
  title: string;
  action: ReactNode;
  isBusy?: boolean;
  onClose: () => void;
  children: ReactNode;
}

export function Window({ title, action, isBusy = false, onClose, children }: WindowProps) {
  return (
    <Dialog.Root open onOpenChange={(isOpen) => !isOpen && !isBusy && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="dialog" aria-describedby={undefined}>
          <Dialog.Title>{title}</Dialog.Title>
          <div className="content">{children}</div>
          <footer>
            <button className="btn" disabled={isBusy} onClick={onClose}>
              Cancel
            </button>
            {action}
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

interface NameWindowProps {
  title: string;
  name: string;
  onDone: (name: string) => void;
  onClose: () => void;
}

export function NameWindow({ title, name, onDone, onClose }: NameWindowProps) {
  const [text, setText] = useState(name);
  const save = () => {
    if (text.trim() === '') return;
    onDone(text.trim());
    onClose();
  };
  return (
    <Window
      title={title}
      onClose={onClose}
      action={
        <button className="btn primary" disabled={text.trim() === ''} onClick={save}>
          Save
        </button>
      }
    >
      <input
        className="input"
        aria-label="Name"
        autoFocus
        value={text}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => event.key === 'Enter' && !event.nativeEvent.isComposing && save()}
      />
    </Window>
  );
}
