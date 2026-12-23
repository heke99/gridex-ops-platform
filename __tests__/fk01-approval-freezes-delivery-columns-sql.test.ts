// finding: FK-01 (C1, N5)
// The approval command compares every snapshot section with the locked rows. Migration
// 20261231281000 adds the columns delivery is actually read from (customer billing profile and
// invoice e-mail, the contract's recipient/e-mail/reference/billing address, the site's country).
// Real approval body from supabase/schema.sql (the post-image of 20261203100100) + the forward in PGlite.
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildInvoiceApprovalSnapshot, INVOICE_SNAPSHOT_COLUMNS } from '@/lib/billing/invoiceApprovalSnapshot'
import { meteringPointForCustomer } from '@/lib/billing/customerMeteringPoint'

const MIGRATION = 'supabase/migrations/20261231281000_freeze_invoice_delivery_columns_at_approval.sql'
/** QB25: the contract's notice period in days is frozen too (the application list has it). */
const NOTICE_DAYS = 'supabase/migrations/20261231863000_freeze_contract_notice_days_at_invoice_approval.sql'
/** FK-07: the optional section with the legally required information. */
const LEGAL_INFORMATION = 'supabase/migrations/20261231890100_freeze_invoice_legal_information_at_approval.sql'
const PREDECESSOR_SHA256 = '38d1f68e4d72f790340886c29105b3b8be582be319b087d0cf069e3acf23c6b4'
const SIG = `'public.gridex_approve_invoice_export_item_v1(uuid,uuid,uuid,jsonb,text)'::regprocedure`

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const companyA = uuid(1), companyB = uuid(2), actor = uuid(3), customer = uuid(4), customerB = uuid(5)
const underlay = uuid(10), pricing = uuid(11), run = uuid(12), contract = uuid(14), site = uuid(15)
const item = uuid(20), invoice = uuid(21)
const REVIEW_HASH = 'a'.repeat(64)

function extract(sql: string, startMarker: string, endMarker: string) {
  const start = sql.indexOf(startMarker)
  if (start < 0) throw new Error(`missing ${startMarker}`)
  const end = sql.indexOf(endMarker, start)
  if (end < 0) throw new Error(`missing end of ${startMarker}`)
  return sql.slice(start, end + endMarker.length)
}

