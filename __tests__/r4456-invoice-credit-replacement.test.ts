// r4456: 15.2. Lokalt utfärdade provhandlingar. Inga anrop till utskrift, export eller betalning.
import { applyForwardMigration } from './helpers/forwardMigration'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import {
  A, B, ACTOR, VERSION, bootUnderlayDatabase, PRODUCT, closeUnderlayDatabase,
  customer, db, deliver, month, one, receive, rows, seed, service, uuid, whole
} from './helpers/billingUnderlayFixture'

// Samma databas för egen handel och de båda uppdragsbolagen. Ingen egen behörighet för ombudet.
const finance = uuid(54)
const companies = [A, B, uuid(9)]
type Site = ReturnType<typeof customer>
const asJson = async <T>(sql: string, args: unknown[]) => (await one<{ r: T }>(sql, args)).r
beforeAll(async () => {
  await bootUnderlayDatabase()
  await applyForwardMigration(db, '20270120000001_billing_month_preparation_guard')
  await applyForwardMigration(db, '20261226500000_corrected_underlay_exits')
  await seed('update auth.users set email_confirmed_at=now() where id=$1', [ACTOR])
  await seed('insert into public.user_profiles(id) values($1)', [ACTOR])
  await seed("insert into public.permissions(id,key,name) values($1,'billing_underlay.export','Fakturering')", [uuid(56)])
  await seed("insert into public.companies(id,name,status,is_active) values($1,'Gamma','active',true)", [companies[2]])
  await seed("insert into auth.users(id,email,email_confirmed_at) values($1,'finance@example.test',now())", [finance])
  await seed("insert into public.user_profiles(id) values($1)", [finance])
  await seed("insert into public.permissions(id,key,name) values($1,'billing_adjustment.full_credit_decide','Ekonomibeslut')", [uuid(55)])
  for (const company of companies) {
    await seed('insert into public.company_memberships(company_id,user_id) values($1,$2)', [company, finance])
    await seed('insert into public.user_permissions(company_id,user_id,permission_id) values($1,$2,$3)', [company, finance, uuid(55)])
    await seed('insert into public.company_memberships(company_id,user_id) values($1,$2) on conflict do nothing', [company, ACTOR])
    await seed('insert into public.user_permissions(company_id,user_id,permission_id) values($1,$2,$3)', [company, ACTOR, uuid(56)])
    if (company !== A) await seed("insert into public.price_plan_versions(id,company_id,price_plan_id,version_number,status,locked_at,content_sha256) values($1,$2,$3,1,'active',now(),repeat('a',64))", [version(company), company, uuid(100 + companies.indexOf(company))])
    await seed(`update public.companies set invoice_export_target_system='file_export', billing_provider_environment='test',
      billing_settings=jsonb_build_object('invoice_profile',jsonb_build_object('consolidation',jsonb_build_object(
        'issuer_series_key','internal_test','issuer_company_id',id,'environment','test','issue_authority','internal_issuer'))) where id=$1`, [company])
    await seed(`insert into public.company_number_sequences(company_id,sequence_key,prefix,metadata)
      values($1::uuid,'internal_test','FI',jsonb_build_object('invoice_issuer',jsonb_build_object('company_id',$1::uuid,'environment','test')))`, [company])
  }
  // Avgränsade portar för leverans och inläst E66 i underlagsfixturen.
  await db.exec(`select set_config('request.jwt.claims','{"role":"service_role"}',false);
    create or replace function gridex_received_sources.billing_supply_basis_v1(p_company_id uuid,p_period_id uuid,p_start timestamptz,p_end timestamptz)
    returns jsonb language sql as $$ select jsonb_build_object('qualified',true,'periodId',id,'customerId',customer_id,'meteringPointId',metering_point_id)
      from public.customer_supply_periods where company_id=p_company_id and id=p_period_id $$;
    alter function gridex_billing_source.bases_v1(uuid,uuid[],boolean,boolean) rename to fixture_bases;
    create function gridex_billing_source.bases_v1(p_company uuid,p_values uuid[],p_precision boolean,p_capture boolean)
    returns jsonb language sql as $$ select jsonb_agg(jsonb_build_object('b',(v->'b')||jsonb_build_object(
      'sourcePayloadHash',encode(sha256(convert_to(e.raw_payload,'UTF8')),'hex'),'contractHash',c.contract_hash,'observationOrdinal',0)) order by pos)
      from jsonb_array_elements(gridex_billing_source.fixture_bases(p_company,p_values,p_precision,p_capture)) with ordinality t(v,pos)
      join public.ediel_messages e on (e.company_id,e.id)=(p_company,(v#>>'{b,sourceMessageId}')::uuid)
      join gridex_utilts_binding.contracts c on (c.company_id,c.source_message_id)=(e.company_id,e.id) $$;`)
}, 90000)
afterAll(async () => { vi.useRealTimers(); await closeUnderlayDatabase() })

