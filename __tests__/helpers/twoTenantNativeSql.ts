// Two-tenant native SQL harness: routes keep their real handlers, and the
// Supabase client boundary is replaced by an adapter that runs the REAL SQL
// function from the captured schema (supabase/schema.sql in PGlite) with the
// same caller identity PostgREST would set: service_role for supabaseService,
// an authenticated JWT (sub = user) for the session client. Every call runs in
// its own transaction that is rolled back, so fixtures stay unchanged.
import type { PGlite } from '@electric-sql/pglite'

export type NativeCaller = { role: 'service_role' } | { role: 'authenticated'; userId: string }
export type NativeResult = { data: unknown; error: { code: string; message: string } | null }
type Signature = { names: string[]; types: string[]; returnsSet: boolean }

export const SYNTHETIC_PERMISSIONS = [
  'communication.read', 'customers.read', 'contracts.read', 'metering.read', 'billing_underlay.export',
] as const

export type TwoTenantIds = {
  companyA: string; companyB: string; adminA: string; adminB: string
}

/** Seeds two active companies, one active accepted admin member in each, and
 * company-scoped allow grants for the given permissions (default: all above). */
export async function seedTwoTenants(db: PGlite, ids: TwoTenantIds, permissions: readonly string[] = SYNTHETIC_PERMISSIONS) {
  await db.exec('set session_replication_role = replica')
  await db.query(`insert into auth.users(id, email_confirmed_at) values ($1, now()), ($2, now())`, [ids.adminA, ids.adminB])
  await db.query(`insert into public.user_profiles(id, user_status) values ($1, 'active'), ($2, 'active')`, [ids.adminA, ids.adminB])
  await db.query(`insert into public.companies(id, name, status) values ($1, 'Synthetic A', 'active'), ($2, 'Synthetic B', 'active')`,
    [ids.companyA, ids.companyB])
  await db.query(`insert into public.company_memberships(company_id, user_id, membership_role, status, is_active, accepted_at)
    values ($1, $2, 'admin', 'active', true, now()), ($3, $4, 'admin', 'active', true, now())`,
  [ids.companyA, ids.adminA, ids.companyB, ids.adminB])
  for (const key of permissions) {
    await db.query(`insert into public.permissions(key, name, is_active) values ($1, $1, true) on conflict do nothing`, [key])
  }
  await db.query(`insert into public.user_permissions(user_id, company_id, permission_id, permission_key, effect, status, is_active)
    select m.u, m.c, p.id, p.key, 'allow', 'active', true
    from (values ($1::uuid, $2::uuid), ($3::uuid, $4::uuid)) m(u, c)
    join public.permissions p on p.key = any($5::text[])`,
  [ids.adminA, ids.companyA, ids.adminB, ids.companyB, [...permissions]])
  await db.exec('set session_replication_role = origin')
}

const signatures = new Map<string, Signature[]>()
async function signaturesOf(db: PGlite, name: string): Promise<Signature[]> {
  let found = signatures.get(name)
  if (!found) {
    const rows = (await db.query<{ names: string[] | null; types: string[]; returns_set: boolean }>(
      `select proargnames as names, proargtypes::regtype[]::text[] as types, proretset as returns_set
         from pg_proc where pronamespace = 'public'::regnamespace and proname = $1`, [name])).rows
    found = rows.map(row => ({ names: (row.names ?? []).slice(0, row.types.length), types: row.types, returnsSet: row.returns_set }))
    signatures.set(name, found)
  }
  return found
}

const rolesPrepared = new WeakSet<PGlite>()
let queue: Promise<unknown> = Promise.resolve()
/** PGlite has one connection: serialize calls so concurrent route RPCs never share a transaction. */
function serialized<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work)
  queue = next.catch(() => undefined)
  return next
}

