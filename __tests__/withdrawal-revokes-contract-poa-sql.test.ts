// Avtalsmallen 1.3: en ånger som gäller återkallar avtalets fullmakt. Kör den faktiska migreringen 20261222923000 i
// PostgreSQL (PGlite) över kolumnerna i supabase/schema.sql. Två bolag. Inte prov mot den riktiga databasens RLS.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

type Row = Record<string, unknown>
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
const schema = read('supabase/schema.sql')
const MIGRATION = 'supabase/migrations/20261222923000_withdrawal_revokes_contract_poa.sql'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), CUSTOMER_A = id(11), CUSTOMER_B = id(12), CONTRACT = id(21), OTHER = id(22), CONTRACT_B = id(23), STAFF = id(31)
let db: PGlite
const q = async <T extends Row = Row>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
const table = (name: string) => {
  const ddl = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \([\s\S]*?\n\);`))![0]
  return `create table public.${name} (${ddl.split('\n').slice(1, -1).filter((line) => /^    [a-z_][a-z0-9_]* /.test(line)).map((line) => {
    let column = line.trim().replace(/,$/, '').replace(/ NOT NULL/g, '')
    if (column.includes(' GENERATED ALWAYS AS')) column = column.slice(0, column.indexOf(' GENERATED ALWAYS AS'))
    if (/DEFAULT (public|extensions)\./.test(column)) column = column.slice(0, column.indexOf(' DEFAULT'))
    if (column.startsWith('id uuid')) column = 'id uuid primary key default gen_random_uuid()'
    return column
  }).join(', ')})`
}
const poa = (n: number, contract: string | null, over: Row = {}) => {
  const row: Row = { id: id(n), company_id: A, customer_id: CUSTOMER_A, customer_contract_id: contract, scope: 'supplier_switch', status: 'signed',
    signed_scope_snapshot: '["supplier_switch","facility_information_lookup"]', ...over }
  const keys = Object.keys(row)
  return q(`insert into public.powers_of_attorney (${keys.join(',')}) values (${keys.map((_, i) => `$${i + 1}`).join(',')})`, Object.values(row))
}
const withdraw = (over: Row = {}) => {
  const row: Row = { company_id: A, customer_id: CUSTOMER_A, customer_contract_id: CONTRACT, case_type: 'withdrawal', status: 'action_required',
    withdrawal_possible: true, metadata: '{"informationReviewRequired":false}', ...over }
  const keys = Object.keys(row)
  return q<{ id: string }>(`insert into public.customer_cases (${keys.join(',')}) values (${keys.map((_, i) => `$${i + 1}`).join(',')}) returning id`, Object.values(row))
}
const statuses = async () => Object.fromEntries((await q<{ id: string; status: string }>('select id, status from public.powers_of_attorney order by id'))
  .map((row) => [Number(row.id.slice(-12)), row.status]))

beforeAll(async () => {
  db = new PGlite()
  await db.exec('create role anon; create role authenticated; create role service_role; set check_function_bodies = on;')
  for (const name of ['powers_of_attorney', 'customer_cases', 'customer_contracts']) await db.exec(table(name))
  await db.exec(`${table('audit_logs').slice(0, -1)}, check (actor_type in ('user', 'system')), check (actor_user_id is not null or nullif(system_actor, '') is not null))`)
  const start = schema.indexOf('CREATE FUNCTION public.gridex_poa_validity_end_v1(')
  await db.exec(schema.slice(start, schema.indexOf('\n$$;', start) + 4))
  if (fs.existsSync(path.join(process.cwd(), MIGRATION))) await db.exec(read(MIGRATION))
}, 60_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec('delete from public.audit_logs; delete from public.powers_of_attorney; delete from public.customer_cases; delete from public.customer_contracts;')
  for (const [contract, company, customer] of [[CONTRACT, A, CUSTOMER_A], [OTHER, A, CUSTOMER_A], [CONTRACT_B, B, CUSTOMER_B]])
    await q(`insert into public.customer_contracts (id, company_id, customer_id, status) values ($1, $2, $3, 'signed')`, [contract, company, customer])
})

describe('ånger återkallar avtalets fullmakt', () => {
  it('återkallar bara det ångrade avtalets fullmakter och loggar i bolaget', async () => {
    await poa(101, CONTRACT)
    await poa(102, OTHER)
    await poa(103, null)
    await poa(104, CONTRACT_B, { company_id: B, customer_id: CUSTOMER_B })
    await poa(105, CONTRACT, { scope: 'move_out', signed_scope_snapshot: '["move_out"]' })
    await poa(106, CONTRACT, { status: 'replaced' })
    const [created] = await withdraw({ source: 'customer_portal_withdrawal_v1', created_by: STAFF, updated_by: STAFF })
    expect(await statuses()).toEqual({ 101: 'revoked', 102: 'signed', 103: 'signed', 104: 'signed', 105: 'signed', 106: 'replaced' })
    expect(await q(`select company_id, actor_type, system_actor, action, entity_id, metadata->>'customer_case_id' as case_id from public.audit_logs`)).toEqual([
      { company_id: A, actor_type: 'system', system_actor: 'contract_withdrawal', action: 'power_of_attorney.revoked', entity_id: id(101), case_id: created.id }])
  })

  it('väntar när ångern ska prövas och återkallar när avtalet avslutas på grund av ångern', async () => {
    await poa(101, CONTRACT)
    await withdraw({ metadata: '{"informationReviewRequired":true}' })
    expect(await statuses()).toEqual({ 101: 'signed' })
    await q(`update public.customer_contracts set status = 'cancelled', termination_reason = 'customer_withdrawal', updated_by = $2 where id = $1`, [CONTRACT, STAFF])
    expect(await statuses()).toEqual({ 101: 'revoked' })
    expect(await q('select actor_type, actor_user_id from public.audit_logs')).toEqual([{ actor_type: 'user', actor_user_id: STAFF }])
  })

  it('rör inte fullmakten vid för sen ånger, andra ärenden eller annan uppsägning', async () => {
    await poa(101, CONTRACT)
    await withdraw({ withdrawal_possible: false })
    await withdraw({ case_type: 'complaint' })
    await q(`update public.customer_contracts set status = 'cancelled', termination_reason = 'other' where id = $1`, [CONTRACT])
    expect(await statuses()).toEqual({ 101: 'signed' })
    expect(await q('select 1 from public.audit_logs')).toEqual([])
  })

  it('skriver inget nytt när ärendet ändras igen, och funktionen kan inte anropas utifrån', async () => {
    await poa(101, CONTRACT)
    const [created] = await withdraw()
    await q(`update public.customer_cases set status = 'resolved' where id = $1`, [created.id])
    expect(await q('select 1 from public.audit_logs')).toHaveLength(1)
    for (const role of ['anon', 'authenticated', 'service_role']) {
      expect(await q(`select has_function_privilege($1, 'public.gridex_revoke_withdrawn_contract_poa_v1(uuid,uuid,uuid,uuid,uuid)', 'execute') as ok`, [role])).toEqual([{ ok: false }])
    }
  })
})
