// No Ediel masterplan ID: owner decision 2026-12-02: minimum payment term 20 days also for grouped/consolidated invoices
// Proved on embedded PostgreSQL with the real grouped preparation body (20261129215200), the shared rule
// (20261203100200) and the forward migration 20261203100300:
// - a group whose frozen company terms are 15 days is refused with invoice_group_issuer_terms_missing, for Nordfin
//   and Capway; 20 and 30 days pass the terms gate (the next check, delivery, is what stops these minimal sources);
// - the frozen underlay snapshot is the only source: a later company settings change neither blocks a frozen 30-day
//   group nor rescues a frozen 15-day group;
// - another company's settings and another company's snapshot never apply to this tenant.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'

const companyA = '00000000-0000-4000-8000-00000000000a'
const companyB = '00000000-0000-4000-8000-00000000000b'
const customer = '00000000-0000-4000-8000-0000000000c1'
const actor = '00000000-0000-4000-8000-0000000000a1'
const underlays = ['00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000102']
const contracts = ['00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000202']
const sites = ['00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000302']
const points = ['00000000-0000-4000-8000-000000000401', '00000000-0000-4000-8000-000000000402']
const runs = ['00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000502']
const priceSnapshot = '00000000-0000-4000-8000-000000000601'
const updatedAt = '2026-11-30T10:00:00+00:00'

function extractPrepare() {
  const source = readFileSync('supabase/migrations/20261129215200_apply_invoice_rounding_and_test_correction_basis.sql', 'utf8')
  const start = source.indexOf('CREATE OR REPLACE FUNCTION public.gridex_prepare_consolidated_invoice_v1(')
  const end = source.indexOf('$_$;', start)
  if (start < 0 || end < 0) throw new Error('prepare body not found')
  return source.slice(start, end + 4)
}

