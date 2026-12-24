// Databasport i minnet för prov som kör den verkliga koden. Okända villkor stoppar provet.
import { randomUUID } from 'node:crypto'
export type Row = Record<string, unknown>
type State = { rows: Record<string, Row[]> }

const read = (row: Row, column: string) => {
  const [name, key] = column.split('->>')
  return key ? (row[name] as Row | undefined)?.[key] : row[name]
}

class Query {
  private operation: 'select' | 'update' | 'insert' = 'select'
  private patch: Row = {}
  private one = false
  private head = false
  private maximum = Infinity
  private sort: { column: string; ascending: boolean } | null = null
  private filters: Array<(row: Row) => boolean> = []
  constructor(private readonly state: State, private readonly table: string) {}
  select(_columns?: string, options?: { head?: boolean }) { if (options?.head) this.head = true; return this }
  limit(value: number) { this.maximum = value; return this }
  order(column: string, options?: { ascending?: boolean }) { this.sort ??= { column, ascending: options?.ascending !== false }; return this }
  eq(column: string, value: unknown) { this.filters.push(row => read(row, column) === value); return this }
  neq(column: string, value: unknown) { this.filters.push(row => read(row, column) !== value); return this }
  is(column: string, value: unknown) { this.filters.push(row => (read(row, column) ?? null) === value); return this }
  in(column: string, values: unknown[]) { this.filters.push(row => values.includes(read(row, column))); return this }
  not(column: string, operator: string, value: string) {
    if (operator !== 'in') throw Error(`Okänt villkor ${operator}`)
    const values = value.replace(/[()"]/g, '').split(',')
    this.filters.push(row => !values.includes(String(read(row, column))))
    return this
  }
  or(value: string) {
    const alternatives = value.split(',').map(clause => {
      const match = /^(\w+)\.(eq|neq|is)\.([\w-]+)$/.exec(clause)
      if (!match) throw Error(`Okänt villkor ${clause}`)
      const [, column, operator, expected] = match
      return (row: Row) => {
        const own = read(row, column) ?? null
        if (operator === 'is') return own === null && expected === 'null'
        return own !== null && (String(own) === expected) === (operator === 'eq')
      }
    })
    this.filters.push(row => alternatives.some(matches => matches(row)))
    return this
  }
  contains(column: string, value: Row) {
    this.filters.push(row => Object.entries(value).every(([key, own]) => (read(row, column) as Row)[key] === own))
    return this
  }
  update(patch: Row) { this.operation = 'update'; this.patch = patch; return this }
  insert(patch: Row) { this.operation = 'insert'; this.patch = patch; return this }
  upsert(patch: Row) { return this.insert(patch) }
  single() { this.one = true; return this }
  maybeSingle() { this.one = true; return this }
  then(done: (value: unknown) => unknown, failed?: (reason: unknown) => unknown) {
    return Promise.resolve().then(() => {
      const rows = this.state.rows[this.table] ??= []
      let found: Row[]
      if (this.operation === 'insert') {
        found = [{ id: randomUUID(), ...structuredClone(this.patch) }]
        // customer_operation_jobs_active_idempotency_uidx
        const active = (row: Row) => ['queued', 'running', 'waiting_response'].includes(String(row.status))
        if (this.table === 'customer_operation_jobs' && active(found[0]) && rows.some(row => active(row)
          && ['company_id', 'job_type', 'idempotency_key'].every(key => row[key] === found[0][key]))) return { data: null, error: { code: '23505' } }
        rows.push(found[0])
      } else {
        found = rows.filter(row => this.filters.every(filter => filter(row)))
        const { sort } = this
        if (sort) found.sort((a, b) => String(a[sort.column] ?? '').localeCompare(String(b[sort.column] ?? '')) * (sort.ascending ? 1 : -1))
        found = found.slice(0, this.maximum)
        if (this.operation === 'update') for (const row of found) Object.assign(row, structuredClone(this.patch))
      }
      if (this.head) return { data: null, count: found.length, error: null }
      return { data: structuredClone(this.one ? found[0] ?? null : found), error: null }
    }).then(done, failed)
  }
}

export const memoryTable = (state: State) => (table: string) => new Query(state, table)
