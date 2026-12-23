// masterplan: FK-12 P5 (owner decision B3 with AVT-059, 2026-12-19)
// Proved on embedded PostgreSQL with the real grouped preparation body (20261129215200), its later patches
// (20261203100300, 20261203100500) and the forward migration 20261231300000:
// - the highest invoice fee of a group is always 0 kr: a source run with a positive invoice-fee line is refused
//   with invoice_group_invoice_fee_forbidden, whichever way the line marks itself as a fee;
// - 0 kr invoice-fee rows, discounts, monthly fees and a per-invoice portfolio management fee pass the gate;
// - another company's lines never apply to this tenant;
// - the migration refuses an unknown preimage and is idempotent on its own result.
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
const snapshots = ['00000000-0000-4000-8000-000000000601', '00000000-0000-4000-8000-000000000602']
const updatedAt = '2026-11-30T10:00:00+00:00'
const MIGRATION = 'supabase/migrations/20261231300000_consolidated_invoice_no_invoice_fee.sql'

function between(source: string, tag: string): string {
  const open = source.indexOf(`$${tag}$`) + tag.length + 2
  return source.slice(open, source.indexOf(`$${tag}$`, open))
}

function preparedBody(): string {
  const source = readFileSync('supabase/migrations/20261129215200_apply_invoice_rounding_and_test_correction_basis.sql', 'utf8')
  const start = source.indexOf('CREATE OR REPLACE FUNCTION public.gridex_prepare_consolidated_invoice_v1(')
  let body = source.slice(start, source.indexOf('$_$;', start) + 4)
  const terms = readFileSync('supabase/migrations/20261203100300_consolidated_invoice_payment_terms_minimum.sql', 'utf8')
  body = body.replace(between(terms, 'preimage'), between(terms, 'replacement'))
  const period = readFileSync('supabase/migrations/20261203100500_invoice_draft_required_payment_period.sql', 'utf8')
  return body.replace(between(period, 'r_old'), between(period, 'r_new'))
}

