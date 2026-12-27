// r4456: SK.09, 25.28 (ingen fakturaavgift på elavtal, 12 kap. 28 § elmarknadslagen)
import { beforeEach, describe, expect, it } from 'vitest'
import { agreement, db, id, setupSelfBillingDocuments, statement, value, vat } from './helpers/selfBillingDocuments'
import { approveInvoice, balance, groupDraft, invoiceDraft, invoiceId, itemId, ledger, offset, openInvoiceGates, ownInvoiceSeries, plan, refused, underlayId } from './helpers/productionInvoice'

const OFFSET = ['20270120657001_production_invoice_offset', '20270120658001_production_offset_settlement', '20270120658101_production_offset_after_partner_credit']
setupSelfBillingDocuments(['20270120655501_consumer_contract_without_invoice_fee', '20270120655801_no_invoice_fee_for_any_customer', ...OFFSET, '20270120667001_locked_invoice_fee_stops_issue', '20270120670201_monthly_fee_for_any_invoice', '20270120676101_fee_billed_on_invoice', '20270120674001_invoice_group_prices_locked_together', '20270120676301_void_any_unsent_invoice_draft'], ['billing_underlay.export', 'billing_underlay.write'])

const group = (n = 1) => id(n * 1000 + 900)
const member = (k: 901 | 902, n = 1) => id(n * 1000 + k)
type Line = { type?: string; name?: string; amount?: number; metadata?: object }
const FEE: Line = { type: 'invoice_fee', name: 'Fakturaavgift' }
const outside = async (sql: string, params: unknown[] = []) => {
  await db.exec('set session_replication_role=replica')
  await db.query(sql, params)
  await db.exec('set session_replication_role=origin')
}
const line = (run: string, l: Line = FEE, n = 1) => outside(`insert into public.pricing_preview_lines(company_id,pricing_run_id,line_type,description,amount_ex_vat,metadata) values ($1,$2,$3,$4,$5,$6)`,
  [id(n), run, l.type ?? 'custom', l.name ?? 'Tillägg', l.amount ?? 29, JSON.stringify(l.metadata ?? {})])
const lockRuns = async (n = 1) => {
  for (const k of [901, 902] as const) await outside(`insert into public.pricing_runs(id,company_id,billing_underlay_id,status,locked_at) values ($1,$2,$1,'locked',now())`, [member(k, n), id(n)])
}
const hash = async (n = 1) => (await value<{ reviewHash: string }>('select public.gridex_read_consolidated_invoice_review_v1($1,$2)', [id(n), group(n)])).reviewHash
const approve = (h: string, n = 1) => value<{ existing: boolean }>('select public.gridex_approve_consolidated_invoice_draft_v1($1,$2,$3,$4)', [id(n), group(n), id(n + 10), h])
const finish = (h: string, outcome = 'issued', reason: string | null = null, n = 1) =>
  value<{ invoiceNumber: string }>('select public.gridex_finish_consolidated_invoice_v1($1,$2,$3,$4,$5,$6)', [id(n), group(n), id(n + 10), h, outcome, reason])
const voidDraft = (h: string, o: { company?: number; actor?: number; reason?: string } = {}) =>
  value<{ releasedPricingRuns: number; existing: boolean }>('select public.gridex_void_invoice_fee_group_draft_v1($1,$2,$3,$4,$5)', [id(o.company ?? 1), group(), id(o.actor ?? 11), h, o.reason ?? 'Avgiften får inte tas ut'])
const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0]
const invoice = (invoiceKey = group()) => one<{ status: string; number: string | null; pay: number | null }>('select status,invoice_number number,amount_to_pay::float pay from public.customer_invoices where id=$1', [invoiceKey])
const runStatus = (k: 901 | 902) => one<{ status: string }>('select status from public.pricing_runs where id=$1', [member(k)]).then(r => r.status)
const hold = (k: 901 | 902) => value<string | null>('select gridex_billing_source.underlay_finance_hold_v1($1,$2)', [id(1), member(k)])
const feeGroup = async (l: Line = FEE) => { await groupDraft(); await ownInvoiceSeries(); await lockRuns(); await line(member(901), l) }

beforeEach(async () => { await openInvoiceGates() })

