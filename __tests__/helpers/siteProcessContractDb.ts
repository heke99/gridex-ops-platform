/**
 * Test-only PostgREST-like fake for the customer site process context. Every
 * filter the code sends (eq, neq, in, is, or, order, limit, range) is applied,
 * so tenant scoping and the row cap behave as they would against PostgREST.
 */
import { postgrestOr, sortRows } from './postgrestOrFilter'

type Row = Record<string, unknown>
type Order = { column: string; ascending: boolean; nullsFirst?: boolean }

export type FakeDb = {
  rows: Record<string, Row[]>
  calls: Array<{ table: string; filters: string[] }>
  rpc: Array<{ name: string; args: Record<string, unknown> }>
  updates: Array<{ table: string; values: Row }>
}

export function createFakeDb(): FakeDb {
  return { rows: {}, calls: [], rpc: [], updates: [] }
}

function sameValue(actual: unknown, expected: unknown): boolean {
  if (actual === null || actual === undefined) return false
  return String(actual).toLowerCase() === String(expected).toLowerCase()
}

export function fakeSupabaseService(db: FakeDb) {
  function builder(table: string) {
    const predicates: Array<(row: Row) => boolean> = []
    const orders: Order[] = []
    const filters: string[] = []
    let limit: number | null = null
    let offset = 0
    let update: Row | null = null
    db.calls.push({ table, filters })

    const run = () => {
      const all = db.rows[table] ?? []
      const matched = sortRows(all.filter((row) => predicates.every((predicate) => predicate(row))), orders)
      if (update) {
        db.updates.push({ table, values: update })
        return { data: null, error: null }
      }
      const end = limit === null ? undefined : offset + limit
      return { data: matched.slice(offset, end), error: null }
    }

    const chain: Record<string, unknown> = {
      select: () => chain,
      update: (values: Row) => {
        update = values
        return chain
      },
      eq: (column: string, value: unknown) => {
        filters.push(`${column}=eq.${String(value)}`)
        predicates.push((row) => sameValue(row[column], value))
        return chain
      },
      neq: (column: string, value: unknown) => {
        filters.push(`${column}=neq.${String(value)}`)
        predicates.push((row) => !sameValue(row[column], value))
        return chain
      },
      in: (column: string, values: unknown[]) => {
        filters.push(`${column}=in.(${values.join(',')})`)
        predicates.push((row) => values.some((value) => sameValue(row[column], value)))
        return chain
      },
      is: (column: string, value: unknown) => {
        filters.push(`${column}=is.${String(value)}`)
        predicates.push((row) => (value === null ? row[column] === null || row[column] === undefined : row[column] === value))
        return chain
      },
      or: (expression: string) => {
        filters.push(`or=(${expression})`)
        const predicate = postgrestOr(expression.toLowerCase())
        predicates.push((row) => predicate(Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === 'string' ? value.toLowerCase() : value]))))
        return chain
      },
      order: (column: string, options?: { ascending?: boolean; nullsFirst?: boolean }) => {
        orders.push({ column, ascending: options?.ascending ?? true, nullsFirst: options?.nullsFirst })
        return chain
      },
      limit: (value: number) => {
        limit = value
        return chain
      },
      range: (from: number, to: number) => {
        offset = from
        limit = to - from + 1
        return chain
      },
      maybeSingle: async () => {
        const result = run()
        const data = result.data as Row[] | null
        if (data && data.length > 1) return { data: null, error: { code: 'PGRST116', message: 'multiple rows returned' } }
        return { data: data?.[0] ?? null, error: null }
      },
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve, reject),
    }
    return chain
  }

  return {
    from: (table: string) => builder(table),
    rpc: async (name: string, args: Record<string, unknown>) => {
      db.rpc.push({ name, args })
      return { data: null, error: null }
    },
  }
}
