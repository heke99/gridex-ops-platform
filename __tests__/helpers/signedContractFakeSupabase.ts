// A real supabase-js client over an in-memory PostgREST/Storage fake, for the
// signed-contract archive, copy and portal tests (QB23). Every read is filtered
// by the query's own parameters, so a missing company or customer filter shows
// up as a cross-tenant row. Unknown tables, RPCs and buckets throw.
import { createClient } from '@supabase/supabase-js'

type Row = Record<string, unknown>

export const fake = {
  tables: {} as Record<string, Row[]>,
  objects: new Map<string, Buffer>(),
  storageReads: [] as string[],
  rpcs: [] as Array<{ name: string; args: Row }>,
  reads: [] as Array<{ table: string; query: string }>,
  inserts: [] as Array<{ table: string; row: Row }>,
  /** Tables whose (company_id, idempotency_key) pair is unique, as communication_logs. */
  uniqueIdempotency: new Set(['communication_logs']),
  nextId: 1,
  reset(tables: Record<string, Row[]>) {
    this.tables = Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, rows.map((row) => ({ ...row }))]))
    this.objects = new Map()
    this.storageReads = []
    this.rpcs = []
    this.reads = []
    this.inserts = []
    this.nextId = 1
  },
}

const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })

function parseList(value: string): string[] {
  return value.slice(1, -1).split(',').map((item) => item.replace(/^"|"$/g, ''))
}

function matches(row: Row, field: string, expression: string): boolean {
  if (expression.startsWith('not.')) return !matches(row, field, expression.slice(4))
  const dot = expression.indexOf('.')
  const operator = expression.slice(0, dot)
  const value = expression.slice(dot + 1)
  if (operator === 'is') return value === 'null' ? row[field] == null : String(row[field]) === value
  if (row[field] == null) return false
  if (operator === 'eq') return String(row[field]) === value
  if (operator === 'neq') return String(row[field]) !== value
  if (operator === 'in') return parseList(value).includes(String(row[field]))
  throw new Error(`Unexpected filter ${field}=${expression}`)
}

function filterRows(rows: Row[], params: URLSearchParams): Row[] {
  let out = [...rows]
  for (const [field, expression] of params) {
    if (['select', 'order', 'limit', 'offset', 'columns', 'on_conflict'].includes(field)) continue
    out = out.filter((row) => matches(row, field, expression))
  }
  const order = params.get('order')
  if (order) {
    const [column, direction] = order.split(',')[0].split('.')
    out.sort((a, b) => String(a[column] ?? '').localeCompare(String(b[column] ?? '')) * (direction === 'desc' ? -1 : 1))
  }
  const limit = params.get('limit')
  if (limit) out = out.slice(0, Number(limit))
  return out
}

function project(rows: Row[], select: string | null): Row[] {
  if (!select || select === '*') return rows
  const fields = select.split(',').map((field) => field.trim()).filter(Boolean)
  return rows.map((row) => Object.fromEntries(fields.map((field) => [field, row[field] ?? null])))
}

function wantsObject(init?: RequestInit): boolean {
  const headers = new Headers(init?.headers)
  return (headers.get('accept') ?? '').includes('vnd.pgrst.object')
}

function retentionReply(args: Row) {
  return {
    status: 'not_tombstoned', companyId: args.p_company_id, retentionClass: args.p_retention_class, targetId: args.p_target_id,
    customerId: '00000000-0000-4000-8000-00000000c0de', authorizesProviderEntry: false,
  }
}

async function handle(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input))
  const method = (init?.method ?? 'GET').toUpperCase()
  if (url.pathname.includes('/storage/v1/object/')) {
    const key = decodeURIComponent(url.pathname.split('/storage/v1/object/')[1]).replace(/^authenticated\//, '')
    fake.storageReads.push(key)
    const bytes = fake.objects.get(key)
    if (!bytes) return reply({ statusCode: '404', error: 'not_found', message: 'Object not found' }, 400)
    return new Response(new Uint8Array(bytes), { status: 200, headers: { 'content-type': 'application/pdf' } })
  }
  const resource = url.pathname.split('/').at(-1)!
  if (url.pathname.includes('/rpc/')) {
    const args = JSON.parse(String(init?.body ?? '{}')) as Row
    fake.rpcs.push({ name: resource, args })
    if (resource === 'ediel_require_customer_record_available_v1') return reply(retentionReply(args))
    if (resource === 'ediel_require_contract_records_available_v1') return reply(null)
    throw new Error(`Unexpected RPC: ${resource}`)
  }
  if (!Object.hasOwn(fake.tables, resource)) throw new Error(`Unexpected table: ${resource} (${method})`)
  const table = fake.tables[resource]
  if (method === 'GET' || method === 'HEAD') {
    fake.reads.push({ table: resource, query: url.search })
    const rows = project(filterRows(table, url.searchParams), url.searchParams.get('select'))
    if (wantsObject(init)) return rows.length === 1 ? reply(rows[0]) : reply({ code: 'PGRST116', message: 'not single' }, 406)
    return reply(rows)
  }
  if (method === 'POST') {
    const body = JSON.parse(String(init?.body ?? '{}')) as Row | Row[]
    const created: Row[] = []
    for (const value of Array.isArray(body) ? body : [body]) {
      if (fake.uniqueIdempotency.has(resource) && value.idempotency_key
        && table.some((row) => row.company_id === value.company_id && row.idempotency_key === value.idempotency_key)) {
        return reply({ code: '23505', message: `duplicate key value violates unique constraint "${resource}_company_idempotency_key_uidx"` }, 409)
      }
      const row = { id: `${resource}-${fake.nextId++}`, created_at: new Date().toISOString(), ...value }
      table.push(row)
      fake.inserts.push({ table: resource, row })
      created.push(row)
    }
    const rows = project(created, url.searchParams.get('select'))
    return wantsObject(init) ? reply(rows[0]) : reply(rows, 201)
  }
  if (method === 'PATCH') {
    const values = JSON.parse(String(init?.body ?? '{}')) as Row
    const hit = filterRows(table, url.searchParams)
    for (const row of hit) Object.assign(row, values)
    const rows = project(hit, url.searchParams.get('select'))
    if (wantsObject(init)) return rows.length === 1 ? reply(rows[0]) : reply({ code: 'PGRST116', message: 'not single' }, 406)
    return reply(rows)
  }
  throw new Error(`Unexpected ${method} ${resource}`)
}

export function fakeSupabaseClient() {
  return createClient('http://127.0.0.1:54321', 'synthetic-unit-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: handle },
  })
}
