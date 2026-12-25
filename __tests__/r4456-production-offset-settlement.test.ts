// r4456: PB.07, PF.01, PF.09, PF.15, PF.17, NY.65
import { beforeEach, describe, expect, it } from 'vitest'
import { agreement, db, id, issue, read, save, setupSelfBillingDocuments, statement, value, vat } from './helpers/selfBillingDocuments'
import { approveInvoice, balance, invoiceDraft, invoiceId, itemId, ledger, lockToken, offset, openInvoiceGates, plan, refused } from './helpers/productionInvoice'

setupSelfBillingDocuments(['20270120657001_production_invoice_offset', '20270120658001_production_offset_settlement'], ['billing_underlay.export'])
const type = (t: string, n = 1) => db.query('update public.customers set customer_type=$2 where id=$1', [id(n + 20), t])
const invoice = async (n = 1, k = 0) => (await db.query<{ ex: number; vat: number; inc: number; pay: number | null; status: string }>(
  'select amount_ex_vat::float ex,vat_amount::float vat,amount_inc_vat::float inc,amount_to_pay::float pay,status from public.customer_invoices where id=$1', [invoiceId(n, k)])).rows[0]
const kwh = async (quantity: number, n = 1) => {
  await db.exec('set session_replication_role=replica')
  await db.query(`update public.normalized_metering_values set quantity_kwh=$2,updated_at=clock_timestamp() where company_id=$1`, [id(n), quantity])
  await db.exec('set session_replication_role=origin')
}
const fee = async (sek: string, percent: string | null, n = 1) => {
  await db.query(`insert into gridex_production_settings.term_versions(company_id,kind,valid_from,price_model,created_by,self_billing_terms) values ($1,'receipt_terms','2026-01-01',$2,$3,'Avtalad rutin')`,
    [id(n), JSON.stringify({ name: 'Fast', kind: 'fixed', adjustmentOrePerKwh: '0', fixedOrePerKwh: '50', monthlyFeeSekExVat: sek, monthlyFeePartialMonth: 'full', negativePrice: 'floor_zero' }), id(n + 10)])
  await db.query(`insert into gridex_production_settings.compensation_settings(company_id,fee_vat_percent,fee_vat_confirmed_by,fee_vat_confirmed_on,created_by) values ($1,$2,$3,$4,$5)`,
    [id(n), percent, percent && 'Eva Ekonom', percent && '2026-01-01', id(n + 10)])
}
const tasks = async (n = 1) => (await db.query<{ t: string }>(`select task_type t from public.customer_operation_tasks where company_id=$1 order by 1`, [id(n)])).rows.map(r => r.t)
const documents = (n = 1) => db.query<{ number: string; kind: string }>(`select number,kind from gridex_production_settings.self_billing_documents where company_id=$1 order by sequence_number`, [id(n)]).then(r => r.rows)
beforeEach(async () => { await openInvoiceGates(); for (const n of [1, 2, 3]) await type('private', n) })

