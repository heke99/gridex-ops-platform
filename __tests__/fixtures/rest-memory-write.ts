// Databasport i minnet bakom den riktiga klienten: läsning, ändring och tillägg med driftens radtak.
import { createClient } from '@supabase/supabase-js'

export type Row = Record<string, unknown>
export type RestMemory = {
  tables: Record<string, Row[]>
  rpc: Record<string, (args: Row) => unknown>
  /** Tabellnamn → fel som nästa anrop svarar med. */
  errors: Record<string, { code: string; message: string }>
  /** Tabellnamn → kolumner i en unik nyckel. */
  unique: Record<string, string[]>
  maxRows: number
  requests: Array<{ method: string; name: string; url: URL; bytes: number }>
}
export const restMemory = (): RestMemory => ({ tables: {}, rpc: {}, errors: {}, unique: {}, maxRows: 1000, requests: [] })

const read = (row: Row, path: string): unknown => {
  const [column, ...keys] = path.split(/->>?/)
  return keys.reduce<unknown>((value, key) => (value as Row | null | undefined)?.[key], row[column])
}
function split(list: string): string[] {
  const parts: string[] = []
  let depth = 0, start = 0
  for (let i = 0; i < list.length; i += 1) {
    if (list[i] === '(') depth += 1
    else if (list[i] === ')') depth -= 1
    else if (list[i] === ',' && depth === 0) { parts.push(list.slice(start, i)); start = i + 1 }
  }
  return [...parts, list.slice(start)].filter(Boolean)
}
function matches(row: Row, column: string, condition: string): boolean {
  if (condition.startsWith('not.')) return !matches(row, column, condition.slice(4))
  const dot = condition.indexOf('.')
  const operator = condition.slice(0, dot), wanted = condition.slice(dot + 1)
  const value = read(row, column), text = value == null ? null : String(value)
  if (operator === 'is') return wanted === 'null' ? text === null : text === wanted
  if (text === null) return false
  switch (operator) {
    case 'eq': return text === wanted
    case 'neq': return text !== wanted
    case 'gt': return text > wanted
    case 'gte': return text >= wanted
    case 'lt': return text < wanted
    case 'lte': return text <= wanted
    case 'in': return split(wanted.slice(1, -1)).map(part => part.replace(/^"|"$/g, '')).includes(text)
    default: throw new Error(`Okänt villkor ${operator}`)
  }
}
function logic(row: Row, term: string): boolean {
  const group = /^(and|or)\(([\s\S]*)\)$/.exec(term)
  if (group) return group[1] === 'and' ? split(group[2]).every(part => logic(row, part)) : split(group[2]).some(part => logic(row, part))
  const dot = term.indexOf('.')
  return matches(row, term.slice(0, dot), term.slice(dot + 1))
}

export function restMemoryClient(db: RestMemory) {
  return createClient('http://127.0.0.1:54321', 'synthetic-unit-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      const name = url.pathname.split('/').at(-1)!
      const method = init?.method ?? 'GET'
      const headers = new Headers(init?.headers)
      const answer = (status: number, body: unknown, extra: Record<string, string> = {}) => {
        const text = JSON.stringify(body)
        db.requests.push({ method, name, url, bytes: text.length })
        return new Response(method === 'HEAD' ? null : text, { status, headers: { 'content-type': 'application/json', ...extra } })
      }
      if (db.errors[name]) return answer(400, db.errors[name])
      const body = init?.body ? JSON.parse(String(init.body)) as unknown : null
      if (url.pathname.includes('/rpc/')) {
        if (!db.rpc[name]) return answer(404, { code: 'PGRST202', message: `Funktionen ${name} finns inte i provet` })
        return answer(200, db.rpc[name]((body ?? {}) as Row))
      }
      const table = db.tables[name] ??= []
      let rows: Row[]
      if (method === 'POST') {
        rows = (Array.isArray(body) ? body : [body]).map(row => ({ id: crypto.randomUUID(), ...(row as Row) }))
        const unique = db.unique[name]
        if (unique && rows.some(row => table.some(old => unique.every(column => old[column] === row[column])))) return answer(409, { code: '23505', message: 'duplicate key' })
        table.push(...rows)
      } else {
        rows = table.filter(row => [...url.searchParams].every(([column, value]) =>
          ['select', 'order', 'offset', 'limit', 'columns'].includes(column) || (column === 'or' ? logic(row, `or${value}`) : matches(row, column, value))))
        if (method === 'PATCH') rows.forEach(row => Object.assign(row, structuredClone(body)))
      }
      const order = url.searchParams.get('order')?.split(',').map(part => part.split('.')) ?? []
      rows = [...rows].sort((left, right) => {
        for (const [column, direction] of order) {
          const a = String(read(left, column) ?? ''), b = String(read(right, column) ?? '')
          if (a !== b) return (a < b ? -1 : 1) * (direction === 'desc' ? -1 : 1)
        }
        return 0
      })
      const total = rows.length, offset = Number(url.searchParams.get('offset') ?? 0)
      rows = rows.slice(offset, offset + Math.min(db.maxRows, Number(url.searchParams.get('limit') ?? db.maxRows)))
      const columns = url.searchParams.get('select')
      if (columns && columns !== '*' && /^[\w,]+$/.test(columns)) {
        rows = rows.map(row => Object.fromEntries(columns.split(',').map(column => [column, row[column] ?? null])))
      }
      const range = { 'content-range': `${rows.length ? `${offset}-${offset + rows.length - 1}` : '*'}/${/count=/.test(headers.get('prefer') ?? '') ? total : '*'}` }
      if (headers.get('accept')?.includes('vnd.pgrst.object')) {
        return rows.length === 1 ? answer(200, rows[0], range)
          : answer(406, { code: 'PGRST116', message: 'not a single row', details: `The result contains ${rows.length} rows` })
      }
      return answer(200, rows, range)
    } },
  })
}
