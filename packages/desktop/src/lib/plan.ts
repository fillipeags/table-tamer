import type { Row } from './values';

export interface PlanStep {
  id: number;
  detail: string;
  children: PlanStep[];
}

/** The rows of `EXPLAIN QUERY PLAN` as a tree. */
export function buildPlan(rows: Row[]): PlanStep[] {
  const steps = new Map(rows.map((row) => [Number(row.id), { id: Number(row.id), detail: String(row.detail), children: [] as PlanStep[] }]));
  const roots: PlanStep[] = [];
  for (const row of rows) {
    const step = steps.get(Number(row.id))!;
    const parent = steps.get(Number(row.parent));
    (parent && parent !== step ? parent.children : roots).push(step);
  }
  return roots;
}