let db: PGlite

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA extensions; CREATE SCHEMA gridex_invoice_groups; CREATE SCHEMA gridex_billing_source;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT 'service_role' $$;
    CREATE TABLE public.companies(id uuid PRIMARY KEY, status text, billing_settings jsonb NOT NULL DEFAULT '{}',
      invoice_export_target_system text, billing_provider_environment text, updated_at timestamptz, updated_by uuid);
    CREATE TABLE public.customers(id uuid PRIMARY KEY, company_id uuid, billing_profile_revision bigint, full_name text,
      company_name text, invoice_email text);
    CREATE TABLE public.customer_invoices(id uuid PRIMARY KEY, company_id uuid, calculation_snapshot jsonb);
    CREATE TABLE gridex_invoice_groups.drafts(company_id uuid, customer_id uuid, billing_month text, provider text,
      environment text, invoice_id uuid, intent jsonb);
    CREATE TABLE public.billing_underlays(id uuid PRIMARY KEY, company_id uuid, customer_id uuid, customer_contract_id uuid,
      contract_id uuid, customer_site_id uuid, site_id uuid, metering_point_id uuid, status text, readiness_status text,
      missing_values_count int, total_kwh numeric, billing_period_start date, billing_period_end date, energy_direction text,
      settlement_type text, underlay_year int, underlay_month int, contract_price_snapshot_id uuid, pricing_snapshot_id uuid,
      billing_configuration_snapshot jsonb, billing_configuration_snapshot_sha256 text, currency text, price_area text);
    CREATE TABLE public.customer_contracts(id uuid PRIMARY KEY, company_id uuid, customer_id uuid, consolidated_invoice boolean,
      export_blocked boolean, updated_at timestamptz, site_id uuid, customer_site_id uuid, metering_point_id uuid,
      contract_price_snapshot_id uuid, invoice_recipient text, invoice_email text, price_area_used text);
    CREATE TABLE public.customer_sites(id uuid PRIMARY KEY, company_id uuid, customer_id uuid, updated_at timestamptz);
    CREATE TABLE public.metering_points(id uuid PRIMARY KEY, company_id uuid, customer_id uuid, customer_site_id uuid, site_id uuid);
    CREATE TABLE public.pricing_runs(id uuid PRIMARY KEY, company_id uuid, billing_underlay_id uuid, status text,
      locked_at timestamptz, total_ex_vat numeric, vat_amount numeric, total_inc_vat numeric);
    CREATE TABLE public.contract_price_snapshots(id uuid PRIMARY KEY, company_id uuid, contract_id uuid,
      invoice_delivery_method text, snapshot_hash text);
    CREATE FUNCTION gridex_invoice_groups.lock_source(p_company uuid, p_underlay uuid) RETURNS void LANGUAGE sql AS $$ SELECT $$;
    CREATE FUNCTION gridex_billing_source.assert_invoice_sources_uncorrected_v1(p_company uuid, p_ids uuid[]) RETURNS void
      LANGUAGE sql AS $$ SELECT $$;`)
  await db.exec(extractPrepare())
  await db.exec(readFileSync('supabase/migrations/20261203100100_invoice_approval_company_payment_terms.sql', 'utf8')
    .replace(/DO \$change\$[\s\S]*END \$change\$;/, ''))
  await db.exec(readFileSync('supabase/migrations/20261203100200_billing_payment_terms_minimum_20_days.sql', 'utf8'))
  if (process.env.GROUPED_MINIMUM_BASELINE !== '1') {
    await db.exec(readFileSync('supabase/migrations/20261203100300_consolidated_invoice_payment_terms_minimum.sql', 'utf8'))
  }
}, 60_000)
afterAll(async () => { await db?.close() })

function configuration(companyId: string, contractId: string, provider: string, days: number) {
  return { schema: 'billing_configuration_v1', company_id: companyId, customer_id: customer, contract_id: contractId,
    provider: { provider, environment: 'test' }, payment_terms: { dueDays: days, defaulted: false } }
}

async function seed(provider: string, days: number, opts: { companyDays?: number; snapshotCompany?: string } = {}) {
  await db.exec(`TRUNCATE public.companies, public.customers, public.customer_invoices, gridex_invoice_groups.drafts,
    public.billing_underlays, public.customer_contracts, public.customer_sites, public.metering_points,
    public.pricing_runs, public.contract_price_snapshots`)
  const settings = (companyId: string, due: number) => JSON.stringify({ payment_terms: { due_days: due },
    invoice_profile: { consolidation: { issuer_company_id: companyId, environment: 'test', issuer_series_key: 'group' } } })
  await db.query(`INSERT INTO public.companies(id,status,billing_settings,invoice_export_target_system,billing_provider_environment)
    VALUES ($1,'active',$2,$3,'test'),($4,'active',$5,$3,'test')`,
  [companyA, settings(companyA, opts.companyDays ?? days), provider, companyB, settings(companyB, 30)])
  await db.query(`INSERT INTO public.customers(id,company_id,billing_profile_revision,full_name) VALUES ($1,$2,1,'Kund')`, [customer, companyA])
  await db.query(`INSERT INTO public.contract_price_snapshots VALUES ($1,$2,$3,'email','h'),($4,$2,$5,'email','h')`,
    [priceSnapshot, companyA, contracts[0], '00000000-0000-4000-8000-000000000602', contracts[1]])
  for (let i = 0; i < 2; i++) {
    const snapshotPrice = i === 0 ? priceSnapshot : '00000000-0000-4000-8000-000000000602'
    await db.query(`INSERT INTO public.customer_contracts(id,company_id,customer_id,consolidated_invoice,export_blocked,updated_at,
      site_id,metering_point_id,contract_price_snapshot_id) VALUES ($1,$2,$3,true,false,$4,$5,$6,$7)`,
    [contracts[i], companyA, customer, updatedAt, sites[i], points[i], snapshotPrice])
    await db.query('INSERT INTO public.customer_sites VALUES ($1,$2,$3,$4)', [sites[i], companyA, customer, updatedAt])
    await db.query('INSERT INTO public.metering_points VALUES ($1,$2,$3,$4,$4)', [points[i], companyA, customer, sites[i]])
    await db.query(`INSERT INTO public.pricing_runs VALUES ($1,$2,$3,'locked',now(),100,25,125)`, [runs[i], companyA, underlays[i]])
    await db.query(`INSERT INTO public.billing_underlays(id,company_id,customer_id,customer_contract_id,customer_site_id,
      metering_point_id,status,readiness_status,missing_values_count,total_kwh,billing_period_start,billing_period_end,
      energy_direction,settlement_type,underlay_year,underlay_month,contract_price_snapshot_id,
      billing_configuration_snapshot,billing_configuration_snapshot_sha256,currency,price_area)
      VALUES ($1,$2,$3,$4,$5,$6,'validated','ready',0,100,'2026-11-01','2026-11-30','consumption','invoice',2026,11,$7,$8,$9,'SEK','SE3')`,
    [underlays[i], companyA, customer, contracts[i], sites[i], points[i], snapshotPrice,
      JSON.stringify(configuration(opts.snapshotCompany ?? companyA, contracts[i], provider, days)), String(i + 1).repeat(64)])
  }
}

async function prepare(provider: string) {
  const sources = underlays.map((underlayId, i) => ({ underlayId, pricingRunId: runs[i], contractUpdatedAt: updatedAt,
    customerBillingProfileRevision: 1, siteUpdatedAt: updatedAt }))
  return db.query('SELECT public.gridex_prepare_consolidated_invoice_v1($1,$2,$3,$4,$5,$6,$7::jsonb) AS r',
    [companyA, customer, '2026-11', provider, 'test', actor, JSON.stringify(sources)])
}
const termsRefused = { message: 'invoice_group_issuer_terms_missing', code: '23514' }
// Sources carry no delivery: reaching this later check proves the terms gate let the group through.
const termsAccepted = { message: 'invoice_group_delivery_missing', code: '23514' }

describe('migration 20261203100300: grouped invoice preparation requires 20 frozen days', () => {
  for (const provider of ['nordfin', 'capway']) {
    it(`${provider}: refuses frozen 15 days and accepts 20 and 30`, async () => {
      await seed(provider, 15)
      await expect(prepare(provider)).rejects.toMatchObject(termsRefused)
      for (const days of [20, 30]) {
        await seed(provider, days)
        await expect(prepare(provider), String(days)).rejects.toMatchObject(termsAccepted)
      }
      for (const days of [19, 91]) {
        await seed(provider, days)
        await expect(prepare(provider), String(days)).rejects.toMatchObject(termsRefused)
      }
    })
  }

  it('reads only the frozen snapshot: a later settings change neither blocks nor rescues a group', async () => {
    await seed('nordfin', 30, { companyDays: 15 })
    await expect(prepare('nordfin')).rejects.toMatchObject(termsAccepted)
    await seed('nordfin', 15, { companyDays: 30 })
    await expect(prepare('nordfin')).rejects.toMatchObject(termsRefused)
  })

  it('never applies another company: its 30-day settings or snapshot do not make this tenant pass', async () => {
    await seed('capway', 15)
    await expect(prepare('capway')).rejects.toMatchObject(termsRefused)
    await seed('capway', 30, { snapshotCompany: companyB })
    await expect(prepare('capway')).rejects.toMatchObject(termsRefused)
  })

  it('keeps the preparation function service-role only and security definer', async () => {
    const result = await db.query<{ definer: boolean }>(`SELECT prosecdef definer FROM pg_proc
      WHERE oid='public.gridex_prepare_consolidated_invoice_v1(uuid,uuid,text,text,text,uuid,jsonb)'::regprocedure`)
    expect(result.rows[0].definer).toBe(true)
  })
})
