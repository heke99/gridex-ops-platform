// supabase-js over PGlite where every RPC and update is committed, for flows that
// read back what an earlier step stored. Reads use postgrestBridgeFetch. RPCs run
// the real function as service_role with the claims PostgREST would set.
import type { PGlite } from '@electric-sql/pglite'
import { createClient } from '@supabase/supabase-js'
import { postgrestBridgeFetch, type BridgeRequest } from './twoTenantNativeSql'

export type CommittedCall = { name: string; args: Record<string, unknown>; error: string | null }

/** The bridge as a plain fetch, for tests that keep the application's own client. */
export function committedServiceFetch(db: () => PGlite, calls: CommittedCall[] = [], reads: BridgeRequest[] = []) {
  const read = postgrestBridgeFetch(db, reads)
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work)
    queue = next.catch(() => undefined)
    return next
  }
  return (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => serial(async () => {
    const path = new URL(input instanceof Request ? input.url : String(input)).pathname.replace(/^\/rest\/v1\//, '')
    if (!path.startsWith('rpc/')) return read(input, init)
    const name = path.slice(4)
    if (!/^[a-z0-9_]+$/.test(name)) throw new Error('Unsupported RPC name')
    const args = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    const keys = Object.keys(args)
    const call: CommittedCall = { name, args, error: null }
    calls.push(call)
    await db().exec('begin')
    try {
      await db().query(`select set_config('request.jwt.claims','{"role":"service_role"}',true)`)
      await db().exec('set local role service_role')
      const types = (await db().query<{ names: string[]; types: string[] }>(
        `select proargnames names,proargtypes::regtype[]::text[] types from pg_proc where pronamespace='public'::regnamespace and proname=$1`, [name])).rows[0]
      if (!types) throw new Error(`No public.${name}`)
      const values = keys.map(key => args[key] === null || typeof args[key] !== 'object' ||
        (Array.isArray(args[key]) && types.types[types.names.indexOf(key)].endsWith('[]')) ? args[key] : JSON.stringify(args[key]))
      const { rows } = await db().query<{ result: unknown }>(`select public.${name}(${keys.map((key, i) =>
        `${key} => $${i + 1}::${types.types[types.names.indexOf(key)]}`).join(',')}) result`, values)
      await db().exec('commit')
      return Response.json(rows[0]?.result ?? null)
    } catch (error) {
      await db().exec('rollback')
      const failure = error as { code?: string; message?: string; detail?: string }
      call.error = failure.message ?? String(error)
      return Response.json({ code: failure.code ?? 'XX000', message: call.error, details: failure.detail ?? null }, { status: 400 })
    }
  })
}

export function committedServiceClient(db: () => PGlite, calls: CommittedCall[] = [], reads: BridgeRequest[] = []) {
  return createClient('https://synthetic.example.test', 'synthetic-service-key', {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: committedServiceFetch(db, calls, reads) },
  })
}