const version = (company: string) => company === A ? VERSION : uuid(200 + companies.indexOf(company))
async function supply(s: Site, n: number) {
  await seed('insert into public.customer_sites(id,company_id,customer_id) values($1,$2,$3)', [s.site, s.company, s.id])
  await seed('insert into public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id) values($1,$2,$3,$4,$4,$5)', [s.point, s.company, s.id, s.site, '735999' + String(n).padStart(12, '0')])
  await seed("insert into public.grid_owner_data_requests(id,company_id,customer_id,site_id,metering_point_id,request_scope) values($1,$2,$3,$4,$5,'billing_underlay')", [s.request, s.company, s.id, s.site, s.point])
  await seed("insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,status,start_date) values($1,$2,$3,$4,$5,'active','2026-01-01')", [s.supply, s.company, s.id, s.point, s.contract])
  await seed("insert into public.customer_contracts(id,company_id,customer_id,metering_point_id,status,starts_at,contract_price_snapshot_id,price_area_used) values($1,$2,$3,$4,'active','2026-01-01',$5,'SE3')", [s.contract, s.company, s.id, s.point, s.price])
  await seed(`insert into public.contract_price_snapshots(id,company_id,customer_id,contract_id,price_plan_version_id,snapshot_json,snapshot_hash,valid_from,source,pricing_model,base_price_components_snapshot,price_components_snapshot)
    values($1,$2,$3,$4,$5,'{"price_area":"SE3","vat_rate":"0.25"}',repeat('a',64),'2026-01-01','signature_prepare','fixed',
      '[{"label":"El","source_type":"fixed","weight_percent":100,"price_area":"SE3","fixed_price_sek_per_kwh":"1"}]','[]')`, [s.price, s.company, s.id, s.contract, version(s.company)])
  await deliver(whole(100), { who: s })
  const { value } = await one<{ value: string }>("select id value from public.normalized_metering_values where company_id=$1 and metering_point_id=$2", [s.company, s.point])
  const scope = { customer_id: s.id, metering_point_id: s.point, energy_direction: 'consumption', settlement_type: 'invoice' }
  const command = {
    underlay: {
      ...scope, site_id: s.site, customer_site_id: s.site, supply_period_id: s.supply, contract_id: s.contract, customer_contract_id: s.contract,
      pricing_snapshot_id: s.price, contract_price_snapshot_id: s.price, price_plan_version_id: version(s.company), pricing_snapshot: { price_area: 'SE3', vat_rate: '0.25' }, price_area: 'SE3',
      underlay_year: 2026, underlay_month: 11, billing_period_start: month.from, billing_period_end: month.until, status: 'validated', readiness_status: 'ready',
      total_kwh: 100, source_system: 'normalized_metering_values', payload: { energy_direction: 'consumption', settlement_type: 'invoice' }
    },
    items: [{
      ...scope, source_normalized_metering_value_id: value, period_start: month.from, period_end: month.until, quantity: 100, quantity_kwh: 100, unit: 'kWh', product_code: PRODUCT,
      register_code: null, status: 'ready_for_pricing', warnings: [], metadata: {}
    }]
  }
  const [id] = await service<string[]>('select public.gridex_store_billing_underlay_batch($1,$2,$3) r', [s.company, JSON.stringify([command]), ACTOR])
  const sourceReference = await asJson<string>('select gridex_invoice_groups.public_source_reference($1,$2) r', [s.company, id])
  return {
    id, sourceReference, snapshot: {
      underlayId: id, siteId: s.site, meteringPointId: s.point, contractId: s.contract, periodStart: '2026-11-01', periodEnd: '2026-12-01',
      calculation: { total_kwh: '100', total_sek_inc_vat: '125.00', price_area: 'SE3', contract_price_snapshot_id: s.price, contract_price_snapshot_hash: 'a'.repeat(64) }
    }
  }
}

