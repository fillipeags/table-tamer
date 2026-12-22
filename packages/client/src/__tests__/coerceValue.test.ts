import { describe, it, expect } from 'vitest';
import { coerceValue } from '../coerceValue';

const num = { name: 'km', type: 'number' };
const bool = { name: 'done', type: 'boolean' };
const text = { name: 'title', type: 'string' };

describe('coerceValue', () => {
  it.each([
    [num, '9', 9],
    [num, ' 1.5 ', 1.5],
    [num, 7, 7],
    [num, true, 1],
    [{ ...num, isOptional: true }, null, null],
    [bool, '1', true],
    [bool, 'TRUE', true],
    [bool, 1, true],
    [bool, true, true],
    [bool, 'false', false],
    [bool, '0', false],
    [bool, 0, false],
    [text, 9, '9'],
    [text, '', ''],
    [text, { a: 1 }, '{"a":1}'],
    [undefined, 'x', 'x'],
    [undefined, 3, 3],
    [undefined, null, null],
    [undefined, true, true],
    [undefined, { a: 1 }, '{"a":1}'],
  ])('%j with %j becomes %j', (column, value, expected) => {
    expect(coerceValue(column, value)).toBe(expected);
  });

  it.each([
    [num, 'abc'],
    [num, ''],
    [num, null],
    [num, undefined],
    [num, 'Infinity'],
    [bool, 'talvez'],
    [bool, 2],
    [bool, null],
    [text, null],
  ])('%j rejects %j with the column name', (column, value) => {
    expect(() => coerceValue(column, value)).toThrow(column.name);
  });
});