let db: PGlite

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA extensions; CREATE SCHEMA gridex_invoice_groups; CREATE SCHEMA gridex_billing_source;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT 'service_role' $$;
    CREATE TABLE public.companies(id uuid PRIMARY KEY, status text, billing_settings jsonb NOT NULL DEFAULT '{}',
      invoice_export_target_system text, billing_provider_environment text);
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
    CREATE TABLE public.pricing_preview_lines(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL,
      pricing_run_id uuid NOT NULL, billing_underlay_id uuid, line_type text NOT NULL, description text NOT NULL DEFAULT 'rad',
      unit text, amount_ex_vat numeric NOT NULL DEFAULT 0, metadata jsonb NOT NULL DEFAULT '{}');
    CREATE TABLE public.contract_price_snapshots(id uuid PRIMARY KEY, company_id uuid, contract_id uuid,
      invoice_delivery_method text, snapshot_hash text);
    CREATE FUNCTION gridex_invoice_groups.lock_source(p_company uuid, p_underlay uuid) RETURNS void LANGUAGE sql AS $$ SELECT $$;
    CREATE FUNCTION gridex_billing_source.assert_invoice_sources_uncorrected_v1(p_company uuid, p_ids uuid[]) RETURNS void
      LANGUAGE sql AS $$ SELECT $$;
    CREATE FUNCTION gridex_invoice_groups.corrected_payment_period_v1(uuid, uuid, jsonb, numeric) RETURNS boolean
      LANGUAGE sql AS $$ SELECT false $$;`)
  await db.exec(preparedBody())
  await db.exec(readFileSync('supabase/migrations/20261203100100_invoice_approval_company_payment_terms.sql', 'utf8')
    .replace(/DO \$change\$[\s\S]*END \$change\$;/, ''))
  await db.exec(readFileSync('supabase/migrations/20261203100200_billing_payment_terms_minimum_20_days.sql', 'utf8'))
  await db.exec(readFileSync(MIGRATION, 'utf8'))
}, 60_000)
afterAll(async () => { await db?.close() })

type Line = { lineType: string; amount: number; metadata?: Record<string, unknown>; company?: string }

async function seed(lines: Line[]) {
  await db.exec(`TRUNCATE public.companies, public.customers, public.customer_invoices, gridex_invoice_groups.drafts,
    public.billing_underlays, public.customer_contracts, public.customer_sites, public.metering_points,
    public.pricing_runs, public.pricing_preview_lines, public.contract_price_snapshots`)
  const settings = (companyId: string) => JSON.stringify({ payment_terms: { due_days: 30 },
    invoice_profile: { consolidation: { issuer_company_id: companyId, environment: 'test', issuer_series_key: 'group' } } })
  await db.query(`INSERT INTO public.companies VALUES ($1,'active',$2,'nordfin','test'),($3,'active',$4,'nordfin','test')`,
    [companyA, settings(companyA), companyB, settings(companyB)])
  await db.query(`INSERT INTO public.customers(id,company_id,billing_profile_revision,full_name) VALUES ($1,$2,1,'Kund')`, [customer, companyA])
  for (let i = 0; i < 2; i++) {
    await db.query(`INSERT INTO public.contract_price_snapshots VALUES ($1,$2,$3,'email','h')`, [snapshots[i], companyA, contracts[i]])
    await db.query(`INSERT INTO public.customer_contracts(id,company_id,customer_id,consolidated_invoice,export_blocked,updated_at,
      site_id,metering_point_id,contract_price_snapshot_id) VALUES ($1,$2,$3,true,false,$4,$5,$6,$7)`,
    [contracts[i], companyA, customer, updatedAt, sites[i], points[i], snapshots[i]])
    await db.query('INSERT INTO public.customer_sites VALUES ($1,$2,$3,$4)', [sites[i], companyA, customer, updatedAt])
    await db.query('INSERT INTO public.metering_points VALUES ($1,$2,$3,$4,$4)', [points[i], companyA, customer, sites[i]])
    await db.query(`INSERT INTO public.pricing_runs VALUES ($1,$2,$3,'locked',now(),100,25,125)`, [runs[i], companyA, underlays[i]])
    await db.query(`INSERT INTO public.billing_underlays(id,company_id,customer_id,customer_contract_id,customer_site_id,
      metering_point_id,status,readiness_status,missing_values_count,total_kwh,billing_period_start,billing_period_end,
      energy_direction,settlement_type,underlay_year,underlay_month,contract_price_snapshot_id,
      billing_configuration_snapshot,billing_configuration_snapshot_sha256,currency,price_area)
      VALUES ($1,$2,$3,$4,$5,$6,'validated','ready',0,100,'2026-11-01','2026-11-30','consumption','invoice',2026,11,$7,$8,$9,'SEK','SE3')`,
    [underlays[i], companyA, customer, contracts[i], sites[i], points[i], snapshots[i],
      JSON.stringify({ schema: 'billing_configuration_v1', company_id: companyA, customer_id: customer, contract_id: contracts[i],
        provider: { provider: 'nordfin', environment: 'test' }, payment_terms: { dueDays: 30, defaulted: false } }),
      String(i + 1).repeat(64)])
    await db.query(`INSERT INTO public.pricing_preview_lines(company_id,pricing_run_id,billing_underlay_id,line_type,amount_ex_vat)
      VALUES ($1,$2,$3,'spot_energy',90)`, [companyA, runs[i], underlays[i]])
  }
  // Sources are checked in underlay order and the first stops at the delivery check, so the lines go on it.
  for (const line of lines) {
    await db.query(`INSERT INTO public.pricing_preview_lines(company_id,pricing_run_id,billing_underlay_id,line_type,amount_ex_vat,metadata)
      VALUES ($1,$2,$3,$4,$5,$6)`,
    [line.company ?? companyA, runs[0], underlays[0], line.lineType, line.amount, JSON.stringify(line.metadata ?? {})])
  }
}

async function prepare() {
  const sources = underlays.map((underlayId, i) => ({ underlayId, pricingRunId: runs[i], contractUpdatedAt: updatedAt,
    customerBillingProfileRevision: 1, siteUpdatedAt: updatedAt }))
  return db.query('SELECT public.gridex_prepare_consolidated_invoice_v1($1,$2,$3,$4,$5,$6,$7::jsonb) AS r',
    [companyA, customer, '2026-11', 'nordfin', 'test', actor, JSON.stringify(sources)])
}
const feeRefused = { message: 'invoice_group_invoice_fee_forbidden', code: '23514' }
// Sources carry no delivery: reaching this later check proves the fee gate let the group through.
const feeAccepted = { message: 'invoice_group_delivery_missing', code: '23514' }

describe('migration 20261231300000: a consolidated invoice never carries an invoice fee', () => {
  it('refuses a positive invoice fee however the line marks it', async () => {
    const fees: Line[] = [
      { lineType: 'invoice_fee', amount: 19 },
      { lineType: 'fee', amount: 19, metadata: { component_code: 'invoice_administration_fee' } },
      { lineType: 'paper_invoice_fee', amount: 0.01 },
      { lineType: 'commercial_fee', amount: 9, metadata: { input_unit: 'sek_invoice' } },
      { lineType: 'commercial_fee', amount: 9, metadata: { lifecycle: 'per_invoice' } },
      { lineType: 'commercial_fee', amount: 9, metadata: { calculation_type: 'per_invoice' } },
    ]
    for (const fee of fees) {
      await seed([fee])
      await expect(prepare(), JSON.stringify(fee)).rejects.toMatchObject(feeRefused)
    }
  })

  it('lets 0 kr invoice fees, discounts, monthly fees and a per-invoice portfolio fee through', async () => {
    await seed([
      { lineType: 'invoice_fee', amount: 0 },
      { lineType: 'campaign_discount', amount: -10, metadata: { lifecycle: 'per_invoice' } },
      { lineType: 'monthly_fee', amount: 39, metadata: { input_unit: 'sek_month' } },
      { lineType: 'portfolio_management_fee', amount: 25, metadata: { lifecycle: 'per_invoice', input_unit: 'sek_invoice' } },
    ])
    await expect(prepare()).rejects.toMatchObject(feeAccepted)
  })

  it("never reads another company's lines for this tenant", async () => {
    await seed([{ lineType: 'invoice_fee', amount: 19, company: companyB }])
    await expect(prepare()).rejects.toMatchObject(feeAccepted)
  })

  it('is idempotent and refuses an unknown preimage', async () => {
    await expect(db.exec(readFileSync(MIGRATION, 'utf8'))).resolves.toBeDefined()
    const other = new PGlite()
    await other.exec(`CREATE SCHEMA auth; CREATE FUNCTION public.gridex_prepare_consolidated_invoice_v1(uuid,uuid,text,text,text,uuid,jsonb)
      RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN RETURN NULL; END $$;`)
    await expect(other.exec(readFileSync(MIGRATION, 'utf8'))).rejects.toMatchObject({
      message: 'invoice_group_invoice_fee_preimage_required',
    })
    await other.close()
  })

  it('accepts a former customer\'s facility after a takeover and refuses estimated consumption', async () => {
    const [helper, statements] = ['20261231998400_invoices_after_facility_takeover.sql', '20261231998500_preliminary_invoice_reconciliation.sql'].map(file => {
      const source = readFileSync(`supabase/migrations/${file}`, 'utf8')
      const start = source.indexOf("select pg_temp.gridex_patch_v1('public.gridex_prepare_consolidated_invoice_v1(")
      return [source.slice(source.indexOf('create function pg_temp.'), source.indexOf('$patch$;') + 8), source.slice(start, source.indexOf(']);', start) + 3)]
    }).reduce((all, [create, patch]) => [create, all[1] + patch], ['', ''])
    const takeover = readFileSync('supabase/migrations/20261231990100_facility_takeover_after_previous_customer.sql', 'utf8')
    const siteOf = takeover.indexOf('CREATE OR REPLACE FUNCTION gridex_private.metering_point_site_for_customer_v1(')
    await db.exec(`CREATE SCHEMA gridex_private; ALTER TABLE public.billing_underlays ADD source_system text;
      CREATE TABLE public.metering_point_handovers(id uuid DEFAULT gen_random_uuid(), company_id uuid, metering_point_id uuid, previous_customer_id uuid,
        previous_site_id uuid, created_at timestamptz DEFAULT now()); ${takeover.slice(siteOf, takeover.indexOf('$function$;', siteOf) + 11)}`)
    const takenOver = async () => {
      await seed([])
      await db.query(`UPDATE public.metering_points SET customer_id=$1, site_id=$2, customer_site_id=$2 WHERE id=$3`, [actor, runs[0], points[0]])
    }
    const handover = (site: string, previous = customer) => db.query(`INSERT INTO public.metering_point_handovers(company_id,metering_point_id,previous_customer_id,previous_site_id)
      VALUES ($1,$2,$3,$4)`, [companyA, points[0], previous, site])
    await takenOver(); await handover(sites[0])
    await expect(prepare()).rejects.toMatchObject({ message: 'invoice_group_site_mismatch' })
    await db.exec(helper + statements)
    await expect(prepare()).rejects.toMatchObject(feeAccepted)
    for (const [site, previous] of [[sites[1], customer], [sites[0], actor]]) { // another facility, or never this customer's
      await db.exec('TRUNCATE public.metering_point_handovers'); await handover(site, previous)
      await expect(prepare()).rejects.toMatchObject({ message: 'invoice_group_site_mismatch' })
    }
    for (const source of ['consumption_estimate', 'consumption_estimate_reconciliation']) {
      await seed([])
      await db.query('UPDATE public.billing_underlays SET source_system=$2 WHERE id=$1', [underlays[1], source])
      await expect(prepare()).rejects.toMatchObject({ message: 'invoice_group_estimate_billed_separately', code: '23514' })
    }
  })

  it('keeps the preparation function security definer', async () => {
    const result = await db.query<{ definer: boolean }>(`SELECT prosecdef definer FROM pg_proc
      WHERE oid='public.gridex_prepare_consolidated_invoice_v1(uuid,uuid,text,text,text,uuid,jsonb)'::regprocedure`)
    expect(result.rows[0].definer).toBe(true)
  })
})