describe('samlingsfakturan', () => {
  it('kan inte attesteras med en låst fakturaavgift, men kan avbrytas', async () => {
    await feeGroup()
    const h = await hash()
    expect(await refused(() => approve(h))).toBe('invoice_fee_locked')
    await finish(h, 'cancelled', 'Fel kund')
  })
  it('kan inte utfärdas när attesten är äldre än spärren', async () => {
    await groupDraft(); await ownInvoiceSeries(); await lockRuns()
    const h = await hash()
    await approve(h); await line(member(902))
    expect(await refused(() => finish(h))).toBe('invoice_fee_locked')
    expect(await invoice()).toMatchObject({ status: 'draft', number: null })
    expect(await value<number>(`select next_number::int from public.company_number_sequences where company_id=$1 and sequence_key='invoice'`, [id(1)])).toBe(1)
  })
  it.each<[string, Line]>([
    ['månadsavgift', { type: 'monthly_fee', name: 'Månadsavgift' }],
    ['månadsavgift där fakturan ingår', { type: 'monthly_fee', name: 'Månadsavgift, pappersfaktura ingår' }],
    ['påminnelseavgift', { type: 'reminder_fee', name: 'Påminnelseavgift' }],
    ['en krediterad avgift', { ...FEE, amount: -29 }],
    ['ett tillägg för alla leveranssätt', { name: 'Servicetillägg', metadata: { conditions: { invoice_delivery_methods: ['email', 'paper'] } } }],
  ])('utfärdas med %s', async (_name, l) => {
    await feeGroup(l)
    const h = await hash()
    await approve(h)
    expect((await finish(h)).invoiceNumber).toBe('F1-0001')
  })
  it('utfärdas när raden gäller produktion eller ett annat bolag', async () => {
    await feeGroup()
    await outside(`update public.billing_underlays set energy_direction='production' where id=$1`, [member(901)])
    await groupDraft(2); await lockRuns(2)
    await line(member(901, 2), FEE, 2)
    const h = await hash()
    await approve(h); await finish(h)
    expect(await refused(async () => approve(await hash(2), 2))).toBe('invoice_fee_locked')
    // Bolag 2:s rad räknas inte när bolag 1 frågar, inte ens med bolag 2:s beräkning.
    expect(await value<string[]>('select gridex_billing_source.runs_with_locked_invoice_fee_v1($1,$2)', [id(1), [member(901, 2)]])).toEqual([])
  })
  it('stoppas av ett tillägg som enligt avtalet eller mallen bara gäller faktura på papper', async () => {
    const addition: Line = { name: 'Servicetillägg', metadata: { component_reference: 'service_paper' } }
    const contract = id(1777), version = id(1778), paper = { invoice_delivery_methods: ['paper'] }
    await feeGroup(addition)
    const found = () => value<string[]>('select gridex_billing_source.runs_with_locked_invoice_fee_v1($1,$2)', [id(1), [member(901), member(902)]])
    expect(await found()).toEqual([])
    await outside(`insert into public.customer_contracts(id,company_id,customer_id,contract_name,contract_type,price_snapshot,price_plan_version_id) values ($1,$2,$3,'El','variable_monthly',$4,$5)`,
      [contract, id(1), id(21), JSON.stringify({ commercial_components: [{ component_reference: 'service_paper', conditions: paper }] }), version])
    await outside('update public.billing_underlays set customer_contract_id=$2 where id=$1', [member(901), contract])
    expect(await found()).toEqual([member(901)])
    await outside(`update public.customer_contracts set price_snapshot='{}' where id=$1`, [contract])
    expect(await found()).toEqual([])
    await outside(`insert into public.price_components(company_id,price_plan_version_id,component_type,name,calculation_type,amount,component_reference,component_code,conditions)
      values ($1,$2,'custom','Service','fixed',29,'service_paper','service_paper',$3)`, [id(2), version, JSON.stringify(paper)])
    expect(await found()).toEqual([])
    await outside(`update public.price_components set company_id=$1 where component_reference='service_paper'`, [id(1)])
    expect(await found()).toEqual([member(901)])
  })
})

