// Two-tenant in-memory Data API: a supabase-js shaped `from()` whose filters
// are EVALUATED against the fixture rows of both tenants, so a missing or wrong
// company filter returns the other tenant's rows instead of passing silently.
// Supported grammar: select (with { count: 'exact' }), eq/neq/in/is/lt/lte/gt/gte,
// order, limit, range, maybeSingle, single and await. Any other builder method
// (or, ilike, embeds, writes) throws so an unsupported read cannot pass.
export type Row = Record<string, unknown>
type Op = 'eq' | 'neq' | 'in' | 'is' | 'lt' | 'lte' | 'gt' | 'gte'
export type FakeRead = { table: string; filters: Array<[Op, string, unknown]>; returned: Row[] }

const compare = (left: unknown, right: unknown) => String(left ?? '').localeCompare(String(right ?? ''))
const tests: Record<Op, (value: unknown, expected: unknown) => boolean> = {
  eq: (value, expected) => value !== null && value !== undefined && String(value) === String(expected),
  neq: (value, expected) => value !== null && value !== undefined && String(value) !== String(expected),
  in: (value, expected) => (expected as unknown[]).map(String).includes(String(value)),
  is: (value, expected) => expected === null ? value === null || value === undefined : value === expected,
  lt: (value, expected) => value != null && compare(value, expected) < 0,
  lte: (value, expected) => value != null && compare(value, expected) <= 0,
  gt: (value, expected) => value != null && compare(value, expected) > 0,
  gte: (value, expected) => value != null && compare(value, expected) >= 0,
}

export function twoTenantFrom(tables: () => Record<string, Row[]>, log: FakeRead[]) {
  return function from(table: string) {
    const read: FakeRead = { table, filters: [], returned: [] }
    log.push(read)
    const orders: Array<[string, boolean]> = []
    let start = 0
    let end = Number.POSITIVE_INFINITY
    let counted = false
    const rows = () => {
      const matched = (tables()[table] ?? []).filter(row => read.filters.every(([op, column, value]) => tests[op](row[column], value)))
      for (const [column, ascending] of [...orders].reverse()) {
        matched.sort((a, b) => (ascending ? 1 : -1) * compare(a[column], b[column]))
      }
      return matched
    }
    const respond = (single: 'none' | 'maybe' | 'one') => {
      const all = rows()
      const page = all.slice(start, end + 1)
      if (single !== 'none') {
        if (page.length > 1 || (single === 'one' && page.length === 0)) {
          return { data: null, error: { code: 'PGRST116', message: 'not one row' }, count: null }
        }
        read.returned = page
        return { data: page[0] ?? null, error: null, count: null }
      }
      read.returned = page
      return { data: page, error: null, count: counted ? all.length : null }
    }
    const filter = (op: Op) => (column: string, value: unknown) => { read.filters.push([op, column, value]); return query }
    const query: Record<string, unknown> = {
      select: (_columns?: string, options?: { count?: string }) => { counted = options?.count === 'exact'; return query },
      eq: filter('eq'), neq: filter('neq'), in: filter('in'), is: filter('is'),
      lt: filter('lt'), lte: filter('lte'), gt: filter('gt'), gte: filter('gte'),
      order: (column: string, options?: { ascending?: boolean }) => { orders.push([column, options?.ascending !== false]); return query },
      limit: (count: number) => { end = start + count - 1; return query },
      range: (from: number, to: number) => { start = from; end = to; return query },
      maybeSingle: async () => respond('maybe'),
      single: async () => respond('one'),
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve(respond('none')).then(resolve, reject),
    }
    return new Proxy(query, {
      get(target, key) {
        if (typeof key === 'string' && !(key in target)) throw new Error(`twoTenantFrom(${table}): unsupported builder method ${key}`)
        return target[key as string]
      },
    })
  }
}

/** Ids of every row the fake handed back for a table. */
export const returnedIds = (log: FakeRead[], table?: string) =>
  log.filter(read => !table || read.table === table).flatMap(read => read.returned.map(row => String(row.id)))
