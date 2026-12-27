// r4456: PB.07, PF.15, NY.65
import { describe, expect, it } from 'vitest'
import { agreement, db, id, setupSelfBillingDocuments, statement, value, vat } from './helpers/selfBillingDocuments'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { amountToPay, hasProductionOffset, productionOffsetEnabled } from '@/lib/production/invoiceOffset'

setupSelfBillingDocuments(['20270120657001_production_invoice_offset'])
const fileCatalog = readMigration('20261001071000_ediel_invoice_file_copy_class_retention.sql').match(/^INSERT INTO gridex_ediel_retention\.invoice_file_catalog[\s\S]*?;$/m)![0].replace(/;$/, ' on conflict do nothing;')
const S = 'gridex_production_settings'
const invoice = (n: number) => id(n + 500)
const sha = 'a'.repeat(64)
async function draft(n = 1, amount = '1000.00') {
  await db.exec(fileCatalog)
  await db.query(`insert into public.customer_invoices(id,company_id,customer_id,invoice_reference,partner_invoice_reference,amount_ex_vat,vat_amount,amount_inc_vat)
    values ($1,$2,$3,$4,$4,800,200,$5)`, [invoice(n), id(n), id(n + 20), `F-${n}`, amount])
}
type Offset = Partial<Record<'electricity'|'production'|'fee'|'carryIn'|'applied'|'carryOut'|'pay', number>> & { mode?: string; customer?: string }
async function offset(n = 1, o: Offset = {}) {
  await db.query(`insert into ${S}.invoice_offsets(company_id,invoice_id,customer_id,billing_month,mode,electricity_ore,production_ore,fee_ore,carry_in_ore,applied_ore,carry_out_ore,amount_to_pay_ore,statement_ids,section,sha256,planned_by)
    values ($1,$2,$3,'2026-01',$4,$5,$6,$7,$8,$9,$10,$11,'{}','{"heading":"Produktion","parts":[]}',$12,$13)`,
    [id(n), invoice(n), o.customer ?? id(n + 20), o.mode ?? 'deduct', o.electricity ?? 100000, o.production ?? 10000, o.fee ?? 0, o.carryIn ?? 0,
      o.applied ?? 10000, o.carryOut ?? 0, o.pay ?? 90000, sha, id(n + 10)])
}
const freeze = (n = 1) => db.query(`update ${S}.invoice_offsets set frozen_by=$2,frozen_at=now() where company_id=$1`, [id(n), id(n + 10)])
const book = (kind: string, amount: number, extra: { n?: number; statement?: string; invoice?: string; customer?: string; reason?: string } = {}) => {
  const n = extra.n ?? 1
  return db.query(`insert into ${S}.credit_ledger(company_id,customer_id,kind,amount_ore,statement_id,invoice_id,reason,created_by) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [id(n), extra.customer ?? id(n + 20), kind, amount, extra.statement ?? null, extra.invoice ?? null, extra.reason ?? null, id(n + 10)])
}
/** Ett väntat fel får inte avbryta provets transaktion. */
async function refused(run: () => Promise<unknown>, message: string | RegExp) {
  await db.exec('savepoint f')
  await expect(run()).rejects.toThrow(message)
  await db.exec('rollback to savepoint f')
}

describe('amount to pay', () => {
  it('is the invoice amount without production and the net amount with it', () => {
    expect(productionOffsetEnabled()).toBe(true)
    expect(amountToPay({ amount_inc_vat: '1000.00' })).toBe(1000)
    expect(amountToPay({ amount_inc_vat: 1000, amount_to_pay: null })).toBe(1000)
    expect(amountToPay({ amount_inc_vat: null })).toBeNull()
    expect(amountToPay({ amount_inc_vat: '1000.00', amount_to_pay: '900.00' })).toBe(900)
    expect(amountToPay({ amount_inc_vat: 1000, amount_to_pay: 0 })).toBe(0)
    expect(hasProductionOffset({ amount_to_pay: 0 })).toBe(true)
    expect(hasProductionOffset({})).toBe(false)
  })
  it('is stored only when it equals the offset, and never changes the electricity amounts', async () => {
    await draft()
    await refused(() => db.query('update public.customer_invoices set amount_to_pay=900 where id=$1', [invoice(1)]), 'production_offset_amount_mismatch')
    await offset()
    await refused(() => db.query('update public.customer_invoices set amount_to_pay=899.99 where id=$1', [invoice(1)]), 'production_offset_amount_mismatch')
    await db.query('update public.customer_invoices set amount_to_pay=900 where id=$1', [invoice(1)])
    await refused(() => db.query('update public.customer_invoices set amount_inc_vat=1100 where id=$1', [invoice(1)]), 'production_offset_amount_mismatch')
    await refused(() => db.query('update public.customer_invoices set amount_to_pay=null where id=$1', [invoice(1)]), 'production_offset_amount_mismatch')
    expect((await db.query('select amount_ex_vat::text e,vat_amount::text v,amount_inc_vat::text i,amount_to_pay::text p from public.customer_invoices where id=$1', [invoice(1)])).rows[0])
      .toEqual({ e: '800', v: '200', i: '1000.00', p: '900.00' })
    await refused(() => db.query(`insert into public.customer_invoices(company_id,customer_id,invoice_reference,partner_invoice_reference,amount_inc_vat,amount_to_pay) values ($1,$2,'X','X',10,5)`, [id(1), id(21)]), 'production_offset_amount_mismatch')
  })
})

describe('offset row', () => {
  it('must add up to the öre, never below zero, and keep a surplus only when nothing is left to pay', async () => {
    await draft()
    await refused(() => offset(1, { pay: 90001 }), 'invoice_offsets_sum')
    await refused(() => offset(1, { applied: 9000, pay: 91000 }), 'invoice_offsets_sum')
    await refused(() => offset(1, { applied: 9000, carryOut: 1000, pay: 91000 }), 'invoice_offsets_surplus')
    await refused(() => offset(1, { production: 110000, applied: 110000, pay: -10000 }), 'amount_to_pay_ore_check')
    await db.exec('savepoint f')
    await offset(1, { production: 120000, fee: 5000, carryIn: 1000, applied: 100000, carryOut: 16000, pay: 0 })
    await db.exec('rollback to savepoint f')
    await offset(1, { mode: 'pay_out', applied: 0, carryOut: 10000, pay: 100000 })
  })
  it('belongs to the customer and company of the invoice', async () => {
    await draft()
    await refused(() => offset(1, { customer: id(22) }), /foreign key|scope_invalid/)
    await db.query(`insert into public.customers(id,company_id,customer_number,full_name) values ($1,$2,'K-9','Annan kund')`, [id(29), id(1)])
    await refused(() => offset(1, { customer: id(29) }), 'production_offset_scope_invalid')
    await offset()
    await refused(() => book('applied', -10000, { invoice: invoice(1), customer: id(29) }), 'production_ledger_scope_invalid')
  })
  it('is locked after approval and can be reversed once', async () => {
    await draft(); await offset()
    await db.query(`update ${S}.invoice_offsets set sha256=$2 where company_id=$1`, [id(1), 'b'.repeat(64)])
    await freeze()
    await refused(() => db.query(`update ${S}.invoice_offsets set applied_ore=0,carry_out_ore=0 where company_id=$1`, [id(1)]), 'production_offset_frozen')
    await refused(() => db.query(`delete from ${S}.invoice_offsets where company_id=$1`, [id(1)]), 'production_offset_frozen')
    await db.query(`update ${S}.invoice_offsets set reversed_by=$2,reversed_at=now(),reversal_reason='Ånger' where company_id=$1`, [id(1), id(11)])
    await refused(() => db.query(`update ${S}.invoice_offsets set reversal_reason='Igen' where company_id=$1`, [id(1)]), 'production_offset_frozen')
  })
})

describe('balance', () => {
  it('books each statement and invoice once, and rows never change', async () => {
    await vat(1); const s = await statement()
    await draft(); await offset()
    await book('credited', 10000, { statement: s, invoice: invoice(1) })
    await refused(() => book('credited', 10000, { statement: s }), 'credit_ledger_statement_once')
    await book('applied', -10000, { invoice: invoice(1) })
    await refused(() => book('applied', -10000, { invoice: invoice(1) }), 'credit_ledger_invoice_once')
    expect(await value('select gridex_production_settings.credit_balance_v1($1,$2)', [id(1), id(21)])).toBe(0)
    await book('reversed', 10000, { invoice: invoice(1), reason: 'Ånger' })
    await refused(() => db.query(`update ${S}.credit_ledger set amount_ore=1`), 'immutable')
    await refused(() => db.query(`delete from ${S}.credit_ledger`), 'immutable')
    await refused(() => book('correction', 500), 'credit_ledger_kind')
    await refused(() => book('påhittad', 500, { reason: 'x' }), 'credit_ledger_kind')
    expect(await value('select public.ediel_read_production_balances_v1($1,$2)', [id(1), id(11)])).toMatchObject([{ companyId: id(1), customerId: id(21), balanceOre: '10000' }])
  })
  it('stays inside the company and the customer', async () => {
    await vat(1); const s = await statement()
    await book('opening', 700, { reason: 'Ingående saldo' })
    await refused(() => book('credited', 6000, { n: 2, statement: s }), 'credit_ledger_statement_fkey')
    await refused(() => book('opening', 700, { n: 2, customer: id(21), reason: 'Fel bolag' }), /foreign key/)
    expect(await value('select public.ediel_read_production_balances_v1($1,$2)', [id(2), id(12)])).toEqual([])
    expect(await value('select public.ediel_read_production_balances_v1($1,$2,$3)', [id(2), id(12), id(21)])).toEqual([])
    await refused(() => value('select public.ediel_read_production_balances_v1($1,$2)', [id(1), id(12)]), 'production_balance_forbidden')
    expect(await value('select gridex_production_settings.credit_balance_v1($1,$2)', [id(2), id(21)])).toBe(0)
  })
  it('gives the offset only to its own company', async () => {
    await draft(); await offset()
    expect(await value('select public.gridex_read_invoice_production_offsets_v1($1,$2)', [id(1), [invoice(1)]])).toMatchObject([{ companyId: id(1), invoiceId: invoice(1), amountToPayOre: '90000', frozenAt: null }])
    expect(await value('select public.gridex_read_invoice_production_offsets_v1($1,$2)', [id(2), [invoice(1)]])).toEqual([])
  })
})

describe('company choice', () => {
  const settings = (n = 1, actor = id(10 + n)) => value('select public.ediel_read_production_settlement_settings_v1($1,$2)', [id(n), actor])
  it('is deduction with the surplus kept until the company says otherwise', async () => {
    expect(await settings(1, id(14))).toMatchObject({ mode: 'deduct', surplus: 'next_invoice', minimumPayoutOre: null })
    await refused(() => settings(1, id(12)), 'production_settings_forbidden')
    const add = (surplus: string, minimum: number | null, from = '2026-01-01') => db.query(`insert into ${S}.settlement_settings(company_id,valid_from,surplus,minimum_payout_ore,payout_day,account_verification,created_by)
      values ($1,$2,$3,$4,$5,$6,$7)`, [id(1), from, surplus, minimum, minimum && 25, minimum && 'Kundens konto kontrolleras', id(11)])
    await refused(() => add('pay_out', null), 'settlement_settings_payout_complete')
    await add('pay_out', 10000)
    await add('next_invoice', null, '2999-01-01')
    expect(await settings(1, id(14))).toMatchObject({ surplus: 'pay_out', minimumPayoutOre: '10000', payoutDay: 25 })
    expect(await settings(2, id(14))).toMatchObject({ id: null, surplus: 'next_invoice' })
    await refused(() => db.query(`update ${S}.settlement_settings set mode='pay_out'`), 'immutable')
  })
})

describe('how the amount reaches the customer', () => {
  const calculated = async (taxable = false) => { await vat(1, taxable); return statement() }
  const form = (s: string, n = 1) => value('select gridex_production_settings.settlement_form_v1($1,$2,$3,$4) form', [id(n), id(n + 20), s, '2026-01-01'])
  const type = (t: string) => db.query('update public.customers set customer_type=$2 where id=$1', [id(21), t])
  it('is a document with accepted terms, for every customer type', async () => {
    const l = await calculated(); await agreement(1)
    for (const t of ['private', 'business', 'association']) { await type(t); expect(await form(l)).toBe('self_billing') }
  })
  it('is only a deduction for an exempt private customer without accepted terms', async () => {
    const l = await calculated()
    await type('private'); expect(await form(l)).toBe('deduction_only')
    expect((await db.query('select gridex_production_settings.settlement_form_v1($1,$2,$3,$4) form', [id(2), id(22), l, '2026-01-01'])).rows).toEqual([{ form: null }])
    await type('business'); expect(await form(l)).toBe('hold_agreement')
    await type('association'); expect(await form(l)).toBe('hold_agreement')
  })
  it('waits for a customer liable for VAT, for an unknown VAT status and for the customer own invoice', async () => {
    await type('private')
    expect(await form(await statement())).toBe('hold_vat_status')
    const taxable = await calculated(true)
    expect(await form(taxable)).toBe('hold_agreement')
    await db.query(`insert into ${S}.self_billing_agreements(company_id,customer_id,agreed_on,choice,evidence_reference,created_by) values ($1,$2,'2026-01-01','own_invoice','Brev',$3)`, [id(1), id(21), id(11)])
    // En konsument skickar aldrig en egen faktura. Företag som har tackat nej väntar på bolaget.
    expect(await form(taxable)).toBe('hold_agreement')
    await type('business'); expect(await form(taxable)).toBe('hold_own_invoice')
  })
  it('gives a private customer who declined self-billing only the deduction', async () => {
    await type('private')
    const exempt = await calculated(false)
    await db.query(`insert into ${S}.self_billing_agreements(company_id,customer_id,agreed_on,choice,evidence_reference,created_by) values ($1,$2,'2026-01-01','own_invoice','Brev',$3)`, [id(1), id(21), id(11)])
    expect(await form(exempt)).toBe('deduction_only')
  })
})

describe('payout list', () => {
  const add = () => value<string>(`insert into ${S}.production_payouts(company_id,customer_id,amount_ore,reason,proposed_by) values ($1,$2,5000,'surplus',$3) returning id`, [id(1), id(21), id(11)])
  const set = (p: string, sql: string) => db.query(`update ${S}.production_payouts set ${sql} where id=$1`, [p])
  it('needs a named person before it can be confirmed, and goes one way', async () => {
    const p = await add()
    await refused(add, 'production_payouts_one_open')
    await refused(() => set(p, `status='confirmed',completed_by='${id(11)}',completed_at=now()`), 'transition_invalid')
    await refused(() => set(p, `status='approved'`), 'production_payouts_approver')
    await set(p, `status='approved',approved_by='${id(11)}',approved_at=now(),account_last_digits='1234'`)
    await refused(() => set(p, `amount_ore=6000`), 'transition_invalid')
    await refused(() => set(p, `account_last_digits='9999'`), 'transition_invalid')
    await set(p, `status='failed',completed_by='${id(11)}',completed_at=now()`)
    await refused(() => set(p, `status='approved'`), 'transition_invalid')
    await refused(() => db.query(`delete from ${S}.production_payouts`), 'transition_invalid')
  })
})

describe('access', () => {
  it('is closed for every role except through the server functions', async () => {
    const rows = await db.query<{ n: string; rls: boolean; forced: boolean; open: boolean; kind: string }>(`select c.relname n,c.relrowsecurity rls,c.relforcerowsecurity forced,
      exists(select from unnest(array['anon','authenticated','service_role']) r, unnest(array['select','insert','update','delete','truncate']) p where has_table_privilege(r,c.oid,p)) open,
      (select kind from public.platform_table_classification t where t.table_name='${S}.'||c.relname) kind
      from pg_class c where c.oid in ('${S}.settlement_settings'::regclass,'${S}.production_payouts'::regclass,'${S}.invoice_offsets'::regclass,'${S}.credit_ledger'::regclass)`)
    expect(rows.rows).toHaveLength(4)
    for (const row of rows.rows) expect(row).toMatchObject({ rls: true, forced: true, open: false, kind: 'tenant' })
    const calls = await db.query<{ n: string; anon: boolean; auth: boolean; service: boolean; locked: boolean }>(`select p.proname n,has_function_privilege('anon',p.oid,'execute') anon,
      has_function_privilege('authenticated',p.oid,'execute') auth,has_function_privilege('service_role',p.oid,'execute') service,
      exists(select from unnest(p.proconfig) c where c like 'search_path=%') locked from pg_proc p
      where p.proname in ('ediel_read_production_settlement_settings_v1','ediel_read_production_balances_v1','gridex_read_invoice_production_offsets_v1','credit_balance_v1','settlement_form_v1','settlement_settings_v1','invoice_amount_to_pay_guard_v1')`)
    expect(calls.rows).toHaveLength(7)
    for (const row of calls.rows) expect(row).toMatchObject({ anon: false, auth: false, locked: true, service: /^(ediel|gridex)_/.test(row.n) })
  })
})