// Provets startläge är en redan utfärdad, godkänd gruppfaktura med två riktiga låsta månadsunderlag.
async function issued(company: string, n: number) {
  const first = { ...customer(n), company }, second = { ...customer(n + 10), company, id: first.id }
  const invoice = uuid(n + 30), number = 'TEST' + n
  await seed('insert into public.customers(id,company_id,customer_number) values($1,$2,$3)', [first.id, company, first.id])
  const sources = [await supply(first, n), await supply(second, n + 10)].sort((a, b) => a.id.localeCompare(b.id))
  const snapshot = JSON.stringify({ sources: sources.map(s => s.snapshot) })
  const body = JSON.stringify({
    format: 'gridex_customer_group_invoice_v1', invoiceNumber: number, invoiceReference: 'ref-' + number, issuedDate: '2026-12-02', dueDate: '2027-01-04', currency: 'SEK',
    quantityKwh: '200', amountExVat: '200.00', vatAmount: '50.00', amountIncVat: '250.00',
    sites: sources.map(s => ({
      facilityReference: s.snapshot.siteId, sourceReference: s.sourceReference, periodStart: s.snapshot.periodStart, periodEnd: s.snapshot.periodEnd, priceArea: 'SE3', quantityKwh: '100',
      amountExVat: '100.00', vatAmount: '25.00', amountIncVat: '125.00', pricing: [{ description: 'El', quantity: '100', unit: 'kWh', unitPriceExVat: '1', vatRate: '0.25', exVat: '100.00', vat: '25.00', total: '125.00' }]
    }))
  })
  const hash = await asJson<string>("select gridex_invoice_groups.review_hash($1,$2,'2026-11','file_export','test',$3,'{}') r", [company, invoice, snapshot])
  await seed(`insert into public.customer_invoices(id,company_id,customer_id,source_system,status,currency,issued_at,invoice_number,invoice_reference,calculation_snapshot,calculation_snapshot_sha256,amount_ex_vat,vat_amount,amount_inc_vat)
    values($1,$2,$3,'invoice_group_v1','issued','SEK','2026-12-02T08:00:00Z',$4,'ref-'||$4,$5::jsonb,encode(sha256(convert_to($5::jsonb::text,'UTF8')),'hex'),200.00,50.00,250.00)`, [invoice, company, first.id, number, snapshot])
  await seed("insert into gridex_invoice_groups.drafts(company_id,customer_id,billing_month,provider,environment,invoice_id,intent) values($1,$2,'2026-11','file_export','test',$3,'{}')", [company, first.id, invoice])
  for (const s of sources) await seed('insert into gridex_invoice_groups.sources(company_id,billing_underlay_id,invoice_id,snapshot) values($1,$2,$3,$4)', [company, s.id, invoice, JSON.stringify(s.snapshot)])
  await seed('insert into gridex_invoice_groups.approvals(company_id,invoice_id,review_hash,approved_by) values($1,$2,$3,$4)', [company, invoice, hash, ACTOR])
  await seed(`insert into gridex_invoice_groups.issue_outcomes(company_id,invoice_id,review_hash,outcome,number,series_key,actor_user_id,effective_at,due_date,result)
    values($1,$2,$3,'issued',$4,'internal_test',$5,'2026-12-02T08:00:00Z','2027-01-04','{}')`, [company, invoice, hash, number, ACTOR])
  await seed("insert into gridex_invoice_groups.customer_documents(company_id,invoice_id,customer_id,body,body_sha256) values($1,$2,$3,convert_to($4,'UTF8'),encode(sha256(convert_to($4,'UTF8')),'hex'))", [company, invoice, first.id, body])
  return { invoice, number, sources, first, second, hash }
}