export function callNative(db: PGlite, caller: NativeCaller, name: string, args: Record<string, unknown> = {}): Promise<NativeResult> {
  return serialized(async () => {
    const keys = Object.keys(args)
    const candidates = await signaturesOf(db, name)
    // A function the captured schema does not have yet answers as PostgREST does for an undeployed one.
    if (candidates.length === 0) return { data: null, error: { code: 'PGRST202', message: `Could not find the function public.${name}` } }
    const signature = candidates.find(candidate => keys.every(key => candidate.names.includes(key)))
    if (!signature) throw new Error(`No public.${name} accepts ${keys.join(', ')}`)
    const values = keys.map(key => {
      const value = args[key]
      const type = signature.types[signature.names.indexOf(key)]
      if (value !== null && typeof value === 'object' && !(Array.isArray(value) && type.endsWith('[]'))) return JSON.stringify(value)
      return value ?? null
    })
    const call = `public.${name}(${keys.map((key, i) => `${key} => $${i + 1}::${signature.types[signature.names.indexOf(key)]}`).join(', ')})`
    return inCallerTransaction(db, caller, async () => {
      if (signature.returnsSet) {
        return { data: (await db.query(`select * from ${call}`, values)).rows, error: null }
      }
      const rows = (await db.query<{ result: unknown }>(`select ${call} as result`, values)).rows
      return { data: rows[0]?.result ?? null, error: null }
    })
  })
}

/** Runs plain SQL with the identity PostgREST would use, in a rolled-back transaction (RLS canary). */
export function selectAs(db: PGlite, caller: NativeCaller, sql: string, params: unknown[] = []): Promise<NativeResult> {
  return serialized(() => inCallerTransaction(db, caller, async () => ({ data: (await db.query(sql, params)).rows, error: null })))
}

async function inCallerTransaction(db: PGlite, caller: NativeCaller, work: () => Promise<NativeResult>): Promise<NativeResult> {
  if (!rolesPrepared.has(db)) {
    // Supabase's service_role has BYPASSRLS; the platform stub role does not.
    await db.exec('alter role service_role with bypassrls')
    rolesPrepared.add(db)
  }
  const claims = caller.role === 'service_role'
    ? { role: 'service_role' }
    : { role: 'authenticated', sub: caller.userId, aud: 'authenticated' }
  await db.exec('begin')
  try {
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)])
    await db.exec(`set local role ${caller.role}`)
    // PostgREST runs authenticated requests with row_security on; match it so policies filter rather than error.
    if (caller.role === 'authenticated') await db.exec('set local row_security = on')
    return await work()
  } catch (error) {
    const failure = error as { code?: string; message?: string }
    return { data: null, error: { code: failure.code ?? 'XX000', message: failure.message ?? String(error) } }
  } finally {
    await db.exec('rollback')
  }
}

export type BridgeRequest = { method: string; table: string; query: string; sql?: string }

/** A PostgREST-shaped fetch for supabase-js over PGlite, enough for the portal
 * reads under test: GET with a plain column select, eq/neq/in/is/lt/lte/gt/gte
 * filters (plus not.is.null, not.in, ilike), aliases, order, limit and offset, executed as the table owner (service_role bypasses
 * RLS in Supabase); POST /rpc/<fn> runs the real function as service_role.
 * Writes (access logs) are acknowledged and recorded, not stored. Any other
 * grammar (embeds, or=, ranges) fails loudly so an unsupported read cannot pass. */
