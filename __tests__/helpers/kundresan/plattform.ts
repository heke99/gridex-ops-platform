// Supabase-plattformens HTTP-ytor framför kundresans PGlite, så att den riktiga
// supabase-js-klienten, de riktiga rollerna och RLS används: /rest/v1 (PostgREST), /auth/v1
// (GoTrue) och /storage/v1. Varje anrop körs i en egen transaktion som rollen i anropets
// nyckel, med samma request.jwt.claims som plattformen sätter. Det som inte förstås ger ett
// tydligt fel (PGRST-TEST) i stället för ett tomt svar.
import { randomUUID } from 'node:crypto'
import type { PGlite, Transaction } from '@electric-sql/pglite'

type Json = Record<string, unknown>
type Claims = { role: string; sub?: string; session_id?: string; email?: string; aal?: string }

export type JourneyPlatform = {
  db: PGlite
  handle: (request: Request) => Promise<Response>
  /** Loggar in en användare som finns i auth.users och ger dess sessionskaka. */
  signIn: (userId: string) => Promise<{ name: string; value: string }>
  objects: Map<string, { bytes: Buffer; contentType: string }>
  failures: Array<{ path: string; status: number; body: string }>
}

const MAX_ROWS = 1000
const q = (name: string) => `"${name.replace(/"/g, '""')}"`
const lit = (value: string) => `'${value.replace(/'/g, "''")}'`
const lit8 = (value: string) => value.includes('\\') ? ` E'${value.replace(/\\/g, '\\\\').replace(/'/g, "''")}'` : lit(value)

class RestError extends Error {
  status: number
  code: string
  details: string | null
  hint: string | null
  constructor(status: number, code: string, message: string, details: string | null = null, hint: string | null = null) {
    super(message)
    this.status = status; this.code = code; this.details = details; this.hint = hint
  }
}
const unsupported = (what: string) => new RestError(400, 'PGRST-TEST', `Teststackens PostgREST förstår inte: ${what}`)

function splitTop(input: string, separator = ','): string[] {
  const parts: string[] = []
  let depth = 0, quoted = false, current = ''
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i]
    if (quoted && char === '\\') { current += char + (input[i + 1] ?? ''); i += 1; continue }
    if (char === '"') quoted = !quoted
    if (!quoted && (char === '(' || char === '{' || char === '[')) depth += 1
    if (!quoted && (char === ')' || char === '}' || char === ']')) depth -= 1
    if (char === separator && depth === 0 && !quoted) { parts.push(current); current = ''; continue }
    current += char
  }
  if (current !== '') parts.push(current)
  return parts
}
const unquote = (value: string) => /^"[\s\S]*"$/.test(value) ? value.slice(1, -1).replace(/\\(.)/g, '$1') : value

type Fk = { name: string; from: string; to: string; fromCols: string[]; toCols: string[]; unique: boolean }
type Fn = { oid: number; args: string[]; types: string[]; required: number; ret: string; retset: boolean; kind: string; composite: boolean; volatile: boolean }

class Catalog {
  private columns = new Map<string, Map<string, string>>()
  private keys = new Map<string, string[]>()
  private fks: Fk[] | null = null
  private fns = new Map<string, Fn[]>()
  private db: PGlite
  constructor(db: PGlite) { this.db = db }
  async cols(table: string) {
    let known = this.columns.get(table)
    if (!known) {
      const { rows } = await this.db.query<{ name: string; type: string }>(`select a.attname as name, format_type(a.atttypid, a.atttypmod) as type from pg_attribute a
        where a.attrelid = to_regclass($1) and a.attnum > 0 and not a.attisdropped order by a.attnum`, [`public.${q(table)}`])
      if (!rows.length) throw new RestError(404, 'PGRST205', `Could not find the table 'public.${table}' in the schema cache`)
      known = new Map(rows.map((row) => [row.name, row.type]))
      this.columns.set(table, known)
    }
    return known
  }
  async primaryKey(table: string) {
    let known = this.keys.get(table)
    if (!known) {
      const { rows } = await this.db.query<{ name: string }>(`select a.attname as name from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
        where i.indrelid = to_regclass($1) and i.indisprimary`, [`public.${q(table)}`])
      known = rows.map((row) => row.name)
      this.keys.set(table, known)
    }
    return known
  }
  async relations() {
    if (!this.fks) {
      const { rows } = await this.db.query<Fk>(`select c.conname as name, f.relname as "from", t.relname as "to",
          (select array_agg(a.attname::text order by k.n) from unnest(c.conkey) with ordinality k(num, n) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.num) as "fromCols",
          (select array_agg(a.attname::text order by k.n) from unnest(c.confkey) with ordinality k(num, n) join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.num) as "toCols",
          exists(select 1 from pg_index i where i.indrelid = c.conrelid and i.indisunique and i.indpred is null and i.indkey::int2[] <@ c.conkey and cardinality(i.indkey::int2[]) > 0) as "unique"
        from pg_constraint c join pg_class f on f.oid = c.conrelid join pg_class t on t.oid = c.confrelid
        where c.contype = 'f' and f.relnamespace = 'public'::regnamespace and t.relnamespace = 'public'::regnamespace`)
      this.fks = rows
    }
    return this.fks
  }
  async functions(name: string) {
    let known = this.fns.get(name)
    if (!known) {
      const { rows } = await this.db.query<Fn>(`select p.oid::int as oid, coalesce(p.proargnames[1:p.pronargs]::text[], '{}') as args,
          coalesce((select array_agg(format_type(t.oid, null) order by u.n) from unnest(p.proargtypes::oid[]) with ordinality u(id, n) join pg_type t on t.oid = u.id), '{}') as types,
          (p.pronargs - p.pronargdefaults)::int as required, format_type(p.prorettype, null) as ret, p.proretset as retset, rt.typtype::text as kind,
          (rt.typtype = 'c' or p.prorettype = 'record'::regtype) as composite, (p.provolatile = 'v') as volatile
        from pg_proc p join pg_type rt on rt.oid = p.prorettype where p.pronamespace = 'public'::regnamespace and p.proname = $1 and p.prokind = 'f'`, [name])
      known = rows
      this.fns.set(name, known)
    }
    return known
  }
}

