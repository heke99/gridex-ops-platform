// r4456: PB.07, PF.01, PF.09, PF.15, PF.17, NY.65
import { beforeEach, describe, expect, it } from 'vitest'
import { calculateStatement } from '@/lib/production/compensationMonth'
import type { ProductionOffset } from '@/lib/production/invoiceOffset'
import { productionInvoiceSummary } from '@/lib/production/invoiceSection'
import { agreement, db, id, issue, read, save, setupSelfBillingDocuments, statement, value, vat } from './helpers/selfBillingDocuments'
import { approveInvoice, balance, groupDraft, invoiceDraft, invoiceId, itemId, ledger, lockToken, offset, openInvoiceGates, ownInvoiceSeries, plan, refused } from './helpers/productionInvoice'

setupSelfBillingDocuments(['20270120657001_production_invoice_offset', '20270120658001_production_offset_settlement', '20270120658101_production_offset_after_partner_credit', '20270120664101_production_credit_question_closed'], ['billing_underlay.export', 'billing_adjustment.full_credit_decide'])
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
  const creditNote = async (key: string, sek: number) => {
    await db.exec('alter table gridex_invoice_groups.single_credit_notes enable always trigger production_credited_invoice; set session_replication_role=replica')
    await db.query(`insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
      values ($1,$2,'F-1',$3,'amount',$3,$4,'Fel pris','SEK',$5,$6,$7,$8)`, [id(1), invoiceId(1), key, 'e'.repeat(64), -sek * 0.8, -sek * 0.2, -sek, id(11)])
    await db.exec('set session_replication_role=origin')
  }
  const partnerStatus = (status: string) => db.query(`update public.customer_invoices set status=$2 where id=$1`, [invoiceId(1), status])
  const ready = async () => { await vat(1); await agreement(1); await statement(); await invoiceDraft(); await plan(); await approveInvoice(); await partnerStatus('sent') }
  it('gives the deduction back when the partner credits the invoice, once', async () => {
    await ready()
    await partnerStatus('credited'); expect(await balance()).toBe(6000)
    await partnerStatus('credited'); await db.query('update public.customer_invoices set updated_at=now() where id=$1', [invoiceId(1)]); expect(await balance()).toBe(6000)
    expect((await invoice()).pay).toBe(940); expect(await documents()).toHaveLength(1)
  })
  it.each([['paid', 6000], ['overdue', 6000]])('gives it back also after the status %s', async (status, expected) => {
    await ready(); await partnerStatus(status); expect(await balance()).toBe(0); await partnerStatus('credited'); expect(await balance()).toBe(expected)
  })
  it('never gives back twice when both a credit note and the partner say so, in any order', async () => {
    await ready()
    await db.exec('savepoint start_point')
    await creditNote('KR-000001', 1000); expect(await balance()).toBe(6000)
    await partnerStatus('credited'); expect(await balance()).toBe(6000)
    await db.exec('rollback to savepoint start_point')
    await partnerStatus('credited'); await creditNote('KR-000001', 1000); expect(await balance()).toBe(6000)
    await db.exec('rollback to savepoint start_point')
    // En delkredit har redan gett tillbaka 20 kr. Partnerns kredit ger bara resten.
    await creditNote('KR-000001', 960); expect(await balance()).toBe(2000)
    await partnerStatus('credited'); expect(await balance()).toBe(6000)
    await db.exec('rollback to savepoint start_point')
    await creditNote('KR-000001', 100); expect(await balance()).toBe(0)
    expect(await value(`select gridex_invoice_groups.single_credit_receipt_v1(n,false)->>'remainingAmountIncVat' from gridex_invoice_groups.single_credit_notes n where original_invoice_id=$1`, [invoiceId(1)])).toBe('840.00')
  })
  // Rättelsen sänker ersättningen med 30 kr, så att fakturan på 500 kr blir 530 kr. Med mixed finns även ett sparat belopp på 10 kr.
  const raised = async (saved = 0) => {
    await db.exec("update public.customers set customer_type='private'"); await db.query(`update public.companies set status='active',is_active=true where id=$1`, [id(1)])
    await vat(1); await agreement(1); await statement(); await invoiceDraft({ amount: 60 - saved }); await plan(); await approveInvoice()
    await kwh(0.625); await statement(); await invoiceDraft({ k: 1, amount: 500, month: '2026-02' }); await plan(1, '2026-02')
    expect(await offset(1, 1)).toMatchObject({ production_ore: -3000, carry_in_ore: saved * 100, amount_to_pay_ore: 53000 - saved * 100 })
    await approveInvoice(1, 1)
    await db.exec('set session_replication_role=replica')
    await db.query(`insert into public.customer_invoice_lines(company_id,invoice_id,description,quantity,unit,amount_ex_vat,vat_rate,vat_amount,amount_inc_vat,sort_order) values ($1,$2,'El',100,'kWh',400,0.25,100,500,1)`, [id(1), invoiceId(1, 1)])
    await db.query(`update public.customer_invoices set status='sent',invoice_number='F-2',issued_at=now() where id=$1`, [invoiceId(1, 1)])
    await db.exec('set session_replication_role=origin')
    expect(await balance()).toBe(0)
  }
  const creditAll = () => value<{ remainingAmountIncVat: string }>(`select public.gridex_issue_single_invoice_credit_v1($1,$2,$3,'hel-kredit-1','Fel pris',null)`, [id(1), invoiceId(1, 1), id(11)])
  it.each([[0, '30.00'], [10, '20.00']])('takes a raised amount once when the electricity is credited, with %s kr saved before', async (saved, left) => {
    await raised(saved)
    expect((await creditAll()).remainingAmountIncVat).toBe(left)
    expect((await invoice(1, 1)).status).toBe('credited'); expect(await balance()).toBe(0)
  })
  it.each([[0, -3000], [10, -2000]])('puts the raise back on the balance when the partner credits everything, with %s kr saved before', async (saved, expected) => {
    await raised(saved)
    await db.query(`update public.customer_invoices set status='credited' where id=$1`, [invoiceId(1, 1)]); expect(await balance()).toBe(expected)
  })
  const partnerCredits = () => db.query(`update public.invoice_export_items set provider_status='credited' where id=$1`, [itemId(1, 1)])
  const review = async () => (await db.query<{ id: string; company_id: string; customer_id: string; status: string }>(`select id,company_id,customer_id,status from public.customer_operation_tasks where task_type='production_credit_review'`)).rows
  const decide = (task: string, decision: string, n = 1, actor = id(n + 10), reason = 'Kontrollerat hos partnern') =>
    value<{ kind: string }>('select public.ediel_decide_production_credit_v1($1,$2,$3,$4,$5)', [id(n), task, actor, decision, reason])
  const left = async () => (await db.query<{ left: number; credited: number }>('select remaining_amount_inc_vat::float "left",credited_amount_inc_vat::float credited from public.gridex_invoice_credit_totals_v1($1,$2)', [id(1), [invoiceId(1, 1)]])).rows[0]
  it('asks a person when the partner credits after our own whole credit, and never moves money by itself', async () => {
    await raised(); await creditAll(); expect(await review()).toEqual([])
    await partnerCredits(); await partnerCredits()
    await db.query(`update public.invoice_export_items set provider_status='sent' where id=$1`, [itemId(1, 1)]); await partnerCredits()
    expect(await review()).toEqual([{ id: expect.any(String), company_id: id(1), customer_id: id(21), status: 'open' }])
    expect(await balance()).toBe(0); expect(await left()).toEqual({ left: 30, credited: 500 })
  })
  it.each([
    ['the partner status changes', "update public.invoice_export_items set provider_status='sent' where id=$1", 'item'],
    ['the partner reports a payment', "update public.invoice_export_items set provider_status='paid' where id=$1", 'item'],
    ['the invoice is paid', "update public.customer_invoices set status='paid',paid_at=now() where id=$1", 'invoice'],
  ])('closes the question by itself when %s, and never touches the other company', async (_reason, sql, on) => {
    await raised(); await creditAll(); await partnerCredits(); const [task] = await review()
    await db.exec('set session_replication_role=replica')
    await db.query(`insert into public.customer_operation_tasks(company_id,customer_id,task_type,status,title,metadata) values ($1,$2,'production_credit_review','open','Annat bolag',$3)`, [id(2), id(22), JSON.stringify({ invoiceId: invoiceId(1, 1) })])
    await db.exec('set session_replication_role=origin')
    const before = await balance()
    await db.query(sql, [on === 'item' ? itemId(1, 1) : invoiceId(1, 1)])
    const rows = await review()
    expect(rows.find(r => r.id === task.id)?.status).toBe('cancelled'); expect(rows.find(r => r.company_id === id(2))?.status).toBe('open')
    expect(await balance()).toBe(before); expect(await refused(() => decide(task.id, 'whole'))).toBe('production_credit_already_decided')
    if (on === 'item') { await partnerCredits(); expect((await review()).find(r => r.id === task.id)?.status).toBe('open'); await decide(task.id, 'whole'); expect(await balance()).toBe(-3000) }
  })
  it('never opens a question again after a decision by a person', async () => {
    await raised(); await creditAll(); await partnerCredits(); const [task] = await review(); await decide(task.id, 'own')
    await db.query(`update public.invoice_export_items set provider_status='sent' where id=$1`, [itemId(1, 1)]); await partnerCredits()
    expect((await review())[0].status).toBe('done')
  })
  it('asks also when the partner status came before our own credit', async () => {
    await raised(); await partnerCredits(); expect(await review()).toEqual([]); await creditAll(); expect(await review()).toHaveLength(1)
  })
  it('puts the raise back on the balance once when the partner credited the whole invoice', async () => {
    await raised(); await creditAll(); await partnerCredits(); const [task] = await review()
    expect((await decide(task.id, 'whole')).kind).toBe('whole')
    expect(await balance()).toBe(-3000); expect(await left()).toEqual({ left: 0, credited: 500 })
    expect((await review())[0].status).toBe('done')
    expect(await refused(() => decide(task.id, 'whole'))).toBe('production_credit_already_decided'); expect(await balance()).toBe(-3000)
    // Uppgiften öppnas igen för hand: höjningen kan ändå inte återföras två gånger.
    await db.query(`update public.customer_operation_tasks set status='open' where id=$1`, [task.id])
    expect(await refused(() => decide(task.id, 'whole'))).toBe('production_credit_already_decided')
    expect((await db.query(`select company_id,actor_user_id,entity_id from public.audit_logs where action='production_credit.whole'`)).rows).toEqual([{ company_id: id(1), actor_user_id: id(11), entity_id: invoiceId(1, 1) }])
  })
  it('keeps the raise on the invoice when the partner only recorded our own credit', async () => {
    await raised(); await creditAll(); await partnerCredits(); const [task] = await review()
    await decide(task.id, 'own'); expect(await balance()).toBe(0); expect(await left()).toEqual({ left: 30, credited: 500 }); expect((await review())[0].status).toBe('done')
  })
  it('refuses another company, a person without the permission, a bad choice and a missing reason', async () => {
    await raised(); await creditAll(); await partnerCredits(); const [task] = await review()
    await db.query(`update public.companies set status='active',is_active=true where id=$1`, [id(2)])
    expect(await refused(() => decide(task.id, 'whole', 2))).toBe('production_credit_task_not_found')
    expect(await refused(() => decide(task.id, 'whole', 1, id(12)))).toBe('production_credit_decision_forbidden')
    expect(await refused(() => decide(task.id, 'kanske'))).toBe('production_credit_decision_invalid')
    expect(await refused(() => decide(task.id, 'own', 1, id(11), ' '))).toBe('production_credit_decision_invalid')
    expect(await balance()).toBe(0); expect((await review())[0].status).toBe('open')
    expect((await db.query(`select has_function_privilege('authenticated','public.ediel_decide_production_credit_v1(uuid,uuid,uuid,text,text)','execute') a,
      has_function_privilege('anon','public.ediel_decide_production_credit_v1(uuid,uuid,uuid,text,text)','execute') b`)).rows).toEqual([{ a: false, b: false }])
  })
  it('has nothing left to pay when the partner credited everything first or the credited invoice was paid', async () => {
    await raised(); await db.exec('savepoint s1')
    await db.query(`update public.customer_invoices set status='credited' where id=$1`, [invoiceId(1, 1)]); await partnerCredits()
    expect((await left()).left).toBe(0); expect(await review()).toEqual([])
    await db.exec('rollback to savepoint s1'); await creditAll(); await db.exec('savepoint s2')
    await db.query('update public.customer_invoices set paid_at=now() where id=$1', [invoiceId(1, 1)]); expect((await left()).left).toBe(0)
    await db.exec('rollback to savepoint s2'); await db.query(`update public.invoice_export_items set provider_status='paid' where id=$1`, [itemId(1, 1)]); expect((await left()).left).toBe(0)
  })
  it('keeps the money used and leaves one urgent case when the partner has refused the invoice', async () => {
    await ready(); await partnerStatus('failed'); await partnerStatus('sent'); await partnerStatus('failed')
    expect((await db.query(`select company_id,customer_id,priority from public.customer_operation_tasks where task_type='production_invoice_refused'`)).rows).toEqual([{ company_id: id(1), customer_id: id(21), priority: 'urgent' }])
    expect(await balance()).toBe(0); expect(await ledger()).toEqual([['credited', 6000], ['applied', -6000]])
  })
  it('never lets a test draft take the deduction before a real one', async () => {
    await vat(1); await agreement(1); await statement()
    await invoiceDraft({ amount: 5000, environment: 'test' }); await plan()
    expect((await offset()).amount_to_pay_ore).toBe(494000)
    await invoiceDraft({ k: 1, amount: 1000 })
    expect(await plan()).toMatchObject([{ invoiceId: invoiceId(1, 1), status: 'planned' }])
    expect(await offset()).toBeUndefined(); expect((await invoice()).pay).toBeNull()
    await approveInvoice(1, 1); expect(await ledger()).toEqual([['credited', 6000], ['applied', -6000]])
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

describe('an invoice with nothing to pay', () => {
  const settle = (n = 1, actor = id(n + 10), item = itemId(n)) => value<{ existing: boolean; invoice_number: string; delivery_status: string }>('select public.ediel_settle_zero_invoice_v1($1,$2,$3)', [id(n), item, actor])
  const zero = async (d = {}) => { await vat(1); await agreement(1); await statement(); await invoiceDraft({ amount: 40, ...d }); await plan() }
  it('gets the company number, is settled once, has no due date and waits for delivery', async () => {
    await zero()
    expect(await refused(() => settle())).toBe('production_zero_invoice_not_ready')
    await approveInvoice()
    expect(await refused(() => settle())).toBe('production_zero_invoice_series_missing')
    await ownInvoiceSeries()
    expect(await refused(() => settle(1, id(12)))).toBe('production_offset_forbidden')
    expect(await settle()).toMatchObject({ existing: false, invoice_number: 'F1-0001', delivery_status: 'waiting' })
    expect(await settle()).toMatchObject({ existing: true, invoice_number: 'F1-0001' })
    expect((await db.query('select status,due_date,invoice_number,amount_inc_vat::float inc,amount_to_pay::float pay from public.customer_invoices where id=$1', [invoiceId(1)])).rows)
      .toEqual([{ status: 'paid', due_date: null, invoice_number: 'F1-0001', inc: 40, pay: 0 }])
    expect((await db.query('select status,provider_status from public.invoice_export_items where id=$1', [itemId(1)])).rows).toEqual([{ status: 'sent', provider_status: 'settled_by_production' }])
    expect(await value('select public.ediel_settled_invoice_deliveries_v1($1)', [id(2)])).toEqual([])
    const save = (status: string, method: string | null, reference: string | null) => db.query('select public.ediel_save_settled_invoice_delivery_v1($1,$2,$3,$4,$5)', [id(1), invoiceId(1), method, status, reference])
    expect(await refused(() => save('queued', 'paper', 'x'))).toBe('production_offset_input_invalid')
    await save('task', 'paper', 'Brev'); await save('task', 'paper', 'Brev')
    expect((await tasks()).filter(t => t === 'production_zero_invoice_delivery')).toHaveLength(1)
    expect(await value('select public.ediel_settled_invoice_deliveries_v1($1)', [id(1)])).toEqual([])
  })
  it('closes the month only when it is settled, and only for its own company and month', async () => {
    const closed = (n = 1, month = '2026-01') => value<boolean>('select gridex_invoice_dispatch_period.has_verified_attempt($1,$2,$3)', [id(n), id(1201), month])
    await ownInvoiceSeries(); await zero(); await approveInvoice()
    expect(await closed()).toBe(false)
    await settle()
    expect([await closed(), await closed(2), await closed(1, '2026-02')]).toEqual([true, false, false])
  })
  it('is never offered in a file to Nordfin, but is in the company file', async () => {
    const preview = (provider: string) => value<unknown[]>('select public.gridex_preview_invoice_file_selection_v2($1,$2,$3,$4)', [id(1), '2026-01', provider, 'production'])
    await db.exec('savepoint s')
    for (const [provider, count] of [['nordfin', 0], ['file_export', 1]] as const) {
      await zero({ provider }); await approveInvoice()
      expect(await preview(provider)).toHaveLength(count)
      await db.exec('rollback to savepoint s')
    }
    await zero({ provider: 'nordfin', amount: 100 }); await approveInvoice()
    expect(await preview('nordfin')).toHaveLength(1)
  })
  it('is not settled when there is an amount to pay', async () => {
    await zero({ amount: 100 }); await approveInvoice(); await ownInvoiceSeries()
    expect(await refused(() => settle())).toBe('production_zero_invoice_not_ready')
  })
})

describe('a grouped invoice', () => {
  const hash = () => value<{ reviewHash: string; totalAmount: number; amountToPay: number | null }>('select public.gridex_read_consolidated_invoice_review_v1($1,$2)', [id(1), id(1900)])
  const approve = (h: string) => value<{ existing: boolean }>('select public.gridex_approve_consolidated_invoice_draft_v1($1,$2,$3,$4)', [id(1), id(1900), id(11), h])
  const finish = (h: string, outcome: string, reason: string | null = null) => value<{ invoiceNumber: string }>('select public.gridex_finish_consolidated_invoice_v1($1,$2,$3,$4,$5,$6)', [id(1), id(1900), id(11), h, outcome, reason])
  const pay = async () => (await db.query<{ pay: number | null }>('select amount_to_pay::float pay from public.customer_invoices where id=$1', [id(1900)])).rows[0].pay
  it('gets one deduction, a new review hash and the section in the frozen document', async () => {
    await vat(1); await agreement(1); await statement(); await groupDraft(); await ownInvoiceSeries()
    const before = await hash()
    expect(await plan()).toMatchObject([{ invoiceId: id(1900), status: 'planned' }])
    const review = await hash()
    expect(review).toMatchObject({ totalAmount: 1000, amountToPay: 940 }); expect(review.reviewHash).not.toBe(before.reviewHash)
    expect(await refused(() => approve(before.reviewHash))).toBe('invoice_group_review_changed')
    expect((await approve(review.reviewHash)).existing).toBe(false); expect((await approve(review.reviewHash)).existing).toBe(true)
    expect(await ledger()).toEqual([['credited', 6000], ['applied', -6000]])
    expect((await finish(review.reviewHash, 'issued')).invoiceNumber).toBe('F1-0001')
    const document = JSON.parse(await value<string>(`select convert_from(body,'UTF8') from gridex_invoice_groups.customer_documents where invoice_id=$1`, [id(1900)]))
    expect(document).toMatchObject({ amountIncVat: '1000', amountToPay: '940.00', production: { appliedOre: '6000', section: { parts: [{ documents: [{ number: 'P-001-1' }] }] } } })
    expect(document.sites).toHaveLength(2)
  })
  it('gives the money back when it is stopped, before and after the approval', async () => {
    await vat(1); await agreement(1); await statement(); await groupDraft(); await plan()
    await db.exec('savepoint s')
    await finish((await hash()).reviewHash, 'cancelled', 'Fel kund')
    expect(await pay()).toBeNull(); expect(await ledger()).toEqual([])
    await db.exec('rollback to savepoint s')
    const h = (await hash()).reviewHash
    await approve(h); await finish(h, 'cancelled', 'Fel kund')
    expect(await balance()).toBe(6000)
    expect(await plan()).toMatchObject([{ status: 'none', invoiceId: null }])
  })
  it('is identical without production', async () => {
    await groupDraft(); await ownInvoiceSeries()
    const before = await hash()
    expect(await plan()).toEqual([]); expect(await hash()).toEqual(before)
    await approve(before.reviewHash); await finish(before.reviewHash, 'issued')
    const document = JSON.parse(await value<string>(`select convert_from(body,'UTF8') from gridex_invoice_groups.customer_documents where invoice_id=$1`, [id(1900)]))
    expect(Object.keys(document).sort()).toEqual(['amountExVat', 'amountIncVat', 'currency', 'dueDate', 'format', 'invoiceNumber', 'invoiceReference', 'issuedDate', 'quantityKwh', 'sites', 'vatAmount'])
  })
})

describe('F5: older months', () => {
  const run = id(999002)
  const service = async <T>(sql: string, params: unknown[]) => {
    await db.exec('set local role service_role')
    const result = await value<T>(sql, params)
    await db.exec('reset role')
    return result
  }
  const stale = (month = '2026-03', token = lockToken) => service<string[]>('select public.ediel_stale_production_periods_v1($1,$2,$3,$4,$5)', [id(1), month, id(11), run, token])
  beforeEach(async () => {
    await db.exec('set session_replication_role=replica')
    await db.query(`insert into public.billing_automation_runs(id,company_id,period_month,status,lock_token,created_by,lock_key) values ($1,$2::uuid,'2026-03','running',$3,$4,'billing-monthly-prepare:'||$2::uuid::text||':2026-03')`, [run, id(1), lockToken, id(11)])
    await db.exec('set session_replication_role=origin')
  })
  it('finds a month without a statement, a stopped one and one with later values, also when the period is locked', async () => {
    expect(await stale()).toEqual(['2026-01'])
    // Stoppad månad med oförändrat underlag: ärendet finns, beräkningen upprepas inte.
    await statement(); expect(await stale()).toEqual([])
    await vat(1); expect(await stale()).toEqual(['2026-01'])
    await statement(); expect(await stale()).toEqual([])
    // En ny tidsstämpel utan ändrat underlag ger ingen ny beräkning.
    await db.exec('set session_replication_role=replica'); await db.query(`update public.normalized_metering_values set updated_at=clock_timestamp() where company_id=$1`, [id(1)]); await db.exec('set session_replication_role=origin')
    expect(await stale()).toEqual([])
    await kwh(1); expect(await stale()).toEqual(['2026-01'])
  })
  it('lets the run of a later month save the earlier one, but nobody else', async () => {
    await vat(1)
    const inputs = (month: string, token = lockToken) => service<unknown[]>('select public.ediel_production_compensation_inputs_v1($1,$2,$3,$4,$5,$6)', [id(1), month, id(11), run, token, id(51)])
    expect(await inputs('2026-01')).toHaveLength(1)
    expect(await refused(() => inputs('2026-01', id(5)))).not.toBe('no error')
    expect(await refused(() => stale('2026-03', id(5)))).not.toBe('no error')
    expect(await refused(() => stale('2026-04'))).not.toBe('no error')
    const [basis] = await inputs('2026-01') as Parameters<typeof save>[0][]
    const saved = await service<{ id: string }>('select public.ediel_save_production_compensation_v1($1,$2,$3,$4,$5,$6,$7,$8)', [id(1), '2026-01', id(11), id(51), JSON.stringify(basis), JSON.stringify(calculateStatement(basis)), run, lockToken])
    expect(saved.id).toBeTruthy()
    expect(await stale()).toEqual([])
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
}, 60_000)

describe('what the customer reads', () => {
  const summary = async () => productionInvoiceSummary((await value<ProductionOffset[]>('select public.gridex_read_invoice_production_offsets_v1($1,$2)', [id(1), [invoiceId(1)]]))[0])
  it.each([['next_invoice', 'Sparas till nästa faktura'], ['pay_out', 'Ersättning som betalas ut separat']])('names the surplus as the company has chosen: %s', async (surplus, text) => {
    if (surplus === 'pay_out') await db.query(`insert into gridex_production_settings.settlement_settings(company_id,valid_from,surplus,minimum_payout_ore,payout_day,account_verification,created_by) values ($1,'2026-01-01','pay_out',10000,25,'Kontroll',$2)`, [id(1), id(11)])
    await vat(1); await agreement(1); await statement(); await invoiceDraft({ amount: 40 }); await plan()
    expect((await summary()).lines.at(-1)).toMatchObject({ description: text, amount_inc_vat: 20 })
    const before = (await offset()).sha256
    // Valet fryses med fakturan: ett ändrat val kräver ny granskning men ändrar aldrig en godkänd faktura.
    await approveInvoice()
    expect(await offset()).toMatchObject({ sha256: before, section: { surplus } })
  })
  it('shows the infeed and why nothing is deducted yet, without an amount or a day', async () => {
    await statement(); await invoiceDraft(); await plan()
    const shown = await summary()
    expect(shown.lines).toEqual([]); expect(shown.amountToPay).toBe(1000)
    expect(shown.parts).toEqual([{ title: 'Elproduktion 2026-01', rows: ['Inmatad el att ersätta 120 kWh', 'Ersättningen är inte avräknad på den här fakturan. Den avräknas när din momsuppgift är klar.'] }])
  })
})

describe('the test center', () => {
  const approve = (sha: string | null) => value<{ approved_now: boolean }>('select public.gridex_approve_invoice_test_item_v1($1,$2,$3)', [id(1), itemId(1), JSON.stringify({
    status: 'approved', approval_source: 'invoice_test_center', review_hash: 'a'.repeat(64), calculation_snapshot_sha256: 'c'.repeat(64), approved_by: id(14), production_offset_sha256: sha })])
  it('freezes the reviewed deduction, but books nothing and gives no document number', async () => {
    await vat(1); await agreement(1); await statement(); await invoiceDraft({ environment: 'test' }); await plan()
    await db.exec('set session_replication_role=replica')
    await db.query(`update public.companies set status='active',is_active=true,invoice_export_enabled=true where id=$1`, [id(1)])
    await db.query(`update public.customers set is_test_data=true,source='invoice_test_center',metadata='{"test_center":{"kind":"invoice_test_customer"}}' where id=$1`, [id(21)])
    await db.query(`insert into public.billing_provider_connections(company_id,provider,environment,status) values ($1,'capway_aptic','test','ready')`, [id(1)])
    await db.exec('set session_replication_role=origin')
    expect(await refused(() => approve(null))).toBe('production_offset_changed')
    expect((await approve((await offset()).sha256)).approved_now).toBe(true)
    expect(await offset()).toMatchObject({ amount_to_pay_ore: 94000, frozen_at: expect.anything() })
    expect([await ledger(), await documents()]).toEqual([[], []])
  })
})
