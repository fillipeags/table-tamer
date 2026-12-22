import { BroadcastIcon, InfoIcon, KeyboardIcon, PaletteIcon, TableIcon, type Icon } from '@phosphor-icons/react';
import { Dialog, Switch } from 'radix-ui';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { bridge } from '../bridge';
import { shortcut } from '../lib/keys';
import { ACCENTS } from '../lib/theme';
import { SHORTCUTS } from '../state/actions';
import {
  DEFAULT_PORT, DEFAULT_SETTINGS, changeServer, notify, saveSettings, showDialog, useStore, type Font, type Theme,
} from '../state/store';
import { UpdateButton } from './UpdateButton';
import { lookForUpdate, useUpdates } from '../state/updates';

type Section = 'appearance' | 'data' | 'connection' | 'shortcuts' | 'about';

const SECTIONS: { id: Section; label: string; icon: Icon; content: () => ReactNode }[] = [
  { id: 'appearance', label: 'Appearance', icon: PaletteIcon, content: Appearance },
  { id: 'data', label: 'Data', icon: TableIcon, content: DataSection },
  { id: 'connection', label: 'Connection', icon: BroadcastIcon, content: Connection },
  { id: 'shortcuts', label: 'Shortcuts', icon: KeyboardIcon, content: Shortcuts },
  { id: 'about', label: 'About', icon: InfoIcon, content: About },
];

