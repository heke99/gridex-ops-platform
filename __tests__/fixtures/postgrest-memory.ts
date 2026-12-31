import { createClient } from '@supabase/supabase-js'

type Row = Record<string, unknown>
export type MemoryDatabase = {
  tables: Record<string, Row[]>
  errors: Record<string, { code: string; message: string }>
  rpc: Record<string, (args: Record<string, unknown>) => unknown>
  requests: string[]
}
export const memoryDatabase = (): MemoryDatabase => ({ tables: {}, errors: {}, rpc: {}, requests: [] })

const MAX_ROWS = 1000
const MAX_URL = 8000

function split(list: string): string[] {
  const parts: string[] = []
  let depth = 0, quoted = false, start = 0
  for (let i = 0; i < list.length; i += 1) {
    if (list[i] === '\\') i += 1
    else if (list[i] === '"') quoted = !quoted
    else if (!quoted && list[i] === '(') depth += 1
    else if (!quoted && list[i] === ')') depth -= 1
    else if (!quoted && depth === 0 && list[i] === ',') { parts.push(list.slice(start, i)); start = i + 1 }
  }
  return [...parts, list.slice(start)].filter(Boolean)
}
const unquote = (value: string) => value.startsWith('"') ? value.slice(1, -1).replace(/\\(.)/g, '$1') : value

function matches(row: Row, column: string, condition: string): boolean {
  if (condition.startsWith('not.')) return !matches(row, column, condition.slice(4))
  const dot = condition.indexOf('.')
  const operator = condition.slice(0, dot), raw = condition.slice(dot + 1)
  const value = row[column], text = value == null ? null : String(value), wanted = unquote(raw)
  if (operator === 'is') return raw === 'null' ? value == null : String(value) === raw
  if (text === null) return false
  if (operator === 'eq') return text === wanted
  if (operator === 'neq') return text !== wanted
  if (operator === 'gte') return text >= wanted
  if (operator === 'lte') return text <= wanted
  if (operator === 'gt') return text > wanted
  if (operator === 'lt') return text < wanted
  if (operator === 'in') return split(raw.slice(1, -1)).map(unquote).includes(text)
  if (operator === 'ilike') {
    const pattern = wanted.replace(/\*/g, '%').replace(/\\?[\s\S]/g, (token) =>
      token === '%' ? '[\\s\\S]*' : token === '_' ? '[\\s\\S]' : token.at(-1)!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    return new RegExp(`^${pattern}$`, 'i').test(text)
  }
  throw new Error(`Provdatabasen känner inte till ${operator}`)
}
function logic(row: Row, term: string): boolean {
  const group = /^(and|or)\(([\s\S]*)\)$/.exec(term)
  if (group) return group[1] === 'and' ? split(group[2]).every((part) => logic(row, part)) : split(group[2]).some((part) => logic(row, part))
  const dot = term.indexOf('.')
  return matches(row, term.slice(0, dot), term.slice(dot + 1))
}

/** Riktig klient mot en databas i minnet, med samma gränser som driften: 1 000 rader per svar och kort adress. */
export function memoryClient(db: MemoryDatabase) {
  return createClient('http://127.0.0.1:54321', 'synthetic-unit-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const address = input instanceof Request ? input.url : String(input)
      const url = new URL(address)
      const name = url.pathname.split('/').at(-1)!
      db.requests.push(name)
      const fail = (status: number, code: string, message: string) =>
        // Ett svar på HEAD har ingen text, så felkoden syns inte. Så är det också i driften.
        init?.method === 'HEAD' ? new Response(null, { status }) : Response.json({ code, message }, { status })
      const statusOf = (code: string) => code === '57014' ? 500 : 400
      if (address.length > MAX_URL) return fail(414, '414', 'URI Too Long')
      if (db.errors[name]) return fail(statusOf(db.errors[name].code), db.errors[name].code, db.errors[name].message)
      if (url.pathname.includes('/rpc/')) {
        if (!db.rpc[name]) return fail(404, 'PGRST202', 'function not found')
        try {
          return Response.json(db.rpc[name](JSON.parse(String(init?.body ?? '{}'))))
        } catch (error) {
          const { code, message } = error as { code?: string; message: string }
          if (!code) throw error
          return fail(statusOf(code), code, message)
        }
      }
      let rows = [...(db.tables[name] ?? [])]
      for (const [column, value] of url.searchParams) {
        if (['select', 'order', 'offset', 'limit'].includes(column)) continue
        rows = rows.filter((row) => column === 'or' ? logic(row, `or${value}`) : matches(row, column, value))
      }
      const order = url.searchParams.get('order')?.split(',').map((part) => part.split('.')) ?? []
      rows.sort((left, right) => {
        for (const [column, direction] of order) {
          const compared = String(left[column] ?? '').localeCompare(String(right[column] ?? ''), 'en')
          if (compared) return direction === 'desc' ? -compared : compared
        }
        return 0
      })
      const total = rows.length
      const offset = Number(url.searchParams.get('offset') ?? 0)
      rows = rows.slice(offset, offset + Math.min(MAX_ROWS, Number(url.searchParams.get('limit') ?? MAX_ROWS)))
      const headers = { 'content-range': `${rows.length ? `${offset}-${offset + rows.length - 1}` : '*'}/${total}`, 'content-type': 'application/json' }
      return new Response(init?.method === 'HEAD' ? null : JSON.stringify(rows), { headers })
    } },
  })
}
