// Samlad åtgärdsplan 2026-12-19, row 3v: an archived signing-link fullmakt
// closes the missing-fullmakt blockers it resolves, as a system actor, with one
// audit row per blocker. Runs the forward migration 20261219600000 in
// PostgreSQL (PGlite) over the powers_of_attorney, customer_blockers,
// customer_sites and audit_logs columns from supabase/schema.sql, with the real
// gridex_poa_validity_end_v1. Two companies. Not hosted RLS.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

type Row = Record<string, unknown>
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
const schema = read('supabase/schema.sql')
const MIGRATION = read('supabase/migrations/20261219600000_poa_signing_link_resolves_blockers.sql')

const A = 'a0000000-0000-4000-8000-000000000001', B = 'b0000000-0000-4000-8000-000000000001'
const CUSTOMER_A = 'c0000000-0000-4000-8000-000000000001', CUSTOMER_B = 'c0000000-0000-4000-8000-000000000002'
const SITE_A = 'd0000000-0000-4000-8000-000000000001', SITE_A2 = 'd0000000-0000-4000-8000-000000000002', SITE_B = 'd0000000-0000-4000-8000-000000000003'
const CONTRACT_A = 'e0000000-0000-4000-8000-000000000001', OTHER_CONTRACT = 'e0000000-0000-4000-8000-000000000002', CONTRACT_B = 'e0000000-0000-4000-8000-000000000003'
const POA_A = 'f0000000-0000-4000-8000-000000000001', POA_B = 'f0000000-0000-4000-8000-000000000002'
const DOC = '90000000-0000-4000-8000-000000000001'
let db: PGlite

const q = async <T extends Row = Row>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
async function failure(promise: Promise<unknown>): Promise<string> {
  try { await promise } catch (error) { return (error as Error).message }
  throw new Error('expected the database call to fail')
}
const resolve = (company: string, customer: string, site: string, contract: string, poa: string) =>
  q<{ result: Row }>('select public.gridex_resolve_poa_signing_link_blockers_v1($1, $2, $3, $4, $5, $6) as result',
    [company, customer, site, contract, poa, 'req-1']).then((rows) => rows[0].result)
const table = (name: string) => {
  const ddl = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \([\s\S]*?\n\);`))![0]
  return ddl.split('\n').slice(1, -1).filter((line) => /^    [a-z_][a-z0-9_]* /.test(line)).map((line) => {
    let column = line.trim().replace(/,$/, '').replace(/ NOT NULL/g, '')
    if (column.includes(' GENERATED ALWAYS AS')) column = column.slice(0, column.indexOf(' GENERATED ALWAYS AS'))
    if (/DEFAULT public\./.test(column)) column = column.slice(0, column.indexOf(' DEFAULT'))
    if (column.startsWith('id uuid')) column = 'id uuid primary key default gen_random_uuid()'
    return column
  }).join(', ')
}
const blocker = (id: string, company: string, customer: string, site: string | null, extra: Partial<Record<'type' | 'status' | 'contract' | 'created', string>> = {}) =>
  q(`insert into public.customer_blockers (id, company_id, customer_id, customer_site_id, contract_id, blocker_type, status, title, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, 'Saknar signerad fullmakt', coalesce($8::timestamptz, now() - interval '2 days'))`,
  [id, company, customer, site, extra.contract ?? null, extra.type ?? 'missing_power_of_attorney', extra.status ?? 'open', extra.created ?? null])
const statuses = () => q<{ id: string; status: string; resolved: boolean; actor: string | null }>(
  `select id::text, status, resolved_at is not null as resolved, metadata->>'resolvedBySystemActor' as actor from public.customer_blockers order by id`)
const bid = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema auth; create role anon; create role authenticated; create role service_role;
    create function auth.role() returns text language sql as $$select current_setting('test.role', true)$$;`)
  for (const name of ['powers_of_attorney', 'customer_blockers', 'customer_sites']) await db.exec(`create table public.${name} (${table(name)})`)
  await db.exec(`create table public.audit_logs (${table('audit_logs')}, check (actor_type in ('user', 'system')),
    check (actor_user_id is not null or nullif(system_actor, '') is not null))`)
  const start = schema.indexOf('CREATE FUNCTION public.gridex_poa_validity_end_v1(')
  await db.exec(schema.slice(start, schema.indexOf('\n$$;', start) + 4))
  await db.exec(MIGRATION)
})
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec(`select set_config('test.role', 'service_role', false);
    delete from public.audit_logs; delete from public.customer_blockers; delete from public.powers_of_attorney; delete from public.customer_sites;`)
  await q(`insert into public.customer_sites (id, company_id, customer_id) values ($1, $2, $3), ($4, $5, $6)`, [SITE_A, A, CUSTOMER_A, SITE_B, B, CUSTOMER_B])
  for (const [id, company, customer, site] of [[POA_A, A, CUSTOMER_A, SITE_A], [POA_B, B, CUSTOMER_B, SITE_B]]) {
    await q(`insert into public.powers_of_attorney (id, company_id, customer_id, customer_site_id, site_id, status, source, document_id,
        accepted_at, signed_at, valid_from, valid_to)
      values ($1, $2, $3, $4, $4, 'signed', 'ops_poa_signing_link', $5, now() - interval '1 day', now() - interval '1 day', current_date - 1, current_date + 300)`,
    [id, company, customer, site, DOC])
  }
})

