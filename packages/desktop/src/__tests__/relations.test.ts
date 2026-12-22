import { describe, expect, it } from 'vitest';
import { layoutAll, layoutAround } from '../lib/graph';
import { buildPlan } from '../lib/plan';
import { colorsOf } from '../lib/theme';
import { DEFAULT_SETTINGS } from '../state/store';

const link = (from: string, to: string) => ({ from, column: `${to}_id`, to });
const height = () => 100;

describe('graph layout', () => {
  it('puts what a table points to on the left, and what points to it on the right', () => {
    const at = layoutAround('b', [link('b', 'a'), link('c', 'b'), link('d', 'c')], height);
    expect(Object.keys(at).sort()).toEqual(['a', 'b', 'c']);
    expect(at.a.x).toBeLessThan(at.b.x);
    expect(at.b.x).toBeLessThan(at.c.x);
  });

  it('never puts two tables in the same place, even in a circle', () => {
    const tables = ['a', 'b', 'c', 'alone', 'alone2'];
    const at = layoutAll(tables, [link('a', 'b'), link('b', 'c'), link('c', 'a'), link('a', 'a')], height);
    expect(new Set(Object.values(at).map(({ x, y }) => `${x} ${y}`)).size).toBe(tables.length);
  });
});

describe('query plan', () => {
  it('keeps the steps whose parent is not there', () => {
    const [first, second] = buildPlan([{ id: 1, parent: 0, detail: 'A' }, { id: 2, parent: 9, detail: 'B' }, { id: 3, parent: 1, detail: 'C' }]);
    expect(first.children.map((step) => step.detail)).toEqual(['C']);
    expect(second.detail).toBe('B');
  });
});

describe('theme colors', () => {
  it('leaves out a dark background in the light theme', () => {
    const settings = { ...DEFAULT_SETTINGS, background: '#101010' };
    expect(colorsOf(settings, false)['--bg']).toBe('#101010');
    expect(colorsOf(settings, true)['--bg']).toBeNull();
  });
});
