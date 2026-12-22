// PostgREST stand-in over PGlite for the late-withdrawal notice tests. The
// same filter subset as __tests__/portal-withdrawal-flow.test.ts, plus not.in.
import type { PGlite } from '@electric-sql/pglite'

type Row = Record<string, unknown>

export function createPostgrestStandIn(getDb: () => PGlite) {
  // --- PostgREST stand-in ------------------------------------------------------
  function column(name: string): string {
    const json = /^([a-z_]+)->>([A-Za-z_]+)$/.exec(name)
    if (json) return `${json[1]}->>'${json[2]}'`
    if (!/^[a-z_]+$/.test(name)) throw new Error(`unsupported column ${name}`)
    return name
  }

  function splitTopLevel(text: string): string[] {
    const parts: string[] = []
    let depth = 0
    let current = ''
    for (const char of text) {
      if (char === '(') depth += 1
      if (char === ')') depth -= 1
      if (char === ',' && depth === 0) { parts.push(current); current = ''; continue }
      current += char
    }
    if (current) parts.push(current)
    return parts
  }

  function orFilter(text: string, params: unknown[]): string {
    return splitTopLevel(text).map((item) => {
      const nested = /^and\((.*)\)$/.exec(item)
      if (nested) return `(${splitTopLevel(nested[1]).map(part => orFilter(part, params)).join(' AND ')})`
      const [name, op, ...rest] = item.split('.')
      const value = rest.join('.')
      if (op === 'is' && value === 'null') return `${column(name)} IS NULL`
      params.push(value)
      if (op === 'eq') return `${column(name)}::text = $${params.length}`
      if (op === 'lt') return `${column(name)}::text < $${params.length}`
      throw new Error(`unsupported or filter ${item}`)
    }).join(' OR ')
  }

  function encode(value: unknown) {
    return value !== null && typeof value === 'object' && !(value instanceof Date) ? JSON.stringify(value) : value
  }

  function from(table: string) {
    const filters: Array<(params: unknown[]) => string> = []
    const orders: string[] = []
    let mode: 'select' | 'insert' | 'update' = 'select'
    let payload: Row | Row[] = {}
    let returning = false
    let single: 'maybe' | 'one' | null = null
    let limit: number | null = null
    let columns = '*'
    const run = async () => {
      const db = getDb()
      const params: unknown[] = []
      try {
        let sql: string
        if (mode === 'insert') {
          const rows = Array.isArray(payload) ? payload : [payload]
          const keys = Object.keys(rows[0])
          const values = rows.map(row => `(${keys.map((key) => { params.push(encode(row[key])); return `$${params.length}` }).join(', ')})`)
          sql = `INSERT INTO public.${table} (${keys.join(', ')}) VALUES ${values.join(', ')}${returning ? ' RETURNING *' : ''}`
        } else if (mode === 'update') {
          const sets = Object.entries(payload as Row).map(([key, value]) => { params.push(encode(value)); return `${key} = $${params.length}` })
          const where = filters.map(filter => filter(params))
          sql = `UPDATE public.${table} SET ${sets.join(', ')}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}${returning ? ' RETURNING *' : ''}`
        } else {
          const where = filters.map(filter => filter(params))
          sql = `SELECT ${columns.replaceAll(' ', '')} FROM public.${table}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`
            + `${orders.length ? ` ORDER BY ${orders.join(', ')}` : ''}${limit ? ` LIMIT ${limit}` : ''}`
        }
        const rows = JSON.parse(JSON.stringify((await db.query<Row>(sql, params)).rows)) as Row[]
        if (single === 'one' && rows.length !== 1) return { data: null, error: { message: 'single row expected', code: 'PGRST116' } }
        return { data: single ? rows[0] ?? null : (mode === 'select' || returning ? rows : null), error: null }
      } catch (error) {
        const failure = error as { message?: string; code?: string }
        return { data: null, error: { message: failure.message ?? String(error), code: failure.code } }
      }
    }
    const query: Record<string, unknown> = {
      select: (value = '*') => { if (mode === 'select') columns = value; else returning = true; return query },
      insert: (value: Row | Row[]) => { mode = 'insert'; payload = value; return query },
      update: (value: Row) => { mode = 'update'; payload = value; return query },
      eq: (name: string, value: unknown) => { filters.push((params) => { params.push(value); return `${column(name)} = $${params.length}` }); return query },
      in: (name: string, value: unknown[]) => { filters.push((params) => { params.push(value); return `${column(name)} = ANY($${params.length})` }); return query },
      not: (name: string, op: string, value: string) => {
        if (op !== 'in') throw new Error(`unsupported not ${op}`)
        filters.push((params) => { params.push(value.replace(/^\(|\)$/g, '').split(',')); return `NOT (${column(name)} = ANY($${params.length}))` })
        return query
      },
      is: (name: string) => { filters.push(() => `${column(name)} IS NULL`); return query },
      or: (text: string) => { filters.push((params) => `(${orFilter(text, params)})`); return query },
      order: (name: string, options?: { ascending?: boolean }) => { orders.push(`${column(name)} ${options?.ascending === false ? 'DESC' : 'ASC'}`); return query },
      limit: (count: number) => { limit = count; return query },
      maybeSingle: () => { single = 'maybe'; return run() },
      single: () => { single = 'one'; return run() },
      then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => run().then(resolve, reject),
    }
    return query
  }

  async function realRpc(name: string, args: Row) {
    const db = getDb()
    const keys = Object.keys(args)
    try {
      const result = await db.query<{ result: unknown }>(`SELECT public.${name}(${keys.map((key, index) => `${key} => $${index + 1}`).join(', ')}) result`,
        keys.map(key => Array.isArray(args[key]) ? args[key] : encode(args[key])))
      return { data: result.rows[0].result, error: null }
    } catch (error) {
      return { data: null, error: { message: error instanceof Error ? error.message : String(error) } }
    }
  }

  async function rpc(name: string, args: Row) {
    return realRpc(name, args)
  }

  return { from, rpc }
}
