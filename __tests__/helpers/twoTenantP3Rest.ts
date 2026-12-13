// Two-tenant P3 harness: a PostgREST-shaped fetch for the real supabase-js
// client over in-memory tables. Every filter the application sends is
// evaluated (eq/neq/gt/gte/lt/lte/in/is/like, not.<op>, or=/and= groups and
// JSON paths such as metadata->>key); a filter, operator or parameter it does
// not understand fails the request loudly (and is recorded in `unsupported`),
// so a query can never pass because its tenant predicate was ignored.
// select= is not projected (column lists are checked by the real schema
// elsewhere); order, limit, offset and Prefer: count=exact are honoured.
// Writes are recorded and acknowledged, never stored. RPCs go to `rpc`.

export type Row = Record<string, unknown>
export type RestCall = { method: string; table: string; params: Array<[string, string]>; body?: unknown }
export type RestHarness = {
  tables: Record<string, Row[]>
  calls: RestCall[]
  rpcs: Array<{ name: string; args: Row }>
  unsupported: string[]
  rpc: (name: string, args: Row) => unknown
}

export function createRestHarness(): RestHarness {
  return { tables: {}, calls: [], rpcs: [], unsupported: [], rpc: name => { throw new Error(`Unexpected rpc ${name}`) } }
}

function splitTop(input: string): string[] {
  const parts: string[] = []
  let depth = 0
  let current = ''
  for (const char of input) {
    if (char === '(') depth += 1
    if (char === ')') depth -= 1
    if (char === ',' && depth === 0) { parts.push(current); current = ''; continue }
    current += char
  }
  if (current) parts.push(current)
  return parts
}

function read(row: Row, column: string): unknown {
  const path = /^(\w+)->>(\w+)$/.exec(column)
  if (!/^(\w+)(->>\w+)?$/.test(column)) throw new Error(`unsupported column ${column}`)
  if (!path) return row[column]
  const nested = (row[path[1]] as Row | null | undefined)?.[path[2]]
  return nested === undefined || nested === null ? null : typeof nested === 'object' ? JSON.stringify(nested) : String(nested)
}

function compare(actual: unknown, value: string): number {
  const left = typeof actual === 'object' ? JSON.stringify(actual) : String(actual)
  const leftTime = Date.parse(left)
  const rightTime = Date.parse(value)
  if (/^\d{4}-\d{2}-\d{2}/.test(left) && /^\d{4}-\d{2}-\d{2}/.test(value) && Number.isFinite(leftTime) && Number.isFinite(rightTime)) return leftTime - rightTime
  if (typeof actual === 'number' && Number.isFinite(Number(value))) return actual - Number(value)
  return left < value ? -1 : left > value ? 1 : 0
}

function unquote(value: string) { return value.replace(/^"([\s\S]*)"$/, '$1') }

/** Evaluates `op.value` (optionally `not.op.value`) for one column. */
function evaluate(row: Row, column: string, expression: string): boolean {
  if (expression.startsWith('not.')) return !evaluate(row, column, expression.slice(4))
  const dot = expression.indexOf('.')
  if (dot < 0) throw new Error(`unsupported filter ${column}=${expression}`)
  const op = expression.slice(0, dot)
  const value = unquote(expression.slice(dot + 1))
  const actual = read(row, column)
  const present = actual !== null && actual !== undefined
  switch (op) {
    case 'eq': return present && compare(actual, value) === 0
    case 'neq': return present && compare(actual, value) !== 0
    case 'gt': return present && compare(actual, value) > 0
    case 'gte': return present && compare(actual, value) >= 0
    case 'lt': return present && compare(actual, value) < 0
    case 'lte': return present && compare(actual, value) <= 0
    case 'in': {
      if (!/^\(.*\)$/.test(value)) throw new Error(`unsupported in list ${value}`)
      return present && splitTop(value.slice(1, -1)).map(unquote).includes(String(actual))
    }
    case 'is':
      if (value === 'null') return !present
      if (value === 'true' || value === 'false') return actual === (value === 'true')
      throw new Error(`unsupported is.${value}`)
    case 'like': {
      const pattern = likePattern(value)
      return present && pattern.test(String(actual))
    }
    default: throw new Error(`unsupported operator ${op} on ${column}`)
  }
}

/** LIKE pattern to RegExp: % and * match any run, _ one character, a backslash
 * escapes the next character; every other character is matched literally. */
function likePattern(value: string): RegExp {
  let source = ''
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (ch === '\\' && i + 1 < value.length) source += escapeRegExp(value[++i])
    else if (ch === '%' || ch === '*') source += '.*'
    else if (ch === '_') source += '.'
    else source += escapeRegExp(ch)
  }
  return new RegExp(`^${source}$`)
}
const escapeRegExp = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')