describe('makulera utkastet', () => {
  it('släpper underlagen och priset och sparar utkastet som makulerat; ett dubbelklick gör inget mer', async () => {
    await feeGroup()
    const h = await hash()
    expect(await hold(901)).toBe('invoiced')
    expect(await voidDraft(h)).toMatchObject({ existing: false, releasedPricingRuns: 1 })
    expect(await voidDraft(h)).toMatchObject({ existing: true, releasedPricingRuns: 1 })
    expect(await invoice()).toMatchObject({ status: 'void', number: null })
    expect([await runStatus(901), await runStatus(902)]).toEqual(['superseded', 'locked'])
    expect([await hold(901), await hold(902)]).toEqual([null, 'locked'])
    expect(await one('select reason,review_hash,billing_underlay_ids members,released_pricing_run_ids released from gridex_invoice_groups.voided_drafts'))
      .toEqual({ reason: 'Avgiften får inte tas ut', review_hash: h, members: [member(901), member(902)], released: [member(901)] })
    expect(await value<number>(`select count(*)::int from public.audit_logs where action='invoice_group.fee_draft_voided' and company_id=$1`, [id(1)])).toBe(1)
  })
  it('ger plats för ett nytt utkast utan avgiften, som attesteras och utfärdas', async () => {
    await feeGroup()
    await voidDraft(await hash())
    const next = id(1950), run = id(1951)
    await outside(`insert into public.pricing_runs(id,company_id,billing_underlay_id,status,locked_at) values ($1,$2,$3,'locked',now())`, [run, id(1), member(901)])
    await line(run, { type: 'monthly_fee', name: 'Månadsavgift' })
    // Utan session_replication_role: databasens nycklar och spärrar prövar det nya utkastet för samma kund, månad och underlag.
    await db.query(`insert into public.customer_invoices(id,company_id,customer_id,status,total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,currency,source_system,invoice_reference,calculation_snapshot,calculation_snapshot_sha256)
      select $1,company_id,customer_id,'draft',total_kwh,amount_ex_vat,vat_amount,amount_inc_vat,currency,source_system,$1::uuid::text,calculation_snapshot,calculation_snapshot_sha256 from public.customer_invoices where id=$2`, [next, group()])
    await db.query(`insert into gridex_invoice_groups.drafts select company_id,customer_id,billing_month,provider,environment,$1,'[]' from gridex_invoice_groups.voided_drafts`, [next])
    await outside(`insert into gridex_invoice_groups.sources select $1,x->>'underlayId',$2,x from (select jsonb_build_object('underlayId',u.id,'siteId',s.id,'periodStart','2026-01-01','periodEnd','2026-01-28','pricingRunId',case when u.id=$3 then $4 else u.id end,
      'calculation',jsonb_build_object('price_area','SE3','total_kwh',50,'subtotal_sek_ex_vat',400,'vat_sek',100,'total_sek_inc_vat',500,'pricing_lines',jsonb_build_array(jsonb_build_object('componentLabel','El','quantity',50,'calculationUnit','kWh','valueAmount',1,'amountSekExVat',400,'vatAmount',100,'amountIncVat',500)))) x
      from public.billing_underlays u join public.customer_sites s on s.id=(u.id::text)::uuid or s.facility_reference='Anläggning '||right(u.id::text,3) where u.id in ($3,$5)) y`.replace("x->>'underlayId',$2", "(x->>'underlayId')::uuid,$2"), [id(1), next, member(901), run, member(902)])
    const h = (await value<{ reviewHash: string }>('select public.gridex_read_consolidated_invoice_review_v1($1,$2)', [id(1), next])).reviewHash
    await value('select public.gridex_approve_consolidated_invoice_draft_v1($1,$2,$3,$4)', [id(1), next, id(11), h])
    await value(`select public.gridex_finish_consolidated_invoice_v1($1,$2,$3,$4,'issued',null)`, [id(1), next, id(11), h])
    expect(await invoice(next)).toMatchObject({ status: 'issued', number: 'F1-0001' })
    expect(await invoice()).toMatchObject({ status: 'void', number: null })
  })
  it('släpper avdraget för produktion en gång, och samma pengar räknas in i nästa utkast', async () => {
    for (const approved of [false, true]) {
      await db.exec('savepoint s')
      await vat(1); await agreement(1); await statement(); await groupDraft(); await lockRuns(); await plan()
      expect((await invoice()).pay).toBe(940)
      const h = await hash()
      if (approved) await approve(h)
      await line(member(901))
      await voidDraft(h); await voidDraft(h)
      expect(await balance()).toBe(approved ? 6000 : 0)
      expect((await ledger()).filter(row => row[0] === 'reversed')).toEqual(approved ? [['reversed', 6000]] : [])
      await invoiceDraft({ amount: 900 })
      expect(await plan()).toMatchObject([{ invoiceId: invoiceId(1), status: 'planned' }])
      expect(await offset()).toMatchObject({ applied_ore: 6000, amount_to_pay_ore: 84000 })
      await db.exec('rollback to savepoint s')
    }
  })
  it('släpper alla priser i ett utkast utan avgift, och nekas för en utfärdad faktura, fel bolag, fel behörighet, ändrat underlag och låst månad', async () => {
    await groupDraft(); await ownInvoiceSeries(); await lockRuns()
    const h = await hash()
    await db.exec('savepoint s')
    expect(await voidDraft(h)).toMatchObject({ existing: false, releasedPricingRuns: 2 })
    expect(await value<number>(`select count(*)::int from public.pricing_runs where status='locked' and company_id=$1`, [id(1)])).toBe(0)
    await db.exec('rollback to savepoint s; savepoint s')
    await approve(h); await finish(h, 'issued', null); await line(member(901))
    expect(await refused(() => voidDraft(h))).toBe('invoice_group_not_reviewable')
    await db.exec('rollback to savepoint s; savepoint s')
    await finish(h, 'cancelled', 'Fel kund')
    expect(await voidDraft(h)).toMatchObject({ existing: false, releasedPricingRuns: 2 })
    await db.exec('rollback to savepoint s')
    await line(member(901))
    expect(await refused(() => voidDraft(h, { company: 2, actor: 12 }))).toBe('invoice_group_review_missing')
    expect(await refused(() => voidDraft(h, { actor: 12 }))).toBe('invoice_group_void_forbidden')
    expect(await refused(() => voidDraft('0'.repeat(64)))).toBe('invoice_group_review_changed')
    expect(await refused(() => voidDraft(h, { reason: ' x ' }))).toBe('invoice_group_void_input_invalid')
    await outside(`insert into public.billing_period_locks(company_id,billing_year,billing_month,status) values ($1,2026,1,'locked')`, [id(1)])
    expect(await refused(() => voidDraft(h))).toBe('invoice_group_issue_period_locked')
    expect(await invoice()).toMatchObject({ status: 'draft' })
  })
  it('gör att ett samtidigt utfärdande inte hittar något att utfärda', async () => {
    await groupDraft(); await ownInvoiceSeries(); await lockRuns()
    const h = await hash()
    await approve(h); await line(member(901)); await voidDraft(h)
    expect(await refused(() => finish(h))).toBe('invoice_group_review_missing')
    expect(await refused(() => approve(h))).toBe('invoice_group_review_missing')
  })
  it('är stängd för alla utom tjänsten', async () => {
    for (const role of ['anon', 'authenticated', 'service_role']) {
      expect(await value<boolean>(`select has_function_privilege($1,'public.gridex_void_invoice_fee_group_draft_v1(uuid,uuid,uuid,text,text)','execute')`, [role])).toBe(role === 'service_role')
      expect(await value<boolean>(`select has_table_privilege($1,'gridex_invoice_groups.voided_drafts','select')`, [role])).toBe(false)
      expect(await value<boolean>(`select has_function_privilege($1,'gridex_billing_source.refuse_locked_invoice_fee_v1(uuid,uuid[])','execute')`, [role])).toBe(false)
    }
  })
})

