// Minimal PostgREST-shaped service client over PGlite, so that the real callers run
// against real SQL. Every statement runs as service_role (BYPASSRLS, as on the platform),
// values are typed by the target column and rows are returned as PostgREST JSON.
import type { PGlite } from '@electric-sql/pglite'

type Result = { data: unknown; error: { code?: string; message: string } | null; count: number | null; status: number }
export type SqlFault = (statement: { kind: 'select' | 'insert' | 'update' | 'delete' | 'rpc'; target: string }) => void

const ident = (name: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`unsupported identifier ${name}`)
  return `"${name}"`
}
/** PostgREST tillåter citerade värden i or(). */
const unquoted = (value: string) => /^"[^"\\]*"$/.test(value) ? value.slice(1, -1) : value
const failure = (error: unknown): Result => ({
  data: null, count: null, status: 400,
  error: { code: (error as { code?: string }).code, message: (error as Error).message },
})

export async function prepareServiceRole(db: PGlite) {
  await db.exec('alter role service_role bypassrls; grant usage on schema public, extensions, auth to service_role;')
}

async function asService<T>(db: PGlite, sql: string, params: unknown[]): Promise<T[]> {
  return db.transaction(async tx => {
    await tx.exec('set local role service_role')
    return (await tx.query<T>(sql, params)).rows
  })
}

class Query implements PromiseLike<Result> {
  private kind: 'select' | 'insert' | 'update' | 'delete' = 'select'
  private columns = '*'
  private returning = false
  private values: Record<string, unknown>[] = []
  private conflict: { columns: string[]; ignore: boolean } | null = null
  private filters: string[] = []
  private params: unknown[] = []
  private orders: string[] = []
  private window: { offset: number; limit: number } | null = null
  private one: 'single' | 'maybe' | null = null
  private wantCount = false
  private head = false
  private readonly embeds: Record<string, string> = { ediel_mailboxes: 'mailbox_id' }

  constructor(private readonly db: PGlite, private readonly table: string, private readonly fault?: SqlFault) {}

  select(columns = '*', options?: { count?: string; head?: boolean }) {
    this.columns = columns
    if (this.kind !== 'select') this.returning = true
    this.wantCount = Boolean(options?.count)
    this.head = options?.head === true
    return this
  }
  insert(values: Record<string, unknown> | Record<string, unknown>[]) { this.kind = 'insert'; this.values = [values].flat(); return this }
  upsert(values: Record<string, unknown> | Record<string, unknown>[], options: { onConflict: string; ignoreDuplicates?: boolean }) {
    this.insert(values)
    this.conflict = { columns: options.onConflict.split(','), ignore: options.ignoreDuplicates === true }
    return this
  }
  update(values: Record<string, unknown>) { this.kind = 'update'; this.values = [values]; return this }
  delete() { this.kind = 'delete'; return this }

