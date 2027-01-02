/** For display only. Do not use partial rows to authorise an action, calculate
 * a charge, establish uniqueness, advance a cursor or replace a stored set. */
type RowReader<T> = {
  safeParse(input: unknown): { success: true; data: T } | { success: false }
}

export function readListRows<T>(source: string, rows: unknown, schema: RowReader<T>): T[] {
  // Callers supply a fixed label. Never include a record or a parser error.
  const list = /^[a-zA-Z][a-zA-Z0-9._-]{0,80}$/.test(source) ? source : 'unknown'
  if (!Array.isArray(rows)) {
    console.error('gridex_list_invalid_response', { list })
    throw new Error('gridex_list_invalid_response')
  }
  const accepted: T[] = []
  for (const row of rows) {
    const result = schema.safeParse(row)
    if (result.success) accepted.push(result.data)
  }
  const rejected = rows.length - accepted.length
  if (rejected) console.error('gridex_list_rows_rejected', { list, rejected, total: rows.length })
  return accepted
}
