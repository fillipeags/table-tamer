import { describe, expect, it } from 'vitest';
import type { Schema } from '../generated/Schema';
import { copyAs, display, gridColumns, isSame, linkedTable, parse, prettyJson } from '../lib/values';

const schema: Schema = {
  tableName: 'items',
  primaryKey: null,
  columns: [
    ['id', 'string'],
    ['title', 'string'],
    ['km', 'number'],
    ['done', 'boolean'],
    ['road_id', 'string'],
    ['created_at', 'number'],
  ].map(([name, type]) => ({ name, type, isOptional: name === 'title', isIndexed: false })),
};
const names = ['id', '_status', 'title', 'km', 'done', 'road_id', 'created_at'];
const columns = gridColumns(names, schema, ['items', 'roads']);
const column = (name: string) => columns.find((item) => item.name === name)!;

describe('columns', () => {
  it('knows what each column is', () => {
    expect(columns.map((item) => item.kind)).toEqual([
      'key', 'sync', 'text', 'number', 'boolean', 'link', 'date',
    ]);
    expect(columns.filter((item) => !item.editable).map((item) => item.name)).toEqual(['id', '_status']);
    expect(column('road_id').target).toBe('roads');
  });

  it('finds the plural of a linked table', () => {
    expect(linkedTable('company_id', ['companies'])).toBe('companies');
    expect(linkedTable('box_id', ['boxes'])).toBe('boxes');
    expect(linkedTable('external_id', ['roads'])).toBeNull();
    expect(linkedTable('paid', ['pas'])).toBeNull();
  });

  it('does not edit rows that cannot be told apart', () => {
    const noKey = { ...schema, columns: schema.columns.slice(1) };
    expect(gridColumns(['title'], noKey, [])[0].editable).toBe(false);
    const own = { ...noKey, primaryKey: 'title' };
    expect(gridColumns(['title', 'km'], own, []).map((item) => item.editable)).toEqual([false, true]);
  });
});

describe('values', () => {
  it('reads what was typed', () => {
    expect(parse('9.5', column('km'))).toEqual({ ok: true, value: 9.5 });
    for (const text of ['', ' ', 'abc', 'Infinity']) expect(parse(text, column('km')).ok).toBe(false);
    expect(parse('TRUE', column('done'))).toEqual({ ok: true, value: true });
    expect(parse('yes', column('done')).ok).toBe(false);
    expect(parse('', column('title'))).toEqual({ ok: true, value: '' });
  });

  it('shows and compares stored booleans', () => {
    expect(display(1, column('done'))).toBe('true');
    expect(display(1, column('km'))).toBe('1');
    expect(display(null, column('done'))).toBe('NULL');
    expect(isSame(true, 1)).toBe(true);
    expect(isSame(0, false)).toBe(true);
    expect(isSame(null, '')).toBe(false);
    expect(isSame('1', 1)).toBe(false);
  });

  it('formats only objects and lists as JSON', () => {
    expect(prettyJson('{"a":1}')).toBe('{\n  "a": 1\n}');
    for (const value of ['123', '{half', null, 5]) expect(prettyJson(value)).toBeNull();
  });

  it('copies records', () => {
    const row = { id: 'a', title: 'O\'Brien, "x"', km: null, extra: 1 };
    const picked = ['id', 'title', 'km'];
    expect(copyAs('csv', 'items', picked, [row])).toBe('id,title,km\na,"O\'Brien, ""x""",');
    expect(copyAs('sql', 'items', picked, [row])).toBe(
      `INSERT INTO "items" ("id", "title", "km") VALUES ('a', 'O''Brien, "x"', NULL);`,
    );
    expect(JSON.parse(copyAs('json', 'items', picked, [row]))).toEqual({ id: 'a', title: row.title, km: null });
    expect(JSON.parse(copyAs('json', 'items', picked, [row, row]))).toHaveLength(2);
  });
});