export function postgrestBridgeFetch(db: () => PGlite, log: BridgeRequest[] = [], rpcLog?: NativeCall[]) {
  const ident = (name: string) => {
    if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Unsupported PostgREST identifier ${name}`)
    return `"${name}"`
  }
  const operators: Record<string, string> = { eq: '=', neq: '<>', lt: '<', lte: '<=', gt: '>', gte: '>=' }
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const method = (init?.method ?? 'GET').toUpperCase()
    const path = url.pathname.replace(/^\/rest\/v1\//, '')
    if (path.startsWith('rpc/')) {
      const name = path.slice(4)
      const args = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}
      const entry: NativeCall = { name, args, caller: { role: 'service_role' } }
      rpcLog?.push(entry)
      entry.result = await callNative(db(), entry.caller, name, args)
      return entry.result.error
        ? Response.json(entry.result.error, { status: 400 })
        : Response.json(entry.result.data)
    }
    const schema = new Headers(init?.headers).get('accept-profile') ?? 'public'
    const entry: BridgeRequest = { method, table: path, query: url.search }
    log.push(entry)
    if (method !== 'GET') return new Response(null, { status: 201 })
    const values: unknown[] = []
    const where: string[] = []
    let columns = '*', order = '', limit = '', offset = ''
    for (const [key, raw] of url.searchParams) {
      if (key === 'select') {
        columns = raw === '*' ? '*' : raw.split(',').map(part => { const [alias, column] = part.split(':'); return column ? `${ident(column)} as ${ident(alias)}` : ident(alias) }).join(', ')
      } else if (key === 'order') {
        order = ` order by ${raw.split(',').map(part => {
          const [column, ...modifiers] = part.split('.')
          return [ident(column), ...modifiers.map(modifier => ({ asc: 'asc', desc: 'desc', nullsfirst: 'nulls first', nullslast: 'nulls last' })[modifier] ?? (() => { throw new Error(`order ${modifier}`) })())].join(' ')
        }).join(', ')}`
      } else if (key === 'limit') {
        limit = ` limit ${Number(raw)}`
      } else if (key === 'offset') {
        offset = ` offset ${Number(raw)}`
      } else if (key === 'or' && /^\(customer_id\.is\.null,customer_id\.not\.in\.\([0-9a-f,-]+\)\)$/.test(raw)) {
        values.push(raw.match(/[0-9a-f]{8}-[0-9a-f-]{27}/g)!)
        where.push(`(customer_id is null or customer_id::text <> all($${values.length}::text[]))`)
      } else if (key === 'or' && path === 'customers' && /^\(id\.in\.\(([0-9a-f,-]+)\),merged_into_customer_id\.in\.\(\1\)\)$/.test(raw)) {
        values.push(raw.slice('(id.in.('.length, raw.indexOf(')')).split(','))
        where.push(`(id::text = any($${values.length}::text[]) or merged_into_customer_id::text = any($${values.length}::text[]))`)
      } else {
        const [op, ...rest] = raw.split('.')
        const value = rest.join('.')
        if (op in operators) { values.push(value); where.push(`${ident(key)}::text ${operators[op]} $${values.length}::text`) }
        else if (op === 'in') { values.push(value.replace(/^\(|\)$/g, '').split(',').map(item => item.replace(/^"|"$/g, ''))); where.push(`${ident(key)}::text = any($${values.length}::text[])`) }
        else if (op === 'is' && value === 'null') where.push(`${ident(key)} is null`)
        else if (op === 'not' && /^in\.\(.*\)$/.test(value)) { values.push(value.slice(4, -1).split(',')); where.push(`${ident(key)}::text <> all($${values.length}::text[])`) }
        else if (op === 'ilike') { values.push(value.replaceAll('*', '%')); where.push(`${ident(key)}::text ilike $${values.length}`) }
        else if (op === 'not' && value === 'is.null') where.push(`${ident(key)} is not null`)
        else throw new Error(`Unsupported PostgREST filter ${key}=${raw}`)
      }
    }
    entry.sql = `select ${columns} from ${ident(schema)}.${ident(path)}${where.length ? ` where ${where.join(' and ')}` : ''}${order}${limit}${offset}`
    return serialized(async () => {
      try {
        const rows = (await db().query(entry.sql!, values)).rows
        const single = new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object')
        if (single) return rows.length === 1 ? Response.json(rows[0]) : Response.json({ code: 'PGRST116', message: 'not one row' }, { status: 406 })
        return Response.json(rows)
      } catch (error) {
        const failure = error as { code?: string; message?: string }
        return Response.json({ code: failure.code, message: failure.message }, { status: 400 })
      }
    })
  }
}

export type NativeCall = { name: string; args: Record<string, unknown>; caller: NativeCaller; result?: NativeResult }
/** A Supabase-client shaped stub whose rpc runs the real SQL function. */
export function nativeClient(db: () => PGlite, caller: () => NativeCaller, log?: NativeCall[]) {
  return {
    rpc: async (name: string, args: Record<string, unknown> = {}, options?: { count?: string }) => {
      const entry: NativeCall = { name, args, caller: caller() }
      log?.push(entry)
      entry.result = await callNative(db(), entry.caller, name, args)
      // callNative returns all SQL rows without a PostgREST page limit.
      if (options?.count === 'exact' && Array.isArray(entry.result.data)) {
        return { ...entry.result, count: entry.result.data.length }
      }
      return entry.result
    },
  }
}
