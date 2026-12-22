import { CaretRightIcon, CheckIcon, type Icon } from '@phosphor-icons/react';
import { ContextMenu, DropdownMenu } from 'radix-ui';
import type { ReactNode } from 'react';

export interface MenuAction {
  label: string;
  detail?: string;
  icon?: Icon;
  hint?: string;
  isChecked?: boolean;
  isDanger?: boolean;
  isDisabled?: boolean;
  onSelect?: () => void;
  items?: MenuEntry[];
}

export type MenuEntry = MenuAction | { title: string } | 'line' | false | null;

type Parts = typeof ContextMenu | typeof DropdownMenu;

function Entries({ parts, entries }: { parts: Parts; entries: MenuEntry[] }) {
  // Both have the same parts, but TypeScript cannot call a union of components
  const Part = parts as typeof DropdownMenu;
  return entries.map((entry, index) => {
    if (!entry) return null;
    if (entry === 'line') return <Part.Separator key={index} className="menu-line" />;
    if ('title' in entry) {
      return (
        <Part.Label key={index} className="menu-title ellipsis">
          {entry.title}
        </Part.Label>
      );
    }
    const { label, detail, icon: ItemIcon, hint, isChecked, isDanger, isDisabled, onSelect, items } = entry;
    const content = (
      <>
        {ItemIcon && <ItemIcon />}
        <span className="label ellipsis">
          {label}
          {detail && <small>{detail}</small>}
        </span>
        {hint && <span className="hint">{hint}</span>}
        {isChecked && <CheckIcon className="check" aria-label="On" />}
        {items && <CaretRightIcon className="small-icon" />}
      </>
    );
    if (items) {
      return (
        <Part.Sub key={index}>
          <Part.SubTrigger className="menu-item" disabled={isDisabled}>
            {content}
          </Part.SubTrigger>
          <Part.Portal>
            <Part.SubContent className="menu" sideOffset={8} alignOffset={-6}>
              <Entries parts={parts} entries={items} />
            </Part.SubContent>
          </Part.Portal>
        </Part.Sub>
      );
    }
    return (
      <Part.Item
        key={index}
        className={`menu-item${isDanger ? ' danger' : ''}`}
        disabled={isDisabled}
        onSelect={onSelect}
      >
        {content}
      </Part.Item>
    );
  });
}

export function Dropdown({ trigger, entries }: { trigger: ReactNode; entries: MenuEntry[] }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu" align="start" sideOffset={6} collisionPadding={12}>
          <Entries parts={DropdownMenu} entries={entries} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

interface RightClickProps {
  children: ReactNode;
  entries: MenuEntry[];
  /** Takes the focus when the menu closes, in place of the element that had it. */
  onClosed?: () => void;
}

export function RightClick({ children, entries, onClosed }: RightClickProps) {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          className="menu"
          collisionPadding={12}
          onCloseAutoFocus={(event) => {
            if (!onClosed) return;
            event.preventDefault();
            onClosed();
          }}
        >
          <Entries parts={ContextMenu} entries={entries} />
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
