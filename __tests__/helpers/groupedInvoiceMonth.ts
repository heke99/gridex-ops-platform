// En kund med samlingsfaktura och riktiga underlag, avtal och prisvillkor i provdatabasen. Inget pris är räknat eller låst.
import { db, id } from './selfBillingDocuments'

export const MONTH = '2026-01'
export const site = (n: number, k: number) => ({ contract: id(n * 1000 + k * 10 + 501), snapshot: id(n * 1000 + k * 10 + 502), site: id(n * 1000 + k * 10 + 503),
  point: id(n * 1000 + k * 10 + 504), supply: id(n * 1000 + k * 10 + 506) })

export async function outside(sql: string, params: unknown[] = []) {
  await db.exec('set session_replication_role=replica')
  await db.query(sql, params)
  await db.exec('set session_replication_role=origin')
}

const component = (code: string, type: string, name: string, amount: number, unit: string, calculation: string, lifecycle: string) => ({
  component_reference: code, component_code: code, component_type: type, name, amount, unit, calculation_type: calculation, lifecycle,
  vat_applicable: true, invoice_line_visible: true, selected: true, eligible: true, calculation_inclusion: 'included',
  metadata: { component_key: code, component_reference: code, component_code: code, lifecycle },
})
/** 1 kr per kWh, 40 kr i månaden, ett tillägg på 10 kr i månaden och 100 kr i engångsavgift, allt utan moms. */
export const COMPONENTS = [
  component('monthly', 'fixed_monthly_fee', 'Månadsavgift', 40, 'sek_month', 'fixed_monthly', 'recurring'),
  component('service', 'custom_addon', 'Servicetillägg', 10, 'sek_month', 'fixed_monthly', 'recurring'),
  component('start', 'start_fee', 'Startavgift', 100, 'sek_once', 'fixed_once', 'once_per_contract'),
]

const TERMS = { price_area: 'SE3', vat_rate: 25, contract_type: 'fixed' }
const NEW_YEAR = '2025-12-31T23:00:00Z', FEBRUARY = '2026-01-31T23:00:00Z'

/** En anläggning med avtal, bekräftade prisvillkor och pågående leverans. */
export async function addPlace(n: number, k: number, o: { components?: unknown[]; area?: string } = {}) {
  const s = site(n, k), company = id(n), customer = id(n + 20), version = id(n * 1000 + 500)
  await outside(`insert into public.price_plan_versions(id,company_id,price_plan_id,version_number,status,locked_at,content_sha256) values ($1,$2,$1,1,'active',now(),repeat('a',64)) on conflict do nothing`, [version, company])
  await outside(`insert into public.customer_sites(id,company_id,customer_id,facility_reference,price_area_code,street,postal_code,city) values ($1,$2,$3,$4,'SE3','Testvägen 2','22222','Teststad')`, [s.site, company, customer, `Anläggning ${n}-${k}`])
  await outside(`insert into public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,product_direction,price_area_code) values ($1,$2,$3,$4,$4,$5,'consumption','SE3')`,
    [s.point, company, customer, s.site, `7359990000001${n}${k}`.padEnd(18, '0')])
  await outside(`insert into public.customer_contracts(id,company_id,customer_id,contract_name,contract_number,contract_type,status,starts_at,contract_price_snapshot_id,price_area_used,consolidated_invoice,invoice_recipient,invoice_email,vat_rate,customer_site_id,site_id,metering_point_id,billing_street,billing_postal_code,billing_city)
    values ($1,$2,$3,'El',$4,'fixed','active','2026-01-01',$5,'SE3',true,'Syntetisk kund','kund@example.com',0.25,$6,$6,$7,'Testvägen 2','22222','Teststad')`, [s.contract, company, customer, `A-${n}-${k}`, s.snapshot, s.site, s.point])
  await outside(`insert into public.contract_price_snapshots(id,company_id,customer_id,contract_id,price_plan_version_id,snapshot_json,snapshot_hash,valid_from,source,pricing_model,invoice_delivery_method,base_price_components_snapshot,price_components_snapshot)
    values ($1,$2,$3,$4,$5,$6,repeat('a',64),'2026-01-01','signature_prepare','fixed','email',$7,$8)`, [s.snapshot, company, customer, s.contract, version, JSON.stringify(TERMS),
    JSON.stringify([{ source_type: 'fixed', price_area: o.area ?? 'SE3', fixed_price_sek_per_kwh: 1, weight_percent: 100 }]), JSON.stringify(o.components ?? COMPONENTS)])
  await outside(`insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,customer_contract_id,status,start_date) values ($1,$2,$3,$4,$5,$5,'active','2026-01-01')`, [s.supply, company, customer, s.point, s.contract])
}