describe('the deduction on the electricity invoice', () => {
  it('is 1000 - 60 = 940 with one document inside the invoice, and the electricity VAT is unchanged', async () => {
    await vat(1); await agreement(1); await statement(); await invoiceDraft()
    expect(await plan()).toEqual([{ customerId: id(21), invoiceId: invoiceId(1), status: 'planned' }])
    const planned = await offset()
    expect(planned).toMatchObject({ electricity_ore: 100000, production_ore: 6000, applied_ore: 6000, amount_to_pay_ore: 94000, carry_out_ore: 0, frozen_at: null, notices: [] })
    expect(planned.section.parts[0]).toMatchObject({ form: 'self_billing', documents: [{ kind: 'invoice', totalOre: '6000' }] })
    expect(planned.section.parts[0].documents[0].number).toBeUndefined()
    expect(await documents()).toEqual([]); expect(await ledger()).toEqual([])
    expect(await invoice()).toMatchObject({ ex: 800, vat: 200, inc: 1000, pay: 940 })
    expect((await approveInvoice()).approved_now).toBe(true)
    expect((await offset()).section.parts[0].documents[0]).toMatchObject({ number: 'P-001-1', heading: expect.stringContaining('självfakturering') })
    expect(await documents()).toEqual([{ number: 'P-001-1', kind: 'invoice' }])
    expect(await ledger()).toEqual([['credited', 6000], ['applied', -6000]])
    expect(await invoice()).toMatchObject({ ex: 800, vat: 200, inc: 1000, pay: 940 })
    // Omkörning: samma godkännande, inget bokas igen.
    expect((await approveInvoice()).approved_now).toBe(false)
    await plan()
    expect(await ledger()).toHaveLength(2)
  })
  it('adds the seller VAT for a customer liable for VAT', async () => {
    await vat(1, true); await agreement(1); await statement(); await invoiceDraft(); await plan()
    expect(await offset()).toMatchObject({ production_ore: 7500, amount_to_pay_ore: 92500 })
    expect((await offset()).section.parts[0]).toMatchObject({ amountOre: '6000', vatOre: '1500' })
  })
  it('puts the company fee and its VAT on the invoice', async () => {
    await fee('20', '25'); await vat(1); await agreement(1); await statement(); await invoiceDraft(); await plan()
    expect(await offset()).toMatchObject({ production_ore: 6000, fee_ore: 2500, applied_ore: 3500, amount_to_pay_ore: 96500 })
    await approveInvoice()
    expect(await ledger()).toEqual([['credited', 6000], ['fee', -2500], ['applied', -3500]])
  })
  it('adds the difference when the fee is larger', async () => {
    await fee('80', '25'); await vat(1); await agreement(1); await statement(); await invoiceDraft(); await plan()
    expect(await offset()).toMatchObject({ applied_ore: -4000, amount_to_pay_ore: 104000 })
    await approveInvoice()
    expect(await balance()).toBe(0)
  })
  it('stops at zero and uses the rest on the next invoice', async () => {
    await vat(1); await agreement(1); await statement(); await invoiceDraft({ amount: 40 }); await plan()
    expect(await offset()).toMatchObject({ applied_ore: 4000, amount_to_pay_ore: 0, carry_out_ore: 2000 })
    await approveInvoice()
    expect(await balance()).toBe(2000)
    await invoiceDraft({ k: 1, month: '2026-02' }); await plan(1, '2026-02')
    expect(await offset(1, 1)).toMatchObject({ production_ore: 0, carry_in_ore: 2000, amount_to_pay_ore: 98000 })
    await approveInvoice(1, 1)
    expect(await balance()).toBe(0)
  })
  it('keeps everything in the balance when the company pays out, and never counts a proposed payout', async () => {
    await db.query(`insert into gridex_production_settings.settlement_settings(company_id,valid_from,mode,minimum_payout_ore,payout_day,account_verification,created_by) values ($1,'2026-01-01','pay_out',0,25,'Kontroll',$2)`, [id(1), id(11)])
    await vat(1); await agreement(1); await statement(); await invoiceDraft(); await plan()
    expect(await offset()).toMatchObject({ applied_ore: 0, amount_to_pay_ore: 100000, carry_out_ore: 6000 })
    await approveInvoice()
    await db.query(`insert into gridex_production_settings.production_payouts(company_id,customer_id,amount_ore,reason,proposed_by) values ($1,$2,6000,'surplus',$3)`, [id(1), id(21), id(11)])
    await invoiceDraft({ k: 1, month: '2026-02' })
    expect(await plan(1, '2026-02')).toMatchObject([{ status: 'none' }])
  })
})

