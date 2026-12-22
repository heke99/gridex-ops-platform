// R9: a contract created from an offer gets the offer's notice period in the offer's unit.
// Runs the production body of gridex_create_internal_customer_contract_v1 (supabase/schema.sql)
// and migrations 20261224860000 on the real table columns in PGlite. Permission, publication
// and price-area normalization are finite ports. Two companies. Not hosted RLS qualification.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

type Notice = { notice_days: number | null; notice_months: number | null }
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
const schema = read('supabase/schema.sql')
const MIGRATION = read('supabase/migrations/20261224860000_offer_notice_days_to_contract.sql')
const id = (prefix: string, n: number) => `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id('a', 1), B = id('b', 1), CA = id('c', 1), CB = id('c', 2), ACTOR = id('e', 1)
const customerOf = { [A]: CA, [B]: CB }
let db: PGlite

function table(name: string): string {
  const ddl = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \([\s\S]*?\n\);`))![0]
  const columns = ddl.split('\n').slice(1, -1).filter(line => /^    [a-z_][a-z0-9_]* /.test(line)).map(line => {
    let column = line.trim().replace(/,$/, '').replace(/ NOT NULL/g, '')
    if (column.includes(' GENERATED ALWAYS AS')) column = column.slice(0, column.indexOf(' GENERATED ALWAYS AS'))
    if (/DEFAULT public\./.test(column)) column = column.slice(0, column.indexOf(' DEFAULT'))
    return column.startsWith('id uuid') ? 'id uuid default gen_random_uuid() primary key' : column
  })
  return `create table public.${name}(${columns.join(',')});`
}
function schemaFunction(name: string): string {
  const start = schema.indexOf(`CREATE FUNCTION public.${name}(`)
  return schema.slice(start, schema.indexOf('\n--\n-- Name:', start))
}