/** Ett mätvärde, sparat som ett bundet underlag av samma funktion som månadskörningen använder. */
export async function addUnderlay(n: number, k: number, kwh: number, from = NEW_YEAR, until = FEBRUARY) {
  const s = site(n, k), company = id(n), customer = id(n + 20)
  const reading = (await db.query<{ id: string }>('select gen_random_uuid() id')).rows[0].id
  await outside(`insert into public.normalized_metering_values(id,company_id,customer_id,site_id,metering_point_id,supply_period_id,period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,billing_status,billing_gate_status,product_code,source_transaction_reference,direction)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'ediel_utilts',gen_random_uuid(),gen_random_uuid(),'billable','eligible','8716867000030',$1::uuid::text,'consumption')`, [reading, company, customer, s.site, s.point, s.supply, from, until, kwh])
  const flow = { energy_direction: 'consumption', settlement_type: 'invoice' }
  await db.exec(`create or replace function gridex_received_sources.billing_supply_basis_v1(p_company_id uuid,p_period_id uuid,p_start timestamptz,p_end timestamptz) returns jsonb language sql as $f$ select '{"qualified":true}'::jsonb $f$;
    create or replace function gridex_billing_source.bases_v1(p_company uuid, p_values uuid[], p_precision boolean, p_capture boolean) returns jsonb language sql as
      $f$ select coalesce(jsonb_agg(jsonb_build_object('b', jsonb_build_object('qualified', true, 'quality', null, 'qualityEstablished', true, 'productCode', n.product_code, 'registerCode', n.register_code,
        'version', 1, 'reason', null, 'normalizedValueId', n.id, 'sourceMessageId', n.source_message_id, 'quantityType', '136',
        'quantityKwh', gridex_utilts_binding.canonical_decimal_v2(n.quantity_kwh::text))) order by v.i), '[]') from unnest(p_values) with ordinality v(id, i) join public.normalized_metering_values n on n.id = v.id $f$;
    select set_config('request.jwt.claims','{"role":"service_role"}',true); set local role service_role`)
  const stored = (await db.query<{ r: string[] }>('select public.gridex_store_billing_underlay_batch($1,$2,$3) r', [company, JSON.stringify([{
    underlay: { customer_id: customer, site_id: s.site, customer_site_id: s.site, metering_point_id: s.point, supply_period_id: s.supply, contract_id: s.contract, customer_contract_id: s.contract, pricing_snapshot_id: s.snapshot, contract_price_snapshot_id: s.snapshot,
      price_plan_version_id: id(n * 1000 + 500), pricing_snapshot: TERMS, price_area: 'SE3', ...flow, currency: 'SEK', underlay_year: 2026, underlay_month: 1, billing_period_start: from, billing_period_end: until, status: 'validated', readiness_status: 'ready',
      missing_values_count: 0, total_kwh: kwh, source_system: 'normalized_metering_values', payload: { ...flow, billing_period_start_instant: from, billing_period_end_instant: until } },
    items: [{ source_normalized_metering_value_id: reading, customer_id: customer, metering_point_id: s.point, period_start: from, period_end: until, quantity: kwh, quantity_kwh: kwh, unit: 'kWh', product_code: '8716867000030', ...flow, status: 'ready_for_pricing', warnings: [], metadata: {} }],
  }]), id(n + 10)])).rows[0].r
  await db.exec('reset role')
  return stored[0]
}

/** Bolagets egna betalvillkor, fakturaprofil och nummerserie. */
export async function invoicingCompany(n: number) {
  await outside(`update public.companies set status='active',is_active=true,org_number='556000000'||$2::text,invoice_export_enabled=true,billing_automation_enabled=true,invoice_export_target_system='file_export',billing_provider_environment='production',operating_environment='production',billing_settings=$3 where id=$1`,
    [id(n), String(n), JSON.stringify({ provider: 'file_export', environment: 'production', payment_terms: { due_days: 30 },
      invoice_profile: { id: `profil-${n}`, distribution_method: 'customer_choice', ocr_policy: 'invoice_number', payment_reference_policy: 'ocr',
        consolidation: { issuer_series_key: 'invoice', issuer_company_id: id(n), environment: 'production', issue_authority: 'internal_issuer' } } })])
  await outside(`insert into public.billing_provider_connections(company_id,provider,environment,status) values ($1,'file_export','production','active')`, [id(n)])
  await outside(`insert into public.company_number_sequences(company_id,sequence_key,prefix,next_number,padding,metadata) values ($1,'invoice','F'||$2::text,1,4,jsonb_build_object('invoice_issuer',jsonb_build_object('company_id',$1::uuid::text,'environment','production')))
    on conflict (company_id,sequence_key) do update set metadata=excluded.metadata`, [id(n), String(n)])
}
