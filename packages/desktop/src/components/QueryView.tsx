import {
  BookmarkSimpleIcon, BracketsCurlyIcon, CaretDownIcon, CopyIcon, DownloadSimpleIcon, FileCsvIcon, MagicWandIcon, PlayIcon,
  RowsIcon, TreeStructureIcon, WarningIcon,
} from '@phosphor-icons/react';
import { useMemo, useState } from 'react';
import { bridge } from '../bridge';
import { copy } from '../lib/copy';
import { shortcut } from '../lib/keys';
import { buildPlan, type PlanStep } from '../lib/plan';
import { copyAs, toText, type CopyFormat, type GridColumn } from '../lib/values';
import { useSaveAction } from '../state/actions';
import { changeSaved, runQuery, saveQuery, useQueries } from '../state/queries';
import { useSchemas } from '../state/relations';
import { notify, patchTab, type QueryResult, type QueryTab, type Session, type TableTab } from '../state/store';
import { Grid } from './Grid';
import { Dropdown } from './Menu';
import { rowsText } from './QuerySidebar';
import { SqlEditor } from './SqlEditor';
import { NameWindow } from './Window';

export default function QueryView({ session, tab }: { session: Session; tab: QueryTab }) {
  const { sql, isRunning, result, plan, error, savedId } = tab;
  const saved = useQueries((state) => state.saved.find((query) => query.id === savedId));
  const [selected, setSelected] = useState('');
  const [view, setView] = useState<'results' | 'plan'>('results');
  const [isNaming, setIsNaming] = useState(false);
  const schemas = useSchemas(session);
  const names = JSON.stringify(session.tables.map((table) => table.name));
  const tables = useMemo(() => {
    const columns = new Map(schemas?.map((schema) => [schema.tableName, schema.columns.map((column) => column.name)]));
    return Object.fromEntries((JSON.parse(names) as string[]).map((name) => [name, columns.get(name) ?? []]));
  }, [names, schemas]);

  const change = (part: Partial<QueryTab>) => patchTab<QueryTab>(session.key, tab.id, part);
  const text = selected.trim() ? selected : sql;
  const canRun = session.online && !isRunning && text.trim() !== '';
  const run = (isPlan = false) => {
    if (!canRun) return;
    setView(isPlan ? 'plan' : 'results');
    void runQuery(session.key, tab.id, text, isPlan);
  };
  const showPlan = () => {
    setView('plan');
    // The plan of what gave these rows, even if the text changed since then
    if (!plan && session.online && !isRunning) void runQuery(session.key, tab.id, result?.sql ?? text, true);
  };
  const format = async () => {
    try {
      const formatter = await import('sql-formatter');
      change({ sql: formatter.format(sql, { language: 'sqlite' }) });
    } catch {
      notify('This SQL has an error, so it was not formatted', true);
    }
  };
  const canSave = sql.trim() !== '' && saved?.sql !== sql;
  const save = () => {
    if (!canSave) return;
    if (!saved) {
      setIsNaming(true);
      return;
    }
    changeSaved(saved.id, { sql });
    notify('Query saved');
  };
  useSaveAction(save);

  return (
    <>
      <div className="tools">
        <span className="split">
          <button className="btn primary" disabled={!canRun} title={shortcut('↵')} onClick={() => run()}>
            <PlayIcon weight="fill" /> {isRunning ? 'Running' : 'Run'}
          </button>
          <Dropdown
            entries={[
              { label: selected.trim() ? 'Run selection' : 'Run query', icon: PlayIcon, hint: shortcut('↵'), isDisabled: !canRun, onSelect: () => run() },
              { label: 'Explain plan', icon: TreeStructureIcon, isDisabled: !canRun, onSelect: () => run(true) },
            ]}
            trigger={
              <button className="btn primary icon" aria-label="Run options">
                <CaretDownIcon className="small-icon" />
              </button>
            }
          />
        </span>
        {selected.trim() && <span className="dim">Only the selected text runs</span>}
        <span className="spacer" />
        <button className="btn" disabled={sql.trim() === ''} onClick={() => void format()}>
          <MagicWandIcon /> Format
        </button>
        <button className="btn" disabled={!canSave} title={shortcut('S')} onClick={save}>
          <BookmarkSimpleIcon /> Save
        </button>
      </div>
      <SqlEditor value={sql} tables={tables} onChange={(next) => change({ sql: next })} onSelect={setSelected} onRun={() => run()} />
      {error && (
        <div className="banner" role="alert">
          <WarningIcon /> {error}
        </div>
      )}
      {(result || plan) && (
        <div className="tools">
          <div className="segments" role="tablist" aria-label="Answer">
            <button role="tab" aria-selected={view === 'results'} onClick={() => setView('results')}>
              <RowsIcon /> Results
            </button>
            <button role="tab" aria-selected={view === 'plan'} onClick={showPlan}>
              <TreeStructureIcon /> Plan
            </button>
          </div>
          {result && view === 'results' && (
            <>
              <span className="dim">
                {result.rows.length < result.rowCount && `First ${result.rows.length.toLocaleString()} of `}
                {rowsText(result.rowCount)} in {result.executionTimeMs} ms
              </span>
              <span className="spacer" />
              <ExportMenu name={saved?.name ?? 'query'} result={result} />
            </>
          )}
        </div>
      )}
      {view === 'plan' && plan ? (
        <div className="page">
          <Plan steps={buildPlan(plan.rows)} />
        </div>
      ) : result && view === 'results' ? (
        <Results key={`${result.sql} ${result.columns.join()}`} result={result} />
      ) : (
        !error && (
          <div className="empty">
            <RowsIcon />
            <span>{isRunning ? 'Running' : 'The answer shows up here'}</span>
          </div>
        )
      )}
      {isNaming && (
        <NameWindow
          title="Save query"
          name={tab.name === 'Query' ? '' : tab.name}
          onDone={(name) => change({ name, savedId: saveQuery(name, sql).id })}
          onClose={() => setIsNaming(false)}
        />
      )}
    </>
  );
}