/** kolumn, kolumn->a->>b, med valfri typ på slutet. */
function columnSql(alias: string, input: string): { sql: string; name: string } {
  const [target, cast] = input.split('::')
  const parts = target.split(/(->>|->)/)
  let sql = `${alias}.${q(unquote(parts[0]))}`
  let name = unquote(parts[0])
  for (let i = 1; i < parts.length; i += 2) {
    const key = unquote(parts[i + 1])
    sql = `(${/^-?\d+$/.test(key) ? `to_jsonb(${sql})${parts[i]}${key}` : `to_jsonb(${sql})${parts[i]}${lit(key)}`})`
    name = key
  }
  if (cast) sql = `(${sql})::${cast.replace(/[^\w\s[\]().,]/g, '')}`
  return { sql, name }
}

function operatorSql(left: string, expression: string): string {
  if (expression.startsWith('not.')) return `not (${operatorSql(left, expression.slice(4))})`
  const dot = expression.indexOf('.')
  const op = expression.slice(0, dot).replace(/\(.*\)$/, '')
  const value = expression.slice(dot + 1)
  const simple: Record<string, string> = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', cs: '@>', cd: '<@', ov: '&&', match: '~', imatch: '~*' }
  if (simple[op]) return `${left} ${simple[op]} ${lit8(value)}`
  if (op === 'like' || op === 'ilike') return `${left} ${op} ${lit8(value.replace(/\*/g, '%'))}`
  if (op === 'is') {
    if (!['null', 'true', 'false', 'unknown', 'not_null'].includes(value)) throw unsupported(`is.${value}`)
    return `${left} is ${value === 'not_null' ? 'not null' : value}`
  }
  if (op === 'in') {
    const values = splitTop(value.replace(/^\(/, '').replace(/\)$/, '')).map(unquote)
    return values.length ? `${left} in (${values.map(lit8).join(', ')})` : 'false'
  }
  throw unsupported(`operatorn ${op} i ${expression}`)
}

type Param = [string, string]
const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'or', 'and', 'not.or', 'not.and'])

function logicSql(alias: string, kind: 'or' | 'and', group: string): string {
  const parts = splitTop(group.replace(/^\(/, '').replace(/\)$/, '')).map((part) => {
    const nested = /^(not\.)?(or|and)(\([\s\S]*\))$/.exec(part.trim())
    if (nested) return `${nested[1] ? 'not ' : ''}(${logicSql(alias, nested[2] as 'or' | 'and', nested[3])})`
    const match = /^("(?:[^"\\]|\\.)*"|[\w]+(?:->>?[\w]+)*)\.([\s\S]+)$/.exec(part.trim())
    if (!match) throw unsupported(`villkoret ${part}`)
    return operatorSql(columnSql(alias, match[1]).sql, unquoteOperator(match[2]))
  })
  return parts.length ? parts.map((part) => `(${part})`).join(` ${kind} `) : 'true'
}
function unquoteOperator(expression: string): string {
  const match = /^((?:not\.)?\w+)\.("[\s\S]*")$/.exec(expression)
  return match ? `${match[1]}.${unquote(match[2])}` : expression
}

