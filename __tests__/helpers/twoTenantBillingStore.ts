// Two-tenant billing store: a filter-evaluating in-memory stand-in for the
// supabase-js service client. Every filter the app adds (eq/in/is/gt) is
// applied to the stored rows, so a missing company filter is observable. The
// store records every row it hands back to the app (`exposed`) and every row an
// update changes (`writes`), so a test can assert that no tenant A row crossed
// the client boundary and that no tenant A row was written.
// Grammar outside this set fails loudly instead of silently matching.

export type Row = Record<string, unknown>
export type RpcResult = { data: unknown; error: { code: string; message: string } | null }
export type RpcHandler = (name: string, args: Row, store: TwoTenantBillingStore) => RpcResult | Promise<RpcResult>

type Predicate = (row: Row) => boolean

function clone<T>(value: T): T {
  return value === undefined ? value : JSON.parse(JSON.stringify(value)) as T
}

function equals(stored: unknown, wanted: unknown) {
  if (stored === null || stored === undefined || wanted === null || wanted === undefined) return false
  // PostgREST compares a jsonb column with its JSON text.
  if (typeof stored === 'object') return JSON.stringify(stored) === (typeof wanted === 'string' ? wanted : JSON.stringify(wanted))
  return String(stored) === String(wanted)
}

export class TwoTenantBillingStore {
  tables: Record<string, Row[]>
  exposed: Array<{ table: string; row: Row }> = []
  writes: Array<{ table: string; id: unknown; companyId: unknown; patch: Row }> = []
  rpcCalls: Array<{ name: string; args: Row }> = []

  constructor(tables: Record<string, Row[]>, private readonly rpcHandler: RpcHandler) {
    this.tables = clone(tables)
  }

  rows(table: string): Row[] {
    const rows = this.tables[table]
    if (!rows) throw new Error(`Unexpected table ${table}`)
    return rows
  }

  /** Company ids of every row handed back to the app. */
  exposedCompanies(): unknown[] {
    return this.exposed.map(entry => entry.row.company_id)
  }

  client() {
    return {
      from: (table: string) => new Query(this, table),
      rpc: async (name: string, args: Row = {}) => {
        this.rpcCalls.push({ name, args: clone(args) })
        return this.rpcHandler(name, args, this)
      },
    }
  }
}

class Query implements PromiseLike<{ data: unknown; error: unknown; count: number | null }> {
  private predicates: Predicate[] = []
  private embeds: string[] = []
  private ordering: Array<{ column: string; ascending: boolean }> = []
  private window: { from: number; to: number } | null = null
  private cap: number | null = null
  private patch: Row | null = null
  private returning = false
  private counting = false
  private mode: 'many' | 'single' | 'maybeSingle' = 'many'

  constructor(private readonly store: TwoTenantBillingStore, private readonly table: string) {
    store.rows(table)
  }

  select(columns = '*', options?: { count?: string; head?: boolean }) {
    if (options?.head) throw new Error('head selects are not modelled')
    if (options?.count) this.counting = true
    if (this.patch) this.returning = true
    for (const match of columns.matchAll(/([a-z_]+)\(/g)) this.embeds.push(match[1])
    return this
  }
  update(patch: Row) { this.patch = clone(patch); return this }
  eq(column: string, value: unknown) { this.predicates.push(row => equals(row[column], value)); return this }
  in(column: string, values: unknown[]) { this.predicates.push(row => values.some(value => equals(row[column], value))); return this }
  is(column: string, value: null) {
    if (value !== null) throw new Error(`is(${column}) only models null`)
    this.predicates.push(row => row[column] === null || row[column] === undefined)
    return this
  }
  gt(column: string, value: unknown) { this.predicates.push(row => String(row[column]) > String(value)); return this }
  order(column: string, options?: { ascending?: boolean }) { this.ordering.push({ column, ascending: options?.ascending !== false }); return this }
  limit(count: number) { this.cap = count; return this }
  range(from: number, to: number) { this.window = { from, to }; return this }
  single() { this.mode = 'single'; return this }
  maybeSingle() { this.mode = 'maybeSingle'; return this }

  private run() {
    const matched = this.store.rows(this.table).filter(row => this.predicates.every(test => test(row)))
    if (this.patch) {
      for (const row of matched) {
        Object.assign(row, clone(this.patch))
        this.store.writes.push({ table: this.table, id: row.id, companyId: row.company_id, patch: clone(this.patch) })
      }
      if (!this.returning) return { data: null, error: null, count: null }
    }
    const sorted = [...matched]
    for (const { column, ascending } of [...this.ordering].reverse()) {
      sorted.sort((a, b) => (String(a[column]) < String(b[column]) ? -1 : String(a[column]) > String(b[column]) ? 1 : 0) * (ascending ? 1 : -1))
    }
    let page = this.window ? sorted.slice(this.window.from, this.window.to + 1) : sorted
    if (this.cap !== null) page = page.slice(0, this.cap)
    const out = page.map(row => {
      const copy = clone(row)
      for (const embed of this.embeds) {
        if (embed !== 'companies') throw new Error(`Embed ${embed} is not modelled`)
        copy.companies = clone(this.store.rows('companies').find(company => company.id === row.company_id) ?? null)
      }
      return copy
    })
    const count = this.counting ? matched.length : null
    if (this.mode !== 'many') {
      if (out.length > 1 || (this.mode === 'single' && out.length === 0)) {
        return { data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' }, count }
      }
      for (const row of out) this.store.exposed.push({ table: this.table, row })
      return { data: out[0] ?? null, error: null, count }
    }
    for (const row of out) this.store.exposed.push({ table: this.table, row })
    return { data: out, error: null, count }
  }

  then<T1 = { data: unknown; error: unknown; count: number | null }, T2 = never>(
    onfulfilled?: ((value: { data: unknown; error: unknown; count: number | null }) => T1 | PromiseLike<T1>) | null,
    onrejected?: ((reason: unknown) => T2 | PromiseLike<T2>) | null,
  ): PromiseLike<T1 | T2> {
    return Promise.resolve().then(() => this.run()).then(onfulfilled, onrejected)
  }
}
