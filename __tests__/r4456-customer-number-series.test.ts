import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { applyForwardMigration, topLevelStatements } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

let db: Awaited<ReturnType<typeof createFullCanonicalDatabase>>
const companies = [randomUUID(), randomUUID(), randomUUID()]
const twenty = '99999999999999999999'
const uuidLike = '9e3f087d-a2bd-4474-a54d-123456789012'
const limit = /avtalsnumret.*35 tecken/i
const sql = (name: string) => readFileSync(`supabase/migrations/${name}.sql`, 'utf8')

async function isolated(run: () => Promise<void>) {
  await db.exec('begin')
  try { await run() } finally { await db.exec('rollback') }
}

const company = (id: string, prefix = 'AB2', contract = 'AVT') => db.query(
  "insert into public.companies(id,name,status,customer_number_prefix,contract_number_prefix) values ($1,'Test','active',$2,$3)",
  [id, prefix, contract])
const contractPrefix = (id: string, prefix: string) => db.query(
  `insert into public.company_number_sequences(company_id,sequence_key,prefix,padding)
   values ($1,'contract',$2,6) on conflict (company_id,sequence_key) do update set prefix=excluded.prefix`, [id, prefix])
const customer = async (id: string, number: string | null = null) => (await db.query<{customer_number: string}>(
  `insert into public.customers(id,company_id,customer_type,status,customer_number,full_name)
   values ($1,$2,'private','active',$3,'Test') returning customer_number`, [randomUUID(), id, number])).rows[0].customer_number
const customers = async (id: string) => (await db.query<{customer_number: string}>(
  'select customer_number from public.customers where company_id=$1', [id])).rows.map(c => c.customer_number).sort()
const contract = async (id: string, number: string) => (await db.query<{n: string}>(
  'select public.gridex_next_contract_number($1,$2) n', [id, number])).rows[0].n

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20270120570001_contract_number_prefix_length')
  await db.exec(sql('20261001012305_ediel_customer_record_class_retention')
    .match(/^INSERT INTO gridex_ediel_retention\.record_class_catalog[\s\S]*?;$/m)![0])
}, 120000)
afterAll(async () => { await db?.close() })

it('reproduces both failures on the original functions, including after a schema refresh', () => isolated(async () => {
  for (const [file, name] of [
    ['20260612203000_company_customer_number_prefix_hardening', 'gridex_next_customer_number'],
    ['20270120570001_contract_number_prefix_length', 'gridex_check_contract_number_prefix_v1'],
  ]) {
    const statement = topLevelStatements(sql(file)).find(s => s.toLowerCase().includes(`function public.${name}(`))!
    await db.exec(statement.replace(/^create function/i, 'create or replace function'))
  }
  for (const id of companies) {
    await company(id, 'ABCDEFGHIJKL')
    await customer(id, twenty)
    await db.exec('savepoint old_version')
    await expect(customer(id)).rejects.toMatchObject({ code: '22003' })
    await db.exec('rollback to old_version')
    await expect(contractPrefix(id, 'ABCDEFG')).rejects.toThrow(limit)
    await db.exec('rollback to old_version')
  }
}))