function ExportMenu({ name, result }: { name: string; result: QueryResult }) {
  const text = (format: CopyFormat) => copyAs(format, '', result.columns, result.rows, true);
  const save = async (format: CopyFormat) => {
    try {
      if (await bridge.saveText(`${name.replace(/[/\\:]/g, '-')}.${format}`, text(format))) notify(`${rowsText(result.rows.length)} exported`);
    } catch (error) {
      notify(String(error), true);
    }
  };
  return (
    <Dropdown
      entries={[
        { label: 'CSV', icon: FileCsvIcon, onSelect: () => void save('csv') },
        { label: 'JSON', icon: BracketsCurlyIcon, onSelect: () => void save('json') },
        'line',
        { label: 'Copy as CSV', icon: CopyIcon, onSelect: () => void copy(text('csv')) },
        { label: 'Copy as JSON', icon: CopyIcon, onSelect: () => void copy(text('json')) },
      ]}
      trigger={
        <button className="btn" disabled={result.rows.length === 0}>
          <DownloadSimpleIcon /> Export
        </button>
      }
    />
  );
}

const NO_ROWS = { schema: null, milliseconds: 0, error: null, isLoading: false, isStale: false, show: () => {}, loaded: () => [] };

function Results({ result }: { result: QueryResult }) {
  const [tab, setTab] = useState<TableTab>({
    kind: 'table', id: 0, table: 'Results', view: 'data', sort: null, filters: [], hidden: [], widths: {}, cursor: null, picked: {},
  });
  const columns = useMemo(
    () =>
      result.columns.map((name): GridColumn => {
        const first = result.rows.find((row) => row[name] !== null && row[name] !== undefined)?.[name];
        const isNumber = typeof first === 'number';
        const kind = name === '_status' ? 'sync' : isNumber ? 'number' : 'text';
        return { name, kind, type: isNumber ? 'number' : 'string', optional: true, editable: false, target: null };
      }),
    [result],
  );
  const rows = useMemo(() => {
    const { sort } = tab;
    if (!sort) return result.rows;
    const sign = sort.direction === 'ASC' ? 1 : -1;
    return [...result.rows].sort((a, b) => sign * compare(a[sort.column], b[sort.column]));
  }, [result, tab.sort]);
  const cursorRow = tab.cursor && rows[tab.cursor.row];

  if (result.columns.length === 0) {
    return (
      <div className="empty">
        <RowsIcon />
        <h2>Done</h2>
        <span>This query gave no rows.</span>
      </div>
    );
  }
  return (
    <div className="body">
      <Grid
        tab={tab}
        rows={{ ...NO_ROWS, columns: result.columns, total: rows.length, rowAt: (index) => rows[index] }}
        columns={columns.filter((column) => !tab.hidden.includes(column.name))}
        editOf={() => undefined}
        editing={null}
        recordId={() => null}
        menu={
          cursorRow && tab.cursor
            ? [
                { label: 'Copy value', icon: CopyIcon, onSelect: () => void copy(toText(cursorRow[tab.cursor!.column])) },
                { label: 'Copy row as JSON', icon: BracketsCurlyIcon, onSelect: () => void copy(copyAs('json', '', result.columns, [cursorRow])) },
              ]
            : [{ title: 'Choose a cell' }]
        }
        onChange={(part) => setTab((current) => ({ ...current, ...('sort' in part && { cursor: null }), ...part }))}
        onStartEdit={() => {}}
        onFinishEdit={() => {}}
        onCancelEdit={() => {}}
        onDelete={() => {}}
      />
    </div>
  );
}

/** The order of SQLite: NULL, then numbers, then text. */
function compare(a: unknown, b: unknown): number {
  const rank = (value: unknown) => (value === null || value === undefined ? 0 : typeof value === 'number' ? 1 : 2);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (typeof a === 'number') return a - (b as number);
  const [first, second] = [toText(a), toText(b)];
  return first < second ? -1 : first > second ? 1 : 0;
}

function Plan({ steps }: { steps: PlanStep[] }) {
  return (
    <ul className="plan">
      {steps.map((step) => (
        <li key={step.id}>
          {/* A full scan is what usually makes a query slow */}
          <span className={`mono${/^SCAN/.test(step.detail) ? ' count' : ''}`}>{step.detail}</span>
          {step.children.length > 0 && <Plan steps={step.children} />}
        </li>
      ))}
    </ul>
  );
}