describe('den enskilda fakturan', () => {
  const pricing = id(1301)
  it('kan inte attesteras med en låst fakturaavgift', async () => {
    await invoiceDraft(); await line(pricing)
    expect(await refused(() => approveInvoice())).toBe('invoice_fee_locked')
  })
  it('regleras inte som 0 kr när attesten är äldre än spärren', async () => {
    await vat(1); await agreement(1); await statement(); await invoiceDraft({ amount: 50 }); await ownInvoiceSeries(); await plan()
    await approveInvoice(); await line(pricing)
    expect(await refused(() => value('select public.ediel_settle_zero_invoice_v1($1,$2,$3)', [id(1), itemId(1), id(11)]))).toBe('invoice_fee_locked')
  })
  it('får inget nummer för Nordfin när attesten är äldre än spärren', async () => {
    await invoiceDraft({ provider: 'nordfin' }); await ownInvoiceSeries(); await approveInvoice()
    const number = () => value<{ issued: unknown[] }>('select public.gridex_issue_nordfin_invoice_numbers_v1($1,$2,$3,$4)', [id(1), 'production', [itemId(1)], id(11)])
    await line(pricing)
    expect(await refused(number)).toBe('invoice_fee_locked')
    await outside('delete from public.pricing_preview_lines where pricing_run_id=$1', [pricing])
    expect((await number()).issued).toHaveLength(1)
  })
  it('läggs inte i en blandad fil när attesten är äldre än spärren', async () => {
    await invoiceDraft({ provider: 'file_export' }); await approveInvoice()
    await outside(`update public.companies set invoice_export_enabled=true where id=$1`, [id(1)])
    await line(pricing); await groupDraft()
    const approval = (await one<{ a: Record<string, string> }>(`select metadata->'approval' a from public.invoice_export_items where id=$1`, [itemId(1)])).a
    // Bara den enskilda raden når spärren; gruppraden ligger efter den i samma urval.
    const selection = [{ kind: 'individual', itemId: itemId(1), reviewHash: approval.review_hash, approvedAt: approval.approved_at, approvedBy: approval.approved_by }, { kind: 'group', invoiceId: group(), reviewHash: 'a'.repeat(64) }]
    expect(itemId(1) < group()).toBe(true)
    expect(await refused(() => value('select public.gridex_prepare_mixed_invoice_month_file_v1($1,$2,$3,$4,$5,$6)', [id(1), '2026-01', 'production', id(11), id(1888), JSON.stringify(selection)]))).toBe('invoice_fee_locked')
  })
  it('har spärren även i filen, Capway, fakturatestet, prisperioderna och exporten till fakturapartnern', async () => {
    const guarded = await db.query<{ name: string }>(`select proname name from pg_proc where prosrc like '%locked_invoice_fee_v1(%' order by 1`)
    expect(guarded.rows.map(row => row.name)).toEqual(expect.arrayContaining(['approve_test_price_series_invoice_v1', 'create_file', 'finish_test_price_series_invoice_v1',
      'gridex_approve_invoice_test_item_v1', 'gridex_queue_billing_export_run', 'gridex_reserve_capway_dispatch_entry_v1']))
  })
  it('stoppar bara den egna raden i en export till fakturapartnern', async () => {
    const run = id(1990)
    for (const k of [0, 1]) await outside(`insert into public.billing_underlays(id,company_id,customer_id,underlay_year,underlay_month,status,readiness_status) values ($1,$2,$3,2026,1,'validated','ready')`, [underlayId(1, k), id(1), id(21)])
    await outside(`insert into public.pricing_runs(id,company_id,billing_underlay_id,status,locked_at) values ($1,$2,$3,'locked',now())`, [pricing, id(1), underlayId(1)])
    await line(pricing)
    await outside(`insert into public.billing_export_runs(id,company_id,period_month,target_system) values ($1,$2,'2026-01','capway')`, [run, id(1)])
    for (const k of [0, 1]) await outside(`insert into public.billing_export_run_items(id,company_id,billing_export_run_id,billing_underlay_id,customer_id,status,export_status) values ($1,$2,$3,$4,$5,'ready','ready')`, [id(1991 + k), id(1), run, underlayId(1, k), id(21)])
    await db.exec(`alter view public.billing_export_readiness_v rename to real_readiness_v;
      create view public.billing_export_readiness_v as select company_id,id billing_underlay_id,true is_exportable from public.billing_underlays`)
    await value('select public.gridex_queue_billing_export_run($1,$2,$3)', [id(1), run, id(11)])
    expect((await db.query(`select status,export_status state,blocker_reasons->0->>'code' code from public.billing_export_run_items where billing_export_run_id=$1 order by id`, [run])).rows)
      .toEqual([{ status: 'blocked', state: 'blocked', code: 'invoice_fee_locked' }, { status: 'ready', state: 'queued', code: null }])
  })
})