describe('without accepted terms', () => {
  it('gives an exempt private customer the deduction, without a document or a number, and a case for the company', async () => {
    await vat(1); const s = await statement(); await invoiceDraft(); await plan()
    expect((await offset()).section.parts[0]).toMatchObject({ form: 'deduction_only', documents: [], productionOre: '6000' })
    expect(await tasks()).toEqual(['production_self_billing_terms'])
    await approveInvoice()
    expect(await documents()).toEqual([])
    expect(await ledger()).toEqual([['credited', 6000], ['applied', -6000]])
    // Villkoren godkänns senare: dokumentet skapas, beloppet dras inte igen.
    await agreement(1); await issue(s)
    expect(await documents()).toHaveLength(1)
    await invoiceDraft({ k: 1, month: '2026-02' })
    expect(await plan(1, '2026-02')).toEqual([])
    expect(await balance()).toBe(0)
  })
  it.each([['business', false], ['private', true]])('waits for a %s customer, liable for VAT: %s', async (kind, taxable) => {
    await type(kind); await vat(1, taxable); await statement(); await invoiceDraft()
    expect(await plan()).toMatchObject([{ status: 'notice' }])
    expect(await offset()).toMatchObject({ production_ore: 0, amount_to_pay_ore: 100000, notices: [{ code: 'hold_agreement', periodMonth: '2026-01' }] })
    expect(await tasks()).toEqual(['production_self_billing_terms'])
    await approveInvoice()
    expect(await ledger()).toEqual([])
    // Ersättningen ligger kvar och kommer på nästa faktura när villkoren är klara.
    await agreement(1); await invoiceDraft({ k: 1, month: '2026-02' }); await plan(1, '2026-02')
    expect((await offset(1, 1)).production_ore).toBe(taxable ? 7500 : 6000)
  })
  it('never guesses a missing VAT status', async () => {
    await statement(); await invoiceDraft(); await plan()
    expect(await offset()).toMatchObject({ production_ore: 0, amount_to_pay_ore: 100000, notices: [{ code: 'vat_status_missing' }] })
    expect(await tasks()).toContain('production_vat_status')
  })
})

describe('changes', () => {
  it('stops the approval when the statement has changed after the plan', async () => {
    await vat(1); await agreement(1); await statement(); await invoiceDraft(); await plan()
    const before = (await offset()).sha256
    await kwh(2); await statement()
    expect(await refused(() => approveInvoice())).toBe('production_offset_changed')
    expect(await ledger()).toEqual([])
    await plan()
    expect((await offset()).production_ore).toBe(9600)
    expect(await refused(() => approveInvoice(1, 0, before))).toBe('production_offset_changed')
    expect(await refused(() => approveInvoice(1, 0, null))).toBe('production_offset_changed')
    await approveInvoice()
    expect(await balance()).toBe(0)
  })
  it('books only the difference when values are corrected afterwards', async () => {
    await vat(1); await agreement(1); await statement(); await invoiceDraft(); await plan(); await approveInvoice()
    await kwh(1); await statement()
    await invoiceDraft({ k: 1, month: '2026-02' }); await plan(1, '2026-02')
    const next = await offset(1, 1)
    expect(next).toMatchObject({ production_ore: -1200, amount_to_pay_ore: 101200 })
    expect(next.section.parts[0]).toMatchObject({ correction: true, documents: [{ kind: 'adjustment', originalNumber: 'P-001-1' }] })
    await approveInvoice(1, 1)
    expect(await documents()).toMatchObject([{ kind: 'invoice' }, { kind: 'adjustment' }])
    expect(await balance()).toBe(0)
  })
  it('gives the money back when the invoice is stopped, and never issues the document again', async () => {
    await vat(1); await agreement(1); await statement(); await invoiceDraft(); await plan(); await approveInvoice()
    await db.query(`update public.customer_invoices set status='void',updated_by=$2 where id=$1`, [invoiceId(1), id(11)])
    expect(await balance()).toBe(6000)
    expect((await offset()).reversed_at).not.toBeNull()
    await invoiceDraft({ k: 1 }); await plan()
    expect(await offset(1, 1)).toMatchObject({ production_ore: 0, carry_in_ore: 6000, amount_to_pay_ore: 94000 })
    await approveInvoice(1, 1)
    expect(await documents()).toHaveLength(1); expect(await balance()).toBe(0)
  })
  it('frees the plan when an unapproved draft is stopped', async () => {
    await vat(1); await agreement(1); await statement(); await invoiceDraft(); await plan()
    await db.query(`update public.customer_invoices set status='void' where id=$1`, [invoiceId(1)])
    expect(await offset()).toBeUndefined(); expect(await invoice()).toMatchObject({ status: 'void', pay: null })
    await invoiceDraft({ k: 1 })
    expect(await plan()).toMatchObject([{ invoiceId: invoiceId(1, 1), status: 'planned' }])
  })
  it('returns only what production paid when the electricity is credited', async () => {
    await vat(1); await agreement(1); await statement(); await invoiceDraft(); await plan(); await approveInvoice()
    const credit = async (key: string, sek: number) => {
      await db.exec('set session_replication_role=replica')
      await db.query(`insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
        values ($1,$2,'F-1',$3,'amount',$3,$4,'Fel pris','SEK',$5,$6,$7,$8)`, [id(1), invoiceId(1), key, 'e'.repeat(64), -sek * 0.8, -sek * 0.2, -sek, id(11)])
      await db.exec('set session_replication_role=origin')
    }
    // Utlösaren körs för sig, kreditfakturans egna spärrar har egna prov.
    await db.exec('alter table gridex_invoice_groups.single_credit_notes enable always trigger production_credited_invoice')
    await credit('KR-000001', 900)
    expect(await balance()).toBe(0)
    await credit('KR-000002', 80)
    expect(await balance()).toBe(4000)
    expect((await db.query<{ left: number }>('select remaining_amount_inc_vat::float "left" from public.gridex_invoice_credit_totals_v1($1,$2)', [id(1), [invoiceId(1)]])).rows).toEqual([{ left: 0 }])
    await credit('KR-000003', 20)
    expect(await balance()).toBe(6000)
  })
  it('takes nothing for a period the customer has objected to', async () => {
    await vat(1); await agreement(1); const s = await statement(); await issue(s)
    await db.query(`insert into gridex_production_settings.self_billing_responses(company_id,customer_id,document_id,response,received_on,evidence_reference,created_by)
      select company_id,customer_id,id,'objected',current_date,'Brev',$2 from gridex_production_settings.self_billing_documents where company_id=$1`, [id(1), id(11)])
    await invoiceDraft(); await plan()
    expect(await offset()).toMatchObject({ production_ore: 0, notices: [{ code: 'objected' }] })
  })
  it('stops the approval when the plan failed, instead of sending an invoice without the deduction', async () => {
    await vat(1); await agreement(1); await statement(); await invoiceDraft()
    await db.exec(`create or replace function gridex_production_settings.settlement_settings_v1(p_company_id uuid,p_day date) returns jsonb language plpgsql as $f$ begin raise exception 'trasig'; end $f$`)
    expect(await plan()).toMatchObject([{ status: 'failed', invoiceId: invoiceId(1) }])
    expect(await refused(() => approveInvoice())).toBe('production_offset_plan_failed')
    expect(await tasks()).toContain('production_offset_review')
  })
})

