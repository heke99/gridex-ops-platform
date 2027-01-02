// r443: gemensam provstack för routes, server actions och sidor mot riktig SQL.
// Hela supabase/schema.sql körs i PGlite och global fetch ersätts av en
// PostgREST-lik brygga, så de riktiga klienterna i lib/supabase/{server,service}.ts,
// de riktiga vakterna och de riktiga databasfunktionerna körs med samma identitet
// som i drift: service_role för servicenyckeln och authenticated (RLS på) för
// sessionen. Bara `cookies()` och nätet är ersatta. Skrivningar sparas.
// Grammatik som inte stöds ger fel och hamnar i `unsupported`, så en fråga kan
// aldrig passera för att ett bolagsfilter tyst ignorerats.
import type { PGlite } from '@electric-sql/pglite'
import { ADMIN_SELECTED_COMPANY_COOKIE } from '@/lib/admin/navigationPreferences'
import { createFullCanonicalDatabase } from './fullCanonicalSchemaDatabase'

export type RestCall = { method: string; path: string; query: string; role: 'service_role' | 'authenticated'; sql: string; committedWrite?: boolean }
type ForeignKey = { name: string; child: string; parent: string; childColumns: string[]; parentColumns: string[] }
type Signature = { names: string[]; types: string[]; returnsSet: boolean; readOnly: boolean }
type Embed = { alias: string; table: string; hint: string | null; inner: boolean; columns: string }

const BASE = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'https://unit-test-placeholder.supabase.co'
const SESSION_COOKIE = `sb-${new URL(BASE).hostname.split('.')[0]}-auth-token`

const ident = (name: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`identifierare ${name}`)
  return `"${name}"`
}
const literal = (value: string) => `'${value.replaceAll("'", "''")}'`
const unquote = (value: string) => value.length > 1 && value.startsWith('"') && value.endsWith('"')
  ? value.slice(1, -1).replace(/\\(.)/g, '$1') : value

/** Delar på kommatecken utanför parenteser och citattecken. */
function splitTop(input: string): string[] {
  const parts: string[] = []
  let depth = 0, quoted = false, current = ''
  for (let i = 0; i < input.length; i++) {
    const char = input[i]
    if (quoted && char === '\\') { current += char + (input[++i] ?? ''); continue }
    if (char === '"') quoted = !quoted
    if (!quoted && char === '(') depth++
    if (!quoted && char === ')') depth--
    if (!quoted && depth === 0 && char === ',') { parts.push(current); current = ''; continue }
    current += char
  }
  if (current) parts.push(current)
  return parts
}

/** `a->b->>c` på tabellalias `t`; ett okänt kolumnnamn löses som beräknad kolumn av Postgres. */
function columnSql(alias: string, path: string): string {
  const [column, ...steps] = path.split(/(->>|->)/)
  let sql = `${alias}.${ident(column)}`
  for (let i = 0; i < steps.length; i += 2) sql += `${steps[i]}${literal(steps[i + 1])}`
  return sql
}

const COMPARE: Record<string, string> = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }
function filterSql(alias: string, column: string, expression: string): string {
  if (expression.startsWith('not.')) return `not (${filterSql(alias, column, expression.slice(4))})`
  const dot = expression.indexOf('.')
  if (dot < 0) throw new Error(`filter ${column}=${expression}`)
  const operator = expression.slice(0, dot), raw = expression.slice(dot + 1), target = columnSql(alias, column)
  if (operator in COMPARE) return `${target} ${COMPARE[operator]} ${literal(unquote(raw))}`
  if (operator === 'in') {
    if (!/^\([\s\S]*\)$/.test(raw)) throw new Error(`in-lista ${raw}`)
    const values = splitTop(raw.slice(1, -1)).map(value => literal(unquote(value)))
    return values.length ? `${target} in (${values.join(',')})` : 'false'
  }
  if (operator === 'is' && ['null', 'true', 'false'].includes(raw)) return `${target} is ${raw}`
  if (operator === 'like' || operator === 'ilike') return `${target} ${operator} ${literal(unquote(raw).replaceAll('*', '%'))}`
  if (operator === 'match') return `${target} ~ ${literal(unquote(raw))}`
  if (operator === 'cs') return `${target} @> ${literal(raw)}`
  throw new Error(`operator ${operator}`)
}

