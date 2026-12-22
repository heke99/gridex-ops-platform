// r443: prod-objekt
// A PostgREST-shaped fetch for the real supabase-js client that runs every request as
// real SQL in PGlite (table owner, like service_role which bypasses RLS). Reads support
// plain column lists, many-to-one embeds resolved through the real FK, eq/neq/lt/lte/
// gt/gte/is/in/not.is filters, or=(...) groups, order and limit. Writes are stored:
// POST (insert, or upsert with on_conflict -> INSERT ... ON CONFLICT (cols) DO UPDATE)
// and PATCH. Values are cast through jsonb_populate_record, so column types, NOT NULL,
// CHECK, FK and unique constraints are the database's own. Unknown columns fail like
// PostgREST (PGRST204); unsupported grammar fails loudly.
import type { PGlite } from '@electric-sql/pglite'

export type RestLogEntry = { method: string; table: string; search: string; sql?: string; error?: string }

const ident = (name: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Unsupported PostgREST identifier ${name}`)
  return `"${name}"`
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

const OPS: Record<string, string> = { eq: '=', neq: '<>', lt: '<', lte: '<=', gt: '>', gte: '>=' }

function filterSql(column: string, raw: string, values: unknown[]): string {
  const [op, ...rest] = raw.split('.')
  const value = rest.join('.')
  if (op in OPS) { values.push(value); return `t.${ident(column)}::text ${OPS[op]} $${values.length}::text` }
  if (op === 'in') {
    values.push(value.replace(/^\(|\)$/g, '').split(',').map((item) => item.replace(/^"|"$/g, '')))
    return `t.${ident(column)}::text = any($${values.length}::text[])`
  }
  if (op === 'is' && ['null', 'true', 'false'].includes(value)) return `t.${ident(column)} is ${value}`
  if (op === 'not' && value === 'is.null') return `t.${ident(column)} is not null`
  throw new Error(`Unsupported PostgREST filter ${column}=${raw}`)
}

function logicSql(expression: string, values: unknown[]): string {
  const group = /^(and|or)\(([\s\S]*)\)$/.exec(expression)
  if (group) return `(${splitTop(group[2]).map((part) => logicSql(part, values)).join(group[1] === 'and' ? ' and ' : ' or ')})`
  const dot = expression.indexOf('.')
  return filterSql(expression.slice(0, dot), expression.slice(dot + 1), values)
}

export function pgliteRestFetch(db: () => PGlite, log: RestLogEntry[] = []) {
  let queue: Promise<unknown> = Promise.resolve()
  const serialized = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work)
    queue = next.catch(() => undefined)
    return next
  }

  async function columnsOf(table: string): Promise<Set<string>> {
    const { rows } = await db().query<{ attname: string }>(
      `select attname from pg_attribute where attrelid = to_regclass($1) and attnum > 0 and not attisdropped`, [`public.${table}`])
    if (rows.length === 0) throw Object.assign(new Error(`relation public.${table} does not exist`), { code: '42P01' })
    return new Set(rows.map((row) => row.attname))
  }

  async function selectList(table: string, select: string | null, alias: string): Promise<string> {
    if (!select || select === '*') return `${alias}.*`
    const parts: string[] = []
    for (const item of splitTop(select.replace(/\s+/g, ''))) {
      const embed = /^([a-z_][a-z0-9_]*)\(([\s\S]*)\)$/.exec(item)
      if (!embed) { parts.push(item === '*' ? `${alias}.*` : `${alias}.${ident(item)}`); continue }
      const [, rel, inner] = embed
      const { rows } = await db().query<{ col: string; ref: string }>(
        `select a.attname as col, af.attname as ref from pg_constraint c
           join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
           join pg_attribute af on af.attrelid = c.confrelid and af.attnum = c.confkey[1]
          where c.contype = 'f' and c.conrelid = to_regclass($1) and c.confrelid = to_regclass($2) and cardinality(c.conkey) = 1`,
        [`public.${table}`, `public.${rel}`])
      if (rows.length !== 1) throw new Error(`Unsupported embed ${rel} on ${table}`)
      const innerList = await selectList(rel, inner, 'e')
      parts.push(`(select to_jsonb(x) from (select ${innerList} from public.${ident(rel)} e where e.${ident(rows[0].ref)} = ${alias}.${ident(rows[0].col)}) x) as ${ident(rel)}`)
    }
    return parts.join(', ')
  }

  async function rpc(name: string, body: unknown) {
    const args = (body ?? {}) as Record<string, unknown>
    const { rows } = await db().query<{ retset: boolean; composite: boolean }>(
      `select p.proretset as retset, (t.typtype = 'c' or p.proargmodes is not null) as composite
         from pg_proc p join pg_type t on t.oid = p.prorettype
        where p.pronamespace = 'public'::regnamespace and p.proname = $1`, [name])
    if (rows.length === 0) throw Object.assign(new Error(`Could not find the function public.${name} in the schema cache`), { code: 'PGRST202' })
    const values: unknown[] = []
    const named = Object.entries(args).map(([key, value]) => {
      values.push(value !== null && typeof value === 'object' ? JSON.stringify(value) : value)
      return `${ident(key)} => $${values.length}`
    }).join(', ')
    const call = `public.${ident(name)}(${named})`
    const setLike = rows[0].retset || rows[0].composite
    return { sql: setLike ? `select * from ${call}` : `select ${call} as value`, values, scalar: !setLike }
  }

  async function run(method: string, table: string, url: URL, body: unknown, headers: Headers): Promise<{ sql: string; values: unknown[]; scalar?: boolean }> {
    if (table.startsWith('rpc/')) return rpc(table.slice(4), body)
    const values: unknown[] = []
    const where: string[] = []
    let select: string | null = null
    let order = ''
    let limit = ''
    let onConflict: string | null = null
    for (const [key, raw] of url.searchParams) {
      if (key === 'select') select = raw
      else if (key === 'order') {
        order = ` order by ${raw.split(',').map((part) => {
          const [column, ...modifiers] = part.split('.')
          return [`t.${ident(column)}`, ...modifiers.map((modifier) => ({ asc: 'asc', desc: 'desc', nullsfirst: 'nulls first', nullslast: 'nulls last' } as Record<string, string>)[modifier] ?? (() => { throw new Error(`order ${modifier}`) })())].join(' ')
        }).join(', ')}`
      } else if (key === 'limit') limit = ` limit ${Number(raw)}`
      else if (key === 'on_conflict') onConflict = raw
      else if (key === 'columns') continue
      else if (key === 'or') where.push(logicSql(`or${raw}`, values))
      else where.push(filterSql(key, raw, values))
    }
    const whereSql = where.length ? ` where ${where.join(' and ')}` : ''
    const prefer = headers.get('prefer') ?? ''
    const returning = prefer.includes('return=representation') ? ` returning ${await selectList(table, select, 't')}` : ''
    if (method === 'GET' || method === 'HEAD') {
      return { sql: `select ${await selectList(table, select, 't')} from public.${ident(table)} t${whereSql}${order}${limit}`, values }
    }
    const known = await columnsOf(table)
    const rows = (Array.isArray(body) ? body : [body]) as Array<Record<string, unknown>>
    const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))]
    const unknown = keys.find((key) => !known.has(key))
    if (unknown) throw Object.assign(new Error(`Could not find the '${unknown}' column of '${table}' in the schema cache`), { code: 'PGRST204' })
    if (method === 'PATCH') {
      values.push(JSON.stringify(rows[0]))
      const set = keys.map((key) => `${ident(key)} = x.${ident(key)}`).join(', ')
      return { sql: `update public.${ident(table)} t set ${set} from jsonb_populate_record(null::public.${ident(table)}, $${values.length}::jsonb) x${whereSql}${returning}`, values }
    }
    if (method === 'POST') {
      values.push(JSON.stringify(rows))
      const cols = keys.map(ident).join(', ')
      let sql = `insert into public.${ident(table)} as t (${cols}) select ${keys.map((key) => `x.${ident(key)}`).join(', ')} from jsonb_populate_recordset(null::public.${ident(table)}, $${values.length}::jsonb) x`
      if (prefer.includes('resolution=merge-duplicates')) {
        if (!onConflict) throw new Error('upsert without on_conflict is not supported')
        const target = onConflict.split(',').map(ident).join(', ')
        const conflictKeys = new Set(onConflict.split(','))
        const updates = keys.filter((key) => !conflictKeys.has(key)).map((key) => `${ident(key)} = excluded.${ident(key)}`)
        sql += ` on conflict (${target}) do ${updates.length ? `update set ${updates.join(', ')}` : 'nothing'}`
      } else if (prefer.includes('resolution=ignore-duplicates')) sql += ' on conflict do nothing'
      return { sql: sql + returning, values }
    }
    throw new Error(`Unsupported method ${method}`)
  }

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const method = (init?.method ?? 'GET').toUpperCase()
    const headers = new Headers(init?.headers)
    if (url.pathname.startsWith('/auth/v1/admin/users/')) {
      const id = url.pathname.split('/').pop()!
      const { rows } = await db().query<{ id: string; email: string | null }>(`select id::text, email from auth.users where id = $1::uuid`, [id])
      if (!rows[0]) return Response.json({ code: 404, msg: 'User not found' }, { status: 404 })
      const metadata = method === 'PUT' && init?.body ? (JSON.parse(String(init.body)).user_metadata ?? {}) : {}
      return Response.json({ id: rows[0].id, email: rows[0].email, app_metadata: {}, user_metadata: metadata, aud: 'authenticated', created_at: new Date(0).toISOString() })
    }
    const table = url.pathname.replace(/^\/rest\/v1\//, '')
    const entry: RestLogEntry = { method, table, search: url.search }
    log.push(entry)
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    return serialized(async () => {
      try {
        const built = await run(method, table, url, body, headers)
        entry.sql = built.sql
        const result = await db().query(built.sql, built.values)
        const rows = result.rows as unknown[]
        if (built.scalar) return Response.json((rows[0] as { value: unknown } | undefined)?.value ?? null)
        if (headers.get('accept')?.includes('vnd.pgrst.object')) {
          if (rows.length !== 1) return Response.json({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${rows.length} rows`, hint: null }, { status: 406 })
          return Response.json(rows[0])
        }
        if (method !== 'GET' && !table.startsWith('rpc/') && !(headers.get('prefer') ?? '').includes('return=representation')) return new Response(null, { status: 204 })
        return Response.json(rows)
      } catch (error) {
        const failure = error as { code?: string; message?: string }
        entry.error = `${failure.code ?? ''} ${failure.message ?? String(error)}`
        return Response.json({ code: failure.code ?? 'XX000', message: failure.message ?? String(error), details: null, hint: null }, { status: 400 })
      }
    })

  }
}