describe('which invoice', () => {
  it('is the largest draft, or the one for the consumption point of the plant', async () => {
    await vat(1); await agreement(1); await statement()
    const consumption = id(91)
    await db.exec('set session_replication_role=replica')
    await db.query(`insert into public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,product_direction) values ($1,$2,$3,$4,$4,'735999000000000091','consumption')`, [consumption, id(1), id(21), id(31)])
    await db.exec('set session_replication_role=origin')
    await invoiceDraft({ k: 0, amount: 500, point: consumption }); await invoiceDraft({ k: 1, amount: 1000 })
    await db.exec('savepoint s')
    expect(await plan()).toMatchObject([{ invoiceId: invoiceId(1, 1) }])
    await db.exec('rollback to savepoint s')
    await db.exec('set session_replication_role=replica')
    await db.query(`update public.metering_points set consumption_metering_point_id=$2,consumption_point_reference='735999000000000091' where id=$1`, [id(41), consumption])
    await db.exec('set session_replication_role=origin')
    expect(await plan()).toMatchObject([{ invoiceId: invoiceId(1) }])
    expect(await offset(1, 1)).toBeUndefined()
  })
  it('waits while an earlier invoice is under review', async () => {
    await vat(1); await agreement(1); await statement(); await invoiceDraft(); await plan()
    await invoiceDraft({ k: 1, month: '2026-02' })
    expect(await plan(1, '2026-02')).toMatchObject([{ status: 'waiting' }])
    expect(await invoice(1, 1)).toMatchObject({ pay: null })
  })
  it('keeps the amount for a month without an electricity invoice after the company has approved it', async () => {
    await vat(1); await agreement(1); await statement()
    expect(await plan()).toMatchObject([{ invoiceId: null, status: 'without_invoice' }])
    const list = (approve: string | null = null, actor = id(11)) => value<Array<{ sha256: string; customerId: string; approved: boolean }>>('select public.ediel_production_without_invoice_v1($1,$2,$3,$4,$5)', [id(1), actor, '2026-01', id(21), approve])
    const [row] = await list()
    expect(row).toMatchObject({ customerId: id(21), approved: false, parts: [{ productionOre: '6000' }] })
    expect(await refused(() => list(row.sha256, id(12)))).toBe('production_offset_forbidden')
    expect(await refused(() => list('0'.repeat(64)))).toBe('production_offset_changed')
    expect(await list(row.sha256)).toMatchObject([{ approved: true, balanceOre: '6000' }])
    expect(await refused(() => list(row.sha256))).toBe('production_offset_changed')
    expect(await documents()).toHaveLength(1); expect(await balance()).toBe(6000)
  })
  it('is a test invoice: the section is shown, but no number and no money is used', async () => {
    await vat(1); await agreement(1); await statement(); await invoiceDraft({ environment: 'test' }); await plan()
    await approveInvoice()
    expect(await offset()).toMatchObject({ amount_to_pay_ore: 94000, frozen_at: expect.anything() })
    expect(await documents()).toEqual([]); expect(await ledger()).toEqual([])
  })
})