let aliases = 0
type Selected = { columns: string; joins: string[]; required: string[] }

async function selectSql(catalog: Catalog, table: string, alias: string, select: string, params: Param[]): Promise<Selected> {
  const out: string[] = [], joins: string[] = [], required: string[] = []
  for (const raw of splitTop(select.replace(/\s+(?=([^"]*"[^"]*")*[^"]*$)/g, ''))) {
    const embed = /^(\.\.\.)?(?:([\w]+):)?([\w]+)((?:![\w]+)*)\(([\s\S]*)\)$/.exec(raw)
    if (!embed) {
      if (raw === '*') { out.push(`${alias}.*`); continue }
      const named = /^([\w]+):(?!:)([\s\S]+)$/.exec(raw)
      const column = columnSql(alias, named ? named[2] : raw)
      out.push(`${column.sql} as ${q(named ? named[1] : column.name)}`)
      continue
    }
    const [, spread, as, target, hints, inner] = embed
    const marks = hints.split('!').filter(Boolean)
    const innerJoin = marks.includes('inner')
    const hint = marks.find((mark) => mark !== 'inner' && mark !== 'left')
    const relations = await catalog.relations()
    const source = baseTable(table)
    const candidates = relations.flatMap((fk) => {
      const found: Array<{ table: string; many: boolean; on: Array<[string, string]> }> = []
      const byColumn = fk.from === source && fk.fromCols.length === 1 && fk.fromCols[0] === target
      if (fk.from === source && (fk.to === target || byColumn || fk.name === target) && (!hint || hint === fk.name || fk.fromCols.includes(hint))) {
        found.push({ table: fk.to, many: false, on: fk.fromCols.map((col, i) => [col, fk.toCols[i]]) })
      }
      if (fk.to === source && (fk.from === target || fk.name === target) && (!hint || hint === fk.name || fk.fromCols.includes(hint))) {
        found.push({ table: fk.from, many: !fk.unique, on: fk.toCols.map((col, i) => [col, fk.fromCols[i]]) })
      }
      return found
    })
    if (!candidates.length) throw new RestError(400, 'PGRST200', `Could not find a relationship between '${table}' and '${target}' in the schema cache`)
    if (candidates.length > 1) throw new RestError(300, 'PGRST201', `Could not embed because more than one relationship was found for '${table}' and '${target}'`)
    const relation = candidates[0]
    const name = as ?? target
    const prefix = `${name}.`
    const nestedParams = params.filter(([key]) => key.startsWith(prefix)).map(([key, value]): Param => [key.slice(prefix.length), value])
    const child = `t${aliases += 1}`
    const nested = await readSql(catalog, relation.table, child, inner || '*', nestedParams, relation.on.map(([own, other]) => `${child}.${q(other)} = ${alias}.${q(own)}`))
    const lateral = `e${aliases += 1}`
    const body = relation.many ? `coalesce(json_agg(r), '[]'::json)` : `(json_agg(r)->0)`
    joins.push(`left join lateral (select ${body} as v, count(*) as n from (${nested}) r) ${lateral} on true`)
    if (innerJoin) required.push(`${lateral}.n > 0`)
    if (spread) {
      for (const field of splitTop(inner)) { const column = field.split(':')[0]; out.push(`${lateral}.v->${lit(column)} as ${q(column)}`) }
    } else if (inner !== '' || !innerJoin) out.push(`${lateral}.v as ${q(name)}`)
  }
  return { columns: out.join(', ') || 'null', joins, required }
}
const baseTable = (table: string) => table

async function readSql(catalog: Catalog, table: string, alias: string, select: string, params: Param[], where: string[] = [], source?: string, paging = true): Promise<string> {
  const selected = await selectSql(catalog, table, alias, select, params)
  const filters = [...where, ...filterSql(alias, params, select), ...selected.required]
  const order = params.find(([key]) => key === 'order')?.[1]
  const limit = params.find(([key]) => key === 'limit')?.[1]
  const offset = params.find(([key]) => key === 'offset')?.[1]
  const orderSql = order ? splitTop(order).map((item) => {
    const match = /^([\s\S]+?)((?:\.(?:asc|desc|nullsfirst|nullslast))*)$/.exec(item)!
    if (match[1].includes('(')) throw unsupported(`sortering på inbäddad tabell ${item}`)
    return `${columnSql(alias, match[1]).sql}${match[2].replace('.asc', ' asc').replace('.desc', ' desc').replace('.nullsfirst', ' nulls first').replace('.nullslast', ' nulls last')}`
  }).join(', ') : ''
  return `select ${selected.columns} from ${source ?? `public.${q(table)}`} ${alias} ${selected.joins.join(' ')}`
    + (filters.length ? ` where ${filters.map((item) => `(${item})`).join(' and ')}` : '')
    + (paging ? (orderSql ? ` order by ${orderSql}` : '') + (limit ? ` limit ${Number(limit)}` : '') + (offset ? ` offset ${Number(offset)}` : '') : '')
}

function filterSql(alias: string, params: Param[], select: string): string[] {
  const embedded = new Set(splitTop(select).flatMap((item) => { const match = /^(?:\.\.\.)?(?:(\w+):)?(\w+)(?:!\w+)*\(/.exec(item.trim()); return match ? [match[1] ?? match[2]] : [] }))
  return params.flatMap(([key, value]) => {
    if (key === 'or' || key === 'and') return [logicSql(alias, key, value)]
    if (key === 'not.or' || key === 'not.and') return [`not (${logicSql(alias, key.slice(4) as 'or' | 'and', value)})`]
    if (RESERVED.has(key)) return []
    const owner = /^(\w+)\./.exec(key)?.[1]
    if (owner) {
      if (embedded.has(owner)) return []
      throw unsupported(`filter på ${key} utan inbäddning`)
    }
    return [operatorSql(columnSql(alias, key).sql, value)]
  })
}

function pgError(error: unknown): RestError {
  if (error instanceof RestError) return error
  const pg = error as { code?: string; message?: string; detail?: string; hint?: string }
  const code = pg.code ?? 'XX000'
  const status = code === '42501' ? 403 : code === '23503' || code === '23505' ? 409 : code === '42P01' || code === '42883' ? 404 : /^(08|53|54|55|57|58|XX)/.test(code) ? 500 : 400
  return new RestError(status, code, pg.message ?? String(error), pg.detail ?? null, pg.hint ?? null)
}

const b64 = (value: string) => Buffer.from(value).toString('base64url')
function encodeToken(claims: Json): string { return `${b64('{"alg":"HS256","typ":"JWT"}')}.${b64(JSON.stringify(claims))}.${b64('kundresan')}` }
function decodeToken(token: string): Claims | null {
  try { return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as Claims } catch { return null }
}

export function createJourneyPlatform(db: PGlite, keys: { service: string; anon: string; cookie: string }): JourneyPlatform {
  const catalog = new Catalog(db)
  const objects = new Map<string, { bytes: Buffer; contentType: string }>()
  const signed = new Map<string, string>()
  const failures: JourneyPlatform['failures'] = []

  function claimsOf(request: Request): Claims {
    const token = (request.headers.get('authorization') ?? '').replace(/^Bearer /i, '') || (request.headers.get('apikey') ?? '')
    if (token === keys.service) return { role: 'service_role' }
    if (token === keys.anon) return { role: 'anon' }
    const claims = decodeToken(token)
    if (!claims?.role) throw new RestError(401, 'PGRST301', 'JWSError')
    return claims
  }

  async function as<T>(claims: Claims, request: Request, run: (tx: Transaction) => Promise<T>, extra = ''): Promise<T> {
    if (!['anon', 'authenticated', 'service_role'].includes(claims.role)) throw new RestError(401, 'PGRST301', 'unknown role')
    const headers = Object.fromEntries(request.headers)
    return db.transaction(async (tx) => {
      await tx.exec(`set local session authorization authenticator; set local role ${claims.role};
        select set_config('request.jwt.claims', ${lit8(JSON.stringify(claims))}, true), set_config('request.headers', ${lit8(JSON.stringify(headers))}, true),
          set_config('request.method', ${lit(request.method)}, true); set local search_path to public, extensions; ${extra}`)
      return run(tx)
    })
  }

  function reply(rows: string, count: number, total: number | null, request: Request, status = 200): Response {
    const single = (request.headers.get('accept') ?? '').includes('vnd.pgrst.object')
    if (single && count !== 1) throw new RestError(406, 'PGRST116', 'Cannot coerce the result to a single JSON object', `The result contains ${count} rows`)
    const offset = Number(new URL(request.url).searchParams.get('offset') ?? 0)
    const headers = { 'content-type': 'application/json', 'content-range': `${count ? `${offset}-${offset + count - 1}` : '*'}/${total ?? '*'}` }
    const body = single ? rows.replace(/^\s*\[/, '').replace(/\]\s*$/, '') : rows
    return new Response(request.method === 'HEAD' ? null : body, { status, headers })
  }

  async function rest(request: Request, path: string): Promise<Response> {
    const claims = claimsOf(request)
    const params = [...new URL(request.url).searchParams.entries()] as Param[]
    const prefer = request.headers.get('prefer') ?? ''
    const select = params.find(([key]) => key === 'select')?.[1] ?? '*'
    const text = request.method === 'GET' || request.method === 'HEAD' ? '' : await request.text()
    if (path.startsWith('rpc/')) return rpc(request, claims, decodeURIComponent(path.slice(4)), text, params, select)
    const table = decodeURIComponent(path)
    const columns = await catalog.cols(table)

    if (request.method === 'GET' || request.method === 'HEAD') {
      const capped = params.some(([key]) => key === 'limit') ? params.map(([key, value]): Param => key === 'limit' ? [key, String(Math.min(Number(value), MAX_ROWS))] : [key, value]) : [...params, ['limit', String(MAX_ROWS)] as Param]
      const sql = await readSql(catalog, table, 't0', select, capped)
      const counted = prefer.includes('count=') ? await readSql(catalog, table, 't0', select, params, [], undefined, false) : null
      return as(claims, request, async (tx) => {
        const total = counted ? Number((await tx.query<{ n: string }>(`select count(*) as n from (${counted}) c`)).rows[0].n) : null
        const { rows } = await tx.query<{ body: string; n: string }>(`select coalesce(json_agg(r), '[]')::text as body, count(*) as n from (${sql}) r`)
        return reply(rows[0].body, Number(rows[0].n), total, request)
      })
    }

    const returning = prefer.includes('return=representation')
    const readParams = params.filter(([key]) => key === 'select' || key === 'order' || splitTop(select).some((item) => item.includes('(') && key.includes('.')))
    let write: string
    if (request.method === 'POST') {
      const body = JSON.parse(text) as Json | Json[]
      const list = Array.isArray(body) ? body : [body]
      const named = params.find(([key]) => key === 'columns')?.[1]
      const given = named ? splitTop(named).map(unquote) : [...new Set(list.flatMap((row) => Object.keys(row)))]
      const unknown = given.find((name) => !columns.has(name))
      if (unknown) throw new RestError(400, 'PGRST204', `Could not find the '${unknown}' column of '${table}' in the schema cache`)
      const source = `json_to_recordset(${lit8(JSON.stringify(list))}::json) as b(${given.map((name) => `${q(name)} ${columns.get(name)}`).join(', ')})`
      write = given.length
        ? `insert into public.${q(table)} (${given.map(q).join(', ')}) select ${given.map((name) => `b.${q(name)}`).join(', ')} from ${source}`
        : `insert into public.${q(table)} default values`
      if (prefer.includes('resolution=')) {
        const conflict = params.find(([key]) => key === 'on_conflict')?.[1].split(',') ?? await catalog.primaryKey(table)
        write += ` on conflict (${conflict.map(q).join(', ')}) do ${prefer.includes('ignore-duplicates') ? 'nothing' : `update set ${given.map((name) => `${q(name)} = excluded.${q(name)}`).join(', ')}`}`
      }
    } else if (request.method === 'PATCH') {
      const body = JSON.parse(text) as Json
      const given = Object.keys(body)
      const unknown = given.find((name) => !columns.has(name))
      if (unknown) throw new RestError(400, 'PGRST204', `Could not find the '${unknown}' column of '${table}' in the schema cache`)
      if (!given.length) return reply('[]', 0, null, request)
      const filters = filterSql('w', params.filter(([key]) => !key.includes('.') || key.startsWith('not.')), select)
      write = `update public.${q(table)} w set ${given.map((name) => `${q(name)} = b.${q(name)}`).join(', ')} from json_to_record(${lit8(text)}::json) as b(${given.map((name) => `${q(name)} ${columns.get(name)}`).join(', ')})${filters.length ? ` where ${filters.map((item) => `(${item})`).join(' and ')}` : ''}`
    } else if (request.method === 'DELETE') {
      const filters = filterSql('w', params.filter(([key]) => !key.includes('.') || key.startsWith('not.')), select)
      write = `delete from public.${q(table)} w${filters.length ? ` where ${filters.map((item) => `(${item})`).join(' and ')}` : ''}`
    } else throw unsupported(request.method)

    const read = returning ? await readSql(catalog, table, 't0', select, readParams, [], 'changed') : null
    return as(claims, request, async (tx) => {
      if (!read) {
        const result = await tx.query(write)
        return new Response(null, { status: request.method === 'POST' ? 201 : 204, headers: { 'content-range': `*/${prefer.includes('count=') ? result.affectedRows ?? 0 : '*'}` } })
      }
      const all = [...columns.keys()].map((name) => `${request.method === 'POST' ? q(table) : 'w'}.${q(name)}`).join(', ')
      const { rows } = await tx.query<{ body: string; n: string }>(`with changed as (${write} returning ${all}) select coalesce(json_agg(r), '[]')::text as body, count(*) as n from (${read}) r`)
      return reply(rows[0].body, Number(rows[0].n), null, request, request.method === 'POST' ? 201 : 200)
    })
  }

  async function rpc(request: Request, claims: Claims, name: string, text: string, params: Param[], select: string): Promise<Response> {
    const args = (text ? JSON.parse(text) : Object.fromEntries(params.filter(([key]) => !RESERVED.has(key)))) as Json
    const given = Object.keys(args)
    const candidates = (await catalog.functions(name)).filter((fn) => given.every((key) => fn.args.includes(key)) && fn.args.slice(0, fn.required).every((key) => given.includes(key)))
    if (candidates.length !== 1) throw new RestError(404, 'PGRST202', `Could not find the function public.${name}(${given.join(', ')}) in the schema cache`, `${candidates.length} candidates`)
    const fn = candidates[0]
    const typed = given.map((key) => `${q(key)} ${fn.types[fn.args.indexOf(key)]}`)
    const call = `public.${q(name)}(${given.map((key) => `${q(key)} := a.${q(key)}`).join(', ')})`
    const from = given.length ? `json_to_record(${lit8(JSON.stringify(args))}::json) as a(${typed.join(', ')}), ` : ''
    return as(claims, request, async (tx) => {
      if (fn.ret === 'void') {
        await tx.query(given.length ? `select ${call} from ${from.replace(/, $/, '')}` : `select ${call}`)
        return new Response(null, { status: 204 })
      }
      if (!fn.composite) {
        const { rows } = await tx.query<{ v: string | null }>(`select ${fn.retset ? `coalesce(json_agg(f), '[]')::text` : 'to_json(f)::text'} as v from ${from}lateral ${call} as f`)
        return new Response(rows[0]?.v ?? 'null', { status: 200, headers: { 'content-type': 'application/json' } })
      }
      const filters = params.filter(([key]) => text ? key !== 'select' : RESERVED.has(key) && key !== 'select')
      const inner = select === '*' && !filters.length ? `select f.* from ${from}lateral ${call} as f` : null
      const sql = inner ?? await readSql(catalog, fn.ret.replace(/^public\./, ''), 't0', select, [...filters], [], `(select f.* from ${from}lateral ${call} as f)`)
      const { rows } = await tx.query<{ body: string; n: string }>(`select coalesce(json_agg(r), '[]')::text as body, count(*) as n from (${sql}) r`)
      if (fn.retset) return reply(rows[0].body, Number(rows[0].n), null, request)
      const body = rows[0].body.replace(/^\s*\[/, '').replace(/\]\s*$/, '') || 'null'
      return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } })
    })
  }

  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  async function userById(id: string) {
    const { rows } = await db.query<Json>(`select to_jsonb(u) as u from auth.users u where id = $1`, [id])
    const user = rows[0]?.u as Json | undefined
    if (!user) return null
    return { id: user.id, aud: 'authenticated', role: 'authenticated', email: user.email, phone: user.phone ?? '', email_confirmed_at: user.email_confirmed_at, confirmed_at: user.email_confirmed_at,
      app_metadata: user.raw_app_meta_data ?? {}, user_metadata: user.raw_user_meta_data ?? {}, identities: [], created_at: user.created_at, updated_at: user.updated_at, banned_until: user.banned_until, is_anonymous: false }
  }

  const passwords = new Map<string, string>()
  async function sessionFor(userId: string) {
    const user = await userById(userId)
    if (!user) throw new Error(`unknown user ${userId}`)
    const session = randomUUID()
    await db.query(`insert into auth.sessions(id, user_id, created_at, updated_at) values ($1, $2, now(), now())`, [session, userId])
    const now = Math.floor(Date.now() / 1000)
    const expires = now + 100 * 365 * 24 * 3600
    const token = encodeToken({ iss: 'kundresan', sub: userId, aud: 'authenticated', role: 'authenticated', email: user.email, session_id: session, aal: 'aal2', iat: now, exp: expires, app_metadata: user.app_metadata, user_metadata: user.user_metadata })
    return { access_token: token, token_type: 'bearer', expires_in: expires - now, expires_at: expires, refresh_token: `r-${session}`, user }
  }

  async function auth(request: Request, path: string): Promise<Response> {
    if (path === 'user' && request.method === 'GET') {
      const claims = claimsOf(request)
      const user = claims.sub ? await userById(claims.sub) : null
      return user ? json(user) : json({ code: 403, error_code: 'user_not_found', msg: 'User from sub claim in JWT does not exist' }, 403)
    }
    // Lösenordet som kontot skapades med, som plattformen. Bara konton skapade genom admin-API:t har ett.
    if (path === 'token' && request.method === 'POST' && new URL(request.url).searchParams.get('grant_type') === 'password') {
      const { email, password } = JSON.parse(await request.text()) as Json
      const { rows } = await db.query<{ id: string }>('select id from auth.users where email = $1', [String(email).toLowerCase()])
      if (!rows[0] || !password || passwords.get(rows[0].id) !== password) return json({ code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400)
      return json(await sessionFor(rows[0].id))
    }
    if (path.startsWith('admin/users')) {
      if (claimsOf(request).role !== 'service_role') return json({ msg: 'not admin' }, 403)
      const id = path.split('/')[2]
      if (request.method === 'GET' && id) { const user = await userById(id); return user ? json(user) : json({ code: 404, error_code: 'user_not_found', msg: 'User not found' }, 404) }
      if (request.method === 'GET') {
        const { rows } = await db.query<{ id: string }>('select id from auth.users where deleted_at is null order by created_at')
        return json({ users: await Promise.all(rows.map((row) => userById(row.id))), aud: 'authenticated' })
      }
      const body = JSON.parse(await request.text()) as Json
      if (request.method === 'POST') {
        const created = randomUUID()
        await db.query(`insert into auth.users(id, aud, role, email, raw_app_meta_data, raw_user_meta_data, email_confirmed_at, created_at, updated_at) values ($1,'authenticated','authenticated',$2,$3,$4,case when $5 then now() end,now(),now())`,
          [created, String(body.email).toLowerCase(), JSON.stringify(body.app_metadata ?? {}), JSON.stringify(body.user_metadata ?? {}), body.email_confirm === true])
        if (body.password) passwords.set(created, String(body.password))
        return json(await userById(created))
      }
      if (request.method === 'PUT' && id) {
        await db.query(`update auth.users set email = coalesce($2, email), raw_app_meta_data = coalesce(raw_app_meta_data, '{}') || $3, raw_user_meta_data = coalesce(raw_user_meta_data, '{}') || $4, updated_at = now() where id = $1`,
          [id, body.email ?? null, JSON.stringify(body.app_metadata ?? {}), JSON.stringify(body.user_metadata ?? {})])
        return json(await userById(id))
      }
    }
    return json({ msg: `Teststackens inloggning saknar ${request.method} ${path}` }, 501)
  }

  async function storage(request: Request, path: string): Promise<Response> {
    const failed = (status: number, message: string) => json({ statusCode: String(status), error: message, message }, status)
    const parts = path.split('/').map(decodeURIComponent)
    if (parts[0] === 'bucket') {
      const { rows } = await db.query<Json>('select to_jsonb(b) as b from storage.buckets b where ($1::text is null or id = $1)', [parts[1] ?? null])
      return parts[1] ? rows[0] ? json(rows[0].b) : failed(404, 'Bucket not found') : json(rows.map((row) => row.b))
    }
    if (parts[0] !== 'object') return failed(501, `Teststackens fillager saknar ${path}`)
    const mode = ['sign', 'authenticated', 'info', 'list', 'public', 'upload'].includes(parts[1]) ? parts[1] : null
    const bucket = parts[mode ? 2 : 1]
    const name = parts.slice(mode ? 3 : 2).join('/')
    const key = `${bucket}/${name}`
    if (mode === 'sign' && request.method === 'GET') {
      const target = signed.get(new URL(request.url).searchParams.get('token') ?? '')
      const object = target === key ? objects.get(key) : undefined
      return object ? new Response(new Uint8Array(object.bytes), { headers: { 'content-type': object.contentType } }) : failed(400, 'InvalidJWT')
    }
    const claims = claimsOf(request)
    const { rows: buckets } = await db.query<{ file_size_limit: string | null; allowed_mime_types: string[] | null }>('select file_size_limit, allowed_mime_types from storage.buckets where id = $1', [bucket])
    if (!buckets[0]) return failed(404, 'Bucket not found')
    const visible = (target: string) => as(claims, request, async (tx) => (await tx.query<Json>('select to_jsonb(o) as o from storage.objects o where bucket_id = $1 and name = $2', [bucket, target])).rows[0]?.o as Json | undefined)
    if (mode === 'sign' && request.method === 'POST') {
      if (!await visible(name)) return failed(404, 'Object not found')
      const token = randomUUID()
      signed.set(token, key)
      return json({ signedURL: `/object/sign/${path.split('/').slice(2).join('/')}?token=${token}` })
    }
    if (mode === 'list') {
      const body = JSON.parse(await request.text()) as { prefix?: string; search?: string; limit?: number }
      const rows = await as(claims, request, async (tx) => (await tx.query<{ o: Json }>('select to_jsonb(o) as o from storage.objects o where bucket_id = $1 and starts_with(name, $2) order by name limit $3', [bucket, body.prefix ? `${body.prefix.replace(/\/$/, '')}/` : '', body.limit ?? 100])).rows)
      return json(rows.map((row) => ({ ...row.o, name: String(row.o.name).split('/').pop() })))
    }
    if (request.method === 'GET' || request.method === 'HEAD') {
      const row = await visible(name)
      const object = objects.get(key)
      if (!row || !object) return failed(404, 'Object not found')
      if (mode === 'info') return json({ ...row, size: object.bytes.length, content_type: object.contentType, contentType: object.contentType })
      return new Response(new Uint8Array(object.bytes), { headers: { 'content-type': object.contentType, 'content-length': String(object.bytes.length) } })
    }
    if (request.method === 'DELETE') {
      const body = JSON.parse(await request.text() || '{}') as { prefixes?: string[] }
      const names = body.prefixes ?? [name]
      const removed = await as(claims, request, async (tx) => (await tx.query<{ o: Json }>('delete from storage.objects o where bucket_id = $1 and name = any($2) returning to_jsonb(o) as o', [bucket, names])).rows, `select set_config('storage.operation', 'storage.object.delete_many', true), set_config('storage.allow_delete_query', 'true', true);`)
      for (const row of removed) objects.delete(`${bucket}/${row.o.name}`)
      return json(removed.map((row) => row.o))
    }
    if (request.method === 'POST' || request.method === 'PUT') {
      const upsert = request.method === 'PUT' || request.headers.get('x-upsert') === 'true'
      let bytes: Buffer, contentType: string
      if ((request.headers.get('content-type') ?? '').startsWith('multipart/form-data')) {
        const file = [...(await request.formData()).values()].find((value): value is File => typeof value !== 'string')
        if (!file) return failed(400, 'missing file')
        bytes = Buffer.from(await file.arrayBuffer()); contentType = file.type
      } else { bytes = Buffer.from(await request.arrayBuffer()); contentType = request.headers.get('content-type') ?? 'application/octet-stream' }
      contentType = contentType.split(';')[0]
      if (buckets[0].allowed_mime_types && !buckets[0].allowed_mime_types.includes(contentType)) return failed(415, `mime type ${contentType} is not supported`)
      if (buckets[0].file_size_limit && bytes.length > Number(buckets[0].file_size_limit)) return failed(413, 'The object exceeded the maximum allowed size')
      const id = randomUUID()
      try {
        await as(claims, request, (tx) => tx.query(`insert into storage.objects(id, bucket_id, name, metadata, version) values ($1, $2, $3, $4, $5)${upsert ? ' on conflict (bucket_id, name) do update set metadata = excluded.metadata, version = excluded.version, updated_at = now()' : ''}`,
          [id, bucket, name, JSON.stringify({ size: bytes.length, mimetype: contentType, eTag: `"${id}"` }), randomUUID()]))
      } catch (error) {
        const failure = pgError(error)
        return failure.code === '23505' ? json({ statusCode: '409', error: 'Duplicate', message: 'The resource already exists' }, 400) : failed(failure.status, failure.message)
      }
      objects.set(key, { bytes, contentType })
      return json({ Id: id, Key: key })
    }
    return failed(501, `Teststackens fillager saknar ${request.method} ${path}`)
  }

  return {
    db, objects, failures,
    async handle(request) {
      const url = new URL(request.url)
      const [, area, , rest1] = /^\/(rest|auth|storage)\/(v1)\/(.*)$/.exec(url.pathname) ?? []
      let response: Response
      try {
        response = area === 'rest' ? await rest(request, rest1) : area === 'auth' ? await auth(request, rest1) : area === 'storage' ? await storage(request, rest1) : json({ message: 'no route' }, 404)
      } catch (error) {
        const failure = pgError(error)
        response = json({ code: failure.code, message: failure.message, details: failure.details, hint: failure.hint }, failure.status)
      }
      if (response.status >= 400) failures.push({ path: `${request.method} ${url.pathname}${url.search}`.slice(0, 300), status: response.status, body: (await response.clone().text()).slice(0, 600) })
      return response
    },
    async signIn(userId) {
      return { name: keys.cookie, value: `base64-${Buffer.from(JSON.stringify(await sessionFor(userId))).toString('base64url')}` }
    },
  }
}
