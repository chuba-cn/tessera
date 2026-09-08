import { Prisma } from '../../generated/prisma/client';

// A plain SQL identifier: letters, digits, underscores, not starting with a digit. Every
// identifier this function interpolates (the table name, the unique column, and every column
// name in `row`) is checked against this before it ever reaches a query string, turning the
// "must never be user-controlled input" rule below from a comment into something that actually
// throws if violated, rather than relying on every future caller reading the comment first.
const SAFE_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

function assertSafeIdentifier(value: string, label: string): void {
  if (!SAFE_IDENTIFIER.test(value)) {
    throw new Error(`claimOnce: "${value}" is not a safe SQL identifier for ${label}`);
  }
}

/**
 * Atomically claims a natural-key slot in a ledger-style table by inserting a full row. The
 * second call for the same unique-column value is a no-op (returns false), not a duplicate row or
 * a thrown constraint error. See docs/adrs/0007-idempotency.md for why this pattern exists instead
 * of a client-supplied key.
 *
 * `uniqueColumn` must already have a real unique index or constraint on it. `ON CONFLICT`
 * targeting a column with no such constraint fails with a distinct Postgres error (42P10), not a
 * silent no-op. `row` must not be empty; an empty column/value list is not valid SQL.
 *
 * `tableName` and `uniqueColumn` must never be user-controlled input. They're interpolated
 * directly into the SQL as identifiers (not values), always literal strings supplied by the
 * calling code, never derived from a request body. `uniqueColumn` (and every key in `row`) is the
 * real database column name, which may differ from the Prisma model's field name. Check the
 * schema's `@map` if the field is defined with one; don't assume camelCase matches the column.
 */
export async function claimOnce(
  tx: Prisma.TransactionClient,
  tableName: string,
  uniqueColumn: string,
  row: Record<string, unknown>,
): Promise<boolean> {
  const columns = Object.keys(row);
  if (columns.length === 0) {
    throw new Error('claimOnce: row must have at least one column, got an empty object');
  }

  assertSafeIdentifier(tableName, 'tableName');
  assertSafeIdentifier(uniqueColumn, 'uniqueColumn');
  for (const column of columns) {
    assertSafeIdentifier(column, `a key in row ("${column}")`);
  }

  const placeholders = columns.map((_, index) => `$${index + 1}`);
  const columnList = columns.map((column) => `"${column}"`).join(', ');
  const result = await tx.$executeRawUnsafe(
    `INSERT INTO "${tableName}" (${columnList}) VALUES (${placeholders.join(', ')}) ON CONFLICT ("${uniqueColumn}") DO NOTHING`,
    ...Object.values(row),
  );
  return result === 1;
}