  private bind(value: unknown) { this.params.push(value); return `$${this.params.length}` }
  private left(column: string) {
    const path = /^([a-z_][a-z0-9_]*)((?:->[A-Za-z_]+)*)->>([A-Za-z_]+)$/.exec(column)
    return path ? `${ident(path[1])}${path[2].replace(/->([A-Za-z_]+)/g, " -> '$1'")} ->> '${path[3]}'` : ident(column)
  }
  private right(column: string, value: unknown) {
    if (column.includes('->>')) return this.bind(value === null ? null : String(value))
    // PostgREST läser ett filtervärde mot en jsonb-kolumn som JSON, inte som text.
    if (this.table === 'grid_owner_information_requests' && column === 'metadata' && typeof value === 'string') {
      return `${this.bind(value)}::jsonb`
    }
    if (column.endsWith('_payload') && typeof value === 'string') value = JSON.parse(value)
    return `(jsonb_populate_record(null::public.${ident(this.table)}, ${this.bind(JSON.stringify({ [column]: value }))}::jsonb)).${ident(column)}`
  }
  private compare(column: string, operator: string, value: unknown) {
    this.filters.push(`${this.left(column)} ${operator} ${this.right(column, value)}`)
    return this
  }
  eq(column: string, value: unknown) { return this.compare(column, '=', value) }
  neq(column: string, value: unknown) { return this.compare(column, '<>', value) }
  lt(column: string, value: unknown) { return this.compare(column, '<', value) }
  lte(column: string, value: unknown) { return this.compare(column, '<=', value) }
  gt(column: string, value: unknown) { return this.compare(column, '>', value) }
  gte(column: string, value: unknown) { return this.compare(column, '>=', value) }
  in(column: string, values: readonly unknown[]) {
    this.filters.push(values.length ? `(${values.map(value => `${this.left(column)} = ${this.right(column, value)}`).join(' or ')})` : 'false')
    return this
  }
  is(column: string, value: null | boolean) { this.filters.push(`${this.left(column)} is ${value === null ? 'null' : String(value)}`); return this }
  not(column: string, operator: string, value: string | null) {
    if (operator === 'in' && /^\([^()]*\)$/.test(String(value))) {
      this.filters.push(String(value).slice(1, -1).split(',').map(item => `${this.left(column)} <> ${this.right(column, unquoted(item))}`).join(' and '))
      return this
    }
    if (operator !== 'is' || value !== null) throw new Error('unsupported not filter')
    this.filters.push(`${this.left(column)} is not null`)
    return this
  }
  private condition(expression: string): string {
    const group = /^(and|or)\((.*)\)$/.exec(expression)
    if (group) return `(${this.conditions(group[2]).join(` ${group[1]} `)})`
    const list = /^([a-z_][a-z0-9_]*)\.in\.\(([^()]*)\)$/.exec(expression)
    if (list) return list[2] ? `(${list[2].split(',').map(value => `${this.left(list[1])} = ${this.right(list[1], unquoted(value))}`).join(' or ')})` : 'false'
    const outside = /^([a-z_][a-z0-9_]*)\.not\.in\.\(([^()]*)\)$/.exec(expression)
    if (outside) return `(${outside[2].split(',').map(value => `${this.left(outside[1])} <> ${this.right(outside[1], unquoted(value))}`).join(' and ')})`
    const search = /^([a-z_][a-z0-9_]*)\.ilike\.(.*)$/.exec(expression)
    if (search) return `${this.left(search[1])} ilike ${this.bind(unquoted(search[2]).replaceAll('*', '%'))}`
    const present = /^([a-z_][a-z0-9_]*)\.not\.is\.null$/.exec(expression)
    if (present) return `${this.left(present[1])} is not null`
    const match = /^([a-z_][a-z0-9_]*(?:->>[A-Za-z_]+)?)\.(is|eq|neq|gt|gte|lt|lte)\.(.*)$/.exec(expression)
    if (!match) throw new Error(`unsupported filter ${expression}`)
    const [, column, operator, value] = match
    if (operator === 'is') return `${this.left(column)} is ${['null', 'true', 'false'].includes(value) ? value : (() => { throw new Error(`unsupported is ${value}`) })()}`
    return `${this.left(column)} ${{ eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }[operator]} ${this.right(column, unquoted(value))}`
  }
  private conditions(expression: string): string[] {
    const parts: string[] = []
    let depth = 0, start = 0
    for (let index = 0; index <= expression.length; index += 1) {
      const character = expression[index]
      if (character === '(') depth += 1
      else if (character === ')') depth -= 1
      else if ((character === ',' && depth === 0) || character === undefined) { parts.push(expression.slice(start, index)); start = index + 1 }
    }
    return parts.map(part => this.condition(part))
  }
  or(expression: string) { this.filters.push(`(${this.conditions(expression).join(' or ')})`); return this }
  like(column: string, pattern: string) { this.filters.push(`${this.left(column)} like ${this.bind(pattern)}`); return this }
  ilike(column: string, pattern: string) { this.filters.push(`${this.left(column)} ilike ${this.bind(pattern)}`); return this }
  contains(column: string, value: Record<string, unknown>) { this.filters.push(`${ident(column)} @> ${this.bind(JSON.stringify(value))}::jsonb`); return this }
  order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }) {
    this.orders.push(`${this.left(column)} ${options?.ascending === false ? 'desc' : 'asc'} nulls ${options?.nullsFirst ? 'first' : 'last'}`)
    return this
  }
  limit(limit: number) { this.window = { offset: this.window?.offset ?? 0, limit }; return this }
  range(from: number, to: number) { this.window = { offset: from, limit: to - from + 1 }; return this }
  single() { this.one = 'single'; return this }
  maybeSingle() { this.one = 'maybe'; return this }
  returns() { return this }
  abortSignal() { return this }
  throwOnError() {
    const run = () => this.run().then(result => { if (result.error) throw Object.assign(new Error(result.error.message), result.error); return result })
    return { then: <A, B>(ok?: (value: Result) => A | PromiseLike<A>, bad?: (reason: unknown) => B | PromiseLike<B>) => run().then(ok, bad) }
  }

  private projection() {
    const target = ident(this.table)
    return (this.columns.match(/[^,(]+(?:\([^)]*\))?/g) ?? []).map(raw => {
      const column = raw.trim()
      if (column === '*') return `${target}.*`
      const path = /^([a-z_]+):([a-z_][a-z0-9_]*)(->>?)([A-Za-z_]+)$/.exec(column)
      if (path) return `${target}.${ident(path[2])} ${path[3]} '${path[4]}' as ${ident(path[1])}`
      // Embedded parent, for example ediel_mailboxes(*): resolved by the single foreign key.
      const embedded = /^([a-z_]+)\(([^)]*)\)$/.exec(column)
      if (!embedded) return `${target}.${ident(column)}`
      const key = this.embeds[embedded[1]]
      if (!key) throw new Error(`unsupported embedded relation ${embedded[1]}`)
      const inner = embedded[2] === '*' ? '*' : embedded[2].split(',').map(name => ident(name.trim())).join(', ')
      return `(select to_jsonb(e) from (select ${inner} from public.${ident(embedded[1])} p where p.id = ${target}.${ident(key)}) e) as ${ident(embedded[1])}`
    }).join(', ')
  }
  private statement() {
    const target = `public.${ident(this.table)}`
    const where = this.filters.length ? ` where ${this.filters.join(' and ')}` : ''
    if (this.kind === 'select') {
      return `select ${this.projection()} from ${target}${where}${this.orders.length ? ` order by ${this.orders.join(', ')}` : ''}${
        this.window ? ` limit ${this.window.limit} offset ${this.window.offset}` : ''}`
    }
    const keys = [...new Set(this.values.flatMap(row => Object.keys(row).filter(key => row[key] !== undefined)))]
    const columns = keys.map(ident).join(', ')
    const returning = ` returning ${this.projection()}`
    if (this.kind === 'delete') return `delete from ${target}${where}${returning}`
    const insertSource = () => `select ${columns} from jsonb_populate_recordset(null::${target}, ${this.bind(JSON.stringify(this.values))}::jsonb)`
    if (this.kind === 'update') return `update ${target} set (${columns}) = row(${keys.map(key => `(select ${ident(key)} from jsonb_populate_recordset(null::${target}, ${this.bind(JSON.stringify(this.values))}::jsonb))`).join(', ')})${where}${returning}`
    const conflict = this.conflict
      ? ` on conflict (${this.conflict.columns.map(ident).join(', ')}) ${this.conflict.ignore ? 'do nothing'
        : `do update set ${keys.map(key => `${ident(key)} = excluded.${ident(key)}`).join(', ')}`}` : ''
    return `insert into ${target} (${columns}) ${insertSource()}${conflict}${returning}`
  }

  private async run(): Promise<Result> {
    try {
      this.fault?.({ kind: this.kind, target: this.table })
      const sql = this.statement()
      const rows = this.kind === 'select'
        ? await asService<{ row: unknown }>(this.db, `select to_jsonb(q) as row from (${sql}) q`, this.params)
        : await asService<{ row: unknown }>(this.db, `with q as (${sql}) select to_jsonb(q) as row from q`, this.params)
      const data = rows.map(entry => entry.row)
      const count = this.wantCount ? data.length : null
      if (this.head) return { data: null, error: null, count, status: 200 }
      if (this.kind !== 'select' && !this.returning) return { data: null, error: null, count, status: 204 }
      if (this.one) {
        if (data.length > 1 || (this.one === 'single' && data.length !== 1)) return failure(Object.assign(new Error('JSON object requested, multiple (or no) rows returned'), { code: 'PGRST116' }))
        return { data: data[0] ?? null, error: null, count, status: 200 }
      }
      return { data, error: null, count, status: 200 }
    } catch (error) { return failure(error) }
  }
  then<A = Result, B = never>(ok?: ((value: Result) => A | PromiseLike<A>) | null, bad?: ((reason: unknown) => B | PromiseLike<B>) | null) {
    return this.run().then(ok, bad)
  }
}