describe('two companies', () => {
  it('leaves a customer without production exactly as before', async () => {
    await invoiceDraft(); const before = (await db.query('select * from public.customer_invoices where id=$1', [invoiceId(1)])).rows
    expect(await plan()).toEqual([])
    expect((await db.query('select * from public.customer_invoices where id=$1', [invoiceId(1)])).rows).toEqual(before)
    expect((await approveInvoice()).approved_now).toBe(true)
    expect(await invoice()).toMatchObject({ inc: 1000, pay: null }); expect(await ledger()).toEqual([])
  })
  it('never plans, approves or books for the other company', async () => {
    for (const n of [1, 2]) { await vat(n); await agreement(n); await statement(n); await invoiceDraft({ n }) }
    expect(await plan(1)).toHaveLength(1)
    expect(await offset(2)).toBeUndefined()
    expect(await refused(() => approveInvoice(1, 0, undefined, id(12)))).toBe('invoice_approval_actor_forbidden')
    await plan(2)
    await approveInvoice(1)
    expect(await ledger(2)).toEqual([]); expect(await balance(2)).toBe(0)
    expect(await refused(() => value('select public.gridex_approve_invoice_export_item_v1($1,$2,$3,$4,$5)', [id(1), itemId(2), id(11), '{"item":{},"invoice":{},"underlay":{},"pricing_run":{}}', 'a'.repeat(64)]))).toBe('invoice_approval_item_not_found')
    await approveInvoice(2)
    expect(await ledger(2)).toHaveLength(2); expect(await ledger(1)).toHaveLength(2)
  })
  it('needs the lease of the month', async () => {
    expect(await refused(() => plan(1, '2026-01', id(5)))).toBe('production_offset_lease_unavailable')
    expect(await refused(() => value('select public.ediel_plan_production_offsets_v1($1,$2,$3,$4)', [id(1), '2025-12', id(11), lockToken]))).toBe('production_offset_lease_unavailable')
  })
})

it('keeps every öre in random cases', async () => {
  await vat(1); await agreement(1)
  await invoiceDraft({ amount: 33.35 })
  let seed = 7
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  for (let i = 0; i < 12; i++) {
    await kwh(Math.round(next() * 3000) / 1000)
    const [basis] = await read(); await save(basis); await plan()
    const o = await offset()
    if (!o) continue
    expect(o.electricity_ore + o.fee_ore - o.production_ore - o.carry_in_ore + o.carry_out_ore).toBe(o.amount_to_pay_ore)
    expect(o.amount_to_pay_ore).toBeGreaterThanOrEqual(0)
  }
})