describe('gridex_resolve_poa_signing_link_blockers_v1', () => {
  it('resolves only the missing-fullmakt blockers of this company, customer, facility and contract, as the system actor', async () => {
    await blocker(bid(1), A, CUSTOMER_A, SITE_A)
    await blocker(bid(2), A, CUSTOMER_A, SITE_A, { type: 'pending_power_of_attorney', status: 'pending_review', contract: CONTRACT_A })
    await blocker(bid(3), A, CUSTOMER_A, SITE_A, { contract: OTHER_CONTRACT })
    await blocker(bid(4), A, CUSTOMER_A, SITE_A, { type: 'grid_owner_unverified' })
    await blocker(bid(5), A, CUSTOMER_A, SITE_A2)
    await blocker(bid(6), A, CUSTOMER_A, SITE_A, { created: new Date(Date.now() + 60_000).toISOString() })
    await blocker(bid(7), B, CUSTOMER_B, SITE_B)
    await blocker(bid(8), A, CUSTOMER_A, SITE_A, { status: 'dismissed' })

    const result = await resolve(A, CUSTOMER_A, SITE_A, CONTRACT_A, POA_A)

    expect(result).toEqual({ outcome: 'resolved', resolved_blocker_ids: [bid(1), bid(2)] })
    expect(await statuses()).toEqual([
      { id: bid(1), status: 'resolved', resolved: true, actor: 'poa_signing_link' },
      { id: bid(2), status: 'resolved', resolved: true, actor: 'poa_signing_link' },
      { id: bid(3), status: 'open', resolved: false, actor: null },
      { id: bid(4), status: 'open', resolved: false, actor: null },
      { id: bid(5), status: 'open', resolved: false, actor: null },
      { id: bid(6), status: 'open', resolved: false, actor: null },
      { id: bid(7), status: 'open', resolved: false, actor: null },
      { id: bid(8), status: 'dismissed', resolved: false, actor: null },
    ])
    expect(await q(`select company_id, actor_user_id, actor_type, system_actor, entity_id, action, previous_status, new_status,
        metadata->>'power_of_attorney_id' as poa from public.audit_logs order by entity_id`)).toEqual([
      { company_id: A, actor_user_id: null, actor_type: 'system', system_actor: 'poa_signing_link', entity_id: bid(1),
        action: 'customer_blocker.resolved_by_power_of_attorney', previous_status: 'open', new_status: 'resolved', poa: POA_A },
      { company_id: A, actor_user_id: null, actor_type: 'system', system_actor: 'poa_signing_link', entity_id: bid(2),
        action: 'customer_blocker.resolved_by_power_of_attorney', previous_status: 'pending_review', new_status: 'resolved', poa: POA_A },
    ])
    expect(await q(`select resolved_by from public.customer_blockers where id = $1`, [bid(1)])).toEqual([{ resolved_by: null }])
  })

  it('is replay-safe: a second call resolves and audits nothing more', async () => {
    await blocker(bid(1), A, CUSTOMER_A, SITE_A)
    await resolve(A, CUSTOMER_A, SITE_A, CONTRACT_A, POA_A)
    expect(await resolve(A, CUSTOMER_A, SITE_A, CONTRACT_A, POA_A)).toEqual({ outcome: 'resolved', resolved_blocker_ids: [] })
    expect(await q(`select count(*)::int as n from public.audit_logs`)).toEqual([{ n: 1 }])
  })

  it('a blocker without a facility is resolved only when the customer has no other open facility', async () => {
    await blocker(bid(1), A, CUSTOMER_A, null)
    await q(`insert into public.customer_sites (id, company_id, customer_id) values ($1, $2, $3)`, [SITE_A2, A, CUSTOMER_A])
    expect((await resolve(A, CUSTOMER_A, SITE_A, CONTRACT_A, POA_A)).resolved_blocker_ids).toEqual([])
    await q(`update public.customer_sites set closed_at = now() where id = $1`, [SITE_A2])
    expect((await resolve(A, CUSTOMER_A, SITE_A, CONTRACT_A, POA_A)).resolved_blocker_ids).toEqual([bid(1)])
  })

  it('never reaches another company or customer', async () => {
    await blocker(bid(7), B, CUSTOMER_B, SITE_B)
    expect(await failure(resolve(A, CUSTOMER_B, SITE_B, CONTRACT_B, POA_B))).toContain('poa_not_found')
    expect(await failure(resolve(B, CUSTOMER_B, SITE_B, CONTRACT_B, POA_A))).toContain('poa_not_found')
    expect(await statuses()).toEqual([{ id: bid(7), status: 'open', resolved: false, actor: null }])
  })

  it.each([
    ['revoked', `update public.powers_of_attorney set revoked_at = now() where id = '${POA_A}'`, 'poa_not_usable'],
    ['not archived', `update public.powers_of_attorney set document_id = null where id = '${POA_A}'`, 'poa_not_usable'],
    ['another source', `update public.powers_of_attorney set source = 'website_api' where id = '${POA_A}'`, 'poa_not_usable'],
    ['another facility', `update public.powers_of_attorney set customer_site_id = '${SITE_A2}' where id = '${POA_A}'`, 'poa_not_usable'],
    ['first day ahead', `update public.powers_of_attorney set valid_from = current_date + 3 where id = '${POA_A}'`, 'poa_not_yet_valid'],
    ['validity ended', `update public.powers_of_attorney set valid_to = current_date - 1 where id = '${POA_A}'`, 'poa_ended'],
  ])('leaves every blocker open when the fullmakt is %s', async (_name, change, outcome) => {
    await blocker(bid(1), A, CUSTOMER_A, SITE_A)
    await db.exec(change)
    expect(await resolve(A, CUSTOMER_A, SITE_A, CONTRACT_A, POA_A)).toEqual({ outcome, resolved_blocker_ids: [] })
    expect(await statuses()).toEqual([{ id: bid(1), status: 'open', resolved: false, actor: null }])
    expect(await q(`select count(*)::int as n from public.audit_logs`)).toEqual([{ n: 0 }])
  })

  it('refuses anyone but the service role and a call without full scope', async () => {
    expect(await failure(resolve(A, CUSTOMER_A, SITE_A, null as unknown as string, POA_A))).toContain('poa_blocker_resolution_scope_required')
    await db.exec(`select set_config('test.role', 'authenticated', false)`)
    expect(await failure(resolve(A, CUSTOMER_A, SITE_A, CONTRACT_A, POA_A))).toContain('poa_blocker_resolution_service_role_required')
  })
})
