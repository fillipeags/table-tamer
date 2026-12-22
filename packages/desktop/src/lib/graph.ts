import type { Link } from '../state/relations';

export const NODE_WIDTH = 220;
const COLUMN_GAP = 130;
const ROW_GAP = 28;
/** A taller column continues in another one beside it. */
const MAX_COLUMN_HEIGHT = 1600;

export type Positions = Record<string, { x: number; y: number }>;
type HeightOf = (table: string) => number;

/** The table in the center, what it points to on the left and what points to it on the right. */
export function layoutAround(table: string, links: Link[], heightOf: HeightOf): Positions {
  const left = new Set(links.filter((link) => link.from === table && link.to !== table).map((link) => link.to));
  const right = new Set(links.filter((link) => link.to === table && link.from !== table && !left.has(link.from)).map((link) => link.from));
  return place([[...left], [table], [...right]], heightOf);
}

/** Every table to the right of the ones it points to. Tables without links come last. */
export function layoutAll(tables: string[], links: Link[], heightOf: HeightOf): Positions {
  const targets = new Map<string, string[]>();
  const linked = new Set<string>();
  for (const { from, to } of links) {
    if (from === to) continue;
    targets.set(from, [...(targets.get(from) ?? []), to]);
    linked.add(from).add(to);
  }
  const levels = new Map<string, number>();
  const levelOf = (table: string): number => {
    const known = levels.get(table);
    if (known !== undefined) return known;
    levels.set(table, 0); // Stops at a circle
    const level = Math.max(-1, ...(targets.get(table) ?? []).map(levelOf)) + 1;
    levels.set(table, level);
    return level;
  };
  const columns: string[][] = [];
  for (const table of tables) if (linked.has(table)) (columns[levelOf(table)] ??= []).push(table);
  columns.push(tables.filter((table) => !linked.has(table)));
  return place(columns.filter((column) => column?.length > 0), heightOf);
}

function place(columns: string[][], heightOf: HeightOf): Positions {
  const at: Positions = {};
  let x = 0;
  for (const column of columns.flatMap((tables) => split(tables, heightOf))) {
    const total = column.reduce((sum, table) => sum + heightOf(table) + ROW_GAP, -ROW_GAP);
    let y = -total / 2;
    for (const table of column) {
      at[table] = { x, y };
      y += heightOf(table) + ROW_GAP;
    }
    x += NODE_WIDTH + COLUMN_GAP;
  }
  return at;
}

function split(tables: string[], heightOf: HeightOf): string[][] {
  const columns: string[][] = [];
  let height = Infinity;
  for (const table of tables) {
    const next = heightOf(table) + ROW_GAP;
    if (height + next > MAX_COLUMN_HEIGHT) {
      columns.push([]);
      height = 0;
    }
    columns.at(-1)!.push(table);
    height += next;
  }
  return columns;
}
