// 6A (samlad åtgärdsplan 2026-12-19, 4.2): one revocation command for staff and
// the customer. Runs the actual forward migration 20261219421000 in PostgreSQL
// (PGlite) over the powers_of_attorney and audit_logs columns from
// supabase/schema.sql, with the real gridex_poa_validity_end_v1. Two companies.
// Not hosted RLS or production qualification.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

type Row = Record<string, unknown>
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
const schema = read('supabase/schema.sql')
const MIGRATION = read('supabase/migrations/20261219421000_poa_revocation_rpc.sql')

const A = 'a0000000-0000-4000-8000-000000000001', B = 'b0000000-0000-4000-8000-000000000001'
const CUSTOMER_A = 'c0000000-0000-4000-8000-000000000001', CUSTOMER_B = 'c0000000-0000-4000-8000-000000000002'
const STAFF = 'e0000000-0000-4000-8000-000000000001'
const POA_A = 'f0000000-0000-4000-8000-000000000001', POA_B = 'f0000000-0000-4000-8000-000000000002'
let db: PGlite

const q = async <T extends Row = Row>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
async function failure(promise: Promise<unknown>): Promise<string> {
  try { await promise } catch (error) { return (error as Error).message }
  throw new Error('expected the database call to fail')
}
const revoke = (company: string, customer: string, poa: string, kind: string, actor: string | null, reason: string | null) =>
  q<{ result: Row }>('select public.gridex_revoke_power_of_attorney_v1($1, $2, $3, $4, $5, $6, $7) as result',
    [company, customer, poa, kind, actor, reason, 'req-1']).then((rows) => rows[0].result)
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

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema auth; create role anon; create role authenticated; create role service_role;
    create function auth.role() returns text language sql as $$select current_setting('test.role', true)$$;`)
  await db.exec(`create table public.powers_of_attorney (${table('powers_of_attorney')})`)
  await db.exec(`create table public.audit_logs (${table('audit_logs')}, check (actor_type in ('user', 'system')),
    check (actor_user_id is not null or nullif(system_actor, '') is not null))`)
  const start = schema.indexOf('CREATE FUNCTION public.gridex_poa_validity_end_v1(')
  await db.exec(schema.slice(start, schema.indexOf('\n$$;', start) + 4))
  await db.exec(MIGRATION)
})
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec(`select set_config('test.role', 'service_role', false); delete from public.audit_logs; delete from public.powers_of_attorney;`)
  for (const [id, company, customer] of [[POA_A, A, CUSTOMER_A], [POA_B, B, CUSTOMER_B]]) {
    await q(`insert into public.powers_of_attorney (id, company_id, customer_id, status, accepted_at, valid_from, valid_to)
      values ($1, $2, $3, 'signed', now() - interval '1 day', current_date - 1, current_date + 300)`, [id, company, customer])
  }
})

describe('gridex_revoke_power_of_attorney_v1', () => {
  it('staff revoke with a reason; the row, the time and one audit entry are in the same company', async () => {
    const result = await revoke(A, CUSTOMER_A, POA_A, 'staff', STAFF, 'Kunden ringde och återkallade.')
    expect(result).toMatchObject({ power_of_attorney_id: POA_A, status: 'revoked', replayed: false })
    expect(await q(`select company_id, status, revoked_at is not null as stamped from public.powers_of_attorney order by company_id`))
      .toEqual([{ company_id: A, status: 'revoked', stamped: true }, { company_id: B, status: 'signed', stamped: false }])
    expect(await q(`select company_id, actor_user_id, actor_type, action, previous_status, new_status, metadata->>'reason' as reason from public.audit_logs`))
      .toEqual([{ company_id: A, actor_user_id: STAFF, actor_type: 'user', action: 'power_of_attorney.revoked', previous_status: 'signed',
        new_status: 'revoked', reason: 'Kunden ringde och återkallade.' }])
  })

  it('a customer revocation is recorded as the customer portal; a replay keeps the first time', async () => {
    const first = await revoke(B, CUSTOMER_B, POA_B, 'customer', null, null)
    const again = await revoke(B, CUSTOMER_B, POA_B, 'customer', null, null)
    expect(again).toMatchObject({ replayed: true, revoked_at: first.revoked_at })
    expect(await q(`select company_id, actor_type, system_actor from public.audit_logs`)).toEqual([{ company_id: B, actor_type: 'system', system_actor: 'customer_portal' }])
  })

  it('never reaches another company or customer', async () => {
    expect(await failure(revoke(B, CUSTOMER_B, POA_A, 'staff', STAFF, 'Fel bolag försöker återkalla.'))).toContain('poa_not_found')
    expect(await failure(revoke(A, CUSTOMER_B, POA_A, 'customer', null, null))).toContain('poa_not_found')
    expect(await q(`select status from public.powers_of_attorney where id = $1`, [POA_A])).toEqual([{ status: 'signed' }])
  })

  it('refuses an otherwise ended fullmakt, a staff call without reason and anyone but the service role', async () => {
    await q(`update public.powers_of_attorney set status = 'expired' where id = $1`, [POA_A])
    expect(await failure(revoke(A, CUSTOMER_A, POA_A, 'staff', STAFF, 'Försöker återkalla en utgången.'))).toContain('power_of_attorney_ended')
    await q(`update public.powers_of_attorney set valid_to = current_date - 1 where id = $1`, [POA_B])
    expect(await failure(revoke(B, CUSTOMER_B, POA_B, 'customer', null, null))).toContain('power_of_attorney_ended')
    expect(await failure(revoke(A, CUSTOMER_A, POA_A, 'staff', STAFF, 'kort'))).toContain('poa_revocation_reason_required')
    expect(await failure(revoke(A, CUSTOMER_A, POA_A, 'admin', STAFF, 'Okänd aktör försöker.'))).toContain('poa_revocation_actor_invalid')
    await db.exec(`select set_config('test.role', 'authenticated', false)`)
    expect(await failure(revoke(B, CUSTOMER_B, POA_B, 'customer', null, null))).toContain('poa_revocation_service_role_required')
    expect(await q(`select count(*)::int as n from public.audit_logs`)).toEqual([{ n: 0 }])
  })
})