describe('customer series after 24.5', () => {
  const tenant = randomUUID()
  beforeAll(async () => {
    await company(tenant)
    await customer(tenant, uuidLike)
    await customer(tenant, twenty)
    await applyForwardMigration(db, '20270120634001_customer_number_series')
  })

  it('keeps imports in place across migration and registers a new customer through the trigger', () => isolated(async () => {
    expect(await customers(tenant)).toEqual([twenty, uuidLike].sort())
    expect(await customer(tenant)).toBe('AB2-100001')
    expect(await customers(tenant)).toEqual([twenty, uuidLike, 'AB2-100001'].sort())
  }))

  it('still enforces uniqueness and permanence of imports', () => isolated(async () => {
    await db.exec('savepoint original')
    await expect(customer(tenant, twenty)).rejects.toMatchObject({ code: '23505' })
    await db.exec('rollback to original')
    await expect(db.query(`update public.customers set customer_number='AB2-100100'
      where company_id=$1 and customer_number=$2`, [tenant, twenty])).rejects.toThrow('customer_number_is_permanent')
    await db.exec('rollback to original')
    expect(await customers(tenant)).toEqual([twenty, uuidLike].sort())
  }))

  it('limits execution to the existing roles and keeps the projection internal', () => isolated(async () => {
    const funcs = await db.query(`
      select p.proname, p.proowner=current_user::regrole as owned, p.prosecdef, p.proconfig,
        has_function_privilege('anon',p.oid,'execute') as anon,
        has_function_privilege('authenticated',p.oid,'execute') as authenticated,
        has_function_privilege('service_role',p.oid,'execute') as service
      from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in
        ('gridex_next_customer_number', 'gridex_check_contract_number_prefix_v1', 'gridex_customer_number_candidate_v1')
      order by p.proname`)
    const common = { owned: true, proconfig: ['search_path=pg_catalog'], anon: false, authenticated: false }
    expect(funcs.rows).toEqual([
      { ...common, proname: 'gridex_check_contract_number_prefix_v1', prosecdef: true, service: false },
      { ...common, proname: 'gridex_customer_number_candidate_v1', prosecdef: false, service: false },
      { ...common, proname: 'gridex_next_customer_number', prosecdef: true, service: true },
    ])
    await db.exec('set local role service_role')
    expect((await db.query('select public.gridex_next_customer_number($1) n', [tenant])).rows).toEqual([{n: 'AB2-100001'}])
  }))

  it('does not reserve a number that would take a 35 character contract over the limit', () => isolated(async () => {
    const [id] = companies
    await company(id, 'ABCDEFGHIJKL', 'ABCDEFGH')
    await customer(id, 'ABCDEFGHIJKL-999998')
    expect(await contract(id, await customer(id))).toHaveLength(35)
    await db.exec('savepoint full_series')
    await expect(customer(id)).rejects.toThrow(limit)
    await db.exec('rollback to full_series')
    await contractPrefix(id, 'ABCDEFG')
    expect(await customer(id)).toBe('ABCDEFGHIJKL-1000000')
  }))

  it('isolates identical series, UUIDs, foreign or malformed numbers and an empty company', () => isolated(async () => {
    const [a, b, c] = companies
    await company(a)
    await company(b)
    await company(c, 'XY9')
    const imports = [uuidLike, twenty, 'XYZ-999999', 'AB2--999999', 'AB2-1-999999', 'AB2-0999999',
      'AB2-' + twenty, 'AB2--' + twenty, 'AB2-1234567', 'ab2-999999']
    for (const n of imports) await customer(a, n)
    await customer(b, 'AB2-100089')
    await customer(b, 'AB2-100020')
    await customer(b, uuidLike)
    expect(await customer(a)).toBe('AB2-100001')
    expect(await customer(b)).toBe('AB2-100090')
    expect(await customer(c)).toBe('XY9-100001')
    expect(await customers(a)).toEqual([...imports, 'AB2-100001'].sort())
    expect(await customers(b)).toEqual(['AB2-100020', 'AB2-100089', 'AB2-100090', uuidLike].sort())
    expect(await contract(a, 'AB2-100001')).toBe('AVT-AB2-100001-100001')
  }))

  it.each(companies)('keeps actual imported widths for the 35 character limit for %s', id => isolated(async () => {
    await company(id, 'ABCDEFGHIJKL')
    await customer(id, twenty)
    await contractPrefix(id, 'ABCDEFG')
    expect((await db.query('select 1 from public.company_customer_number_sequences where company_id=$1', [id])).rows).toEqual([])
    await db.exec('savepoint too_long')
    await expect(contractPrefix(id, 'ABCDEFGH')).rejects.toThrow(limit)
    await db.exec('rollback to too_long')
    expect(await customer(id)).toBe('ABCDEFGHIJKL-100001')
    expect(await contract(id, twenty)).toHaveLength(35)
  }))

  it('ignores a number outside bigint even when the counter already has 19 digits', () => isolated(async () => {
    const [id] = companies
    await company(id)
    await db.query(`insert into public.company_customer_number_sequences(company_id,prefix,next_number)
      values($1,'AB2',1000000000000000000)`, [id])
    await customer(id, 'AB2-9999999999999999999')
    await customer(id, 'AB2-9223372036854775807')
    // A counter reservation must also fit its successor, even at this width.
    await customer(id, 'AB2-9223372036854775806')
    expect(await customer(id)).toBe('AB2-1000000000000000000')
  }))

  it('preserves a higher reservation and skips exact collisions through rollover', () => isolated(async () => {
    const [a, b, c] = companies
    for (const id of companies) await company(id)
    await db.query("insert into public.company_customer_number_sequences(company_id,prefix,next_number) values($1,'AB2',1450000)", [a])
    await customer(a, 'AB2-100321')
    await customer(a, 'AB2-1300000')
    expect(await customer(a)).toBe('AB2-1450000')
    await customer(a, 'AB2-1450010')
    expect(await customer(a)).toBe('AB2-1450011')
    for (const n of ['AB2-999999', 'AB2-1000000', 'AB2-1000001']) await customer(b, n)
    expect(await customer(b)).toBe('AB2-1000002')
    const reservations = await Promise.all([customer(c), customer(c), customer(c)])
    expect(reservations.sort()).toEqual(['AB2-100001', 'AB2-100002', 'AB2-100003'])
    expect(await customers(c)).toEqual(reservations)
  }))
})
