// Elfakturor till provdatabasen för produktion. Fakturornas egna källspärrar har egna prov och står öppna här.
import { readMigration } from './canonicalPgliteSchema'
import { db, id, value } from './selfBillingDocuments'

export const invoiceId = (n: number, k = 0) => id(n * 1000 + k + 1)
export const itemId = (n: number, k = 0) => id(n * 1000 + k + 101)
export const underlayId = (n: number, k = 0) => id(n * 1000 + k + 201)
const pricingId = (n: number, k = 0) => id(n * 1000 + k + 301)
const runId = (n: number, k = 0) => id(n * 1000 + k + 401)
export const lockToken = id(999001)

/** Öppnar bara grindar utanför produktionen, i provets egen transaktion. */
export async function openInvoiceGates() {
  await db.exec(readMigration('20261001071000_ediel_invoice_file_copy_class_retention.sql')
    .match(/^INSERT INTO gridex_ediel_retention\.invoice_file_catalog[\s\S]*?;$/m)![0].replace(/;$/, ' on conflict do nothing;'))
  await db.exec(readMigration('20261001012305_ediel_customer_record_class_retention.sql')
    .match(/^INSERT INTO gridex_ediel_retention\.record_class_catalog[\s\S]*?;$/m)![0].replace(/;$/, ' on conflict do nothing;'))
  await db.exec(`
    create or replace function auth.role() returns text language sql stable as $f$ select 'service_role'::text $f$;
    create or replace function public.ediel_require_invoice_source_copies_available_v1(p_company_id uuid,p_underlay_id uuid,p_invoice_id uuid default null,p_export_item_id uuid default null) returns void language sql as $f$ select $f$;
    create or replace function gridex_billing_source.lock_ordinary_invoice_pricing_source_v1(p_company uuid,p_underlay uuid,p_first_output boolean default false) returns text language sql as $f$ select null::text $f$;
    create or replace function gridex_billing_source.require_current_invoice_price_timeline_v1(p_company uuid,p_underlay uuid) returns void language sql as $f$ select $f$;
    create or replace function gridex_billing_source.assert_invoice_sources_uncorrected_v1(p_company uuid,p_underlays uuid[]) returns void language sql as $f$ select $f$;
    create or replace function gridex_case_confirmation.require_underlay_invoice_open_v1(p_company uuid,p_underlay uuid) returns void language sql as $f$ select $f$;
  `)
  for (const n of [1, 2, 3]) await db.query(`insert into public.automation_locks(lock_key,company_id,lock_token,expires_at) select 'billing-monthly-prepare:'||$1::uuid::text||':'||m,$1::uuid,$2,now()+interval '1 hour'
    from unnest(array['2026-01','2026-02','2026-03']) m`, [id(n), lockToken])
}

export type Draft = { n?: number; k?: number; amount?: number; month?: string; environment?: 'test' | 'production'; point?: string; provider?: string }
export async function invoiceDraft(d: Draft = {}) {
  const { n = 1, k = 0, amount = 1000, month = '2026-01', environment = 'production', provider = 'capway_aptic' } = d
  const company = id(n), customer = id(n + 20), vat = amount / 5, ex = amount - vat, period = [`${month}-01`, `${month}-28`]
  await db.exec('set session_replication_role=replica')
  await db.query(`update public.companies set invoice_export_target_system=$2,billing_provider_environment=$3 where id=$1`, [company, provider, environment])
  await db.query(`insert into public.billing_underlays(id,company_id,customer_id,metering_point_id,underlay_year,underlay_month,status,readiness_status,missing_values_count,total_kwh,price_area,billing_period_start,billing_period_end)
    values ($1,$2,$3,$4,$5,$6,'validated','ready',0,100,'SE3',$7,$8)`, [underlayId(n, k), company, customer, d.point ?? null, Number(month.slice(0, 4)), Number(month.slice(5)), ...period])
  await db.query(`insert into public.pricing_runs(id,company_id,billing_underlay_id,status,total_ex_vat,vat_amount,total_inc_vat,locked_at) values ($1,$2,$3,'locked',$4,$5,$6,now())`,
    [pricingId(n, k), company, underlayId(n, k), ex, vat, amount])
  await db.query(`insert into public.invoice_export_runs(id,company_id,provider,environment,billing_month) values ($1,$2,$3,$4,$5)`, [runId(n, k), company, provider, environment, month])
  await db.query(`insert into public.invoice_export_items(id,company_id,export_run_id,customer_id,billing_underlay_id,pricing_run_id,status,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,currency,period_start,period_end,provider,environment,idempotency_key)
    values ($1,$2,$3,$4,$5,$6,'pending',100,$7,$8,$9,'SEK',$10,$11,$12,$13,$1::uuid::text)`, [itemId(n, k), company, runId(n, k), customer, underlayId(n, k), pricingId(n, k), ex, vat, amount, ...period, provider, environment])
  await db.query(`insert into public.customer_invoices(id,company_id,invoice_export_item_id,customer_id,billing_underlay_id,status,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,currency,price_area_code,calculation_snapshot_sha256,period_start,period_end,invoice_reference,partner_invoice_reference)
    values ($1,$2,$3,$4,$5,'draft',100,$6,$7,$8,'SEK','SE3',$9,$10,$11,$1::uuid::text,$1::uuid::text)`, [invoiceId(n, k), company, itemId(n, k), customer, underlayId(n, k), ex, vat, amount, 'c'.repeat(64), ...period])
  await db.exec('set session_replication_role=origin')
  return invoiceId(n, k)
}