export function SettingsDialog({ first }: { first: Section }) {
  const [section, setSection] = useState(first);
  useEffect(() => setSection(first), [first]);
  const { label, content: Content } = SECTIONS.find((item) => item.id === section)!;
  return (
    <Dialog.Root open onOpenChange={(isOpen) => !isOpen && showDialog(null)}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="dialog settings" aria-describedby={undefined}>
          <div className="sections" role="tablist" aria-label="Sections" aria-orientation="vertical">
            <Dialog.Title>Settings</Dialog.Title>
            {SECTIONS.map(({ id, label: name, icon: SectionIcon }) => (
              <button key={id} role="tab" className="item" aria-selected={id === section} onClick={() => setSection(id)}>
                <SectionIcon /> {name}
              </button>
            ))}
          </div>
          <div className="content" role="tabpanel" aria-label={label}>
            <Content />
          </div>
          <footer>
            <button className="btn primary" onClick={() => showDialog(null)}>
              Done
            </button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Setting({ label, detail, children }: { label: string; detail?: string; children: ReactNode }) {
  return (
    <div className="setting">
      <span>
        <strong>{label}</strong>
        {detail && <small>{detail}</small>}
      </span>
      {children}
    </div>
  );
}

const THEMES: { theme: Theme; label: string }[] = [
  { theme: 'system', label: 'System' },
  { theme: 'dark', label: 'Dark' },
  { theme: 'light', label: 'Light' },
];

function Appearance() {
  const { theme, font, accent, background, surface } = useStore((state) => state.settings);
  const styles = getComputedStyle(document.documentElement);
  const { accent: firstAccent } = DEFAULT_SETTINGS;
  const isCustom = accent !== firstAccent || background !== null || surface !== null;
  const colors = [
    { label: 'Accent', value: accent, save: (color: string) => saveSettings({ accent: color }) },
    { label: 'Background', value: background ?? hexOf(styles.getPropertyValue('--bg')), save: (color: string) => saveSettings({ background: color }) },
    { label: 'Surface', value: surface ?? hexOf(styles.getPropertyValue('--panel')), save: (color: string) => saveSettings({ surface: color }) },
  ];
  return (
    <>
      <Setting label="Theme">
        <div className="segments" role="radiogroup" aria-label="Theme">
          {THEMES.map((item) => (
            <button key={item.theme} role="radio" aria-checked={theme === item.theme} onClick={() => saveSettings({ theme: item.theme })}>
              {item.label}
            </button>
          ))}
        </div>
      </Setting>
      <Setting label="Font" detail="Interface and data">
        <select className="input" aria-label="Font" value={font} onChange={(event) => saveSettings({ font: event.target.value as Font })}>
          <option value="geist">Geist</option>
          <option value="system">Same as system</option>
        </select>
      </Setting>
      <h3>Color</h3>
      <div className="accents" role="radiogroup" aria-label="Color">
        {ACCENTS.map(({ name, color }) => (
          <button key={color} role="radio" aria-checked={accent === color} onClick={() => saveSettings({ accent: color })}>
            <i style={{ background: color }} /> {name}
          </button>
        ))}
      </div>
      <h3>
        Custom colors
        <button
          className="btn"
          disabled={!isCustom}
          onClick={() => saveSettings({ accent: firstAccent, background: null, surface: null })}
        >
          Reset
        </button>
      </h3>
      {colors.map(({ label, value, save }) => (
        <Setting key={label} label={label}>
          <span className="color">
            <span className="mono dim">{value}</span>
            <input type="color" aria-label={label} value={value} onChange={(event) => save(event.target.value)} />
          </span>
        </Setting>
      ))}
      <small className="dim">A dark background only shows in the dark theme, and a light one in the light theme.</small>
    </>
  );
}

/** Color inputs only take the long form. */
function hexOf(color: string) {
  const hex = color.trim();
  return hex.length === 4 ? `#${[...hex.slice(1)].map((digit) => digit + digit).join('')}` : hex || '#000000';
}

const REFRESH = [
  { seconds: 0, label: 'Never' },
  { seconds: 5, label: 'Every 5 seconds' },
  { seconds: 15, label: 'Every 15 seconds' },
  { seconds: 60, label: 'Every minute' },
];

function DataSection() {
  const { refreshSeconds, recordPanel } = useStore((state) => state.settings);
  return (
    <>
      <Setting label="Refresh by itself" detail="Reads the records on screen and the number of records of every table">
        <select
          className="input"
          aria-label="Refresh by itself"
          value={refreshSeconds}
          onChange={(event) => saveSettings({ refreshSeconds: Number(event.target.value) })}
        >
          {REFRESH.map(({ seconds, label }) => (
            <option key={seconds} value={seconds}>
              {label}
            </option>
          ))}
        </select>
      </Setting>
      <Toggle label="Record panel" detail="Shows the chosen record beside the table" isOn={recordPanel} onChange={(isOn) => saveSettings({ recordPanel: isOn })} />
    </>
  );
}

interface ToggleProps {
  label: string;
  detail: string;
  isOn: boolean;
  onChange: (isOn: boolean) => void;
}

function Toggle({ label, detail, isOn, onChange }: ToggleProps) {
  const id = useId();
  return (
    <div className="setting">
      <label htmlFor={id}>
        <strong>{label}</strong>
        <small>{detail}</small>
      </label>
      <Switch.Root id={id} className="switch" checked={isOn} onCheckedChange={onChange}>
        <Switch.Thumb />
      </Switch.Root>
    </div>
  );
}

const LAST_PORT = 65_535;

function Connection() {
  const settings = useStore((state) => state.settings);
  const status = useStore((state) => state.status);
  const [port, setPort] = useState(String(settings.port));
  const [localOnly, setLocalOnly] = useState(settings.localOnly);
  const [isBusy, setIsBusy] = useState(false);
  const isValid = /^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= LAST_PORT;
  const isChanged = Number(port) !== settings.port || localOnly !== settings.localOnly;

  const apply = async () => {
    setIsBusy(true);
    if (await changeServer({ port: Number(port), localOnly })) notify('Connection changed');
    setIsBusy(false);
  };
  return (
    <>
      <Setting label="Port" detail={isValid ? `Your app needs the same port. The usual one is ${DEFAULT_PORT}.` : `Type a number from 1 to ${LAST_PORT}`}>
        <input className="input port" aria-label="Port" aria-invalid={!isValid} inputMode="numeric" value={port} onChange={(event) => setPort(event.target.value.trim())} />
      </Setting>
      <Toggle
        label="Only this computer"
        detail="Simulators and Android with adb reverse still connect. Phones on the network do not."
        isOn={localOnly}
        onChange={setLocalOnly}
      />
      {status?.error && (
        <p className="problem" role="alert">
          {status.error}
        </p>
      )}
      <div className="setting">
        <small>Apps disconnect for a moment and come back by themselves.</small>
        <button className="btn bordered" disabled={!isValid || !isChanged || isBusy} onClick={() => void apply()}>
          Apply
        </button>
      </div>
    </>
  );
}

function Shortcuts() {
  const inTable = [
    ['Move between cells', '← ↑ ↓ →'],
    ['Edit the value', '↵'],
    ['Pick the record', 'Space'],
    ['Copy the value', shortcut('C')],
    ['Delete the record', '⌫'],
  ];
  return (
    <>
      <h3>Everywhere</h3>
      {SHORTCUTS.map(({ action, key, label }) => (
        <Setting key={action} label={label}>
          <kbd>{shortcut(key)}</kbd>
        </Setting>
      ))}
      <h3>In a table</h3>
      {inTable.map(([label, keys]) => (
        <Setting key={label} label={label}>
          <kbd>{keys}</kbd>
        </Setting>
      ))}
    </>
  );
}

function updateText({ step, version, percent, error }: ReturnType<typeof useUpdates.getState>) {
  if (step === 'checking') return 'Looking for a new version…';
  if (step === 'newest') return 'This is the newest version.';
  if (step === 'downloading') return `Downloading ${version}${percent === null ? '' : `, ${percent}%`}…`;
  if (step === 'ready') return `Version ${version} is ready to install.`;
  return error;
}

function About() {
  const updates = useUpdates();
  const [version, setVersion] = useState('');
  useEffect(() => {
    bridge.version().then(setVersion, (error: unknown) => notify(String(error), true));
  }, []);
  return (
    <>
      <h3>Table Tamer</h3>
      {version && <p>Version {version}</p>}
      <p className="dim">Looks inside the database of your React Native app while it runs.</p>
      <p role="status">{updateText(updates)}</p>
      {updates.step === 'ready' ? (
        <UpdateButton className="btn primary" />
      ) : (
        <button className="btn bordered" disabled={updates.step === 'checking' || updates.step === 'downloading'} onClick={() => void lookForUpdate()}>
          Check for updates
        </button>
      )}
    </>
  );
}