/** A published offer whose price version has the given snapshot and whose option has the given months. */
async function offer(company: string, n: number, snapshot: object, optionMonths: number) {
  const offerId = id('5', n), version = id('6', n), plan = id('7', n)
  await db.query('insert into public.price_plan_versions(id, company_id, price_plan_id, snapshot_json) values ($1, $2, $1, $3::jsonb)', [plan, company, JSON.stringify(snapshot)])
  await db.query(`insert into public.contract_offers(id, company_id, name, lifecycle_status, is_active, contract_type, energy_direction,
      contract_product_id, contract_product_version_id, price_plan_id, price_plan_version_id)
    values ($1, $2, 'Synthetic', 'published', true, 'variable_monthly', 'consumption', $3, $3, $4, $4)`, [offerId, company, version, plan])
  await db.query(`insert into public.contract_price_options(company_id, contract_product_version_id, price_plan_version_id, option_reference, status,
      binding_months, notice_months, auto_renew_enabled) values ($1, $2, $3, 'OPTION-1', 'active', 0, $4, false)`, [company, version, plan, optionMonths])
  return { offerId, plan }
}
async function sell(company: string, offerId: string): Promise<Notice> {
  const { rows } = await db.query<{ result: { contract: Notice } }>(
    'select public.gridex_create_internal_customer_contract_v1($1, $2, $3, null, null, $4::jsonb, $5::jsonb, $6) as result',
    [company, customerOf[company], offerId, JSON.stringify({ snapshot_schema: 'gridex_contract_pricing_v6_selection', base_price_components_snapshot: [],
      price_components_snapshot: [], price_option_reference: 'OPTION-1', invoice_delivery_method: 'email', selected_component_references: [] }),
    JSON.stringify({ contract_name: 'Synthetic' }), ACTOR])
  const { notice_days, notice_months } = rows[0].result.contract
  return { notice_days, notice_months }
}
async function insertContract(fields: Record<string, unknown>): Promise<Notice> {
  const names = Object.keys(fields)
  const { rows } = await db.query<Notice>(`insert into public.customer_contracts(${names.join(',')}) values (${names.map((_, i) => `$${i + 1}`).join(',')})
    returning notice_days, notice_months`, Object.values(fields))
  return rows[0]
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema private; create schema extensions;
    create function extensions.digest(bytea, text) returns bytea language sql immutable as $$ select sha256($1) $$;
    create function private.gridex_normalize_fixed_area_snapshot_v1(jsonb) returns jsonb language sql as $$ select $1 $$;
    create function public.gridex_assert_contract_permission(uuid, text) returns void language plpgsql as $$ begin return; end $$;`)
  for (const name of ['companies', 'customers', 'customer_sites', 'metering_points', 'contract_offers', 'contract_price_options', 'contract_price_option_area_prices',
    'price_components', 'price_plan_versions', 'contract_product_versions', 'contract_publication_versions', 'customer_contracts', 'contract_price_snapshots']) await db.exec(table(name))
  await db.exec(`create function public.gridex_ensure_internal_contract_publication(uuid, uuid, uuid) returns uuid language sql as $$ select gen_random_uuid() $$;
    alter table public.customer_contracts add column if not exists notice_days integer;
    alter table public.customer_contracts add constraint one_unit check (notice_days is null or notice_months is null);`)
  await db.exec(schemaFunction('gridex_create_internal_customer_contract_v1'))
  for (const [company, customer] of [[A, CA], [B, CB]]) await db.query('insert into public.customers(id, company_id) values ($1, $2)', [customer, company])
}, 60000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec('delete from public.customer_contracts; delete from public.contract_offers; delete from public.price_plan_versions; delete from public.contract_price_options;')
})

describe('before the migration', () => {
  it('a contract sold from an offer in days got 0 months', async () => {
    const { offerId } = await offer(A, 1, { notice_days: 30 }, 0)
    expect(await sell(A, offerId)).toEqual({ notice_days: null, notice_months: 0 })
    await db.exec(MIGRATION)
  })
})

describe('after the migration', () => {
  it('gives the contract the days of the offer, and keeps months for an offer in months', async () => {
    const days = await offer(A, 1, { notice_days: 30, notice_months: null }, 0)
    const months = await offer(A, 2, { notice_months: 1 }, 1)
    const none = await offer(A, 3, { notice_days: null, notice_months: 0 }, 0)
    expect(await sell(A, days.offerId)).toEqual({ notice_days: 30, notice_months: null })
    expect(await sell(A, months.offerId)).toEqual({ notice_days: null, notice_months: 1 })
    expect(await sell(A, none.offerId)).toEqual({ notice_days: null, notice_months: 0 })
  })

  it('reads the price version of the offer when the contract row does not name one', async () => {
    const { offerId } = await offer(A, 1, { notice_days: 14 }, 0)
    expect(await insertContract({ company_id: A, customer_id: CA, contract_offer_id: offerId })).toEqual({ notice_days: 14, notice_months: null })
    expect(await insertContract({ customer_id: CA, contract_offer_id: offerId })).toEqual({ notice_days: 14, notice_months: null })
  })

  it('never reads another company\'s offer or price version', async () => {
    const own = await offer(A, 1, { notice_days: 30 }, 0)
    const other = await offer(B, 2, { notice_days: 90 }, 0)
    expect(await sell(B, other.offerId)).toEqual({ notice_days: 90, notice_months: null })
    expect(await insertContract({ company_id: B, customer_id: CB, contract_offer_id: own.offerId })).toEqual({ notice_days: null, notice_months: null })
    expect(await insertContract({ company_id: B, customer_id: CB, price_plan_version_id: own.plan })).toEqual({ notice_days: null, notice_months: null })
    await expect(sell(B, own.offerId)).rejects.toThrow('internal_contract_offer_not_sellable')
  })

  it('refuses two notice periods and keeps days that the contract already states', async () => {
    const { plan } = await offer(A, 1, { notice_days: 30 }, 0)
    await expect(insertContract({ company_id: A, customer_id: CA, price_plan_version_id: plan, notice_months: 1 })).rejects.toThrow('contract_notice_period_conflict')
    expect(await insertContract({ company_id: A, customer_id: CA, price_plan_version_id: plan, notice_days: 60 })).toEqual({ notice_days: 60, notice_months: null })
  })

  it.each([['text', '30'], ['negative', -1], ['fraction', 1.5], ['too many', 3651]])('refuses an unreadable value (%s) instead of dropping it', async (_label, value) => {
    const { plan } = await offer(A, 1, { notice_days: value }, 0)
    await expect(insertContract({ company_id: A, customer_id: CA, price_plan_version_id: plan })).rejects.toThrow('contract_offer_notice_days_invalid')
  })

  it('cannot be called directly by any API role', async () => {
    const { rows } = await db.query<Record<string, boolean>>(`select ${['anon', 'authenticated', 'service_role'].map(role =>
      `has_function_privilege('${role}', 'public.gridex_customer_contract_offer_notice_days_v1()', 'execute') as ${role}`).join(', ')}`)
    expect(rows[0]).toEqual({ anon: false, authenticated: false, service_role: false })
  })
})