function logicSql(alias: string, expression: string): string {
  const group = /^(not\.)?(and|or)\(([\s\S]*)\)$/.exec(expression)
  if (group) return `${group[1] ? 'not ' : ''}(${splitTop(group[3]).map(part => logicSql(alias, part)).join(` ${group[2]} `)})`
  const dot = expression.indexOf('.')
  if (dot < 0) throw new Error(`logisk term ${expression}`)
  return filterSql(alias, expression.slice(0, dot), expression.slice(dot + 1))
}

export function createNativeRestStack(openDatabase: () => Promise<PGlite> = () => createFullCanonicalDatabase(), traceWrites = false) {
  const calls: RestCall[] = [], unsupported: string[] = []
  const cookies = new Map<string, string>()
  const signatures = new Map<string, Signature[]>()
  let database: PGlite | null = null
  let foreignKeys: ForeignKey[] = []
  let originalFetch: typeof fetch | null = null
  const db = () => { if (!database) throw new Error('Provdatabasen är inte startad.'); return database }

  async function start(prepare?: (db: PGlite) => Promise<void>) {
    database = await openDatabase()
    // Så är Supabase uppsatt, men plattformsstubben saknar det: service_role har
    // BYPASSRLS och policyernas auth.role()/auth.uid() får anropas av sessionen.
    await database.exec('alter role service_role with bypassrls; grant usage on schema auth to anon, authenticated, service_role')
    await prepare?.(database)
    foreignKeys = (await database.query<ForeignKey>(`select c.conname as name, child.relname as child, parent.relname as parent,
        (select array_agg(a.attname::text order by k.ord) from unnest(c.conkey) with ordinality k(num, ord)
          join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.num) as "childColumns",
        (select array_agg(a.attname::text order by k.ord) from unnest(c.confkey) with ordinality k(num, ord)
          join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.num) as "parentColumns"
      from pg_constraint c join pg_class child on child.oid = c.conrelid join pg_class parent on parent.oid = c.confrelid
      where c.contype = 'f' and child.relnamespace = 'public'::regnamespace and parent.relnamespace = 'public'::regnamespace`)).rows
    originalFetch = globalThis.fetch
    globalThis.fetch = handle as typeof fetch
  }
  async function stop() {
    if (originalFetch) globalThis.fetch = originalFetch
    await database?.close()
    database = null
  }

  /** Loggar in användaren (riktig sessionskaka) och väljer bolag som bolagsväljaren gör. */
  function signIn(userId: string | null, companyId: string | null = null) {
    cookies.clear()
    if (companyId) cookies.set(ADMIN_SELECTED_COMPANY_COOKIE, companyId)
    if (!userId) return
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const expires = Math.floor(Date.now() / 1000) + 3600
    const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: userId, role: 'authenticated', aud: 'authenticated', exp: expires })}.${encode('syntetisk')}`
    cookies.set(SESSION_COOKIE, `base64-${encode({ access_token: token, refresh_token: 'syntetisk', token_type: 'bearer',
      expires_in: 3600, expires_at: expires, user: { id: userId, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } })}`)
  }
  const cookieStore = {
    get: (name: string) => cookies.has(name) ? { name, value: cookies.get(name)! } : undefined,
    getAll: () => [...cookies].map(([name, value]) => ({ name, value })),
    set: () => undefined,
  }

  function relation(table: string, embed: Embed): { fk: ForeignKey; toOne: boolean } {
    const candidates = foreignKeys.filter(fk => (fk.child === table && fk.parent === embed.table) || (fk.parent === table && fk.child === embed.table))
      .filter(fk => !embed.hint || fk.name === embed.hint || fk.childColumns.includes(embed.hint))
    // PostgREST svarar PGRST201 vid flera möjliga relationer; bryggan gissar inte heller.
    if (candidates.length !== 1) throw new Error(`relation ${table} -> ${embed.table}${embed.hint ? `!${embed.hint}` : ''}: ${candidates.length}`)
    return { fk: candidates[0], toOne: candidates[0].child === table }
  }

  function parseSelect(select: string) {
    const columns: string[] = [], embeds: Embed[] = []
    for (const raw of splitTop(select.replace(/\s+/g, ''))) {
      const nested = /^(?:([a-z_][a-z0-9_]*):)?([a-z_][a-z0-9_]*)((?:![a-z_][a-z0-9_]*)*)\(([\s\S]*)\)$/i.exec(raw)
      if (nested) {
        const modifiers = nested[3].split('!').filter(Boolean)
        embeds.push({ alias: nested[1] ?? nested[2], table: nested[2], inner: modifiers.includes('inner'),
          hint: modifiers.find(value => !['inner', 'left'].includes(value)) ?? null, columns: nested[4] })
        continue
      }
      const plain = /^(?:([a-z_][a-z0-9_]*):)?(\*|[a-z_][a-z0-9_>-]*)$/i.exec(raw)
      if (!plain) throw new Error(`kolumn ${raw}`)
      columns.push(raw)
    }
    return { columns, embeds }
  }

  type Scoped = Array<[string, string]>
  let aliases = 0
  /** En SELECT med egna filter, inbäddade relationer och `!inner` som villkor. */
  function selectSql(table: string, select: string, params: Scoped, join?: (alias: string) => string) {
    const alias = `t${aliases++}`
    const { columns, embeds } = parseSelect(select)
    const where = join ? [join(alias)] : []
    const orders: string[] = []
    const nested = new Map<string, Scoped>(embeds.map(embed => [embed.alias, []]))
    for (const [key, value] of params) {
      const dot = key.indexOf('.')
      if (dot > 0) {
        const own = nested.get(key.slice(0, dot))
        if (!own) throw new Error(`filter på okänd relation ${key}`)
        own.push([key.slice(dot + 1), value])
      } else if (join && key === 'order') orders.push(value)
      else if (key === 'or' || key === 'and') where.push(logicSql(alias, `${key}${value}`))
      else where.push(filterSql(alias, key, value))
    }
    const output = columns.map(raw => {
      if (raw === '*') return `${alias}.*`
      const [name, path] = raw.includes(':') ? raw.split(':') : [raw.split(/->>|->/).at(-1)!, raw]
      return `${columnSql(alias, path)} as ${ident(name)}`
    })
    for (const embed of embeds) {
      const { fk, toOne } = relation(table, embed)
      const own = toOne ? fk.childColumns : fk.parentColumns, other = toOne ? fk.parentColumns : fk.childColumns
      const inner = selectSql(embed.table, embed.columns, nested.get(embed.alias)!, child =>
        own.map((column, i) => `${child}.${ident(other[i])} = ${alias}.${ident(column)}`).join(' and '))
      if (embed.inner) where.push(`exists (select 1 ${inner.from})`)
      output.push(`(select ${toOne ? 'to_jsonb(e)' : `coalesce(jsonb_agg(to_jsonb(e)), '[]')`} from (${inner.sql}) e) as ${ident(embed.alias)}`)
    }
    const from = `from public.${ident(table)} ${alias}${where.length ? ` where ${where.join(' and ')}` : ''}`
    // PostgREST sorts the embedded rows inside each parent, before JSON aggregation.
    const order = orders.length ? orderSql(alias, orders.join(',')) : ''
    return { alias, from, sql: `select ${output.join(', ') || '1'} ${from}${order}` }
  }

  function orderSql(alias: string, order: string): string {
    return ` order by ${order.split(',').map(part => {
      const [column, ...modifiers] = part.split('.')
      return [columnSql(alias, column), ...modifiers.map(modifier => {
        const known = ({ asc: 'asc', desc: 'desc', nullsfirst: 'nulls first', nullslast: 'nulls last' } as Record<string, string>)[modifier]
        if (!known) throw new Error(`order ${part}`)
        return known
      })].join(' ')
    }).join(', ')}`
  }

  async function rpcSql(name: string, args: Record<string, unknown>) {
    if (!signatures.has(name)) {
      signatures.set(name, (await db().query<{ names: string[] | null; types: string[]; returns_set: boolean; read_only: boolean }>(
        `select proargnames as names, proargtypes::regtype[]::text[] as types, proretset as returns_set, provolatile <> 'v' as read_only
           from pg_proc where pronamespace = 'public'::regnamespace and proname = $1`, [name])).rows
        .map(row => ({ names: (row.names ?? []).slice(0, row.types.length), types: row.types, returnsSet: row.returns_set, readOnly: row.read_only })))
    }
    const keys = Object.keys(args)
    const signature = signatures.get(name)!.find(candidate => keys.every(key => candidate.names.includes(key)))
    if (!signature) throw new Error(`public.${name}(${keys.join(', ')}) finns inte`)
    const call = `public.${ident(name)}(${keys.map(key => {
      const type = signature.types[signature.names.indexOf(key)], value = args[key]
      const sql = value === null || value === undefined ? 'null'
        : Array.isArray(value) && type.endsWith('[]') ? `array(select jsonb_array_elements_text(${literal(JSON.stringify(value))}::jsonb))`
        : literal(typeof value === 'object' ? JSON.stringify(value) : String(value))
      return `${ident(key)} => ${sql}::${type}`
    }).join(', ')})`
    return { readOnly: signature.readOnly, sql: signature.returnsSet
      ? `select coalesce(json_agg(r), '[]')::text as body, count(*)::int as total from ${call} r`
      : `select coalesce(to_json(${call})::text, 'null') as body, 1 as total` }
  }

  async function handle(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const request = new Request(input, init)
    const url = new URL(request.url)
    if (url.origin !== new URL(BASE).origin) throw new Error(`Externt anrop är stoppat i provet: ${url.origin}`)
    const token = request.headers.get('authorization')?.replace(/^Bearer /i, '') ?? ''
    const claims = token.split('.').length === 3 ? JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()) as { sub?: string } : null
    if (url.pathname === '/auth/v1/user') {
      return claims?.sub ? Response.json({ id: claims.sub, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
        : Response.json({ message: 'no session' }, { status: 401 })
    }
    if (!url.pathname.startsWith('/rest/v1/')) throw new Error(`Anropet stöds inte i provet: ${url.pathname}`)
    const role = claims?.sub ? 'authenticated' as const : 'service_role' as const
    const path = url.pathname.slice('/rest/v1/'.length), method = request.method
    const text = ['POST', 'PATCH'].includes(method) ? await request.text() : ''
    const body = text ? JSON.parse(text) as unknown : undefined
    const prefer = request.headers.get('prefer') ?? ''
    const call: RestCall = { method, path, query: decodeURIComponent(url.search), role, sql: '' }
    calls.push(call)
    try {
      let count: string | null = null
      // PostgREST kör STABLE och IMMUTABLE i en skrivskyddad transaktion, även vid POST. FOR SHARE ger då 25006.
      let readOnly = false
      if (path.startsWith('rpc/')) ({ sql: call.sql, readOnly } = await rpcSql(path.slice(4), (body ?? {}) as Record<string, unknown>))
      else {
        const table = path, filters: Scoped = []
        let select = '*', order = '', limit = '', offset = '', conflict = ''
        for (const [key, value] of url.searchParams) {
          if (key === 'select') select = value
          else if (key === 'order') order = value
          else if (key === 'limit') limit = ` limit ${Number(value)}`
          else if (key === 'offset') offset = ` offset ${Number(value)}`
          else if (key === 'on_conflict') conflict = value
          else if (key !== 'columns') filters.push([key, value])
        }
        const wantsRows = prefer.includes('return=representation')
        const returned = `select ${wantsRows ? `coalesce(json_agg(r), '[]')::text` : 'null::text'} as body, count(*)::int as total`
        if (method === 'GET' || method === 'HEAD') {
          const query = selectSql(table, select, filters)
          if (prefer.includes('count=exact')) count = `select count(*)::int as total ${query.from}`
          call.sql = `select coalesce(json_agg(r), '[]')::text as body, count(*)::int as total from (${query.sql}${order ? orderSql(query.alias, order) : ''}${limit}${offset}) r`
        } else {
          const { alias, from } = selectSql(table, '*', filters)
          const projection = wantsRows ? selectSql('__written', select, []).sql.replaceAll('public."__written"', '"__written"') : 'select 1 from "__written"'
          const row = `jsonb_populate_recordset(null::public.${ident(table)}, ${literal(JSON.stringify(Array.isArray(body) ? body : [body]))}::jsonb)`
          const columns = [...new Set((Array.isArray(body) ? body : [body]).flatMap(value => Object.keys((value ?? {}) as object)))].map(ident)
          let write: string
          if (method === 'POST') {
            const resolution = prefer.includes('resolution=merge-duplicates')
              ? ` on conflict (${conflict.split(',').map(ident).join(', ')}) do update set ${columns.map(column => `${column} = excluded.${column}`).join(', ')}`
              : prefer.includes('resolution=ignore-duplicates') ? ' on conflict do nothing' : ''
            write = `insert into public.${ident(table)} (${columns.join(', ')}) select ${columns.join(', ')} from ${row}${resolution}`
          } else if (method === 'PATCH') {
            write = `update public.${ident(table)} ${alias} set ${columns.map(column => `${column} = n.${column}`).join(', ')} from ${row} n${from.includes(' where ') ? from.slice(from.indexOf(' where ')) : ''}`
          } else if (method === 'DELETE') {
            write = `delete from public.${ident(table)} ${alias}${from.includes(' where ') ? from.slice(from.indexOf(' where ')) : ''}`
          } else throw new Error(`metod ${method}`)
          // return=minimal counts rows without reading back protected columns.
          const returning = wantsRows ? (method === 'POST' ? '*' : `${alias}.*`) : '1'
          call.sql = `with "__written" as (${write} returning ${returning}) ${returned} from (${projection}) r`
        }
      }
      const result = await db().transaction(async tx => {
        await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(role === 'service_role' ? { role } : { role, sub: claims!.sub, aud: 'authenticated' })])
        const billingRun = request.headers.get('x-gridex-billing-run')
        if (billingRun) await tx.query("select set_config('request.headers', $1, true)", [JSON.stringify({ 'x-gridex-billing-run': billingRun })])
        await tx.exec(`set local role ${role}`)
        await tx.exec('set local row_security = on')
        if (readOnly) await tx.exec('set transaction read only')
        const total = count ? (await tx.query<{ total: number }>(count)).rows[0].total : null
        const row = (await tx.query<{ body: string | null; total: number }>(call.sql)).rows[0]
        // PostgreSQL reports this transaction's writes, including triggers.
        // Mark the call only after the actual commit succeeds.
        const wrote = traceWrites && !readOnly && method !== 'GET' && method !== 'HEAD' && (await tx.query<{ changed: boolean }>(
          'select exists(select from pg_stat_xact_user_tables where n_tup_ins+n_tup_upd+n_tup_del>0) as changed',
        )).rows[0].changed
        return { total, row, wrote }
      })
      if (result.wrote) call.committedWrite = true
      const headers: Record<string, string> = { 'content-type': 'application/json' }
      const total = result.total ?? (path.startsWith('rpc/') && prefer.includes('count=exact') ? result.row.total : null)
      if (total !== null) headers['content-range'] = `${result.row.total ? `0-${result.row.total - 1}` : '*'}/${total}`
      if (method === 'HEAD' || result.row.body === null) return new Response(null, { status: method === 'POST' ? 201 : 200, headers })
      if (request.headers.get('accept')?.includes('vnd.pgrst.object')) {
        const rows = JSON.parse(result.row.body) as unknown
        const list = Array.isArray(rows) ? rows : [rows]
        return list.length === 1 ? Response.json(list[0], { headers })
          : Response.json({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${list.length} rows` }, { status: 406 })
      }
      return new Response(result.row.body, { status: method === 'POST' && !path.startsWith('rpc/') ? 201 : 200, headers })
    } catch (error) {
      const failure = error as { code?: string; message?: string; detail?: string; hint?: string }
      if (!failure.code) unsupported.push(`${method} ${path}${call.query}: ${failure.message}`)
      return Response.json({ code: failure.code ?? 'XX000', message: failure.message, details: failure.detail ?? null, hint: failure.hint ?? null },
        { status: failure.code === '42501' ? 403 : 400 })
    }
  }

  return { start, stop, db, signIn, cookieStore, calls, unsupported }
}
export type NativeRestStack = ReturnType<typeof createNativeRestStack>
