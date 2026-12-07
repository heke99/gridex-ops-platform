import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

// Staging API01.01 retest: gridex_create_partner_contract_v1 against an
// auto-renewing offer with 0 months' binding hit the live BEFORE INSERT guard
// trg_gridex_customer_contracts_auto_renew_guard and surfaced as 500. The real
// RPC body (latest forward migration that defines it) runs here in PostgreSQL
// WASM together with the real guard body and the live trigger DDL from the
// recorded native trigger profile. Only the offer resolver is a finite port:
// it returns the configured product version, so the RPC's own tenant guard on
// that version is exercised too.
const root = process.cwd()
const schema = fs.readFileSync(path.join(root, 'supabase/schema.sql'), 'utf8')
const migrations = fs.readdirSync(path.join(root, 'supabase/migrations')).filter(f => /^\d{14}_.*\.sql$/.test(f)).sort()
const rpcMigration = migrations.filter(f =>
  /create or replace function public\.gridex_create_partner_contract_v1\(/i.test(
    fs.readFileSync(path.join(root, 'supabase/migrations', f), 'utf8'))).at(-1)!
const profile = JSON.parse(fs.readFileSync(path.join(root, 'scripts/helpers/ediel-poa-contract-trigger-profile.native.json'), 'utf8')) as {
  functions: Array<{ identity: string; ddl: string }>
  triggers: Array<{ name: string; ddl: string; function: string }>
}
const liveGuardTrigger = profile.triggers.find(t => t.function === 'public.gridex_customer_contracts_auto_renew_guard()')!

const id = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(1)
const companyB = id(2)
const clientA = id(9)
const tables = ['integration_api_clients', 'contract_products', 'contract_product_versions', 'customers', 'customer_sites', 'customer_contracts', 'powers_of_attorney']

function tableDdl(name: string): string {
  const ddl = schema.match(new RegExp(`CREATE TABLE public\\.${name} \\([\\s\\S]*?\\n\\);`))![0]
  const cols = ddl.split('\n').slice(1, -1).filter(s => /^    [a-z_][a-z0-9_]* /.test(s)).map(s => {
    let c = s.trim().replace(/,$/, '').replace(/ NOT NULL/g, '')
    if (c.includes(' GENERATED ALWAYS AS')) c = c.slice(0, c.indexOf(' GENERATED ALWAYS AS'))
    if (/DEFAULT (public|private|auth)\./.test(c)) c = c.slice(0, c.indexOf(' DEFAULT'))
    return c.startsWith('id uuid') ? 'id uuid default gen_random_uuid() primary key' : c
  })
  return `create table public.${name}(${cols.join(',')})`
}
function functionBody(signature: string): string {
  return schema.match(new RegExp(`CREATE FUNCTION public\\.${signature.replace(/[()]/g, m => `\\${m}`)}[\\s\\S]*?\\n    AS \\$\\$[\\s\\S]*?\\$\\$;`))![0]
}

let db: PGlite
beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema auth; create schema extensions;
    create role anon; create role authenticated; create role service_role;
    create function auth.role() returns text language sql as $$select coalesce(current_setting('test.role',true),'anon')$$;`)
  for (const name of tables) await db.exec(tableDdl(name))
  await db.exec(profile.functions.find(f => f.identity === 'public.gridex_add_months_timestamptz(timestamp with time zone, integer)')!.ddl)
  await db.exec(functionBody('gridex_customer_contracts_auto_renew_guard()'))
  await db.exec(liveGuardTrigger.ddl.replace(' ON customer_contracts ', ' ON public.customer_contracts '))
  await db.exec(`create table test_offer(company_id uuid primary key, version_id uuid, product_id uuid);
    create function public.gridex_resolve_partner_api_offer_v1(p_company_id uuid, p_offer_reference text, p_customer_type text default null)
    returns jsonb language sql as $$
      select jsonb_build_object('energy_direction','consumption','publication_version_id','${id(800)}',
        'contract_product_version_id',o.version_id,'contract_product_id',o.product_id,'contract_type','fixed')
      from test_offer o where o.company_id=p_company_id $$;
    create function public.gridex_create_partner_contract_v1(uuid,uuid,jsonb) returns jsonb language sql as $$select null::jsonb$$;`)
  await db.exec(fs.readFileSync(path.join(root, 'supabase/migrations', rpcMigration), 'utf8'))
  await db.exec(`insert into integration_api_clients(id,company_id,name,key_prefix,secret_hash,status) values('${clientA}','${companyA}','Partner','pk_test','x','active');
    insert into contract_products(id,company_id,name,product_code,product_category) values
      ('${id(101)}','${companyA}','A Rörligt','A1','electricity'),
      ('${id(201)}','${companyB}','B Rörligt','B1','electricity');`)
})
afterAll(async () => { await db?.close() })

let seq = 0
async function version(company: string, terms: { binding: number | null; auto: boolean; snapshot?: Record<string, unknown> }) {
  const versionId = id(300 + ++seq)
  const productId = company === companyA ? id(101) : id(201)
  await db.query(`insert into contract_product_versions(id,contract_product_id,version_number,customer_type,contract_type,energy_direction,
      binding_months,notice_months,automatic_renewal,pricing_model,commercial_snapshot,content_sha256)
    values($1,$2,$3,'private','fixed','consumption',$4,1,$5,'fixed',$6::jsonb,repeat('a',64))`,
  [versionId, productId, seq, terms.binding, terms.auto, JSON.stringify(terms.snapshot ?? {})])
  await db.query(`insert into test_offer values($1,$2,$3) on conflict(company_id) do update set version_id=excluded.version_id,product_id=excluded.product_id`,
    [companyA, versionId, productId])
  return versionId
}
async function create(): Promise<{ ok: true; row: Record<string, unknown> } | { ok: false; message: string; code: string }> {
  const n = ++seq
  const payload = {
    offer_reference: 'OFF-A', external_customer_id: `ext-${n}`,
    customer: { type: 'private', first_name: 'Syntetisk', last_name: 'Person', identity_number: `19800101${String(n).padStart(4, '0')}`, email: `s${n}@example.invalid` },
    site: { electricity_type: 'consumption', street: 'Gatan 1', postal_code: '11111', city: 'Stad' },
  }
  try {
    await db.exec('begin')
    await db.exec(`select set_config('test.role','service_role',true)`)
    const result = await db.query<{ r: { contract_reference: string } }>(
      'select public.gridex_create_partner_contract_v1($1,$2,$3::jsonb) as r', [companyA, clientA, JSON.stringify(payload)])
    const row = await db.query<Record<string, unknown>>(
      `select company_id,binding_months,notice_months,auto_renew_enabled,auto_renew_term_months,contract_product_version_id
       from customer_contracts where customer_contract_reference is not distinct from $1 and external_customer_id=$2`,
      [result.rows[0].r.contract_reference ?? null, `ext-${n}`])
    await db.exec('commit')
    return { ok: true, row: row.rows[0] }
  } catch (error) {
    await db.exec('rollback')
    const e = error as { message: string; code: string }
    return { ok: false, message: e.message, code: e.code }
  }
}
async function businessRows() {
  const r = await db.query<{ n: number }>(`select (select count(*) from customers)+(select count(*) from customer_sites)
    +(select count(*) from customer_contracts)+(select count(*) from powers_of_attorney) as n`)
  return Number(r.rows[0].n)
}
beforeEach(async () => { await db.exec('delete from powers_of_attorney; delete from customer_contracts; delete from customer_sites; delete from customers;') })

describe('partner contract RPC takes the renewal term from the selected product version', () => {
  it('auto-renewing offer with 0 months binding stores the version renewal term instead of failing the live guard', async () => {
    const versionId = await version(companyA, { binding: 0, auto: true, snapshot: { automatic_renewal: true, automatic_renewal_term_months: 12 } })
    const result = await create()
    expect(result).toMatchObject({ ok: true })
    expect(result.ok && result.row).toMatchObject({
      company_id: companyA, contract_product_version_id: versionId,
      binding_months: 0, notice_months: 1, auto_renew_enabled: true, auto_renew_term_months: 12,
    })
  })

  it('auto-renewing offer with binding stores the explicit renewal term of the version', async () => {
    await version(companyA, { binding: 24, auto: true, snapshot: { automatic_renewal: true, automatic_renewal_term_months: 12 } })
    const result = await create()
    expect(result.ok && result.row).toMatchObject({ binding_months: 24, auto_renew_enabled: true, auto_renew_term_months: 12 })
  })

  it('auto-renewing offer with binding and no explicit term keeps the guard binding fallback without inventing a term', async () => {
    await version(companyA, { binding: 24, auto: true })
    const result = await create()
    expect(result.ok && result.row).toMatchObject({ binding_months: 24, auto_renew_enabled: true, auto_renew_term_months: null })
  })

  it('non-renewing offer stores no renewal term even when the snapshot carries one', async () => {
    await version(companyA, { binding: 0, auto: false, snapshot: { automatic_renewal: false, automatic_renewal_term_months: 12 } })
    const result = await create()
    expect(result.ok && result.row).toMatchObject({ binding_months: 0, auto_renew_enabled: false, auto_renew_term_months: null })
  })

  it.each([
    ['missing', { automatic_renewal: true }],
    ['zero', { automatic_renewal: true, automatic_renewal_term_months: 0 }],
    ['out of range', { automatic_renewal: true, automatic_renewal_term_months: 121 }],
    ['non-numeric', { automatic_renewal: true, automatic_renewal_term_months: 'tolv' }],
  ])('auto-renewing offer with 0 months binding and %s renewal term is refused with a stable error before any write', async (_label, snapshot) => {
    await version(companyA, { binding: 0, auto: true, snapshot })
    const result = await create()
    expect(result).toEqual({ ok: false, message: 'partner_api_offer_renewal_term_missing', code: '22023' })
    expect(await businessRows()).toBe(0)
  })

  it('an explicit but invalid renewal term is refused even when binding would satisfy the guard', async () => {
    await version(companyA, { binding: 24, auto: true, snapshot: { automatic_renewal: true, automatic_renewal_term_months: -3 } })
    expect(await create()).toEqual({ ok: false, message: 'partner_api_offer_renewal_term_missing', code: '22023' })
    expect(await businessRows()).toBe(0)
  })

  it('a product version owned by another company is denied as offer_not_found before any write', async () => {
    const foreign = id(300 + ++seq)
    await db.query(`insert into contract_product_versions(id,contract_product_id,version_number,customer_type,contract_type,energy_direction,
        binding_months,notice_months,automatic_renewal,pricing_model,commercial_snapshot,content_sha256)
      values($1,$2,$3,'private','fixed','consumption',12,1,true,'fixed','{"automatic_renewal_term_months":12}',repeat('b',64))`, [foreign, id(201), seq])
    await db.query('update test_offer set version_id=$1, product_id=$2 where company_id=$3', [foreign, id(201), companyA])
    expect(await create()).toEqual({ ok: false, message: 'partner_api_offer_not_found', code: 'P0002' })
    expect(await businessRows()).toBe(0)
  })
})