export function pgliteServiceClient(database: () => PGlite, options: { fault?: SqlFault } = {}) {
  return {
    from: (table: string) => new Query(database(), table, options.fault),
    async rpc(name: string, args: Record<string, unknown> = {}): Promise<Result> {
      const db = database()
      try {
        options.fault?.({ kind: 'rpc', target: name })
        const { rows } = await db.query<{ names: string[]; types: string[]; set: boolean }>(`select p.proargnames names, p.proretset "set",
          array(select format_type(t.oid, null) from unnest(p.proargtypes) with ordinality a(oid, ord) join pg_type t on t.oid = a.oid order by a.ord) types
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1`, [name])
        const fn = rows.find(row => Object.keys(args).every(key => row.names?.includes(key))) ?? rows[0]
        if (!fn) return failure(Object.assign(new Error(`Could not find the function public.${name}`), { code: 'PGRST202' }))
        const keys = Object.keys(args)
        const call = `public.${ident(name)}(${keys.map((key, index) => `${ident(key)} => $${index + 1}::${fn.types[fn.names.indexOf(key)]}`).join(', ')})`
        // En lista till jsonb skickas som JSON, som PostgREST gör. Drivrutinen pg gör annars om den till en SQL-array.
        const json = (key: string) => /^jsonb?$/.test(fn.types[fn.names.indexOf(key)])
        const params = keys.map(key => args[key] !== null && typeof args[key] === 'object' && (!Array.isArray(args[key]) || json(key)) ? JSON.stringify(args[key]) : args[key])
        const result = fn.set
          ? await asService<{ value: unknown }>(db, `select to_jsonb(q) as value from ${call} q`, params)
          : await asService<{ value: unknown }>(db, `select to_jsonb(${call}) as value`, params)
        return { data: fn.set ? result.map(row => row.value) : result[0]?.value ?? null, error: null, count: null, status: 200 }
      } catch (error) { return failure(error) }
    },
  }
}
