export type SqlKind = 'read' | 'write';

/** PRAGMAs that only read when called without an argument. */
const READ_PRAGMAS = new Set([
  'database_list', 'compile_options', 'user_version', 'schema_version', 'page_count',
  'page_size', 'freelist_count', 'journal_mode', 'table_list', 'integrity_check', 'quick_check',
  'foreign_keys', 'foreign_key_check', 'encoding', 'cache_size', 'synchronous', 'auto_vacuum',
  'application_id', 'data_version', 'collation_list', 'function_list',
]);

/** PRAGMAs whose parenthesized argument selects what to read. */
const READ_PRAGMAS_WITH_ARGUMENT = new Set([
  'table_info', 'table_xinfo', 'table_list', 'index_list', 'index_info', 'index_xinfo',
  'foreign_key_list', 'foreign_key_check', 'integrity_check', 'quick_check',
]);

const COMMENT_OR_QUOTED =
  /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]/g;

/** Drops comments and replaces quoted text, so that only SQL words are left. */
function stripCommentsAndQuotes(sql: string): string {
  return sql.replace(
    COMMENT_OR_QUOTED,
    (match) => (match.startsWith('--') || match.startsWith('/*') ? ' ' : ' q '),
  );
}

function removeParentheses(sql: string): string {
  let result = sql;
  let previous: string;
  do {
    previous = result;
    result = result.replace(/\([^()]*\)/g, ' ');
  } while (result !== previous);
  return result;
}

function isPragmaRead(statement: string): boolean {
  const match = statement.match(/^pragma\s+(?:\w+\s*\.\s*)?(\w+)\s*(\([^()]*\))?$/);
  if (!match) return false;
  return (match[2] ? READ_PRAGMAS_WITH_ARGUMENT : READ_PRAGMAS).has(match[1]);
}

/** `pragma_x` is the table form of `PRAGMA x`, and a few of them write. */
function hasUnknownPragmaFunction(sql: string): boolean {
  const withoutComments = sql.replace(COMMENT_OR_QUOTED, (match) =>
    /^(--|\/\*)/.test(match) ? ' ' : match,
  );
  // The name can be in any kind of quotes. Single quotes are text, except where a table goes
  const withoutText = withoutComments.replace(COMMENT_OR_QUOTED, (match, offset: number) => {
    const isTable = /(\b(from|join|in)|[,.])\s*$/i.test(withoutComments.slice(0, offset));
    return match.startsWith("'") && !isTable ? ' ' : match;
  });
  const names = [...withoutText.matchAll(/\bpragma_(\w+)/gi)].map((match) => match[1].toLowerCase());
  return names.some((name) => !READ_PRAGMAS.has(name) && !READ_PRAGMAS_WITH_ARGUMENT.has(name));
}

function isStatementRead(statement: string): boolean {
  // SQLite applies some PRAGMAs while preparing them, so EXPLAIN does not make them harmless
  if (/^explain\b.*\bpragma\b/s.test(statement)) return false;
  // `$name(...)` is a single variable for SQLite, and may hide quotes from the rules here
  if (/[$@#:][\w$:]*\(/.test(statement)) return false;
  if (/^(select|values|explain)\b/.test(statement)) return true;
  if (/^pragma\b/.test(statement)) return isPragmaRead(statement);
  if (/^with\b/.test(statement)) {
    // The CTE bodies are inside parentheses: the first verb outside them is the real statement
    const verb = removeParentheses(statement).match(/\b(select|values|insert|update|delete|replace)\b/);
    return verb?.[1] === 'select' || verb?.[1] === 'values';
  }
  return false;
}

/** Tells whether the SQL runs a PRAGMA, which can return rows even when it writes. */
export function isPragma(sql: string): boolean {
  return /^\s*(explain\b.*)?\bpragma\b/is.test(stripCommentsAndQuotes(sql));
}

/** Tells whether the SQL only reads. Anything unknown counts as a write. */
export function sqlKind(sql: string): SqlKind {
  if (hasUnknownPragmaFunction(sql)) return 'write';

  const statements = stripCommentsAndQuotes(sql)
    .toLowerCase()
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean);
  return statements.length > 0 && statements.every(isStatementRead) ? 'read' : 'write';
}