export const plan = (n = 1, month = '2026-01', token = lockToken) => value<Array<{ customerId: string; invoiceId: string | null; status: string }>>(
  'select public.ediel_plan_production_offsets_v1($1,$2,$3,$4)', [id(n), month, id(n + 10), token])
export type Offset = { electricity_ore: number; production_ore: number; fee_ore: number; carry_in_ore: number; applied_ore: number; carry_out_ore: number; amount_to_pay_ore: number
  sha256: string; notices: Array<{ code: string; periodMonth?: string }>; frozen_at: string | null; reversed_at: string | null
  section: { heading: string; parts: Array<{ form: string; correction: boolean; productionOre: string; feeOre: string; documents: Array<{ number?: string; kind: string; heading: string; totalOre: string }>; lines: unknown[] }> } }
export const offset = async (n = 1, k = 0) => (await db.query<Offset>('select * from gridex_production_settings.invoice_offsets where company_id=$1 and invoice_id=$2', [id(n), invoiceId(n, k)])).rows[0]
export const balance = (n = 1) => value<number>('select gridex_production_settings.credit_balance_v1($1,$2)', [id(n), id(n + 20)])
export const ledger = async (n = 1) => (await db.query<{ kind: string; amount: number }>(`select kind,amount_ore::int amount from gridex_production_settings.credit_ledger where company_id=$1 order by sequence_number`, [id(n)])).rows.map(r => [r.kind, r.amount])

/** Samma sammanhang som tjänsten skickar, läst ur databasen. */
export async function approveInvoice(n = 1, k = 0, sha?: string | null, actor = id(n + 10)) {
  const own = sha === undefined ? (await offset(n, k))?.sha256 ?? null : sha
  return value<{ approved_now: boolean }>(`with ctx as (select to_jsonb(e) item,to_jsonb(i) invoice,to_jsonb(u) underlay,to_jsonb(p) pricing_run,to_jsonb(c) customer,
      (select to_jsonb(m) from public.metering_points m where m.id=u.metering_point_id) point
      from public.invoice_export_items e join public.customer_invoices i on i.invoice_export_item_id=e.id join public.billing_underlays u on u.id=e.billing_underlay_id
      join public.pricing_runs p on p.id=e.pricing_run_id join public.customers c on c.id=e.customer_id where e.id=$2)
    select public.gridex_approve_invoice_export_item_v1($1,$2,$3,jsonb_build_object('item',item,'invoice',invoice,'underlay',underlay,'pricing_run',pricing_run,
      'reviewed',jsonb_build_object('selection_sha256',repeat('b',64),'invoice_export_item_id',$2::uuid::text,'customer_invoice_id',invoice->>'id','calculation_snapshot_sha256',invoice->>'calculation_snapshot_sha256'),
      'invoice_snapshot',jsonb_build_object('schema','gridex_invoice_approval_snapshot_v1','site',null,'contract',null,'distribution',null,
        'customer',(select jsonb_object_agg(key,value) from jsonb_each(customer) where key=any($5::text[])),
        'metering_point',(select jsonb_object_agg(key,value) from jsonb_each(point) where key=any($6::text[])),
        'payment_terms',case when item->>'provider'='capway_aptic' then jsonb_build_object('basis','provider_config','payment_days',null) else jsonb_build_object('basis','file_default','payment_days',20) end),
      'invoice_snapshot_sha256',repeat('d',64))||case when $4::text is null then '{}'::jsonb else jsonb_build_object('production_offset_sha256',$4::text) end,repeat('a',64)) from ctx`,
  [id(n), itemId(n, k), actor, own,
    ['id', 'customer_number', 'external_customer_id', 'customer_type', 'name', 'full_name', 'company_name', 'first_name', 'last_name', 'org_number', 'personal_number', 'vat_number', 'email', 'phone', 'invoice_channel', 'street', 'address_line_1', 'full_address', 'postal_code', 'city', 'country'],
    ['id', 'metering_point_id', 'ediel_metering_point_id', 'site_facility_id', 'grid_area_code', 'grid_owner_name', 'estimated_annual_consumption_kwh']])
}
/** Ett väntat fel får inte avbryta provets transaktion. */
export async function refused(run: () => Promise<unknown>): Promise<string> {
  await db.exec('savepoint expected_failure')
  const message = await run().then(() => 'no error', (e: Error) => e.message)
  await db.exec('rollback to savepoint expected_failure')
  return message
}