async function bootstrap() {
  const schema = fs.readFileSync('supabase/schema.sql', 'utf8')
  const approval = extract(schema, 'CREATE FUNCTION public.gridex_approve_invoice_export_item_v1(', 'END $_$;')
  const lockSource = extract(schema, 'CREATE FUNCTION gridex_invoice_groups.lock_source(', '$$;')
  const termsRule = extract(fs.readFileSync('supabase/migrations/20261203100100_invoice_approval_company_payment_terms.sql', 'utf8'),
    'CREATE FUNCTION public.gridex_invoice_approval_payment_terms_valid_v1(', '$$;')
  const db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema extensions;
    create function extensions.digest(bytea, text) returns bytea language sql as $$ select sha256($1) $$;
    create schema auth; create schema gridex_billing_source; create schema gridex_case_confirmation; create schema gridex_invoice_groups;
    create function auth.role() returns text language sql as $$ select 'service_role'::text $$;
    create table auth.users(id uuid primary key, deleted_at timestamptz, email_confirmed_at timestamptz, banned_until timestamptz);
    create table public.user_profiles(id uuid primary key, user_status text);
    create table public.companies(id uuid primary key, status text, is_active boolean,
      invoice_export_target_system text, billing_provider_environment text);
    create table public.customers(id uuid primary key, company_id uuid, customer_number text, name text, email text,
      billing_street text, billing_postal_code text, billing_city text, billing_country text, invoice_email text);
    create table public.customer_sites(id uuid primary key, company_id uuid, street text, postal_code text, city text, country text);
    create table public.metering_points(id uuid primary key, company_id uuid);
    create table public.customer_contracts(id uuid primary key, company_id uuid, contract_name text, invoice_recipient text,
      invoice_email text, invoice_reference text, billing_street text, billing_postal_code text, billing_city text,
      billing_country text, billing_address_same_as_site boolean, notice_months integer, notice_days integer);
    create table public.billing_export_run_items(id uuid primary key, company_id uuid);
    create table public.billing_underlays(id uuid primary key, company_id uuid, customer_id uuid, customer_contract_id uuid,
      contract_id uuid, customer_site_id uuid, status text, readiness_status text, missing_values_count int, total_kwh numeric, price_area text,
      pricing_snapshot jsonb, pricing_snapshot_id uuid, contract_price_snapshot_id uuid,
      billing_configuration_snapshot jsonb, billing_configuration_snapshot_sha256 text);
    create table public.pricing_runs(id uuid primary key, company_id uuid, billing_underlay_id uuid, status text,
      total_ex_vat numeric, vat_amount numeric, total_inc_vat numeric, locked_at timestamptz);
    create table public.invoice_export_runs(id uuid primary key, company_id uuid, provider text, environment text);
    create table public.invoice_export_items(id uuid primary key, company_id uuid, export_run_id uuid, customer_id uuid,
      customer_contract_id uuid, billing_underlay_id uuid, pricing_run_id uuid, status text, export_file_id uuid,
      total_kwh numeric, amount_ex_vat numeric, vat_amount numeric, amount_inc_vat numeric, currency text,
      period_start date, period_end date, provider text, environment text, metadata jsonb, updated_at timestamptz);
    create table public.customer_invoices(id uuid primary key, company_id uuid, invoice_export_item_id uuid, customer_id uuid,
      billing_underlay_id uuid, customer_contract_id uuid, status text, total_kwh numeric, consumption_kwh numeric,
      amount_ex_vat numeric, vat_amount numeric, amount_inc_vat numeric, currency text, price_area_code text,
      calculation_snapshot jsonb, calculation_snapshot_sha256 text, period_start date, period_end date, metadata jsonb, updated_at timestamptz);
    create table public.domain_events(id uuid primary key default gen_random_uuid(), company_id uuid, event_type text,
      aggregate_type text, aggregate_id text, subject_customer_id uuid, actor_user_id uuid, source text, payload jsonb,
      idempotency_key text unique);
    create table public.event_outbox(id uuid primary key default gen_random_uuid(), company_id uuid, domain_event_id uuid,
      destination_type text, destination_key text, status text, max_attempts int, payload jsonb);
    create table gridex_billing_source.underlay_bindings(company_id uuid, underlay_id uuid, source_basis jsonb, source_basis_hash text);
    create function public.gridex_actor_has_company_permission(uuid,uuid,text) returns boolean language sql as $$ select true $$;
    create function public.ediel_require_invoice_source_copies_available_v1(uuid,uuid,uuid,uuid) returns void language sql as $$ select $$;
    create function gridex_billing_source.lock_ordinary_invoice_pricing_source_v1(uuid,uuid,boolean) returns text language sql as $$ select null::text $$;
    create function gridex_billing_source.frozen_ordinary_invoice_source_v1(jsonb) returns boolean language sql as $$ select false $$;
    create function gridex_billing_source.require_current_invoice_price_timeline_v1(uuid,uuid) returns void language sql as $$ select $$;
    create function gridex_billing_source.assert_invoice_sources_uncorrected_v1(uuid,uuid[]) returns void language sql as $$ select $$;
    create function gridex_case_confirmation.require_underlay_invoice_open_v1(uuid,uuid) returns void language sql as $$ select $$;
  `)
  await db.exec(termsRule)
  await db.exec(lockSource)
  await db.exec(approval)
  await db.exec(`
    insert into auth.users values ('${actor}',null,now(),null);
    insert into public.user_profiles values ('${actor}','active');
    insert into public.companies values ('${companyA}','active',true,'capway_aptic','test'),('${companyB}','active',true,'capway_aptic','test');
    insert into public.customers values ('${customer}','${companyA}','K-1','Kund','kontakt@example.invalid',
      'Kundgatan 1','11122','Stockholm','SE','faktura@example.invalid'),
      ('${customerB}','${companyB}','K-1','Kund B','b@example.invalid','B-gatan 9','99999','Malmö','SE','b-faktura@example.invalid');
    insert into public.customer_sites values ('${site}','${companyA}','Anläggningsvägen 3','22233','Uppsala','SE');
    insert into public.customer_contracts values ('${contract}','${companyA}','Elavtal','Ekonomiavdelningen','ekonomi@example.invalid',
      'Ref 42','Avtalsgatan 7','33344','Göteborg','SE',false,null,30);
    insert into public.billing_underlays values ('${underlay}','${companyA}','${customer}','${contract}',null,'${site}','validated','ready',0,100,'SE3',
      null,null,null,null,null);
    insert into public.pricing_runs values ('${pricing}','${companyA}','${underlay}','locked',80,20,100,now());
    insert into public.invoice_export_runs values ('${run}','${companyA}','capway_aptic','test');
    insert into public.invoice_export_items values ('${item}','${companyA}','${run}','${customer}','${contract}','${underlay}','${pricing}',
      'pending',null,100,80,20,100,'SEK','2026-11-01','2026-11-30','capway_aptic','test','{}',now());
    insert into public.customer_invoices values ('${invoice}','${companyA}','${item}','${customer}','${underlay}','${contract}','draft',100,null,
      80,20,100,'SEK','SE3',null,'${'c'.repeat(64)}','2026-11-01','2026-11-30','{}',now());
  `)
  return db
}

type Columns = { customer: readonly string[]; site: readonly string[]; contract: readonly string[] }

/** The snapshot the application builds: only listed columns that the locked row has. */
async function approve(db: PGlite, columns: Columns, overrides: Record<string, unknown> = {}, sections: Record<string, unknown> = {}) {
  const { rows } = await db.query<{ result: { approved_now: boolean } }>(`
    with ctx as (
      select (select to_jsonb(i) from public.invoice_export_items i where i.id=$2) as item,
             (select to_jsonb(c) from public.customer_invoices c where c.invoice_export_item_id=$2) as invoice,
             (select to_jsonb(u) from public.billing_underlays u where u.id=$3) as underlay,
             (select to_jsonb(p) from public.pricing_runs p where p.id=$4) as pricing_run,
             (select jsonb_object_agg(e.key,e.value) from public.customers k, jsonb_each(to_jsonb(k)) e
                where k.id=$5 and e.key=any($8::text[])) as customer,
             (select jsonb_object_agg(e.key,e.value) from public.customer_sites s, jsonb_each(to_jsonb(s)) e
                where s.id=$9 and e.key=any($10::text[])) as site,
             (select jsonb_object_agg(e.key,e.value) from public.customer_contracts c, jsonb_each(to_jsonb(c)) e
                where c.id=$11 and e.key=any($12::text[])) as contract
    )
    select public.gridex_approve_invoice_export_item_v1($1,$2,$6,jsonb_build_object(
      'item',item,'invoice',invoice,'underlay',underlay,'pricing_run',pricing_run,
      'reviewed',jsonb_build_object('selection_sha256',repeat('b',64),'invoice_export_item_id',$2::text,
        'customer_invoice_id',invoice->>'id','calculation_snapshot_sha256',invoice->>'calculation_snapshot_sha256'),
      'invoice_snapshot',jsonb_build_object('schema','gridex_invoice_approval_snapshot_v1','customer',customer || $13::jsonb,'site',site,
        'metering_point',null,'contract',contract,'distribution',null,
        'payment_terms',jsonb_build_object('basis','provider_config','payment_days',null)) || $14::jsonb,
      'invoice_snapshot_sha256',repeat('d',64)),$7) as result from ctx`,
  [companyA, item, underlay, pricing, customer, actor, REVIEW_HASH, columns.customer, site, columns.site, contract, columns.contract,
    JSON.stringify(overrides), JSON.stringify(sections)])
  return rows[0].result
}

const approvalError = (db: PGlite, columns: Columns, overrides?: Record<string, unknown>) =>
  approve(db, columns, overrides).then(() => null, (error: Error) => error.message)

const previousColumns: Columns = {
  customer: INVOICE_SNAPSHOT_COLUMNS.customer.filter(column => !column.startsWith('billing_') && column !== 'invoice_email'),
  site: INVOICE_SNAPSHOT_COLUMNS.site.filter(column => column !== 'country'),
  contract: INVOICE_SNAPSHOT_COLUMNS.contract.filter(column => !column.startsWith('billing_') && !column.startsWith('invoice_')),
}

describe('FK-01 approval freezes the columns delivery is read from', () => {
  let db: PGlite
  beforeEach(async () => {
    db = await bootstrap()
    await db.exec(fs.readFileSync(MIGRATION, 'utf8'))
    await db.exec(fs.readFileSync(NOTICE_DAYS, 'utf8'))
    await db.exec(fs.readFileSync(LEGAL_INFORMATION, 'utf8'))
  })
  afterEach(async () => { await db.close() })

  it('patches exactly the current approval body and is a no-op when repeated', async () => {
    const fresh = await bootstrap()
    const { rows } = await fresh.query<{ h: string }>(`select encode(sha256(convert_to(prosrc,'UTF8')),'hex') h from pg_proc where oid=${SIG}`)
    expect(rows[0].h).toBe(PREDECESSOR_SHA256)
    await fresh.exec(fs.readFileSync(MIGRATION, 'utf8'))
    const before = await fresh.query<{ p: string }>(`select prosrc p from pg_proc where oid=${SIG}`)
    await fresh.exec(fs.readFileSync(MIGRATION, 'utf8'))
    const after = await fresh.query<{ p: string }>(`select prosrc p from pg_proc where oid=${SIG}`)
    await fresh.close()
    expect(after.rows[0].p).toBe(before.rows[0].p)
    expect(after.rows[0].p).toContain("'billing_street','billing_postal_code','billing_city','billing_country','invoice_email'] AS columns")
  })

  it('approves a snapshot that carries the customer billing profile, contract delivery and site country (application lists)', async () => {
    expect((await approve(db, INVOICE_SNAPSHOT_COLUMNS)).approved_now).toBe(true)
    const stored = await db.query<{ customer: Record<string, unknown>; contract: Record<string, unknown> }>(
      `select metadata#>'{approval,invoice_snapshot,customer}' customer, metadata#>'{approval,invoice_snapshot,contract}' contract
         from public.invoice_export_items where id=$1`, [item])
    expect(stored.rows[0].customer).toMatchObject({ billing_street: 'Kundgatan 1', billing_city: 'Stockholm', invoice_email: 'faktura@example.invalid' })
    expect(stored.rows[0].contract).toMatchObject({ invoice_recipient: 'Ekonomiavdelningen', invoice_email: 'ekonomi@example.invalid',
      invoice_reference: 'Ref 42', billing_street: 'Avtalsgatan 7', billing_address_same_as_site: false })
  })

  it('QB25: freezes a notice period in days, and refuses a snapshot without it', async () => {
    const withoutDays = { ...INVOICE_SNAPSHOT_COLUMNS, contract: INVOICE_SNAPSHOT_COLUMNS.contract.filter((column) => String(column) !== 'notice_days') }
    expect(await approvalError(db, withoutDays)).toBe('invoice_approval_context_changed')
    expect((await approve(db, INVOICE_SNAPSHOT_COLUMNS)).approved_now).toBe(true)
    const stored = await db.query<{ contract: Record<string, unknown> }>(
      `select metadata#>'{approval,invoice_snapshot,contract}' contract from public.invoice_export_items where id=$1`, [item])
    expect(stored.rows[0].contract).toMatchObject({ notice_months: null, notice_days: 30 })
    await expect(db.exec(fs.readFileSync(NOTICE_DAYS, 'utf8'))).rejects.toThrow('invoice_notice_days_preimage_changed')
    await db.exec('rollback')
  })

  it('FK-07: stores the legal information, accepts an approval without it, and refuses any other form', async () => {
    const legal = { schema: 'gridex_invoice_legal_information_v1', regulation: 'ellagen_2023_242', page_url: 'https://ops.example.invalid/fakturainformation/testel',
      lines: [{ label: 'Elområde', text: 'SE3' }] }
    for (const invalid of [null, {}, { ...legal, schema: 'x' }, { ...legal, lines: [] }, { ...legal, page_url: 'https://ops.example.invalid/' }, { ...legal, extra: 'x'.repeat(20_001) }]) {
      await expect(approve(db, INVOICE_SNAPSHOT_COLUMNS, {}, { legal_information: invalid })).rejects.toThrow('invoice_approval_snapshot_required')
    }
    await expect(approve(db, INVOICE_SNAPSHOT_COLUMNS, {}, { something_else: legal })).rejects.toThrow('invoice_approval_snapshot_required')
    expect((await approve(db, INVOICE_SNAPSHOT_COLUMNS, {}, { legal_information: legal })).approved_now).toBe(true)
    const stored = await db.query<{ item: unknown; invoice: unknown }>(`select i.metadata#>'{approval,invoice_snapshot,legal_information}' item,
      c.metadata#>'{approval,invoice_snapshot,legal_information}' invoice from public.invoice_export_items i join public.customer_invoices c on c.invoice_export_item_id=i.id where i.id=$1`, [item])
    expect(stored.rows[0]).toEqual({ item: legal, invoice: legal })
  })

  it('freezes the metering point\'s yearly consumption for its own customer only', async () => {
    const source = fs.readFileSync('supabase/migrations/20261231998400_invoices_after_facility_takeover.sql', 'utf8')
    const point = uuid(16)
    await db.exec(`${extract(source, 'create function pg_temp.', '$patch$;')} ${extract(source, "select pg_temp.gridex_patch_v1('public.gridex_approve_invoice", ']);')}
      alter table public.billing_underlays add metering_point_id uuid; alter table public.metering_points add customer_id uuid, add grid_area_code text, add estimated_annual_consumption_kwh numeric;
      insert into public.metering_points values ('${point}','${companyA}','${customerB}','STH',7777); update public.billing_underlays set metering_point_id='${point}'`)
    const row = { id: point, customer_id: customerB, grid_area_code: 'STH', estimated_annual_consumption_kwh: 7777 }
    const section = (invoiceCustomer: string) => ({ metering_point: buildInvoiceApprovalSnapshot({ customer: { id: customer }, site: null, contract: null, distribution: null,
      paymentTerms: { payment_days: null, basis: 'provider_config' }, meteringPoint: meteringPointForCustomer(row, invoiceCustomer) }).metering_point })
    expect(section(customer).metering_point).toEqual({ id: point, grid_area_code: 'STH' })
    await expect(approve(db, INVOICE_SNAPSHOT_COLUMNS, {}, section(customerB))).rejects.toThrow('invoice_approval_context_changed')
    expect((await approve(db, INVOICE_SNAPSHOT_COLUMNS, {}, section(customer))).approved_now).toBe(true)
  })

  it('refuses a snapshot without the delivery columns (the previous lists)', async () => {
    expect(await approvalError(db, previousColumns)).toBe('invoice_approval_context_changed')
  })

  it('refuses a snapshot whose frozen invoice e-mail differs from the locked customer row', async () => {
    expect(await approvalError(db, INVOICE_SNAPSHOT_COLUMNS, { invoice_email: 'annan@example.invalid' }))
      .toBe('invoice_approval_context_changed')
  })

  it('bolagsisolering: another company\'s customer billing profile cannot be frozen into the approval', async () => {
    const other = await db.query<{ row: Record<string, unknown> }>(`select jsonb_object_agg(e.key,e.value) as row
      from public.customers k, jsonb_each(to_jsonb(k)) e where k.id=$1 and e.key=any($2::text[])`, [customerB, INVOICE_SNAPSHOT_COLUMNS.customer])
    const foreignProfile = Object.fromEntries(Object.entries(other.rows[0].row).filter(([key]) => key !== 'id'))
    expect(await approvalError(db, INVOICE_SNAPSHOT_COLUMNS, foreignProfile)).toBe('invoice_approval_context_changed')
  })
})
