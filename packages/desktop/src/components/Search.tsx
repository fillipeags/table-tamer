import {
  ArrowsClockwiseIcon, BookmarkSimpleIcon, GearSixIcon, GraphIcon, MagnifyingGlassIcon, PlusSquareIcon, TableIcon,
  TerminalWindowIcon, UserCircleIcon, type Icon,
} from '@phosphor-icons/react';
import { Dialog } from 'radix-ui';
import { useEffect, useRef, useState } from 'react';
import { run, type Action } from '../state/actions';
import { openSaved, useQueries } from '../state/queries';
import { openTable, showDialog, type Session } from '../state/store';

interface Found {
  id: string;
  group: string;
  label: string;
  detail?: string;
  icon: Icon;
  open: () => void;
}

const PLACES: { action: Action; label: string; icon: Icon; needsApp: boolean }[] = [
  { action: 'sql', label: 'SQL', icon: TerminalWindowIcon, needsApp: true },
  { action: 'graph', label: 'Schema graph', icon: GraphIcon, needsApp: true },
  { action: 'user', label: 'User info', icon: UserCircleIcon, needsApp: true },
  { action: 'new-query', label: 'New query', icon: PlusSquareIcon, needsApp: true },
  { action: 'refresh', label: 'Refresh', icon: ArrowsClockwiseIcon, needsApp: true },
  { action: 'settings', label: 'Settings', icon: GearSixIcon, needsApp: false },
];

/** A list with hundreds of tables is slow to draw, and nobody reads that far. */
const SHOWN = 50;

export function Search({ session }: { session: Session | null }) {
  const saved = useQueries((state) => state.saved);
  const [text, setText] = useState('');
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  const all: Found[] = [
    ...PLACES.filter((place) => session || !place.needsApp).map(({ action, ...place }) => ({
      ...place, id: action, group: 'Go to', open: () => run(action),
    })),
    ...(session?.tables ?? []).map((table) => ({
      id: `table-${table.name}`, group: 'Tables', label: table.name, detail: table.recordCount.toLocaleString(), icon: TableIcon,
      open: () => openTable(session!.key, table.name),
    })),
    ...(session ? saved : []).map((query) => ({
      id: `query-${query.id}`, group: 'Saved queries', label: query.name, icon: BookmarkSimpleIcon,
      open: () => openSaved(session!.key, query),
    })),
  ];
  const found = search(all, text).slice(0, SHOWN);
  const current = found[Math.min(index, found.length - 1)];

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [current?.id]);

  const choose = (item: Found | undefined) => {
    if (!item) return;
    showDialog(null);
    item.open();
  };

  return (
    <Dialog.Root open onOpenChange={(isOpen) => !isOpen && showDialog(null)}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        {/* The place that opens takes the focus */}
        <Dialog.Content className="dialog palette" aria-describedby={undefined} onCloseAutoFocus={(event) => event.preventDefault()}>
          <Dialog.Title className="visually-hidden">Search</Dialog.Title>
          <label className="palette-input">
            <MagnifyingGlassIcon />
            <input
              role="combobox"
              aria-expanded
              aria-controls="found"
              aria-activedescendant={current && `found-${current.id}`}
              aria-label="Search tables and commands"
              placeholder="Search tables and commands"
              autoFocus
              spellCheck={false}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setIndex(0);
              }}
              onKeyDown={(event) => {
                const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
                if (step && found.length > 0) {
                  event.preventDefault();
                  setIndex((Math.min(index, found.length - 1) + step + found.length) % found.length);
                }
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) choose(current);
              }}
            />
          </label>
          <div id="found" ref={list} className="found" role="listbox" aria-label="Results">
            {found.map((item, position) => (
              <div key={item.id} role="presentation">
                {item.group !== found[position - 1]?.group && <div className="menu-title">{item.group}</div>}
                <div
                  id={`found-${item.id}`}
                  role="option"
                  aria-selected={item === current}
                  className="menu-item"
                  onMouseMove={() => position !== index && setIndex(position)}
                  onClick={() => choose(item)}
                >
                  <item.icon />
                  <span className="label ellipsis">{item.label}</span>
                  {item.detail && <span className="hint">{item.detail}</span>}
                </div>
              </div>
            ))}
            {found.length === 0 && <p className="hint-text">Nothing has “{text}” in its name</p>}
          </div>
          <footer className="keys">
            <kbd>↑</kbd> <kbd>↓</kbd> Move <kbd>↵</kbd> Open <kbd>esc</kbd> Close
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Keeps the groups together. In each one, names that start with the text come first. */
function search(all: Found[], text: string): Found[] {
  const wanted = text.trim().toLowerCase();
  const matching = all.filter((item) => item.label.toLowerCase().includes(wanted));
  if (!wanted) return matching;
  const groups = [...new Set(matching.map((item) => item.group))];
  const isFirst = (item: Found) => item.label.toLowerCase().startsWith(wanted);
  return groups.flatMap((group) => {
    const items = matching.filter((item) => item.group === group);
    return [...items.filter(isFirst), ...items.filter((item) => !isFirst(item))];
  });
}
