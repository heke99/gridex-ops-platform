// A small in-memory database behind the supabase-js query builder, for flow tests
// where only the database and the network are simulated. Filters are evaluated for
// real, so a query that forgets the company or the customer sees the wrong rows.
import { randomUUID } from 'node:crypto'

export type MemoryRow = Record<string, unknown>
type Predicate = (row: MemoryRow) => boolean
type Rpc = (args: MemoryRow) => unknown

const jsonText = (value: unknown): unknown => value && typeof value === 'object'
  ? JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item)
  : value
/** Equality as Postgres sees it, also for a jsonb column compared with JSON text. */
function same(a: unknown, b: unknown): boolean {
  if ((a ?? null) === (b ?? null)) return true
  if (a == null || b == null) return false
  if (typeof a === 'object' && typeof b === 'string') { try { return jsonText(a) === jsonText(JSON.parse(b)) } catch { return false } }
  return String(jsonText(a)) === String(jsonText(b))
}

function valueAt(row: MemoryRow, column: string): unknown {
  return column.split(/->>?/).reduce<unknown>((value, key) => (value && typeof value === 'object' ? (value as MemoryRow)[key] : undefined), row)
}

function compare(operator: string, column: string, raw: unknown): Predicate {
  switch (operator) {
    case 'eq': return (row) => same(valueAt(row, column), raw) && raw !== null
    case 'neq': return (row) => valueAt(row, column) != null && !same(valueAt(row, column), raw)
    case 'is': return (row) => raw === null || raw === 'null' ? valueAt(row, column) == null : String(valueAt(row, column)) === String(raw)
    case 'in': return (row) => {
      const list = Array.isArray(raw) ? raw : String(raw).replace(/^\(|\)$/g, '').split(',').map((item) => item.replace(/^"|"$/g, ''))
      return list.some((item) => valueAt(row, column) != null && same(valueAt(row, column), item))
    }
    case 'gt': return (row) => valueAt(row, column) != null && String(valueAt(row, column)) > String(raw)
    case 'gte': return (row) => valueAt(row, column) != null && String(valueAt(row, column)) >= String(raw)
    case 'lt': return (row) => valueAt(row, column) != null && String(valueAt(row, column)) < String(raw)
    case 'lte': return (row) => valueAt(row, column) != null && String(valueAt(row, column)) <= String(raw)
    case 'like': case 'ilike': return (row) => new RegExp(`^${String(raw).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`, 'i').test(String(valueAt(row, column) ?? ''))
    default: throw new Error(`memorySupabase: unsupported operator ${operator}`)
  }
}

function splitTop(expression: string): string[] {
  const parts: string[] = []
  let depth = 0, current = ''
  for (const char of expression) {
    if (char === '(') depth += 1
    if (char === ')') depth -= 1
    if (char === ',' && depth === 0) { parts.push(current); current = '' } else current += char
  }
  return [...parts, current].filter(Boolean)
}

function parseCondition(expression: string): Predicate {
  const group = expression.match(/^(and|or)\((.*)\)$/)
  if (group) {
    const inner = splitTop(group[2]).map(parseCondition)
    return group[1] === 'and' ? (row) => inner.every((item) => item(row)) : (row) => inner.some((item) => item(row))
  }
  const [column, first, ...parts] = expression.split('.')
  // PostgREST values with reserved characters are quoted.
  const value = parts.join('.')
  const rest = [value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1).replace(/\\(.)/g, '$1') : value]
  if (first === 'not') {
    const inner = compare(parts[0], column, parts.slice(1).join('.'))
    return (row) => !inner(row)
  }
  return compare(first, column, rest[0])
}