/** Bolagets egen fakturaserie, som samlingsfakturor och Nordfin redan använder. */
export async function ownInvoiceSeries(n = 1, environment = 'production') {
  await db.exec('set session_replication_role=replica')
  await db.query(`update public.companies set status='active',is_active=true,billing_provider_environment=$2,billing_settings=coalesce(billing_settings,'{}')||jsonb_build_object('invoice_profile',jsonb_build_object('consolidation',
    jsonb_build_object('issuer_series_key','invoice','issuer_company_id',$1::uuid::text,'environment',$2::text,'issue_authority','internal_issuer'))) where id=$1`, [id(n), environment])
  await db.query(`insert into public.company_number_sequences(company_id,sequence_key,prefix,next_number,padding,metadata) values ($1,'invoice','F'||$3::text,1,4,
    jsonb_build_object('invoice_issuer',jsonb_build_object('company_id',$1::uuid::text,'environment',$2::text))) on conflict (company_id,sequence_key) do update set metadata=excluded.metadata`, [id(n), environment, String(n)])
  await db.exec('set session_replication_role=origin')
}

/** En samlingsfaktura med två anläggningar. Förberedelsen har egna prov; här räknas den som oförändrad. */
export async function groupDraft(n = 1, amount = 1000, month = '2026-01') {
  const company = id(n), customer = id(n + 20), invoice = id(n * 1000 + 900)
  await db.exec(`create or replace function public.gridex_prepare_consolidated_invoice_v1(p_company_id uuid,p_customer_id uuid,p_billing_month text,p_provider text,p_environment text,p_actor_user_id uuid,p_sources jsonb)
      returns jsonb language sql as $f$ select '{}'::jsonb $f$;
    create or replace function gridex_case_confirmation.require_group_invoice_open_v1(p_company uuid,p_invoice uuid) returns void language sql as $f$ select $f$;
    create or replace function gridex_invoice_groups.require_payment_period_v1(p_company uuid,p_customer uuid,p_snapshot jsonb) returns void language sql as $f$ select $f$;
    set session_replication_role=replica`)
  const half = amount / 2, sources = []
  for (const k of [901, 902]) {
    const underlay = id(n * 1000 + k), site = id(n * 1000 + k + 10)
    await db.query(`insert into public.customer_sites(id,company_id,customer_id,facility_reference) values ($1,$2,$3,'Anläggning '||$4::text)`, [site, company, customer, String(k)])
    await db.query(`insert into public.billing_underlays(id,company_id,customer_id,underlay_year,underlay_month,status,readiness_status) values ($1,$2,$3,$4,$5,'validated','ready')`, [underlay, company, customer, Number(month.slice(0, 4)), Number(month.slice(5))])
    sources.push({ underlay, snapshot: { siteId: site, periodStart: `${month}-01`, periodEnd: `${month}-28`, pricingRunId: underlay, calculation: { price_area: 'SE3', total_kwh: 50, subtotal_sek_ex_vat: half * 0.8, vat_sek: half * 0.2, total_sek_inc_vat: half,
      pricing_lines: [{ componentLabel: 'El', quantity: 50, calculationUnit: 'kWh', valueAmount: 1, amountSekExVat: half * 0.8, vatAmount: half * 0.2, amountIncVat: half }] } } })
  }
  await db.query(`insert into public.customer_invoices(id,company_id,customer_id,status,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,currency,source_system,invoice_reference,calculation_snapshot,calculation_snapshot_sha256)
    values ($1,$2,$3,'draft',100,$4,$5,$6,'SEK','invoice_group_v1',$1::uuid::text,'{"paymentTermsDueDays":30}',$7)`, [invoice, company, customer, amount * 0.8, amount * 0.2, amount, 'c'.repeat(64)])
  await db.query(`insert into gridex_invoice_groups.drafts(company_id,customer_id,billing_month,provider,environment,invoice_id,intent) values ($1,$2,$3,'file_export','production',$4,'[]')`, [company, customer, month, invoice])
  for (const s of sources) await db.query(`insert into gridex_invoice_groups.sources(company_id,billing_underlay_id,invoice_id,snapshot) values ($1,$2,$3,$4)`, [company, s.underlay, invoice, JSON.stringify(s.snapshot)])
  await db.exec('set session_replication_role=origin')
  return invoice
}
