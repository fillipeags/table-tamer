export interface CoercibleColumn {
  name: string;
  type: string;
  isOptional?: boolean;
}

function toText(value: unknown): string {
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function toNumber(value: unknown): number | undefined {
  const isEmptyText = typeof value === 'string' && value.trim() === '';
  const parsed = isEmptyText ? NaN : Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function toBoolean(value: unknown): boolean | undefined {
  const text = String(value).trim().toLowerCase();
  if (text === 'true' || text === '1') return true;
  if (text === 'false' || text === '0') return false;
  return undefined;
}

/**
 * Converts an edited value to the type that the column declares, so that a
 * number typed in the desktop app is not stored as text.
 * Without a column (table outside the schema) the value keeps its own type.
 */
export function coerceValue(
  column: CoercibleColumn | undefined,
  value: unknown,
): string | number | boolean | null {
  if (!column) {
    if (value === null || value === undefined) return null;
    return typeof value === 'number' || typeof value === 'boolean' ? value : toText(value);
  }

  if (value === null || value === undefined) {
    if (column.isOptional) return null;
    throw new Error(`Column "${column.name}" does not accept null`);
  }

  if (column.type === 'string') return toText(value);

  const converted = column.type === 'number' ? toNumber(value) : toBoolean(value);
  if (converted === undefined) {
    throw new Error(`Column "${column.name}" expects a ${column.type}, got "${toText(value)}"`);
  }
  return converted;
}