/** Evaluates a logical group term such as `col.op.value`, `and(...)`, `or(...)`. */
function term(row: Row, expression: string): boolean {
  const group = /^(not\.)?(and|or)\(([\s\S]*)\)$/.exec(expression)
  if (group) {
    const parts = splitTop(group[3])
    const result = group[2] === 'and' ? parts.every(part => term(row, part)) : parts.some(part => term(row, part))
    return group[1] ? !result : result
  }
  const first = expression.indexOf('.')
  if (first < 0) throw new Error(`unsupported logical term ${expression}`)
  return evaluate(row, expression.slice(0, first), expression.slice(first + 1))
}

function sortRows(rows: Row[], order: string): Row[] {
  const keys = order.split(',').map(part => {
    const [column, ...modifiers] = part.split('.')
    for (const modifier of modifiers) if (!['asc', 'desc', 'nullsfirst', 'nullslast'].includes(modifier)) throw new Error(`unsupported order ${part}`)
    const ascending = !modifiers.includes('desc')
    const nullsFirst = modifiers.includes('nullsfirst') ? true : modifiers.includes('nullslast') ? false : !ascending
    return { column, ascending, nullsFirst }
  })
  return [...rows].sort((a, b) => {
    for (const key of keys) {
      const left = a[key.column], right = b[key.column]
      if (left === right) continue
      if (left === null || left === undefined) return key.nullsFirst ? -1 : 1
      if (right === null || right === undefined) return key.nullsFirst ? 1 : -1
      const result = compare(left, String(right))
      if (result !== 0) return key.ascending ? result : -result
    }
    return 0
  })
}

export function restFetch(harness: () => RestHarness) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const io = harness()
    const url = new URL(input instanceof Request ? input.url : String(input))
    const method = (init?.method ?? 'GET').toUpperCase()
    const path = url.pathname.replace(/^\/rest\/v1\//, '')
    const headers = new Headers(init?.headers)
    if (path.startsWith('rpc/')) {
      const args = init?.body ? JSON.parse(String(init.body)) as Row : {}
      io.rpcs.push({ name: path.slice(4), args })
      try {
        const result = await io.rpc(path.slice(4), args)
        if (result && typeof result === 'object' && 'rpcError' in (result as Row)) return Response.json((result as Row).rpcError, { status: 400 })
        return Response.json(result ?? null)
      } catch (error) {
        io.unsupported.push(`rpc ${path}: ${(error as Error).message}`)
        return Response.json({ code: 'XX000', message: (error as Error).message }, { status: 400 })
      }
    }
    const params = [...url.searchParams.entries()]
    const call: RestCall = { method, table: path, params, body: init?.body ? JSON.parse(String(init.body)) : undefined }
    io.calls.push(call)
    if (method === 'POST' || method === 'PATCH' || method === 'DELETE') {
      const wantsRows = headers.get('prefer')?.includes('return=representation')
      const rows = Array.isArray(call.body) ? call.body : call.body ? [call.body] : []
      return wantsRows ? Response.json(rows, { status: 201 }) : new Response(null, { status: 201 })
    }
    try {
      let rows = io.tables[path] ?? []
      let order = '', limit: number | null = null, offset = 0
      for (const [key, value] of params) {
        if (key === 'select' || key === 'columns') continue
        if (key === 'order') { order = value; continue }
        if (key === 'limit') { limit = Number(value); continue }
        if (key === 'offset') { offset = Number(value); continue }
        if (key === 'or' || key === 'and') {
          if (!/^\(.*\)$/.test(value)) throw new Error(`unsupported ${key}=${value}`)
          rows = rows.filter(row => term(row, `${key}${value}`))
          continue
        }
        rows = rows.filter(row => evaluate(row, key, value))
      }
      if (order) rows = sortRows(rows, order)
      const total = rows.length
      rows = rows.slice(offset, limit === null ? undefined : offset + limit)
      const countHeaders: Record<string, string> = headers.get('prefer')?.includes('count=')
        ? { 'content-range': `${rows.length ? `${offset}-${offset + rows.length - 1}` : '*'}/${total}` }
        : {}
      if (method === 'HEAD') return new Response(null, { status: 200, headers: countHeaders })
      if (headers.get('accept')?.includes('vnd.pgrst.object')) {
        return rows.length === 1 ? Response.json(rows[0], { headers: countHeaders }) : Response.json({ code: 'PGRST116', message: 'not one row' }, { status: 406 })
      }
      return Response.json(rows, { headers: countHeaders })
    } catch (error) {
      io.unsupported.push(`${method} ${path}${url.search}: ${(error as Error).message}`)
      return Response.json({ code: 'XX000', message: (error as Error).message }, { status: 400 })
    }
  }
}
