import type { Column } from '../generated/Column';
import type { Schema } from '../generated/Schema';

export type Value = unknown;
export type Row = Record<string, Value>;

/** How a column is shown. `type` in the schema only knows string, number and boolean. */
export type Kind = 'key' | 'sync' | 'link' | 'date' | 'number' | 'boolean' | 'text';

export interface GridColumn {
  name: string;
  kind: Kind;
  type: string;
  optional: boolean;
  editable: boolean;
  /** The table that a link points to. */
  target: string | null;
}

const SYNC_COLUMNS = new Set(['_status', '_changed']);
/** 2001 to 2100, in milliseconds. */
const DATES = { from: 978_307_200_000, to: 4_102_444_800_000 };

/** `road_id` points to `roads`, `company_id` to `companies`, if that table exists. */
export function linkedTable(column: string, tables: string[]): string | null {
  if (!column.endsWith('_id')) return null;
  const name = column.slice(0, -3);
  const plurals = [`${name}s`, `${name}es`, name.replace(/y$/, 'ies'), name];
  return plurals.find((plural) => tables.includes(plural)) ?? null;
}

/** The clients leave `_status` and `_changed` out of the schema, so the rows complete it. */
export function gridColumns(names: string[], schema: Schema, tables: string[]): GridColumn[] {
  const primaryKey = primaryKeyOf(schema);
  const known = new Map(schema.columns.map((column) => [column.name, column]));
  return names.map((name) => {
    const column = known.get(name);
    const target = linkedTable(name, tables);
    const isFixed = name === primaryKey || SYNC_COLUMNS.has(name);
    return {
      name,
      kind: kindOf(name, column, primaryKey, target),
      type: column?.type ?? 'string',
      optional: column?.isOptional ?? true,
      editable: !isFixed && primaryKey !== null,
      target,
    };
  });
}

function kindOf(
  name: string,
  column: Column | undefined,
  primaryKey: string | null,
  target: string | null,
): Kind {
  if (name === primaryKey) return 'key';
  if (SYNC_COLUMNS.has(name)) return 'sync';
  if (target) return 'link';
  if (column?.type === 'number') return /(_at|_on|_date)$/.test(name) ? 'date' : 'number';
  return column?.type === 'boolean' ? 'boolean' : 'text';
}

/** The column that identifies a row, or null when rows cannot be told apart. */
export function primaryKeyOf(schema: Schema): string | null {
  if (schema.primaryKey) return schema.primaryKey;
  return schema.columns.some((column) => column.name === 'id') ? 'id' : null;
}

export function isBlank(value: Value): boolean {
  return value === null || value === undefined;
}

/** The clients send this in place of binary data. Written back, it would replace the data. */
export const isPlaceholder = (value: Value) => typeof value === 'string' && /^\[BLOB: \d+ bytes\]$/.test(value);

/** The value as it is typed and copied. */
export function toText(value: Value): string {
  if (isBlank(value)) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/** Booleans are stored as 0 and 1. */
export function display(value: Value, column: GridColumn): string {
  if (isBlank(value)) return 'NULL';
  if (column.kind === 'boolean' && (value === 0 || value === 1)) return value ? 'true' : 'false';
  return toText(value);
}

export function dateText(value: Value): string | null {
  if (typeof value !== 'number' || value < DATES.from || value > DATES.to) return null;
  return new Date(value).toLocaleString();
}

/** Text that holds an object or a list, formatted. Plain numbers and words are not JSON here. */
export function prettyJson(value: Value): string | null {
  if (typeof value === 'object' && value !== null) return JSON.stringify(value, null, 2);
  if (typeof value !== 'string' || !/^\s*[[{]/.test(value)) return null;
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    return null;
  }
}

const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

export type Parsed = { ok: true; value: Value } | { ok: false; error: string };

/** Reads what was typed as the column's type. */
export function parse(text: string, column: GridColumn): Parsed {
  if (column.type === 'number') {
    const number = Number(text);
    if (!DECIMAL.test(text.trim()) || !Number.isFinite(number)) return { ok: false, error: 'Type a number' };
    if (Number.isInteger(number) && !Number.isSafeInteger(number)) return { ok: false, error: 'This number is too big to be kept exactly' };
    return { ok: true, value: number };
  }
  if (column.type === 'boolean') {
    const word = text.trim().toLowerCase();
    if (word === 'true' || word === '1') return { ok: true, value: true };
    if (word === 'false' || word === '0') return { ok: true, value: false };
    return { ok: false, error: 'Type true or false' };
  }
  return { ok: true, value: text };
}

export function isSame(a: Value, b: Value): boolean {
  if (typeof a === 'boolean') return isSame(Number(a), b);
  if (typeof b === 'boolean') return isSame(a, Number(b));
  return a === b || (isBlank(a) && isBlank(b));
}

export type CopyFormat = 'csv' | 'json' | 'sql';

/** One row is copied as a JSON object, unless `isList` asks for a list anyway. */
export function copyAs(format: CopyFormat, table: string, columns: string[], rows: Row[], isList = false): string {
  if (format === 'json') {
    const picked = rows.map((row) =>
      Object.fromEntries(columns.map((name) => [name, row[name] ?? null])),
    );
    return JSON.stringify(picked.length === 1 && !isList ? picked[0] : picked, null, 2);
  }
  if (format === 'csv') {
    const line = (cells: string[]) => cells.map(csvCell).join(',');
    return [line(columns), ...rows.map((row) => line(columns.map((name) => toText(row[name]))))].join('\n');
  }
  const names = columns.map(sqlName).join(', ');
  return rows
    .map((row) => {
      const values = columns.map((name) => sqlValue(row[name])).join(', ');
      return `INSERT INTO ${sqlName(table)} (${names}) VALUES (${values});`;
    })
    .join('\n');
}

function csvCell(text: string): string {
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function sqlName(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

function sqlValue(value: Value): string {
  if (isBlank(value)) return 'NULL';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? '1' : '0';
  return `'${toText(value).replaceAll("'", "''")}'`;
}