async function correction(company: string, n: number, day: string) {
  vi.setSystemTime(new Date('2026-12-02T08:00Z'))
  const { invoice, number, sources, first, second, hash } = await issued(company, n)
  const january = day === '2027-01-01'
  vi.setSystemTime(new Date(january ? '2026-12-31T23:00:01Z' : '2026-12-31T22:59:59Z'))
  await receive(whole(january ? 80 : 120), { who: first })
  await receive(whole(90), { who: second })
  expect(await rows('select underlay_id from gridex_billing_source.correction_journal where company_id=$1 and underlay_id=any($2)', [company, sources.map(s => s.id)])).toHaveLength(2)
  const markers = () => service('select public.gridex_corrected_billing_underlays_v1($1,$2) r', [company, sources.map(s => s.id)])
  const blocked = Object.fromEntries(sources.map(s => [s.id, 'billing_source_correction_required']))
  expect(await markers()).toEqual(blocked)
  const originalHash = await asJson<string>("select body_sha256 r from gridex_invoice_groups.customer_documents where company_id=$1 and invoice_id=$2", [company, invoice])
  const { intentId } = await service<{ intentId: string }>(`select public.gridex_request_group_full_credit_review_v1($1,$2,$3,$4,
    $5,'Rättade mätvärden') r`, [company, invoice, ACTOR, hash, originalHash])
  const review = (actor: string) => service<{ intentSha256: string }>('select public.gridex_read_group_full_credit_finance_review_v1($1,$2,$3) r', [company, intentId, actor])
  await expect(review(ACTOR)).rejects.toThrow('invoice_group_full_credit_finance_forbidden')
  const { intentSha256: digest } = await review(finance)
  const { decisionId } = await service<{ decisionId: string }>("select public.gridex_record_group_full_credit_finance_decision_v1($1,$2,$3,$4,'approved') r", [company, intentId, finance, digest])
  const issueCredit = () => service<{ creditId: string }>('select public.gridex_issue_group_full_credit_test_v1($1,$2,$3,$4,$5) r', [company, intentId, decisionId, digest, ACTOR])
  await expect(service('select public.gridex_issue_group_full_credit_test_v1($1,$2,$3,$4,$5) r', [company, intentId, uuid(888), digest, ACTOR])).rejects.toThrow('invoice_group_full_credit_finance_approval_required')
  const { creditId } = await issueCredit()
  // Ersättningssteget finns bara som privata provfunktioner. Vi kör dem lokalt som databasägare.
  const other = companies.find(c => c !== company)
  await expect(asJson('select gridex_invoice_groups.prepare_test_corrected_basis_v1($1,$2,$3,$4,null) r', [other, ACTOR, creditId, sources[0].id])).rejects.toThrow('corrected_basis_test_credit_unavailable')
  expect((await issueCredit()).creditId).toBe(creditId)
  for (const s of sources) {
    const prepare = (digest: string | null) => asJson<{ basisSha256: string, replayed: boolean }>('select gridex_invoice_groups.prepare_test_corrected_basis_v1($1,$2,$3,$4,$5) r', [company, ACTOR, creditId, s.id, digest])
    const preview = await prepare(null)
    await expect(prepare('0'.repeat(64))).rejects.toThrow('corrected_basis_test_sources_changed')
    expect((await prepare(preview.basisSha256)).replayed).toBe(false)
    expect((await prepare(preview.basisSha256)).replayed).toBe(true)
  }
  const { calculation, calculationSha256 } = await asJson<{ calculation: { basisSha256: string }, calculationSha256: string }>('select gridex_invoice_groups.preview_test_replacement_calculation_v1($1,$2,$3) r', [company, ACTOR, creditId])
  const issue = (digest = calculationSha256) => asJson<{ replacementId: string }>('select gridex_invoice_groups.issue_test_replacement_group_v1($1,$2,$3,$4,$5,$6) r', [company, ACTOR, creditId, decisionId, calculation.basisSha256, digest])
  await expect(issue('0'.repeat(64))).rejects.toThrow('replacement_group_test_calculation_changed')
  const { replacementId } = await issue()
  await expect(issue('0'.repeat(64))).rejects.toThrow('replacement_group_test_issue_conflict')
  expect((await issue()).replacementId).toBe(replacementId)
  expect(await markers()).toEqual(blocked)
  await expect(db.query('select gridex_billing_source.assert_invoice_sources_uncorrected_v1($1,$2)', [company, sources.map(s => s.id)])).rejects.toThrow('billing_source_correction_required')
  const documents = await rows(`select convert_from(c.body,'UTF8')::jsonb credit,convert_from(r.body,'UTF8')::jsonb replacement
    from gridex_invoice_groups.full_credit_test_issues c join gridex_invoice_groups.test_replacement_issues r using(company_id,original_invoice_id)
    where c.company_id=$1 and c.original_invoice_id=$2`, [company, invoice])
  const totals = january ? { totalKwh: '170', amountExVat: '170.00', vatAmount: '42.50', amountIncVat: '212.50' } : { totalKwh: '210', amountExVat: '210.00', vatAmount: '52.50', amountIncVat: '262.50' }
  expect(documents).toMatchObject([{
    credit: { issuedDate: day, creditId, original: { invoiceId: invoice, invoiceNumber: number }, amountExVat: '-200.00', vatAmount: '-50.00', amountIncVat: '-250.00' },
    replacement: {
      issuedDate: day, creditId, replacementId, originalInvoiceId: invoice, amounts: {
        ...totals, members: expect.arrayContaining([first, second].map(s => expect.objectContaining({
          periodStart: '2026-11-01', periodEnd: '2026-12-01', siteId: s.site, customerId: s.id, sourceKind: 'corrected', quantityKwh: s === second ? '90' : january ? '80' : '120',
          vatAmount: s === second ? '22.50' : january ? '20.00' : '30.00'
        })))
      }
    }
  }])
  // Summera endast frysta handlingar, i ören per svensk utfärdandemånad.
  const periods = await rows(`with documents as (
      select convert_from(body,'UTF8')::jsonb doc from gridex_invoice_groups.customer_documents where company_id=$1 and invoice_id=$2
      union all select convert_from(body,'UTF8')::jsonb from gridex_invoice_groups.full_credit_test_issues where company_id=$1 and original_invoice_id=$2
      union all select convert_from(body,'UTF8')::jsonb from gridex_invoice_groups.test_replacement_issues where company_id=$1 and original_invoice_id=$2
    ), amounts as (select left(doc->>'issuedDate',7) period,coalesce(doc->'amounts',doc) value from documents)
    select period,count(*)::int copies,(sum((value->>'amountExVat')::numeric)*100)::int net,
      (sum((value->>'vatAmount')::numeric)*100)::int vat,(sum((value->>'amountIncVat')::numeric)*100)::int gross
    from amounts group by period order by period`, [company, invoice])
  expect(periods).toEqual(january ? [
    { period: '2026-12', copies: 1, net: 20000, vat: 5000, gross: 25000 },
    { period: '2027-01', copies: 2, net: -3000, vat: -750, gross: -3750 }
  ] : [{ period: '2026-12', copies: 3, net: 21000, vat: 5250, gross: 26250 }])
}

for (const [i, company] of companies.entries()) {
  it.each(['2026-12-31', '2027-01-01'])(['Egen handel', 'Uppdragsbolag 1', 'Uppdragsbolag 2'][i] + ' rättar två mätpunkter %s, krediterar och räknar moms endast en gång', async day => {
    try { await correction(company, 1000 + i * 200 + (day === '2027-01-01' ? 100 : 0), day) } finally { vi.useRealTimers() }
  }, 30000)
}