export function createMemorySupabase(input: { rpc?: Record<string, Rpc>; missingRpc?: Rpc } = {}) {
  const tables: Record<string, MemoryRow[]> = {}
  const rows = (table: string) => (tables[table] ??= [])
  const files = new Map<string, Uint8Array>()
  const rpcCalls: Array<{ name: string; args: MemoryRow }> = []

  function from(table: string) {
    const predicates: Predicate[] = []
    const orders: Array<{ column: string; ascending: boolean }> = []
    let limit: number | null = null, head = false, counting = false, mode: 'many' | 'maybe' | 'one' = 'many'
    let write: { kind: 'insert' | 'update' | 'upsert' | 'delete'; payload?: unknown; conflict?: string } | null = null
    const run = () => {
      const now = new Date().toISOString()
      let result: MemoryRow[]
      if (write?.kind === 'insert' || write?.kind === 'upsert') {
        const conflict = write.conflict?.split(',') ?? ['id']
        result = (Array.isArray(write.payload) ? write.payload : [write.payload]).map((item) => {
          const values = JSON.parse(JSON.stringify(item ?? {})) as MemoryRow
          const existing = write?.kind === 'upsert' ? rows(table).find((row) => conflict.every((key) => values[key] != null && same(row[key], values[key]))) : undefined
          if (existing) return Object.assign(existing, values)
          const row = { id: randomUUID(), created_at: now, updated_at: now, ...values }
          rows(table).push(row)
          return row
        })
      } else {
        result = rows(table).filter((row) => predicates.every((item) => item(row)))
        if (write?.kind === 'update') for (const row of result) Object.assign(row, JSON.parse(JSON.stringify(write.payload ?? {})))
        if (write?.kind === 'delete') tables[table] = rows(table).filter((row) => !result.includes(row))
      }
      for (const { column, ascending } of [...orders].reverse()) {
        result = [...result].sort((a, b) => String(valueAt(a, column) ?? '').localeCompare(String(valueAt(b, column) ?? '')) * (ascending ? 1 : -1))
      }
      const count = counting ? result.length : null
      if (limit !== null) result = result.slice(0, limit)
      const data = result.map((row) => ({ ...row }))
      if (head) return { data: null, error: null, count }
      if (mode === 'many') return { data, error: null, count }
      if (data.length > 1) return { data: null, error: { code: 'PGRST116', message: 'multiple rows' }, count }
      if (mode === 'one' && data.length === 0) return { data: null, error: { code: 'PGRST116', message: 'no rows' }, count }
      return { data: data[0] ?? null, error: null, count }
    }
    const filter = (operator: string) => (column: string, value: unknown) => { predicates.push(compare(operator, column, value)); return query }
    const query: Record<string, unknown> = {
      select: (_columns?: string, options?: { count?: string; head?: boolean }) => { counting ||= Boolean(options?.count); head ||= Boolean(options?.head); return query },
      insert: (payload: unknown) => { write = { kind: 'insert', payload }; return query },
      update: (payload: unknown) => { write = { kind: 'update', payload }; return query },
      upsert: (payload: unknown, options?: { onConflict?: string }) => { write = { kind: 'upsert', payload, conflict: options?.onConflict }; return query },
      delete: () => { write = { kind: 'delete' }; return query },
      not: (column: string, operator: string, value: unknown) => { const inner = compare(operator, column, value); predicates.push((row) => !inner(row)); return query },
      or: (expression: string) => { predicates.push(parseCondition(`or(${expression})`)); return query },
      filter: (column: string, operator: string, value: unknown) => filter(operator)(column, value),
      match: (values: MemoryRow) => { for (const [key, value] of Object.entries(values)) predicates.push(compare('eq', key, value)); return query },
      contains: (column: string, value: unknown) => {
        predicates.push((row) => {
          const stored = valueAt(row, column)
          if (Array.isArray(value)) return Array.isArray(stored) && value.every((item) => stored.includes(item))
          return Object.entries((value ?? {}) as MemoryRow).every(([key, item]) => same((stored as MemoryRow | null)?.[key], item))
        })
        return query
      },
      order: (column: string, options?: { ascending?: boolean }) => { orders.push({ column, ascending: options?.ascending !== false }); return query },
      limit: (value: number) => { limit = value; return query },
      range: (start: number, end: number) => { limit = end - start + 1; return query },
      abortSignal: () => query,
      returns: () => query,
      maybeSingle: () => { mode = 'maybe'; return query },
      single: () => { mode = 'one'; return query },
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve().then(run).then(resolve, reject),
    }
    for (const operator of ['eq', 'neq', 'is', 'in', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike']) query[operator] = filter(operator)
    return query
  }

  const client = {
    from,
    schema: () => client,
    rpc: (name: string, args: MemoryRow = {}) => {
      rpcCalls.push({ name, args })
      const handler = input.rpc?.[name] ?? input.missingRpc
      const result = Promise.resolve().then(() => handler
        ? { data: handler(args), error: null }
        : { data: null, error: { code: 'PGRST202', message: `rpc ${name} is not simulated` } })
      return Object.assign(result, { maybeSingle: () => result, single: () => result, abortSignal: () => result })
    },
    storage: { from: () => ({
      upload: async (path: string, body: Blob | Uint8Array, options?: { upsert?: boolean }) => {
        if (files.has(path) && !options?.upsert) return { data: null, error: { statusCode: '409', message: 'The resource already exists' } }
        files.set(path, body instanceof Blob ? new Uint8Array(await body.arrayBuffer()) : new Uint8Array(body))
        return { data: { path }, error: null }
      },
      download: async (path: string) => files.has(path) ? { data: new Blob([files.get(path)! as BlobPart]), error: null } : { data: null, error: { statusCode: '404', message: 'Object not found' } },
      remove: async () => ({ data: [], error: null }),
      createSignedUrl: async () => ({ data: { signedUrl: 'https://example.invalid/file' }, error: null }),
    }) },
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
  }
  return { client, tables, rows, rpcCalls, files }
}
